import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { BenefitCards } from "@/components/marketing/benefit-cards";

/**
 * Design QA 2026-12-20 (V8): the /for-* and /create-cv benefit cards were
 * numbered 1–4 although they are not steps, right above the page's real
 * "how it works" 1–3. A benefit card now carries its title and body only.
 */
const items = [
  { title: "One profile", body: "Seen by registered employers." },
  { title: "Real demand", body: "Open needs that fit your trade." },
  { title: "Honest signals", body: "No paid ratings." },
];

describe("benefit cards are not a numbered sequence", () => {
  it("renders each title and body without an index badge", () => {
    const html = renderToStaticMarkup(createElement(BenefitCards, { items }));
    for (const it of items) {
      expect(html).toContain(it.title);
      expect(html).toContain(it.body);
    }
    expect(html).not.toMatch(/>\s*[123]\s*</);
    expect(html.match(/<h2/g)?.length).toBe(items.length);
  });

  it("nested cards title with h3 under the section h2", () => {
    const html = renderToStaticMarkup(createElement(BenefitCards, { items, nested: true }));
    expect(html.match(/<h3/g)?.length).toBe(items.length);
    expect(html).not.toContain("<h2");
  });
});
