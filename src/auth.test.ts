import { describe, it, expect, vi, beforeEach } from "vitest";

/**
 * The issuer-resolution messages are pinned because they are what a user sees
 * when sign-in fails, and the default ("Failed to fetch") tells them nothing.
 * createAuth is tested only for what the app hands it (storage key, client
 * name) and for the order of a switch; the redirect itself is delegation to
 * the Inrupt library, covered by each app's manual tests against a real
 * provider.
 */
const sessions: FakeSession[] = [];
class FakeSession {
  calls: [string, unknown][] = [];
  listeners: Record<string, (url: string) => void> = {};
  events = { on: (name: string, fn: (url: string) => void) => { this.listeners[name] = fn; } };
  fetchImpl = async () => new Response("unauthenticated");
  constructor(public options: unknown, public storageKey: string) {
    sessions.push(this);
  }
  async handleIncomingRedirect() {
    return { isLoggedIn: true, webId: "https://pod.example/me#me" };
  }
  async login(o: unknown) {
    this.calls.push(["login", o]);
  }
  async logout(o?: unknown) {
    this.calls.push(["logout", o]);
  }
  fetch(...a: unknown[]) {
    return (this.fetchImpl as (...a: unknown[]) => Promise<Response>)(...a);
  }
}
vi.mock("@inrupt/solid-client-authn-browser", () => ({
  EVENTS: { SESSION_RESTORED: "sessionRestore" },
  Session: FakeSession,
}));

const mockGetSolidDataset = vi.fn();
const mockGetThing = vi.fn();
const mockGetUrl = vi.fn();
vi.mock("@inrupt/solid-client", () => ({
  getSolidDataset: (...a: unknown[]) => mockGetSolidDataset(...a),
  getThing: (...a: unknown[]) => mockGetThing(...a),
  getUrl: (...a: unknown[]) => mockGetUrl(...a),
}));

const { clientIdFor, createAuth, discoverOidcIssuer, redirectUrlFrom, restoredAddress } = await import("./auth");

beforeEach(() => {
  mockGetSolidDataset.mockReset();
  mockGetThing.mockReset();
  mockGetUrl.mockReset();
});

describe("discoverOidcIssuer", () => {
  const WEBID = "https://pod.example/alice/profile/card#me";

  it("returns the declared issuer", async () => {
    mockGetSolidDataset.mockResolvedValue({});
    mockGetThing.mockReturnValue({});
    mockGetUrl.mockReturnValue("https://pod.example/");

    expect(await discoverOidcIssuer(WEBID)).toBe("https://pod.example/");
    // The fragment is stripped: profile documents are fetched, not fragments.
    expect(mockGetSolidDataset).toHaveBeenCalledWith(
      "https://pod.example/alice/profile/card"
    );
  });

  it("names the address when the profile cannot be reached", async () => {
    // The raw browser error is "Failed to fetch", which gives the user nothing
    // to act on.
    mockGetSolidDataset.mockRejectedValue(new TypeError("Failed to fetch"));

    const message = await discoverOidcIssuer(WEBID).catch((e: Error) => e.message);

    expect(message).toContain("https://pod.example/alice/profile/card");
    expect(message).toMatch(/could not reach/i);
  });

  it("explains a document that does not describe the WebID", async () => {
    mockGetSolidDataset.mockResolvedValue({});
    mockGetThing.mockReturnValue(null);

    const message = await discoverOidcIssuer(WEBID).catch((e: Error) => e.message);

    expect(message).toMatch(/does not describe/i);
  });

  it("explains a profile with no solid:oidcIssuer, and suggests the pod address", async () => {
    mockGetSolidDataset.mockResolvedValue({});
    mockGetThing.mockReturnValue({});
    mockGetUrl.mockReturnValue(null);

    const message = await discoverOidcIssuer(WEBID).catch((e: Error) => e.message);

    expect(message).toMatch(/no solid:oidcIssuer/i);
    expect(message).toMatch(/pod's address/i);
  });
});

describe("redirectUrlFrom", () => {
  it("drops the query string and the fragment, which OIDC refuses", () => {
    expect(redirectUrlFrom("http://localhost:5173/#/")).toBe("http://localhost:5173/");
    expect(redirectUrlFrom("https://app.example/x/?code=1&state=2#/c/abc")).toBe("https://app.example/x/");
  });
});

describe("restoredAddress", () => {
  const HERE = "https://app.example/";

  it("gives back the place, fragment included, that the reload lost", () => {
    expect(restoredAddress("https://app.example/#/p/dashboard/now.md", HERE)).toBe("/#/p/dashboard/now.md");
  });

  it("refuses another origin or a value that is not a URL", () => {
    expect(restoredAddress("https://evil.example/#/p/x", HERE)).toBeNull();
    expect(restoredAddress("not a url", HERE)).toBeNull();
  });
});

describe("clientIdFor", () => {
  const HERE = "https://backoffice.example.org/";
  const doc = (over: object = {}) => async () =>
    Response.json({ client_id: HERE + "id.jsonld", redirect_uris: [HERE], ...over });

  it("uses this origin's document when it lists this redirect", async () => {
    expect(await clientIdFor(HERE, doc())).toBe(HERE + "id.jsonld");
  });

  it("treats a trailing slash as the same address", async () => {
    expect(await clientIdFor(HERE, doc({ redirect_uris: ["https://backoffice.example.org"] }))).toBe(HERE + "id.jsonld");
  });

  it("registers dynamically without one, or with one for another address", async () => {
    expect(await clientIdFor(HERE, async () => new Response("", { status: 404 }))).toBeNull();
    expect(await clientIdFor(HERE, async () => new Response("<!doctype html>"))).toBeNull();
    expect(await clientIdFor(HERE, doc({ client_id: "https://other.example/id.jsonld" }))).toBeNull();
    expect(await clientIdFor(HERE, doc({ redirect_uris: ["https://other.example/"] }))).toBeNull();
  });

  it("gives up on a hung gateway instead of hanging Sign in", async () => {
    let signal: AbortSignal | undefined;
    const hung = (_: unknown, init?: RequestInit) => {
      signal = init?.signal ?? undefined;
      return new Promise<Response>(() => {});
    };
    void clientIdFor(HERE, hung as typeof fetch);
    expect(signal).toBeInstanceOf(AbortSignal);
  });
});

describe("createAuth", () => {
  it("refuses an app with no session id", () => {
    expect(() => createAuth({ sessionId: "", clientName: "x" })).toThrow(/unique per app/);
  });

  it("gives each app its own session, under its own storage key", () => {
    const a = createAuth({ sessionId: "app-a", clientName: "A" });
    const b = createAuth({ sessionId: "app-b", clientName: "B" });
    expect(a.getSession()).not.toBe(b.getSession());
    expect((a.getSession() as unknown as FakeSession).storageKey).toBe("app-a");
    expect((b.getSession() as unknown as FakeSession).storageKey).toBe("app-b");
  });

  it("signs in with the issuer, a redirect without fragment, and the app's name", async () => {
    history.replaceState(null, "", "/#/somewhere");
    const auth = createAuth({ sessionId: "app-c", clientName: "My app" });
    const fake = auth.getSession() as unknown as FakeSession;
    vi.stubGlobal("fetch", async (url: string) =>
      new Response("", { status: url.endsWith("/.well-known/openid-configuration") ? 200 : 404 })
    );
    await auth.loginWithIdentifier("https://pod.example/");
    vi.unstubAllGlobals();
    expect(fake.calls).toEqual([
      ["login", { oidcIssuer: "https://pod.example/", redirectUrl: "http://localhost:3000/", clientName: "My app" }],
    ]);
  });

  it("switches by ending only the app's session, then signing in", async () => {
    const auth = createAuth({ sessionId: "app-d", clientName: "D" });
    const fake = auth.getSession() as unknown as FakeSession;
    vi.stubGlobal("fetch", async () => new Response("", { status: 200 }));
    await auth.switchTo("https://pod.example/");
    vi.unstubAllGlobals();
    expect(fake.calls.map(([name, o]) => [name, name === "logout" ? o : undefined])).toEqual([
      ["logout", { logoutType: "app" }],
      ["login", undefined],
    ]);
  });

  it("fetches through the session as it is at call time, not as it was at creation", async () => {
    const auth = createAuth({ sessionId: "app-e", clientName: "E" });
    const fake = auth.getSession() as unknown as FakeSession;
    fake.fetchImpl = async () => new Response("signed in");
    expect(await (await auth.authFetch("https://pod.example/x")).text()).toBe("signed in");
  });

  it("puts the address back after a silent restore, unless told not to", async () => {
    const on = createAuth({ sessionId: "app-f", clientName: "F" });
    const off = createAuth({ sessionId: "app-g", clientName: "G", restoreAddress: false });
    expect(await on.completeLogin()).toEqual({ loggedIn: true, webId: "https://pod.example/me#me" });
    await off.completeLogin();
    expect(Object.keys((on.getSession() as unknown as FakeSession).listeners)).toEqual(["sessionRestore"]);
    expect(Object.keys((off.getSession() as unknown as FakeSession).listeners)).toEqual([]);
  });

  it("reports an unknown state as offline, never as signed out", async () => {
    const auth = createAuth({ sessionId: "app-h", clientName: "H" });
    (auth.getSession() as unknown as FakeSession).handleIncomingRedirect = async () => {
      throw new Error("storage blocked");
    };
    expect(await auth.completeLogin()).toEqual({ loggedIn: false, webId: null, offline: true, error: "storage blocked" });
  });
});
