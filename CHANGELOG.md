# Changelog

Versions follow semver: a patch never changes what an app calls; a minor adds;
a major changes or removes something, and says here what an app has to do.

## 0.6.0

Nothing an app calls changes, but **upgrading changes what people see, without
any app code**: while `authFetch` is writing (any method but GET, HEAD,
OPTIONS), the browser asks "leave this page?" before it is closed or reloaded.
This includes the app itself leaving the page, e.g. to sign in, while a write is
still under way. It also asks while a `waiting.run` operation (below) runs, and
never otherwise, nor about work the person just chose to leave (next).

**`<solid-account>` asks before "Sign out" and before a switch** while a
`waiting.run` operation runs: its event then comes only if the person chooses to
go anyway. An app that names no operation sees no change. `logout` itself never
asks and does not leave the page: what is being saved then goes on without the
session and can stop half way, and `<solid-waiting>` (below) shows nothing of it.

- `<solid-waiting>` (`defineSolidWaiting`, `SolidWaiting`): one line, placed
  once by the app, that shows a save lasting more than 400 ms. No CSS and no
  default words: the app gives both.
- `waiting.run(key, label, work)`: names a long operation, shows its steps until
  it ends, runs it once at a time per key, and keeps its failure on screen until
  the person closes it or the same key runs again. A fourth argument,
  `{ running }`, is what the question above says of it.
- `waiting.mayLeave("signout" | "switch")`: the same question, for an app that
  signs out or switches from a button of its own.
- `logout` and `endAppSession` also clear the line.
- A write through `authFetch` that fails and that the app never handles no
  longer reaches an `unhandledrejection` listener. One the app awaits or
  catches is unchanged.
- Types `Waiting`, `SolidWaitingWords`, `RunOptions`, `Leaving`.

## 0.5.0

Adds only: nothing an app already calls from this package changes.

- `createReader({ fetch })` returns `readTurtle` and `forgetReads`: read a
  document to show it, without downloading it again when the server says it has
  not changed. `fetch` is the app's authenticated fetch and is required: there
  is no fallback to the global one.
- Types `Reader`, `ReaderOptions`.

An app that moves from its own copy of `read.ts` will notice:

- **Folders are downloaded in full every time.** Their lists now show the
  current dates and sizes after a file in them was edited; before, they could
  show the old ones until a reload. The cost is a little more data each time a
  folder is opened. A test that expects a 304 for a folder has to change.
- **Headers are current.** When a document has not changed, the response
  carries the headers of the server's latest answer, so `WAC-Allow` says what
  the person may do now. Before, it said what they could do at the first read.
  The headers that describe the text (its type, length, encoding, ETag) stay
  those it came with.
- **Nothing is kept after `forgetReads()`**, not even from a read that was
  still under way. That read still answers its caller.
- The functions come from `createReader`, so the app keeps a short
  `src/lib/read.ts` (in the README) and its imports stay as they are.

## 0.4.0

Adds only: nothing an app already calls from this package changes.

- `createConditional({ fetch })` returns `readWithEtag`, `writeIfMatch` and
  `updateDocument`: read a document with its ETag, and save it only if it has
  not changed since. `fetch` is the app's authenticated fetch and is required:
  there is no fallback to the global one.
- Types `Conditional`, `ConditionalOptions`, `ConditionalError`,
  `DocumentSnapshot`, `WriteOptions`.

An app that moves from its own copy of `conditional.ts` will notice:

- **Saving without an ETag is now refused.** `writeIfMatch` with a null,
  empty or `*` ETag used to overwrite whatever was there. It now throws a
  `ConditionalError` with code `no-etag` and no `status`, and sends nothing;
  `updateDocument` does the same after a read that brought no ETag. To
  overwrite on purpose, pass `{ overwrite: true }` as the fifth argument of
  `writeIfMatch`. `updateDocument` has no such option.
- The functions come from `createConditional`, so the app keeps a short
  `src/lib/conditional.ts` (in the README) and its imports stay as they are.

## 0.3.2

Adds only.

- Every sign-in for a known WebID (a switch, its fallback, `loginWithIdentifier`
  with a WebID) sends it as OIDC `login_hint`. A provider that reads it may
  preselect that WebID: the solid-css-overlay consent page does, among the
  account's own WebIDs only (solid-kit ADR 016). Any other provider ignores
  it. Sent through Inrupt's `handleRedirect` login option, which hands over
  the authorization URL: Inrupt 5 has no option for extra parameters.
- `withLoginHint(authorizationUrl, webId)` is exported.

## 0.3.1

Nothing an app calls changes.

- A switch to a remembered WebID goes straight to the normal sign-in when
  that issuer last gave this app another WebID. A provider with several
  WebIDs for one person (Community Solid Server's picker) answers a silent
  sign-in with the one chosen last there, so the silent try only came back
  to fall back: one round trip and a flash of the app for nothing, and a
  switch that looked silent one time and not the next.
- Kept for it: `<sessionId>:last` in localStorage, `{ issuer: webId }`,
  at most 16 issuers.

## 0.3.0

Switching to a remembered WebID without a page, when the provider allows it
(issue #2). Adds only; nothing an app calls changes meaning.

- `switchTo(target: string | SwitchTarget)`: the string form is unchanged
  (end the app's session, then a normal sign-in). The new form,
  `{ webId, issuer? }` (an `Identity` fits as it is), signs in silently
  (`prompt=none`) when the issuer is not the current session's, is https
  (or http on localhost / 127.0.0.1) and the deploy has a Client ID
  Document; otherwise a normal sign-in. The issuer is
  read from the WebID's profile when not given.
- `completeLogin` checks a silent switch: the WebID asked for is signed in
  as usual; another WebID, an error from the provider
  (`interaction_required`, `login_required`…) or an answer that could not
  be processed starts a normal sign-in to
  that issuer, once, and resolves with the new `LoginState.redirecting`
  (`true`: the page is leaving for the provider, render nothing).
- Core now keeps the current session's issuer under
  `<sessionId>:issuer` (localStorage) and the switch in flight under
  `<sessionId>:switch` (sessionStorage, `{ webId, issuer }` only, removed
  as it is read). No token or secret in either.
- `<solid-account>` signed out: the WebIDs remembered on this browser are
  listed between the prompt and the sign-in button, with the same
  `switch-list` rows and events as the signed-in menu. Nothing remembered:
  the same sign-in as 0.2.

To use the silent switch, an app passes the identity instead of its issuer:
`auth.switchTo({ webId: identity.webId, issuer: identity.issuer })` (or
just `auth.switchTo(identity)`), and keeps its splash when `completeLogin`
resolves `redirecting`.

## 0.2.0

`<solid-account>`: the backoffice's account menu (solid-backoffice
`src/shell.ts`) as a custom element, so every app shows the same menu and
gets the same fixes. Adds only; nothing an app calls changes.

- `defineSolidAccount(tag?)` registers it (the package still has no side
  effects); calling it again is harmless.
- Properties `webId`, `name`, `identities`, `links`, `todo`, `prompt`,
  `signInLabel`; events `solid-account-signin`, `-switch`, `-signout`,
  `-forget`. It never signs anyone in or out: the app does, on the event.
- Built with `textContent` only: a name from a pod is never markup.
- Its document listeners go when it is removed, so an app that redraws its
  header no longer piles them up.
- `SolidAccountEventMap` is merged into `HTMLElementEventMap`, so
  `addEventListener("solid-account-switch", (e) => e.detail.kind)` is typed
  without a cast.
- `shortWebId`: what the menu shows for a WebID.

## 0.1.0

First version, extracted from the three copies of solid-kit's `auth.ts`
(solid-kit ADR 015). Each copy had fixes the others lacked; this is the union.

- `createAuth({ sessionId, clientName, restoreAddress? })`: `completeLogin`,
  `loginWithIdentifier`, `switchTo`, `logout`, `endAppSession`,
  `getSession`, `authFetch`.
- `clientIdFor`: gives up after 3 s (a hung gateway no longer hangs Sign
  in), a trailing slash is the same address, and it says in the console why
  it registers dynamically (from mom-home).
- `restoredAddress` and `endAppSession` (from solid-backoffice).
- `createIdentities(key)`: the WebIDs signed in on this browser, for
  "Switch WebID" (from solid-backoffice; the key is now the app's).
