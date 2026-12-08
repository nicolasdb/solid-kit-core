# Changelog

Versions follow semver: a patch never changes what an app calls; a minor adds;
a major changes or removes something, and says here what an app has to do.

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
