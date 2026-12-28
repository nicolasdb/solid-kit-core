# Packaging a Core Block

Code moves into solid-kit-core when it follows the Solid spec or server **and** at least two apps already use it. Look, words, screens and deploy files stay in the app.

Why: copied sign-in code drifted, each copy with fixes the others lacked. Protocol code must change the same way everywhere, so one fix reaches every app by a version bump.

**The block**

- Export everything from `src/index.ts`, types included; there is one entry point
- Import inside the package with the extension: `./auth.js`
- No side effects on import: the app calls `createAuth(...)` or `defineSolidAccount()`
- Importing must not throw without a DOM
- The app passes in what is its own (`sessionId`, `clientName`, storage key); throw if a required key is missing
- Ship no CSS: a custom element uses light DOM and documented class names
- An element reports choices as events; the app acts on them
- `@inrupt/*` are peer dependencies, so app and core share one copy and one session
- Tests sit beside the code (`src/<name>.test.ts`); document exports, events and storage keys in the README

**The release**

- Semver: a patch never changes what an app calls, a minor only adds, a major says in `CHANGELOG.md` what an app must do
- Bump `package.json`, add the `CHANGELOG.md` section, merge, then tag `v<version>` on `main`
- `npm run verify` must pass; the tarball holds only `dist/`, README, CHANGELOG, LICENSE and `package.json`
- Apps pin the release asset, never a branch:

```json
"solid-kit-core": "https://github.com/nicolasdb/solid-kit-core/releases/download/v0.3.2/solid-kit-core-0.3.2.tgz"
```

- Unit tests don't cover real sign-in: a version is validated once one app has run its `docs/manual-tests.md`
