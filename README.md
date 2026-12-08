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
npm install https://github.com/nicolasdb/solid-kit-core/releases/download/v0.2.0/solid-kit-core-0.2.0.tgz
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

## `<solid-account>`

Who is signed in, and the way to another WebID, as one menu: the
backoffice's account menu as a custom element. Light DOM, and the package
ships **no CSS**: the app's skin styles these class names, which are the
backoffice's, so its CSS applies as is:

`account`, `account-menu` (the `<details>`), `avatar`, `avatar-dot`,
`account-name`, `caret`, `account-pop`, `account-sec`, `menu-link`,
`pill`, `meta`, `switch-list`, `switch-row`, `switch-pick`,
`switch-forget`, `account-signin`, `account-prompt`.

Registration is explicit, once, anywhere before it is used; a second call
is harmless:

```ts
import { defineSolidAccount } from "solid-kit-core";
defineSolidAccount(); // <solid-account>; defineSolidAccount("my-account") for another tag
```

Properties (each one redraws, and an open menu stays open):

| Property | |
|---|---|
| `webId` | Signed in as this WebID; `null` or `""` shows the sign-in button. |
| `name` | The name shown; the WebID, shortened (`shortWebId`), when `null`. |
| `identities` | The app's `createIdentities(...)` store: the other WebIDs are listed, each with "Forget". Without it, no list. |
| `links` | The app's own links under the name: `{ label, href, note? }`. Only an http(s), mailto or relative `href` is drawn as a link; any other is shown as text. |
| `todo` | Steps left: a dot on the avatar and a count in its label. |
| `prompt`, `signInLabel` | Signed out: the words before the button, and its label (default "Sign in"). |

Events bubble and are composed, none can be cancelled. The element never
signs anyone in or out: it says what was chosen, and the app does it, since
it has its own state to clear first. Forgetting a remembered WebID is the
one thing it does itself, in the store it was given.

| Event | `detail` | When |
|---|---|---|
| `solid-account-signin` | – | Signed out, the button. |
| `solid-account-switch` | `{ kind: "identity", identity }`, `{ kind: "another" }`, `{ kind: "provider" }` | A remembered WebID, "Another WebID…", "Another provider…". |
| `solid-account-signout` | – | "Sign out". |
| `solid-account-forget` | `{ webIds }` | After the store forgot them. |

Wired to the app's session. This assumes the app made `const auth = createAuth(...)`
(with the `src/lib/auth.ts` shim above, call its `switchTo` and `logout`
directly); the names in `<angle brackets>` are the app's own:

```ts
const identities = createIdentities("myapp:identities");
const account = document.querySelector("solid-account")!;
Object.assign(account, { webId: <webId>, name: <name>, identities, links: [{ label: "Your profile", href: "#/you" }] });

account.addEventListener("solid-account-signin", () => <showSignIn>());
account.addEventListener("solid-account-signout", async () => {
  <clearAppState>(); // the app's own memory first
  await auth.logout();
});
account.addEventListener("solid-account-switch", async (e) => {
  const choice = e.detail;
  if (choice.kind === "identity") await auth.switchTo(choice.identity.issuer || choice.identity.webId);
  else if (choice.kind === "another") await auth.switchTo(<currentIssuer>); // same provider, another account
  else {
    await auth.logout(); // another provider: start from the app's sign-in screen
    <showSignIn>();
  }
});
```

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
