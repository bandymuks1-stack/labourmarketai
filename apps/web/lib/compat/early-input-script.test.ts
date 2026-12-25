import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { EARLY_INPUT_SCRIPT } from "./early-input-script";

/**
 * The decisions of the early-input script against small stand-ins for a window and its
 * fields. The same script against a real React in a real browser:
 * tests/e2e/early-input-kept.ts.
 */
type Listener = (event: FakeEvent) => void;
class FakeEvent {
  target: unknown;
  currentTarget: unknown;
  constructor(readonly type: string) {}
}
type Field = Record<string, unknown> & { value: string; checked: boolean; reads: number; heard: string[] };

function page() {
  const onWindow: Record<string, Listener[]> = {};
  /** React holds back an event for a part it has not finished: it never gets to the element. */
  const react = {
    holdsBack: false,
    /** React attaching inside the event itself: after the script saw it, before the element does. */
    during: null as null | (() => void),
  };
  const fields: Field[] = [];
  const w = {
    Map,
    WeakSet,
    location: { pathname: "/en/projects", search: "" },
    document: { getElementsByTagName: (tag: string) => fields.filter((f) => f.tagName === tag && f.isConnected) },
    Event: FakeEvent,
    setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms),
    addEventListener: (type: string, fn: Listener) => void (onWindow[type] ??= []).push(fn),
  };
  new Function("window", EARLY_INPUT_SCRIPT)(w);

  function fire(el: Field, type: string) {
    const event = new FakeEvent(type);
    event.target = el;
    for (const fn of onWindow[type] ?? []) fn(event);
    react.during?.();
    react.during = null;
    if (react.holdsBack) return;
    event.currentTarget = el;
    for (const fn of [...((el.listeners as Record<string, Listener[]>)[type] ?? [])]) fn(event);
    const key = Object.keys(el).find((k) => k.startsWith("__reactProps$"));
    if (!key) return;
    // What React does with it: a field it has already seen this value of stays silent.
    const tracker = el._valueTracker as { getValue(): string; setValue(v: string): void } | undefined;
    const now = el.tagName === "INPUT" && /checkbox|radio/.test(String(el.type)) ? String(el.checked) : String(el.stored);
    if (tracker) {
      if (tracker.getValue() === now) return;
      tracker.setValue(now);
    }
    el.heard.push(`${type}:${now}`);
    if ("value" in (el[key] as object)) (el[key] as { value: string }).value = now;
    if ("checked" in (el[key] as object)) (el[key] as { checked: boolean }).checked = el.checked;
  }

  function field(tagName: string, over: Record<string, unknown> = {}): Field {
    const listeners: Record<string, Listener[]> = {};
    const el = {
      tagName,
      type: tagName === "INPUT" ? "text" : "",
      stored: "",
      reads: 0,
      ticked: false,
      defaultValue: "",
      defaultChecked: false,
      isConnected: true,
      disabled: false,
      heard: [] as string[],
      attributes: {} as Record<string, string>,
      addEventListener: (type: string, fn: Listener) => {
        if (!(listeners[type] ??= []).includes(fn)) listeners[type]!.push(fn);
      },
      removeEventListener: (type: string, fn: Listener) => void (listeners[type] = (listeners[type] ?? []).filter((f) => f !== fn)),
      matches: (selector: string) => selector === ":disabled" && Boolean(el.disabled),
      closest: (selector: string) => (selector === "button" && tagName === "BUTTON" ? el : null),
      getAttribute: (name: string) => el.attributes[name] ?? null,
      dispatchEvent: (event: FakeEvent) => fire(el as unknown as Field, event.type),
      click: () => {
        if (el.type === "checkbox") el.ticked = !el.ticked;
        if (el.type === "radio") el.ticked = true;
        fire(el as unknown as Field, "click");
      },
      ...over,
    } as Record<string, unknown> & { [k: string]: any }; // eslint-disable-line @typescript-eslint/no-explicit-any
    Object.defineProperty(el, "listeners", { value: listeners, enumerable: false });
    Object.defineProperty(el, "value", {
      enumerable: false,
      get: () => ((el.reads as number)++, el.stored),
      // A select shows nothing when code gives it a value it does not offer.
      set: (v: string) => void (el.stored = !el.options || el.options.some((o: { value: string }) => o.value === v) ? v : ""),
    });
    Object.defineProperty(el, "checked", {
      enumerable: false,
      get: () => el.ticked,
      set: (v: boolean) => {
        el.ticked = v;
        // React wraps the property on its own inputs: a value set by code counts as seen.
        el._valueTracker?.setValue(String(v));
      },
    });
    fields.push(el as unknown as Field);
    return el as unknown as Field;
  }
  /** React attaches: it takes the value on screen as already seen. */
  function attach(el: Field, props: Record<string, unknown>, name = "__reactProps$x1") {
    el[name] = props;
    if (el.tagName === "SELECT" || el.tagName === "BUTTON") return;
    let seen = /checkbox|radio/.test(String(el.type)) ? String(el.checked) : String(el.stored);
    el._valueTracker = { getValue: () => seen, setValue: (v: string) => void (seen = v) };
  }
  function type(el: Field, value: string) {
    el.stored = value;
    fire(el, "input");
  }
  function choose(el: Field, value: string) {
    el.stored = value;
    fire(el, "input");
    fire(el, "change");
  }
  return { field, attach, type, choose, fire, react, onWindow, location: w.location };
}

const options = (...values: string[]) => values.map((value, i) => ({ value, defaultSelected: i === 0, disabled: false }));
const wait = (ms = 200) => vi.advanceTimersByTime(ms);

describe("what a person fills in before React attaches", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("a select, a text and a checkbox each reach React once, after it attached", () => {
    const p = page();
    const select = p.field("SELECT", { options: options("", "p1") });
    const text = p.field("INPUT");
    const box = p.field("INPUT", { type: "checkbox" });
    p.choose(select, "p1");
    p.type(text, "Crew");
    (box.click as () => void)();
    wait();
    expect([select.heard, text.heard, box.heard]).toEqual([[], [], []]);
    p.attach(select, { value: "" });
    p.attach(text, { value: "" });
    p.attach(box, { checked: false });
    wait(5000);
    expect(select.heard).toEqual(["change:p1"]);
    expect(text.heard).toEqual(["input:Crew"]);
    expect(box.heard).toEqual(["click:true"]);
    expect(box.checked).toBe(true);
  });

  it("a value React wrote its own over on attaching is put back and told", () => {
    const p = page();
    const text = p.field("INPUT");
    p.type(text, "Crew");
    p.attach(text, { value: "" });
    text.stored = "";
    wait();
    expect(text.stored).toBe("Crew");
    expect(text.heard).toEqual(["input:Crew"]);
  });

  /** What a select's component is told: React listens to "change" only. */
  const changes = (el: Field) => el.heard.filter((h) => h.startsWith("change"));

  it("React attaching inside the choice and writing its first value over it: the choice is what it is told", () => {
    const p = page();
    const select = p.field("SELECT", { options: options("", "p1") });
    p.react.during = () => {
      p.attach(select, { value: "" });
      select.stored = "";
    };
    select.stored = "p1";
    p.fire(select, "input");
    expect(select.stored, "React has taken it back").toBe("");
    p.fire(select, "change");
    wait(5000);
    expect(changes(select)).toEqual(["change:p1"]);
    expect(select.stored).toBe("p1");
  });

  it("the same while the script tells React about a choice made earlier", () => {
    const p = page();
    const select = p.field("SELECT", { options: options("", "p1") });
    p.choose(select, "p1");
    p.attach(select, { value: "" });
    p.react.during = () => void (select.stored = "");
    wait(5000);
    expect(changes(select)).toEqual(["change:p1"]);
    expect(select.stored).toBe("p1");
  });

  it("what the component put there while attaching stays: a restored value, or options without the choice", () => {
    const p = page();
    const restored = p.field("SELECT", { options: options("", "p1", "p2") });
    p.react.during = () => {
      p.attach(restored, { value: "p2" });
      restored.stored = "p2";
    };
    p.choose(restored, "p1");
    wait(5000);
    expect(restored.stored).toBe("p2");
    expect(changes(restored)).not.toContain("change:p1");
    const shorter = p.field("SELECT", { options: options("a", "p1") });
    p.react.during = () => {
      p.attach(shorter, { value: "a" });
      shorter.options = options("a");
      shorter.stored = "a";
    };
    p.choose(shorter, "p1");
    wait(5000);
    expect(shorter.stored).toBe("a");
  });

  it("the person's last choice counts, also back to the first one, and where a browser sends only change", () => {
    const p = page();
    const back = p.field("SELECT", { options: options("", "p1") });
    p.choose(back, "p1");
    p.choose(back, "");
    p.attach(back, { value: "" });
    const only = p.field("SELECT", { options: options("", "p1", "p2") });
    for (const value of ["p1", "p2"]) {
      only.stored = value;
      p.fire(only, "change");
    }
    p.attach(only, { value: "" });
    wait(5000);
    expect([changes(back), back.stored]).toEqual([[], ""]);
    expect([changes(only), only.stored]).toEqual([["change:p2"], "p2"]);
  });

  it("nothing newer is overwritten: a restored draft, or a value the component took itself", () => {
    const p = page();
    const restored = p.field("INPUT");
    p.type(restored, "early");
    p.attach(restored, { value: "from the draft" });
    restored.stored = "from the draft";
    const taken = p.field("TEXTAREA");
    p.type(taken, "early");
    p.attach(taken, { value: "early" });
    const uncontrolled = p.field("INPUT");
    p.type(uncontrolled, "early");
    p.attach(uncontrolled, {});
    uncontrolled.stored = "";
    wait(5000);
    expect([restored.heard, taken.heard, uncontrolled.heard]).toEqual([[], [], []]);
    expect([restored.stored, uncontrolled.stored]).toEqual(["from the draft", ""]);
  });

  it("a part React has not finished is asked again, and still told only once", () => {
    const p = page();
    const box = p.field("INPUT", { type: "checkbox" });
    (box.click as () => void)();
    p.attach(box, { checked: false });
    p.react.holdsBack = true;
    wait(2000);
    expect(box.heard).toEqual([]);
    expect(box.checked).toBe(true);
    p.react.holdsBack = false;
    wait(5000);
    expect(box.heard).toEqual(["click:true"]);
  });

  it("a change of mind while React is still busy wins", () => {
    const p = page();
    const box = p.field("INPUT", { type: "checkbox" });
    (box.click as () => void)();
    p.attach(box, { checked: false });
    p.react.holdsBack = true;
    wait();
    (box.click as () => void)();
    p.react.holdsBack = false;
    wait(5000);
    expect(box.checked).toBe(false);
    expect(box.heard).toEqual([]);
  });

  it("leaving a field React has just emptied does not end the note", () => {
    const p = page();
    const text = p.field("INPUT");
    p.type(text, "Crew");
    p.attach(text, { value: "" });
    text.stored = "";
    (text._valueTracker as { setValue(v: string): void }).setValue("");
    p.fire(text, "change");
    wait();
    expect(text.heard).toEqual(["input:Crew"]);
  });

  it("the last radio chosen in a group is the only one told", () => {
    const p = page();
    const one = p.field("INPUT", { type: "radio", name: "g", form: null });
    const two = p.field("INPUT", { type: "radio", name: "g", form: null });
    (one.click as () => void)();
    one.checked = false;
    (two.click as () => void)();
    p.attach(one, { checked: false });
    p.attach(two, { checked: false });
    wait(5000);
    expect([one.heard, two.heard]).toEqual([[], ["click:true"]]);
  });

  it("once React is attached a person's own change is heard once and nothing is added", () => {
    const p = page();
    const text = p.field("INPUT");
    const select = p.field("SELECT", { options: options("", "p1") });
    p.attach(text, { value: "" });
    p.attach(select, { value: "" });
    p.type(text, "a");
    p.type(text, "ab");
    p.choose(select, "p1");
    wait(5000);
    expect(text.heard).toEqual(["input:a", "input:ab"]);
    expect(select.heard.filter((h) => h.startsWith("change"))).toEqual(["change:p1"]);
  });

  it("does nothing when React names its property differently, and gives up after a minute", () => {
    const p = page();
    const renamed = p.field("INPUT");
    p.type(renamed, "Crew");
    p.attach(renamed, { value: "" }, "__somethingElse$x1");
    const late = p.field("INPUT");
    p.type(late, "Crew");
    wait(61_000);
    expect(vi.getTimerCount(), "nothing is kept or polled").toBe(0);
    p.attach(late, { value: "" });
    wait(5000);
    expect([renamed.heard, late.heard]).toEqual([[], []]);
  });

  it("an element that left the page, or a disabled one, is not touched", () => {
    const p = page();
    const gone = p.field("INPUT");
    p.type(gone, "Crew");
    gone.isConnected = false;
    p.attach(gone, { value: "" });
    const off = p.field("INPUT");
    p.type(off, "Crew");
    off.disabled = true;
    p.attach(off, { value: "" });
    wait(5000);
    expect([gone.heard, off.heard]).toEqual([[], []]);
  });

  describe("a part React builds from scratch: the field is another element", () => {
    const project = (over: Record<string, unknown> = {}) => ({
      options: options("", "p1", "p2"),
      attributes: { "aria-label": "Project" },
      ...over,
    });
    /** The person chose p1; the element is gone, whether React had been over it or not. */
    const chosenAndGone = () => {
      const p = page();
      const old = p.field("SELECT", project());
      p.choose(old, "p1");
      p.attach(old, { value: "" });
      old.isConnected = false;
      return { p, old };
    };
    const built = (p: ReturnType<typeof page>, over: Record<string, unknown> = {}, held = "") => {
      const el = p.field("SELECT", project(over));
      el.stored = held;
      p.attach(el, { value: held });
      return el;
    };

    it("the choice goes to the one element in its place and is told once", () => {
      const { p, old } = chosenAndGone();
      wait(3000);
      const now = built(p);
      wait(5000);
      expect([changes(now), now.stored]).toEqual([["change:p1"], "p1"]);
      expect(changes(old)).toEqual([]);
    });

    it("so do a text and a checkbox, also where React holds no value", () => {
      const p = page();
      const text = p.field("INPUT", { name: "crew" });
      const box = p.field("INPUT", { type: "checkbox", name: "agree" });
      p.type(text, "Crew");
      (box.click as () => void)();
      text.isConnected = box.isConnected = false;
      const newText = p.field("INPUT", { name: "crew" });
      const newBox = p.field("INPUT", { type: "checkbox", name: "agree" });
      p.attach(newText, {});
      p.attach(newBox, { checked: false });
      wait(5000);
      expect([newText.heard, newText.stored]).toEqual([["input:Crew"], "Crew"]);
      expect([newBox.heard, newBox.checked]).toEqual([["click:true"], true]);
    });

    it("the element leaving inside the person's own event does not end the note", () => {
      const p = page();
      const old = p.field("SELECT", project());
      p.react.during = () => {
        p.attach(old, { value: "" });
        old.isConnected = false;
      };
      p.choose(old, "p1");
      const now = built(p);
      wait(5000);
      expect(changes(now)).toEqual(["change:p1"]);
    });

    it("any doubt leaves the new part as React made it", () => {
      const doubts: Record<string, (p: ReturnType<typeof page>) => Field[]> = {
        "two alike": (p) => [built(p), built(p)],
        "another name": (p) => [built(p, { attributes: { "aria-label": "Site" } })],
        "other options": (p) => [built(p, { options: options("", "p1") })],
        "another first value": (p) => [built(p, { options: options("", "p1", "p2").map((o, i) => ({ ...o, defaultSelected: i === 2 })) })],
        "a value the component put there": (p) => [built(p, {}, "p2")],
        "another page": (p) => ((p.location.pathname = "/en/people"), [built(p)]),
        "later than ten seconds": (p) => (wait(10_100), [built(p)]),
      };
      for (const [name, make] of Object.entries(doubts)) {
        const { p } = chosenAndGone();
        wait(100);
        const made = make(p);
        const shown = made.map((el) => el.stored);
        wait(5000);
        expect(made.map(changes), name).toEqual(made.map(() => []));
        expect(made.map((el) => el.stored), name).toEqual(shown);
      }
      expect(vi.getTimerCount(), "nothing is kept or polled").toBe(0);
    });

    it("a field that had a twin when it was filled in is not followed", () => {
      const p = page();
      const [first, second] = [p.field("SELECT", project()), p.field("SELECT", project())];
      p.choose(second, "p1");
      first.isConnected = second.isConnected = false;
      const now = built(p);
      wait(5000);
      expect(changes(now)).toEqual([]);
    });

    it("what the person did in the new element counts, not the earlier choice", () => {
      const p = page();
      const old = p.field("SELECT", project());
      p.choose(old, "p1");
      old.isConnected = false;
      const now = p.field("SELECT", project());
      p.choose(now, "p2");
      p.attach(now, { value: "" });
      wait(5000);
      expect([changes(now), now.stored]).toEqual([["change:p2"], "p2"]);
    });

    it("also when the person put the new element back to its first value", () => {
      const p = page();
      const old = p.field("SELECT", project());
      p.choose(old, "p1");
      old.isConnected = false;
      const now = p.field("SELECT", project());
      p.attach(now, { value: "" });
      p.choose(now, "p2");
      p.choose(now, "");
      wait(5000);
      expect(changes(now)).not.toContain("change:p1");
      expect(now.stored).toBe("");
    });

    it("a field React has already heard from is gone for good when it goes", () => {
      const p = page();
      const old = p.field("SELECT", project());
      p.attach(old, { value: "" });
      p.choose(old, "p1");
      p.react.holdsBack = true;
      p.choose(old, "");
      p.choose(old, "p1");
      old.isConnected = false;
      p.react.holdsBack = false;
      const now = built(p);
      wait(5000);
      expect(changes(now)).toEqual([]);
    });
  });

  it("a password, file or hidden field is never read", () => {
    const p = page();
    for (const type of ["password", "file", "hidden"]) {
      const el = p.field("INPUT", { type });
      p.type(el, "private");
      p.attach(el, { value: "" });
      wait(5000);
      expect([el.reads, el.heard], type).toEqual([0, []]);
    }
  });

  it("only a closed disclosure button is pressed again, once; the latest press counts", () => {
    const p = page();
    const button = (attributes: Record<string, string>, type = "button") => p.field("BUTTON", { type, attributes });
    const press = (el: Field) => (el.click as () => void)();
    const pay = button({});
    const submit = button({ "aria-expanded": "false" }, "submit");
    const opened = button({ "aria-expanded": "true" });
    for (const el of [pay, submit, opened]) {
      press(el);
      p.attach(el, {});
      wait(5000);
      expect(el.heard).toEqual([]);
    }
    const menu = button({ "aria-expanded": "false" });
    press(menu);
    p.attach(menu, {});
    wait(5000);
    expect(menu.heard).toEqual(["click:"]);
    const left = button({ "aria-expanded": "false" });
    press(left);
    press(button({}));
    p.attach(left, {});
    wait(5000);
    expect(left.heard, "the person has moved on").toEqual([]);
  });

  it("a press is dropped as soon as the person goes on, and after ten seconds", () => {
    const early = () => {
      const p = page();
      const menu = p.field("BUTTON", { type: "button", attributes: { "aria-expanded": "false" } });
      (menu.click as () => void)();
      return { p, menu };
    };
    const key = (p: ReturnType<typeof page>, name: string) => {
      const event = Object.assign(new FakeEvent("keydown"), { key: name });
      for (const fn of p.onWindow.keydown ?? []) fn(event);
    };
    const moves: Record<string, (p: ReturnType<typeof page>) => void> = {
      "typing in a field": (p) => p.type(p.field("INPUT"), "a"),
      "typing a password": (p) => p.type(p.field("INPUT", { type: "password" }), "a"),
      "choosing in a select": (p) => p.choose(p.field("SELECT", { options: options("", "p1") }), "p1"),
      Tab: (p) => key(p, "Tab"),
      Escape: (p) => key(p, "Escape"),
      "ten seconds": () => wait(10_100),
    };
    for (const [name, move] of Object.entries(moves)) {
      const { p, menu } = early();
      move(p);
      p.attach(menu, {});
      wait(5000);
      expect(menu.heard, name).toEqual([]);
    }
    const { p, menu } = early();
    wait(9000);
    p.attach(menu, {});
    wait(500);
    expect(menu.heard, "still waiting for it").toEqual(["click:"]);
  });

  it("telling React about an earlier field does not cancel the press after it", () => {
    const p = page();
    const text = p.field("INPUT");
    const menu = p.field("BUTTON", { type: "button", attributes: { "aria-expanded": "false" } });
    p.type(text, "Crew");
    (menu.click as () => void)();
    p.attach(text, { value: "" });
    p.attach(menu, {});
    wait(5000);
    expect([text.heard, menu.heard]).toEqual([["input:Crew"], ["click:"]]);
  });

  it("sends and stores nothing, and runs in <head> before the application", () => {
    expect(EARLY_INPUT_SCRIPT).not.toMatch(/fetch|sendBeacon|XMLHttp|localStorage|sessionStorage|cookie|console|<\//);
    const layout = readFileSync(join(process.cwd(), "app/[locale]/layout.tsx"), "utf8");
    const head = layout.slice(layout.indexOf("<head>"), layout.indexOf("</head>"));
    expect(head).toMatch(/__html:\s*EARLY_INPUT_SCRIPT/);
  });
});
