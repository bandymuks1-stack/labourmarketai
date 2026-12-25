import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * WHAT A CALLER WITHOUT SIGN-IN CAN REACH THROUGH THE MCP DOORS (owner decision
 * 2026-12-08: public job search and one public job, the same fields as the
 * public /jobs page, nothing more).
 *
 * Unlike `mcp-chatgpt-door.test.ts`, nothing of ours is replaced here: the
 * REAL routes, identity resolver, rate limiter, capability registry and tool
 * list run. Only the two clients at the network edge are stubs, and the stub
 * database answers with MORE than the public columns, so a field that reaches
 * the caller did so because our code let it through.
 */

const seen = vi.hoisted(() => ({
  rpcs: [] as { fn: string; key: string; authorization?: string }[],
  tables: [] as string[],
  verdict: { data: { user: null as unknown }, error: { status: 401 } as unknown },
}));

const PRIVATE_VALUES = {
  title_raw: "PRIVATE-TITLE",
  description_raw: "PRIVATE-DESCRIPTION",
  employer_name: "PRIVATE-EMPLOYER",
  country: "PRIVATE-COUNTRY",
  city: "PRIVATE-CITY",
  application_url: "https://private.example/apply",
  contact_email: "PRIVATE-CONTACT",
  organization_id: "PRIVATE-ORG",
};
const JOB_ID = "11111111-1111-4111-8111-111111111111";
const ROW = {
  id: JOB_ID,
  profession_slug: "security_guard",
  occupation_raw: "Väktare",
  employment_form: "permanent",
  working_time: "full_time",
  positions: 2,
  compensation_currency: "SEK",
  compensation_min: 28000,
  compensation_max: null,
  source_language: "sv",
  attribution_code: "vacancySources.attribution.nav",
  published_at: "2026-10-10T08:00:00Z",
  total_count: 1,
  ...PRIVATE_VALUES,
};

vi.mock("server-only", () => ({}));
vi.mock("next-intl/server", () => ({
  getTranslations: async () => Object.assign((key: string) => key, { has: () => false }),
}));
vi.mock("@/lib/env", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/env")>()),
  env: { CONVERSATION_TOKEN_SECRET: "unit-test-secret-with-enough-length", PUBLIC_ORIGIN: "https://labourmarket.ai" },
  requireSupabaseClientEnv: () => ({ url: "https://stub.invalid", anonKey: "stub-anon-key" }),
}));
vi.mock("@supabase/supabase-js", () => ({
  createClient: (_url: string, key: string, options?: { global?: { headers?: Record<string, string> } }) => {
    const authorization = options?.global?.headers?.Authorization;
    return {
      auth: { getUser: async () => seen.verdict },
      rpc: async (fn: string) => {
        seen.rpcs.push({ fn, key, authorization });
        return { data: [ROW], error: null };
      },
      from: (table: string) => {
        seen.tables.push(table);
        throw new Error(`a signed-out caller read the table ${table}`);
      },
    };
  },
}));
// The browser session client: nobody is signed in.
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: null }, error: null }) } }),
}));

import { POST as chatgptPost } from "@/app/api/mcp/chatgpt/route";
import { POST as readPost } from "@/app/api/mcp/read/route";
import { POST as fullPost } from "@/app/api/mcp/route";
import { exposedCapabilities } from "@/lib/capabilities/registry";
import { toolName } from "@/lib/mcp/toolset";
import { __resetRateLimitsForTest } from "@/lib/security/rate-limit";
import { anonClient } from "@/lib/supabase/anon";
import { __resetPublicVacancyCache, searchPublicVacancyPreviews } from "@/lib/vacancy-store/public-vacancy-preview";

const PUBLIC = ["jobs_search", "jobs_get"];
const ALL_TOOLS = exposedCapabilities().map((c) => toolName(c.id));

type Door = (r: Request) => Promise<Response>;
type Body = {
  result?: {
    tools?: { name: string }[];
    isError?: boolean;
    structuredContent?: { code?: string; data?: { jobs?: Record<string, unknown>[]; job?: Record<string, unknown> } };
    _meta?: Record<string, unknown>;
  };
  error?: { message: string };
};

let client = 0;
function rpc(method: string, params: unknown = {}, headers: Record<string, string> = {}): Request {
  client += 1;
  return new Request("https://labourmarket.ai/api/mcp/chatgpt", {
    method: "POST",
    headers: { "content-type": "application/json", "x-real-ip": `client-${client}`, ...headers },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
}
const call = (name: string, args: unknown = {}, headers: Record<string, string> = {}) =>
  rpc("tools/call", { name, arguments: args }, headers);

beforeEach(() => {
  seen.rpcs.length = 0;
  seen.tables.length = 0;
  seen.verdict = { data: { user: null }, error: { status: 401 } };
  __resetRateLimitsForTest();
  __resetPublicVacancyCache();
  vi.spyOn(console, "info").mockImplementation(() => undefined);
});

describe("a caller without sign-in on /api/mcp/chatgpt", () => {
  it("is told of the two public job tools and of no other tool of the product", async () => {
    for (const method of ["tools/list", "initialize", "server/discover"]) {
      const text = await (await chatgptPost(rpc(method))).text();
      const named = ALL_TOOLS.filter((n) => new RegExp(`(?<![\\w-])${n}(?![\\w-])`).test(text));
      expect(named.filter((n) => !PUBLIC.includes(n)), method).toEqual([]);
    }
    const list = (await (await chatgptPost(rpc("tools/list"))).json()) as Body;
    expect(list.result?.tools?.map((t) => t.name).sort()).toEqual([...PUBLIC].sort());
  });

  it("is refused by EVERY other tool, with one identical answer, and nothing is read", async () => {
    const others = ALL_TOOLS.filter((n) => !PUBLIC.includes(n));
    expect(others.length).toBeGreaterThan(200);
    const answers = new Set<string>();
    for (const name of [...others, "no_such_tool", "", "jobs.search", "constructor", "__proto__"]) {
      answers.add(await (await chatgptPost(call(name))).text());
    }
    expect(answers.size).toBe(1);
    const only = JSON.parse([...answers][0]) as Body;
    expect(only.result?.isError).toBe(true);
    expect(only.result?.structuredContent?.code).toBe("sign_in_required");
    expect(only.result?._meta?.["mcp/www_authenticate"]).toEqual([
      'Bearer resource_metadata="https://labourmarket.ai/.well-known/oauth-protected-resource/api/mcp/chatgpt"',
    ]);
    expect(seen.rpcs).toEqual([]);
    expect(seen.tables).toEqual([]);
  });

  it.each([
    ["jobs_search", {}, "search_public_vacancy_previews_v1", []],
    // The job page names the ad's source to an anonymous reader (owner
    // 2026-11-27: "disclose ONLY the known source identifier"); the board does not.
    ["jobs_get", { id: JOB_ID }, "get_public_vacancy_preview_v1", ["attributionCode"]],
  ])("%s answers exactly the public /jobs fields, through the public database function only", async (name, args, fn, more) => {
    const res = await chatgptPost(call(name, args));
    const text = await res.text();
    const data = (JSON.parse(text) as Body).result?.structuredContent?.data;
    const job = data?.jobs?.[0] ?? data?.job;
    expect(Object.keys(job ?? {}).sort()).toEqual(
      [
        "compensationCurrency",
        "compensationMax",
        "compensationMin",
        "employmentForm",
        "id",
        "occupation",
        "positions",
        "professionSlug",
        "publishedAt",
        "sourceLanguage",
        "webPath",
        "workingTime",
        ...more,
      ].sort(),
    );
    for (const secret of Object.values(PRIVATE_VALUES)) expect(text).not.toContain(secret);
    // The anonymous key and no caller token: the database role is `anon`.
    expect(seen.rpcs).toEqual([{ fn, key: "stub-anon-key", authorization: undefined }]);
    expect(seen.tables).toEqual([]);

    // …and each is a field the /jobs page's own reader returns (the link aside).
    __resetPublicVacancyCache();
    const page = await searchPublicVacancyPreviews({ page: 1 }, anonClient());
    const pageFields = Object.keys(page.vacancies[0]);
    expect(Object.keys(job ?? {}).filter((k) => k !== "webPath" && !pageFields.includes(k))).toEqual([]);
  });

  it("is braked per client: the 121st call in five minutes is refused, another client is not", async () => {
    const same = { "x-real-ip": "one-client" };
    for (let i = 0; i < 120; i += 1) expect((await chatgptPost(rpc("ping", {}, same))).status).toBe(200);
    const refused = await chatgptPost(call("jobs_search", {}, same));
    expect(refused.status).toBe(429);
    expect(Number(refused.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(seen.rpcs).toEqual([]);
    expect((await chatgptPost(rpc("ping", {}, { "x-real-ip": "another-client" }))).status).toBe(200);
  });

  it("a call the browser would send cross-site without asking (not JSON) is refused", async () => {
    const res = await chatgptPost(call("jobs_search", {}, { "content-type": "text/plain; x=application/json" }));
    expect(res.status).toBe(415);
    expect(seen.rpcs).toEqual([]);
  });

  it("the log line of a refused call never repeats the caller's own text", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => undefined);
    await chatgptPost(call("someone@example.test"));
    const lines = info.mock.calls.map((c) => String(c[0]));
    expect(lines.some((l) => l.includes("sign_in_required"))).toBe(true);
    expect(lines.join("\n")).not.toContain("someone@example.test");
  });
});

describe("signed out means NO credential, never a bad one", () => {
  const JWT = `${Buffer.from("{}").toString("base64url")}.${Buffer.from('{"aud":"authenticated"}').toString("base64url")}.c2ln`;
  it.each([
    ["a token the auth server rejects", `Bearer ${JWT}`],
    ["a header that is not a token", "Bearer nonsense"],
    ["another scheme", "Basic dXNlcjpwYXNz"],
  ])("%s is a 401 on the public tool, and nothing is read", async (_why, authorization) => {
    for (const request of [call("jobs_search", {}, { authorization }), rpc("tools/list", {}, { authorization })]) {
      const res = await chatgptPost(request);
      expect(res.status).toBe(401);
      expect(res.headers.get("www-authenticate")).toContain("/.well-known/oauth-protected-resource/api/mcp/chatgpt");
    }
    expect(seen.rpcs).toEqual([]);
  });

  it("a verified token made for another resource is refused, not served as signed out", async () => {
    seen.verdict = { data: { user: { id: "u-1" } }, error: null };
    const claims = Buffer.from('{"aud":"https://labourmarket.ai/api/mcp"}').toString("base64url");
    const token = `${Buffer.from("{}").toString("base64url")}.${claims}.c2ln`;
    const res = await chatgptPost(call("jobs_search", {}, { authorization: `Bearer ${token}` }));
    expect(res.status).toBe(401);
    expect(seen.rpcs).toEqual([]);
  });

  it("an auth server that cannot answer is a 503, not signed out", async () => {
    seen.verdict = { data: { user: null }, error: { status: 502 } };
    expect((await chatgptPost(call("jobs_search", {}, { authorization: `Bearer ${JWT}` }))).status).toBe(503);
    expect(seen.rpcs).toEqual([]);
  });
});

describe("the other doors have no signed-out mode", () => {
  it.each([
    ["/api/mcp", fullPost as Door],
    ["/api/mcp/read", readPost as Door],
  ])("%s answers 401 to everything, public job search included", async (_path, door) => {
    for (const request of [rpc("initialize"), rpc("tools/list"), call("jobs_search"), call("jobs_get", { id: JOB_ID })]) {
      const res = await door(request);
      expect(res.status).toBe(401);
      expect(await res.text()).not.toContain("jobs_search");
    }
    expect(seen.rpcs).toEqual([]);
  });
});
