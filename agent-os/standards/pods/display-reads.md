# Display Reads vs Write Reads

Use `readTurtle` (`src/lib/read.ts`) to show things. To change a document, use `updateDocument` (`src/lib/conditional.ts`), which reads it again. Both files are in solid-backoffice and mom-home. From solid-kit-core 0.5.0, `readTurtle` comes from the package (`createReader`); an app keeps its own copy until it moves.

```ts
const res = await readTurtle(url);           // to show
await updateDocument(url, (text) => next);   // to write: reads again, fresh
```

Why: people, agents and other apps write to the same pod, so a kept copy can be out of date at any moment. Asking every time saves the download, never the check.

- `readTurtle` keeps ETag and body, and sends `If-None-Match` once it has a copy; a 304 returns the kept body
- Never skip the request because a copy exists
- Never keep a folder (path ending in `/`): a server can answer 304 after a file in it was edited, and the list shows old dates and sizes. The package's `readTurtle` downloads folders in full
- **Worst mistake:** writing from a kept copy or from what the screen holds, with nothing to detect a change. It erases someone else's change with no error
- Both kinds of read use `cache: "no-store"`, so the browser never answers with an old ETag. `readTurtle` and `updateDocument` set it; set it yourself on any other read, a `HEAD` for an ETag included
- No ETag, no save: refuse and say why. From solid-kit-core 0.4.0, `writeIfMatch` and `updateDocument` do; only `writeIfMatch` can overwrite, when passed `overwrite: true`
- Keep documents you read in memory only, never in localStorage or sessionStorage
- Call `forgetReads()` whenever the session ends: sign-out, Switch WebID, and "Sign in again" on an error screen
- Offer both when a module needs both, named apart, as `src/lib/acl.ts` does: `readAccess` (show), `getAccess` (base of a write)

**Allowed**

- **Saving what a screen holds** (an editor, an access panel), when the write sends as `If-Match` the ETag that screen's read returned. On a 412, write nothing and say the document changed
- **Checking with `readTurtle` before a write**: is it already there, does it say what we expect? The answer decides whether to write; it is never the base of the text written
