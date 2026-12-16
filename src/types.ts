/** Chat component as sent by the server: a string, an object or an array. Kept raw on purpose. */
export type ChatComponent = unknown;

export interface CommonOptions {
  /** Total time budget in milliseconds for the whole operation. Default 5000. */
  timeout?: number;
  /** Abort the ping early. */
  signal?: AbortSignal;
}

export interface JavaPingOptions extends CommonOptions {
  /** Port; overrides a port given in the host string. Default 25565. */
  port?: number;
  /** Resolve `_minecraft._tcp` SRV records when no port is given. Default true. */
  srv?: boolean;
  /** Protocol version announced in the handshake. Default 765. */
  protocolVersion?: number;
  /** Largest packet accepted from the server, in bytes. Default 1 MiB. */
  maxPacketSize?: number;
  /** When the modern ping fails with a protocol/connection error, retry with the legacy ping. Default false. */
  legacyFallback?: boolean;
}

export interface LegacyPingOptions extends CommonOptions {
  port?: number;
}

export interface BedrockPingOptions extends CommonOptions {
  /** Port; overrides a port given in the host string. Default 19132. */
  port?: number;
}

export interface PlayerSample {
  name: string;
  id: string;
}

export interface JavaPingResult {
  edition: 'java';
  /** Host that was actually connected to (after SRV). */
  host: string;
  port: number;
  version: { name: string; protocol: number };
  players: { online: number; max: number; sample: PlayerSample[] };
  /** The server description exactly as sent (string, object or array). */
  description: ChatComponent;
  /** `data:image/png;base64,...` or undefined. */
  favicon: string | undefined;
  enforcesSecureChat: boolean | undefined;
  /** Round trip of the ping/pong exchange in ms (falls back to the status round trip when the server skips the pong). */
  latency: number;
  /** True when a real pong was received. */
  pongReceived: boolean;
  /** The parsed JSON status object. */
  raw: Record<string, unknown>;
}

export interface LegacyPingResult {
  edition: 'legacy';
  host: string;
  port: number;
  /** `1.6` style reply (with protocol and version) or `beta` reply (MOTD and counts only). */
  format: 'v1.4' | 'beta';
  protocol: number | undefined;
  version: string | undefined;
  motd: string;
  players: { online: number; max: number };
  latency: number;
}

export interface BedrockPingResult {
  edition: 'bedrock';
  host: string;
  port: number;
  /** `MCPE` (Bedrock) or `MCEE` (Education). */
  brand: string;
  motd: string;
  protocol: number | undefined;
  version: string | undefined;
  players: { online: number; max: number };
  serverId: string | undefined;
  levelName: string | undefined;
  gamemode: string | undefined;
  gamemodeId: number | undefined;
  portV4: number | undefined;
  portV6: number | undefined;
  latency: number;
  /** All semicolon separated fields as received. */
  fields: string[];
}
