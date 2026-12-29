# Order of Writes

When a task takes several writes, the order is part of the design. Pin it in a test.

Why: Solid has no transactions, so any write can be the last one. Each step must leave nothing lost, nothing exposed and nothing announced that isn't there.

- **Check first:** refuse before the first write, not halfway
- **Rules before content:** when a file's rules are stricter than its folder's, create it empty, write its `.acl`, then its content. If its rules only open it wider (a public file in a private folder), content may come first. In doubt, rules first
- **Target before link:** create the file, then the link or index entry that names it
- **Announce last:** grant access before sending the message; turn a feature on in the last write
- **Delete last:** Solid has no MOVE, so copy, check the copy, then delete the source

Two examples, in solid-backoffice (`src/lib/move.ts`, `src/lib/sharing-setup.ts`), each with its test:

```
move an item:     plan → copy (empty → .acl → content) → check → delete source
turn on sharing:  folders and grants → README → collective.ttl
```

On failure, keep the finished steps and let a retry resume:

- Each step asks first whether it is already done, and then writes nothing
- Report each step's own result; never say "nothing was written" after a write went out. A write that got no answer may have landed: say it is not confirmed
- Exception: undo when a leftover would block the retry (a half-made copy, a file whose name is now taken). Include the item that was in progress when it failed, not only the finished ones. Remove only what this run created
