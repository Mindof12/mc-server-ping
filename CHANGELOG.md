# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/).

## [0.1.0] - 2026-12-16

### Added
- Java Edition Server List Ping (`pingJava`) with VarInt framing, JSON parsing and ping/pong latency.
- Legacy 1.4 to 1.6 ping (`pingLegacy`) and an opt-in `legacyFallback` for `pingJava`.
- Bedrock RakNet unconnected ping (`pingBedrock`) with advertisement parsing.
- Optional `_minecraft._tcp` SRV lookup with priority and weight selection.
- `host:port` parsing including bracketed IPv6.
- Timeouts, `AbortSignal` support, packet size limits and typed errors.
- `mcping` command line tool with human and JSON output.
- ESM and CJS builds with type declarations.
