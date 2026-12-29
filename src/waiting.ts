/**
 * What is being saved right now, so that a save never looks stuck.
 *
 * Four things follow from it:
 * - while anything is being written, the browser asks before the page closes
 *   (`beforeunload`), with no app code;
 * - `<solid-waiting>`, placed once by the app, shows a line when it lasts;
 * - `waiting.run` names a long operation, shows its steps, and keeps its
 *   failure on screen until the person closes it or tries again;
 * - while a named operation runs, leaving the account asks first: by itself
 *   from `<solid-account>`, with `waiting.mayLeave` from an app's own button.
 *
 * One state per page, on purpose: `authFetch` (auth.ts) reports to it and the
 * element reads it, so an app wires nothing. It only knows that something is
 * being written, never what: a failed write without a name is reported by the
 * screen that made it. Nothing here cancels, retries or gives up on a write:
 * one that got no answer may have landed.
 *
 * Light DOM, no styles shipped. Class names: waiting-running (the container of
 * the lines), waiting-line, waiting-label, waiting-step, waiting-keep,
 * waiting-slow; waiting-failures (the container of the failures),
 * waiting-failure, waiting-reason, waiting-close; waiting-leave (the question,
 * a <dialog> at the end of <body>), waiting-leave-text, waiting-leave-choices,
 * waiting-leave-wait, waiting-leave-go.
 */

/** Nothing is shown before this: most saves are over by then. */
const SHOW_AFTER = 400;
/** The general line outlasts the gaps between the writes of one action. */
const QUIET = 1000;
/** When the "slow" sentence joins the line. */
const SLOW_AFTER = 10_000;

/** A named operation, from `run` until its work ends. */
interface Operation {
  label: string;
  /** The app's sentence saying that this one still runs; null: its general one. */
  running: string | null;
  /** The person chose to leave the account all the same: the browser does not ask about it again. */
  left: boolean;
  step: string;
  since: number;
  showAt: number;
  promise: Promise<unknown>;
}

/** Writes nobody named, close enough together to be one wait. */
interface Streak {
  since: number;
  /** When a write last ended. Means something only while none is under way. */
  lastEnd: number;
  /** A write was under way past SHOW_AFTER: the line stays through the gaps. */
  shown: boolean;
}

interface Failure {
  /** One failure per key at most: a new run of the key takes it away. */
  key: string;
  label: string;
  error: unknown;
}

/** One line to draw. `source` tells it from the others from one drawing to the next. */
interface Line {
  source: object;
  /** null: the app's general word. */
  label: string | null;
  step: string;
  slow: boolean;
}

/** Writes under way, those in `leftBehind` aside. */
let writes = 0;
/** Writes under way of work a sign-out cut off: for the leave question only. */
let leftBehind = 0;
/** Changes at each sign-out: a write that began before it belongs to the work left behind. */
let session = 0;
/**
 * A sign-out cut work off, and nobody has signed in since. That work can go on
 * writing, without a session, and stop half way: "Saving…" would read as saved.
 * Whose write it is cannot be told, so until a sign-in none is shown.
 */
let cutOff = false;
/** Changes at each "anyway": a write that began before it was answered for. */
let choice = 0;
/**
 * The operations left by choice that still run. Whose write it is cannot be
 * told, so until they end, or somebody signs in, a write without a name is
 * taken for theirs, and the browser does not ask about it.
 */
const leftByChoice = new Set<Operation>();
/** Of `writes` and `leftBehind`, those the browser does not ask about. */
let answeredFor = 0;
let streak: Streak | null = null;
const running = new Map<string, Operation>();
/**
 * Still running, but from a session that ended: never shown, as their labels
 * can name that account's files, and out of the way of whoever comes next.
 * They count for the leave question only.
 */
const forgotten = new Set<Operation>();
let failures: Failure[] = [];
const listeners = new Set<() => void>();

// Not the wall clock: that one can be set back during a wait.
const clock = () => performance.now();

/** No text of ours: the browser has its own. `returnValue` is for browsers that ignore preventDefault here. */
function askBeforeLeaving(e: BeforeUnloadEvent): void {
  e.preventDefault();
  e.returnValue = true;
}

let asking = false;

/** Called after every change: the leave question exactly while something runs, then whoever draws. */
function changed(): void {
  const busy = writes + leftBehind > answeredFor || [...running.values(), ...forgotten].some((op) => !op.left);
  if (busy !== asking && typeof window !== "undefined") {
    asking = busy;
    if (busy) window.addEventListener("beforeunload", askBeforeLeaving);
    else window.removeEventListener("beforeunload", askBeforeLeaving);
  }
  for (const listener of listeners) listener();
}

/** Whether the general line would be on screen now, named operations aside. */
function streakVisible(now: number): boolean {
  if (!streak) return false;
  if (writes > 0) return streak.shown || now - streak.since >= SHOW_AFTER;
  return streak.shown && now - streak.lastEnd < QUIET;
}

const READS = new Set(["GET", "HEAD", "OPTIONS"]);

function isWrite(input: RequestInfo | URL, init?: RequestInit): boolean {
  const own = typeof input === "object" && "method" in input ? input.method : undefined;
  return !READS.has((init?.method ?? own ?? "GET").toUpperCase());
}

/**
 * Sends a request through `send`, counted while it is under way if it writes.
 * `send` is called at once and its own promise handed back: an app may swap the
 * global fetch for the length of this one call. Internal, for `authFetch`.
 */
export function countWrite(
  send: () => Promise<Response>,
  input: RequestInfo | URL,
  init?: RequestInit
): Promise<Response> {
  if (!isWrite(input, init)) return send();

  const began = session;
  const shows = !cutOff;
  const chosen = choice;
  const theirs = leftByChoice.size > 0;
  if (theirs) answeredFor++;
  const now = clock();
  if (!shows) {
    leftBehind++;
  } else if (!streak || (writes === 0 && now - streak.lastEnd >= QUIET)) {
    streak = { since: now, lastEnd: now, shown: false };
  } else if (now - streak.since >= SHOW_AFTER) {
    streak.shown = true;
  }
  if (shows) writes++;
  changed();

  const ended = () => {
    if (theirs || chosen !== choice) answeredFor--;
    if (!shows || began !== session) {
      leftBehind--;
    } else {
      const end = clock();
      if (streak) {
        if (end - streak.since >= SHOW_AFTER) streak.shown = true;
        streak.lastEnd = end;
      }
      writes--;
    }
    changed();
  };
  try {
    const answer = send();
    Promise.resolve(answer).then(ended, ended);
    return answer;
  } catch (err) {
    ended();
    throw err;
  }
}

/**
 * The last named operation ended. Its writes must not bring up the
 * general line after it; one still under way does count, from now. `shown`:
 * the line was on screen, so it goes on without a blink.
 */
function backToGeneral(shown: boolean): void {
  const now = clock();
  streak = writes > 0 ? { since: now, lastEnd: now, shown } : null;
}

/**
 * The session ends: drops the failures, hides the operations still running,
 * now and if they fail later, and frees their keys. The work itself, named or
 * not, is not stopped: it goes on without the session, unseen (`cutOff`), and
 * the leave question with it. Internal, for `logout` and `endAppSession`.
 */
export function forgetOperations(): void {
  failures = [];
  if (running.size > 0 || writes > 0) cutOff = true;
  for (const op of running.values()) forgotten.add(op);
  running.clear();
  leftBehind += writes;
  writes = 0;
  streak = null;
  session++;
  changed();
}

/** Somebody signed in: their saves show. Internal, for `completeLogin`. */
export function sessionStarted(): void {
  cutOff = false;
  leftByChoice.clear();
}

/**
 * The person chose to leave the account although work still runs: that is
 * their answer for the browser's question too, for what is under way now.
 * A sign-out that asked nothing is no answer, and changes nothing here.
 */
function leaveByChoice(): void {
  for (const op of running.values()) {
    op.left = true;
    leftByChoice.add(op);
  }
  answeredFor = writes + leftBehind;
  choice++;
  changed();
}

async function perform<T>(key: string, op: Operation, work: (step: (text: string) => void) => T | Promise<T>): Promise<T> {
  await null; // op.promise is set first: work may itself ask for this key
  try {
    return await work((text) => {
      op.step = text;
      changed();
    });
  } catch (error) {
    if (!forgotten.has(op)) failures = [...failures, { key, label: op.label, error }];
    throw error;
  } finally {
    leftByChoice.delete(op);
    // A forgotten one no longer holds its key: a newer operation may.
    if (!forgotten.delete(op)) {
      running.delete(key);
      if (running.size === 0) backToGeneral(clock() >= op.showAt);
    }
    changed();
  }
}

/** Leaving the account: signing out of it, or switching to another. */
export type Leaving = "signout" | "switch";

export interface RunOptions {
  /** Says in the question before leaving the account that this one still runs ("A move is still running."). Default: `words.running`. */
  running?: string;
}

/** Whether a named operation of this session runs: what leaving the account asks about. Internal, for `<solid-account>`. */
export function operationsRunning(): boolean {
  return running.size > 0;
}

/** The app's words, as last given to a `<solid-waiting>`: the question can outlive the screen that asked it. */
let pageWords: SolidWaitingWords | null = null;
/** Answers "wait" to the question on screen, if there is one. */
let dropQuestion: (() => void) | null = null;

/**
 * Asks before the account is left while a named operation runs, and calls
 * `then` once with the answer; at once when nothing named runs. Internal, for
 * `mayLeave` and `<solid-account>`.
 *
 * Anything but the "anyway" button means wait: Escape, a dialog closed from
 * elsewhere, a second question. So does the end of the work: the sentence is no
 * longer true, and leaving by itself is not what the person chose.
 *
 * A modal dialog on <body>, not in the element that asks: an app redraws its
 * header at any time, and nothing on a small screen covers it.
 */
export function askToLeave(how: Leaving, then: (go: boolean) => void): void {
  dropQuestion?.();
  if (!operationsRunning()) return then(true);
  const words = pageWords;
  if (!words) throw new Error("<solid-waiting>: set its words before a named operation runs: leaving the account asks with them.");

  const before = document.activeElement;
  const text = box("p", "waiting-leave-text");
  const wait = box("button", "waiting-leave-wait", words.wait);
  const go = box("button", "waiting-leave-go", how === "switch" ? words.switchAnyway : words.signOutAnyway);
  wait.type = go.type = "button";
  const dialog = box("dialog", "waiting-leave", text, box("div", "waiting-leave-choices", wait, " ", go));
  dialog.setAttribute("role", "alertdialog");

  let answered = false;
  const answer = (going: boolean): void => {
    if (answered) return;
    answered = true;
    dropQuestion = null;
    listeners.delete(follow);
    if (dialog.open && typeof dialog.close === "function") dialog.close();
    dialog.remove();
    if (before instanceof HTMLElement) before.focus();
    if (going) leaveByChoice();
    then(going);
  };
  /** Says what still runs, and goes when nothing does. */
  const follow = (): void => {
    if (!operationsRunning()) return answer(false);
    const said = [...new Set(Array.from(running.values(), (op) => op.running ?? words.running))].join(" ");
    if (text.textContent === said) return;
    text.textContent = said;
    dialog.setAttribute("aria-label", said); // read when the focus enters
  };

  wait.addEventListener("click", () => answer(false));
  go.addEventListener("click", (e) => {
    // The second click of a double-click on "Sign out" can land here.
    if (e.detail < 2) answer(true);
  });
  dialog.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    e.preventDefault();
    e.stopPropagation(); // for the question only, not for what the app has open under it
    answer(false);
  });
  // Closed another way: a phone's back gesture, code of the app's.
  dialog.addEventListener("close", () => answer(false));

  follow();
  dropQuestion = () => answer(false);
  listeners.add(follow);
  document.body.append(dialog);
  // Not everywhere (jsdom, where apps run their tests): then it is a plain box, asking all the same.
  if (typeof dialog.showModal === "function") dialog.showModal();
  else dialog.setAttribute("open", "");
  wait.focus();
}

/** Names long operations. One shared object: `authFetch` and `<solid-waiting>` need no wiring to it. */
export interface Waiting {
  /**
   * Runs `work` and shows `label` until it ends, with the latest text given to
   * `step`, through its reads and the gaps between its writes.
   *
   * Resolves or rejects as `work` does, with the same error; the failure also
   * stays in the line until the person closes it or `key` runs again. While
   * `key` is running, a second call returns the same promise and does not run
   * its `work`.
   */
  run<T>(key: string, label: string, work: (step: (text: string) => void) => T | Promise<T>, options?: RunOptions): Promise<T>;
  /**
   * For an app that signs out or switches from a button of its own: `true` at
   * once when no named operation runs; else asks, and resolves `true` only if
   * the person chooses to go anyway. `<solid-account>` asks by itself.
   */
  mayLeave(how: Leaving): Promise<boolean>;
}

export const waiting: Waiting = {
  run<T>(key: string, label: string, work: (step: (text: string) => void) => T | Promise<T>, options?: RunOptions): Promise<T> {
    const same = running.get(key);
    if (same) return same.promise as Promise<T>;

    failures = failures.filter((f) => f.key !== key); // tried again: that is what counts now
    const now = clock();
    // Takes over from a general line on screen without a blink.
    const over = running.size === 0 && streakVisible(now);
    const op: Operation = {
      label,
      running: options?.running || null,
      left: false,
      step: "",
      since: now,
      showAt: over ? now : now + SHOW_AFTER,
      promise: Promise.resolve(),
    };
    running.set(key, op);
    const promise = perform(key, op, work);
    op.promise = promise;
    changed();
    return promise;
  },
  mayLeave(how: Leaving): Promise<boolean> {
    return new Promise((resolve) => askToLeave(how, resolve));
  },
};

/** What to draw at `now`, and when that changes by itself (Infinity: only when something happens). */
function look(now: number): { lines: Line[]; next: number } {
  const lines: Line[] = [];
  let next = Infinity;
  const add = (source: Operation | Streak, label: string | null, step: string) => {
    const slowAt = source.since + SLOW_AFTER;
    lines.push({ source, label, step, slow: now >= slowAt });
    if (now < slowAt) next = Math.min(next, slowAt);
  };

  for (const op of running.values()) {
    if (now >= op.showAt) add(op, op.label, op.step);
    else next = Math.min(next, op.showAt);
  }
  if (running.size === 0 && streak) {
    if (streakVisible(now)) {
      add(streak, null, "");
      if (writes === 0) next = Math.min(next, streak.lastEnd + QUIET);
    } else if (writes > 0) {
      next = Math.min(next, streak.since + SHOW_AFTER);
    }
  }
  return { lines, next };
}

/** The app's own words. All required: the package has none of its own. */
export interface SolidWaitingWords {
  /** The general word, for writes nobody named ("Saving…"). */
  saving: string;
  /** Beside a named operation ("Don't close this page."). */
  keepOpen: string;
  /** Added after 10 seconds. */
  slow: string;
  /** The button that removes a failure. */
  close: string;
  /** In the question before leaving the account, for an operation given no sentence of its own ("Something is still running."). */
  running: string;
  /** Its safe choice, focused first ("Wait"). */
  wait: string;
  /** Its other choice, when signing out ("Sign out anyway"). */
  signOutAnyway: string;
  /** Its other choice, when switching WebID ("Switch anyway"). */
  switchAnyway: string;
  /** The sentence for a named operation that failed; `error` is what its work threw. */
  failed(label: string, error: unknown): string;
}

const TEXTS = ["saving", "keepOpen", "slow", "close", "running", "wait", "signOutAnyway", "switchAnyway"] as const;

/** Made with textContent only: a label or a reason can hold a name from a pod, which is never markup. */
function box<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, ...children: (Node | string)[]): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  node.append(...children);
  return node;
}

interface DrawnLine {
  row: HTMLElement;
  step: HTMLElement;
  slow: boolean;
}

// As in account.ts: importing the package must not throw where there is no DOM.
const Base = (typeof HTMLElement === "undefined" ? class {} : HTMLElement) as typeof HTMLElement;

/**
 * <solid-waiting>: the line. Placed once, outside whatever the app redraws.
 * What it shows is kept outside it, so it can be removed and added again.
 *
 * For a screen reader: the two containers are there from the start, since a
 * live region added together with its text is often not announced. A line and
 * its "slow" sentence are announced as they are added; the step sits in a
 * region of its own that is off, so its changes are not.
 */
export class SolidWaiting extends Base {
  #words: SolidWaitingWords | null = null;
  #running: HTMLElement | null = null;
  #failures: HTMLElement | null = null;
  #lines = new Map<object, DrawnLine>();
  /** null: the app's words threw for it, so there is nothing to show. */
  #failed = new Map<Failure, HTMLElement | null>();
  #timer: ReturnType<typeof setTimeout> | undefined;
  #queued = false;

  get words(): SolidWaitingWords | null { return this.#words; }
  /** Throws when a word is missing: there are no defaults. */
  set words(v: SolidWaitingWords) {
    for (const key of TEXTS) {
      if (typeof v?.[key] !== "string" || !v[key]) throw new Error(`<solid-waiting>: words.${key} is required.`);
    }
    if (typeof v.failed !== "function") throw new Error("<solid-waiting>: words.failed is required (a function).");
    this.#words = v;
    pageWords = v;
    // Drawn again from nothing, in the new words.
    this.#lines.clear();
    this.#failed.clear();
    this.#running?.replaceChildren();
    this.#failures?.replaceChildren();
    this.#changed();
  }

  connectedCallback(): void {
    // Words set before the element was upgraded hide the setter: see account.ts.
    if (Object.prototype.hasOwnProperty.call(this, "words")) {
      const own = this as { words?: unknown };
      const words = own.words as SolidWaitingWords;
      delete own.words;
      this.words = words;
    }
    if (!this.#running) {
      this.#running = box("div", "waiting-running");
      this.#running.setAttribute("role", "status");
      this.#failures = box("div", "waiting-failures");
      this.#failures.setAttribute("role", "alert");
      // Both roles read the whole region again at each change unless told not to.
      for (const region of [this.#running, this.#failures]) region.setAttribute("aria-atomic", "false");
      this.replaceChildren(this.#running, this.#failures);
    }
    listeners.add(this.#changed);
    this.#changed();
  }

  disconnectedCallback(): void {
    listeners.delete(this.#changed);
    clearTimeout(this.#timer);
  }

  /**
   * Draws in a microtask, never inside the change itself: an error thrown by
   * the app's words must not reach the request or the operation under way.
   */
  #changed = (): void => {
    if (this.#queued) return;
    this.#queued = true;
    queueMicrotask(() => {
      this.#queued = false;
      this.#draw();
    });
  };

  #draw(): void {
    clearTimeout(this.#timer);
    if (!this.isConnected || !this.#running || !this.#failures) return;
    const now = clock();
    const { lines, next } = look(now);
    if (next !== Infinity) this.#timer = setTimeout(() => this.#draw(), Math.max(1, Math.ceil(next - now)));

    const words = this.#words;
    if (!words) {
      if (lines.length || failures.length) throw new Error("<solid-waiting>: set its words before anything is saved.");
      return;
    }
    this.#drawLines(this.#running, lines, words);
    this.#drawFailures(this.#failures, words);
  }

  // Rows are kept and changed in place: drawing one again would announce it again.
  #drawLines(region: HTMLElement, lines: Line[], words: SolidWaitingWords): void {
    const current = new Set(lines.map((line) => line.source));
    for (const [source, { row }] of this.#lines) {
      if (current.has(source)) continue;
      row.remove();
      this.#lines.delete(source);
    }
    for (const line of lines) {
      let drawn = this.#lines.get(line.source);
      if (!drawn) {
        const step = box("span", "waiting-step");
        step.setAttribute("aria-live", "off");
        const row = box("div", "waiting-line", box("span", "waiting-label", line.label ?? words.saving), " ", step);
        if (line.label !== null) row.append(" ", box("span", "waiting-keep", words.keepOpen));
        drawn = { row, step, slow: false };
        this.#lines.set(line.source, drawn);
        // Before the row joins the region, so a first step is read with its label.
        step.textContent = line.step;
        region.append(row);
      }
      if (drawn.step.textContent !== line.step) drawn.step.textContent = line.step;
      if (line.slow && !drawn.slow) {
        drawn.slow = true;
        drawn.row.append(" ", box("span", "waiting-slow", words.slow));
      }
    }
  }

  #drawFailures(region: HTMLElement, words: SolidWaitingWords): void {
    for (const [failure, row] of this.#failed) {
      if (failures.includes(failure)) continue;
      row?.remove();
      this.#failed.delete(failure);
    }
    for (const failure of failures) {
      if (this.#failed.has(failure)) continue;
      let reason: string;
      try {
        reason = words.failed(failure.label, failure.error);
      } catch (err) {
        // Reported once, as an uncaught error, and not in the way of the others.
        this.#failed.set(failure, null);
        setTimeout(() => { throw err; });
        continue;
      }
      const close = box("button", "waiting-close", words.close);
      close.type = "button";
      close.addEventListener("click", () => {
        // The button pressed goes away: the keyboard moves on to the next failure, if any.
        const row = this.#failed.get(failure);
        const beside = row?.nextElementSibling ?? row?.previousElementSibling;
        if (document.activeElement === close) beside?.querySelector<HTMLElement>(".waiting-close")?.focus();
        failures = failures.filter((f) => f !== failure);
        changed();
      });
      const row = box("div", "waiting-failure", box("span", "waiting-reason", reason), " ", close);
      this.#failed.set(failure, row);
      region.append(row);
    }
  }
}

/** Registers the element under `tag` once; returns the class. */
export function defineSolidWaiting(tag = "solid-waiting"): typeof SolidWaiting {
  const existing = customElements.get(tag);
  if (existing) return existing as typeof SolidWaiting;
  try {
    customElements.define(tag, SolidWaiting);
    return SolidWaiting;
  } catch {
    // One class can be defined under one name only: a second tag gets a subclass of its own.
    const Named = class extends SolidWaiting {};
    customElements.define(tag, Named);
    return Named;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "solid-waiting": SolidWaiting;
  }
}
