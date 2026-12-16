import { promises as dns } from 'node:dns';
import { isIP } from 'node:net';

export interface SrvRecord {
  name: string;
  port: number;
  priority: number;
  weight: number;
}

export type SrvResolver = (name: string) => Promise<SrvRecord[]>;

/**
 * Pick one record the way RFC 2782 describes: lowest priority first, then a
 * weighted random choice inside that priority. `random` is injectable for tests.
 */
export function selectSrvRecord(
  records: readonly SrvRecord[],
  random: () => number = Math.random,
): SrvRecord | null {
  const usable = records.filter((r) => r.name && r.name !== '.' && r.port > 0 && r.port <= 65535);
  if (usable.length === 0) return null;
  const best = Math.min(...usable.map((r) => r.priority));
  const group = usable.filter((r) => r.priority === best);
  const total = group.reduce((sum, r) => sum + r.weight, 0);
  if (total <= 0) return group[Math.floor(random() * group.length)] ?? null;
  let pick = random() * total;
  for (const r of group) {
    if (pick < r.weight) return r;
    pick -= r.weight;
  }
  return group[group.length - 1] ?? null;
}

/**
 * Look up `_minecraft._tcp.<host>`. Returns the chosen target (trailing dot
 * removed) or `null` when there is no record, the host is an IP literal, or
 * the lookup fails. Lookup errors are deliberately swallowed: SRV is an
 * optional hint and the caller falls back to the plain host and port.
 */
export async function resolveSrv(
  host: string,
  resolver: SrvResolver = (name) => dns.resolveSrv(name),
  random: () => number = Math.random,
): Promise<{ host: string; port: number } | null> {
  if (isIP(host) !== 0 || host === 'localhost') return null;
  let records: SrvRecord[];
  try {
    records = await resolver(`_minecraft._tcp.${host}`);
  } catch {
    return null;
  }
  const chosen = selectSrvRecord(records, random);
  if (!chosen) return null;
  return { host: chosen.name.replace(/\.$/, ''), port: chosen.port };
}
