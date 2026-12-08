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
   * Switch WebID: end only this app's session, then start sign-in on the
   * issuer. The provider's own cookie is left alone (no end_session), so a
   * provider that still knows the person offers its WebID picker with no
   * password. "Sign out" stays the full forget (`logout`).
   */
  switchTo(identifier: string): Promise<void>;
  /** Signs out, at the provider too. */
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

  async function loginWithIdentifier(identifier: string): Promise<void> {
    const oidcIssuer = await resolveOidcIssuer(identifier);
    const redirectUrl = redirectUrlFrom(window.location.href);
    const clientId = await clientIdFor(redirectUrl);
    await session.login({
      oidcIssuer,
      redirectUrl,
      clientName: options.clientName,
      ...(clientId ? { clientId } : {}),
    });
  }

  async function endAppSession(): Promise<void> {
    await session.logout({ logoutType: "app" });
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
      try {
        const info = await session.handleIncomingRedirect({ restorePreviousSession: true });
        if (info?.isLoggedIn && info.webId) return { loggedIn: true, webId: info.webId };
        return { loggedIn: false, webId: null };
      } catch (err) {
        return { loggedIn: false, webId: null, offline: true, error: err instanceof Error ? err.message : String(err) };
      }
    },
    loginWithIdentifier,
    async switchTo(identifier) {
      await endAppSession();
      await loginWithIdentifier(identifier);
    },
    async logout() {
      await session.logout();
    },
    endAppSession,
    getSession: () => session,
    authFetch: (input, init) => session.fetch(input as RequestInfo, init),
  };
}
