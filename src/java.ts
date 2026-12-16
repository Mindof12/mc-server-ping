import { connect, type Socket } from 'node:net';
import { performance } from 'node:perf_hooks';
import { randomBytes } from 'node:crypto';
import { parseAddress } from './address';
import {
  AbortError,
  ConnectionError,
  InvalidOptionError,
  McPingError,
  ProtocolError,
  TimeoutError,
} from './errors';
import { pingLegacy } from './legacy';
import { resolveSrv } from './srv';
import type { JavaPingOptions, JavaPingResult, PlayerSample } from './types';
import { raceDeadline, resolvePort, resolveTimeout } from './util';
import { encodeString, encodeVarInt, framePacket, readVarInt } from './varint';

const DEFAULT_PORT = 25565;
const DEFAULT_MAX_PACKET = 1024 * 1024;

type Status = Omit<JavaPingResult, 'latency' | 'pongReceived' | 'host' | 'port'>;

/**
 * Query a Java Edition server with the Server List Ping (handshake, status
 * request, ping/pong). `host` may contain a port (`example.com:25566`,
 * `[::1]:25565`).
 */
export async function pingJava(host: string, options: JavaPingOptions = {}): Promise<JavaPingResult> {
  const timeout = resolveTimeout(options);
  const maxPacketSize = options.maxPacketSize ?? DEFAULT_MAX_PACKET;
  if (!Number.isInteger(maxPacketSize) || maxPacketSize < 16) {
    throw new InvalidOptionError('maxPacketSize must be an integer of at least 16');
  }
  const parsed = parseAddress(host);
  const explicit = options.port ?? parsed.port;
  const port = resolvePort(explicit, DEFAULT_PORT);
  const signal = options.signal;
  if (signal?.aborted) throw new AbortError({ cause: signal.reason });

  const started = Date.now();
  let targetHost = parsed.host;
  let targetPort = port;
  if (explicit === undefined && options.srv !== false) {
    const srv = await resolveSrvBounded(parsed.host, timeout, signal);
    if (srv) {
      targetHost = srv.host;
      targetPort = srv.port;
    }
  }
  const remaining = Math.max(1, timeout - (Date.now() - started));

  try {
    return await exchange({
      handshakeHost: parsed.host,
      handshakePort: targetPort,
      host: targetHost,
      port: targetPort,
      timeout: remaining,
      signal,
      protocolVersion: options.protocolVersion ?? 765,
      maxPacketSize,
    });
  } catch (err) {
    if (options.legacyFallback && err instanceof McPingError && (err.code === 'PROTOCOL' || err.code === 'CONNECTION')) {
      const left = timeout - (Date.now() - started);
      if (left <= 0) throw err;
      try {
        const legacy = await pingLegacy(targetHost, { port: targetPort, timeout: left, signal });
        return legacyToJava(legacy);
      } catch {
        throw err;
      }
    }
    throw err;
  }
}

async function resolveSrvBounded(host: string, timeout: number, signal?: AbortSignal) {
  try {
    return await raceDeadline(resolveSrv(host), Math.max(1, Math.floor(timeout / 2)), signal);
  } catch (err) {
    if (err instanceof AbortError) throw err;
    return null; // SRV is only a hint
  }
}

function legacyToJava(l: Awaited<ReturnType<typeof pingLegacy>>): JavaPingResult {
  return {
    edition: 'java',
    host: l.host,
    port: l.port,
    version: { name: l.version ?? 'unknown', protocol: l.protocol ?? -1 },
    players: { online: l.players.online, max: l.players.max, sample: [] },
    description: l.motd,
    favicon: undefined,
    enforcesSecureChat: undefined,
    latency: l.latency,
    pongReceived: false,
    raw: { legacy: true },
  };
}

interface ExchangeOptions {
  handshakeHost: string;
  handshakePort: number;
  host: string;
  port: number;
  timeout: number;
  signal: AbortSignal | undefined;
  protocolVersion: number;
  maxPacketSize: number;
}

function exchange(o: ExchangeOptions): Promise<JavaPingResult> {
  return new Promise<JavaPingResult>((resolve, reject) => {
    const socket: Socket = connect({ host: o.host, port: o.port });
    socket.setNoDelay(true);

    let buf: Buffer = Buffer.alloc(0);
    let done = false;
    let status: Status | undefined;
    let statusRtt = 0;
    let requestSentAt = 0;
    let pingSentAt = 0;
    const token = randomBytes(8);

    const cleanup = () => {
      clearTimeout(timer);
      o.signal?.removeEventListener('abort', onAbort);
      socket.destroy();
    };
    const fail = (err: Error) => {
      if (done) return;
      done = true;
      cleanup();
      reject(err);
    };
    const succeed = (pong: boolean, latency: number) => {
      if (done || !status) return;
      done = true;
      cleanup();
      resolve({ ...status, host: o.host, port: o.port, latency, pongReceived: pong });
    };
    /** After the status arrived, any trouble with the pong is not fatal. */
    const softFail = (err: Error) => (status ? succeed(false, statusRtt) : fail(err));

    const onAbort = () => fail(new AbortError({ cause: o.signal?.reason }));
    const timer = setTimeout(() => softFail(new TimeoutError(o.timeout)), o.timeout);
    o.signal?.addEventListener('abort', onAbort, { once: true });

    socket.once('connect', () => {
      const handshake = framePacket(
        Buffer.concat([
          encodeVarInt(0x00),
          encodeVarInt(o.protocolVersion),
          encodeString(o.handshakeHost),
          Buffer.from([(o.handshakePort >> 8) & 0xff, o.handshakePort & 0xff]),
          encodeVarInt(1),
        ]),
      );
      const request = framePacket(encodeVarInt(0x00));
      requestSentAt = performance.now();
      socket.write(Buffer.concat([handshake, request]));
    });

    socket.on('data', (chunk: Buffer) => {
      if (done) return;
      buf = buf.length === 0 ? chunk : Buffer.concat([buf, chunk]);
      try {
        drain();
      } catch (err) {
        softFail(err instanceof Error ? err : new ProtocolError(String(err)));
      }
    });
    socket.on('error', (err) => softFail(new ConnectionError(`Connection failed: ${err.message}`, { cause: err })));
    socket.on('close', () => softFail(new ConnectionError('Connection closed before a complete response')));

    function drain(): void {
      while (!done) {
        const prefix = readVarInt(buf, 0);
        if (!prefix) return;
        if (prefix.value < 1) throw new ProtocolError(`Invalid packet length ${prefix.value}`);
        if (prefix.value > o.maxPacketSize) {
          throw new ProtocolError(
            `Packet of ${prefix.value} bytes exceeds the limit of ${o.maxPacketSize}`,
            'PACKET_TOO_LARGE',
          );
        }
        const end = prefix.size + prefix.value;
        if (buf.length < end) return;
        const payload = buf.subarray(prefix.size, end);
        buf = buf.subarray(end);
        handle(payload);
      }
    }

    function handle(payload: Buffer): void {
      const id = readVarInt(payload, 0);
      if (!id) throw new ProtocolError('Packet has no id');
      const body = payload.subarray(id.size);
      if (!status) {
        if (id.value !== 0x00) throw new ProtocolError(`Expected status response (0x00), got 0x${id.value.toString(16)}`);
        statusRtt = performance.now() - requestSentAt;
        status = parseStatus(body);
        pingSentAt = performance.now();
        socket.write(framePacket(Buffer.concat([encodeVarInt(0x01), token])));
        return;
      }
      if (id.value !== 0x01 || body.length < 8 || !body.subarray(0, 8).equals(token)) {
        succeed(false, statusRtt);
        return;
      }
      succeed(true, performance.now() - pingSentAt);
    }
  });
}

function parseStatus(body: Buffer): Status {
  const len = readVarInt(body, 0);
  if (!len) throw new ProtocolError('Status response has no string length');
  if (len.value < 0 || len.value > body.length - len.size) {
    throw new ProtocolError('Status string length does not fit in the packet');
  }
  const text = body.subarray(len.size, len.size + len.value).toString('utf8');
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (err) {
    throw new ProtocolError(`Status response is not valid JSON: ${(err as Error).message}`);
  }
  if (typeof json !== 'object' || json === null || Array.isArray(json)) {
    throw new ProtocolError('Status JSON is not an object');
  }
  const raw = json as Record<string, unknown>;
  const version = (raw.version ?? {}) as Record<string, unknown>;
  const players = (raw.players ?? {}) as Record<string, unknown>;
  return {
    edition: 'java',
    version: {
      name: typeof version.name === 'string' ? version.name : 'unknown',
      protocol: typeof version.protocol === 'number' ? version.protocol : -1,
    },
    players: {
      online: typeof players.online === 'number' ? players.online : 0,
      max: typeof players.max === 'number' ? players.max : 0,
      sample: parseSample(players.sample),
    },
    description: raw.description ?? '',
    favicon: typeof raw.favicon === 'string' && raw.favicon.startsWith('data:image/') ? raw.favicon : undefined,
    enforcesSecureChat: typeof raw.enforcesSecureChat === 'boolean' ? raw.enforcesSecureChat : undefined,
    raw,
  };
}

function parseSample(value: unknown): PlayerSample[] {
  if (!Array.isArray(value)) return [];
  const out: PlayerSample[] = [];
  for (const entry of value) {
    if (entry && typeof entry === 'object') {
      const e = entry as Record<string, unknown>;
      if (typeof e.name === 'string') out.push({ name: e.name, id: typeof e.id === 'string' ? e.id : '' });
    }
  }
  return out;
}
