import { afterEach, expect, it, vi } from "vitest";

import { BillingPortalButton } from "@/components/app/billing-portal-button";

const transition = vi.hoisted(() => ({ done: Promise.resolve() }));
vi.mock("react", async (original) => ({
  ...await original<typeof import("react")>(),
  useState: () => [null, vi.fn()],
  useTransition: () => [false, (action: () => Promise<void>) => { transition.done = action(); }],
}));

afterEach(() => { vi.unstubAllGlobals(); });

it.each([
  [undefined, "/api/billing/portal", "billing-portal-open"],
  ["organization", "/api/billing/portal", "billing-organization-portal-open"],
  ["profile", "/api/billing/portal?subject=profile", "billing-profile-portal-open"],
] as const)("sends only the %s intent, never a customer identifier", async (subject, path, testId) => {
  const request = vi.fn<(url: string, init: RequestInit) => Promise<Response>>().mockResolvedValue(Response.json({ ok: false }));
  vi.stubGlobal("fetch", request);
  const component = BillingPortalButton({ subject, labels: { open: "Open", opening: "Opening", error: "Error" } });
  const button = component.props.children[0];
  expect(button.props["data-testid"]).toBe(testId);
  button.props.onClick();
  await transition.done;
  expect(request).toHaveBeenCalledTimes(1);
  const [url, options] = request.mock.calls[0];
  expect(url).toBe(path);
  expect(options.method).toBe("POST");
  expect(options.body).toBeUndefined();
});
