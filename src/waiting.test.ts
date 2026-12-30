import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from "vitest";
import { countWrite, defineSolidWaiting, forgetOperations, sessionStarted, waiting, type SolidWaiting, type SolidWaitingWords } from "./waiting";

const WORDS: SolidWaitingWords = {
  saving: "Saving…",
  keepOpen: "Don't close this page.",
  slow: "Still working.",
  close: "Close",
  running: "Something is still running.",
  wait: "Wait",
  signOutAnyway: "Sign out anyway",
  switchAnyway: "Switch anyway",
  failed: (label, error) => `${label}: ${(error as Error).message}`,
};

let line: SolidWaiting;

// One clock for the file: a new one per test would start at 0 again, before what the module remembers.
beforeAll(() => {
  vi.useFakeTimers();
});
afterAll(() => {
  vi.useRealTimers();
});

beforeEach(() => {
  defineSolidWaiting();
  line = document.createElement("solid-waiting");
  line.words = WORDS;
  document.body.append(line);
});

afterEach(async () => {
  sessionStarted();
  // One state per page: nothing may be left for the next test.
  for (const button of line.querySelectorAll<HTMLElement>(".waiting-close")) button.click();
  await wait(2000);
  expect(asks()).toBe(false);
  expect(line.textContent).toBe("");
  document.body.replaceChildren();
});

const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const asks = () => !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
const shown = (selector: string) => Array.from(line.querySelectorAll(selector), (node) => node.textContent);

/** A write under way until `end` is called. */
function write() {
  let end!: () => void;
  const answer = new Promise<Response>((resolve) => {
    end = () => resolve(new Response(null));
  });
  void countWrite(() => answer, "https://pod.example/x", { method: "PUT" });
  return { end };
}

/** A named operation under way until the test ends it. */
function operation(key: string, label: string, running?: string) {
  let end!: () => void;
  let fail!: (err: Error) => void;
  let step!: (text: string) => void;
  const work = vi.fn(
    (s: (text: string) => void) =>
      new Promise<void>((resolve, reject) => {
        end = resolve;
        fail = reject;
        step = s;
      })
  );
  const done = waiting.run(key, label, work, running ? { running } : undefined);
  done.catch(() => {});
  return { work, done, end: () => end(), fail: (err: Error) => fail(err), step: (text: string) => step(text) };
}

describe("writes nobody named", () => {
  it("shows nothing for a write of 300 ms", async () => {
    const { end } = write();
    await wait(300);
    end();
    for (let t = 0; t < 2000; t += 50) {
      expect(line.textContent).toBe("");
      await wait(50);
    }
  });

  it("shows the general word from 400 ms until 1 s after the write", async () => {
    const { end } = write();
    await wait(399);
    expect(line.textContent).toBe("");
    await wait(1);
    expect(shown(".waiting-label")).toEqual(["Saving…"]);
    expect(shown(".waiting-keep")).toEqual([]);
    await wait(100);
    end();
    await wait(990);
    expect(shown(".waiting-label")).toEqual(["Saving…"]);
    await wait(20);
    expect(line.textContent).toBe("");
  });

  it("adds the slow sentence once, after 10 s", async () => {
    const { end } = write();
    await wait(9990);
    expect(shown(".waiting-slow")).toEqual([]);
    const row = line.querySelector(".waiting-line");
    await wait(10);
    expect(shown(".waiting-slow")).toEqual(["Still working."]);
    write().end(); // drawn again
    await wait(20_000);
    expect(shown(".waiting-slow")).toEqual(["Still working."]);
    expect(line.querySelector(".waiting-line")).toBe(row);
    end();
  });

  it("stays, the same line, through gaps of 500 ms", async () => {
    let row: Element | null = null;
    for (let n = 0; n < 6; n++) {
      const { end } = write();
      await wait(500);
      row ??= line.querySelector(".waiting-line");
      end();
      for (let t = 0; t < 500; t += 50) {
        expect(row).not.toBeNull();
        expect(line.querySelector(".waiting-line")).toBe(row);
        await wait(50);
      }
    }
  });

  it("counts short writes close together as one wait", async () => {
    write().end();
    await wait(500);
    const second = write();
    await wait(0);
    expect(shown(".waiting-label")).toEqual(["Saving…"]);
    second.end();
  });

  it("starts again from nothing after 1 s without a write", async () => {
    write().end();
    await wait(1100);
    const { end } = write();
    await wait(300);
    expect(line.textContent).toBe("");
    end();
  });

  it("shows a write that began before the element was there", async () => {
    line.remove();
    const { end } = write();
    await wait(500);
    document.body.append(line);
    await wait(0);
    expect(shown(".waiting-label")).toEqual(["Saving…"]);
    end();
  });
});

describe("the leave question", () => {
  it("has its handler registered only while something runs, once", async () => {
    const on = vi.spyOn(window, "addEventListener");
    const off = vi.spyOn(window, "removeEventListener");
    const count = (spy: { mock: { calls: unknown[][] } }) => spy.mock.calls.filter(([type]) => type === "beforeunload").length;
    const op = operation("k", "Moving");
    const { end } = write();
    expect([count(on), count(off)]).toEqual([1, 0]);
    end();
    await wait(0);
    expect([count(on), count(off)]).toEqual([1, 0]);
    op.end();
    await wait(0);
    expect([count(on), count(off)]).toEqual([1, 1]);
    on.mockRestore();
    off.mockRestore();
  });
});

describe("waiting.run", () => {
  it("shows label, step and 'keep open', and asks before leaving, through a long gap until work ends", async () => {
    const op = operation("move:a", "Moving a");
    expect(asks()).toBe(true);
    await wait(399);
    expect(line.textContent).toBe("");
    const first = write();
    op.step("Copying 1 of 2…");
    await wait(1);
    expect(line.querySelector(".waiting-line")!.textContent).toBe("Moving a Copying 1 of 2… Don't close this page.");
    await wait(600);
    first.end();
    op.step("Checking the copy…");
    await wait(5000); // no write at all
    expect(shown(".waiting-label")).toEqual(["Moving a"]); // no general line beside it
    expect(shown(".waiting-step")).toEqual(["Checking the copy…"]);
    expect(shown(".waiting-keep")).toEqual(["Don't close this page."]);
    expect(asks()).toBe(true);
    await wait(5000);
    expect(shown(".waiting-slow")).toEqual(["Still working."]);

    op.end();
    await wait(0);
    expect(line.textContent).toBe(""); // nor after it
    expect(asks()).toBe(false);
  });

  it("does not bring up the general line for a write it has just ended", async () => {
    const op = operation("k", "Moving");
    const last = write();
    await wait(500);
    last.end();
    op.end();
    await wait(0);
    expect(line.textContent).toBe("");
  });

  it("leaves the general line for a write still under way after it, without a blink", async () => {
    const op = operation("k", "Moving");
    const other = write();
    await wait(500);
    op.end();
    await wait(0);
    expect(shown(".waiting-label")).toEqual(["Saving…"]);
    other.end();
  });

  it("takes over from the general line without a blink", async () => {
    const { end } = write();
    await wait(500);
    const op = operation("k", "Moving");
    await wait(0);
    expect(shown(".waiting-label")).toEqual(["Moving"]);
    end();
    op.end();
  });

  it("shows two operations at once", async () => {
    const a = operation("a", "Moving a");
    const b = operation("b", "Moving b");
    await wait(400);
    expect(shown(".waiting-label")).toEqual(["Moving a", "Moving b"]);
    a.end();
    await wait(0);
    expect(shown(".waiting-label")).toEqual(["Moving b"]);
    b.end();
  });

  it("runs one work per key at a time, and frees the key after it", async () => {
    const first = operation("k", "Moving");
    const second = operation("k", "Moving");
    expect(second.done).toBe(first.done);
    await wait(0);
    expect(first.work).toHaveBeenCalledTimes(1);
    expect(second.work).not.toHaveBeenCalled();
    first.end();
    await first.done;

    const third = operation("k", "Moving");
    await wait(0);
    expect(third.work).toHaveBeenCalledTimes(1);
    third.end();
  });

  it("gives back what work returns, and frees the key after a failure too", async () => {
    await expect(waiting.run("k", "Moving", () => { throw new Error("no"); })).rejects.toThrow("no");
    await expect(waiting.run("k", "Moving", async () => 42)).resolves.toBe(42);
  });
});

describe("a failure", () => {
  it("stays until closed, also when the element is removed and added again", async () => {
    const op = operation("k", "Moving a");
    await wait(0);
    const error = new Error("refused");
    op.fail(error);
    await expect(op.done).rejects.toBe(error);
    expect(asks()).toBe(false);

    await wait(60_000);
    expect(shown(".waiting-reason")).toEqual(["Moving a: refused"]);
    expect(shown(".waiting-line")).toEqual([]);
    line.remove();
    await wait(1000);
    document.body.append(line);
    await wait(0);
    expect(shown(".waiting-reason")).toEqual(["Moving a: refused"]);

    // An element made anew shows it too.
    const other = document.createElement("solid-waiting");
    other.words = WORDS;
    line.replaceWith(other);
    line = other;
    await wait(0);
    expect(shown(".waiting-reason")).toEqual(["Moving a: refused"]);

    line.querySelector<HTMLElement>(".waiting-close")!.click();
    await wait(0);
    expect(line.textContent).toBe("");
  });

  it("is not thrown away by another operation, and closes on its own", async () => {
    for (const name of ["a", "b"]) {
      const op = operation(name, name);
      await wait(0);
      op.fail(new Error("refused"));
      await wait(0);
    }
    const running = operation("c", "c");
    await wait(400);
    expect(shown(".waiting-reason")).toEqual(["a: refused", "b: refused"]);
    running.end();

    const [first, second] = line.querySelectorAll<HTMLElement>(".waiting-close");
    first.focus();
    first.click();
    await wait(0);
    expect(shown(".waiting-reason")).toEqual(["b: refused"]);
    expect(document.activeElement).toBe(second);
  });

  it("goes away as soon as the same key runs again, which leaves one failure at most", async () => {
    for (const name of ["a", "b"]) {
      const op = operation(name, name);
      await wait(0);
      op.fail(new Error("refused"));
      await wait(0);
    }
    const again = operation("a", "a");
    await wait(0);
    expect(shown(".waiting-reason")).toEqual(["b: refused"]);
    await wait(400);
    expect(shown(".waiting-label")).toEqual(["a"]);
    again.fail(new Error("refused again"));
    await wait(0);
    expect(shown(".waiting-reason")).toEqual(["b: refused", "a: refused again"]);

    const works = operation("a", "a");
    await wait(0);
    works.end();
    await wait(0);
    expect(shown(".waiting-reason")).toEqual(["b: refused"]);
  });

  it("is text, never markup", async () => {
    const op = operation("k", "<img src=x>");
    await wait(400);
    expect(shown(".waiting-label")).toEqual(["<img src=x>"]);
    op.fail(new Error("<b>no</b>"));
    await wait(0);
    expect(shown(".waiting-reason")).toEqual(["<img src=x>: <b>no</b>"]);
    expect(line.querySelector("img, b")).toBeNull();
  });
});

describe("a failure the app's words cannot say", () => {
  it("does not hide the others, and its error is reported once", async () => {
    const broken = new Error("no words for this");
    line.words = {
      ...WORDS,
      failed: (label, error) => {
        if (label === "b") throw broken;
        return WORDS.failed(label, error);
      },
    };
    const ops = ["a", "b", "c"].map((name) => operation(name, name));
    await wait(0);
    for (const op of ops) op.fail(new Error("refused"));
    await expect(wait(1)).rejects.toBe(broken); // uncaught, in a timer of its own
    expect(shown(".waiting-reason")).toEqual(["a: refused", "c: refused"]);

    write().end(); // drawn again
    await wait(2000);
    expect(shown(".waiting-reason")).toEqual(["a: refused", "c: refused"]);
    forgetOperations(); // "b" has no button to close it
  });
});

describe("after the session ended with an operation still running", () => {
  it("shows nothing for its writes, under way or still to come, and still asks before leaving", async () => {
    const old = operation("k", "Moving old");
    const underWay = write();
    await wait(500);
    forgetOperations();
    await wait(2000);
    expect(line.textContent).toBe("");
    expect(asks()).toBe(true);

    underWay.end();
    const later = write();
    old.fail(new Error("refused"));
    await wait(2000);
    const last = write(); // a branch of the work that outlives it
    later.end();
    await wait(2000);
    expect(line.textContent).toBe("");
    expect(asks()).toBe(true);
    last.end();
    await wait(0);
    expect(asks()).toBe(false);
  });

  it("does the same for writes nobody named", async () => {
    const first = write();
    await wait(500);
    expect(shown(".waiting-label")).toEqual(["Saving…"]);
    forgetOperations();
    await wait(0);
    expect(line.textContent).toBe("");
    first.end();
    await wait(1500);
    const second = write();
    await wait(500);
    expect(line.textContent).toBe("");
    second.end();
  });

  it("changes nothing when nothing was being saved", async () => {
    forgetOperations();
    const { end } = write();
    await wait(400);
    expect(shown(".waiting-label")).toEqual(["Saving…"]);
    end();
  });

  it("shows the saves of the next person signed in, whatever the old work does", async () => {
    const old = operation("k", "Moving old");
    const underWay = write();
    await wait(500);
    forgetOperations();
    sessionStarted();
    await wait(1000);
    expect(line.textContent).toBe("");

    const next = write();
    await wait(300);
    expect(line.textContent).toBe("");
    await wait(100);
    expect(shown(".waiting-label")).toEqual(["Saving…"]);

    const row = line.querySelector(".waiting-line");
    underWay.end();
    old.end();
    await wait(0);
    expect(line.querySelector(".waiting-line")).toBe(row);
    next.end();
    await wait(1000);
    expect(line.textContent).toBe("");
    expect(asks()).toBe(false);
  });

  it("runs new work under the same key, which the old one's end does not free", async () => {
    const old = operation("k", "Moving old");
    await wait(0);
    forgetOperations();
    const mine = operation("k", "Moving mine");
    await wait(400);
    expect(mine.done).not.toBe(old.done);
    expect(mine.work).toHaveBeenCalledTimes(1);
    expect(shown(".waiting-label")).toEqual(["Moving mine"]);

    old.fail(new Error("refused"));
    await expect(old.done).rejects.toThrow("refused");
    await wait(0);
    expect(shown(".waiting-label")).toEqual(["Moving mine"]);
    expect(shown(".waiting-reason")).toEqual([]);
    const again = operation("k", "Moving mine");
    expect(again.done).toBe(mine.done);
    mine.end();
    await mine.done;
    expect(asks()).toBe(false);
  });
});

describe("waiting.mayLeave", () => {
  const question = () => document.querySelector<HTMLDialogElement>("dialog.waiting-leave");
  const press = (selector: string, init: MouseEventInit = {}) =>
    question()!.querySelector(selector)!.dispatchEvent(new MouseEvent("click", { bubbles: true, ...init }));
  const said = () => question()!.querySelector(".waiting-leave-text")!.textContent;
  /** A named operation whose work has begun. */
  async function started(...args: Parameters<typeof operation>) {
    const op = operation(...args);
    await wait(0);
    return op;
  }
  /** The answer, once there is one. */
  function ask(how: "signout" | "switch") {
    const answer: { value?: boolean } = {};
    void waiting.mayLeave(how).then((value) => { answer.value = value; });
    return answer;
  }

  it("is true at once, asking nothing, unless a named operation runs", async () => {
    const { end } = write();
    const answer = ask("signout");
    expect(question()).toBeNull();
    await wait(0);
    expect(answer.value).toBe(true);
    end();
  });

  it("asks with the app's words, and is true only when the person goes anyway", async () => {
    const op = await started("k", "Moving a", "A move is still running.");
    for (const [how, label] of [["signout", "Sign out anyway"], ["switch", "Switch anyway"]] as const) {
      const answer = ask(how);
      expect(said()).toBe("A move is still running.");
      expect(question()!.open).toBe(true);
      expect(question()!.querySelector(".waiting-leave-wait")!.textContent).toBe("Wait");
      expect(question()!.querySelector(".waiting-leave-go")!.textContent).toBe(label);
      await wait(5000);
      expect(answer.value).toBeUndefined();
      press(".waiting-leave-go");
      await wait(0);
      expect(answer.value).toBe(true);
      expect(question()).toBeNull();
    }
    op.end();
  });

  it.each<[string, () => void]>([
    ["Wait", () => press(".waiting-leave-wait")],
    ["Escape", () => document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))],
    ["a dialog closed another way", () => question()!.dispatchEvent(new Event("close"))],
    ["a session that ended elsewhere", () => forgetOperations()],
  ])("is false after %s, and gives the focus back", async (_, dismiss) => {
    const button = document.createElement("button");
    document.body.append(button);
    button.focus();
    const op = await started("k", "Moving a");
    const answer = ask("signout");
    expect(document.activeElement).toBe(question()!.querySelector(".waiting-leave-wait"));
    dismiss();
    await wait(0);
    expect(answer.value).toBe(false);
    expect(question()).toBeNull();
    expect(document.activeElement).toBe(button);
    op.end();
  });

  it("keeps Escape to itself", async () => {
    const op = await started("k", "Moving a");
    ask("signout");
    const under = vi.fn();
    document.addEventListener("keydown", under);
    question()!.querySelector(".waiting-leave-wait")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    document.removeEventListener("keydown", under);
    expect(under).not.toHaveBeenCalled();
    op.end();
  });

  it("does not take the second click of a double-click for an answer", async () => {
    const op = await started("k", "Moving a");
    const answer = ask("signout");
    press(".waiting-leave-go", { detail: 2 });
    await wait(0);
    expect(answer.value).toBeUndefined();
    press(".waiting-leave-go", { detail: 1 });
    await wait(0);
    expect(answer.value).toBe(true);
    op.end();
  });

  it.each(["works", "fails"])("goes by itself when the work %s, and does not leave", async (how) => {
    const op = await started("k", "Moving a");
    const answer = ask("signout");
    await wait(0);
    if (how === "works") op.end();
    else op.fail(new Error("refused"));
    await wait(0);
    expect(question()).toBeNull();
    expect(answer.value).toBe(false);
    expect(shown(".waiting-reason")).toEqual(how === "works" ? [] : ["Moving a: refused"]);
  });

  it("says each kind of work once, and keeps up with what still runs", async () => {
    const a = await started("a", "Moving a", "A move is still running.");
    const b = await started("b", "Moving b", "A move is still running.");
    const c = await started("c", "c");
    ask("signout");
    expect(said()).toBe("A move is still running. Something is still running.");
    expect(question()!.getAttribute("aria-label")).toBe(said());
    a.end();
    b.end();
    await wait(0);
    expect(said()).toBe("Something is still running.");
    expect(question()!.getAttribute("aria-label")).toBe(said());
    c.end();
  });

  it("asks one question at a time: a new one answers the last with wait", async () => {
    const op = await started("k", "Moving a");
    const first = ask("signout");
    const second = ask("switch");
    await wait(0);
    expect(first.value).toBe(false);
    expect(second.value).toBeUndefined();
    expect(document.querySelectorAll("dialog")).toHaveLength(1);
    expect(question()!.querySelector(".waiting-leave-go")!.textContent).toBe("Switch anyway");
    op.end();
  });

  it("answers the browser's question too, for that work and all it still writes", async () => {
    const op = await started("k", "Moving a");
    const underWay = write();
    ask("switch");
    expect(asks()).toBe(true);
    press(".waiting-leave-go");
    expect(asks()).toBe(false);
    const next = write(); // before the session ends, as in a silent switch
    expect(asks()).toBe(false);
    forgetOperations();
    expect(asks()).toBe(false);
    underWay.end();
    const last = write();
    await wait(0);
    expect(asks()).toBe(false);
    next.end();
    op.end();
    await wait(0);
    expect(asks()).toBe(false); // one of its writes outlives it
    last.end();
  });

  it.each(["Wait", "the end of the work"])("does not answer it after %s", async (how) => {
    const a = await started("a", "Moving a");
    ask("signout");
    if (how === "Wait") press(".waiting-leave-wait");
    else a.end();
    await wait(0);
    const b = how === "Wait" ? a : await started("b", "Moving b");
    expect(asks()).toBe(true);
    b.end();
  });

  it("leaves the browser asking about a named operation started after the choice", async () => {
    const old = await started("a", "Moving a");
    ask("signout");
    press(".waiting-leave-go");
    const later = await started("b", "Moving b");
    expect(asks()).toBe(true);
    later.end();
    await wait(0);
    expect(asks()).toBe(false);
    old.end();
  });

  it("leaves the browser asking about saves once that work has ended, or somebody signed in", async () => {
    const old = await started("a", "Moving a");
    ask("signout");
    press(".waiting-leave-go");
    forgetOperations();
    sessionStarted();
    const theirs = write();
    expect(asks()).toBe(true);
    theirs.end();
    await wait(0);
    expect(asks()).toBe(false);
    old.end();

    const again = await started("a", "Moving a");
    const underWay = write();
    ask("signout");
    press(".waiting-leave-go");
    underWay.end();
    again.end();
    await wait(0);
    const after = write();
    expect(asks()).toBe(true);
    after.end();
  });

  it("does not answer for work cut off by a sign-out that asked nothing", async () => {
    const op = await started("k", "Moving a");
    const underWay = write();
    forgetOperations();
    expect(asks()).toBe(true);
    underWay.end();
    await wait(0);
    expect(asks()).toBe(true);
    op.end();
  });

  it("is a modal alert, where the browser has them", async () => {
    const showModal = vi.fn(function (this: HTMLDialogElement) { this.open = true; });
    const close = vi.fn(function (this: HTMLDialogElement) { this.open = false; });
    Object.assign(HTMLDialogElement.prototype, { showModal, close });
    try {
      const op = await started("k", "Moving a");
      ask("signout");
      expect(question()!.getAttribute("role")).toBe("alertdialog");
      expect(showModal).toHaveBeenCalledTimes(1);
      op.end();
      await wait(0);
      expect(close).toHaveBeenCalledTimes(1);
    } finally {
      delete (HTMLDialogElement.prototype as Partial<HTMLDialogElement>).showModal;
      delete (HTMLDialogElement.prototype as Partial<HTMLDialogElement>).close;
    }
  });

  it("is text, never markup", async () => {
    const op = await started("k", "Moving a", "<img src=x> still runs.");
    ask("signout");
    expect(said()).toBe("<img src=x> still runs.");
    expect(document.querySelector("img")).toBeNull();
    op.end();
  });
});

describe("for a screen reader", () => {
  it("adds to regions that were there before, and keeps the steps out of them", async () => {
    const status = line.querySelector(".waiting-running")!;
    const alert = line.querySelector(".waiting-failures")!;
    expect([status.getAttribute("role"), status.getAttribute("aria-atomic")]).toEqual(["status", "false"]);
    expect([alert.getAttribute("role"), alert.getAttribute("aria-atomic")]).toEqual(["alert", "false"]);
    const outside = document.createElement("button");
    document.body.append(outside);
    outside.focus();

    const op = operation("k", "Moving");
    await wait(400);
    const row = status.querySelector(".waiting-line");
    const label = status.querySelector(".waiting-label")!.firstChild;
    const step = status.querySelector(".waiting-step")!;
    expect(step.getAttribute("aria-live")).toBe("off"); // there, and off, before the first step
    op.step("one");
    await wait(0);
    op.step("two");
    await wait(0);
    expect(status.querySelector(".waiting-step")).toBe(step);
    expect(status.querySelector(".waiting-line")).toBe(row);
    expect(status.querySelector(".waiting-label")!.firstChild).toBe(label);

    op.fail(new Error("refused"));
    await wait(0);
    expect(line.querySelector(".waiting-failures")).toBe(alert);
    expect(alert.textContent).toContain("refused");
    expect(document.activeElement).toBe(outside);
  });
});

describe("words", () => {
  it.each(["saving", "keepOpen", "slow", "close", "running", "wait", "signOutAnyway", "switchAnyway", "failed"])("throws without %s", (key) => {
    const other = document.createElement("solid-waiting");
    expect(() => { other.words = { ...WORDS, [key]: undefined } as unknown as SolidWaitingWords; }).toThrow(`words.${key}`);
    expect(() => { other.words = undefined as unknown as SolidWaitingWords; }).toThrow("words.saving");
  });

  it("changes what is on screen", async () => {
    const { end } = write();
    await wait(400);
    line.words = { ...WORDS, saving: "Enregistrement…" };
    await wait(0);
    expect(shown(".waiting-label")).toEqual(["Enregistrement…"]);
    end();
  });

  it("set before the element was defined still count", async () => {
    const early = document.createElement("early-waiting") as SolidWaiting;
    early.words = WORDS;
    document.body.append(early);
    defineSolidWaiting("early-waiting");
    const { end } = write();
    await wait(400);
    expect(early.querySelector(".waiting-label")!.textContent).toBe("Saving…");
    end();
  });
});

describe("the package", () => {
  it("defines the element once, however often it is asked", () => {
    expect(defineSolidWaiting()).toBe(defineSolidWaiting());
  });

  it("refuses to leave, with an error, when no words were ever given", async () => {
    vi.resetModules();
    const bare = await import("./waiting");
    let end!: () => void;
    const done = bare.waiting.run("k", "Moving", () => new Promise<void>((resolve) => { end = resolve; }));
    await wait(0);
    await expect(bare.waiting.mayLeave("signout")).rejects.toThrow("set its words");
    end();
    await done;
  });

  it("imports and runs without a DOM, and does nothing on import", async () => {
    const define = vi.spyOn(customElements, "define");
    const listen = vi.spyOn(window, "addEventListener");
    vi.resetModules();
    await import("./waiting");
    expect(define).not.toHaveBeenCalled();
    expect(listen).not.toHaveBeenCalled();
    define.mockRestore();
    listen.mockRestore();

    for (const name of ["window", "document", "HTMLElement", "customElements"]) vi.stubGlobal(name, undefined);
    vi.resetModules();
    try {
      const bare = await import("./waiting");
      await expect(bare.waiting.run("k", "Moving", async () => 42)).resolves.toBe(42);
      await expect(bare.waiting.mayLeave("signout")).resolves.toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
