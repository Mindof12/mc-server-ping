import { ProtocolError } from './errors';

/** Encode a signed 32-bit integer as a Minecraft VarInt (1 to 5 bytes). */
export function encodeVarInt(value: number): Buffer {
  let v = value | 0;
  const out: number[] = [];
  do {
    let byte = v & 0x7f;
    v >>>= 7;
    if (v !== 0) byte |= 0x80;
    out.push(byte);
  } while (v !== 0);
  return Buffer.from(out);
}

/**
 * Read a VarInt at `offset`. Returns `null` when the buffer ends before the
 * VarInt is complete (more bytes are needed) and throws when it is longer
 * than 5 bytes.
 */
export function readVarInt(buf: Buffer, offset = 0): { value: number; size: number } | null {
  let result = 0;
  for (let i = 0; i < 5; i++) {
    const idx = offset + i;
    if (idx >= buf.length) return null;
    const byte = buf[idx] as number;
    result |= (byte & 0x7f) << (7 * i);
    if ((byte & 0x80) === 0) return { value: result | 0, size: i + 1 };
  }
  throw new ProtocolError('VarInt is longer than 5 bytes');
}

/** Encode a string as VarInt length + UTF-8 bytes. */
export function encodeString(value: string): Buffer {
  const data = Buffer.from(value, 'utf8');
  return Buffer.concat([encodeVarInt(data.length), data]);
}

/** Wrap a packet body (id + fields) with its VarInt length prefix. */
export function framePacket(body: Buffer): Buffer {
  return Buffer.concat([encodeVarInt(body.length), body]);
}
