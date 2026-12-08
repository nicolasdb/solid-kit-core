/**
 * The identities signed in on this browser, for "Switch WebID".
 *
 * localStorage only, never a pod. Three fields each, enough to draw a list:
 * the WebID, the issuer to sign in with, and the name to show. No token, no
 * session, nothing else is ever kept (what the session needs stays in the
 * sign-in library's own storage). Most recent first, at most `MAX_IDENTITIES`.
 * Forgotten only by `forget` / `forgetAll`: signing out keeps the list, as
 * the browser keeps a list of accounts.
 *
 * The storage key is the app's (`createIdentities("backoffice:identities")`):
 * apps on one origin share localStorage, and a shared list would offer one
 * app's accounts in another.
 */
export interface Identity {
  webId: string;
  /** The OIDC issuer; empty while it is not known (the WebID's profile names it). */
  issuer: string;
  name: string | null;
}

export const MAX_IDENTITIES = 8;

export interface Identities {
  readonly key: string;
  list(): Identity[];
  /** Puts this identity first. A field left out keeps what was known before. */
  remember(next: { webId: string; issuer?: string | null; name?: string | null }): void;
  forget(webId: string): void;
  forgetAll(): void;
}

function text(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? v.trim() : null;
}

/** Only ever the three fields, whatever was in storage. */
function clean(raw: unknown): Identity | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const webId = text(r.webId);
  if (!webId) return null;
  return { webId, issuer: text(r.issuer) ?? "", name: text(r.name) };
}

export function createIdentities(key: string): Identities {
  if (!key) throw new Error("createIdentities: a storage key is required, one per app.");

  function list(): Identity[] {
    try {
      const parsed: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
      if (!Array.isArray(parsed)) return [];
      const seen = new Set<string>();
      const out: Identity[] = [];
      for (const item of parsed) {
        const id = clean(item);
        if (id && !seen.has(id.webId)) {
          seen.add(id.webId);
          out.push(id);
        }
      }
      return out.slice(0, MAX_IDENTITIES);
    } catch {
      return [];
    }
  }

  function save(items: Identity[]): void {
    try {
      localStorage.setItem(key, JSON.stringify(items.slice(0, MAX_IDENTITIES).map((i) => ({ webId: i.webId, issuer: i.issuer, name: i.name }))));
    } catch {
      // Storage blocked or full: the list is a convenience, not a need.
    }
  }

  return {
    key,
    list,
    remember(next) {
      const webId = text(next.webId);
      if (!webId) return;
      const items = list();
      const before = items.find((i) => i.webId === webId);
      const merged: Identity = {
        webId,
        issuer: text(next.issuer) ?? before?.issuer ?? "",
        name: text(next.name) ?? before?.name ?? null,
      };
      save([merged, ...items.filter((i) => i.webId !== webId)]);
    },
    forget(webId) {
      save(list().filter((i) => i.webId !== webId));
    },
    forgetAll() {
      try {
        localStorage.removeItem(key);
      } catch {
        // nothing to forget
      }
    },
  };
}
