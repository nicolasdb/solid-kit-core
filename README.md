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
npm install https://github.com/nicolasdb/solid-kit-core/releases/download/v0.3.2/solid-kit-core-0.3.2.tgz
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
  clientIdFor, discoverOidcIssuer, redirectUrlFrom, resolveOidcIssuer, restoredAddress, type LoginState, type SwitchTarget,
} from "solid-kit-core";

const auth = createAuth({ sessionId: SESSION_ID, clientName: APP_NAME });
export const { completeLogin, loginWithIdentifier, switchTo, logout, endAppSession, getSession, authFetch } = auth;
```

`SESSION_ID` **must be unique per app**: two apps on one origin sharing an id
clobber each other's tokens. For "Switch WebID", `createIdentities("<app>:identities")`.

`createAuth` options:

| Option | |
|---|---|
| `sessionId` | Required. The session's storage key, unique per app. |
| `clientName` | Required. The name a provider shows when this deploy has no Client ID Document. |
| `restoreAddress` | Default `true`: after a reload restores the session (a round trip through the provider, which returns without the `#…`), the address bar is put back where it was (`restoredAddress`, same origin only). Set `false` in an app without hash routes, or one that restores its own address. |

`withLoginHint(authorizationUrl, webId)` returns the authorization URL with
`login_hint` set to that WebID; core uses it for every sign-in to a known
WebID (see "Switching WebID").

## Remembered identities

`createIdentities(key)` keeps the WebIDs signed in on this browser, for
"Switch WebID" and `<solid-account>`. `key` is the app's own
(`"backoffice:identities"`): apps on one origin share localStorage, and a
shared list would offer one app's accounts in another.

```ts
interface Identity { webId: string; issuer: string; name: string | null } // issuer "" while unknown
```

| Member | |
|---|---|
| `list()` | Most recent first, at most `MAX_IDENTITIES` (8). Malformed or duplicate entries are dropped. |
| `remember({ webId, issuer?, name? })` | Puts this WebID first; a field left out keeps what was known. |
| `forget(webId)`, `forgetAll()` | The only ways an identity leaves the list: signing out keeps it. |
| `key` | The storage key given. |

Only those three fields are ever stored: no token, nothing on a pod.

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

Signed out, with WebIDs remembered in `identities`, they are listed between
the prompt and the button: the same `switch-list` / `switch-row` /
`switch-pick` / `switch-forget` rows and the same events as the signed-in
menu (no "Forget these"). The list sits directly in `div.account`, not in an
`.account-pop`: a skin that styles the rows only inside the pop-up needs a
rule for `.account > .switch-list` too. Nothing remembered: just the prompt
and the button, as before.

Events bubble and are composed, none can be cancelled. The element never
signs anyone in or out: it says what was chosen, and the app does it, since
it has its own state to clear first. Forgetting a remembered WebID is the
one thing it does itself, in the store it was given.

| Event | `detail` | When |
|---|---|---|
| `solid-account-signin` | – | Signed out, the button. |
| `solid-account-switch` | `{ kind: "identity", identity }`, `{ kind: "another" }`, `{ kind: "provider" }` | A remembered WebID (signed in or out), "Another WebID…", "Another provider…". |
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
  // The identity itself, not its issuer: silent when it can be (see "Switching WebID").
  if (choice.kind === "identity") await auth.switchTo({ webId: choice.identity.webId, issuer: choice.identity.issuer });
  else if (choice.kind === "another") await auth.switchTo(<currentIssuer>); // same provider, another account
  else {
    await auth.logout(); // another provider: start from the app's sign-in screen
    <showSignIn>();
  }
});
```

## Switching WebID

`switchTo` takes a string or a `SwitchTarget`:

```ts
interface SwitchTarget { webId: string; issuer?: string } // an Identity fits as it is
switchTo(target: string | SwitchTarget): Promise<void>
```

- **A string** (an issuer URL or a WebID): end this app's session, then a
  normal sign-in, where the provider shows its WebID picker. As in 0.1 and 0.2.
- **A `SwitchTarget`** (a remembered WebID; its issuer is read from the
  profile when empty):
  - **Another issuer** than the current session's, served over https (or
    http on localhost / 127.0.0.1, for a local provider), and this deploy
    has a Client ID Document (`clientIdFor`): a silent sign-in
    (`prompt=none`). A silent sign-in shows nothing to confirm, so a
    plain-http provider elsewhere always gets the normal sign-in.
    A provider that still has the person's cookie and grant answers with no
    page at all. The current session stays until the answer.
  - **The same issuer**: a normal sign-in. Silent would hand back the account
    last chosen at that provider, not the one asked for.
  - **Every sign-in for a known WebID sends it as `login_hint`** (since
    0.3.2): a provider that reads it may preselect that WebID on its page
    (solid-css-overlay does, among the account's own WebIDs; solid-kit ADR
    016). It never grants anything by itself; others ignore it.
  - **An issuer that last gave this app another WebID** (a provider where
    one person has several, e.g. Community Solid Server's WebID picker): a
    normal sign-in, for the same reason. Since 0.3.1; before, the silent try
    came back with the wrong WebID and fell back, one round trip later.
  - **No Client ID Document** (dynamic registration, e.g. localhost): a normal
    sign-in, since a registration does not survive one.

After a silent sign-in, `completeLogin` checks the answer. The WebID asked
for: signed in, as usual. Another WebID, an error (`interaction_required`
when the provider session ended, `login_required`, `consent_required`…), or
an answer the session library could not process: a normal sign-in to that issuer starts at once, and `completeLogin` resolves
`{ loggedIn: false, webId: null, redirecting: true }`. That sign-in is never
silent, so it happens once and cannot loop. With `redirecting`, render
nothing and keep the splash: the page is leaving for the provider.

```ts
const state = await auth.completeLogin();
if (state.redirecting) return; // keep the splash
```

When a silent switch fails, Inrupt still emits `EVENTS.ERROR` on the
session: an app that shows a message on that event should not show it when
`completeLogin` resolves `redirecting`.

## Storage keys

What core keeps, and nothing more (the session itself is in the Inrupt
library's own storage, under `sessionId`):

| Key | Storage | Contents | Lifetime |
|---|---|---|---|
| `<sessionId>:issuer` | localStorage | The current session's issuer. | Written when a sign-in starts; removed when `completeLogin` finds no session, and on `logout` / `endAppSession`. A shortcut only: a stale value is caught by the WebID check. |
| `<sessionId>:switch` | sessionStorage (this tab) | The silent switch in flight, `{ webId, issuer }`. | Removed as soon as `completeLogin` reads it. |
| `<sessionId>:last` | localStorage | The WebID each issuer last gave this app, `{ issuer: webId }`, issuer without trailing slash, at most 16 issuers (oldest dropped). | Kept across sign-outs, like the provider's own choice. A shortcut only: a stale value costs one round trip, or shows the picker once. |
| the `createIdentities` key (e.g. `backoffice:identities`) | localStorage | Up to 8 `{ webId, issuer, name }`, most recent first. | Until `forget` / `forgetAll`. |

Blocked storage (a sandboxed frame, privacy settings) reads as empty and
drops writes: none of these is what the session depends on.

## What it does not cover

Unit tests pin the issuer messages, the Client ID Document rules, the storage
key, the order of a switch, which switch is silent and what follows its
answer, and the remembered identities. Signing in against a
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
