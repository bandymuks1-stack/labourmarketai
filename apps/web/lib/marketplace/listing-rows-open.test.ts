import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const read = (rel: string) => readFileSync(join(__dirname, "../..", rel), "utf8");
const SECTION = read("components/app/marketplace-listings-section.tsx");
const GALLERY = read("app/[locale]/dashboard/gallery/page.tsx");
const between = (src: string, from: string, to: string) => src.slice(src.indexOf(from), src.indexOf(to, src.indexOf(from)));

/** Pressing a row on the market opens it (owner order 2026-12-22). */
describe("market rows", () => {
  const browse = between(SECTION, 'data-testid="market-browse-row"', "</li>");
  const mine = between(SECTION, 'data-testid="my-listing-row"', "</li>");

  it("a row that lives elsewhere opens there from anywhere on the card", () => {
    expect(browse).toMatch(/href=\{row\.destinationPath as "\/dashboard"\}\s*className=\{`[^`]*\$\{CARD_LINK_CLASS\}`\}/);
  });

  it("a listing opens its whole description, and its enquiry stays its own press", () => {
    expect(browse).toMatch(/aria-expanded=\{readId === row\.id\}/);
    expect(browse).toMatch(/readId === row\.id \? "whitespace-pre-line[^"]*" : "line-clamp-3"/);
    expect(browse).toMatch(/<form action=\{enquireAboutListingAction\} className="relative z-20/);
  });

  it("the owner's own listing opens its editor, only when editing is allowed", () => {
    expect(mine).toMatch(/includes\("edit"\) \? \(\s*<button\s*type="button"\s*onClick=\{\(\) => openEdit\(row\)\}/);
  });
});

describe("the personal gallery", () => {
  it("a photo opens the journal record it belongs to", () => {
    expect(GALLERY).toMatch(/data-testid="personal-gallery-photo"\s*>[\s\S]*?href=\{`\/\$\{locale\}\$\{journalRecordHref\(p\.entryId\)\}`\}/);
  });
});
