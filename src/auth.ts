/**
 * Sign-in without a hardcoded OIDC provider, for browser apps.
 *
 * `loginWithIdentifier` accepts either an OIDC issuer URL (used as-is; the
 * provider hands back the WebID after the redirect) or a WebID (whose profile
 * document is fetched for its `solid:oidcIssuer`). An identifier containing `#`
 * is a WebID by construction, so it is not probed.
 *
 * Solid decouples identity from storage on purpose, which is why this file
 * never derives one from the other.
 *
 * Extracted from three copies that had drifted (solid-kit ADR 015): the
 * backoffice had `restoredAddress` and `endAppSession`, mom-home had the
 * hardened `clientIdFor`, solid-kit had neither. This file is the union.
 *
 * The pure functions are exported as they are. What owns a `Session` is made by
 * `createAuth`, because the session's storage key and the client name belong
 * to the app, not to this package.
 */
import { EVENTS, Session } from "@inrupt/solid-client-authn-browser";
import { getSolidDataset, getThing, getUrl } from "@inrupt/solid-client";
import { countWrite, forgetOperations, sessionStarted } from "./waiting.js";

const OIDC_ISSUER_PREDICATE = "http://www.w3.org/ns/solid/terms#oidcIssuer";

/** Result of `completeLogin`. `offline` means the check itself failed. */
export interface LoginState {
  loggedIn: boolean;
  webId: string | null;
  /**
   * True when the session could not be checked at all — no network, blocked
   * third-party storage, a sandboxed preview. Distinct from a clean logged-out
   * state, so an app can offer a demo mode instead of showing a login form that
   * cannot possibly work.
   */
  offline?: boolean;
  error?: string;
  /**
   * The page is leaving for the provider: a silent switch came back with an
   * error or with another WebID, and a normal sign-in to the issuer asked for
   * has started (once; it is never silent, so it cannot loop). Render nothing
   * and keep the splash: the next load completes the sign-in.
   */
  redirecting?: true;
}

/**
 * Where `switchTo` goes when given an object: a WebID remembered on this
 * browser (an `Identity` from `createIdentities` fits as it is).
 */
export interface SwitchTarget {
  webId: string;
  /** Its OIDC issuer; read from the WebID's profile when missing or empty. */
  issuer?: string;
}

/** Reads `solid:oidcIssuer` from a WebID's own profile document. */
export async function discoverOidcIssuer(webId: string): Promise<string> {
  const profileUrl = webId.split("#")[0];

  let dataset;
  try {
    dataset = await getSolidDataset(profileUrl);
  } catch (err) {
    // A network-level failure here reaches the user as "Failed to fetch",
    // which tells them nothing about what to do. Name the address instead —
    // by far the most common causes are a typo and a provider that is down.
    throw new Error(
      `Could not reach ${profileUrl}. Check the address, and that the ` +
        `provider is online. (${err instanceof Error ? err.message : String(err)})`
    );
  }

  const me = getThing(dataset, webId);
  if (!me) {
    throw new Error(
      `${profileUrl} responded, but does not describe ${webId}. ` +
        `If this is a pod address rather than a WebID, it may not be a Solid provider.`
    );
  }
  const issuer = getUrl(me, OIDC_ISSUER_PREDICATE);
  if (!issuer) {
    throw new Error(
      `The profile at ${profileUrl} declares no solid:oidcIssuer, so there is ` +
        `no provider to sign in with. Try entering the pod's address instead.`
    );
  }
  return issuer;
}

/** True if the URL exposes an OpenID Connect configuration — i.e. is a provider. */
async function isOidcIssuer(url: string): Promise<boolean> {
  try {
    const res = await fetch(new URL(".well-known/openid-configuration", url).toString());
    return res.ok;
  } catch {
    return false;
  }
}

/** Resolves an issuer URL or a WebID to the OIDC issuer to redirect to. */
export async function resolveOidcIssuer(identifier: string): Promise<string> {
  if (!identifier.includes("#") && (await isOidcIssuer(identifier))) {
    return identifier;
  }
  return discoverOidcIssuer(identifier);
}

/**
 * This deploy's Client ID Document (solid-kit ADR 010, point 6), or null to
 * register dynamically as before. With it, the consent page names where the
 * app runs (the document's own URL) instead of a random client id.
 *
 * The image writes `/id.jsonld` at start from PUBLIC_URL; a dev server or an
 * older deploy has none. Used only when it is this origin's own and lists
 * this redirect: a document for another address would make the provider
 * refuse the sign-in outright, which is worse than an unnamed app.
 */
export async function clientIdFor(redirectUrl: string, fetchImpl: typeof fetch = (...a) => fetch(...a)): Promise<string | null> {
  const own = new URL("/id.jsonld", redirectUrl).href;
  try {
    // A hung gateway must not hang Sign in: past 3 s, register dynamically.
    const res = await fetchImpl(own, { cache: "no-cache", signal: AbortSignal.timeout(3000) });
    if (!res.ok) return null;
    const doc = await res.json();
    const uris: unknown = doc?.redirect_uris;
    // A trailing slash is not a different address.
    const same = (a: unknown) => typeof a === "string" && a.replace(/\/$/, "") === redirectUrl.replace(/\/$/, "");
    if (doc?.client_id === own && Array.isArray(uris) && uris.some(same)) return own;
    console.info(`Not using ${own}: it does not list ${redirectUrl} as its client_id and redirect URI (is PUBLIC_URL right?). Registering dynamically.`);
    return null;
  } catch (err) {
    console.info(`No Client ID Document at ${own} (${(err as Error).message}). Registering dynamically.`);
    return null;
  }
}

/** The value when it is an http(s) URL, else null: what comes from storage is checked before use. */
function httpUrl(value: unknown): string | null {
  if (typeof value !== "string" || !value) return null;
  try {
    const { protocol } = new URL(value);
    return protocol === "https:" || protocol === "http:" ? value : null;
  } catch {
    return null;
  }
}

/**
 * An issuer that may be asked for a silent sign-in: https, or http on this
 * machine only (a local provider in development). A silent sign-in shows the
 * person nothing to confirm, so a plain-http provider elsewhere gets the
 * normal sign-in.
 */
function silentIssuer(value: unknown): string | null {
  const url = httpUrl(value);
  if (!url) return null;
  const { protocol, hostname } = new URL(url);
  return protocol === "https:" || ["localhost", "127.0.0.1", "[::1]"].includes(hostname) ? url : null;
}

/** Issuers whose last WebID is kept (`<sessionId>:last`); the oldest go first. */
const MAX_LAST = 16;

/** A trailing slash is not a different issuer. */
function sameIssuer(a: string, b: string): boolean {
  return a.replace(/\/$/, "") === b.replace(/\/$/, "");
}

/**
 * Web Storage that is blocked (a sandboxed frame, privacy settings) throws on
 * access: here it reads as empty and writes are dropped. What core keeps in it
 * is a hint, never what the session depends on.
 */
const store = {
  get(area: () => Storage, key: string): string | null {
    try {
      return area().getItem(key);
    } catch {
      return null;
    }
  },
  set(area: () => Storage, key: string, value: string | null): void {
    try {
      if (value === null) area().removeItem(key);
      else area().setItem(key, value);
    } catch {
      // blocked: see above
    }
  },
};
const local = () => localStorage;
const tab = () => sessionStorage;

/**
 * The authorization URL with `login_hint` set to the WebID wanted (OIDC Core
 * 3.1.2.1). A provider that reads it may preselect that WebID (the overlay's
 * consent page does, solid-kit ADR 016, only among the account's own WebIDs);
 * any other ignores it. Never a reason to grant anything: a hint.
 */
export function withLoginHint(authorizationUrl: string, webId: string): string {
  const url = new URL(authorizationUrl);
  url.searchParams.set("login_hint", webId);
  return url.toString();
}

/** Navigates to the authorization URL with the hint; the hint rides on the function, for tests and debugging. */
function hintedRedirect(hint: string): ((url: string) => void) & { loginHint: string } {
  return Object.assign((url: string) => window.location.assign(withLoginHint(url, hint)), { loginHint: hint });
}

/** The current address without query string or fragment. */
export function redirectUrlFrom(href: string): string {
  const url = new URL(href);
  url.search = "";
  url.hash = "";
  return url.toString();
}

/**
 * Where to put the address bar after a silent restore, or null to leave it.
 *
 * A reload re-activates the session by a round trip through the provider, and
 * the provider sends the browser back to the redirect URL, which has no
 * fragment (see `redirectUrlFrom`). An app with hash routes therefore lands on
 * its home screen after every reload, wherever the user was. The library keeps
 * the address from before the round trip and hands it back with the
 * `sessionRestore` event; this puts it back. Same origin only: the value comes
 * from localStorage, which is not a place to take a redirect from.
 */
export function restoredAddress(stored: string, here: string): string | null {
  let to: URL;
  try {
    to = new URL(stored);
  } catch {
    return null;
  }
  if (to.origin !== new URL(here).origin) return null;
  return to.pathname + to.search + to.hash;
}

/** What an app gives `createAuth`. */
export interface AuthOptions {
  /**
   * The session's storage key. **Must be unique per app**: two apps on one
   * origin sharing an id clobber each other's tokens (the bug that forced
   * valisette and the backoffice onto separate subdomains).
   */
  sessionId: string;
  /** The name a provider shows on its consent page when no Client ID Document is found. */
  clientName: string;
  /**
   * After a silent restore, put the address bar back where it was before the
   * round trip through the provider (`restoredAddress`). Default true: an app
   * with hash routes otherwise lands on its home screen after every reload.
   */
  restoreAddress?: boolean;
}

/** One app's sign-in: the `Session` it owns, and what acts on it. */
export interface Auth {
  /**
   * Call once on startup: processes a return-from-provider redirect if there
   * is one, and otherwise restores a previous session. Never throws: a failure
   * here means the session state is unknown, not that the user is logged out,
   * and an app that treats the two the same shows a login form in situations
   * where login cannot work at all.
   *
   * After a silent `switchTo`, it checks what came back: the WebID asked for
   * is signed in as usual; another WebID, or an error from the provider
   * (`interaction_required`, `login_required`…), starts a normal sign-in to
   * the issuer asked for, once, and resolves `{ redirecting: true }`.
   */
  completeLogin(): Promise<LoginState>;
  /**
   * Redirects to the provider. `redirectUrl` is derived from the current
   * location rather than configured, so the app signs in wherever it is
   * served: with this deploy's Client ID Document when it has one
   * (`clientIdFor`), otherwise by Dynamic Client Registration (localhost needs
   * no setup).
   */
  loginWithIdentifier(identifier: string): Promise<void>;
  /**
   * Switch WebID. The provider's own cookie is left alone (no end_session),
   * so a provider that still knows the person needs no password. "Sign out"
   * stays the full forget (`logout`).
   *
   * A string (an issuer URL or a WebID, as `loginWithIdentifier`): end only
   * this app's session, then sign in normally; the provider offers its WebID
   * picker. Unchanged since 0.1.
   *
   * A `SwitchTarget` (a remembered WebID): when its issuer is not the current
   * session's and this deploy has a Client ID Document, sign in silently
   * (`prompt=none`): a provider that still has the person's cookie and grant
   * answers with no page at all, and `completeLogin` checks the WebID that
   * came back. Same issuer (a silent sign-in would return the account last
   * chosen there) or no Client ID Document (the dynamic registration would
   * not survive): a normal sign-in, as the string form.
   */
  switchTo(target: string | SwitchTarget): Promise<void>;
  /**
   * Signs out of this app, without leaving the page: Inrupt goes to the
   * provider's end_session only when asked to (`logoutType: "idp"`).
   *
   * Here and in `endAppSession`, `<solid-waiting>` drops all it shows. What is
   * still being saved is not stopped: it goes on without the session, can stop
   * half way, and nothing of it is shown.
   */
  logout(): Promise<void>;
  /**
   * Ends this app's session only: no redirect to the provider's end_session,
   * so the provider's own cookie stays (the "Switch WebID" path).
   */
  endAppSession(): Promise<void>;
  getSession(): Session;
  /**
   * The authenticated fetch, for pod reads and writes. Delegates at call time
   * rather than capturing `session.fetch` at creation: the bound fetch changes
   * when the session logs in, and a captured reference would keep sending
   * unauthenticated requests forever.
   *
   * A request that writes (any method but GET, HEAD, OPTIONS) is counted while
   * it is under way: the browser then asks before the page closes, and
   * `<solid-waiting>` can show it (waiting.ts).
   */
  authFetch: typeof globalThis.fetch;
}

export function createAuth(options: AuthOptions): Auth {
  if (!options.sessionId) throw new Error("createAuth: sessionId is required, and must be unique per app.");
  // One explicit Session rather than the library's default singleton: the
  // second constructor argument is the storage key, and an app that does not
  // set it shares storage with every other app on the same origin.
  const session = new Session({}, options.sessionId);
  const restore = options.restoreAddress ?? true;
  let listening = false;
  /**
   * The issuer of the current session (localStorage): Inrupt 5 does not say
   * it (`session.info` has none), and its own storage is not ours to read.
   * Written whenever core starts a sign-in, kept while `completeLogin` finds
   * a session, removed when it finds none and on `logout`/`endAppSession`.
   * Only a shortcut: a stale value at worst makes a switch silent when it
   * need not be, and the WebID check catches that.
   */
  const issuerKey = `${options.sessionId}:issuer`;
  /**
   * The WebID each issuer last gave this app (localStorage), `{ issuer: webId }`,
   * at most MAX_LAST. A provider with several WebIDs for one person (Community
   * Solid Server's picker) answers a silent sign-in with the one chosen last
   * there: when that is not the WebID asked for, the silent try would only
   * come back to fall back, so the switch goes straight to the normal sign-in.
   * Only a shortcut: a stale value at worst costs that one round trip, or
   * shows the picker when silent would have worked (another app chose there).
   */
  const lastKey = `${options.sessionId}:last`;

  function lastWebIds(): Record<string, string> {
    try {
      const parsed: unknown = JSON.parse(store.get(local, lastKey) ?? "{}");
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
      const out: Record<string, string> = {};
      for (const [issuer, webId] of Object.entries(parsed as Record<string, unknown>)) {
        const i = httpUrl(issuer);
        const w = httpUrl(webId);
        if (i && w) out[i] = w;
      }
      return out;
    } catch {
      return {};
    }
  }

  function noteLast(issuer: string | null, webId: string): void {
    const i = httpUrl(issuer);
    if (!i) return;
    const key = i.replace(/\/$/, "");
    const rest = Object.entries(lastWebIds()).filter(([k]) => k !== key);
    // Most recent last, so the oldest go first when there are too many.
    store.set(local, lastKey, JSON.stringify(Object.fromEntries([...rest, [key, webId]].slice(-MAX_LAST))));
  }

  function lastAt(issuer: string): string | null {
    return lastWebIds()[issuer.replace(/\/$/, "")] ?? null;
  }
  /** The silent switch in flight (sessionStorage, this tab): `{ webId, issuer }`, nothing else. */
  const switchKey = `${options.sessionId}:switch`;

  /**
   * Every sign-in core starts goes through here. Redirects the page. `hint`:
   * the WebID wanted, sent as OIDC `login_hint` (see `withLoginHint`).
   */
  async function login(oidcIssuer: string, redirectUrl: string, clientId: string | null, silent = false, hint?: string | null): Promise<void> {
    const before = store.get(local, issuerKey);
    store.set(local, issuerKey, oidcIssuer);
    const base = {
      oidcIssuer,
      redirectUrl,
      clientName: options.clientName,
      ...(clientId ? { clientId } : {}),
      // Inrupt 5 has no option for extra authorization parameters; it hands
      // the authorization URL to handleRedirect (ILoginInputOptions) instead
      // of navigating when one is given. Only with a hint: otherwise its own
      // redirect, unchanged.
      ...(hint ? { handleRedirect: hintedRedirect(hint) } : {}),
    };
    // `prompt` is not in Inrupt's ILoginInputOptions (5.0), but Session.login
    // spreads its options and the redirect handler sends
    // `prompt: options.prompt ?? "consent"`. "none" also keeps the current
    // session until the provider answers (any other prompt clears it first).
    // Tested live against Community Solid Server 7 (issue #2).
    const silentOptions: Parameters<Session["login"]>[0] & { prompt: "none" } = { ...base, prompt: "none" };
    try {
      await session.login(silent ? silentOptions : base);
    } catch (err) {
      store.set(local, issuerKey, before);
      throw err;
    }
  }

  /** A normal (never silent) sign-in on this issuer, for this WebID when one is known. */
  async function normalLogin(oidcIssuer: string, hint?: string | null): Promise<void> {
    const redirectUrl = redirectUrlFrom(window.location.href);
    await login(oidcIssuer, redirectUrl, await clientIdFor(redirectUrl), false, hint);
  }

  async function loginWithIdentifier(identifier: string): Promise<void> {
    const issuer = await resolveOidcIssuer(identifier);
    // A WebID (not the issuer itself): the provider may preselect it.
    await normalLogin(issuer, issuer === identifier ? null : httpUrl(identifier));
  }

  async function endAppSession(): Promise<void> {
    forgetOperations();
    store.set(local, issuerKey, null);
    await session.logout({ logoutType: "app" });
  }

  /** The pending silent switch, removed as it is read: one shot, whatever follows. Anything malformed is nothing. */
  function takePending(): { webId: string; issuer: string } | null {
    const raw = store.get(tab, switchKey);
    if (raw === null) return null;
    store.set(tab, switchKey, null);
    try {
      const parsed: unknown = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object") return null;
      const { webId, issuer } = parsed as Record<string, unknown>;
      const w = httpUrl(webId);
      // Core writes a record only for an issuer it may sign in to silently.
      const i = silentIssuer(issuer);
      return w && i ? { webId: w, issuer: i } : null;
    } catch {
      return null;
    }
  }

  /**
   * The silent switch did not give the WebID asked for: sign in to its issuer
   * the normal way. Never silent and no pending record, so this happens once.
   * Resolves the error when the sign-in could not start.
   */
  async function fallback(issuer: string, webId: string): Promise<Error | null> {
    try {
      // Best effort: a session that could not be read may not log out either,
      // and the normal sign-in clears Inrupt's stored session anyway.
      await endAppSession().catch(() => {});
      await normalLogin(issuer, webId);
      return null;
    } catch (err) {
      return err instanceof Error ? err : new Error(String(err));
    }
  }

  async function switchTo(target: string | SwitchTarget): Promise<void> {
    if (typeof target === "string") {
      await endAppSession();
      await loginWithIdentifier(target);
      return;
    }
    const webId = httpUrl(target?.webId);
    if (!webId) throw new Error("switchTo: the WebID must be an http(s) URL.");
    const given = typeof target.issuer === "string" ? target.issuer.trim() : "";
    const issuer = httpUrl(given || (await discoverOidcIssuer(webId)));
    if (!issuer) throw new Error(`switchTo: no http(s) issuer for ${webId}.`);

    const redirectUrl = redirectUrlFrom(window.location.href);
    const clientId = await clientIdFor(redirectUrl);
    const current = httpUrl(store.get(local, issuerKey));
    // Same issuer: silent would hand back the account last chosen there.
    // No Client ID Document: a dynamic registration is lost on every normal
    // sign-in, so there is no stable client to sign in silently with.
    // Plain http away from this machine: nothing silent (silentIssuer).
    // That issuer last gave another WebID: silent would give that one again.
    const last = lastAt(issuer);
    if (clientId && silentIssuer(issuer) && !(current && sameIssuer(current, issuer)) && !(last && last !== webId)) {
      // No endAppSession first: a success replaces the session, a failure
      // makes Inrupt clear it, and completeLogin decides what follows.
      store.set(tab, switchKey, JSON.stringify({ webId, issuer }));
      try {
        await login(issuer, redirectUrl, clientId, true, webId);
      } catch (err) {
        store.set(tab, switchKey, null);
        throw err;
      }
      return;
    }
    await endAppSession();
    await login(issuer, redirectUrl, clientId, false, webId);
  }

  return {
    async completeLogin() {
      // Emitted inside handleIncomingRedirect, so before the first render.
      if (restore && !listening) {
        listening = true;
        session.events.on(EVENTS.SESSION_RESTORED, (url: string) => {
          const address = restoredAddress(url, window.location.href);
          if (address) history.replaceState(null, "", address);
        });
      }
      // Both read before handleIncomingRedirect, which strips the address.
      const pending = takePending();
      const params = new URLSearchParams(window.location.search);
      // Acted on only on a return from the provider: a plain reload with a
      // leftover record is not the answer to that switch.
      const returned = params.has("code") || params.has("error");
      const providerError = params.get("error");

      let webId: string | null;
      try {
        const info = await session.handleIncomingRedirect({ restorePreviousSession: true });
        webId = info?.isLoggedIn && info.webId ? info.webId : null;
        // Whatever the issuer gave, the WebID asked for or not: what a silent sign-in there gives next.
        if (webId) noteLast(store.get(local, issuerKey), webId);
      } catch (err) {
        const error = err instanceof Error ? err.message : String(err);
        // The answer to a silent switch could not be processed: the record is
        // already gone, so this is the one chance to reach the WebID asked for.
        if (pending && returned) {
          const failed = await fallback(pending.issuer, pending.webId);
          if (!failed) return { loggedIn: false, webId: null, redirecting: true };
        }
        return { loggedIn: false, webId: null, offline: true, error };
      }

      if (pending && returned && (webId ? webId !== pending.webId : providerError !== null)) {
        const failed = await fallback(pending.issuer, pending.webId);
        if (!failed) return { loggedIn: false, webId: null, redirecting: true };
        return { loggedIn: false, webId: null, error: failed.message };
      }

      if (webId) {
        sessionStarted();
        return { loggedIn: true, webId };
      }
      store.set(local, issuerKey, null);
      return { loggedIn: false, webId: null };
    },
    loginWithIdentifier,
    switchTo,
    async logout() {
      forgetOperations();
      store.set(local, issuerKey, null);
      await session.logout();
    },
    endAppSession,
    getSession: () => session,
    // No await before session.fetch: an app may swap the global fetch for this one call.
    authFetch: (input, init) => countWrite(() => session.fetch(input as RequestInfo, init), input, init),
  };
}
