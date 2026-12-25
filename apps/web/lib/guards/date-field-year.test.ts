import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { describe, expect, it } from "vitest";

import { Input } from "@/components/ui/Input";
import { lastDateFor } from "@/lib/time/last-date";

/**
 * THE YEAR OF A DATE FIELD HAS FOUR DIGITS. Without `max` a native date field
 * takes six: in a browser that writes the year first (lt-LT, sv-SE) typing
 * 20270331 gave "202703-03-01". The shared `Input` sets the last day by itself;
 * an `<input>` that styles itself states it from `lib/time/last-date.ts`.
 *
 * And a day being typed is not overwritten: until it is complete the field
 * reads as "", so an `onChange` that puts another value in for "" destroys it.
 */
const WEB = process.cwd();
const DATE_TYPE = /["'`](?:date|month|datetime-local)["'`]/;

type Field = { at: string; tag: string; type: string; max?: string; onChange?: string; value?: string; spread: boolean };

function fields(file: string, src: string): Field[] {
  const tree = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const out: Field[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) {
      const props = node.attributes.properties;
      const read = (name: string) =>
        props.find((p): p is ts.JsxAttribute => ts.isJsxAttribute(p) && p.name.getText() === name)?.initializer?.getText();
      out.push({
        at: `${file}:${tree.getLineAndCharacterOfPosition(node.getStart()).line + 1}`,
        tag: node.tagName.getText(),
        type: read("type") ?? "",
        max: read("max"),
        onChange: read("onChange"),
        value: read("value"),
        spread: props.some(ts.isJsxSpreadAttribute),
      });
    }
    ts.forEachChild(node, visit);
  };
  visit(tree);
  return out.filter((f) => DATE_TYPE.test(f.type) || (f.tag === "input" && f.spread && !/^["']/.test(f.type)));
}

/** A date field whose year can take six digits. */
const unlimited = (f: Field) =>
  f.tag === "Input" ? false : f.max === undefined || /\bundefined\b|\bnull\b|["']{2}/.test(f.max);

/** `e.target.value || other` or `value={day || other}`: another value put in
 *  while the day is typed. */
const putsBack = (f: Field) => {
  const other = String.raw`\s*(?:\|\||\?\?)(?!\s*(?:undefined\b|null\b|["']{2}))`;
  return new RegExp(String.raw`\.value${other}`).test(f.onChange ?? "") || new RegExp(other).test(f.value ?? "");
};

function sources(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) sources(path, out);
    else if (/\.tsx$/.test(name) && !/\.test\.tsx$/.test(name)) out.push(path);
  }
  return out;
}

const FIELDS = ["app", "components", "lib"].flatMap((dir) => sources(join(WEB, dir))).flatMap((path) => {
  const src = readFileSync(path, "utf8");
  return /<input\b/.test(src) || DATE_TYPE.test(src) ? fields(relative(WEB, path).split(sep).join("/"), src) : [];
});

/** Pass-through controls: the type comes from the caller. */
const PASS_THROUGH = new Set(["components/ui/Input.tsx", "components/ui/NumberInput.tsx"]);

describe("the year of a date field has four digits", () => {
  it("the rule sees every way to write one", () => {
    const flagged = (jsx: string) => fields("x.tsx", `const x = ${jsx};`).some(unlimited);
    for (const bad of [
      '<input type="date" />',
      "<input type={'date'} onChange={(e) => set(e.target.value)} className={c} />",
      '<input type={day ? "date" : "text"} />',
      '<input type="month" />',
      '<input type="datetime-local" />',
      '<input type="date" max={other || undefined} />',
      '<input {...props} />',
    ])
      expect(flagged(bad), bad).toBe(true);
    for (const good of ['<Input type="date" />', '<input type="date" max={LAST_DATE} />', '<input type="date" max={today} />', '<input type="text" name="date" />'])
      expect(flagged(good), good).toBe(false);
  });

  it("no field is without its last day: use Input, or max={LAST_DATE}", () => {
    expect(FIELDS.length).toBeGreaterThan(80);
    expect(FIELDS.filter((f) => !PASS_THROUGH.has(f.at.split(":")[0]!) && unlimited(f)).map((f) => f.at)).toEqual([]);
  });

  it("the shared Input sets it, keeps a field's own, and adds none to other types", () => {
    const html = (props: React.ComponentProps<"input">) => renderToStaticMarkup(createElement(Input, props));
    expect(html({ type: "date" })).toContain('max="9999-12-31"');
    expect(html({ type: "date", max: undefined })).toContain('max="9999-12-31"');
    expect(html({ type: "month" })).toContain('max="9999-12"');
    expect(html({ type: "datetime-local" })).toContain('max="9999-12-31T23:59"');
    expect(html({ type: "date", max: "2027-01-31" })).toContain('max="2027-01-31"');
    expect(html({ type: "text" })).not.toContain("max=");
    expect(lastDateFor(undefined)).toBeUndefined();
  });
});

describe("a day being typed is not overwritten", () => {
  it("no onChange puts another value in for an empty one", () => {
    const flagged = (jsx: string) => fields("x.tsx", `const x = ${jsx};`).some(putsBack);
    expect(flagged('<Input type="date" onChange={(e) => set(e.target.value || saved)} />')).toBe(true);
    expect(flagged('<Input type="date" value={day || today} />')).toBe(true);
    expect(flagged('<Input type="date" value={day ?? ""} onChange={(e) => set(e.target.value || undefined)} />')).toBe(false);
    expect(FIELDS.filter(putsBack).map((f) => f.at)).toEqual([]);
  });

  it("the imported row gets the file's day back when the field is left empty, not while it is typed", () => {
    const src = readFileSync(join(WEB, "components/app/timesheet-import-review.tsx"), "utf8");
    expect(src).toMatch(/if \(row\.date !== null\) return row\.date;/);
    expect(src).toMatch(/!e\.target\.value && !e\.target\.validity\.badInput\) patch\(row\.key, \{ date: null \}\)/);
  });

  it("a timesheet's end follows the end the person chose, not a half-typed start", () => {
    const src = readFileSync(join(WEB, "components/app/timesheet-period-limits.tsx"), "utf8");
    expect(src).toMatch(/if \(chosenEnd\) end\.value = chosenEnd;\n\s+if \(!end\.value \|\|/);
    expect(src).toMatch(/const latest = timesheetLatestPeriodEnd\(start\.value\) \?\? LAST_DATE;/);
    // Writing a bound again empties the end being typed.
    expect(src).toMatch(/if \(end\.min !== start\.value\) end\.min = /);
    expect(src).toMatch(/if \(end\.max !== latest\) end\.max = latest;/);
  });
});
