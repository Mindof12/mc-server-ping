import { parseArgs } from 'node:util';
import { pingBedrock } from './bedrock';
import { flattenDescription } from './description';
import { McPingError } from './errors';
import { pingJava } from './java';
import { pingLegacy } from './legacy';

declare const __VERSION__: string;
const VERSION = typeof __VERSION__ !== 'undefined' ? __VERSION__ : 'dev';

export interface CliIo {
  out: (text: string) => void;
  err: (text: string) => void;
}

export const USAGE = `mcping - query a Minecraft server

Usage:
  mcping <host[:port]> [options]

Options:
  --bedrock          Bedrock Edition (UDP, default port 19132)
  --legacy           Pre-1.7 Java ping (0xFE 0x01)
  --fallback         Java ping, retry with the legacy ping on failure
  --no-srv           Do not look up _minecraft._tcp SRV records
  --json             Print the result as JSON
  --timeout <ms>     Total time budget (default 5000)
  -h, --help         Show this help
  -v, --version      Show the version

Exit codes: 0 success, 1 ping failed, 2 bad usage.
`;

/** Run the CLI. Returns the process exit code. */
export async function run(argv: string[], io: CliIo): Promise<number> {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        bedrock: { type: 'boolean' },
        legacy: { type: 'boolean' },
        fallback: { type: 'boolean' },
        'no-srv': { type: 'boolean' },
        json: { type: 'boolean' },
        timeout: { type: 'string' },
        help: { type: 'boolean', short: 'h' },
        version: { type: 'boolean', short: 'v' },
      },
    });
  } catch (err) {
    io.err(`mcping: ${(err as Error).message}\n\n${USAGE}`);
    return 2;
  }
  const { values, positionals } = parsed;
  if (values.help) {
    io.out(USAGE);
    return 0;
  }
  if (values.version) {
    io.out(`${VERSION}\n`);
    return 0;
  }
  if (positionals.length !== 1) {
    io.err(`mcping: expected exactly one host argument\n\n${USAGE}`);
    return 2;
  }
  if (values.bedrock && values.legacy) {
    io.err('mcping: --bedrock and --legacy cannot be combined\n');
    return 2;
  }
  let timeout: number | undefined;
  if (values.timeout !== undefined) {
    timeout = Number(values.timeout);
    if (!/^\d+$/.test(values.timeout) || timeout <= 0) {
      io.err(`mcping: --timeout needs a positive number of milliseconds, got "${values.timeout}"\n`);
      return 2;
    }
  }
  const host = positionals[0] as string;
  const base = timeout === undefined ? {} : { timeout };

  try {
    let result;
    if (values.bedrock) result = await pingBedrock(host, base);
    else if (values.legacy) result = await pingLegacy(host, base);
    else result = await pingJava(host, { ...base, srv: !values['no-srv'], legacyFallback: !!values.fallback });
    if (values.json) {
      io.out(`${JSON.stringify(result, null, 2)}\n`);
    } else {
      io.out(formatHuman(result));
    }
    return 0;
  } catch (err) {
    if (values.json) {
      const e = err as Error & { code?: string };
      io.err(`${JSON.stringify({ error: { code: e.code ?? 'UNKNOWN', message: e.message } })}\n`);
    } else {
      const code = err instanceof McPingError ? ` [${err.code}]` : '';
      io.err(`mcping: ${(err as Error).message}${code}\n`);
    }
    return 1;
  }
}

type AnyResult = Awaited<ReturnType<typeof pingJava | typeof pingLegacy | typeof pingBedrock>>;

/** Replace terminal control characters (ESC, CSI, OSC, C0/C1, DEL) in server-supplied text. */
export function sanitizeForTerminal(text: string): string {
  return text.replace(/[\u0000-\u001f\u007f-\u009f]/g, '\uFFFD');
}

export function formatHuman(r: AnyResult): string {
  const lines: string[] = [];
  const add = (k: string, v: string) => lines.push(`${(k + ':').padEnd(10)}${sanitizeForTerminal(v)}`);
  add('Server', `${r.host}:${r.port} (${r.edition})`);
  if (r.edition === 'java') {
    add('Version', `${r.version.name} (protocol ${r.version.protocol})`);
    add('MOTD', flattenDescription(r.description).replace(/\r?\n/g, ' | '));
    add('Players', `${r.players.online}/${r.players.max}`);
    if (r.players.sample.length > 0) add('Sample', r.players.sample.map((p) => p.name).join(', '));
    if (r.favicon) add('Favicon', `${Math.round((r.favicon.length * 3) / 4 / 1024 * 10) / 10} KiB data URL`);
  } else if (r.edition === 'legacy') {
    add('Version', r.version ? `${r.version} (protocol ${r.protocol})` : 'unknown (old format)');
    add('MOTD', r.motd);
    add('Players', `${r.players.online}/${r.players.max}`);
  } else {
    add('Version', `${r.version ?? 'unknown'} (protocol ${r.protocol ?? '?'})`);
    add('MOTD', r.motd);
    add('Players', `${r.players.online}/${r.players.max}`);
    if (r.levelName) add('Level', r.levelName);
    if (r.gamemode) add('Gamemode', r.gamemode);
  }
  add('Latency', `${Math.round(r.latency)} ms`);
  return `${lines.join('\n')}\n`;
}
