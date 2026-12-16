import { connect } from 'node:net';
import { performance } from 'node:perf_hooks';
import { parseAddress } from './address';
import { AbortError, ConnectionError, ProtocolError, TimeoutError } from './errors';
import type { LegacyPingOptions, LegacyPingResult } from './types';
import { resolvePort, resolveTimeout } from './util';

const DEFAULT_PORT = 25565;
/** The kick packet length is an unsigned short counting UTF-16 code units. */
const MAX_CHARS = 0xffff;

/** Bytes sent by clients 1.4 to 1.6: `0xFE 0x01`. */
export const LEGACY_PING_REQUEST = Buffer.from([0xfe, 0x01]);

export type ParsedLegacy = Omit<LegacyPingResult, 'host' | 'port' | 'latency'>;

/**
 * Parse the text part of a legacy kick packet. Understands the 1.4+ format
 * (`§1\0protocol\0version\0motd\0online\0max`) and the older
 * `motd§online§max` format.
 */
export function parseLegacyString(text: string): ParsedLegacy {
  if (text.startsWith('§1\u0000')) {
    const parts = text.split('\u0000');
    if (parts.length < 6) throw new ProtocolError('Legacy response has too few fields');
    const protocol = Number(parts[1]);
    const online = Number(parts[4]);
    const max = Number(parts[5]);
    if (![protocol, online, max].every(Number.isInteger)) {
      throw new ProtocolError('Legacy response has non-numeric fields');
    }
    return {
      edition: 'legacy',
      format: 'v1.4',
      protocol,
      version: parts[2] as string,
      motd: parts[3] as string,
      players: { online, max },
    };
  }
  const parts = text.split('§');
  if (parts.length < 3) throw new ProtocolError('Unrecognised legacy response');
  const max = Number(parts[parts.length - 1]);
  const online = Number(parts[parts.length - 2]);
  if (!Number.isInteger(online) || !Number.isInteger(max)) {
    throw new ProtocolError('Legacy response has non-numeric player counts');
  }
  return {
    edition: 'legacy',
    format: 'beta',
    protocol: undefined,
    version: undefined,
    motd: parts.slice(0, -2).join('§'),
    players: { online, max },
  };
}

/** Ping a server with the pre-1.7 protocol (works on 1.4 to 1.6 and most modern servers). */
export function pingLegacy(host: string, options: LegacyPingOptions = {}): Promise<LegacyPingResult> {
  const timeout = resolveTimeout(options);
  const parsed = parseAddress(host);
  const port = resolvePort(options.port ?? parsed.port, DEFAULT_PORT);
  const signal = options.signal;

  return new Promise<LegacyPingResult>((resolve, reject) => {
    if (signal?.aborted) return reject(new AbortError({ cause: signal.reason }));
    const socket = connect({ host: parsed.host, port });
    let buf: Buffer = Buffer.alloc(0);
    let done = false;
    let sentAt = 0;

    const finish = (err: Error | undefined, value?: LegacyPingResult) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      socket.destroy();
      if (err) reject(err);
      else resolve(value as LegacyPingResult);
    };
    const onAbort = () => finish(new AbortError({ cause: signal?.reason }));
    const timer = setTimeout(() => finish(new TimeoutError(timeout)), timeout);
    signal?.addEventListener('abort', onAbort, { once: true });

    socket.once('connect', () => {
      sentAt = performance.now();
      socket.write(LEGACY_PING_REQUEST);
    });
    socket.on('data', (chunk: Buffer) => {
      buf = Buffer.concat([buf, chunk]);
      if (buf[0] !== 0xff) return finish(new ProtocolError('Legacy response does not start with 0xFF'));
      if (buf.length < 3) return;
      const chars = buf.readUInt16BE(1);
      if (chars > MAX_CHARS) return finish(new ProtocolError('Legacy response too long'));
      if (buf.length < 3 + chars * 2) return;
      const latency = performance.now() - sentAt;
      try {
        const text = Buffer.from(buf.subarray(3, 3 + chars * 2)).swap16().toString('utf16le');
        finish(undefined, { ...parseLegacyString(text), host: parsed.host, port, latency });
      } catch (err) {
        finish(err as Error);
      }
    });
    socket.on('error', (err) => finish(new ConnectionError(`Connection failed: ${err.message}`, { cause: err })));
    socket.on('close', () => finish(new ConnectionError('Connection closed before a complete response')));
  });
}
