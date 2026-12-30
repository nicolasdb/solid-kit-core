import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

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
  async handleIncomingRedirect(): Promise<{ isLoggedIn: boolean; webId?: string }> {
    return { isLoggedIn: true, webId: "https://pod.example/me#me" };
  }
  async login(o: unknown) {
    // A hint rides on handleRedirect (see hintedRedirect): recorded as the WebID it carries.
    const { handleRedirect, ...rest } = (o ?? {}) as { handleRedirect?: { loginHint?: string } };
    this.calls.push(["login", handleRedirect ? { ...rest, loginHint: handleRedirect.loginHint } : o]);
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

const { clientIdFor, createAuth, discoverOidcIssuer, redirectUrlFrom, restoredAddress, withLoginHint } = await import("./auth");
const { defineSolidWaiting, waiting } = await import("./waiting");

beforeEach(() => {
  mockGetSolidDataset.mockReset();
  mockGetThing.mockReset();
  mockGetUrl.mockReset();
});

afterEach(() => {
  vi.unstubAllGlobals();
  history.replaceState(null, "", "/");
  localStorage.clear();
  sessionStorage.clear();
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

describe("withLoginHint", () => {
  it("adds the WebID as login_hint, keeping every other parameter", () => {
    const url = new URL(withLoginHint("https://idp.example/auth?client_id=c&prompt=consent", "https://idp.example/me/profile/card#me"));
    expect(url.searchParams.get("login_hint")).toBe("https://idp.example/me/profile/card#me");
    expect(url.searchParams.get("client_id")).toBe("c");
    expect(url.searchParams.get("prompt")).toBe("consent");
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

  it("hints the WebID when signing in with one, not with an issuer", async () => {
    const auth = createAuth({ sessionId: "app-h", clientName: "H" });
    const fake = auth.getSession() as unknown as FakeSession;
    mockGetSolidDataset.mockResolvedValue({});
    mockGetThing.mockReturnValue({});
    mockGetUrl.mockReturnValue("https://pod.example/");
    vi.stubGlobal("fetch", async () => new Response("", { status: 404 }));
    await auth.loginWithIdentifier("https://pod.example/me/profile/card#me");
    vi.unstubAllGlobals();
    expect(fake.calls).toEqual([
      ["login", { oidcIssuer: "https://pod.example/", redirectUrl: "http://localhost:3000/", clientName: "H", loginHint: "https://pod.example/me/profile/card#me" }],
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

describe("authFetch and logout, for what is being saved", () => {
  const URL_ = "https://pod.example/x";
  let n = 0;

  /** An app whose next requests wait for the test. */
  function held() {
    const auth = createAuth({ sessionId: `waiting-${++n}`, clientName: "W" });
    const answers: { ok: () => void; fail: () => void }[] = [];
    const fake = auth.getSession() as unknown as FakeSession;
    fake.fetchImpl = () =>
      new Promise<Response>((resolve, reject) => {
        answers.push({ ok: () => resolve(new Response(null)), fail: () => reject(new TypeError("Failed to fetch")) });
      });
    return { auth, fake, answers };
  }
  /** Whether closing the page now makes the browser ask. */
  const asks = () => !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));

  it.each(["PUT", "PATCH", "POST", "DELETE", "put"])("asks before leaving only while a %s is under way", async (method) => {
    const { auth, answers } = held();
    expect(asks()).toBe(false);

    const answered = auth.authFetch(URL_, { method });
    const rejected = auth.authFetch(URL_, { method });
    expect(asks()).toBe(true);
    answers[0].ok();
    await answered;
    expect(asks()).toBe(true); // the other one still runs
    answers[1].fail();
    await expect(rejected).rejects.toThrow("Failed to fetch");
    expect(asks()).toBe(false);
  });

  it("does not ask for reads", async () => {
    const { auth, answers } = held();
    const reads = [
      auth.authFetch(URL_),
      auth.authFetch(new URL(URL_), {}),
      auth.authFetch(new Request(URL_)),
      ...["GET", "HEAD", "OPTIONS", "get"].map((method) => auth.authFetch(URL_, { method })),
      auth.authFetch(new Request(URL_, { method: "PUT" }), { method: "GET" }), // init wins, as in fetch
    ];
    expect(asks()).toBe(false);
    for (const answer of answers) answer.ok();
    await Promise.all(reads);
  });

  it("takes the method from a Request", async () => {
    const { auth, answers } = held();
    const write = auth.authFetch(new Request(URL_, { method: "PUT" }));
    expect(asks()).toBe(true);
    answers[0].ok();
    await write;
    expect(asks()).toBe(false);
  });

  it("stops asking when the session's fetch throws at once", () => {
    const { auth, fake } = held();
    fake.fetchImpl = () => {
      throw new Error("no session");
    };
    expect(() => auth.authFetch(URL_, { method: "PUT" })).toThrow("no session");
    expect(asks()).toBe(false);
  });

  it("reaches a global fetch swapped for this one call, and hands back the session's own promise", async () => {
    const { auth, fake } = held();
    const answer = Promise.resolve(new Response("swapped"));
    const swapped = vi.fn(() => answer);
    fake.fetchImpl = ((...a: Parameters<typeof fetch>) => globalThis.fetch(...a)) as unknown as typeof fake.fetchImpl;
    const init = { method: "PUT" };

    const real = globalThis.fetch;
    globalThis.fetch = swapped;
    const sent = auth.authFetch(URL_, init);
    globalThis.fetch = real;

    expect(swapped).toHaveBeenCalledExactlyOnceWith(URL_, init);
    expect(sent).toBe(answer);
    await sent;
  });

  it.each(["logout", "endAppSession"] as const)("%s clears a failure, and hides an operation that fails later", async (end) => {
    defineSolidWaiting();
    const line = document.createElement("solid-waiting");
    line.words = { saving: "Saving", keepOpen: "Stay", slow: "Slow", close: "Close", running: "Still running.", wait: "Wait", signOutAnyway: "Sign out anyway", switchAnyway: "Switch anyway", failed: (label) => `${label} failed` };
    document.body.append(line);
    const { auth } = held();
    let fail!: (err: Error) => void;

    await waiting.run("a", "Moving a", () => Promise.reject(new Error("refused"))).catch(() => {});
    const later = waiting.run("b", "Moving b", () => new Promise((_, reject) => { fail = reject; }));
    await vi.waitFor(() => expect(line.textContent).toContain("Moving b"));
    expect(line.textContent).toContain("Moving a failed");

    await auth[end]();
    expect(line.textContent).toBe("");
    expect(asks()).toBe(true); // its work still runs

    fail(new Error("refused"));
    await expect(later).rejects.toThrow("refused");
    await new Promise((resolve) => setTimeout(resolve));
    expect(line.textContent).toBe("");
    expect(asks()).toBe(false);
    line.remove();
  });
});

describe("a sign-out during a save", () => {
  it.each(["logout", "endAppSession"] as const)("%s: its writes show no line until somebody signs in, then saves do", async (end) => {
    defineSolidWaiting();
    const line = document.createElement("solid-waiting");
    line.words = { saving: "Saving", keepOpen: "Stay", slow: "Slow", close: "Close", running: "Still running.", wait: "Wait", signOutAnyway: "Sign out anyway", switchAnyway: "Switch anyway", failed: (label) => `${label} failed` };
    document.body.append(line);
    const auth = createAuth({ sessionId: `cut-${end}`, clientName: "W" });
    const fake = auth.getSession() as unknown as FakeSession;
    const answers: (() => void)[] = [];
    fake.fetchImpl = () => new Promise<Response>((resolve) => answers.push(() => resolve(new Response(null))));
    const put = () => auth.authFetch("https://pod.example/x", { method: "PUT" });
    const past = () => new Promise((resolve) => setTimeout(resolve, 450));

    const sent = [put()];
    await auth[end]();
    sent.push(put()); // the same work goes on
    await past();
    expect(line.textContent).toBe("");

    fake.handleIncomingRedirect = async () => ({ isLoggedIn: false });
    await auth.completeLogin();
    sent.push(put()); // still nobody
    await past();
    expect(line.textContent).toBe("");

    fake.handleIncomingRedirect = async () => ({ isLoggedIn: true, webId: "https://pod.example/next#me" });
    await auth.completeLogin();
    sent.push(put());
    await past();
    expect(line.textContent).toContain("Saving");

    line.remove();
    for (const answer of answers) answer();
    await Promise.all(sent);
  });
});

describe("switchTo a remembered WebID", () => {
  const HERE = "http://localhost:3000/";
  const CLIENT_ID = HERE + "id.jsonld";
  const A = "https://a.example/";
  const B = "https://b.example/";
  const BOB = "https://b.example/bob/profile/card#me";
  const ME = "https://a.example/me/profile/card#me";
  let n = 0;

  /** Issuers answer as providers; this deploy has a Client ID Document unless told otherwise. */
  function stubFetch({ clientIdDocument = true } = {}) {
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/.well-known/openid-configuration")) return new Response("", { status: 200 });
      if (url === CLIENT_ID && clientIdDocument) return Response.json({ client_id: CLIENT_ID, redirect_uris: [HERE] });
      return new Response("", { status: 404 });
    });
  }

  /** An app signed in on issuer A as ME, as after a normal sign-in and its return. */
  async function signedInOnA(opts = {}) {
    stubFetch(opts);
    const auth = createAuth({ sessionId: `switch-${++n}`, clientName: "S" });
    const fake = auth.getSession() as unknown as FakeSession;
    fake.handleIncomingRedirect = async () => ({ isLoggedIn: true, webId: ME });
    await auth.loginWithIdentifier(A);
    await auth.completeLogin();
    fake.calls = [];
    return { auth, fake, pendingKey: `switch-${n}:switch` };
  }

  /** A sign-in at this issuer; with a WebID, the login_hint core sends for it. */
  const normal = (oidcIssuer: string, clientId = true, loginHint?: string) => ({
    oidcIssuer,
    redirectUrl: HERE,
    clientName: "S",
    ...(clientId ? { clientId: CLIENT_ID } : {}),
    ...(loginHint ? { loginHint } : {}),
  });

  it("keeps the string form as it was: end the app's session, then a normal sign-in", async () => {
    const { auth, fake, pendingKey } = await signedInOnA();
    await auth.switchTo(B);
    expect(fake.calls).toEqual([
      ["logout", { logoutType: "app" }],
      ["login", normal(B)],
    ]);
    expect(sessionStorage.getItem(pendingKey)).toBeNull();
  });

  it("signs in silently at another issuer, keeping the current session, and notes what it asked for", async () => {
    const { auth, fake, pendingKey } = await signedInOnA();
    await auth.switchTo({ webId: BOB, issuer: B });
    expect(fake.calls).toEqual([["login", { ...normal(B, true, BOB), prompt: "none" }]]);
    expect(JSON.parse(sessionStorage.getItem(pendingKey)!)).toEqual({ webId: BOB, issuer: B });
  });

  it("reads the issuer from the WebID's profile when the identity has none", async () => {
    const { auth, fake } = await signedInOnA();
    mockGetSolidDataset.mockResolvedValue({});
    mockGetThing.mockReturnValue({});
    mockGetUrl.mockReturnValue(B);
    await auth.switchTo({ webId: BOB, issuer: "" });
    expect(mockGetSolidDataset).toHaveBeenCalledWith("https://b.example/bob/profile/card");
    expect(fake.calls).toEqual([["login", { ...normal(B, true, BOB), prompt: "none" }]]);
  });

  it("signs in normally at the current issuer, a trailing slash being the same issuer", async () => {
    const { auth, fake, pendingKey } = await signedInOnA();
    await auth.switchTo({ webId: "https://a.example/other/profile/card#me", issuer: "https://a.example" });
    expect(fake.calls).toEqual([
      ["logout", { logoutType: "app" }],
      ["login", normal("https://a.example", true, "https://a.example/other/profile/card#me")],
    ]);
    expect(sessionStorage.getItem(pendingKey)).toBeNull();
  });

  it("signs in normally without a Client ID Document", async () => {
    const { auth, fake, pendingKey } = await signedInOnA({ clientIdDocument: false });
    await auth.switchTo({ webId: BOB, issuer: B });
    expect(fake.calls).toEqual([
      ["logout", { logoutType: "app" }],
      ["login", normal(B, false, BOB)],
    ]);
    expect(sessionStorage.getItem(pendingKey)).toBeNull();
  });

  it("forgets the issuer on sign-out, so a remembered WebID there is silent again", async () => {
    const { auth, fake } = await signedInOnA();
    await auth.logout();
    fake.calls = [];
    await auth.switchTo({ webId: ME, issuer: A });
    expect(fake.calls).toEqual([["login", { ...normal(A, true, ME), prompt: "none" }]]);
  });

  it("signs in normally at a plain-http issuer away from this machine", async () => {
    const { auth, fake, pendingKey } = await signedInOnA();
    await auth.switchTo({ webId: "http://pod.lan/bob/profile/card#me", issuer: "http://pod.lan/" });
    expect(fake.calls).toEqual([
      ["logout", { logoutType: "app" }],
      ["login", normal("http://pod.lan/", true, "http://pod.lan/bob/profile/card#me")],
    ]);
    expect(sessionStorage.getItem(pendingKey)).toBeNull();
  });

  it("signs in silently at a plain-http issuer on this machine", async () => {
    for (const issuer of ["http://localhost:3001/", "http://127.0.0.1:3001/"]) {
      const { auth, fake } = await signedInOnA();
      await auth.switchTo({ webId: issuer + "bob/profile/card#me", issuer });
      expect(fake.calls).toEqual([["login", { ...normal(issuer, true, issuer + "bob/profile/card#me"), prompt: "none" }]]);
    }
  });

  it("takes a current issuer that is not a URL as unknown", async () => {
    const { auth, fake, pendingKey } = await signedInOnA();
    localStorage.setItem(pendingKey.replace(/:switch$/, ":issuer"), "javascript:alert(1)");
    await auth.switchTo({ webId: ME, issuer: A });
    expect(fake.calls).toEqual([["login", { ...normal(A, true, ME), prompt: "none" }]]);
  });

  it("goes straight to the normal sign-in when that issuer last gave another WebID", async () => {
    // Signed in once on A as ME: A's last WebID is ME. Then signed out of the app only.
    const { auth, fake } = await signedInOnA();
    await auth.endAppSession();
    fake.calls = [];
    const OTHER = "https://a.example/other/profile/card#me";
    await auth.switchTo({ webId: OTHER, issuer: "https://a.example" });
    expect(fake.calls).toEqual([
      ["logout", { logoutType: "app" }],
      ["login", normal("https://a.example", true, OTHER)],
    ]);
    // The one A gave last is still silent (from no session: the normal sign-in above made A current).
    await auth.endAppSession();
    fake.calls = [];
    await auth.switchTo({ webId: ME, issuer: A });
    expect(fake.calls).toEqual([["login", { ...normal(A, true, ME), prompt: "none" }]]);
  });

  it("keeps a malformed record of last WebIDs as nothing known", async () => {
    for (const bad of ["not json", "[]", JSON.stringify({ "https://b.example": "javascript:alert(1)" })]) {
      const { auth, fake, pendingKey } = await signedInOnA();
      localStorage.setItem(pendingKey.replace(/:switch$/, ":last"), bad);
      fake.calls = [];
      await auth.switchTo({ webId: BOB, issuer: B });
      expect(fake.calls).toEqual([["login", { ...normal(B, true, BOB), prompt: "none" }]]);
    }
  });

  it("refuses a WebID that is not an http(s) URL", async () => {
    const { auth, fake } = await signedInOnA();
    await expect(auth.switchTo({ webId: "javascript:alert(1)", issuer: B })).rejects.toThrow(/http/);
    expect(fake.calls).toEqual([]);
  });

  it("leaves no pending switch when the sign-in could not start", async () => {
    const { auth, fake, pendingKey } = await signedInOnA();
    fake.login = async () => {
      throw new Error("provider down");
    };
    await expect(auth.switchTo({ webId: BOB, issuer: B })).rejects.toThrow("provider down");
    expect(sessionStorage.getItem(pendingKey)).toBeNull();
  });

  describe("completeLogin, after a silent switch", () => {
    async function switched(back: string, result: { isLoggedIn: boolean; webId?: string }) {
      const ctx = await signedInOnA();
      await ctx.auth.switchTo({ webId: BOB, issuer: B });
      ctx.fake.calls = [];
      history.replaceState(null, "", back);
      ctx.fake.handleIncomingRedirect = async () => result;
      return ctx;
    }

    it("is signed in when the provider gave the WebID asked for", async () => {
      const { auth, fake, pendingKey } = await switched("/?code=c&state=s", { isLoggedIn: true, webId: BOB });
      expect(await auth.completeLogin()).toEqual({ loggedIn: true, webId: BOB });
      expect(fake.calls).toEqual([]);
      expect(sessionStorage.getItem(pendingKey)).toBeNull();
    });

    it("signs in normally, once, when the provider gave another WebID", async () => {
      const { auth, fake, pendingKey } = await switched("/?code=c&state=s", { isLoggedIn: true, webId: ME });
      expect(await auth.completeLogin()).toEqual({ loggedIn: false, webId: null, redirecting: true });
      // No prompt: the fallback is never silent, so it cannot loop.
      expect(fake.calls).toEqual([
        ["logout", { logoutType: "app" }],
        ["login", normal(B, true, BOB)],
      ]);
      expect(sessionStorage.getItem(pendingKey)).toBeNull();
      // The record went with the first call: the same answer again changes nothing.
      fake.calls = [];
      expect(await auth.completeLogin()).toEqual({ loggedIn: true, webId: ME });
      expect(fake.calls).toEqual([]);
    });

    it("remembers the WebID the issuer gave instead, so the next switch to BOB is not silent", async () => {
      const { auth, fake } = await switched("/?code=c&state=s", { isLoggedIn: true, webId: ME });
      await auth.completeLogin();
      history.replaceState(null, "", "/");
      fake.calls = [];
      await auth.endAppSession();
      fake.calls = [];
      await auth.switchTo({ webId: BOB, issuer: B });
      expect(fake.calls).toEqual([
        ["logout", { logoutType: "app" }],
        ["login", normal(B, true, BOB)],
      ]);
    });

    it("signs in normally when the provider answered with an error", async () => {
      const { auth, fake, pendingKey } = await switched(
        "/?error=interaction_required&error_description=An%20account%20cookie%20is%20required.&state=s",
        { isLoggedIn: false },
      );
      expect(await auth.completeLogin()).toEqual({ loggedIn: false, webId: null, redirecting: true });
      expect(fake.calls).toEqual([
        ["logout", { logoutType: "app" }],
        ["login", normal(B, true, BOB)],
      ]);
      expect(sessionStorage.getItem(pendingKey)).toBeNull();
    });

    it("reports a fallback that could not start, without throwing", async () => {
      const { auth, fake } = await switched("/?error=login_required&state=s", { isLoggedIn: false });
      fake.login = async () => {
        throw new Error("provider down");
      };
      expect(await auth.completeLogin()).toEqual({ loggedIn: false, webId: null, error: "provider down" });
    });

    it("ignores a leftover record on a load that is not the provider's answer", async () => {
      const { auth, fake, pendingKey } = await switched("/", { isLoggedIn: true, webId: ME });
      expect(await auth.completeLogin()).toEqual({ loggedIn: true, webId: ME });
      expect(fake.calls).toEqual([]);
      expect(sessionStorage.getItem(pendingKey)).toBeNull();
    });

    it("signs in normally, once, when the provider's answer cannot be processed", async () => {
      const { auth, fake, pendingKey } = await switched("/?code=c&state=s", { isLoggedIn: false });
      fake.handleIncomingRedirect = async () => {
        throw new Error("token exchange failed");
      };
      expect(await auth.completeLogin()).toEqual({ loggedIn: false, webId: null, redirecting: true });
      expect(fake.calls).toEqual([
        ["logout", { logoutType: "app" }],
        ["login", normal(B, true, BOB)],
      ]);
      expect(sessionStorage.getItem(pendingKey)).toBeNull();
    });

    it("signs in normally even when the unreadable session will not log out", async () => {
      const { auth, fake } = await switched("/?error=login_required&state=s", { isLoggedIn: false });
      fake.handleIncomingRedirect = async () => {
        throw new Error("storage blocked");
      };
      fake.logout = async () => {
        throw new Error("storage blocked");
      };
      expect(await auth.completeLogin()).toEqual({ loggedIn: false, webId: null, redirecting: true });
      expect(fake.calls).toEqual([["login", normal(B, true, BOB)]]);
    });

    it("reports offline when that answer cannot be processed and the fallback cannot start", async () => {
      const { auth, fake, pendingKey } = await switched("/?code=c&state=s", { isLoggedIn: false });
      fake.handleIncomingRedirect = async () => {
        throw new Error("storage blocked");
      };
      fake.login = async () => {
        throw new Error("provider down");
      };
      expect(await auth.completeLogin()).toEqual({ loggedIn: false, webId: null, offline: true, error: "storage blocked" });
      expect(sessionStorage.getItem(pendingKey)).toBeNull();
    });

    it("reports offline, and drops the record, when a plain reload cannot be checked", async () => {
      const { auth, fake, pendingKey } = await switched("/", { isLoggedIn: false });
      fake.handleIncomingRedirect = async () => {
        throw new Error("storage blocked");
      };
      expect(await auth.completeLogin()).toEqual({ loggedIn: false, webId: null, offline: true, error: "storage blocked" });
      expect(fake.calls).toEqual([]);
      expect(sessionStorage.getItem(pendingKey)).toBeNull();
    });
  });

  it("does nothing special with an error and no switch pending", async () => {
    const { auth, fake } = await signedInOnA();
    history.replaceState(null, "", "/?error=login_required&state=s");
    fake.handleIncomingRedirect = async () => ({ isLoggedIn: false });
    expect(await auth.completeLogin()).toEqual({ loggedIn: false, webId: null });
    expect(fake.calls).toEqual([]);
  });

  it("ignores a malformed pending record, and removes it", async () => {
    for (const raw of ["not json", "null", "[]", JSON.stringify({ webId: "javascript:alert(1)", issuer: B }), JSON.stringify({ webId: BOB, issuer: 42 }), JSON.stringify({ webId: BOB, issuer: "http://pod.lan/" })]) {
      const { auth, fake, pendingKey } = await signedInOnA();
      sessionStorage.setItem(pendingKey, raw);
      history.replaceState(null, "", "/?code=c&state=s");
      expect(await auth.completeLogin()).toEqual({ loggedIn: true, webId: ME });
      expect(fake.calls).toEqual([]);
      expect(sessionStorage.getItem(pendingKey)).toBeNull();
    }
  });
});
