# solid-kit-core

The protocol-shaped part of solid-kit, shared as a versioned package rather
than copied: Solid sign-in with any provider (an issuer URL or a WebID),
switching WebID, and the identities remembered on this browser.

Why a package, and why only this: solid-kit ADR 015 (it supersedes ADR 004,
"the kit is copied"). Code that changes when the spec or the server changes,
identically for every app, lives here. The look, the screens and the deploy
files stay copied from the kit, because they are meant to differ per app.

## Use it

Apps depend on the release asset, pinned by version (like an image tag):

```sh
npm install https://github.com/nicolasdb/solid-kit-core/releases/download/v0.1.0/solid-kit-core-0.1.0.tgz
npm install @inrupt/solid-client@^3 @inrupt/solid-client-authn-browser@^5   # peer dependencies
```

The Inrupt libraries are peer dependencies: the app has exactly one copy, so
the session this package owns is the one the app's own Inrupt calls see.

Keep the app's `src/lib/auth.ts` as a short file that makes the app's one
session, so every `import { authFetch } from "./auth"` and every
`vi.mock("./auth")` in the app keeps working:

```ts
import { createAuth } from "solid-kit-core";
import { APP_NAME, SESSION_ID } from "../config";

export {
  clientIdFor, discoverOidcIssuer, redirectUrlFrom, resolveOidcIssuer, restoredAddress, type LoginState,
} from "solid-kit-core";

const auth = createAuth({ sessionId: SESSION_ID, clientName: APP_NAME });
export const { completeLogin, loginWithIdentifier, switchTo, logout, endAppSession, getSession, authFetch } = auth;
```

`SESSION_ID` **must be unique per app**: two apps on one origin sharing an id
clobber each other's tokens. For "Switch WebID", `createIdentities("<app>:identities")`.

## What it does not cover

Unit tests pin the issuer messages, the Client ID Document rules, the storage
key, the order of a switch, and the remembered identities. Signing in against a
real provider is not covered: each app's `docs/manual-tests.md` is, and a
version is not validated until that has been run in one app.

## Develop

```sh
npm ci
npm run verify   # typecheck, tests (vitest, jsdom), build to dist/
```

A change goes through a pull request into `main`; CI runs `verify` and checks
the tarball. A release: bump `version` in `package.json`, add its section to
`CHANGELOG.md`, merge, then tag `v<version>` on `main`. The tag's workflow
publishes `solid-kit-core-<version>.tgz` on the release.
