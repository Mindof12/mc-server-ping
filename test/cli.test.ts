import { afterEach, describe, expect, it } from 'vitest';
import { run } from '../src/cli-main';
import { bedrockMock, bedrockPong, javaMock, legacyMock, legacyPayload, type Mock } from './helpers';

const mocks: Mock[] = [];
afterEach(async () => {
  await Promise.all(mocks.splice(0).map((m) => m.close()));
});

async function cli(...args: string[]) {
  let out = '';
  let err = '';
  const code = await run(args, { out: (s) => (out += s), err: (s) => (err += s) });
  return { code, out, err };
}

describe('mcping CLI', () => {
  it('prints human output for a Java server', async () => {
    const m = await javaMock();
    mocks.push(m);
    const r = await cli(`127.0.0.1:${m.port}`);
    expect(r.code).toBe(0);
    expect(r.out).toContain('Test 1.21');
    expect(r.out).toContain('Hello world');
    expect(r.out).toContain('2/20');
    expect(r.out).toContain('alice');
    expect(r.out).toMatch(/Latency:\s+\d+ ms/);
  });

  it('strips terminal control sequences from server text', async () => {
    const m = await javaMock({ status: { version: { name: 'v\u001b[2J', protocol: 1 }, description: 'hi\u001b]0;pwn\u0007there', players: { max: 1, online: 0 } } });
    mocks.push(m);
    const r = await cli(`127.0.0.1:${m.port}`);
    expect(r.code).toBe(0);
    expect(r.out).not.toMatch(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/);
    expect(r.out).toContain('hi');
  });

  it('prints JSON with --json', async () => {
    const m = await javaMock();
    mocks.push(m);
    const r = await cli(`127.0.0.1:${m.port}`, '--json', '--no-srv');
    expect(JSON.parse(r.out).players.max).toBe(20);
  });

  it('supports --legacy', async () => {
    const m = await legacyMock(legacyPayload('§1\u0000127\u00001.8.9\u0000Legacy MOTD\u00001\u00005'));
    mocks.push(m);
    const r = await cli(`127.0.0.1:${m.port}`, '--legacy');
    expect(r.code).toBe(0);
    expect(r.out).toContain('Legacy MOTD');
  });

  it('supports --bedrock', async () => {
    const m = await bedrockMock(() => bedrockPong('MCPE;Bedrock MOTD;766;1.21.2;1;8;1;Lvl;Survival;1;19132;19133'));
    mocks.push(m);
    const r = await cli(`127.0.0.1:${m.port}`, '--bedrock');
    expect(r.code).toBe(0);
    expect(r.out).toContain('Bedrock MOTD');
    expect(r.out).toContain('Lvl');
  });

  it('exits 1 with a readable message on failure', async () => {
    const m = await javaMock({ silent: true });
    mocks.push(m);
    const r = await cli(`127.0.0.1:${m.port}`, '--timeout', '100');
    expect(r.code).toBe(1);
    expect(r.err).toContain('[TIMEOUT]');
  });

  it('emits a JSON error object with --json', async () => {
    const m = await javaMock({ silent: true });
    mocks.push(m);
    const r = await cli(`127.0.0.1:${m.port}`, '--timeout', '100', '--json');
    expect(JSON.parse(r.err).error.code).toBe('TIMEOUT');
  });

  it('exits 2 on bad usage', async () => {
    expect((await cli()).code).toBe(2);
    expect((await cli('a', 'b')).code).toBe(2);
    expect((await cli('a', '--bogus')).code).toBe(2);
    expect((await cli('a', '--timeout', 'abc')).code).toBe(2);
    expect((await cli('a', '--bedrock', '--legacy')).code).toBe(2);
  });

  it('prints help and version', async () => {
    expect((await cli('--help')).out).toContain('Usage:');
    expect((await cli('--version')).out.trim()).toMatch(/^(dev|\d+\.\d+\.\d+)$/);
  });
});
