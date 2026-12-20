import { describe, expect, it } from "vitest";

import { shadows } from "@/tokens/shadows";

/**
 * Design QA 2026-12-20 (V4): the primary button's `shadow-cta-glow` was a
 * 20px gold bloom that read as an AI-template glow. The shared token is now a
 * short, quiet shadow; the owner's metallic CTA ramp itself is unchanged.
 */
describe("primary CTA shadow is quiet", () => {
  it("blurs at most 4px, offsets at most 2px and stays under 25% alpha", () => {
    const m = /^0 (\d+)px (\d+)px rgba\(\d+,\s*\d+,\s*\d+,\s*([\d.]+)\)$/.exec(shadows.ctaGlow);
    expect(m, shadows.ctaGlow).not.toBeNull();
    const [, y, blur, alpha] = m!;
    expect(Number(y)).toBeLessThanOrEqual(2);
    expect(Number(blur)).toBeLessThanOrEqual(4);
    expect(Number(alpha)).toBeLessThan(0.25);
  });
});
