import { afterEach, describe, expect, it } from 'vitest';
import {
  AbortError,
  ConnectionError,
  ProtocolError,
  RAKNET_MAGIC,
  TimeoutError,
  buildUnconnectedPing,
  parseBedrockAdvertisement,
  parseLegacyString,
  parseUnconnectedPong,
  pingBedrock,
  pingLegacy,
} from '../src';
import { bedrockMock, bedrockPong, legacyMock, legacyPayload, listenTcp, type Mock } from './helpers';

const mocks: Mock[] = [];
async function start<T extends Mock>(m: Promise<T>): Promise<T> {
  const mock = await m;
  mocks.push(mock);
  return mock;
}
afterEach(async () => {
  await Promise.all(mocks.splice(0).map((m) => m.close()));
});

describe('legacy parsing', () => {
  it('parses the 1.4+ format', () => {
    const p = parseLegacyString('§1\u000078\u00001.6.4\u0000A Minecraft Server\u00002\u000020');
    expect(p).toMatchObject({
      format: 'v1.4',
      protocol: 78,
      version: '1.6.4',
      motd: 'A Minecraft Server',
      players: { online: 2, max: 20 },
    });
  });
  it('parses the old motd§online§max format', () => {
    const p = parseLegacyString('Old§5§10');
    expect(p).toMatchObject({ format: 'beta', motd: 'Old', players: { online: 5, max: 10 } });
    expect(p.protocol).toBeUndefined();
  });
  it('keeps section signs inside an old-format motd', () => {
    expect(parseLegacyString('§aHi§1§2§3').motd).toBe('§aHi§1');
  });
  it('rejects malformed text', () => {
    expect(() => parseLegacyString('nothing useful')).toThrow(ProtocolError);
    expect(() => parseLegacyString('§1\u00001\u0000v')).toThrow(ProtocolError);
    expect(() => parseLegacyString('§1\u0000x\u0000v\u0000m\u00001\u00002')).toThrow(ProtocolError);
    expect(() => parseLegacyString('a§b§c')).toThrow(ProtocolError);
  });
});

describe('pingLegacy', () => {
  it('sends 0xFE 0x01 and parses the kick packet', async () => {
    const mock = await start(legacyMock(legacyPayload('§1\u0000127\u00001.8.9\u0000Hello\u00004\u000040')));
    const r = await pingLegacy('127.0.0.1', { port: mock.port });
    expect(r).toMatchObject({
      edition: 'legacy',
      version: '1.8.9',
      protocol: 127,
      motd: 'Hello',
      players: { online: 4, max: 40 },
    });
    expect(r.latency).toBeGreaterThanOrEqual(0);
  });
  it('handles fragmented replies', async () => {
    const payload = legacyPayload('§1\u0000127\u00001.8.9\u0000Hi\u00001\u00002');
    const mock = await start(
      listenTcp((s) => {
        s.once('data', () => {
          for (let i = 0; i < payload.length; i += 3) setTimeout(() => s.write(payload.subarray(i, i + 3)), i);
        });
      }),
    );
    expect((await pingLegacy('127.0.0.1', { port: mock.port })).motd).toBe('Hi');
  });
  it('rejects a reply that does not start with 0xFF', async () => {
    const mock = await start(legacyMock(Buffer.from('HTTP/1.1 200 OK')));
    await expect(pingLegacy('127.0.0.1', { port: mock.port })).rejects.toBeInstanceOf(ProtocolError);
  });
  it('rejects a reply that is truncated then closed', async () => {
    const full = legacyPayload('§1\u0000127\u00001.8.9\u0000Hello\u00004\u000040');
    const mock = await start(
      listenTcp((s) => {
        s.once('data', () => s.end(full.subarray(0, 10)));
      }),
    );
    await expect(pingLegacy('127.0.0.1', { port: mock.port, timeout: 500 })).rejects.toBeInstanceOf(ConnectionError);
  });
  it('rejects blank numeric fields', () => {
    expect(() => parseLegacyString('§1\u0000\u0000v\u0000m\u0000\u0000')).toThrow(ProtocolError);
    expect(() => parseLegacyString('m§ §')).toThrow(ProtocolError);
  });
  it('times out on a silent server', async () => {
    const mock = await start(listenTcp(() => undefined));
    await expect(pingLegacy('127.0.0.1', { port: mock.port, timeout: 100 })).rejects.toBeInstanceOf(TimeoutError);
  });
});

const AD = 'MCPE;Dedicated Server;766;1.21.2;3;10;1234567890;World;Survival;1;19132;19133';

describe('bedrock parsing', () => {
  it('parses a full advertisement', () => {
    const p = parseBedrockAdvertisement(AD);
    expect(p).toMatchObject({
      brand: 'MCPE',
      motd: 'Dedicated Server',
      protocol: 766,
      version: '1.21.2',
      players: { online: 3, max: 10 },
      serverId: '1234567890',
      levelName: 'World',
      gamemode: 'Survival',
      gamemodeId: 1,
      portV4: 19132,
      portV6: 19133,
    });
  });
  it('tolerates the short 6-field form', () => {
    const p = parseBedrockAdvertisement('MCEE;Edu;100;1.0;0;5');
    expect(p.players).toEqual({ online: 0, max: 5 });
    expect(p.serverId).toBeUndefined();
    expect(p.portV4).toBeUndefined();
  });
  it('rejects too few fields or bad counts', () => {
    expect(() => parseBedrockAdvertisement('MCPE;x;1')).toThrow(ProtocolError);
    expect(() => parseBedrockAdvertisement('MCPE;x;1;v;a;b')).toThrow(ProtocolError);
  });
  it('parses a pong datagram and rejects bad ones', () => {
    expect(parseUnconnectedPong(bedrockPong(AD)).motd).toBe('Dedicated Server');
    expect(() => parseUnconnectedPong(bedrockPong(AD, { magic: Buffer.alloc(16) }))).toThrow(/magic/);
    expect(() => parseUnconnectedPong(bedrockPong(AD, { id: 0x1d }))).toThrow(ProtocolError);
    expect(() => parseUnconnectedPong(bedrockPong(AD, { lengthOverride: 9999 }))).toThrow(/length/);
    expect(() => parseUnconnectedPong(Buffer.alloc(5))).toThrow(ProtocolError);
  });
  it('builds a well-formed unconnected ping', () => {
    const p = buildUnconnectedPing(1234, Buffer.alloc(8, 7));
    expect(p.length).toBe(33);
    expect(p[0]).toBe(0x01);
    expect(p.readBigInt64BE(1)).toBe(1234n);
    expect(p.subarray(9, 25).equals(RAKNET_MAGIC)).toBe(true);
    expect(p.subarray(25).equals(Buffer.alloc(8, 7))).toBe(true);
  });
});

describe('pingBedrock', () => {
  it('sends a valid ping and returns the parsed pong', async () => {
    const mock = await start(bedrockMock(() => bedrockPong(AD)));
    const r = await pingBedrock('127.0.0.1', { port: mock.port });
    expect(r).toMatchObject({
      edition: 'bedrock',
      motd: 'Dedicated Server',
      players: { online: 3, max: 10 },
      port: mock.port,
    });
    expect(r.latency).toBeGreaterThanOrEqual(0);
    expect(mock.requests[0]?.[0]).toBe(0x01);
    expect(mock.requests[0]?.subarray(9, 25).equals(RAKNET_MAGIC)).toBe(true);
  });
  it('rejects a pong with the wrong magic', async () => {
    const mock = await start(bedrockMock(() => bedrockPong(AD, { magic: Buffer.alloc(16, 1) })));
    await expect(pingBedrock('127.0.0.1', { port: mock.port })).rejects.toBeInstanceOf(ProtocolError);
  });
  it('rejects a truncated datagram', async () => {
    const mock = await start(bedrockMock(() => Buffer.from([0x1c, 0, 1])));
    await expect(pingBedrock('127.0.0.1', { port: mock.port })).rejects.toBeInstanceOf(ProtocolError);
  });
  it('times out when nothing answers', async () => {
    const mock = await start(bedrockMock(null));
    await expect(pingBedrock('127.0.0.1', { port: mock.port, timeout: 150 })).rejects.toBeInstanceOf(TimeoutError);
  });
  it('can be aborted', async () => {
    const mock = await start(bedrockMock(null));
    const ac = new AbortController();
    setTimeout(() => ac.abort(), 40);
    await expect(pingBedrock('127.0.0.1', { port: mock.port, signal: ac.signal })).rejects.toBeInstanceOf(AbortError);
  });
  it('works with an IPv4 literal given as host:port', async () => {
    const mock = await start(bedrockMock(() => bedrockPong(AD)));
    expect((await pingBedrock(`127.0.0.1:${mock.port}`)).version).toBe('1.21.2');
  });
});
