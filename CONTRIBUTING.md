# Contributing

Thanks for helping out. Bug reports and pull requests are welcome.

## Setup

```sh
npm ci
npm run lint
npm run build
npm test
```

Node 18 or newer is required. All three commands must pass before a pull request is merged; CI runs them on Node 18, 20 and 22.

## Guidelines

- Keep the library dependency-free at runtime. Dev dependencies should stay minimal.
- Treat everything received from a server as untrusted: bound sizes, validate lengths, never trust a field before checking it.
- Tests must not touch the internet. Use the local mock TCP/UDP servers in `test/helpers.ts`.
- Add a test for each bug fix and each new behaviour.
- TypeScript runs in strict mode. Public types are exported from `src/index.ts`.
- Describe user-visible changes in `CHANGELOG.md` under an "Unreleased" heading.

## Reporting bugs

Use the issue templates. Include the Node version, the command or code you ran, and the exact error. Please do not post addresses of servers you do not own.
