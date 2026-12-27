"use client";

import { useEffect, useRef, useState } from "react";

import { Input } from "@/components/ui/Input";
import { cn } from "@/lib/utils";
import { afterKey, fitsNumberRule, normalizeNumberText, readNumberText, type NumberDecimals } from "@/lib/numbers/number-text";

/**
 * THE ONE NUMBER FIELD. Never `<input type="number">`: Chromium swallows the
 * comma typed into it and reports "20,4" as a valid 204 (guard:
 * `lib/guards/number-input-decimal-comma.test.ts`).
 *
 * It is a text field with the number keypad. Everything typed stays visible.
 * `decimals` says what the field holds: `0` a whole number, `2` money, hours or
 * percent, `"any"` a measured quantity (the doubtful "1,250" is refused).
 *
 * - `onValueChange` receives the number with a decimal point ("20,4" -> "20.4"),
 *   "" when empty, and the text exactly as typed when it is not a readable
 *   number, so the caller's own check refuses it instead of storing another one.
 * - An unreadable text is marked at once (`aria-invalid`, danger border), one
 *   outside `min`..`max` when the field is left ("1" on the way to "1950" is not
 *   an error). In a native form both block the submit, as does `required`, with
 *   the browser's own message. A form saved by a plain button calls
 *   `reportUnreadableNumbers(root)` first.
 * - With `name` and no `value` the raw text is posted; the server reads it with
 *   `parseTypedNumber` / `parseTypedInteger`.
 *
 * `bare` drops the shared `Input` look for a form that styles its own fields.
 */
export type NumberInputProps = Omit<
  React.ComponentProps<"input">,
  "type" | "value" | "defaultValue" | "onChange" | "min" | "max" | "step" | "inputMode" | "ref"
> & {
  readonly decimals: NumberDecimals;
  readonly value?: string | number;
  readonly defaultValue?: string | number | null;
  readonly onValueChange?: (value: string) => void;
  readonly min?: number;
  readonly max?: number;
  readonly bare?: boolean;
};

const TEXT_SET = "number-input:set";

/** The number a text holds, however it is written; `null` when none. */
const numberIn = (text: string) => {
  const read = normalizeNumberText(text);
  return read === null ? null : Number(read);
};

const isUnreadable = (text: string, decimals: NumberDecimals) =>
  text.trim() !== "" && readNumberText(text, decimals) === null;

/** The browser's own words for what is wrong, in its own language. */
function problemOf(text: string, decimals: NumberDecimals, min?: number, max?: number): string {
  if (text.trim() === "") return ""; // `required` is checked by the browser.
  const probe = document.createElement("input");
  probe.type = "number";
  if (min !== undefined) probe.min = String(min);
  if (max !== undefined) probe.max = String(max);
  const read = readNumberText(text, decimals);
  probe.step = read === null && decimals === 0 ? "1" : "any";
  probe.value = read ?? readNumberText(text, "any") ?? "";
  if (probe.validationMessage || read !== null) return probe.validationMessage;
  const shape = document.createElement("input");
  shape.pattern = "\\d+";
  shape.value = "-";
  return shape.validationMessage || text;
}

export function NumberInput({
  decimals,
  value,
  defaultValue,
  onValueChange,
  min,
  max,
  bare = false,
  className,
  onBlur,
  onInvalid,
  "aria-invalid": ariaInvalid,
  ...props
}: NumberInputProps) {
  const ref = useRef<HTMLInputElement>(null);
  const controlled = value !== undefined;
  const given = String(value ?? defaultValue ?? "");
  const [text, setText] = useState(given);
  const [seen, setSeen] = useState({ given, text });
  const [typing, setTyping] = useState(false);

  // The typed text is kept as typed ("7," and "7,50" on the way to a number).
  // It is replaced when the caller sets a DIFFERENT number by itself (a reset,
  // a prefill); a caller's answer to typing is shown when the field is left.
  const givenNumber = numberIn(given);
  const same = given === text || (givenNumber !== null && givenNumber === numberIn(text));
  if (controlled && (given !== seen.given || text !== seen.text)) {
    const replace = !same && text === seen.text;
    setSeen({ given, text: replace ? given : text });
    if (replace) setText(given);
  }

  useEffect(() => {
    ref.current?.setCustomValidity(problemOf(text, decimals, min, max));
  }, [text, decimals, min, max]);

  // An uncontrolled field also changes without typing: `form.reset()` (React
  // calls it after a form action) and `setFieldText` below.
  useEffect(() => {
    const el = ref.current;
    if (controlled || !el) return;
    const form = el.form;
    const onReset = () => setText(String(defaultValue ?? ""));
    const onSet = () => setText(el.value);
    form?.addEventListener("reset", onReset);
    el.addEventListener(TEXT_SET, onSet);
    return () => {
      form?.removeEventListener("reset", onReset);
      el.removeEventListener(TEXT_SET, onSet);
    };
  }, [controlled, defaultValue]);

  const unreadable = isUnreadable(text, decimals);
  const wrong = unreadable || (!typing && !fitsNumberRule(text, { decimals, min, max }));
  const field = {
    ...props,
    ref,
    type: "text",
    inputMode: decimals === 0 ? ("numeric" as const) : ("decimal" as const),
    autoComplete: props.autoComplete ?? "off",
    "data-number-input": wrong ? "invalid" : "",
    "aria-invalid": wrong ? true : ariaInvalid,
    className: cn(className, "aria-[invalid=true]:border-state-danger"),
    ...(controlled ? { value: text } : { defaultValue: defaultValue ?? undefined }),
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
      const typed = controlled ? afterKey(text, e.target.value) : e.target.value;
      setTyping(true);
      setText(typed);
      onValueChange?.(readNumberText(typed, decimals) ?? typed);
    },
    onBlur: (e: React.FocusEvent<HTMLInputElement>) => {
      // A caller that keeps a number may have bounded it: show what it holds.
      if (controlled && !unreadable) setText(same ? text.replace(/^0+(?=\d)/, "") : given);
      setTyping(false);
      onBlur?.(e);
    },
    onInvalid: (e: React.InvalidEvent<HTMLInputElement>) => {
      setTyping(false);
      onInvalid?.(e);
    },
  };
  return bare ? <input {...field} /> : <Input {...field} />;
}

/** Write a kept value back into a form field by hand (a restored draft). */
export function setFieldText(el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, value: string): void {
  el.value = value;
  el.dispatchEvent(new Event(TEXT_SET));
}

/**
 * For a form saved by a plain button: `true` when a number field inside `root`
 * holds a text that is not a readable number, or a number outside its limits.
 * The first one is focused with the browser's message, and the caller stops.
 * A date field answers too: its value is "" while the date is half typed, and it
 * may be outside its `min`..`max`.
 * It sees only what is on screen: a form that hides fields checks its state too.
 */
export function reportUnreadableNumbers(root: ParentNode | null | undefined): boolean {
  const fields = root?.querySelectorAll<HTMLInputElement>("[data-number-input], input[type=date]") ?? [];
  const field = Array.from(fields).find(({ willValidate, validity: v }) =>
    willValidate && (v.customError || v.badInput || v.rangeUnderflow || v.rangeOverflow));
  if (!field) return false;
  field.closest("details")?.setAttribute("open", "");
  field.reportValidity();
  return true;
}
