import { afterEach, expect, it, vi } from "vitest";

import { BillingPortalButton } from "@/components/app/billing-portal-button";

const transition = vi.hoisted(() => ({ done: Promise.resolve(), error: null as string | null }));
vi.mock("react", async (original) => ({
  ...await original<typeof import("react")>(),
  useState: () => [transition.error, (value: string | null) => { transition.error = value; }],
  useTransition: () => [false, (action: () => Promise<void>) => { transition.done = action(); }],
}));

afterEach(() => { vi.unstubAllGlobals(); transition.error = null; });

it.each([
  [undefined, "/api/billing/portal?subject=payer", "billing-portal-open"],
  [{ organizationId: "org-1" }, "/api/billing/portal?subject=organization&expectedOrganizationId=org-1", "billing-organization-portal-open"],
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

it("shows the translated workspace recovery instructions after a stale organization request", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ ok: false, reason: "workspace_changed" }, { status: 409 })));
  const props = {
    subject: { organizationId: "org-1" },
    labels: { open: "Open", opening: "Opening", error: "Could not open the portal", workspaceChanged: "Arbeitsbereich gewechselt. Bitte neu laden." },
  };
  BillingPortalButton(props).props.children[0].props.onClick();
  await transition.done;
  const alert = BillingPortalButton(props).props.children[1];
  expect(alert.props.role).toBe("alert");
  expect(alert.props.children).toBe(props.labels.workspaceChanged);
});
