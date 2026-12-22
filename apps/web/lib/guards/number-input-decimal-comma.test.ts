import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { NumberInput, reportUnreadableNumbers, setFieldText } from "@/components/ui/NumberInput";
import { decimalsToHold, parseTypedNumber, writeNumberText, type NumberDecimals } from "@/lib/numbers/number-text";
import { extractJournalSuggestions } from "@/lib/structuring/extract-journal-suggestions";

/**
 * A DECIMAL COMMA NEVER MULTIPLIES A FIGURE (owner's hourly rate, 2026-09-29).
 * Chromium drops the comma typed into a native number input and calls the
 * result valid: "20,4" was stored as 204. So the platform has ONE number field
 * (`components/ui/NumberInput.tsx`) and ONE reader of typed numbers
 * (`lib/numbers/number-text.ts`), and no screen uses the native control.
 */
const WEB = process.cwd();
const strip = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");

function sources(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) sources(path, out);
    else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(path);
  }
  return out;
}

const SCREENS = [...sources(join(WEB, "app")), ...sources(join(WEB, "components"))].map((path) => ({
  file: relative(WEB, path).split(sep).join("/"),
  src: strip(readFileSync(path, "utf8")),
}));

/** `type="number"`, `type={"number"}`, `type={x ? "number" : "text"}`, `{ type: "number" }`, `.type = "number"`. */
const NATIVE_NUMBER = /\btype\s*(?:=\s*["']number["']|=\s*\{[^}\n]*["']number["'][^}\n]*\}|:\s*["']number["'])/;

const EXEMPT = new Set([
  // The off-screen probe that borrows the browser's own message; never shown.
  "components/ui/NumberInput.tsx",
  // Being rewritten in its own change (work card); remove with that change.
  "components/app/work-card-editor.tsx",
]);

describe("the native number input is not used", () => {
  it("the rule sees every way to write it", () => {
    for (const src of ['<Input type="number" />', "<input type={'number'} />", '<input type={n ? "number" : "text"} />', 'const p = { type: "number" }', 'el.type = "number"'])
      expect(NATIVE_NUMBER.test(src), src).toBe(true);
    expect(NATIVE_NUMBER.test('<input type="text" data-x="number" />')).toBe(false);
  });

  it("no screen has one: use NumberInput", () => {
    expect(SCREENS.length).toBeGreaterThan(300);
    const found = SCREENS.filter((s) => !EXEMPT.has(s.file) && NATIVE_NUMBER.test(s.src)).map((s) => s.file);
    expect(found).toEqual([]);
  });

  it("the need form keeps its fields between keys (they are not declared inside the form)", () => {
    const src = SCREENS.find((s) => s.file === "components/app/demand-advanced-sections.tsx")!.src;
    for (const name of ["NumberField", "DateField", "Section"]) {
      expect(src, name).toMatch(new RegExp(`^function ${name}\\(`, "m"));
      expect(src, name).not.toMatch(new RegExp(`^[ \\t]+function ${name}\\(`, "m"));
    }
  });

  it("no screen turns the comma into a point by itself: use lib/numbers/number-text", () => {
    const own = /\.replace\(\s*(?:["'],["']|\/,\/g?)\s*,\s*["']\.["']\s*\)/;
    expect(own.test('v.replace(",", ".")')).toBe(true);
    expect(SCREENS.filter((s) => own.test(s.src)).map((s) => s.file)).toEqual([]);
  });

  it("the shared field is a text input with a number keypad and shows an unreadable text", () => {
    const html = (props: Partial<Parameters<typeof NumberInput>[0]>) =>
      renderToStaticMarkup(createElement(NumberInput, { decimals: 2, value: "7,5", onValueChange: () => {}, ...props }));
    expect(html({})).toMatch(/type="text"/);
    expect(html({})).toMatch(/inputMode="decimal"/i);
    expect(html({})).toMatch(/value="7,5"/);
    expect(html({})).not.toMatch(/aria-invalid="true"/);
    // The same text in a whole-number field stays visible and is marked.
    expect(html({ decimals: 0 })).toMatch(/inputMode="numeric"/i);
    expect(html({ decimals: 0 })).toMatch(/value="7,5"/);
    expect(html({ decimals: 0 })).toMatch(/aria-invalid="true"/);
    expect(html({ decimals: 0 })).toMatch(/data-number-input="invalid"/);
    // So is a readable number outside its limits.
    for (const value of ["-5", "81"]) expect(html({ value, min: 0, max: 80 }), value).toMatch(/aria-invalid="true"/);
    expect(html({ value: "80", min: 0, max: 80 })).not.toMatch(/aria-invalid="true"/);
  });

  it("a plain-button save stops at any wrong number on screen, not only an unreadable one", () => {
    const shown: string[] = [];
    const field = (name: string, customError: boolean, willValidate = true, date: Partial<ValidityState> = {}) => ({
      willValidate,
      validity: { customError, ...date },
      closest: () => null,
      reportValidity: () => shown.push(name),
    });
    const root = (...fields: object[]) => ({ querySelectorAll: () => fields }) as unknown as ParentNode;
    expect(reportUnreadableNumbers(root(field("good", false), field("disabled", true, false)))).toBe(false);
    expect(reportUnreadableNumbers(root(field("good", false), field("out of range", true), field("next", true)))).toBe(true);
    expect(shown).toEqual(["out of range"]);
    // A date answers too: half typed it reads as "", and it has limits.
    for (const problem of ["badInput", "rangeUnderflow", "rangeOverflow"])
      expect(reportUnreadableNumbers(root(field("date", false, true, { [problem]: true }))), problem).toBe(true);
    expect(reportUnreadableNumbers(null)).toBe(false);
  });

  it("a restored draft tells the field its text", () => {
    const el = Object.assign(new EventTarget(), { value: "" });
    const seen: string[] = [];
    el.addEventListener("number-input:set", () => seen.push(el.value));
    setFieldText(el as unknown as HTMLInputElement, "7,5");
    expect(seen).toEqual(["7,5"]);
    for (const name of ["worker-intake-form", "company-need-form"]) {
      const src = SCREENS.find((s) => s.file === `components/app/${name}.tsx`)!.src;
      expect(src, name).toMatch(/setFieldText\(el, /);
      expect(src, name).not.toMatch(/\bel\.value = /);
    }
  });

  it("the need form reads its state before a step is left and before sending", () => {
    const src = SCREENS.find((s) => s.file === "components/app/demand-request-button.tsx")!.src;
    const body = (name: string) => src.split(`function ${name}(`)[1]!.split("\n  }\n")[0]!;
    expect(body("holdsWrongNumber")).toMatch(/firstWrongDemandField\(adv\)/);
    for (const name of ["goNext", "goBack"]) expect(body(name), name).toMatch(/if \(step === 2 && holdsWrongNumber\(\)\) return;/);
    expect(body("create").indexOf("holdsWrongNumber()")).toBeGreaterThan(0);
    expect(body("create").indexOf("holdsWrongNumber()")).toBeLessThan(body("create").indexOf('setState("sending")'));
    expect(body("saveAsDraft")).toMatch(/if \(holdsWrongNumber\(\)\) return;\s+setDraftState\("saving"\)/);
  });

  it("a discarded journal figure does not take the focus from the active one", () => {
    const src = SCREENS.find((s) => s.file === "components/app/journal-entry-composer.tsx")!.src;
    for (const [status, ref] of [["timeStatus", "timeFieldRef"], ["qtyStatus", "qtyFieldRef"]]) {
      expect(src).toContain(`if (${status} !== "discarded" && reportUnreadableNumbers(${ref}.current)) return;`);
      expect(src).toContain(`<div ref={${ref}}`);
    }
  });

  it("a figure read from the journal sentence stands in its field as it is", () => {
    const wrong = (value: string, decimals: NumberDecimals) =>
      /aria-invalid="true"/.test(renderToStaticMarkup(createElement(NumberInput, { decimals, value, min: 0, onValueChange: () => {} })));
    for (const [sentence, figure] of [["Klijavau 45,125 m2 plytelių", 45.125], ["Nutiesiau 12,375 m kabelio", 12.375]] as const) {
      const text = writeNumberText(extractJournalSuggestions(sentence).quantity!.value);
      expect(parseTypedNumber(text), sentence).toBe(figure);
      expect(wrong(text, "any"), sentence).toBe(false);
    }
    const time = writeNumberText(extractJournalSuggestions("Dirbau 7,125 h").time!.value);
    expect(parseTypedNumber(time)).toBe(7.125);
    expect(wrong(time, decimalsToHold(time, 2))).toBe(false);
    const src = SCREENS.find((s) => s.file === "components/app/journal-entry-composer.tsx")!.src;
    expect(src).toMatch(/const timeRead = s\.time \? writeNumberText\(s\.time\.value\) : "";\s+setTimeValue\(timeRead\);\s+setTimeFilled\(timeRead\);/);
    expect(src).toMatch(/setQtyValue\(writeNumberText\(s\.quantity\.value\)\);/);
    expect(src).toMatch(/decimals=\{decimalsToHold\(timeFilled, 2\)\}\s+value=\{timeValue\}/);
  });

  it("the calculator's field and its reader use one rule", () => {
    const src = SCREENS.find((s) => s.file === "components/app/project-cost-calculator.tsx")!.src;
    expect(src).toMatch(/decimals=\{packDecimals\(key\)\}/);
    expect(src).toMatch(/parseTypedNumber\(v, packDecimals\(key\)\)/);
  });

  it("money, hours and percent keep two digits; only a journal quantity has no limit", () => {
    const any = SCREENS.flatMap((s) => [...s.src.matchAll(/<NumberInput[^>]*?decimals="any"\s+value=\{(\w+)\}/g)].map((m) => m[1]));
    expect(any.sort()).toEqual(["qtyValue", "quantityValue"]);
    expect(SCREENS.flatMap((s) => s.src.match(/decimals="any"/g) ?? [])).toHaveLength(2);
    const grant = SCREENS.find((s) => s.file === "components/app/admin-lmc-grant-form.tsx")!.src;
    expect(grant).toMatch(/amountLmc: parseTypedNumber\(amount, 2\)/);
  });

  it("the server reads a workflow deadline with the same reader as the field", () => {
    const src = strip(readFileSync(join(WEB, "lib/approvals/approvals-actions.ts"), "utf8"));
    expect(src.match(/deadlineHours = parseTypedInteger\(deadlineRaw\);/g)).toHaveLength(2);
    expect(src).not.toMatch(/Number\(deadlineRaw\)/);
  });
});
