import { createSocket } from 'node:dgram';
import { lookup } from 'node:dns';
import { randomBytes } from 'node:crypto';
import { isIP } from 'node:net';
import { performance } from 'node:perf_hooks';
import { parseAddress } from './address';
import { AbortError, ConnectionError, ProtocolError, TimeoutError } from './errors';
import type { BedrockPingOptions, BedrockPingResult } from './types';
import { resolvePort, resolveTimeout } from './util';

const DEFAULT_PORT = 19132;
const ID_UNCONNECTED_PING = 0x01;
const ID_UNCONNECTED_PONG = 0x1c;

/** The 16 byte RakNet offline message id. */
export const RAKNET_MAGIC = Buffer.from('00ffff00fefefefefdfdfdfd12345678', 'hex');

export function buildUnconnectedPing(timeMs: number, guid: Buffer): Buffer {
  const out = Buffer.alloc(1 + 8 + 16 + 8);
  out[0] = ID_UNCONNECTED_PING;
  out.writeBigInt64BE(BigInt(Math.trunc(timeMs)), 1);
  RAKNET_MAGIC.copy(out, 9);
  guid.copy(out, 25, 0, 8);
  return out;
}

export type ParsedBedrock = Omit<BedrockPingResult, 'host' | 'port' | 'latency'>;

/** Parse the semicolon separated advertisement string. */
export function parseBedrockAdvertisement(text: string): ParsedBedrock {
  const f = text.split(';');
  if (f.length < 6) throw new ProtocolError('Bedrock advertisement has too few fields');
  const int = (s: string | undefined): number | undefined => {
    if (s === undefined || !/^-?\d+$/.test(s)) return undefined;
    return Number(s);
  };
  const online = int(f[4]);
  const max = int(f[5]);
  if (online === undefined || max === undefined) {
    throw new ProtocolError('Bedrock advertisement has non-numeric player counts');
  }
  return {
    edition: 'bedrock',
    brand: f[0] as string,
    motd: f[1] as string,
    protocol: int(f[2]),
    version: f[3] || undefined,
    players: { online, max },
    serverId: f[6] || undefined,
    levelName: f[7] || undefined,
    gamemode: f[8] || undefined,
    gamemodeId: int(f[9]),
    portV4: int(f[10]),
    portV6: int(f[11]),
    fields: f,
  };
}

/** Parse a full unconnected pong datagram. */
export function parseUnconnectedPong(msg: Buffer): ParsedBedrock {
  const header = 1 + 8 + 8 + 16 + 2;
  if (msg.length < header) throw new ProtocolError('Bedrock pong is too short');
  if (msg[0] !== ID_UNCONNECTED_PONG) throw new ProtocolError(`Unexpected packet id 0x${(msg[0] as number).toString(16)}`);
  if (!msg.subarray(17, 33).equals(RAKNET_MAGIC)) throw new ProtocolError('Bedrock pong has a bad magic value');
  const len = msg.readUInt16BE(33);
  if (len > msg.length - header) throw new ProtocolError('Bedrock advertisement length exceeds the datagram');
  return parseBedrockAdvertisement(msg.subarray(header, header + len).toString('utf8'));
}

/** Ping a Bedrock Edition server with a RakNet unconnected ping over UDP. */
export function pingBedrock(host: string, options: BedrockPingOptions = {}): Promise<BedrockPingResult> {
  const timeout = resolveTimeout(options);
  const parsed = parseAddress(host);
  const port = resolvePort(options.port ?? parsed.port, DEFAULT_PORT);
  const signal = options.signal;

  return new Promise<BedrockPingResult>((resolve, reject) => {
    if (signal?.aborted) return reject(new AbortError({ cause: signal.reason }));
    let done = false;
    let socket: ReturnType<typeof createSocket> | undefined;

    const finish = (err: Error | undefined, value?: BedrockPingResult) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      try {
        socket?.close();
      } catch {
        /* already closed */
      }
      if (err) reject(err);
      else resolve(value as BedrockPingResult);
    };
    const onAbort = () => finish(new AbortError({ cause: signal?.reason }));
    const timer = setTimeout(() => finish(new TimeoutError(timeout)), timeout);
    signal?.addEventListener('abort', onAbort, { once: true });

    const start = (address: string, family: number) => {
      if (done) return;
      const sock = createSocket(family === 6 ? 'udp6' : 'udp4');
      socket = sock;
      let sentAt = 0;
      sock.on('error', (err) => finish(new ConnectionError(`Socket error: ${err.message}`, { cause: err })));
      sock.on('message', (msg, rinfo) => {
        if (rinfo.port !== port || rinfo.address !== address) return;
        const latency = performance.now() - sentAt;
        try {
          finish(undefined, { ...parseUnconnectedPong(msg), host: parsed.host, port, latency });
        } catch (err) {
          finish(err as Error);
        }
      });
      const packet = buildUnconnectedPing(Date.now(), randomBytes(8));
      sentAt = performance.now();
      sock.send(packet, port, address, (err) => {
        if (err) finish(new ConnectionError(`Send failed: ${err.message}`, { cause: err }));
      });
    };

    const literal = isIP(parsed.host);
    if (literal) start(parsed.host, literal);
    else {
      lookup(parsed.host, (err, address, family) => {
        if (err) finish(new ConnectionError(`Could not resolve ${parsed.host}: ${err.message}`, { cause: err }));
        else start(address, family);
      });
    }
  });
}
