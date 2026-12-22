import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { NumberInput } from "@/components/ui/NumberInput";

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
    expect(html({ decimals: 0 })).toMatch(/data-number-input="unreadable"/);
  });
});
