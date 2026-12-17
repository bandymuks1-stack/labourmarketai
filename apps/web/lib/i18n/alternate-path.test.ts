import { describe, it, expect } from "vitest";
import { alternatePathFor, localeSwitchPath } from "./alternate-path";

// An answer's slug is translated, so "the same page in English" is NOT the same
// path with another prefix: production served 404 for /en/questions/<lt slug>.
const ANSWER = [
  { hreflang: "lt", href: "https://labourmarket.ai/lt/questions/kaip-pradeti-ieskoti-darbo" },
  { hreflang: "en", href: "https://labourmarket.ai/en/questions/how-to-start-looking-for-work" },
  { hreflang: "x-default", href: "https://labourmarket.ai/en/questions/how-to-start-looking-for-work" },
];

describe("locale switcher follows the page's own hreflang alternates", () => {
  it("an answer switches to the translated slug, not the current one", () => {
    expect(alternatePathFor("en", ANSWER)).toBe("/questions/how-to-start-looking-for-work");
    expect(alternatePathFor("lt", ANSWER)).toBe("/questions/kaip-pradeti-ieskoti-darbo");
  });

  it("no alternate for that locale keeps the current path (null)", () => {
    expect(alternatePathFor("de", ANSWER)).toBeNull();
    expect(alternatePathFor("en", [])).toBeNull();
  });

  it("the locale home maps to /, and an alternate for another prefix is ignored", () => {
    expect(alternatePathFor("en", [{ hreflang: "en", href: "https://labourmarket.ai/en" }])).toBe("/");
    expect(alternatePathFor("en", [{ hreflang: "en", href: "https://labourmarket.ai/lt/x" }])).toBeNull();
    expect(alternatePathFor("en", [{ hreflang: "en", href: "https://labourmarket.ai/english" }])).toBeNull();
  });
});

describe("localeSwitchPath", () => {
  const guide = [
    { hreflang: "ru", href: "https://labourmarket.ai/ru/work-abroad/rabota-v-germanii" },
    { hreflang: "tr", href: "https://labourmarket.ai/en/work-abroad/almanyada-calismak" },
  ];

  it("a worker guide without the chosen locale goes to that locale's hub, not a 404", () => {
    expect(localeSwitchPath("en", guide, "/work-abroad/rabota-v-germanii")).toBe("/work-abroad");
    expect(localeSwitchPath("de", guide, "/work-abroad/almanyada-calismak")).toBe("/work-abroad");
  });

  it("a page already served under the chosen locale stays (Turkish guide under /en)", () => {
    expect(localeSwitchPath("en", guide, "/work-abroad/almanyada-calismak")).toBe("/work-abroad/almanyada-calismak");
  });

  it("a declared alternate still wins", () => {
    expect(localeSwitchPath("ru", guide, "/work-abroad/almanyada-calismak")).toBe(
      "/work-abroad/rabota-v-germanii",
    );
  });

  it("every other page keeps its path, as before", () => {
    expect(localeSwitchPath("de", [], "/work-abroad/rabota-v-germanii")).toBe("/work-abroad/rabota-v-germanii");
    expect(localeSwitchPath("de", guide, "/jobs")).toBe("/jobs");
    expect(localeSwitchPath("de", [], "/pricing")).toBe("/pricing");
  });
});
