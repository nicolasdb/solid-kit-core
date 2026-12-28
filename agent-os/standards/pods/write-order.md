# Order of Writes

When a task takes several writes, the order is part of the design. Pin it in a test.

Why: Solid has no transactions, so any write can be the last one. Each step must leave nothing lost, nothing exposed and nothing announced that isn't there.

- **Check first:** refuse before the first write, not halfway
- **Rules before content:** for a file with its own rules, create it empty, write its `.acl`, then its content
- **Target before link:** create the file, then the link or index entry that names it
- **Announce last:** grant access before sending the message; turn a feature on in the last write
- **Delete last:** Solid has no MOVE, so copy, check the copy, then delete the source

```
move:   plan → copy (empty → .acl → content) → check → delete source
share:  folders and grants → README → collective.ttl
```

On failure, keep the finished steps and let a retry resume:

- Each step asks first whether it is already done, and then writes nothing
- Report each step's own result; never say "nothing was written" after a write went out
- Exception: undo when a leftover would block the retry (a half-made copy, a file whose name is now taken). Remove only what this run created
