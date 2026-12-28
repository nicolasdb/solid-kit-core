# Access Rules (WAC)

Read `.acl` files with a Turtle parser (`n3`). Write them as explicit Turtle, through `src/lib/acl.ts` (in solid-backoffice and mom-home). Never use Inrupt's `universalAccess`.

Why: it wrote folder grants without `acl:default`, so files inside did not get the access. Rules decide who reaches a pod, so the app must know every line it writes.

```turtle
<#owner>
    a acl:Authorization;
    acl:agent <https://ana.example/profile/card#me>;
    acl:accessTo <./notes.ttl>;   # a file: its own name. "./" is the whole folder
    acl:mode acl:Read, acl:Write, acl:Control.
```

- Find the `.acl` from the `Link: rel="acl"` header, never by appending `.acl`
- Always write the owner block with Read, Write and Control
- On a folder, add `acl:default` beside `acl:accessTo`
- If the file holds a rule the app does not understand (a group, an app origin), refuse and change nothing
- Check every WebID (`isValidWebId`) before putting it in Turtle
- Write with `If-Match`, or `If-None-Match: *` for a new `.acl`: servers and agents write them too
- "Public" is proven by a read with plain `fetch` and `credentials: "omit"`, not by the write succeeding
- WAC only: a server that uses ACP (`.acr`) is not covered

**A new `.acl` replaces what the folder passed on**

`setAgentAccess`, `setPublicAccess` and `setAuthenticatedAccess` do not copy inherited grants. On an item without its own `.acl` they write only the owner and the new grant. If the others must stay, the caller copies them first:

1. Find the nearest folder above that has its own `.acl`, read it with `getAccess`, and take what it passes on (`inherits`)
2. If that `.acl` holds a rule the app does not understand (`unknown` is not empty), refuse and write nothing: `setAccess` checks only the item's own rules, so the copy would drop it unseen
3. Add the new grant, and write it all at once with `setAccess`

**Exceptions, when the owner asks for them**

- The raw editor (`saveRawAcl`) saves the owner's own text, rules the app does not understand included. It insists on valid Turtle and on the owner keeping Control, and still writes conditionally
- Going back to the folder's rules (`removeOwnRules`) deletes the item's `.acl`, whatever it holds. Never on the pod root: nothing above it would apply

solid-backoffice owns `acl.ts`: send fixes and new tests there first, then copy the file whole with its tests. It is a candidate for solid-kit-core.
