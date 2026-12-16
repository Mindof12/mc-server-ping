import { describe, expect, it } from 'vitest';
import { flattenDescription, resolveSrv, selectSrvRecord, stripFormatting } from '../src';

const rec = (name: string, port: number, priority: number, weight: number) => ({ name, port, priority, weight });

describe('SRV selection', () => {
  it('prefers the lowest priority', () => {
    const r = selectSrvRecord([rec('b', 2, 20, 100), rec('a', 1, 10, 1)], () => 0.5);
    expect(r?.name).toBe('a');
  });
  it('chooses by weight inside a priority', () => {
    const records = [rec('a', 1, 0, 1), rec('b', 2, 0, 3)];
    expect(selectSrvRecord(records, () => 0)?.name).toBe('a');
    expect(selectSrvRecord(records, () => 0.5)?.name).toBe('b');
    expect(selectSrvRecord(records, () => 0.999)?.name).toBe('b');
  });
  it('handles all-zero weights', () => {
    expect(selectSrvRecord([rec('a', 1, 0, 0), rec('b', 2, 0, 0)], () => 0.9)?.name).toBe('b');
  });
  it('returns null for no usable records', () => {
    expect(selectSrvRecord([])).toBeNull();
    expect(selectSrvRecord([rec('.', 1, 0, 0)])).toBeNull();
  });
});

describe('resolveSrv', () => {
  it('queries _minecraft._tcp and strips the trailing dot', async () => {
    let asked = '';
    const out = await resolveSrv('play.example.com', async (n) => {
      asked = n;
      return [rec('mc.example.com.', 25570, 0, 5)];
    });
    expect(asked).toBe('_minecraft._tcp.play.example.com');
    expect(out).toEqual({ host: 'mc.example.com', port: 25570 });
  });
  it('returns null when the resolver fails', async () => {
    expect(await resolveSrv('x.example', async () => Promise.reject(new Error('ENOTFOUND')))).toBeNull();
  });
  it('skips IP literals and localhost without querying', async () => {
    const resolver = async () => {
      throw new Error('should not be called');
    };
    expect(await resolveSrv('127.0.0.1', resolver)).toBeNull();
    expect(await resolveSrv('::1', resolver)).toBeNull();
    expect(await resolveSrv('localhost', resolver)).toBeNull();
  });
});

describe('flattenDescription', () => {
  it('flattens strings, objects, arrays and extras', () => {
    expect(flattenDescription('plain')).toBe('plain');
    expect(flattenDescription({ text: 'a', extra: [{ text: 'b' }, 'c'] })).toBe('abc');
    expect(flattenDescription([{ text: 'x' }, { text: 'y' }])).toBe('xy');
    expect(flattenDescription({ translate: 'some.key' })).toBe('some.key');
  });
  it('strips section-sign codes unless asked to keep them', () => {
    expect(flattenDescription('§aGreen §lBold')).toBe('Green Bold');
    expect(flattenDescription('§aGreen', true)).toBe('§aGreen');
    expect(stripFormatting('§x§1§2plain')).toBe('plain');
  });
  it('tolerates junk', () => {
    expect(flattenDescription(null)).toBe('');
    expect(flattenDescription(42)).toBe('42');
    expect(flattenDescription({ extra: 'nope' })).toBe('');
  });
});
