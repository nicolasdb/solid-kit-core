# Display Reads vs Write Reads

Use `readTurtle` (`src/lib/read.ts`) only to show things. A write never starts from its result.

```ts
const res = await readTurtle(url);           // to show
await updateDocument(url, (text) => next);   // to write: reads again, fresh
```

Why: people, agents and other apps write to the same pod, so a kept copy can be out of date at any moment. Asking every time saves the download, never the check.

- `readTurtle` keeps ETag and body, and sends `If-None-Match` on every read; a 304 returns the kept body
- Never skip the request because a copy exists
- **Worst mistake:** writing from a kept copy or from what the screen holds. It erases someone else's change with no error
- Both kinds of read use `cache: "no-store"`, so the browser never answers with an old ETag
- Keep reads in memory only, never in localStorage or sessionStorage
- Call `forgetReads()` on sign-out **and** on Switch WebID
- Offer both when a module needs both, named apart: `readAccess` (show), `getAccess` (base of a write)
