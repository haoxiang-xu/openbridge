# Contributing to OpenBridge

Contributions are welcome. You do not need to ask first.

1. Fork the repository and branch from `main`.
2. Follow the conventions: JavaScript only (no TypeScript), inline styles with
   `isDark` from `ConfigContext`, function components, and no direct
   `ipcRenderer` use from React code. Everything the renderer needs from the
   system goes through a `window.*API` bridge in `electron/preload`.
3. Run the tests that cover your change:

   ```bash
   npm test
   npm run test:electron
   ```

   Every Electron test in `electron/tests` has a `.cjs` file and a `.js` twin.
   Keep them in sync.
4. Open a pull request against `main` that says what changed and why.

## Security

The Agent Bridge must stay bound to loopback, and agent credentials must never
reach the renderer, the transcript, or logs. Report a security problem through
a private GitHub security advisory rather than a public issue.

## Licensing

By submitting a contribution, you agree that it may be distributed under the
Apache License 2.0.

Participation is governed by the [Code of Conduct](./CODE_OF_CONDUCT.md).
