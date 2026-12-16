# mc-ping-kit

Zero-dependency TypeScript library and CLI for querying Minecraft servers. It speaks the Java Edition Server List Ping (modern and legacy) and the Bedrock RakNet unconnected ping, and returns typed results and typed errors.

- Java Edition status: handshake, status request, JSON parse, ping/pong latency.
- Legacy Java ping (`0xFE 0x01`, clients 1.4 to 1.6 and the older beta format), as a standalone call or as an opt-in fallback.
- Bedrock `unconnected ping` over UDP with MOTD field parsing.
- Optional `_minecraft._tcp` SRV lookup for Java through `node:dns`.
- `host:port` parsing including IPv6 brackets.
- Timeouts, `AbortSignal`, bounded packet sizes, defensive parsing of untrusted server data.
- ESM + CJS builds, bundled type declarations, no runtime dependencies. Node 18 or newer.

## Install

```sh
npm install mc-ping-kit
# or run the CLI without installing
npx mc-ping-kit example.com
```

The package installs a `mcping` command.

## Quick start

```ts
import { pingJava, pingBedrock, flattenDescription } from 'mc-ping-kit';

const status = await pingJava('example.com', { timeout: 3000 });
console.log(status.version.name, `${status.players.online}/${status.players.max}`);
console.log(flattenDescription(status.description));
console.log(`${Math.round(status.latency)} ms`);

const bedrock = await pingBedrock('example.com:19132');
console.log(bedrock.motd, bedrock.players);
```

CommonJS works too: `const { pingJava } = require('mc-ping-kit')`.

Cancelling:

```ts
const ac = new AbortController();
setTimeout(() => ac.abort(), 1000);
await pingJava('example.com', { signal: ac.signal }); // rejects with AbortError
```

Handling errors:

```ts
import { pingJava, McPingError, TimeoutError } from 'mc-ping-kit';

try {
  await pingJava('example.com');
} catch (err) {
  if (err instanceof TimeoutError) console.log('too slow');
  else if (err instanceof McPingError) console.log(err.code, err.message);
  else throw err;
}
```

## CLI

```
mcping <host[:port]> [--bedrock] [--legacy] [--json] [--timeout ms]
```

| Option | Meaning |
| --- | --- |
| `--bedrock` | Bedrock Edition over UDP (default port 19132) |
| `--legacy` | Pre-1.7 Java ping (`0xFE 0x01`) |
| `--fallback` | Java ping that retries with the legacy ping on protocol or connection failure |
| `--no-srv` | Skip the SRV lookup |
| `--json` | Print the result (or `{"error": {...}}` on failure) as JSON |
| `--timeout <ms>` | Total time budget, default 5000 |
| `-h`, `--help` / `-v`, `--version` | Help and version |

Exit codes: `0` success, `1` ping failed, `2` bad usage.

```
$ mcping example.com
Server:   example.com:25565 (java)
Version:  1.21 (protocol 767)
MOTD:     A Minecraft Server
Players:  2/20
Sample:   alice, bob
Latency:  41 ms
```

## API reference

All functions return promises and reject with a `McPingError` subclass.

### `pingJava(host, options?)`

`host` may include a port (`host:25565`, `[::1]:25565`). Options:

| Option | Default | Description |
| --- | --- | --- |
| `port` | 25565 | Overrides a port in `host`. |
| `timeout` | 5000 | Total budget in ms (SRV lookup, connect and exchange). |
| `signal` | none | `AbortSignal`. |
| `srv` | `true` | Look up `_minecraft._tcp.<host>` when no port was given. Failures are ignored. |
| `protocolVersion` | 765 | Protocol number sent in the handshake. |
| `maxPacketSize` | 1 MiB | Larger packets are rejected before being buffered. |
| `legacyFallback` | `false` | Retry with the legacy ping after a protocol or connection error. |

Result (`JavaPingResult`): `host`, `port`, `version {name, protocol}`, `players {online, max, sample[]}`, `description` (the raw chat component), `favicon` (data URL or `undefined`), `enforcesSecureChat`, `latency` (ms), `pongReceived`, `raw` (parsed JSON). If the server answers the status request but never the ping, the call still succeeds, `pongReceived` is `false` and `latency` is the status round trip.

### `pingLegacy(host, options?)`

Options: `port`, `timeout`, `signal`. Result: `format` (`'v1.4'` or `'beta'`), `protocol`, `version`, `motd`, `players {online, max}`, `latency`.

### `pingBedrock(host, options?)`

Options: `port` (default 19132), `timeout`, `signal`. Result: `brand` (`MCPE` or `MCEE`), `motd`, `protocol`, `version`, `players`, `serverId`, `levelName`, `gamemode`, `gamemodeId`, `portV4`, `portV6`, `latency`, `fields` (all advertisement fields).

### `ping(host, { edition })`

Thin dispatcher: `edition` is `'java'` (default), `'legacy'` or `'bedrock'`.

### Helpers

- `parseAddress(input)` returns `{ host, port }` (`port` is `undefined` when absent). `formatAddress(host, port)` is the inverse.
- `resolveSrv(host, resolver?)` and `selectSrvRecord(records, random?)` implement the SRV lookup and the priority/weight choice.
- `flattenDescription(component, keepFormatting?)` turns a chat component into plain text.
- `parseLegacyString`, `parseBedrockAdvertisement`, `parseUnconnectedPong`, `buildUnconnectedPing`, `encodeVarInt`, `readVarInt` for building your own tooling.

### Errors

| Class | `code` | When |
| --- | --- | --- |
| `InvalidAddressError` | `INVALID_ADDRESS` | Unparseable host or port string |
| `InvalidOptionError` | `INVALID_OPTION` | Bad timeout, port or size option |
| `ConnectionError` | `CONNECTION` | Refused, reset, DNS failure, closed too early |
| `TimeoutError` | `TIMEOUT` | Budget exhausted (`timeoutMs`) |
| `AbortError` | `ABORTED` | Signal aborted |
| `ProtocolError` | `PROTOCOL`, `PACKET_TOO_LARGE` | Invalid or oversized data from the server |

## Limitations

- Java status only; there is no login, query protocol (GS4) or RCON support.
- Bedrock uses a single datagram with no retries, so a lost UDP packet shows up as a timeout. Datagrams from any other address or port are ignored; a malformed reply from the target raises `ProtocolError`. Note: `favicon` is only returned if it is a `data:image/` URL.
- The legacy ping does not send the 1.6 plugin-message extension, only `0xFE 0x01`.
- IPv6 is supported for connecting; SRV records are only queried for hostnames.
- The description is returned raw. `flattenDescription` handles `text`, `extra` and `translate` keys but does not resolve translation strings.
- Tests use local mock servers only; the library has not been verified against every server implementation or proxy.

## Development

```sh
npm ci
npm run lint    # tsc --noEmit
npm run build   # tsup, ESM + CJS + types + CLI
npm test        # vitest, local mock TCP/UDP servers, no internet
```

## License

MIT
