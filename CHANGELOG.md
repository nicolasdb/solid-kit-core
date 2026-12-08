# Changelog

Versions follow semver: a patch never changes what an app calls; a minor adds;
a major changes or removes something, and says here what an app has to do.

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
