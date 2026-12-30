import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { defineSolidAccount, shortWebId, SolidAccount, type SwitchChoice } from "./account";
import { createIdentities, type Identities } from "./identities";
import { defineSolidWaiting, waiting } from "./waiting";

/**
 * The element is pinned for what an app relies on: the markup its skin
 * styles, the events it wires to createAuth, the store it forgets from, and
 * that a name from a pod stays text. How it looks is each app's manual test.
 */
const ME = "https://atelier.pod.example/profile/card#me";
const BOB = "https://bob.pod.example/profile/card#me";
const ANN = "https://ann.other.example/profile/card#me";

let store: Identities;
let account: SolidAccount;

function make(props: Partial<Pick<SolidAccount, "webId" | "name" | "identities" | "links" | "todo" | "prompt" | "signInLabel">> = {}): SolidAccount {
  defineSolidAccount();
  const node = document.createElement("solid-account");
  Object.assign(node, props);
  document.body.append(node);
  return node;
}

function menu(): HTMLDetailsElement {
  return account.querySelector<HTMLDetailsElement>("details.account-menu")!;
}

function events(type: string): CustomEvent[] {
  const seen: CustomEvent[] = [];
  document.addEventListener(type, (e) => seen.push(e as CustomEvent));
  return seen;
}

beforeEach(() => {
  localStorage.clear();
  store = createIdentities("test:identities");
  store.remember({ webId: ANN, issuer: "https://other.example/", name: null });
  store.remember({ webId: BOB, issuer: "https://pod.example/", name: "Bob" });
  store.remember({ webId: ME, issuer: "https://pod.example/", name: "Atelier" });
});

afterEach(() => {
  document.body.replaceChildren();
});

describe("defineSolidAccount", () => {
  it("defines the element once; calling it again is harmless", () => {
    const first = defineSolidAccount();
    expect(defineSolidAccount()).toBe(first);
    expect(customElements.get("solid-account")).toBe(first);
    expect(document.createElement("solid-account")).toBeInstanceOf(SolidAccount);
  });

  it("defines it under another tag too", () => {
    const other = defineSolidAccount("my-account");
    expect(customElements.get("my-account")).toBe(other);
    expect(document.createElement("my-account")).toBeInstanceOf(SolidAccount);
  });
});

describe("shortWebId", () => {
  it("drops the scheme and the fragment", () => {
    expect(shortWebId(ME)).toBe("atelier.pod.example/profile/card");
    expect(shortWebId("http://x.example/me")).toBe("x.example/me");
  });
});

describe("signed out", () => {
  it("shows the prompt and one button that asks to sign in", () => {
    account = make({ prompt: "On the map already?", signInLabel: "Sign in with Solid" });
    expect(account.querySelector(".account-prompt")?.textContent).toBe("On the map already?");
    const button = account.querySelector<HTMLButtonElement>("button.account-signin")!;
    expect(button.textContent).toBe("Sign in with Solid");
    expect(account.querySelector("details")).toBeNull();
    const seen = events("solid-account-signin");
    button.click();
    expect(seen).toHaveLength(1);
    expect(seen[0].bubbles && seen[0].composed && !seen[0].cancelable).toBe(true);
    expect(seen[0].detail).toBeNull();
  });

  it("has no prompt when none is given, and says Sign in", () => {
    account = make();
    expect(account.querySelector(".account-prompt")).toBeNull();
    expect(account.querySelector(".account-signin")?.textContent).toBe("Sign in");
  });
});

describe("signed in", () => {
  it("draws the avatar, the name, the dot and the label", () => {
    account = make({ webId: ME, name: "Atelier", todo: 2, links: [{ label: "Your name, agent and inbox", href: "#/you", note: "2 to do" }] });
    const summary = account.querySelector("div.account > details.account-menu > summary")!;
    expect(summary.getAttribute("aria-label")).toBe("You: Atelier, 2 to do");
    expect(summary.querySelector(".avatar")?.firstChild?.textContent).toBe("A");
    expect(summary.querySelector(".avatar .avatar-dot")).not.toBeNull();
    expect(summary.querySelector(".account-name")?.textContent).toBe("Atelier");
    expect(summary.querySelector(".caret")?.textContent).toBe("▾");
    const first = account.querySelector(".account-pop > .account-sec")!;
    expect(first.querySelector("strong")?.textContent).toBe("Atelier");
    const id = first.querySelector(".meta")!;
    expect(id.textContent).toBe("atelier.pod.example/profile/card");
    expect(id.getAttribute("title")).toBe(ME);
    const link = account.querySelector<HTMLAnchorElement>("a.menu-link")!;
    expect(link.getAttribute("href")).toBe("#/you");
    expect(link.querySelector(".pill")?.textContent).toBe("2 to do");
  });

  it("shows the WebID, shortened, without a name, and no dot with nothing to do", () => {
    account = make({ webId: ME });
    const summary = account.querySelector("summary")!;
    expect(summary.getAttribute("aria-label")).toBe("You: atelier.pod.example/profile/card");
    expect(summary.querySelector(".avatar-dot")).toBeNull();
    expect(account.querySelector(".account-pop strong")?.textContent).toBe("You");
  });

  it("lists the other remembered WebIDs, never the current one", () => {
    account = make({ webId: ME, name: "Atelier", identities: store });
    const rows = [...account.querySelectorAll<HTMLElement>("ul.switch-list > li.switch-row")];
    expect(rows.map((r) => r.dataset.webid)).toEqual([BOB, ANN]);
    expect(rows[0].querySelector(".switch-pick")?.textContent).toBe("Bobbob.pod.example/profile/card");
    expect(rows[1].querySelector(".switch-pick")?.textContent).toBe("ann.other.example/profile/card");
    expect(rows[0].querySelector(".switch-forget")?.getAttribute("aria-label")).toBe("Forget Bob on this browser");
    expect(account.querySelector('[data-action="forget-all"]')).not.toBeNull();
  });

  it("draws no list and no Forget without others", () => {
    account = make({ webId: ME, identities: null });
    expect(account.querySelector(".switch-list")).toBeNull();
    expect(account.querySelector('[data-action="forget-all"]')).toBeNull();
    expect(account.querySelector('[data-action="another"]')?.textContent).toBe("Another WebID…");
  });

  it("keeps a name from a pod as text", () => {
    const evil = "<img src=x onerror=alert(1)>";
    store.remember({ webId: BOB, name: evil });
    account = make({ webId: ME, name: evil, identities: store, links: [{ label: evil, href: "#/x", note: evil }] });
    expect(account.querySelector("img")).toBeNull();
    expect(account.querySelector(".account-name")?.textContent).toBe(evil);
    expect(account.querySelector(".switch-pick span")?.textContent).toBe(evil);
  });
});

describe("choices", () => {
  beforeEach(() => {
    account = make({ webId: ME, name: "Atelier", identities: store });
  });

  it("asks to switch to a remembered WebID, as the store has it now", () => {
    const seen = events("solid-account-switch");
    store.remember({ webId: BOB, name: "Bob B." });
    account.querySelector<HTMLElement>(`[data-webid="${BOB}"] .switch-pick`)!.click();
    expect(seen.map((e) => e.detail)).toEqual([{ kind: "identity", identity: { webId: BOB, issuer: "https://pod.example/", name: "Bob B." } }]);
    expect(seen[0].bubbles && seen[0].composed && !seen[0].cancelable).toBe(true);
  });

  it("types its events for addEventListener, with no cast", () => {
    const kinds: SwitchChoice["kind"][] = [];
    account.addEventListener("solid-account-switch", (e) => kinds.push(e.detail.kind));
    account.addEventListener("solid-account-forget", (e) => kinds.push(...e.detail.webIds.map(() => "identity" as const)));
    account.querySelector<HTMLElement>('[data-action="provider"]')!.click();
    expect(kinds).toEqual(["provider"]);
  });

  it("asks for another WebID, another provider, and to sign out", () => {
    const switches = events("solid-account-switch");
    const signouts = events("solid-account-signout");
    account.querySelector<HTMLElement>('[data-action="another"]')!.click();
    account.querySelector<HTMLElement>('[data-action="provider"]')!.click();
    account.querySelector<HTMLElement>('[data-action="signout"]')!.click();
    expect(switches.map((e) => e.detail)).toEqual([{ kind: "another" }, { kind: "provider" }]);
    expect(signouts).toHaveLength(1);
    expect(signouts[0].detail).toBeNull();
  });

  it("forgets one, from the store and the list", () => {
    const seen = events("solid-account-forget");
    account.querySelector<HTMLElement>(`[data-webid="${BOB}"] .switch-forget`)!.click();
    expect(store.list().map((i) => i.webId)).toEqual([ME, ANN]);
    expect(account.querySelector(`[data-webid="${BOB}"]`)).toBeNull();
    expect(seen.map((e) => e.detail)).toEqual([{ webIds: [BOB] }]);
  });

  it("drops the list and Forget when the last one is forgotten", () => {
    account.querySelector<HTMLElement>(`[data-webid="${BOB}"] .switch-forget`)!.click();
    account.querySelector<HTMLElement>(`[data-webid="${ANN}"] .switch-forget`)!.click();
    expect(account.querySelector(".switch-list")).toBeNull();
    expect(account.querySelector('[data-action="forget-all"]')).toBeNull();
  });

  it("forgets all the others, never the current one", () => {
    const seen = events("solid-account-forget");
    account.querySelector<HTMLElement>('[data-action="forget-all"]')!.click();
    expect(store.list().map((i) => i.webId)).toEqual([ME]);
    expect(account.querySelector(".switch-list")).toBeNull();
    expect(account.querySelector('[data-action="forget-all"]')).toBeNull();
    expect(seen.map((e) => e.detail)).toEqual([{ webIds: [BOB, ANN] }]);
  });
});

describe("the menu", () => {
  beforeEach(() => {
    account = make({ webId: ME, name: "Atelier", identities: store, links: [{ label: "You", href: "#/you" }] });
    menu().open = true;
  });

  it("closes on Escape", () => {
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(menu().open).toBe(false);
  });

  it("closes on a click elsewhere, not on a click inside", () => {
    account.querySelector<HTMLElement>(".account-pop strong")!.click();
    expect(menu().open).toBe(true);
    document.body.click();
    expect(menu().open).toBe(false);
  });

  it("closes when its link is followed", () => {
    account.querySelector<HTMLAnchorElement>("a.menu-link")!.click();
    expect(menu().open).toBe(false);
  });

  it("stays open when a property changes", () => {
    account.todo = 3;
    expect(menu().open).toBe(true);
    expect(account.querySelector(".avatar-dot")).not.toBeNull();
  });

  it("leaves the document alone once removed", () => {
    const kept = menu();
    account.remove();
    document.body.click();
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(kept.open).toBe(true);
  });

  it("listens again when put back", () => {
    account.remove();
    document.body.append(account);
    menu().open = true;
    document.body.click();
    expect(menu().open).toBe(false);
  });

  it("aborts its document listeners on disconnect", () => {
    const add = vi.spyOn(document, "addEventListener");
    account.remove();
    document.body.append(account);
    const signals = add.mock.calls.map((c) => (c[2] as AddEventListenerOptions | undefined)?.signal);
    expect(signals.length).toBeGreaterThan(0);
    expect(signals.every((s) => s && !s.aborted)).toBe(true);
    account.remove();
    expect(signals.every((s) => s!.aborted)).toBe(true);
    add.mockRestore();
  });
});

describe("review fixes", () => {
  beforeEach(() => {
    account = make({ webId: ME, name: "Atelier", identities: store });
    menu().open = true;
  });

  it("closes when focus moves outside, not inside nor nowhere", () => {
    const outside = document.createElement("button");
    document.body.append(outside);
    const inside = account.querySelector<HTMLElement>('[data-action="another"]')!;
    const leave = (to: EventTarget | null) => inside.dispatchEvent(new FocusEvent("focusout", { bubbles: true, relatedTarget: to }));
    leave(account.querySelector('[data-action="provider"]'));
    expect(menu().open).toBe(true);
    leave(null);
    expect(menu().open).toBe(true);
    leave(outside);
    expect(menu().open).toBe(false);
  });

  it("follows the store when another tab changes it, and stays open", () => {
    store.forget(BOB);
    window.dispatchEvent(new StorageEvent("storage", { key: "other:key" }));
    expect(account.querySelector(`[data-webid="${BOB}"]`)).not.toBeNull();
    window.dispatchEvent(new StorageEvent("storage", { key: "test:identities" }));
    expect(account.querySelector(`[data-webid="${BOB}"]`)).toBeNull();
    expect(menu().open).toBe(true);
    store.forget(ANN);
    window.dispatchEvent(new StorageEvent("storage", { key: null }));
    expect(account.querySelector(".switch-list")).toBeNull();
  });

  it("stops following the store once removed", () => {
    account.remove();
    store.forget(BOB);
    window.dispatchEvent(new StorageEvent("storage", { key: "test:identities" }));
    expect(account.querySelector(`[data-webid="${BOB}"]`)).not.toBeNull();
  });

  it("puts focus on the × in the forgotten one's place, then the last, then Another WebID", () => {
    store.remember({ webId: "https://cy.example/me#me", name: "Cy" });
    store.remember({ webId: ME, name: "Atelier" });
    account.identities = store;
    // Rows: Cy, Bob, Ann.
    account.querySelector<HTMLElement>(`[data-webid="${BOB}"] .switch-forget`)!.click();
    expect(document.activeElement?.closest<HTMLElement>(".switch-row")?.dataset.webid).toBe(ANN);
    account.querySelector<HTMLElement>(`[data-webid="${ANN}"] .switch-forget`)!.click();
    expect(document.activeElement?.closest<HTMLElement>(".switch-row")?.dataset.webid).toBe("https://cy.example/me#me");
    account.querySelector<HTMLElement>('[data-action="forget-all"]')!.click();
    expect(document.activeElement).toBe(account.querySelector('[data-action="another"]'));
  });

  it("says nothing was forgotten when the store could not forget", () => {
    const seen = events("solid-account-forget");
    account.identities = { ...store, forget: () => {} };
    account.querySelector<HTMLElement>(`[data-webid="${BOB}"] .switch-forget`)!.click();
    expect(seen).toHaveLength(0);
    expect(account.querySelector(`[data-webid="${BOB}"]`)).not.toBeNull();
  });

  it("draws a link only for a page or a mail", () => {
    account.links = [
      { label: "rel", href: "#/you" },
      { label: "web", href: "https://x.example/" },
      { label: "mail", href: "mailto:a@x.example" },
      { label: "js", href: "javascript:alert(1)" },
      { label: "data", href: "data:text/html,<b>x</b>" },
    ];
    const links = [...account.querySelectorAll(".menu-link")].filter((n) => ["rel", "web", "mail", "js", "data"].includes(n.textContent!));
    expect(links.map((n) => [n.textContent, n.tagName, n.getAttribute("href")])).toEqual([
      ["rel", "A", "#/you"],
      ["web", "A", "https://x.example/"],
      ["mail", "A", "mailto:a@x.example"],
      ["js", "SPAN", null],
      ["data", "SPAN", null],
    ]);
  });
});

describe("signed out, with WebIDs remembered on this browser", () => {
  beforeEach(() => {
    account = make({ prompt: "On the map already?", identities: store });
  });

  it("lists them inline between the prompt and the sign-in button", () => {
    const box = account.querySelector("div.account")!;
    expect([...box.children].map((c) => c.className)).toEqual(["account-prompt", "switch-list", "account-signin"]);
    expect(account.querySelector("details")).toBeNull();
    const rows = [...account.querySelectorAll<HTMLElement>("ul.switch-list > li.switch-row")];
    expect(rows.map((r) => r.dataset.webid)).toEqual([ME, BOB, ANN]);
    expect(rows[0].querySelector(".switch-pick")?.textContent).toBe("Atelieratelier.pod.example/profile/card");
    expect(rows[2].querySelector(".switch-forget")?.getAttribute("aria-label")).toBe("Forget ann.other.example/profile/card on this browser");
    expect(account.querySelector('[data-action="forget-all"]')).toBeNull();
  });

  it("asks to switch to the one picked, and still to sign in with the button", () => {
    const switches = events("solid-account-switch");
    const signins = events("solid-account-signin");
    account.querySelector<HTMLElement>(`[data-webid="${BOB}"] .switch-pick`)!.click();
    account.querySelector<HTMLElement>(".account-signin")!.click();
    expect(switches.map((e) => e.detail)).toEqual([{ kind: "identity", identity: { webId: BOB, issuer: "https://pod.example/", name: "Bob" } }]);
    expect(switches[0].bubbles && switches[0].composed && !switches[0].cancelable).toBe(true);
    expect(signins).toHaveLength(1);
  });

  it("forgets one, moves focus to the next ×, then to the sign-in button", () => {
    const seen = events("solid-account-forget");
    account.querySelector<HTMLElement>(`[data-webid="${BOB}"] .switch-forget`)!.click();
    expect(store.list().map((i) => i.webId)).toEqual([ME, ANN]);
    expect(seen.map((e) => e.detail)).toEqual([{ webIds: [BOB] }]);
    expect(document.activeElement?.closest<HTMLElement>(".switch-row")?.dataset.webid).toBe(ANN);
    account.querySelector<HTMLElement>(`[data-webid="${ANN}"] .switch-forget`)!.click();
    account.querySelector<HTMLElement>(`[data-webid="${ME}"] .switch-forget`)!.click();
    expect(account.querySelector(".switch-list")).toBeNull();
    expect(document.activeElement).toBe(account.querySelector(".account-signin"));
  });

  it("keeps a name from a pod as text", () => {
    const evil = "<img src=x onerror=alert(1)>";
    store.remember({ webId: BOB, name: evil });
    account.identities = store;
    expect(account.querySelector("img")).toBeNull();
    expect(account.querySelector(`[data-webid="${BOB}"] .switch-pick span`)?.textContent).toBe(evil);
  });

  it("is the plain sign-in when nothing is remembered", () => {
    store.forgetAll();
    account.identities = store;
    const box = account.querySelector("div.account")!;
    expect([...box.children].map((c) => c.className)).toEqual(["account-prompt", "account-signin"]);
    expect(account.querySelector("ul")).toBeNull();
  });

  it("lists them once signed out, and only the others once signed in", () => {
    account.webId = ME;
    expect([...account.querySelectorAll<HTMLElement>(".switch-row")].map((r) => r.dataset.webid)).toEqual([BOB, ANN]);
    account.webId = null;
    expect([...account.querySelectorAll<HTMLElement>(".switch-row")].map((r) => r.dataset.webid)).toEqual([ME, BOB, ANN]);
  });
});

describe("leaving the account while a named operation runs", () => {
  const question = () => document.querySelector<HTMLDialogElement>("dialog.waiting-leave");
  const press = (selector: string) => question()!.querySelector<HTMLElement>(selector)!.click();
  const BOB_KNOWN = { webId: BOB, issuer: "https://pod.example/", name: "Bob" };
  const ways: [string, string, string, unknown][] = [
    ["Sign out", '[data-action="signout"]', "solid-account-signout", null],
    ["a remembered WebID", `[data-webid="${BOB}"] .switch-pick`, "solid-account-switch", { kind: "identity", identity: BOB_KNOWN }],
    ["Another WebID…", '[data-action="another"]', "solid-account-switch", { kind: "another" }],
    ["Another provider…", '[data-action="provider"]', "solid-account-switch", { kind: "provider" }],
  ];
  let end: () => Promise<void>;

  beforeEach(async () => {
    defineSolidWaiting();
    document.createElement("solid-waiting").words = {
      saving: "s", keepOpen: "k", slow: "s", close: "c", failed: () => "f",
      running: "Something is still running.", wait: "Wait", signOutAnyway: "Sign out anyway", switchAnyway: "Switch anyway",
    };
    account = make({ webId: ME, name: "Atelier", identities: store });
    menu().open = true;
    let stop!: () => void;
    const done = waiting.run("k", "Moving", () => new Promise<void>((resolve) => { stop = resolve; }), { running: "A move is still running." });
    await Promise.resolve();
    end = () => (stop(), done);
  });
  afterEach(() => end());

  it.each(ways)("%s asks first, and says nothing until the person goes anyway", (_, selector, type, detail) => {
    const seen = events(type);
    const button = account.querySelector<HTMLElement>(selector)!;
    button.focus();
    button.click();
    expect(question()!.querySelector(".waiting-leave-text")!.textContent).toBe("A move is still running.");
    expect(question()!.querySelector(".waiting-leave-go")!.textContent).toBe(type === "solid-account-signout" ? "Sign out anyway" : "Switch anyway");
    expect(seen).toHaveLength(0);
    press(".waiting-leave-go");
    expect(seen.map((e) => e.detail)).toEqual([detail]);
  });

  it.each(ways)("%s says nothing after Wait: the menu is closed, the focus on it", (_, selector, type) => {
    const seen = events(type);
    account.querySelector<HTMLElement>(selector)!.click();
    press(".waiting-leave-wait");
    expect(question()).toBeNull();
    expect(seen).toHaveLength(0);
    expect(menu().open).toBe(false);
    expect(document.activeElement).toBe(account.querySelector("summary"));
  });

  it("says nothing when the work ends first; the next try asks nothing", async () => {
    const seen = events("solid-account-signout");
    const signOut = () => account.querySelector<HTMLElement>('[data-action="signout"]')!;
    signOut().focus();
    signOut().click();
    await end();
    expect(question()).toBeNull();
    expect(seen).toHaveLength(0);
    expect(document.activeElement).toBe(account.querySelector("summary"));
    signOut().click();
    expect(seen).toHaveLength(1);
  });

  it("closes the menu also where a pressed button does not take the focus", async () => {
    account.querySelector<HTMLElement>('[data-action="signout"]')!.click();
    await end();
    expect(menu().open).toBe(false);
  });

  it("leaves the menu as it is when nothing runs", async () => {
    await end();
    const seen = events("solid-account-signout");
    account.querySelector<HTMLElement>('[data-action="signout"]')!.click();
    expect(seen).toHaveLength(1);
    expect(menu().open).toBe(true);
  });

  it("keeps asking when the app draws its header again, and tells the new element", () => {
    const old = vi.fn();
    account.addEventListener("solid-account-signout", old);
    account.querySelector<HTMLElement>('[data-action="signout"]')!.click();
    account.remove();
    account = make({ webId: ME, name: "Atelier", identities: store });
    const now = vi.fn();
    account.addEventListener("solid-account-signout", now);
    expect(question()).not.toBeNull();
    press(".waiting-leave-go");
    expect([old.mock.calls.length, now.mock.calls.length]).toEqual([0, 1]);
  });

  it("tells the element that asked when no other took its place", () => {
    const seen = vi.fn();
    account.addEventListener("solid-account-signout", seen);
    account.querySelector<HTMLElement>('[data-action="signout"]')!.click();
    account.remove();
    make({ webId: BOB }); // somebody else's
    press(".waiting-leave-go");
    expect(seen).toHaveBeenCalledTimes(1);
  });

  it("asks nothing to sign in, to forget a WebID, or signed out", () => {
    const forgets = events("solid-account-forget");
    account.querySelector<HTMLElement>(`[data-webid="${ANN}"] .switch-forget`)!.click();
    expect(forgets).toHaveLength(1);
    account.webId = null;
    const signins = events("solid-account-signin");
    const switches = events("solid-account-switch");
    account.querySelector<HTMLElement>(".account-signin")!.click();
    account.querySelector<HTMLElement>(`[data-webid="${BOB}"] .switch-pick`)!.click();
    expect(question()).toBeNull();
    expect([signins.length, switches.length]).toEqual([1, 1]);
  });
});
