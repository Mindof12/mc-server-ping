import { describe, expect, it } from 'vitest';
import { InvalidAddressError, ProtocolError, formatAddress, parseAddress } from '../src';
import { encodeString, encodeVarInt, framePacket, readVarInt } from '../src/varint';

describe('varint', () => {
  it.each([0, 1, 127, 128, 255, 25565, 2097151, 2147483647])('round trips %i', (n) => {
    const enc = encodeVarInt(n);
    expect(readVarInt(enc)).toEqual({ value: n, size: enc.length });
  });

  it('encodes known vectors', () => {
    expect([...encodeVarInt(300)]).toEqual([0xac, 0x02]);
    expect([...encodeVarInt(-1)]).toEqual([0xff, 0xff, 0xff, 0xff, 0x0f]);
  });

  it('round trips negative values using 5 bytes', () => {
    expect(readVarInt(encodeVarInt(-1))).toEqual({ value: -1, size: 5 });
    expect(readVarInt(encodeVarInt(-2147483648))?.value).toBe(-2147483648);
  });

  it('returns null for an incomplete varint', () => {
    expect(readVarInt(Buffer.from([0x80, 0x80]))).toBeNull();
    expect(readVarInt(Buffer.alloc(0))).toBeNull();
  });

  it('throws on a varint longer than 5 bytes', () => {
    expect(() => readVarInt(Buffer.from([0x80, 0x80, 0x80, 0x80, 0x80, 0x01]))).toThrow(ProtocolError);
  });

  it('reads at an offset', () => {
    expect(readVarInt(Buffer.from([0xff, 0xac, 0x02]), 1)).toEqual({ value: 300, size: 2 });
  });

  it('frames strings and packets', () => {
    expect([...encodeString('hi')]).toEqual([2, 0x68, 0x69]);
    expect([...framePacket(Buffer.from([0, 1]))]).toEqual([2, 0, 1]);
  });
});

describe('parseAddress', () => {
  it('parses a bare host', () => {
    expect(parseAddress('example.com')).toEqual({ host: 'example.com', port: undefined });
  });
  it('parses host:port', () => {
    expect(parseAddress('example.com:25566')).toEqual({ host: 'example.com', port: 25566 });
  });
  it('parses bracketed IPv6 with a port', () => {
    expect(parseAddress('[::1]:25565')).toEqual({ host: '::1', port: 25565 });
  });
  it('parses bracketed IPv6 without a port', () => {
    expect(parseAddress('[2001:db8::2]')).toEqual({ host: '2001:db8::2', port: undefined });
  });
  it('treats a bare IPv6 literal as a host without a port', () => {
    expect(parseAddress('2001:db8::1')).toEqual({ host: '2001:db8::1', port: undefined });
  });
  it('trims whitespace around the input', () => {
    expect(parseAddress('  a.b:1  ')).toEqual({ host: 'a.b', port: 1 });
  });
  it.each(['', ' ', ':25565', 'host:0', 'host:70000', 'host:abc', 'host:', '[::1', '[::1]x', '[host]:25565', 'a b:1'])(
    'rejects %j',
    (input) => {
      expect(() => parseAddress(input)).toThrow(InvalidAddressError);
    },
  );
  it('formats addresses and brackets IPv6', () => {
    expect(formatAddress('a.b', 1)).toBe('a.b:1');
    expect(formatAddress('::1', 2)).toBe('[::1]:2');
  });
});
