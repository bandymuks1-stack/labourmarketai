import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

/**
 * Active-locale i18n parity (LT ↔ EN ↔ RU ↔ NL ↔ DE). LT and EN are the two
 * human-verified locales; RU is ACTIVE from 2026-06-12 and NL + DE from
 * 2026-07-11 (non-landing launch repair Scope D, AI-seeded full catalogs
 * pending §7.4 human review); PL is ACTIVE from 2026-09-20 (owner approval,
 * acquisition loop P0 — the Polish campaign landing); SV is ACTIVE from the
 * owner decision 2026-11-11 (a Swedish company testing production). Every user-facing change must land in all
 * active locales with the SAME key structure and no empty / placeholder
 * values, so no active locale drifts weaker than another.
 * (The non-active locale files are intentionally partial and not checked here.)
 */

const messages = join(__dirname, "..", "..", "messages");

type Json = Record<string, unknown>;
const load = (rel: string): Json => JSON.parse(readFileSync(join(messages, rel), "utf8"));

function keyPaths(obj: Json, prefix = "", out: string[] = []): string[] {
  for (const k of Object.keys(obj)) {
    const p = prefix ? `${prefix}.${k}` : k;
    out.push(p);
    const v = obj[k];
    if (v && typeof v === "object" && !Array.isArray(v)) keyPaths(v as Json, p, out);
  }
  return out;
}

function emptyValues(obj: Json, prefix = "", out: string[] = []): string[] {
  for (const k of Object.keys(obj)) {
    const p = prefix ? `${prefix}.${k}` : k;
    const v = obj[k];
    if (typeof v === "string") {
      if (v.trim() === "") out.push(p);
    } else if (v && typeof v === "object" && !Array.isArray(v)) {
      emptyValues(v as Json, p, out);
    }
  }
  return out;
}

// Base files + every per-namespace file present under messages/lt/, paired
// against every other ACTIVE locale (en/ru/nl/de) — active locales must be
// full-parity or routed pages leak MISSING_MESSAGE (the 2026-05-28 P0).
const OTHER_ACTIVE = ["en", "ru", "nl", "de", "pl", "sv", "da"] as const;
const NAMESPACE_FILES = readdirSync(join(messages, "lt")).filter((f) => f.endsWith(".json"));
const PAIRS: ReadonlyArray<readonly [string, string]> = [
  ...OTHER_ACTIVE.map((loc) => [`lt.json`, `${loc}.json`] as const),
  ...NAMESPACE_FILES.flatMap((f) =>
    OTHER_ACTIVE.map((loc) => [`lt/${f}`, `${loc}/${f}`] as const),
  ),
];

describe("active-locale message files (LT/EN/RU/NL/DE) have identical key structure", () => {
  for (const [ltFile, otherFile] of PAIRS) {
    it(`${ltFile} ↔ ${otherFile}: same keys`, () => {
      const lt = new Set(keyPaths(load(ltFile)));
      const other = new Set(keyPaths(load(otherFile)));
      const ltOnly = [...lt].filter((k) => !other.has(k));
      const otherOnly = [...other].filter((k) => !lt.has(k));
      expect(ltOnly, `keys missing from ${otherFile}: ${ltOnly.slice(0, 20).join(", ")}`).toHaveLength(0);
      expect(otherOnly, `keys missing from ${ltFile}: ${otherOnly.slice(0, 20).join(", ")}`).toHaveLength(0);
    });
  }
});

describe("active locales have no empty/placeholder string values", () => {
  const FILES = [
    "lt.json",
    ...OTHER_ACTIVE.map((loc) => `${loc}.json`),
    ...NAMESPACE_FILES.flatMap((f) => [
      `lt/${f}`,
      ...OTHER_ACTIVE.map((loc) => `${loc}/${f}`),
    ]),
  ];
  for (const file of FILES) {
    it(`${file}: no empty string values`, () => {
      const empties = emptyValues(load(file));
      expect(empties, `empty values: ${empties.join(", ")}`).toHaveLength(0);
    });
  }
});

/**
 * SHAPE PARITY (2026-12-01, P1 on #3892): leaf parity flattens arrays and
 * objects to the same dotted keys ("faq.items.0"), so a catalog whose arrays
 * became objects keyed "0","1",… passed every check above — and every page
 * that reads `t.raw(...).map(...)` would crash in that language. Every
 * catalog (all messages/*.json and every per-locale taxonomy directory, active
 * or not) must keep en's arrays as arrays and en's objects as objects at every
 * path they both carry. Paths a partial catalog lacks are parity's business,
 * not this check's.
 */
function shapeMismatches(en: unknown, other: unknown, prefix = "", out: string[] = []): string[] {
  if (other === undefined || en === null || typeof en !== "object") return out;
  if (Array.isArray(en) !== Array.isArray(other) || other === null || typeof other !== "object") {
    out.push(`${prefix || "(root)"}: en is ${Array.isArray(en) ? "an array" : "an object"}`);
    return out;
  }
  for (const k of Object.keys(en)) {
    shapeMismatches(
      (en as Record<string, unknown>)[k],
      (other as Record<string, unknown>)[k],
      prefix ? `${prefix}.${k}` : k,
      out,
    );
  }
  return out;
}

describe("every catalog keeps en's arrays as arrays (shape parity)", () => {
  const CATALOGS = readdirSync(messages)
    .filter((f) => f.endsWith(".json") && f !== "en.json")
    .sort();
  const TAXONOMY_DIRS = readdirSync(messages, { withFileTypes: true })
    .filter((d) => d.isDirectory() && d.name !== "en")
    .map((d) => d.name)
    .sort();
  const TAXONOMY_FILES = readdirSync(join(messages, "en")).filter((f) => f.endsWith(".json"));
  const FILES = [
    ...CATALOGS.map((f) => [f, "en.json"] as const),
    ...TAXONOMY_DIRS.flatMap((dir) =>
      TAXONOMY_FILES.filter((f) => {
        try {
          readFileSync(join(messages, dir, f));
          return true;
        } catch {
          return false;
        }
      }).map((f) => [`${dir}/${f}`, `en/${f}`] as const),
    ),
  ];

  it("covers every catalog file", () => {
    expect(CATALOGS.length).toBeGreaterThanOrEqual(11);
  });

  for (const [file, enFile] of FILES) {
    it(`${file}: every array in ${enFile} is an array here`, () => {
      const bad = shapeMismatches(load(enFile), load(file));
      expect(bad, `${file} shape differs from ${enFile}: ${bad.slice(0, 10).join("; ")}`).toEqual([]);
    });
  }
});
