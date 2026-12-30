# solid-kit-core

Protocol code that Solid apps share as a versioned package rather than copy:
sign-in with any provider (an issuer URL or a WebID), switching WebID, the
identities remembered on this browser, saving a pod document only if nobody
changed it meanwhile, reading documents to show them without downloading
again what has not changed, and showing that a save is under way.

Why a package, and why only this: code that changes when the spec or the
server changes, identically for every app, lives here. The look, the screens
and the deploy files stay in each app, because they are meant to differ.

## Use it

Apps depend on the release asset, pinned by version (like an image tag):

```sh
npm install https://github.com/nicolasdb/solid-kit-core/releases/download/v0.6.0/solid-kit-core-0.6.0.tgz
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

While an operation named with `waiting.run` is running, "Sign out" and every
switch ask first, and the event comes only if the person chooses to go anyway:
see "Asking before the account is left" below.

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
    (solid-css-overlay does, among the account's own WebIDs). It never
    grants anything by itself; others ignore it.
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

## Saving without erasing someone else's change

People, agents and other apps write to the same pod. `createConditional`
reads a document with its version tag (ETag) and saves it with `If-Match`, so
the server refuses the save when the document changed in between.

Keep the app's `src/lib/conditional.ts` as a short file on top of the app's
`src/lib/auth.ts` (above), so every import from `"./conditional"` in the app
keeps working:

```ts
import { createConditional } from "solid-kit-core";
import { authFetch } from "./auth";

export type { ConditionalError, DocumentSnapshot, WriteOptions } from "solid-kit-core";

export const { readWithEtag, writeIfMatch, updateDocument } = createConditional({
  // Looked up at each call, so a test whose vi.mock("./auth") has no authFetch still loads.
  fetch: (input, init) => authFetch(input, init),
});
```

`fetch` is required, and `createConditional` throws without it: the global
fetch would send requests without the person's session.

| Function | |
|---|---|
| `readWithEtag(url)` | Resolves `{ text, etag }` (a `DocumentSnapshot`), past the browser's cache. `etag` is `null` when the server gave none. |
| `writeIfMatch(url, text, etag, contentType?, { overwrite }?)` | One `PUT`, with `If-Match: <etag>`. `contentType` defaults to `text/turtle`. Without an ETag (null, empty or `*`, which means "any version") it sends nothing and throws `no-etag`. |
| `updateDocument(url, transform, contentType?)` | Reads, calls `transform(text)`, saves what it returns. If the document changed in between (412), it does all of that once more on the new text, then gives up. `transform` may run twice, so it must only compute; it returns `null` to give up without saving. |

To change part of a document, use `updateDocument`:

```ts
await updateDocument(url, (text) => text.replace("draft", "published"));
```

For a file that is not Turtle, pass its type as `contentType`, to
`writeIfMatch` and `updateDocument` alike. Otherwise it is sent, and stored by
the server, as `text/turtle`.

To save what an editor holds, keep the ETag of the read that filled it:

```ts
const { text, etag } = await readWithEtag(url); // fill the editor with text
await writeIfMatch(url, edited, etag);          // edited: what the person typed
```

A save changes the ETag, so a second save with the old one gets a 412 caused
by the app's own first save. After each save, read again, and before saving
again compare that text with what was saved: if it differs, someone else
changed the document, and taking only the new ETag could erase their change.

**No ETag, no save.** Without one, nobody can tell whether the document
changed, so the save is refused and the error says why. An app that wants to
replace whatever is there has to ask for it:

```ts
await writeIfMatch(url, text, null, "text/turtle", { overwrite: true });
```

`overwrite` counts only when there is no ETag: with one, `If-Match` is always
sent. `updateDocument` has no such option.

What these functions refuse or see fail is a `ConditionalError`: an `Error`
with a `code`, and the HTTP `status` when there is one.

| `code` | `status` | When |
|---|---|---|
| `no-etag` | – | There was no ETag: nothing was saved. |
| `read-failed` | the server's | The read was refused, e.g. 404: `updateDocument` does not create documents. |
| `write-failed` | the server's | The save was refused. From `writeIfMatch`, 412 means the document changed since the ETag. |
| `conflict` | 412 | `updateDocument` only: the document changed again during the second try. Nothing was saved. |
| `not-found` | – | `updateDocument` only: `transform` returned `null`. Nothing was saved. |

An error thrown by `fetch` itself (no network) or by `transform` comes through
as it is, without these codes. After a `PUT` that got no answer, the save may
or may not have happened: read again to know.

Not covered:

- **Creating a document.** The app sends its own `PUT` with
  `If-None-Match: *`, which fails if the file exists. `overwrite: true` is not
  a safe way to create: it replaces a file someone else just made.
- **Merging.** `updateDocument` runs `transform` again on the newer text; it
  does not compare the two versions.
- **A server that ignores `If-Match`.** The check is the server's.
- **A redirect in answer to a save.** When a login gateway or proxy answers
  the `PUT` with a 303, `fetch` follows it with a `GET`: if that succeeds, the
  save looks done when nothing was saved.
- **ETags the app cannot use.** On another origin, a browser shows the ETag
  only if the server lists it in `Access-Control-Expose-Headers`; otherwise it
  reads as none, and saving is refused. A weak ETag (`W/"…"`) is sent as it is,
  but never matches under HTTP's rules for `If-Match`: expect a 412.

## Reading to show, without downloading twice

`createReader` reads Turtle for the screen. It keeps each document it read in
memory, and on the next read asks the server whether that copy still holds
(`If-None-Match`). If it does, the server answers 304 without the text, and
the app gets the kept one. The server is asked every time, and the copy is
used only when the server says it still holds: not for a document that was
deleted, or that this person may no longer read.

Keep the app's `src/lib/read.ts` as a short file on top of the app's
`src/lib/auth.ts` (above), so its imports from `"./read"` and its
`vi.mock("./auth")` keep working:

```ts
import { createReader } from "solid-kit-core";
import { authFetch } from "./auth";

export const { readTurtle, forgetReads } = createReader({
  fetch: (input, init) => authFetch(input, init), // looked up at each call
});
```

`fetch` is required (`ReaderOptions`), and `createReader` throws without it:
the global fetch would send requests without the person's session. Each
`Reader` has its own copies.

| Function | |
|---|---|
| `readTurtle(url)` | Resolves a `Response`, as `fetch` does: check `ok` before using the text. An unchanged document is a 200 with the kept text and the server's current headers, so `WAC-Allow` says what the person may do now. |
| `forgetReads()` | Drops every copy. A read still under way answers its caller, but nothing of it is kept. |

```ts
const res = await readTurtle(url);
if (res.ok) show(await res.text()); // show: the app's own
```

Call `forgetReads()` whenever the session ends: at sign-out, when switching
WebID, and on "Sign in again" on an error screen.

- **Folders are downloaded in full every time.** An address whose path ends in
  `/` is never kept: Community Solid Server answers 304 for a folder after a
  file in it was edited, and the list would show the old date and size.
- **At most 500 documents** are kept; the one not read for longest goes first.
  A document without an ETag is not kept.
- **Memory only.** Nothing is written to the browser's storage, and a reload
  starts empty.

Not covered:

- **Writing.** Never start a write from what `readTurtle` returned: it could
  erase someone else's change. To change a document, use `updateDocument`,
  which reads it again.
- **Fewer requests.** Only the download is saved: a read on someone else's pod
  still reaches their access log.
- **`response.url`.** It is empty for a document that is kept, from the first
  read on. Use the address the app asked for.
- **Forgetting by itself.** Signing out does not call `forgetReads()`; the app
  does.
- **A provider whose CORS refuses `If-None-Match`.** The read still works, but
  each repeat read costs two requests.
- **A folder asked for without its final `/`.** If a server redirects to the
  folder, it is treated as a document, and its list can show old dates and
  sizes.

## Showing that a save is under way

A save that lasts looks like an app that is stuck, and people then reload or
close the page and leave things half done. Four parts, all in memory:

**The browser asks before the page closes** while `authFetch` is writing (any
method but GET, HEAD and OPTIONS) or a named operation runs. The app does
nothing for it, and the words are the browser's.

**`<solid-waiting>` shows a line** when a save lasts. Place it once, outside
whatever the app redraws, so it stays when the person goes to another screen:

```ts
import { defineSolidWaiting, type SolidWaiting } from "solid-kit-core";

defineSolidWaiting(); // or defineSolidWaiting("my-waiting") for another tag
const line = document.createElement("solid-waiting") as SolidWaiting;
line.words = {
  saving: "Saving…",
  keepOpen: "Don't close this page.",
  slow: "Still working. Your pod is slow to answer.",
  close: "Close",
  running: "Something is still running.",
  wait: "Wait",
  signOutAnyway: "Sign out anyway",
  switchAnyway: "Switch anyway",
  failed: (label, err) => `${label}: ${describePodError(err)}`, // describePodError: the app's own
};
document.body.append(line);
```

`words` (`SolidWaitingWords`) has no defaults: setting it with one missing
throws. Set it before anything is saved: while a named operation runs and no words
were ever set, the question below cannot be asked, and leaving is refused with an
error.

**`waiting.run(key, label, work)` names a long operation**, so the line can say
more than "Saving…":

```ts
import { waiting } from "solid-kit-core";

await waiting.run(`move:${from}`, `Moving ${name}`, async (step) => {
  await move(from, to, (done, total) => step(`Copying ${done} of ${total}…`)); // move: the app's own
}, { running: "A move is still running." });
```

It resolves or rejects as `work` does, with the same error, so the screen's own
error handling stays as it is. While `key` is running, a second call returns
the same promise and does not run its `work`. Give everything that can be tried
again for one thing the same key: a new run takes away the failure of the last.

**Asking before the account is left.** Signing out, or switching WebID, ends the
session a named operation works with, and it can stop half way. So while one
runs, `<solid-account>` asks first: `running` from the options of `run`
(`RunOptions`; without it, `words.running`), then `wait` and `signOutAnyway` or
`switchAnyway`. The app does nothing for it. From a button of the app's own:

```ts
if (await waiting.mayLeave("signout")) await auth.logout(); // or "switch", before switchTo
```

`mayLeave` resolves `true` at once when no named operation runs. `logout`,
`switchTo` and `endAppSession` themselves never ask.

- **Waiting is the default.** It has the focus, and Escape, or the dialog closed
  in any other way, means the same: nothing happens, and nothing is said to the
  app.
- **"Anyway" is the answer for the browser too.** It does not ask "leave this
  page?" about the work the person chose to leave, so a switch can go to the
  provider. A named operation started after that choice counts as usual. A save
  without a name counts again once that work has ended, or somebody has signed
  in: until then core cannot tell it from that work's own.
- **When the work ends, the question goes, and the person is still signed in:**
  they choose again, without a question this time. If the work failed, its
  failure is then in view.
- **Several operations:** each different sentence is said once, and goes as its
  operations end.
- **A redraw does not close it.** It is a modal `<dialog>` at the end of
  `<body>`, above everything else. A `<solid-account>` the app drew again
  meanwhile gets the event.

What the line shows:

| | |
|---|---|
| The first 400 ms | Nothing. |
| Writes nobody named | `saving`, until 1 s has passed without a write. After a sign-out that cut work off: see below. |
| A named operation (`Waiting`) | Its label, the latest `step(text)` and `keepOpen`, until `work` ends, also while nothing is being written. `saving` is not shown meanwhile. |
| After 10 s | `slow` as well. |
| A named operation that failed | `failed(label, error)` and a button, until the person closes it or `key` runs again. `logout` and `endAppSession` take it away too, and hide the operations still running (labels can name files of the account that left), without stopping them: see below. |

The package ships **no CSS**; the app's skin styles these class names:

| Class | |
|---|---|
| `waiting-running` | Holds the lines. Always there, empty when nothing is shown: style `waiting-line`, not this, and never hide it, or a screen reader may miss what is added. |
| `waiting-line` | One wait. In it `waiting-label`, `waiting-step`, `waiting-keep`, `waiting-slow`. |
| `waiting-failures` | Holds the failures, on the same terms. |
| `waiting-failure` | One failure. In it `waiting-reason` and the button, `waiting-close`. |
| `waiting-leave` | The question before the account is left, a `<dialog>`. In it `waiting-leave-text`, and `waiting-leave-choices` with two buttons, `waiting-leave-wait` and `waiting-leave-go`. |

It is written so that a screen reader announces a line once, the slow sentence
once and a failure as an alert, but not every step. The focus stays where it is, except for the question, which
takes it and gives it back.

Not covered:

- **Undo, retry, cancel, or a time limit.** A write that got no answer may have
  landed: read again to know.
- **A write without a name that fails.** Core does not know what it was for: the
  screen that made it says so.
- **Anything after a reload.** An operation cut short is not finished later.
- **Requests that do not go through `authFetch`**, such as an upload by
  `XMLHttpRequest`. Reads alone never show the line.
- **A sure warning.** Browsers ask only once the person has used the page, and
  some, on phones above all, may not ask. It also appears when the app itself
  leaves the page while something is being saved, e.g. to sign in, unless the
  person just chose to leave that work ("switch anyway").
- **Signing out while something without a name is being saved.** Nothing asks:
  `logout` does not leave the page, and the question above is for named
  operations.
- **Work left behind.** After "sign out anyway", or a `logout` that asked
  nothing, it is not stopped: it goes on without the session and can stop half
  way, and the line shows nothing of it. In the second case the browser still
  asks before the page closes, as nobody was asked before.
  As core cannot tell whose write is whose, `saving` then stays away until
  `completeLogin` finds somebody signed in (or the page is loaded again).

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
answer, the remembered identities, when a document is saved, retried or
refused, what a read keeps, hands back and forgets, and what is shown while
something is being saved (the last three against a stand-in for `fetch`, not a
real server). Real browsers, with their CORS, cache and question before
leaving, and real screen readers are not covered, and `readTurtle` relies on
how Community Solid Server answers: other servers were not tried. Signing in against a real provider is
not covered either: each app's `docs/manual-tests.md` is for that, and a
version is not validated until it has been run in one app.

## Develop

```sh
npm ci
npm run verify   # typecheck, tests (vitest, jsdom), build to dist/
```

A change goes through a pull request into `main`; CI runs `verify` and checks
the tarball. A release: bump `version` in `package.json`, add its section to
`CHANGELOG.md`, merge, then tag `v<version>` on `main`. The tag's workflow
publishes `solid-kit-core-<version>.tgz` on the release.
