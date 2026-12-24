import { beforeEach, describe, expect, it, vi } from "vitest";

const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ rpc }) }));

import { getPublicBusinessProfile } from "./public-profile";

const ORG = "11111111-1111-4111-8111-111111111111";
const ROW = { id: "s1", title: "Painting", description: null, category_slug: null, location_country: "LT", remote: true, rate_text: null };

describe("services on the public business page", () => {
  let services: unknown;
  beforeEach(() => {
    rpc.mockImplementation(async (name: string) =>
      name === "get_public_business_profile_v1" ? { data: [{ id: ORG, display_name: "One" }], error: null }
        : name === "get_public_business_services_v1" ? services
          : { data: [], error: null });
  });

  it("shows the rows that name this organization", async () => {
    services = { data: [{ ...ROW, organization_id: ORG }], error: null };
    expect((await getPublicBusinessProfile("one"))?.services).toEqual([
      { id: "s1", title: "Painting", description: null, categorySlug: null, locationCountry: "LT", remote: true, rateText: null },
    ]);
    services = { data: [], error: null };
    expect((await getPublicBusinessProfile("one"))?.services).toEqual([]);
  });

  it("shows only services that name this organization", async () => {
    services = { data: [ROW], error: null };
    expect((await getPublicBusinessProfile("one"))?.services).toBeNull();
  });

  it("a failed read is unknown, not empty", async () => {
    services = { data: null, error: { code: "PGRST202" } };
    expect((await getPublicBusinessProfile("one"))?.services).toBeNull();
  });
});
