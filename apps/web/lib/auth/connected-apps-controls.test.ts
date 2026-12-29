import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";

import { ConnectedAppsSection } from "@/components/app/connected-apps-section";

const { listGrants } = vi.hoisted(() => ({ listGrants: vi.fn() }));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { oauth: { listGrants } } }),
}));
vi.mock("@/lib/auth/connected-apps-actions", () => ({ revokeConnectedApp: "/isolated-revoke" }));
vi.mock("@/components/ui/Card", () => ({ Card: ({ children }: { children: ReactNode }) => children }));
vi.mock("next-intl/server", () => ({
  getTranslations: async () => (key: string, data?: { name?: string }) => data?.name ?? key,
}));

it("keeps the correct identity in each collapsed confirmation when names render the same", async () => {
  const ids = ["00000000-0000-4000-8000-000000000001", "00000000-0000-4000-8000-000000000002"];
  listGrants.mockResolvedValueOnce({
    data: ids.map((id, i) => ({ client: { id, name: i ? "Payroll  App" : "Payroll App" } })),
    error: null,
  });
  const html = renderToStaticMarkup(await ConnectedAppsSection({ locale: "lt", feedback: null }));
  const items = html.match(/<li\b[^]*?<\/li>/g) ?? [];
  expect(items).toHaveLength(2);
  for (const [i, id] of ids.entries()) {
    const row = items[i]!;
    expect(row).toMatch(/data-testid="connected-app-name"[^>]*>[^<]+/);
    expect(row.split("</p>")[0]).toContain(id);
    expect(row).toMatch(/<details\b(?![^>]*\bopen\b)[^>]*><summary\b[^]*?<\/summary><form\b/);
    const form = row.split("<form")[1]!;
    expect(form).toContain(`name="client_id" value="${id}"`);
    expect(form).toContain(`(${id})`);
    expect(form).not.toContain(ids[1 - i]);
    expect(form.match(/type="submit"/g)).toHaveLength(1);
  }
});
