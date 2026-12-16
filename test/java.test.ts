import { afterEach, describe, expect, it } from 'vitest';
import {
  AbortError,
  ConnectionError,
  InvalidAddressError,
  InvalidOptionError,
  ProtocolError,
  TimeoutError,
  ping,
  pingJava,
} from '../src';
import { encodeVarInt, framePacket } from '../src/varint';
import { javaMock, legacyMock, legacyPayload, sampleStatus, type Handshake, type Mock } from './helpers';

const mocks: Mock[] = [];
async function start(m: Promise<Mock>): Promise<Mock> {
  const mock = await m;
  mocks.push(mock);
  return mock;
}
afterEach(async () => {
  await Promise.all(mocks.splice(0).map((m) => m.close()));
});

describe('pingJava', () => {
  it('parses a normal status response', async () => {
    const mock = await start(javaMock());
    const r = await pingJava('127.0.0.1', { port: mock.port });
    expect(r.edition).toBe('java');
    expect(r.version).toEqual({ name: 'Test 1.21', protocol: 767 });
    expect(r.players.online).toBe(2);
    expect(r.players.max).toBe(20);
    expect(r.players.sample).toEqual([{ name: 'alice', id: '00000000-0000-0000-0000-000000000001' }]);
    expect(r.description).toEqual(sampleStatus.description);
    expect(r.favicon).toBe('data:image/png;base64,AAAA');
    expect(r.enforcesSecureChat).toBe(true);
    expect(r.pongReceived).toBe(true);
    expect(r.latency).toBeGreaterThanOrEqual(0);
    expect(r.port).toBe(mock.port);
  });

  it('sends a correct handshake and takes host:port from the string', async () => {
    let hs: Handshake | undefined;
    const mock = await start(javaMock({ onHandshake: (h) => (hs = h) }));
    await pingJava(`127.0.0.1:${mock.port}`, { protocolVersion: 47 });
    expect(hs).toEqual({ protocol: 47, host: '127.0.0.1', port: mock.port, nextState: 1 });
  });

  it('lets options.port override the port in the string', async () => {
    const mock = await start(javaMock());
    const r = await pingJava('127.0.0.1:1', { port: mock.port });
    expect(r.port).toBe(mock.port);
  });

  it('handles a response delivered one byte at a time', async () => {
    const mock = await start(javaMock({ chunkSize: 1 }));
    const r = await pingJava('127.0.0.1', { port: mock.port });
    expect(r.version.name).toBe('Test 1.21');
    expect(r.pongReceived).toBe(true);
  });

  it('handles a response split across a few chunks', async () => {
    const mock = await start(javaMock({ chunkSize: 7 }));
    const r = await pingJava('127.0.0.1', { port: mock.port });
    expect(r.players.max).toBe(20);
  });

  it('accepts a plain string description and missing optional fields', async () => {
    const mock = await start(javaMock({ status: { description: 'just text' } }));
    const r = await pingJava('127.0.0.1', { port: mock.port });
    expect(r.description).toBe('just text');
    expect(r.favicon).toBeUndefined();
    expect(r.version).toEqual({ name: 'unknown', protocol: -1 });
    expect(r.players).toEqual({ online: 0, max: 0, sample: [] });
  });

  it('drops a favicon that is not a data:image URL', async () => {
    const mock = await start(javaMock({ status: { ...sampleStatus, favicon: 'http://evil.example/x.png' } }));
    const r = await pingJava('127.0.0.1', { port: mock.port });
    expect(r.favicon).toBeUndefined();
  });

  it('keeps the raw status object', async () => {
    const mock = await start(javaMock({ status: { ...sampleStatus, extraField: 1 } }));
    const r = await pingJava('127.0.0.1', { port: mock.port });
    expect(r.raw.extraField).toBe(1);
  });

  it('falls back to the status round trip when the server never answers the ping', async () => {
    const mock = await start(javaMock({ skipPong: true }));
    const r = await pingJava('127.0.0.1', { port: mock.port, timeout: 300 });
    expect(r.pongReceived).toBe(false);
    expect(r.version.name).toBe('Test 1.21');
  });

  it('rejects an oversize packet length without buffering it', async () => {
    const mock = await start(javaMock({ rawResponse: encodeVarInt(50_000_000) }));
    const err = await pingJava('127.0.0.1', { port: mock.port }).catch((e) => e);
    expect(err).toBeInstanceOf(ProtocolError);
    expect(err.code).toBe('PACKET_TOO_LARGE');
  });

  it('honours a custom maxPacketSize', async () => {
    const mock = await start(javaMock());
    const err = await pingJava('127.0.0.1', { port: mock.port, maxPacketSize: 32 }).catch((e) => e);
    expect(err.code).toBe('PACKET_TOO_LARGE');
  });

  it('rejects a varint length prefix that never ends', async () => {
    const mock = await start(javaMock({ rawResponse: Buffer.alloc(8, 0xff) }));
    await expect(pingJava('127.0.0.1', { port: mock.port })).rejects.toBeInstanceOf(ProtocolError);
  });

  it('rejects invalid JSON', async () => {
    const mock = await start(javaMock({ statusText: '{not json' }));
    await expect(pingJava('127.0.0.1', { port: mock.port })).rejects.toMatchObject({ code: 'PROTOCOL' });
  });

  it('rejects JSON that is not an object', async () => {
    const mock = await start(javaMock({ statusText: '[1,2,3]' }));
    await expect(pingJava('127.0.0.1', { port: mock.port })).rejects.toBeInstanceOf(ProtocolError);
  });

  it('rejects a string length that exceeds the packet', async () => {
    const body = Buffer.concat([encodeVarInt(0), encodeVarInt(500), Buffer.from('{}')]);
    const mock = await start(javaMock({ rawResponse: framePacket(body) }));
    await expect(pingJava('127.0.0.1', { port: mock.port })).rejects.toBeInstanceOf(ProtocolError);
  });

  it('rejects an unexpected packet id', async () => {
    const mock = await start(
      javaMock({ rawResponse: framePacket(Buffer.concat([encodeVarInt(0x42), Buffer.from('xx')])) }),
    );
    await expect(pingJava('127.0.0.1', { port: mock.port })).rejects.toBeInstanceOf(ProtocolError);
  });

  it('rejects a zero-length packet', async () => {
    const mock = await start(javaMock({ rawResponse: Buffer.from([0x00]) }));
    await expect(pingJava('127.0.0.1', { port: mock.port })).rejects.toBeInstanceOf(ProtocolError);
  });

  it('times out when the server stays silent', async () => {
    const mock = await start(javaMock({ silent: true }));
    const t0 = Date.now();
    const err = await pingJava('127.0.0.1', { port: mock.port, timeout: 150 }).catch((e) => e);
    expect(err).toBeInstanceOf(TimeoutError);
    expect(err.code).toBe('TIMEOUT');
    expect(Date.now() - t0).toBeLessThan(2000);
  });

  it('reports a closed connection as a ConnectionError', async () => {
    const mock = await start(legacyMock(null));
    await expect(pingJava('127.0.0.1', { port: mock.port })).rejects.toBeInstanceOf(ConnectionError);
  });

  it('reports a refused connection as a ConnectionError', async () => {
    const mock = await javaMock();
    const port = mock.port;
    await mock.close();
    await expect(pingJava('127.0.0.1', { port })).rejects.toBeInstanceOf(ConnectionError);
  });

  it('honours an AbortSignal that fires mid-flight', async () => {
    const mock = await start(javaMock({ silent: true }));
    const ac = new AbortController();
    setTimeout(() => ac.abort(), 50);
    await expect(
      pingJava('127.0.0.1', { port: mock.port, signal: ac.signal, timeout: 5000 }),
    ).rejects.toBeInstanceOf(AbortError);
  });

  it('rejects immediately with an already aborted signal', async () => {
    const mock = await start(javaMock());
    const ac = new AbortController();
    ac.abort();
    await expect(pingJava('127.0.0.1', { port: mock.port, signal: ac.signal })).rejects.toBeInstanceOf(AbortError);
  });

  it('validates addresses and options', async () => {
    await expect(pingJava('')).rejects.toBeInstanceOf(InvalidAddressError);
    await expect(pingJava('127.0.0.1', { timeout: -5 })).rejects.toBeInstanceOf(InvalidOptionError);
    await expect(pingJava('127.0.0.1', { port: 99999 })).rejects.toBeInstanceOf(InvalidOptionError);
    await expect(pingJava('127.0.0.1', { maxPacketSize: 1 })).rejects.toBeInstanceOf(InvalidOptionError);
  });

  it('falls back to the legacy ping when asked to', async () => {
    const mock = await start(legacyMock(legacyPayload('§1\u0000127\u00001.8.9\u0000Old server\u00003\u000010')));
    const r = await pingJava('127.0.0.1', { port: mock.port, legacyFallback: true });
    expect(r.version).toEqual({ name: '1.8.9', protocol: 127 });
    expect(r.players).toEqual({ online: 3, max: 10, sample: [] });
    expect(r.description).toBe('Old server');
    expect(r.pongReceived).toBe(false);
  });

  it('does not fall back to legacy by default', async () => {
    const mock = await start(legacyMock(legacyPayload('§1\u0000127\u00001.8.9\u0000Old server\u00003\u000010')));
    await expect(pingJava('127.0.0.1', { port: mock.port })).rejects.toBeInstanceOf(ConnectionError);
  });

  it('ping() defaults to Java and dispatches by edition', async () => {
    const mock = await start(javaMock());
    expect((await ping('127.0.0.1', { port: mock.port })).edition).toBe('java');
    const old = await start(legacyMock(legacyPayload('§1\u0000127\u00001.6.4\u0000x\u00001\u00002')));
    expect((await ping('127.0.0.1', { edition: 'legacy', port: old.port })).edition).toBe('legacy');
  });
});
