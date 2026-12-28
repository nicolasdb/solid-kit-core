# Access Rules (WAC)

Read `.acl` files with a Turtle parser (`n3`). Write them as explicit Turtle, through `src/lib/acl.ts`. Never use `universalAccess`.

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
- A new `.acl` replaces what the folder passed on: copy the inherited grants first if they must stay
- "Public" is proven by a read with `credentials: "omit"`, not by the write succeeding
- WAC only: a server that uses ACP (`.acr`) is not covered

`acl.ts` is owned by solid-backoffice. Copy it whole with its tests and send fixes there first. It is a candidate for solid-kit-core.
