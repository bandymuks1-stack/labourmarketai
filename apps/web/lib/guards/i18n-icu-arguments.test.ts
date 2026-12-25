import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

/**
 * ICU ARGUMENTS SURVIVE TRANSLATION (2026-12-02).
 *
 * Key parity and the `[EN]` ratchets pass a translation that dropped a
 * placeholder: `uk.json` said "valid for 14 days" where `en.json` had
 * `{days, plural, …}`, so a 30-day invitation told the reader 14. lv, et and
 * no had the same defect in two strings each. Every translated value in every
 * catalog (active or not, base and taxonomy files) must carry the same
 * argument NAMES as the English value. The argument TYPE may differ: a
 * language that inflects a noun after a number turns a plain `{count}` into
 * `{count, plural, …}`. `[EN]` placeholders are the debt ratchets' business.
 */

const MESSAGES = join(__dirname, "..", "..", "messages");

type Flat = Record<string, string>;

function flatten(node: unknown, prefix = "", out: Flat = {}): Flat {
  if (typeof node === "string") out[prefix] = node;
  else if (node && typeof node === "object") {
    for (const [k, v] of Object.entries(node)) flatten(v, prefix ? `${prefix}.${k}` : k, out);
  }
  return out;
}

/**
 * The argument names of one ICU message: `{name}`, `{name, number}`,
 * `{name, plural, one {…} other {…}}` (option bodies are walked), honouring
 * ICU apostrophe quoting (`''` and `'{…}'`). Throws on unbalanced braces.
 */
function icuArgumentNames(message: string): string[] {
  const names = new Set<string>();
  let i = 0;

  const skipQuoted = (): boolean => {
    if (message[i] !== "'") return false;
    if (message[i + 1] === "'") {
      i += 2;
      return true;
    }
    if (message[i + 1] === "{" || message[i + 1] === "}" || message[i + 1] === "#") {
      const close = message.indexOf("'", i + 1);
      i = close === -1 ? message.length : close + 1;
      return true;
    }
    return false;
  };

  // Reads message text until an unmatched `}` (inside an option body) or the end.
  const readText = (nested: boolean): void => {
    while (i < message.length) {
      if (skipQuoted()) continue;
      const c = message[i];
      if (c === "{") readArgument();
      else if (c === "}") {
        if (!nested) throw new Error(`unbalanced "}" at ${i}`);
        return;
      } else i += 1;
    }
    if (nested) throw new Error("unclosed option body");
  };

  const readArgument = (): void => {
    i += 1; // "{"
    const head = /^\s*([^\s,{}]+)\s*(?:,\s*([A-Za-z]+)\s*)?/.exec(message.slice(i));
    if (!head) throw new Error(`argument without a name at ${i}`);
    names.add(head[1]);
    i += head[0].length;
    const type = head[2];
    if (message[i] === "}") {
      i += 1;
      return;
    }
    if (message[i] !== ",") throw new Error(`unexpected "${message[i]}" at ${i}`);
    i += 1;
    if (type === "plural" || type === "select" || type === "selectordinal") {
      // options: selector {body} …  (plural may start with "offset:n")
      while (i < message.length) {
        while (/\s/.test(message[i] ?? "")) i += 1;
        if (message[i] === "}") {
          i += 1;
          return;
        }
        const selector = /^[^\s{}]+/.exec(message.slice(i));
        if (!selector) throw new Error(`option without a selector at ${i}`);
        i += selector[0].length;
        if (selector[0].startsWith("offset:")) continue;
        while (/\s/.test(message[i] ?? "")) i += 1;
        if (message[i] !== "{") throw new Error(`option "${selector[0]}" without a body at ${i}`);
        i += 1;
        readText(true);
        i += 1; // the body's "}"
      }
      throw new Error("unclosed argument");
    }
    // number / date / time style: skip to the matching "}"
    let depth = 1;
    while (i < message.length && depth > 0) {
      if (message[i] === "{") depth += 1;
      else if (message[i] === "}") depth -= 1;
      i += 1;
    }
    if (depth !== 0) throw new Error("unclosed argument");
  };

  readText(false);
  return [...names].sort();
}

const load = (rel: string): Flat => flatten(JSON.parse(readFileSync(join(MESSAGES, rel), "utf8")));

const LOCALES = readdirSync(MESSAGES)
  .filter((f) => f.endsWith(".json") && f !== "en.json")
  .map((f) => f.replace(/\.json$/, ""))
  .sort();
const TAXONOMY_FILES = readdirSync(join(MESSAGES, "en")).filter((f) => f.endsWith(".json"));
const PAIRS: ReadonlyArray<readonly [string, string]> = [
  ...LOCALES.map((l) => [`${l}.json`, "en.json"] as const),
  ...LOCALES.flatMap((l) =>
    TAXONOMY_FILES.filter((f) => {
      try {
        readFileSync(join(MESSAGES, l, f));
        return true;
      } catch {
        return false;
      }
    }).map((f) => [`${l}/${f}`, `en/${f}`] as const),
  ),
];

describe("the argument reader", () => {
  it("reads plain, typed, nested and quoted arguments", () => {
    expect(icuArgumentNames("Hello {name}")).toEqual(["name"]);
    expect(icuArgumentNames("{n, number} of {total}")).toEqual(["n", "total"]);
    expect(
      icuArgumentNames("{count, plural, one {# day at {place}} other {# days}} by {who, select, a {A} other {B}}"),
    ).toEqual(["count", "place", "who"]);
    expect(icuArgumentNames("It''s '{literal}' and {real}")).toEqual(["real"]);
    expect(() => icuArgumentNames("broken {count, plural, one {x}")).toThrow();
  });
});

describe("every translated value keeps en's ICU argument names", () => {
  it("covers every catalog", () => {
    expect(LOCALES.length).toBeGreaterThanOrEqual(11);
  });

  for (const [file, enFile] of PAIRS) {
    it(`${file}`, () => {
      const en = load(enFile);
      const other = load(file);
      const wrong: string[] = [];
      for (const [key, value] of Object.entries(other)) {
        const source = en[key];
        if (source === undefined || value.includes("[EN]")) continue;
        let mine: string[];
        try {
          mine = icuArgumentNames(value);
        } catch (error) {
          wrong.push(`${key}: ${(error as Error).message}`);
          continue;
        }
        const theirs = icuArgumentNames(source);
        if (mine.join(",") !== theirs.join(",")) wrong.push(`${key}: en {${theirs}} vs {${mine}}`);
      }
      expect(wrong, `${file} arguments differ from ${enFile}:\n${wrong.slice(0, 20).join("\n")}`).toEqual([]);
    });
  }
});
