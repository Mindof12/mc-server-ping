import { pingBedrock } from './bedrock';
import { pingJava } from './java';
import { pingLegacy } from './legacy';
import type {
  BedrockPingOptions,
  BedrockPingResult,
  JavaPingOptions,
  JavaPingResult,
  LegacyPingOptions,
  LegacyPingResult,
} from './types';

export { pingJava, pingLegacy, pingBedrock };
export { parseLegacyString, LEGACY_PING_REQUEST } from './legacy';
export {
  parseBedrockAdvertisement,
  parseUnconnectedPong,
  buildUnconnectedPing,
  RAKNET_MAGIC,
} from './bedrock';
export { parseAddress, formatAddress } from './address';
export { resolveSrv, selectSrvRecord } from './srv';
export type { SrvRecord, SrvResolver } from './srv';
export { flattenDescription } from './description';
export { stripFormatting } from './util';
export { encodeVarInt, readVarInt, encodeString, framePacket } from './varint';
export {
  McPingError,
  InvalidAddressError,
  InvalidOptionError,
  ConnectionError,
  TimeoutError,
  AbortError,
  ProtocolError,
} from './errors';
export type { McPingErrorCode } from './errors';
export type * from './types';

/** Options for the generic `ping` helper. */
export type PingOptions = (JavaPingOptions | LegacyPingOptions | BedrockPingOptions) & {
  edition?: 'java' | 'legacy' | 'bedrock';
};

/** Convenience wrapper that picks the protocol from `options.edition` (default `java`). */
export function ping(host: string, options: JavaPingOptions & { edition?: 'java' }): Promise<JavaPingResult>;
export function ping(host: string, options: LegacyPingOptions & { edition: 'legacy' }): Promise<LegacyPingResult>;
export function ping(host: string, options: BedrockPingOptions & { edition: 'bedrock' }): Promise<BedrockPingResult>;
export function ping(host: string): Promise<JavaPingResult>;
export function ping(
  host: string,
  options: PingOptions = {},
): Promise<JavaPingResult | LegacyPingResult | BedrockPingResult> {
  const { edition, ...rest } = options;
  if (edition === 'bedrock') return pingBedrock(host, rest);
  if (edition === 'legacy') return pingLegacy(host, rest);
  return pingJava(host, rest as JavaPingOptions);
}
