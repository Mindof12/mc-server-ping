import { createSocket, type Socket as UdpSocket } from 'node:dgram';
import { createServer, type Server, type Socket } from 'node:net';
import { encodeString, encodeVarInt, framePacket, readVarInt } from '../src/varint';
import { RAKNET_MAGIC } from '../src/bedrock';

export interface Mock {
  port: number;
  close: () => Promise<void>;
}

export function listenTcp(onConnection: (socket: Socket) => void): Promise<Mock & { server: Server }> {
  return new Promise((resolve) => {
    const sockets = new Set<Socket>();
    const server = createServer((s) => {
      sockets.add(s);
      s.on('close', () => sockets.delete(s));
      s.on('error', () => undefined);
      onConnection(s);
    });
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      resolve({
        port,
        server,
        close: () =>
          new Promise<void>((r) => {
            for (const s of sockets) s.destroy();
            server.close(() => r());
          }),
      });
    });
  });
}

export interface Handshake {
  protocol: number;
  host: string;
  port: number;
  nextState: number;
}

export interface JavaMockOptions {
  status?: unknown;
  /** Raw string to send instead of JSON.stringify(status). */
  statusText?: string;
  /** Send the response in chunks of this many bytes. */
  chunkSize?: number;
  /** Do not answer the ping request. */
  skipPong?: boolean;
  /** Send nothing at all. */
  silent?: boolean;
  /** Send these raw bytes instead of a status packet. */
  rawResponse?: Buffer;
  /** Called with the handshake as parsed. */
  onHandshake?: (h: Handshake) => void;
}

export function statusPacket(text: string): Buffer {
  return framePacket(Buffer.concat([encodeVarInt(0), encodeString(text)]));
}

export const sampleStatus = {
  version: { name: 'Test 1.21', protocol: 767 },
  players: { max: 20, online: 2, sample: [{ name: 'alice', id: '00000000-0000-0000-0000-000000000001' }] },
  description: { text: 'Hello ', extra: [{ text: 'world' }] },
  favicon: 'data:image/png;base64,AAAA',
  enforcesSecureChat: true,
};

export function javaMock(options: JavaMockOptions = {}): Promise<Mock> {
  return listenTcp((socket) => {
    let buf: Buffer = Buffer.alloc(0);
    let answered = false;
    socket.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      for (;;) {
        const len = readVarInt(buf, 0);
        if (!len || buf.length < len.size + len.value) return;
        const payload = buf.subarray(len.size, len.size + len.value);
        buf = buf.subarray(len.size + len.value);
        const id = readVarInt(payload, 0)!;
        const body = payload.subarray(id.size);
        if (id.value === 0 && body.length > 0) {
          const proto = readVarInt(body, 0)!;
          const hl = readVarInt(body, proto.size)!;
          const hs = proto.size + hl.size;
          const host = body.subarray(hs, hs + hl.value).toString('utf8');
          const port = body.readUInt16BE(hs + hl.value);
          const nextState = readVarInt(body, hs + hl.value + 2)!.value;
          options.onHandshake?.({ protocol: proto.value, host, port, nextState });
        } else if (id.value === 0 && !answered) {
          answered = true;
          if (options.silent) return;
          const data =
            options.rawResponse ?? statusPacket(options.statusText ?? JSON.stringify(options.status ?? sampleStatus));
          writeChunked(socket, data, options.chunkSize);
        } else if (id.value === 1 && !options.skipPong) {
          socket.write(framePacket(Buffer.concat([encodeVarInt(1), body])));
        }
      }
    });
  });
}

function writeChunked(socket: Socket, data: Buffer, chunkSize?: number): void {
  socket.setNoDelay(true);
  if (!chunkSize) {
    socket.write(data);
    return;
  }
  // Fragment the first bytes (length prefix, packet id, string length) and send the rest at once.
  const head = Math.min(data.length, 24);
  let i = 0;
  const next = () => {
    if (socket.destroyed) return;
    if (i >= head) {
      if (head < data.length) socket.write(data.subarray(head));
      return;
    }
    socket.write(data.subarray(i, Math.min(i + chunkSize, head)));
    i += chunkSize;
    setTimeout(next, 3);
  };
  next();
}

export function legacyPayload(text: string): Buffer {
  const body = Buffer.from(text, 'utf16le').swap16();
  const head = Buffer.alloc(3);
  head[0] = 0xff;
  head.writeUInt16BE(text.length, 1);
  return Buffer.concat([head, body]);
}

/** TCP server that answers only the 0xFE 0x01 ping and drops anything else. */
export function legacyMock(reply: Buffer | null): Promise<Mock> {
  return listenTcp((socket) => {
    socket.once('data', (d) => {
      if (d[0] === 0xfe && reply) socket.write(reply);
      else socket.destroy();
    });
  });
}

export function bedrockPong(ad: string, opts: { magic?: Buffer; id?: number; lengthOverride?: number } = {}): Buffer {
  const text = Buffer.from(ad, 'utf8');
  const head = Buffer.alloc(1 + 8 + 8);
  head[0] = opts.id ?? 0x1c;
  const len = Buffer.alloc(2);
  len.writeUInt16BE(opts.lengthOverride ?? text.length);
  return Buffer.concat([head, opts.magic ?? RAKNET_MAGIC, len, text]);
}

export function bedrockMock(reply: ((req: Buffer) => Buffer | null) | null): Promise<Mock & { requests: Buffer[] }> {
  return new Promise((resolve) => {
    const requests: Buffer[] = [];
    const sock: UdpSocket = createSocket('udp4');
    sock.on('message', (msg, rinfo) => {
      requests.push(msg);
      const out = reply?.(msg);
      if (out) sock.send(out, rinfo.port, rinfo.address);
    });
    sock.bind(0, '127.0.0.1', () => {
      resolve({ port: sock.address().port, requests, close: () => new Promise<void>((r) => sock.close(() => r())) });
    });
  });
}
