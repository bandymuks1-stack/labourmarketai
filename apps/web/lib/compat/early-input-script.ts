/**
 * WHAT A PERSON DOES BEFORE REACT IS ATTACHED COUNTS.
 *
 * The server HTML is on screen and usable before React attaches to it. A
 * project chosen in a select in that moment stayed visible, but React never
 * heard of it: its state was still empty and the button that depends on the
 * choice stayed disabled for good. React attaches part by part (every streamed
 * boundary on its own), and its own replay does not cover this: a field it
 * attaches to is taken as already known, whatever a person has put in it.
 *
 * This script runs in <head>, before any application module. It notes a field
 * the person changed and, once React has attached to that very element, tells
 * React once, with the event a person's own change would have been. It is one
 * mechanism for every field; components need nothing.
 *
 * HOW IT KNOWS. React puts a `__reactProps$…` property on an element it
 * attaches to, and holds back (stopPropagation, from the document) an event
 * for a part it has not finished. So "the property is there and the event
 * reached the element" means React got it; anything else is tried again. If a
 * later React names these differently, nothing is found and nothing happens.
 *
 * REACT CAN ATTACH INSIDE THE PERSON'S OWN EVENT. For an event it needs a part
 * for, React attaches that part at once, before the event reaches the element.
 * If the part renders again in the same breath (a layout effect, or a store
 * that already moved on, like the notification badges), React writes its first
 * value over the choice, and then tells the component that first value as if
 * the person had chosen it. So a field is noted at the first event of a change
 * ("input", which comes before "change" on a select too), and a choice written
 * over on the way is put back before React reads the field.
 *
 * REACT CAN ALSO BUILD A PART FROM SCRATCH, when its first render differs from
 * the server HTML (a time, a count that moved): the field is then another
 * element and the first one leaves the page. The note moves to the element that
 * took its place, only when there can be no doubt which one that is: the same
 * kind of field with the same name, label, options and first value, one of its
 * kind on the page before and after, at the same address, within ten seconds.
 * Identical fields in the rows of a list stay as React made them.
 *
 * WHAT IT NEVER DOES.
 *  - Overwrite anything newer. It speaks only while React still holds the
 *    page's first value; a draft the component restored, or a value the
 *    component picked up itself (login, chat composer), ends it silently.
 *  - Read a password, file or hidden field.
 *  - Keep anything: values live in this closure until they are delivered, at
 *    most a minute, and leave neither the page nor the memory of it.
 *  - Repeat a press. One exception, because it can only show or hide
 *    something: a `type="button"` that says `aria-expanded="false"`. Every other
 *    button may accept, pay, send or delete, and that cannot be told from here.
 *    It lives ten seconds, about as long as a person keeps waiting for one
 *    answer: a menu that opens later is a surprise, while a field's value stays
 *    true for as long as it is on screen. It ends at once when the person goes
 *    on: another press, an edit in any field, Tab or Escape.
 *    Links, submits and <details> work without React already.
 *
 * Plain ES2015, no build step, like the shims beside it. `w` is the window,
 * passed in so a test can run the script against its own object.
 */
export const EARLY_INPUT_SCRIPT = `(function (w) {
  if (!w.addEventListener || !w.Map || !w.WeakSet) return;
  var LIMIT = 60000;
  var PRESS_LIMIT = 10000;
  var kept = new w.Map();
  // Fields React has heard a change from: they are not made anew any more.
  var heard = new w.WeakSet();
  // Fields the person has been in, whatever they left there.
  var touched = new w.WeakSet();
  var press = null;
  var delivering = false;
  var timer = 0;

  function propsOf(el) {
    var keys = Object.keys(el);
    for (var i = 0; i < keys.length; i++) {
      if (keys[i].indexOf("__reactProps$") === 0 && el[keys[i]] && typeof el[keys[i]] === "object") return el[keys[i]];
    }
    return null;
  }
  function kindOf(el) {
    var tag = el && el.tagName;
    if (tag === "TEXTAREA") return "text";
    if (tag === "SELECT") return el.multiple ? "" : "select";
    if (tag !== "INPUT") return "";
    if (el.type === "checkbox" || el.type === "radio") return "check";
    return /^(password|file|hidden|submit|reset|button|image)$/.test(el.type) ? "" : "text";
  }
  function shownIn(el, kind) {
    return kind === "check" ? String(el.checked) : el.value;
  }
  function firstOf(el, kind) {
    if (kind === "check") return String(el.defaultChecked);
    if (kind === "text") return el.defaultValue;
    var first = null;
    for (var i = 0; i < el.options.length; i++) {
      var option = el.options[i];
      if (option.defaultSelected) return option.value;
      if (first === null && !option.disabled) first = option.value;
    }
    return first === null ? "" : first;
  }
  // What the same field looks like in another element. No id: React counts its own anew.
  function markOf(el, kind) {
    var i, marks = [el.type, el.name, el.getAttribute("aria-label"), el.placeholder, firstOf(el, kind)];
    if (kind === "check") marks.push(el.getAttribute("value"));
    for (i = 0; el.labels && i < el.labels.length; i++) marks.push(el.labels[i].textContent);
    for (i = 0; kind === "select" && i < el.options.length; i++) marks.push(el.options[i].value);
    return JSON.stringify(marks);
  }
  // The one field on the page with this mark; null when there is none, or more than one.
  function onlyOne(tag, kind, mark) {
    var found = null;
    var all = w.document.getElementsByTagName(tag);
    for (var i = 0; i < all.length; i++) {
      if (kindOf(all[i]) !== kind || markOf(all[i], kind) !== mark) continue;
      if (found) return null;
      found = all[i];
    }
    return found;
  }
  function address() {
    return w.location.pathname + w.location.search;
  }
  // The value React holds: undefined for an uncontrolled field.
  function heldBy(el, kind, props, first) {
    if (kind === "check") return props.checked == null ? undefined : String(!!props.checked);
    if (props.value == null) return undefined;
    var held = String(props.value).replace(/\\r\\n?/g, "\\n");
    if (kind !== "select") return held;
    for (var i = 0; i < el.options.length; i++) if (el.options[i].value === held) return held;
    return first;
  }
  // Is there still something to tell React?
  function untold(el, note, props) {
    var shown = shownIn(el, note.kind);
    var held = heldBy(el, note.kind, props, note.first);
    if (held !== undefined) return held === note.first && (shown === note.value || shown === note.first);
    // React itself puts a prefilled textarea back to its first text when it attaches.
    return shown === note.value || (el.tagName === "TEXTAREA" && note.first !== "" && shown === note.first);
  }

  // React ignores an event of a text field or a box whose value it has already
  // seen, and it takes whatever is there when it attaches as seen.
  function isSeen(el, kind) {
    if (kind !== "text" && kind !== "check") return false;
    var tracker = el._valueTracker;
    return !tracker || typeof tracker.getValue !== "function" || tracker.getValue() === shownIn(el, kind);
  }
  // False when the select no longer offers the value; it then stays as it was.
  function choose(el, value) {
    var shown = el.value;
    if (shown !== value) el.value = value;
    if (el.value === value) return true;
    el.value = shown;
    return false;
  }
  // The event got to the element, so React did not hold it back. React acts on
  // it next, unless the event itself made React attach and see the value, or made
  // React build the part again: then this element has left the page.
  function reached(event) {
    var el = event.currentTarget;
    el.removeEventListener(event.type, reached);
    var props = propsOf(el);
    if (!props || !el.isConnected || isSeen(el, kindOf(el))) return;
    var note = kept.get(el);
    if (note && note.kind === "select" && untold(el, note, props)) choose(el, note.value);
    kept.delete(el);
    heard.add(el);
    if (press && press.el === el) press = null;
  }

  function tell(el, note) {
    delivering = true;
    try {
      if (note.kind === "check") {
        el.checked = note.value !== "true";
        el.addEventListener("click", reached);
        el.click();
        return;
      }
      if (note.kind === "select") {
        if (!choose(el, note.value)) return void kept.delete(el);
        el.addEventListener("change", reached);
        el.dispatchEvent(new w.Event("change", { bubbles: true }));
        return;
      }
      var tracker = el._valueTracker;
      if (!tracker || typeof tracker.setValue !== "function") return void kept.delete(el);
      if (el.value !== note.value) el.value = note.value;
      tracker.setValue(note.first);
      el.addEventListener("input", reached);
      el.dispatchEvent(new w.Event("input", { bubbles: true }));
    } catch (e) {
      kept.delete(el);
    } finally {
      delivering = false;
    }
  }
  // The element left the page: the note goes to the one React made in its place.
  function follow(el, note, now) {
    if (!note.mark || address() !== note.at) return void kept.delete(el);
    var next = onlyOne(el.tagName, note.kind, note.mark);
    if (!next) {
      if (!note.gone) note.until = Math.min(note.until, now + PRESS_LIMIT);
      note.gone = true;
      return;
    }
    kept.delete(el);
    // The person has been in the new one already, or the component has.
    if (touched.has(next) || shownIn(next, note.kind) !== note.first) return;
    if (note.kind === "check") next.checked = note.value === "true";
    else next.value = note.value;
    note.next = 0;
    note.wait = 50;
    note.gone = false;
    // The same pass comes to it next.
    kept.set(next, note);
  }
  function settleFields(event) {
    var now = Date.now();
    kept.forEach(function (note, el) {
      if (now > note.until || kindOf(el) !== note.kind) return void kept.delete(el);
      if (!el.isConnected) return follow(el, note, now);
      var props = propsOf(el);
      if (!props || el.matches(":disabled")) return;
      if (!untold(el, note, props)) return void kept.delete(el);
      // React is there but this part is not finished: ask less and less often.
      if (!event && now < note.next) return;
      note.next = now + note.wait;
      note.wait = Math.min(note.wait * 2, 1600);
      tell(el, note);
    });
  }
  function settlePress() {
    if (!press) return;
    var el = press.el;
    if (Date.now() > press.until || !el.isConnected || el.getAttribute("aria-expanded") !== "false") {
      press = null;
      return;
    }
    if (!propsOf(el) || el.matches(":disabled") || Date.now() < press.next) return;
    press.next = Date.now() + press.wait;
    press.wait = Math.min(press.wait * 2, 1600);
    delivering = true;
    try {
      el.addEventListener("click", reached);
      el.click();
    } finally {
      delivering = false;
    }
  }
  function later() {
    if (!timer && (kept.size || press)) timer = w.setTimeout(function () {
      timer = 0;
      settleFields();
      settlePress();
      later();
    }, 50);
  }

  function noteField(el, kind, type) {
    var value = shownIn(el, kind);
    var before = kept.get(el);
    touched.add(el);
    // Nothing new to React: only a note still waiting can be out of date.
    if (!before && propsOf(el) && isSeen(el, kind)) return;
    // Leaving a text field reports what is in it, and React may just have emptied it.
    if (before && kind === "text" && type === "change") return;
    // So does a select right after its "input" event, which had the person's value.
    if (before && kind === "select" && type === "change" && before.atInput) return void (before.atInput = false);
    var first = before ? before.first : firstOf(el, kind);
    if (kind === "check" && el.type === "radio" && el.name) {
      kept.forEach(function (_, other) {
        if (other.type === "radio" && other.name === el.name && other.form === el.form) kept.delete(other);
      });
    }
    kept.delete(el);
    if (value !== first) {
      var mark = before ? before.mark : heard.has(el) ? "" : markOf(el, kind);
      if (!before && mark && onlyOne(el.tagName, kind, mark) !== el) mark = "";
      kept.set(el, { kind: kind, first: first, value: value, mark: mark, at: address(), atInput: type === "input", until: Date.now() + LIMIT, next: 0, wait: 50 });
    }
    // React listens to a select's "change" only.
    el.addEventListener(kind === "select" ? "change" : type, reached);
    later();
  }
  function onField(event) {
    if (delivering) return;
    // Filling in any field, a password too, is going on to something else.
    press = null;
    var kind = kindOf(event.target);
    if (kind === "text" || kind === "select") noteField(event.target, kind, event.type);
  }
  w.addEventListener("input", onField, true);
  w.addEventListener("change", onField, true);
  w.addEventListener("click", function (event) {
    if (delivering) return;
    // The latest press is the one that counts.
    press = null;
    var el = event.target;
    if (kindOf(el) === "check") return noteField(el, "check", "click");
    el = el && el.closest && el.closest("button");
    if (!el || el.type !== "button" || el.getAttribute("aria-expanded") !== "false" || el.matches(":disabled")) return;
    press = { el: el, until: Date.now() + PRESS_LIMIT, next: 0, wait: 50 };
    el.addEventListener("click", reached);
    later();
  }, true);
  // Before the next thing the person does, React knows the last one. Asked again on the
  // way out, because the press itself makes React attach at once and write its own values.
  ["pointerdown", "pointerup", "mousedown", "mouseup", "keydown", "keypress", "beforeinput", "textInput"].forEach(function (type) {
    w.addEventListener(type, settleFields, true);
    w.addEventListener(type, settleFields);
  });
  w.addEventListener("keydown", function (event) {
    if (event.key === "Tab" || event.key === "Escape") press = null;
  }, true);
  w.addEventListener("pagehide", function () { kept.clear(); press = null; });
})(window);`;
