import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import { MatchPreviewForm } from "@/components/app/match-preview-form";
import { buildWorkCategoryOptions } from "@/lib/taxonomy/work-categories";
import { matchPreview as labels } from "@/messages/lt.json";

// Model the first server render after a native POST, before any client submit handler.
const native = vi.hoisted(() => ({
  action: undefined as ((previous: null, data: FormData) => Promise<{ ok: boolean }>) | undefined,
  state: null as { ok: boolean } | null,
}));
vi.mock("react", async (importOriginal) => ({
  ...await importOriginal<typeof import("react")>(),
  useActionState: (action: NonNullable<typeof native.action>) => {
    native.action = action;
    return [native.state, () => {}, false];
  },
}));
vi.mock("next-intl/server", () => ({ getLocale: () => "lt" }));
vi.mock("../security/ai-action-throttle", () => ({ aiActionRateLimited: () => true }));
vi.mock("../ai/egress-precheck-server", () => ({ aiTaskServableNow: vi.fn() }));
vi.mock("../ai/run-agent-server", () => ({ runAiAgent: vi.fn() }));

const values = {
  w_profession: "carpenter", w_available_from: "2027-03-15",
  w_accommodation: "has_own_accommodation", w_transport: "needs_pickup", w_languages: "lt,en",
  n_profession: "electrician", n_country: "LT", n_start_date: "2027-03-01",
  n_accommodation: "provided_free", n_transport_provided: "yes", n_languages: "de",
  n_accepts_non_english: "no",
};

const render = () => renderToStaticMarkup(createElement(MatchPreviewForm, {
  labels, categories: buildWorkCategoryOptions("lt"),
}));

async function post(fields: Record<string, string>) {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  native.state = await native.action!(null, data);
  return render();
}

beforeEach(() => {
  native.state = null;
  render();
});

it("restores submitted controls and localized comparison facts on the native response", async () => {
  const html = await post({ ...values, unused_private_field: "must-never-return" });
  const result = html.split('data-testid="match-preview-result"')[1];
  expect(result).toBeDefined();
  for (const value of ["Stalius", "Elektrikas", "2027-03-15", "2027-03-01"]) {
    expect(result).toContain(`<dd>${value}</dd>`);
  }
  expect(result).toContain(labels.reasons.availableAfterStart);
  expect(result).toContain(labels.reasons.differentTrade);
  for (const [name, value] of Object.entries(values)) {
    const select = html.match(new RegExp(`<select[^>]* name="${name}"[^>]*>([\\s\\S]*?)</select>`));
    if (select) {
      expect(select[1]).toContain(`value="${value}" selected=""`);
    } else {
      const input = html.match(new RegExp(`<input[^>]* name="${name}"[^>]*>`));
      expect(input?.[0]).toContain(`value="${value}"`);
    }
  }
  expect(JSON.stringify(native.state)).not.toContain("must-never-return");
});

it("keeps rejected submissions out of the returned state and controls", async () => {
  const html = await post({ ...values, n_country: "invalid-country", w_languages: "private-token" });
  expect(native.state?.ok).toBe(false);
  expect(html).toContain(labels.statusInvalid);
  expect(html).not.toContain("private-token");
  expect(JSON.stringify(native.state)).not.toContain("private-token");
});

it("keeps omitted worker transport unknown and restores the other submitted controls", async () => {
  const fields: Record<string, string> = { ...values };
  delete fields.w_transport;
  const html = await post(fields);
  expect(native.state).toMatchObject({
    ok: true, answers: { w_transport: "", n_country: "LT" },
    dimensions: expect.arrayContaining([{
      dimension: "transport", verdict: "unknown", detail: "transport not specified",
    }]),
  });
  const control = html.match(/<select[^>]* name="w_transport"[^>]*>([\s\S]*?)<\/select>/);
  expect(control?.[1]).toMatch(/<option[^>]*value=""[^>]*selected/);
  expect(control?.[1]).not.toMatch(/value="has_transport" selected/);
});

it("retains the original engine's verdicts for legacy values without displaying invented choices", async () => {
  const html = await post({ ...values,
    w_profession: "legacy-specialist", n_profession: "legacy-specialist",
    w_transport: "has_driving_licence", w_accommodation: "needs_help_finding",
    n_accommodation: "provided_paid", w_available_from: "immediately",
  });
  expect(native.state).toMatchObject({
    ok: true, score: { fit: 4, mismatch: 1, total: 5 },
    answers: { w_profession: "", n_profession: "", w_transport: "", w_accommodation: "",
      n_accommodation: "", w_available_from: "", n_start_date: "2027-03-01" },
  });
  const result = html.split('data-testid="match-preview-result"')[1];
  expect(result).toContain(labels.reasons.providedAccommodation);
  expect(result).toContain(labels.reasons.availableByStart);
  expect(result).not.toContain("legacy-specialist");
  expect(result).not.toContain(`<dd>${labels.wTrHas}</dd>`);
  expect(result).not.toContain(`<dd>${labels.nAccProvided}</dd>`);
});

it("omits unrepresentable fields from the comparison but keeps the original action result", async () => {
  await post({ ...values, w_available_from: "2027-02-31", n_transport_provided: "invalid-option" });
  expect(native.state).toMatchObject({
    ok: true, answers: { w_available_from: "", n_transport_provided: "", n_profession: "electrician" },
  });
});
