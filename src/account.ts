/**
 * <solid-account>: who is signed in, and the way to another WebID, as one menu.
 * The backoffice's account menu (solid-backoffice src/shell.ts), made a custom
 * element so every app shows the same thing and gets the same fixes.
 *
 * Light DOM, no styles shipped: each app's skin styles the class names below,
 * which are the backoffice's, so its CSS applies as is. The element never signs
 * anyone in or out itself: it says what was chosen, as events, and the app does
 * it (an app has its own state to clear first). Forgetting a remembered WebID
 * is the one thing it does on its own, in the identities store it is given.
 *
 * While an operation named with `waiting.run` runs, "Sign out" and every switch
 * ask first (waiting.ts, `askToLeave`): the event comes only if the person
 * chooses to go anyway. The app does nothing for it.
 *
 * Signed out (no webId): an optional prompt ("On the map already?"), then the
 * WebIDs remembered on this browser if there are any (the same switch-list
 * rows as the signed-in menu, inline, not in a pop-up; picking one asks to
 * switch to it), then one button, "Sign in" (signInLabel), for a new one.
 *
 * Class names: account, account-menu (the <details>), avatar, account-name,
 * caret, account-pop, account-sec, menu-link, meta, switch-list, switch-row,
 * switch-pick, switch-forget, account-signin, account-prompt.
 *
 * Registration is explicit (the package has no side effects): call
 * defineSolidAccount() once; calling it again is harmless.
 */
import type { Identities, Identity } from "./identities.js";
import { askToLeave, operationsRunning, type Leaving } from "./waiting.js";

/** What a choice among the other WebIDs asks for. The backoffice's SwitchChoice, unchanged. */
export type SwitchChoice = { kind: "identity"; identity: Identity } | { kind: "another" } | { kind: "provider" };

/** A link of the app's own in the menu, under the name ("Your name, agent and inbox"). */
export interface AccountLink {
  label: string;
  href: string;
  /** A short note beside it, e.g. "2 to do". */
  note?: string;
}

/**
 * Events, all bubbling and composed, none cancelable:
 * - "solid-account-signin"  detail: null           (signed out, the button)
 * - "solid-account-switch"  detail: SwitchChoice   (a remembered WebID, "Another WebID…", "Another provider…")
 * - "solid-account-signout" detail: null           ("Sign out")
 * - "solid-account-forget"  detail: { webIds: string[] } (after the store forgot them; for an app that mirrors the list)
 */
export interface SolidAccountEventMap {
  "solid-account-signin": CustomEvent<null>;
  "solid-account-switch": CustomEvent<SwitchChoice>;
  "solid-account-signout": CustomEvent<null>;
  "solid-account-forget": CustomEvent<{ webIds: string[] }>;
}

/** The properties an app sets. Setting any of them redraws, keeping the menu open if it was. */
export interface SolidAccountProps {
  /** Signed in as this WebID; null or "" is signed out. */
  webId: string | null;
  /** The name to show; the WebID, shortened, when null. */
  name: string | null;
  /** Remembered WebIDs on this browser; the current one is left out of the list. Signed out, they are listed above the sign-in button. Without it, no list and no "Forget". */
  identities: Identities | null;
  /** The app's own links under the name. */
  links: AccountLink[];
  /** A dot on the avatar, and a count in its label, while steps are left to do. */
  todo: number;
  /** Signed out: the words before the button. */
  prompt: string;
  /** Signed out: the button's label. Default "Sign in". */
  signInLabel: string;
}

/** "https://atelier.pod.example/profile/card#me" → "atelier.pod.example/profile/card": what the menu shows for a WebID. */
export function shortWebId(webId: string): string {
  const short = webId.replace(/^https?:\/\//, "").replace(/#.*$/, "");
  return short || webId;
}

function initial(text: string): string {
  const letter = text.replace(/^https?:\/\//, "").match(/[\p{L}\p{N}]/u);
  return letter ? letter[0].toUpperCase() : "?";
}

/**
 * Every node is made with createElement and textContent, never innerHTML:
 * names and WebIDs come from whatever pod a person signed in with, and a
 * name is text, whatever characters it holds.
 */
function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, string> = {},
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
  node.append(...children);
  return node;
}

/**
 * An app's link is drawn as a link only when following it goes to a page or
 * a mail: a href of javascript: or data: would run in the app's origin.
 * Relative addresses resolve against the page, so they pass as http(s).
 */
function safeHref(href: string): boolean {
  try {
    return ["http:", "https:", "mailto:"].includes(new URL(href, document.baseURI).protocol);
  } catch {
    return false;
  }
}

const PROPS = ["webId", "name", "identities", "links", "todo", "prompt", "signInLabel"] as const;

// Importing the package must not throw where there is no DOM (a server, a
// test in Node), since createAuth and createIdentities are in the same
// entry point; the element is only usable, and only defined, in a browser.
const Base = (typeof HTMLElement === "undefined" ? class {} : HTMLElement) as typeof HTMLElement;

export class SolidAccount extends Base implements SolidAccountProps {
  #webId: string | null = null;
  #name: string | null = null;
  #identities: Identities | null = null;
  #links: AccountLink[] = [];
  #todo = 0;
  #prompt = "";
  #signInLabel = "Sign in";
  /** Aborted on disconnect: the document listeners must not outlive the element, which apps throw away with each header they rebuild. */
  #listening: AbortController | null = null;

  constructor() {
    super();
    // One listener on the element, so a redraw never needs to bind again.
    this.addEventListener("click", (e) => this.#onClick(e));
  }

  get webId(): string | null { return this.#webId; }
  set webId(v: string | null) { this.#webId = v || null; this.#render(); }
  get name(): string | null { return this.#name; }
  set name(v: string | null) { this.#name = v || null; this.#render(); }
  get identities(): Identities | null { return this.#identities; }
  set identities(v: Identities | null) { this.#identities = v ?? null; this.#render(); }
  get links(): AccountLink[] { return this.#links; }
  set links(v: AccountLink[]) { this.#links = v ?? []; this.#render(); }
  get todo(): number { return this.#todo; }
  set todo(v: number) { this.#todo = Number(v) > 0 ? Number(v) : 0; this.#render(); }
  get prompt(): string { return this.#prompt; }
  set prompt(v: string) { this.#prompt = v ?? ""; this.#render(); }
  get signInLabel(): string { return this.#signInLabel; }
  set signInLabel(v: string) { this.#signInLabel = v || "Sign in"; this.#render(); }

  /** Closes the menu (e.g. after the app handled a choice without leaving the page). */
  close(): void {
    const menu = this.#menu();
    if (menu) menu.open = false;
  }

  connectedCallback(): void {
    // A property set on the element before it was upgraded sits on the
    // instance and hides the setter: move it through the setter.
    for (const prop of PROPS) {
      if (Object.prototype.hasOwnProperty.call(this, prop)) {
        const value = (this as Record<string, unknown>)[prop];
        delete (this as Record<string, unknown>)[prop];
        (this as Record<string, unknown>)[prop] = value;
      }
    }
    this.#listening?.abort();
    this.#listening = new AbortController();
    const { signal } = this.#listening;
    // A menu, not a disclosure: a click elsewhere, Escape or tabbing out closes it.
    document.addEventListener(
      "click",
      (e) => {
        const menu = this.#menu();
        if (menu?.open && !e.composedPath().includes(this)) menu.open = false;
      },
      { signal },
    );
    document.addEventListener(
      "keydown",
      (e) => {
        const menu = this.#menu();
        if (e.key !== "Escape" || !menu?.open) return;
        menu.open = false;
        menu.querySelector("summary")?.focus();
      },
      { signal },
    );
    // Only when focus went somewhere known outside: a null relatedTarget is
    // focus leaving the window, or a redraw dropping the focused button.
    this.addEventListener(
      "focusout",
      (e) => {
        const menu = this.#menu();
        const to = e.relatedTarget;
        if (menu?.open && to instanceof Node && !this.contains(to)) menu.open = false;
      },
      { signal },
    );
    // Another tab signed in or forgot a WebID: the list follows. A null key is
    // localStorage cleared.
    window.addEventListener(
      "storage",
      (e) => {
        if (this.#identities && (e.key === null || e.key === this.#identities.key)) this.#render();
      },
      { signal },
    );
    this.#render();
  }

  disconnectedCallback(): void {
    this.#listening?.abort();
    this.#listening = null;
  }

  #menu(): HTMLDetailsElement | null {
    return this.querySelector<HTMLDetailsElement>("details.account-menu");
  }

  #others(): Identity[] {
    return this.#identities ? this.#identities.list().filter((i) => i.webId !== this.#webId) : [];
  }

  #emit<K extends keyof SolidAccountEventMap>(type: K, detail: SolidAccountEventMap[K]["detail"]): void {
    this.dispatchEvent(new CustomEvent(type, { detail, bubbles: true, composed: true, cancelable: false }));
  }

  /** Signing out or switching: said at once, or after the question while a named operation runs. */
  #leave<K extends keyof SolidAccountEventMap>(how: Leaving, type: K, detail: SolidAccountEventMap[K]["detail"]): void {
    // Signed out there is no account to leave.
    if (!this.#webId || !operationsRunning()) return this.#emit(type, detail);
    askToLeave(how, (go) => {
      const account = this.#current();
      // As after Escape in the menu. Not on "Sign out": an Enter meant for "Wait" as the work ends would press it.
      account.close();
      account.#menu()?.querySelector("summary")?.focus();
      if (go) account.#emit(type, detail);
    });
  }

  /** This element, or the one an app that redrew its header meanwhile put in its place: that one is listened to. */
  #current(): SolidAccount {
    if (this.isConnected) return this;
    for (const node of document.querySelectorAll(this.localName)) {
      if (node instanceof SolidAccount && node.webId === this.#webId) return node;
    }
    return this;
  }

  #onClick(e: Event): void {
    const target = e.target as Element | null;
    if (!target?.closest) return;
    if (target.closest(".account-signin")) return this.#emit("solid-account-signin", null);
    if (target.closest("a.menu-link[href]")) return this.close();
    const forget = target.closest<HTMLElement>(".switch-forget");
    if (forget) return this.#forget([forget.closest<HTMLElement>(".switch-row")?.dataset.webid ?? ""]);
    const pick = target.closest<HTMLElement>(".switch-pick");
    if (pick) {
      // Looked up again: another tab may have forgotten it since the list was drawn.
      const webId = pick.closest<HTMLElement>(".switch-row")?.dataset.webid;
      const identity = this.#identities?.list().find((i) => i.webId === webId);
      if (identity) this.#leave("switch", "solid-account-switch", { kind: "identity", identity });
      else this.#render();
      return;
    }
    const action = target.closest<HTMLElement>("[data-action]")?.dataset.action;
    if (action === "another") this.#leave("switch", "solid-account-switch", { kind: "another" });
    else if (action === "provider") this.#leave("switch", "solid-account-switch", { kind: "provider" });
    else if (action === "signout") this.#leave("signout", "solid-account-signout", null);
    else if (action === "forget-all") {
      // The rows drawn, so never the current WebID: it is signed in, and is remembered again at the next load.
      const rows = this.querySelectorAll<HTMLElement>(".switch-row");
      this.#forget(Array.from(rows, (li) => li.dataset.webid ?? ""));
    }
  }

  #forget(webIds: string[]): void {
    const store = this.#identities;
    const gone = webIds.filter((w) => w && w !== this.#webId);
    if (!store || !gone.length) return;
    const rows = Array.from(this.querySelectorAll<HTMLElement>(".switch-row"), (li) => li.dataset.webid);
    const at = Math.max(0, rows.indexOf(gone[0]));
    for (const webId of gone) store.forget(webId);
    // The store swallows a storage error, so what it says now is what was forgotten.
    const left = new Set(store.list().map((i) => i.webId));
    const forgotten = gone.filter((w) => !left.has(w));
    // The button pressed is gone after the redraw: focus goes to the × now in
    // its place (or the last one), or to "Another WebID…" (signed out: the
    // sign-in button), rather than to the page.
    this.#render();
    const forgets = this.querySelectorAll<HTMLElement>(".switch-forget");
    (forgets[Math.min(at, forgets.length - 1)] ?? this.querySelector<HTMLElement>('[data-action="another"], .account-signin'))?.focus();
    if (forgotten.length) this.#emit("solid-account-forget", { webIds: forgotten });
  }

  /** What the focused control is, to find it again after a redraw. */
  #focusKey(): string | null {
    const active = document.activeElement;
    if (!active || !this.contains(active)) return null;
    if (active.tagName === "SUMMARY") return "summary";
    const row = active.closest<HTMLElement>(".switch-row");
    if (row) return `${active.classList.contains("switch-forget") ? "forget" : "pick"}:${row.dataset.webid}`;
    const action = (active as HTMLElement).dataset?.action;
    if (action) return `action:${action}`;
    if (active.matches("a.menu-link")) return `link:${active.getAttribute("href")}`;
    if (active.matches(".account-signin")) return "signin";
    return null;
  }

  #findFocus(key: string): HTMLElement | null {
    for (const node of this.querySelectorAll<HTMLElement>("summary, button, a")) {
      const row = node.closest<HTMLElement>(".switch-row");
      const k =
        node.tagName === "SUMMARY" ? "summary"
        : row ? `${node.classList.contains("switch-forget") ? "forget" : "pick"}:${row.dataset.webid}`
        : node.dataset.action ? `action:${node.dataset.action}`
        : node.matches("a.menu-link") ? `link:${node.getAttribute("href")}`
        : node.matches(".account-signin") ? "signin"
        : null;
      if (k === key) return node;
    }
    return null;
  }

  #render(): void {
    const wasOpen = this.#menu()?.open ?? false;
    const focus = this.#focusKey();
    this.replaceChildren(this.#webId ? this.#signedIn(this.#webId, wasOpen) : this.#signedOut());
    if (focus) this.#findFocus(focus)?.focus();
  }

  #signedOut(): HTMLElement {
    const box = el("div", { class: "account" });
    if (this.#prompt) box.append(el("span", { class: "account-prompt" }, this.#prompt));
    // No list at all when nothing is remembered: exactly the 0.2 sign-in.
    const remembered = this.#others();
    if (remembered.length) box.append(this.#switchList(remembered));
    box.append(el("button", { type: "button", class: "account-signin" }, this.#signInLabel));
    return box;
  }

  /** The remembered WebIDs, each a button to switch to it and a × to forget it. Signed in and signed out alike. */
  #switchList(identities: Identity[]): HTMLUListElement {
    const list = el("ul", { class: "switch-list" });
    for (const i of identities) {
      const label = i.name ?? shortWebId(i.webId);
      const pick = el("button", { type: "button", class: "menu-link switch-pick" }, el("span", {}, label));
      if (i.name) pick.append(el("span", { class: "meta" }, shortWebId(i.webId)));
      list.append(
        el(
          "li",
          { class: "switch-row", "data-webid": i.webId },
          pick,
          el("button", { type: "button", class: "switch-forget", "aria-label": `Forget ${label} on this browser` }, "×"),
        ),
      );
    }
    return list;
  }

  #signedIn(webId: string, open: boolean): HTMLElement {
    const who = this.#name ?? shortWebId(webId);
    const todo = this.#todo;

    const avatar = el("span", { class: "avatar", "aria-hidden": "true" }, initial(who));
    if (todo) avatar.append(el("span", { class: "avatar-dot" }));
    const summary = el(
      "summary",
      { "aria-label": `You: ${who}${todo ? `, ${todo} to do` : ""}` },
      avatar,
      el("span", { class: "account-name", "aria-hidden": "true" }, who),
      el("span", { class: "caret", "aria-hidden": "true" }, "▾"),
    );

    const pop = el("div", { class: "account-pop" });
    pop.append(
      el("div", { class: "account-sec" }, el("strong", {}, this.#name ?? "You"), el("span", { class: "meta", title: webId }, shortWebId(webId))),
    );
    if (this.#links.length) {
      const sec = el("div", { class: "account-sec" });
      for (const link of this.#links) {
        const a = safeHref(link.href)
          ? el("a", { class: "menu-link", href: link.href }, el("span", {}, link.label))
          : el("span", { class: "menu-link" }, el("span", {}, link.label));
        if (link.note) a.append(el("span", { class: "pill" }, link.note));
        sec.append(a);
      }
      pop.append(sec);
    }

    const others = this.#others();
    // Nothing is drawn for an empty list: an empty box would show as a blank, hoverable row.
    if (others.length) pop.append(el("div", { class: "account-sec" }, this.#switchList(others)));

    const more = el(
      "div",
      { class: "account-sec" },
      el("button", { type: "button", class: "menu-link", "data-action": "another" }, "Another WebID…"),
      el("button", { type: "button", class: "menu-link", "data-action": "provider" }, "Another provider…"),
    );
    if (others.length) {
      more.append(el("button", { type: "button", class: "menu-link meta", "data-action": "forget-all" }, "Forget these on this browser"));
    }
    pop.append(more, el("div", { class: "account-sec" }, el("button", { type: "button", class: "menu-link", "data-action": "signout" }, "Sign out")));

    const menu = el("details", { class: "account-menu" }, summary, pop);
    menu.open = open;
    return el("div", { class: "account" }, menu);
  }
}

/** Registers the element under `tag` once; returns the class. */
export function defineSolidAccount(tag = "solid-account"): typeof SolidAccount {
  const existing = customElements.get(tag);
  if (existing) return existing as typeof SolidAccount;
  try {
    customElements.define(tag, SolidAccount);
    return SolidAccount;
  } catch {
    // One class can be defined under one name only: a second tag gets a subclass of its own.
    const Named = class extends SolidAccount {};
    customElements.define(tag, Named);
    return Named;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "solid-account": SolidAccount;
  }
  // So `addEventListener("solid-account-switch", (e) => e.detail.kind)` is typed in the app without a cast.
  interface HTMLElementEventMap extends SolidAccountEventMap {}
}
