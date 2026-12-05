import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { INSTRUCTION_ATTENTION_HREF, instructionRecordHref } from "@/lib/instructions/instruction-destinations";

/**
 * Attention-instructions framing guard (slice instructions-attention-v2, PR F2).
 *
 * Real new work instructions are surfaced inside "Kas dabar svarbu / Mano
 * pranešimai" as attention-required project communication — not hidden on a
 * separate page. Honest by construction: shown only for genuinely-unread
 * instructions; nothing (no fake count / urgency) when there are none.
 */

const root = join(__dirname, "..", "..");
const read = (rel: string) => readFileSync(join(root, rel), "utf8");
const lt = JSON.parse(read("messages/lt.json"));
const en = JSON.parse(read("messages/en.json"));
const att = (j: Record<string, unknown>) =>
  (j.instructions as { attention: Record<string, string> }).attention;
const comp = read("components/app/attention-instructions.tsx");
const commPage = read("app/[locale]/dashboard/communication/page.tsx");
const lib = read("lib/instructions/instructions.ts");
const detail = read("app/[locale]/dashboard/instructions/page.tsx");
const player = read("components/app/worker-player-card.tsx");

describe("instructions surface inside 'Kas dabar svarbu / Mano pranešimai'", () => {
  it("the messages page mounts the attention block", () => {
    expect(commPage).toMatch(/<AttentionInstructions\b/);
  });
  it("the full attention card links to the exact instruction, including its snippet", () => {
    const id = "9de106be-110f-4922-84ff-7b032b90761d";
    expect(instructionRecordHref(id)).toBe(`/dashboard/instructions?instruction=${id}#instruction-${id}`);
    expect(comp).toMatch(/href=\{instructionRecordHref\(ins\.id\)\}[\s\S]*data-testid="attention-instruction-view"[\s\S]*\{snippet\}[\s\S]*<\/Link>/);
  });
  it("the Player count opens the same pending read with a distinct read-failure treatment", () => {
    expect(INSTRUCTION_ATTENTION_HREF).toBe("/dashboard/instructions?view=attention#attention-instruction-records");
    expect(player).toMatch(/testid="player-card-attention"[\s\S]*labels\.attentionUnavailable[\s\S]*href=\{INSTRUCTION_ATTENTION_HREF\}/);
    expect(detail).toMatch(/attention\s*\? listAttentionInstructions\(\)/);
    expect(detail).toContain("instructions-read-failed");
    expect(detail).toContain('isManager && !focused');
    expect(detail).toContain('!focused && listed.kind === "ok"');
  });
});

describe("honest — only real unread instructions, nothing when none", () => {
  it("renders null when there is nothing to attend to (no fake urgency/count)", () => {
    expect(comp).toMatch(/items\.length === 0\) return null/);
  });
  it("is driven by real unread data (last_read_at), not invented", () => {
    expect(comp).toMatch(/listAttentionInstructions/);
    expect(lib).toMatch(/last_read_at/);
    // an instruction counts as attention only when newer than last_read_at
    expect(lib).toMatch(/Date\.parse\(ins\.createdAt\)\s*>\s*Date\.parse\(lr\)/);
  });
  it("shows the ORIGINAL text (translation is not ready yet), not a fake translation", () => {
    expect(comp).toMatch(/ins\.originalText/);
    expect(comp).not.toMatch(/translatedText/);
  });
});

describe("attention copy is calm + present in LT + EN, no fake urgency", () => {
  it("LT frames it as 'Kas dabar svarbu / Reikia jūsų dėmesio'", () => {
    expect(att(lt).eyebrow).toMatch(/svarbu/i);
    expect(att(lt).title).toMatch(/dėmesio/i);
  });
  it("EN mirrors the framing", () => {
    expect(att(en).eyebrow).toMatch(/matters now/i);
    expect(att(en).title).toMatch(/attention/i);
  });
  it("both locales expose all attention keys + invent no fake signal", () => {
    for (const j of [lt, en]) {
      for (const k of ["eyebrow", "title", "subtitle", "from", "viewCta", "empty", "readFailed", "recordUnavailable"]) {
        expect(att(j)[k], `attention.${k}`).toBeTruthy();
      }
    }
    const blob = [JSON.stringify(att(lt)), JSON.stringify(att(en))].join(" ");
    expect(blob).not.toMatch(/\d+\s+(new|unread|nauj)|someone viewed|employer is interested|skubiai|urgent now/i);
  });
});
