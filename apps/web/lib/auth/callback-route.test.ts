import { beforeEach, describe, expect, it, vi } from "vitest";

// Mock the server Supabase factory so the route handler can run in node
// without next/headers. The test controls what `exchangeCodeForSession`
// returns to exercise each branch.
const exchangeMock = vi.fn();
const verifyOtpMock = vi.fn();
const getUserMock = vi.fn();
const getSessionMock = vi.fn();
const fromMock = vi.fn();
const rpcMock = vi.fn();

vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => ({
    auth: {
      exchangeCodeForSession: exchangeMock,
      verifyOtp: verifyOtpMock,
      getUser: getUserMock,
      getSession: getSessionMock,
    },
    from: fromMock,
    rpc: rpcMock,
  })),
}));

// The route reads the NEXT_LOCALE cookie (V8 W4-B item 2) via next/headers,
// which throws outside a request scope. Tests control the jar per case.
const cookieGetMock = vi.fn<(name: string) => { value: string } | undefined>();
vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => ({ get: cookieGetMock })),
}));

// The retry of a still-pending invitation at sign-in (P1, 2026-11-30): its
// own behaviour is pinned in lib/onboarding/invited-worker-acceptance.test.ts;
// here only WHEN the callback calls it.
const retryMock = vi.fn<(...args: unknown[]) => Promise<{ kind: string }>>(async () => ({ kind: "none" }));
vi.mock("@/lib/onboarding/invited-worker-context", () => ({
  retryInvitedAcceptanceAtSignIn: (...args: unknown[]) => retryMock(...args),
}));

import { GET, POST } from "@/app/[locale]/auth/callback/route";

const ORIGIN = "https://labourmarket.ai";

function buildRequest(qs: string): Request {
  return new Request(`${ORIGIN}/lt/auth/callback?${qs}`);
}

/** The confirm page's form POST: the mailed query as the urlencoded body,
 *  sent by the browser from the same origin. */
function buildPost(qs: string, origin: string | null = ORIGIN): Request {
  const headers: Record<string, string> = { "content-type": "application/x-www-form-urlencoded" };
  if (origin) headers.origin = origin;
  return new Request(`${ORIGIN}/lt/auth/callback`, { method: "POST", headers, body: qs });
}

beforeEach(() => {
  retryMock.mockClear();
  rpcMock.mockReset();
  rpcMock.mockResolvedValue({ data: { outcome: "no_request" }, error: null });
  exchangeMock.mockReset();
  verifyOtpMock.mockReset();
  getUserMock.mockReset();
  getSessionMock.mockReset();
  fromMock.mockReset();
  cookieGetMock.mockReset();
  // Default: no fallback session unless a specific test opts in. This
  // keeps the existing error-path assertions valid after the PKCE-race
  // fallback was added (failed exchange + no session → exchange_failed).
  getSessionMock.mockResolvedValue({ data: { session: null } });
  // Default: no NEXT_LOCALE cookie on the device.
  cookieGetMock.mockReturnValue(undefined);
});

const HASH = "pkce_f94d2f53feea6de6a2a59e2b62b4c83d1e7044674ab049b75754c0a7";

function profile(onboardedAt: string | null) {
  fromMock.mockReturnValue({
    select: () => ({
      eq: () => ({
        single: async () => ({ data: { onboarded_at: onboardedAt } }),
      }),
    }),
  });
}

/** Train A slice 1 (2026-09-02): e-mail confirmation on any device + resume
 *  of a pending destination through the inbox round trip. */
describe("auth/callback route — e-mail confirmation", () => {
  it("verifies a token_hash itself (no PKCE code involved) and lands a new user on onboarding with next", async () => {
    verifyOtpMock.mockResolvedValue({ error: null });
    getUserMock.mockResolvedValue({ data: { user: { id: "u-new" } } });
    profile(null);

    const next = "/lt/oauth/consent?authorization_id=abc123";
    const res = await POST(
      buildPost(`token_hash=${HASH}&type=signup&next=${encodeURIComponent(next)}`),
      { params: Promise.resolve({ locale: "lt" }) },
    );

    expect(verifyOtpMock).toHaveBeenCalledWith({ token_hash: HASH, type: "signup" });
    expect(exchangeMock).not.toHaveBeenCalled();
    const loc = res.headers.get("location") ?? "";
    expect(loc).toContain("/lt/onboarding");
    expect(loc).toContain(`next=${encodeURIComponent(next)}`);
    expect(loc).not.toContain(HASH);
  });

  it("an expired / used / garbage token_hash → login?error=link_expired, never a leaked hash", async () => {
    verifyOtpMock.mockResolvedValue({
      error: { name: "AuthApiError", code: "otp_expired", status: 403, message: "Token has expired or is invalid" },
    });
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const res = await POST(
      buildPost(`token_hash=${HASH}&type=signup&next=%2Flt%2Fdashboard`),
      { params: Promise.resolve({ locale: "lt" }) },
    );
    const loc = res.headers.get("location") ?? "";
    expect(loc).toContain("/lt/auth/login");
    expect(loc).toContain("error=link_expired");
    expect(loc).toContain("next=%2Flt%2Fdashboard");
    expect(loc).not.toContain(HASH);
    const [, payload] = errorSpy.mock.calls[0] ?? [];
    expect(payload).toMatchObject({ locale: "lt", trace: null, code: "otp_expired" });
    expect(JSON.stringify(payload)).not.toContain(HASH);
    errorSpy.mockRestore();
  });

  it("an unknown otp type is not a verification: falls through to missing_code", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await POST(buildPost(`token_hash=${HASH}&type=sms`), {
      params: Promise.resolve({ locale: "lt" }),
    });
    expect(verifyOtpMock).not.toHaveBeenCalled();
    expect(res.headers.get("location") ?? "").toContain("error=missing_code");
    errorSpy.mockRestore();
  });

  it("GoTrue's expired-link redirect (access_denied + otp_expired) is link_expired, a bare access_denied stays cancelled", async () => {
    const expired = await GET(
      buildRequest("error=access_denied&error_code=otp_expired&next=%2Flt%2Fdashboard"),
      { params: Promise.resolve({ locale: "lt" }) },
    );
    expect(expired.headers.get("location") ?? "").toContain("error=link_expired");

    const cancelled = await GET(buildRequest("error=access_denied"), {
      params: Promise.resolve({ locale: "lt" }),
    });
    expect(cancelled.headers.get("location") ?? "").toContain("error=cancelled");
  });

  it("a confirmation link opened on ANOTHER device (no PKCE verifier) → confirmed_sign_in, not a fault", async () => {
    exchangeMock.mockResolvedValue({
      error: { name: "AuthPKCECodeVerifierMissingError", message: "PKCE code verifier not found in storage", status: 500 },
    });
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const res = await GET(
      buildRequest("code=X&flow=email_confirm&next=%2Flt%2Fdashboard%2Fjournal"),
      { params: Promise.resolve({ locale: "lt" }) },
    );
    const loc = res.headers.get("location") ?? "";
    expect(loc).toContain("/lt/auth/login");
    expect(loc).toContain("error=confirmed_sign_in");
    expect(loc).toContain("next=%2Flt%2Fdashboard%2Fjournal");
    errorSpy.mockRestore();
  });

  it("the same verifier failure on a Google return stays exchange_failed", async () => {
    exchangeMock.mockResolvedValue({
      error: { name: "AuthPKCECodeVerifierMissingError", message: "PKCE code verifier not found in storage", status: 500 },
    });
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await GET(buildRequest("code=X"), {
      params: Promise.resolve({ locale: "lt" }),
    });
    expect(res.headers.get("location") ?? "").toContain("error=exchange_failed");
    errorSpy.mockRestore();
  });

  it("lifts locale + next from a same-origin rt hint (token_hash template), ignores a foreign one", async () => {
    verifyOtpMock.mockResolvedValue({ error: null });
    getUserMock.mockResolvedValue({ data: { user: { id: "u1" } } });
    profile("2025-01-01T00:00:00Z");

    const rt = `${ORIGIN}/en/auth/callback?flow=email_confirm&next=%2Fen%2Fdashboard%2Fjournal`;
    const res = await POST(
      buildPost(`token_hash=${HASH}&type=signup&rt=${encodeURIComponent(rt)}`),
      { params: Promise.resolve({ locale: "lt" }) },
    );
    expect(res.headers.get("location")).toBe(`${ORIGIN}/en/dashboard/journal`);

    const foreign = `https://evil.example/en/auth/callback?next=%2Fen%2Fdashboard%2Fjournal`;
    const res2 = await POST(
      buildPost(`token_hash=${HASH}&type=signup&rt=${encodeURIComponent(foreign)}`),
      { params: Promise.resolve({ locale: "lt" }) },
    );
    expect(res2.headers.get("location")).toBe(`${ORIGIN}/lt/dashboard`);
  });
});

describe("auth/callback route", () => {
  it("redirects to localized login with error=missing_code when no ?code", async () => {
    const res = await GET(buildRequest("next=%2Flt%2Fdashboard"), {
      params: Promise.resolve({ locale: "lt" }),
    });
    expect(res.status).toBe(307);
    const loc = res.headers.get("location") ?? "";
    expect(loc).toContain("/lt/auth/login");
    expect(loc).toContain("error=missing_code");
    expect(loc).toContain("next=%2Flt%2Fdashboard");
  });

  it("redirects to localized login with error=exchange_failed on Supabase error", async () => {
    exchangeMock.mockResolvedValue({
      error: {
        name: "AuthApiError",
        code: "invalid_grant",
        status: 400,
        message: "invalid request: code already used",
      },
    });
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const res = await GET(
      buildRequest("code=AUTHCODE_ABC123&next=%2Flt%2Fdashboard"),
      { params: Promise.resolve({ locale: "lt" }) },
    );

    expect(res.status).toBe(307);
    const loc = res.headers.get("location") ?? "";
    expect(loc).toContain("/lt/auth/login");
    expect(loc).toContain("error=exchange_failed");
    expect(loc).toContain("next=%2Flt%2Fdashboard");

    // No auth code, tokens, cookies, or full URL leaked into the redirect.
    expect(loc).not.toContain("AUTHCODE_ABC123");
    expect(loc).not.toMatch(/token|secret|cookie/i);

    // Diagnostic log was emitted with the Supabase error fields but not the
    // auth code itself.
    expect(errorSpy).toHaveBeenCalled();
    const [, payload] = errorSpy.mock.calls[0] ?? [];
    expect(payload).toMatchObject({
      locale: "lt",
      code: "invalid_grant",
      status: 400,
    });
    expect(JSON.stringify(payload)).not.toContain("AUTHCODE_ABC123");

    errorSpy.mockRestore();
  });

  it("preserves the en locale on the error redirect", async () => {
    exchangeMock.mockResolvedValue({
      error: {
        name: "AuthApiError",
        code: "invalid_grant",
        status: 400,
        message: "bad",
      },
    });
    vi.spyOn(console, "error").mockImplementation(() => {});

    const res = await GET(
      new Request(`${ORIGIN}/en/auth/callback?code=X&next=%2Fen%2Fdashboard`),
      { params: Promise.resolve({ locale: "en" }) },
    );
    const loc = res.headers.get("location") ?? "";
    expect(loc).toContain("/en/auth/login");
    expect(loc).toContain("error=exchange_failed");
  });

  it("redirects to localized onboarding when profile.onboarded_at is null", async () => {
    exchangeMock.mockResolvedValue({ error: null });
    getUserMock.mockResolvedValue({ data: { user: { id: "u1" } } });
    fromMock.mockReturnValue({
      select: () => ({
        eq: () => ({
          single: async () => ({ data: { onboarded_at: null } }),
        }),
      }),
    });

    const res = await GET(
      buildRequest("code=X&next=%2Flt%2Fdashboard%2Fjournal"),
      { params: Promise.resolve({ locale: "lt" }) },
    );
    const loc = res.headers.get("location") ?? "";
    expect(loc).toContain("/lt/onboarding");
    expect(loc).toContain("next=%2Flt%2Fdashboard%2Fjournal");
  });

  it("redirects to the sanitized internal next on full success", async () => {
    exchangeMock.mockResolvedValue({ error: null });
    getUserMock.mockResolvedValue({ data: { user: { id: "u1" } } });
    fromMock.mockReturnValue({
      select: () => ({
        eq: () => ({
          single: async () => ({
            data: { onboarded_at: "2025-01-01T00:00:00Z" },
          }),
        }),
      }),
    });

    const res = await GET(
      buildRequest("code=X&next=%2Flt%2Fdashboard%2Fjournal"),
      { params: Promise.resolve({ locale: "lt" }) },
    );
    const loc = res.headers.get("location") ?? "";
    expect(loc).toBe(`${ORIGIN}/lt/dashboard/journal`);
  });

  it("rejects an external next on success and falls back to localized dashboard", async () => {
    exchangeMock.mockResolvedValue({ error: null });
    getUserMock.mockResolvedValue({ data: { user: { id: "u1" } } });
    fromMock.mockReturnValue({
      select: () => ({
        eq: () => ({
          single: async () => ({
            data: { onboarded_at: "2025-01-01T00:00:00Z" },
          }),
        }),
      }),
    });

    const res = await GET(
      buildRequest("code=X&next=https%3A%2F%2Fevil.example%2Fx"),
      { params: Promise.resolve({ locale: "lt" }) },
    );
    const loc = res.headers.get("location") ?? "";
    expect(loc).toBe(`${ORIGIN}/lt/dashboard`);
    expect(loc).not.toContain("evil.example");
  });

  // V8 W4-B item 2 — the account language on a fresh device.
  describe("account language preference (cookie > profile > URL)", () => {
    const profileWith = (locale: string | null) =>
      fromMock.mockReturnValue({
        select: () => ({
          eq: () => ({
            single: async () => ({
              data: { onboarded_at: "2025-01-01T00:00:00Z", locale },
            }),
          }),
        }),
      });

    it("no cookie + differing profile locale → lands in the profile language and sets the cookie", async () => {
      exchangeMock.mockResolvedValue({ error: null });
      getUserMock.mockResolvedValue({ data: { user: { id: "u1" } } });
      profileWith("ru");

      const res = await GET(buildRequest("code=X"), {
        params: Promise.resolve({ locale: "lt" }),
      });
      expect(res.headers.get("location")).toBe(`${ORIGIN}/ru/dashboard`);
      expect(res.headers.get("set-cookie") ?? "").toContain("NEXT_LOCALE=ru");
    });

    it("an existing device cookie wins — no override, no cookie churn", async () => {
      exchangeMock.mockResolvedValue({ error: null });
      getUserMock.mockResolvedValue({ data: { user: { id: "u1" } } });
      cookieGetMock.mockReturnValue({ value: "lt" });
      profileWith("ru");

      const res = await GET(buildRequest("code=X"), {
        params: Promise.resolve({ locale: "lt" }),
      });
      expect(res.headers.get("location")).toBe(`${ORIGIN}/lt/dashboard`);
      expect(res.headers.get("set-cookie") ?? "").not.toContain("NEXT_LOCALE");
    });

    it("an inactive profile locale never overrides", async () => {
      exchangeMock.mockResolvedValue({ error: null });
      getUserMock.mockResolvedValue({ data: { user: { id: "u1" } } });
      profileWith("da");

      const res = await GET(buildRequest("code=X"), {
        params: Promise.resolve({ locale: "lt" }),
      });
      expect(res.headers.get("location")).toBe(`${ORIGIN}/lt/dashboard`);
      expect(res.headers.get("set-cookie") ?? "").not.toContain("NEXT_LOCALE");
    });
  });

  it("logs unexpected exceptions and redirects with error=callback", async () => {
    exchangeMock.mockRejectedValue(new Error("boom: network down"));
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const res = await GET(buildRequest("code=X&next=%2Flt%2Fdashboard"), {
      params: Promise.resolve({ locale: "lt" }),
    });
    const loc = res.headers.get("location") ?? "";
    expect(loc).toContain("/lt/auth/login");
    expect(loc).toContain("error=callback");
    expect(errorSpy).toHaveBeenCalled();

    errorSpy.mockRestore();
  });

  // PKCE-race fallback: a concurrent token_revoke / cookie overwrite
  // can make `exchangeCodeForSession` abort locally before /token even
  // though the SDK has already established a valid session. In that
  // case we proceed as if exchange succeeded, never strand the user on
  // ?error=exchange_failed.
  describe("PKCE-race fallback (failed exchange + valid getSession)", () => {
    it("proceeds to sanitized next when getSession returns a valid session", async () => {
      exchangeMock.mockResolvedValue({
        error: {
          name: "AuthApiError",
          code: "invalid_grant",
          status: 400,
          message: "race",
        },
      });
      getSessionMock.mockResolvedValue({
        data: {
          session: {
            access_token: "REDACTED_TEST_TOKEN",
            user: { id: "u1" },
          },
        },
      });
      getUserMock.mockResolvedValue({ data: { user: { id: "u1" } } });
      fromMock.mockReturnValue({
        select: () => ({
          eq: () => ({
            single: async () => ({
              data: { onboarded_at: "2025-01-01T00:00:00Z" },
            }),
          }),
        }),
      });
      const errorSpy = vi
        .spyOn(console, "error")
        .mockImplementation(() => {});
      const warnSpy = vi
        .spyOn(console, "warn")
        .mockImplementation(() => {});

      const res = await GET(
        buildRequest("code=AUTHCODE_RACE&next=%2Flt%2Fdashboard%2Fjournal"),
        { params: Promise.resolve({ locale: "lt" }) },
      );
      const loc = res.headers.get("location") ?? "";

      // Success path was honoured despite the exchange error.
      expect(loc).toBe(`${ORIGIN}/lt/dashboard/journal`);
      expect(loc).not.toContain("error=exchange_failed");

      // Diagnostic logs fired without leaking the auth code or token.
      expect(errorSpy).toHaveBeenCalled();
      expect(warnSpy).toHaveBeenCalled();
      const allLogged = JSON.stringify(
        errorSpy.mock.calls.concat(warnSpy.mock.calls),
      );
      expect(allLogged).not.toContain("AUTHCODE_RACE");
      expect(allLogged).not.toContain("REDACTED_TEST_TOKEN");

      errorSpy.mockRestore();
      warnSpy.mockRestore();
    });

    it("still redirects to exchange_failed when getSession also has no session", async () => {
      exchangeMock.mockResolvedValue({
        error: {
          name: "AuthApiError",
          code: "invalid_grant",
          status: 400,
          message: "no race recovery",
        },
      });
      getSessionMock.mockResolvedValue({ data: { session: null } });
      vi.spyOn(console, "error").mockImplementation(() => {});

      const res = await GET(
        buildRequest("code=X&next=%2Flt%2Fdashboard"),
        { params: Promise.resolve({ locale: "lt" }) },
      );
      const loc = res.headers.get("location") ?? "";
      expect(loc).toContain("/lt/auth/login");
      expect(loc).toContain("error=exchange_failed");
    });
  });
});

/** #1820 — OAuth display-name repair. The route may replace a SYNTHETIC
 *  profiles.full_name (the onboarding e-mail-local-part default) with the
 *  provider's real name, compare-and-set on the exact stored value, and
 *  align workers.display_name under the same guard. It must never touch a
 *  human-entered name, and a write failure never blocks the sign-in. */
describe("auth/callback route — OAuth display-name repair (#1820)", () => {
  type Write = { table: string; patch: Record<string, unknown>; eqs: [string, unknown][] };

  function tableMock(opts: {
    profile: Record<string, unknown>;
    writes: Write[];
    failProfileUpdate?: boolean;
  }) {
    fromMock.mockImplementation((table: string) => ({
      select: () => ({
        eq: () => ({ single: async () => ({ data: opts.profile }) }),
      }),
      update: (patch: Record<string, unknown>) => {
        const w: Write = { table, patch, eqs: [] };
        opts.writes.push(w);
        const chain = {
          eq: (col: string, val: unknown) => {
            w.eqs.push([col, val]);
            return chain;
          },
          then: (resolve: (v: { error: unknown }) => void) =>
            resolve({
              error:
                table === "profiles" && opts.failProfileUpdate
                  ? { code: "42501", message: "denied" }
                  : null,
            }),
        };
        return chain;
      },
    }));
  }

  const onboarded = "2025-01-01T00:00:00Z";

  it("repairs a synthetic name on profiles AND workers with an exact compare-and-set guard", async () => {
    exchangeMock.mockResolvedValue({ error: null });
    getUserMock.mockResolvedValue({
      data: {
        user: {
          id: "u1",
          email: "jonas.p@example.lt",
          user_metadata: { full_name: "Jonas Petraitis" },
        },
      },
    });
    const writes: Write[] = [];
    tableMock({
      profile: { onboarded_at: onboarded, full_name: "jonas.p", email: "jonas.p@example.lt" },
      writes,
    });

    const res = await GET(buildRequest("code=X"), { params: Promise.resolve({ locale: "lt" }) });
    expect(res.headers.get("location")).toBe(`${ORIGIN}/lt/dashboard`);
    expect(writes).toEqual([
      {
        table: "profiles",
        patch: { full_name: "Jonas Petraitis" },
        eqs: [["id", "u1"], ["full_name", "jonas.p"]],
      },
      {
        table: "workers",
        patch: { display_name: "Jonas Petraitis" },
        eqs: [["profile_id", "u1"], ["display_name", "jonas.p"]],
      },
    ]);
  });

  it("never overwrites a human-entered name", async () => {
    exchangeMock.mockResolvedValue({ error: null });
    getUserMock.mockResolvedValue({
      data: {
        user: {
          id: "u1",
          email: "jonas.p@example.lt",
          user_metadata: { full_name: "Jonas Petraitis" },
        },
      },
    });
    const writes: Write[] = [];
    tableMock({
      profile: { onboarded_at: onboarded, full_name: "Jonas P.", email: "jonas.p@example.lt" },
      writes,
    });

    const res = await GET(buildRequest("code=X"), { params: Promise.resolve({ locale: "lt" }) });
    expect(res.headers.get("location")).toBe(`${ORIGIN}/lt/dashboard`);
    expect(writes).toEqual([]);
  });

  it("a user with no user_metadata (password / e-mail confirm) signs in untouched", async () => {
    exchangeMock.mockResolvedValue({ error: null });
    getUserMock.mockResolvedValue({ data: { user: { id: "u1", email: "jonas.p@example.lt" } } });
    const writes: Write[] = [];
    tableMock({
      profile: { onboarded_at: onboarded, full_name: "jonas.p", email: "jonas.p@example.lt" },
      writes,
    });

    const res = await GET(buildRequest("code=X"), { params: Promise.resolve({ locale: "lt" }) });
    expect(res.headers.get("location")).toBe(`${ORIGIN}/lt/dashboard`);
    expect(writes).toEqual([]);
  });

  it("a failed profile write is logged, the worker write is skipped, the sign-in proceeds", async () => {
    exchangeMock.mockResolvedValue({ error: null });
    getUserMock.mockResolvedValue({
      data: {
        user: {
          id: "u1",
          email: "jonas.p@example.lt",
          user_metadata: { name: "Jonas Petraitis" },
        },
      },
    });
    const writes: Write[] = [];
    tableMock({
      profile: { onboarded_at: onboarded, full_name: "jonas.p", email: "jonas.p@example.lt" },
      writes,
      failProfileUpdate: true,
    });
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

    const res = await GET(buildRequest("code=X"), { params: Promise.resolve({ locale: "lt" }) });
    expect(res.headers.get("location")).toBe(`${ORIGIN}/lt/dashboard`);
    expect(writes.map((w) => w.table)).toEqual(["profiles"]);
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining("display-name repair skipped"),
      expect.objectContaining({ code: "42501" }),
    );
    warnSpy.mockRestore();
  });
});

/** 2026-10-18 production incident: behind the VPS proxy `request.url` is the
 *  BIND host. Every redirect must name the public origin the person used. */
describe("auth/callback route — behind the VPS proxy (bind host in request.url)", () => {
  const BIND = "http://0.0.0.0:3000";
  const proxied = (path: string) =>
    new Request(`${BIND}${path}`, {
      headers: { host: "labourmarket.ai", "x-forwarded-host": "labourmarket.ai", "x-forwarded-proto": "https" },
    });

  it("a finished Google sign-in from an invitation lands on the public invitation URL", async () => {
    exchangeMock.mockResolvedValue({ error: null });
    getUserMock.mockResolvedValue({ data: { user: { id: "u1" } } });
    profile("2025-01-01T00:00:00Z");
    const res = await GET(proxied("/en/auth/callback?code=X&next=%2Fen%2Finvite%2Ftok123"), {
      params: Promise.resolve({ locale: "en" }),
    });
    expect(res.headers.get("location")).toBe(`${ORIGIN}/en/invite/tok123`);
  });

  it("a new user goes to public onboarding, error bounces go to the public login", async () => {
    exchangeMock.mockResolvedValue({ error: null });
    getUserMock.mockResolvedValue({ data: { user: { id: "u-new" } } });
    profile(null);
    const res = await GET(proxied("/en/auth/callback?code=X"), { params: Promise.resolve({ locale: "en" }) });
    expect(res.headers.get("location") ?? "").toMatch(/^https:\/\/labourmarket\.ai\/en\/onboarding/);

    const bounce = await GET(proxied("/en/auth/callback"), { params: Promise.resolve({ locale: "en" }) });
    expect(bounce.headers.get("location") ?? "").toMatch(/^https:\/\/labourmarket\.ai\/en\/auth\/login\?/);
    expect(bounce.headers.get("location") ?? "").not.toContain("0.0.0.0");
  });

  it("the e-mail link's rt hint (locale + invitation next) is accepted on the public origin", async () => {
    verifyOtpMock.mockResolvedValue({ error: null });
    getUserMock.mockResolvedValue({ data: { user: { id: "u1" } } });
    profile("2025-01-01T00:00:00Z");
    const rt = `${ORIGIN}/en/auth/callback?flow=email_confirm&next=%2Fen%2Finvite%2Ftok123`;
    const qs = `token_hash=${HASH}&type=signup&rt=${encodeURIComponent(rt)}`;
    // The mailed GET only hands over to the confirm page, on the PUBLIC origin,
    // in the locale the rt names.
    const hop = await GET(proxied(`/lt/auth/callback?${qs}`), { params: Promise.resolve({ locale: "lt" }) });
    expect(hop.status).toBe(303);
    expect(hop.headers.get("location")).toBe(`${ORIGIN}/en/auth/confirm?${qs}`);
    expect(verifyOtpMock).not.toHaveBeenCalled();
    const res = await POST(
      new Request(`${BIND}/lt/auth/callback`, {
        method: "POST",
        headers: {
          host: "labourmarket.ai",
          "x-forwarded-host": "labourmarket.ai",
          "x-forwarded-proto": "https",
          origin: ORIGIN,
          "content-type": "application/x-www-form-urlencoded",
        },
        body: qs,
      }),
      { params: Promise.resolve({ locale: "lt" }) },
    );
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(`${ORIGIN}/en/invite/tok123`);
  });

  it("a forged foreign Host header never becomes the redirect origin", async () => {
    const res = await GET(
      new Request(`${BIND}/en/auth/callback`, { headers: { host: "evil.example", "x-forwarded-host": "evil.example" } }),
      { params: Promise.resolve({ locale: "en" }) },
    );
    expect(res.headers.get("location") ?? "").toMatch(/^https:\/\/labourmarket\.ai\/en\/auth\/login/);
  });
});

/** P1 (2026-11-30): the invitation the person came through is accepted on the
 *  server; a sign-in through this callback (Google, LinkedIn, the e-mail
 *  confirmation link, the mailbox proof) retries a still-pending one. */
describe("auth/callback route — invitation acceptance retry at sign-in", () => {
  const TOKEN = "AbCdEfGhIjKlMnOpQrStUv0123456789_-xyzXYZab";
  const invite = `/en/invite/${TOKEN}`;

  it("e-mail confirmation, not onboarded: next=/invite/<token> survives into onboarding, no retry here", async () => {
    verifyOtpMock.mockResolvedValue({ error: null });
    getUserMock.mockResolvedValue({ data: { user: { id: "u-new" } } });
    profile(null);
    const res = await POST(
      buildPost(`token_hash=${HASH}&type=signup&flow=email_confirm&next=${encodeURIComponent(invite)}`),
      { params: Promise.resolve({ locale: "en" }) },
    );
    const loc = new URL(res.headers.get("location")!);
    expect(loc.pathname).toBe("/en/onboarding");
    expect(loc.searchParams.get("next")).toBe(invite);
    expect(retryMock).not.toHaveBeenCalled();
  });

  it("OAuth (Google / LinkedIn code exchange), not onboarded: the token rides to onboarding", async () => {
    exchangeMock.mockResolvedValue({ error: null });
    getUserMock.mockResolvedValue({ data: { user: { id: "u-oauth" } } });
    profile(null);
    const res = await GET(buildRequest(`code=OAUTHCODE&next=${encodeURIComponent(invite)}`), {
      params: Promise.resolve({ locale: "en" }),
    });
    const loc = new URL(res.headers.get("location")!);
    expect(loc.pathname).toBe("/en/onboarding");
    expect(loc.searchParams.get("next")).toBe(invite);
    expect(retryMock).not.toHaveBeenCalled();
  });

  it("OAuth sign-in of an onboarded person retries with the account's creation time; next is kept", async () => {
    exchangeMock.mockResolvedValue({ error: null });
    getUserMock.mockResolvedValue({ data: { user: { id: "u-back", created_at: "2026-11-10T10:30:00Z" } } });
    profile("2025-01-01T00:00:00Z");
    const res = await GET(buildRequest(`code=OAUTHCODE&next=${encodeURIComponent(invite)}`), {
      params: Promise.resolve({ locale: "en" }),
    });
    expect(retryMock).toHaveBeenCalledTimes(1);
    expect(retryMock.mock.calls[0]).toEqual(["en", "2026-11-10T10:30:00Z"]);
    expect(new URL(res.headers.get("location")!).pathname).toBe(invite);
  });

  it("e-mail link sign-in of an onboarded person retries too", async () => {
    verifyOtpMock.mockResolvedValue({ error: null });
    getUserMock.mockResolvedValue({ data: { user: { id: "u-back", created_at: "2026-11-10T10:30:00Z" } } });
    profile("2025-01-01T00:00:00Z");
    await POST(buildPost(`token_hash=${HASH}&type=magiclink`), {
      params: Promise.resolve({ locale: "en" }),
    });
    expect(retryMock).toHaveBeenCalledTimes(1);
  });

  it("a failing retry never blocks the sign-in", async () => {
    exchangeMock.mockResolvedValue({ error: null });
    getUserMock.mockResolvedValue({ data: { user: { id: "u-back" } } });
    profile("2025-01-01T00:00:00Z");
    retryMock.mockResolvedValueOnce({ kind: "failed", reason: "email_unverified" } as never);
    const res = await GET(buildRequest("code=OAUTHCODE&next=%2Fen%2Fdashboard"), {
      params: Promise.resolve({ locale: "en" }),
    });
    expect(new URL(res.headers.get("location")!).pathname).toBe("/en/dashboard");
  });
});

/** Owner decision 2026-12-01: clicking the SIGNUP CONFIRMATION link proves the
 *  mailbox. The callback records it through the existing confirm_my_email_v1
 *  door (which itself requires the signed amr 'email/signup'). */
describe("auth/callback route — signup confirmation records the mailbox proof", () => {
  it("token_hash signup confirmation calls confirm_my_email_v1 before routing", async () => {
    verifyOtpMock.mockResolvedValue({ error: null });
    getUserMock.mockResolvedValue({ data: { user: { id: "u-new" } } });
    profile(null);
    rpcMock.mockResolvedValue({ data: { outcome: "verified" }, error: null });
    const res = await POST(buildPost(`token_hash=${HASH}&type=signup`), {
      params: Promise.resolve({ locale: "en" }),
    });
    expect(rpcMock).toHaveBeenCalledWith("confirm_my_email_v1");
    expect(new URL(res.headers.get("location")!).pathname).toBe("/en/onboarding");
  });

  it("PKCE code return of the confirmation mail (flow=email_confirm) records it too", async () => {
    exchangeMock.mockResolvedValue({ error: null });
    getUserMock.mockResolvedValue({ data: { user: { id: "u-new" } } });
    profile(null);
    await GET(buildRequest("code=X&flow=email_confirm"), { params: Promise.resolve({ locale: "en" }) });
    expect(rpcMock).toHaveBeenCalledWith("confirm_my_email_v1");
  });

  it("an OAuth sign-in or a magic link is NOT a signup confirmation: nothing is recorded", async () => {
    exchangeMock.mockResolvedValue({ error: null });
    getUserMock.mockResolvedValue({ data: { user: { id: "u-g" } } });
    profile(null);
    await GET(buildRequest("code=OAUTHCODE"), { params: Promise.resolve({ locale: "en" }) });
    verifyOtpMock.mockResolvedValue({ error: null });
    await POST(buildPost(`token_hash=${HASH}&type=magiclink`), { params: Promise.resolve({ locale: "en" }) });
    expect(rpcMock).not.toHaveBeenCalled();
  });

  it("token_hash type=email (e-mail OTP link) asks the same door: it confirms an address too", async () => {
    verifyOtpMock.mockResolvedValue({ error: null });
    getUserMock.mockResolvedValue({ data: { user: { id: "u-new" } } });
    profile(null);
    rpcMock.mockResolvedValue({ data: { outcome: "verified" }, error: null });
    await POST(buildPost(`token_hash=${HASH}&type=email`), { params: Promise.resolve({ locale: "en" }) });
    expect(rpcMock).toHaveBeenCalledTimes(1);
    expect(rpcMock).toHaveBeenCalledWith("confirm_my_email_v1");
  });

  it("token_hash signup whose rt carries flow=email_confirm calls the door exactly once", async () => {
    verifyOtpMock.mockResolvedValue({ error: null });
    getUserMock.mockResolvedValue({ data: { user: { id: "u-new" } } });
    profile(null);
    rpcMock.mockResolvedValue({ data: { outcome: "verified" }, error: null });
    const rt = `${ORIGIN}/en/auth/callback?flow=email_confirm`;
    await POST(buildPost(`token_hash=${HASH}&type=signup&rt=${encodeURIComponent(rt)}`), {
      params: Promise.resolve({ locale: "lt" }),
    });
    expect(rpcMock).toHaveBeenCalledTimes(1);
    expect(rpcMock).toHaveBeenCalledWith("confirm_my_email_v1");
  });

  it.each(["invite", "email_change"] as const)(
    "token_hash type=%s without a proof flow records nothing",
    async (type) => {
      verifyOtpMock.mockResolvedValue({ error: null });
      getUserMock.mockResolvedValue({ data: { user: { id: "u-x" } } });
      profile("2025-01-01T00:00:00Z");
      await POST(buildPost(`token_hash=${HASH}&type=${type}`), { params: Promise.resolve({ locale: "en" }) });
      expect(rpcMock).not.toHaveBeenCalled();
    },
  );

  it("a failing proof write never blocks the confirmation", async () => {
    verifyOtpMock.mockResolvedValue({ error: null });
    getUserMock.mockResolvedValue({ data: { user: { id: "u-new" } } });
    profile(null);
    rpcMock.mockRejectedValue(new Error("down"));
    const res = await POST(buildPost(`token_hash=${HASH}&type=signup`), {
      params: Promise.resolve({ locale: "en" }),
    });
    expect(new URL(res.headers.get("location")!).pathname).toBe("/en/onboarding");
  });
});

/** token_hash e-mail templates (owner item 8 after #3997): every Supabase
 *  auth mail links to THIS callback with `token_hash` + `type`, so each link
 *  works in any browser — no PKCE verifier involved. */
describe("auth/callback route — token_hash links for every auth mail type", () => {
  const L = { params: Promise.resolve({ locale: "lt" }) };
  const signedIn = (onboardedAt: string | null = "2025-01-01T00:00:00Z") => {
    verifyOtpMock.mockResolvedValue({ error: null });
    getUserMock.mockResolvedValue({ data: { user: { id: "u1" } } });
    profile(onboardedAt);
  };

  it.each(["signup", "invite", "magiclink", "email", "email_change"] as const)(
    "type=%s is verified with exactly that type and never touches the PKCE exchange",
    async (type) => {
      signedIn();
      const res = await POST(buildPost(`token_hash=${HASH}&type=${type}`), L);
      expect(verifyOtpMock).toHaveBeenCalledWith({ token_hash: HASH, type });
      expect(exchangeMock).not.toHaveBeenCalled();
      expect(res.headers.get("location")).toBe(`${ORIGIN}/lt/dashboard`);
    },
  );

  it("invite of a new person lands on onboarding (no password yet, no profile)", async () => {
    signedIn(null);
    const res = await POST(buildPost(`token_hash=${HASH}&type=invite`), L);
    expect(new URL(res.headers.get("location")!).pathname).toBe("/lt/onboarding");
  });

  it("type=recovery verifies, then lands on the reset form in the rt locale — never onboarding, dashboard or next", async () => {
    signedIn(null);
    const rt = `${ORIGIN}/en/auth/reset-password`;
    const res = await POST(
      buildPost(`token_hash=${HASH}&type=recovery&next=%2Fen%2Fdashboard&rt=${encodeURIComponent(rt)}`),
      L,
    );
    expect(verifyOtpMock).toHaveBeenCalledWith({ token_hash: HASH, type: "recovery" });
    expect(res.headers.get("location")).toBe(`${ORIGIN}/en/auth/reset-password`);
    expect(res.headers.get("location")).not.toContain(HASH);
    expect(fromMock).not.toHaveBeenCalled();
    expect(rpcMock).not.toHaveBeenCalled();
    expect(retryMock).not.toHaveBeenCalled();
  });

  it("recovery with no / a foreign rt falls back to the URL locale", async () => {
    signedIn();
    const res = await POST(
      buildPost(`token_hash=${HASH}&type=recovery&rt=${encodeURIComponent("https://evil.example/en/auth/reset-password")}`),
      L,
    );
    expect(res.headers.get("location")).toBe(`${ORIGIN}/lt/auth/reset-password`);
  });

  it("an expired / used recovery link → forgot-password with the expired notice, never the signup resend flow", async () => {
    verifyOtpMock.mockResolvedValue({ error: { name: "AuthApiError", code: "otp_expired", status: 403 } });
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const rt = `${ORIGIN}/en/auth/reset-password`;
    const res = await POST(buildPost(`token_hash=${HASH}&type=recovery&rt=${encodeURIComponent(rt)}`), L);
    const loc = new URL(res.headers.get("location") ?? "");
    expect(loc.origin).toBe(ORIGIN);
    expect(loc.pathname).toBe("/en/auth/forgot-password");
    expect(loc.searchParams.get("error")).toBe("link_expired");
    expect(loc.toString()).not.toContain("/auth/login");
    expect(loc.toString()).not.toContain(HASH);
    expect(getUserMock).not.toHaveBeenCalled();
    errorSpy.mockRestore();
  });

  it.each(["signup", "invite", "magiclink", "email_change"] as const)(
    "an invalid %s token → link_expired, no session read",
    async (type) => {
      verifyOtpMock.mockResolvedValue({ error: { name: "AuthApiError", code: "otp_expired", status: 403 } });
      const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      const res = await POST(buildPost(`token_hash=${HASH}&type=${type}`), L);
      expect(res.headers.get("location") ?? "").toContain("error=link_expired");
      expect(getUserMock).not.toHaveBeenCalled();
      errorSpy.mockRestore();
    },
  );

  it("a token_hash without type, a type without token_hash, or a malformed hash is never sent to verifyOtp", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    for (const qs of [`token_hash=${HASH}`, "type=recovery", "token_hash=short&type=signup", `token_hash=${HASH}%3Cx%3E&type=signup`]) {
      const res = await GET(buildRequest(qs), L);
      expect(res.headers.get("location") ?? "").toContain("error=missing_code");
    }
    expect(verifyOtpMock).not.toHaveBeenCalled();
    errorSpy.mockRestore();
  });

  it("open redirect: a hostile next never leaves the origin and never reaches an auth page", async () => {
    for (const next of ["https://evil.example/x", "//evil.example/x", "/\\evil.example", "/lt/auth/login?next=%2F%2Fevil.example", "javascript:alert(1)"]) {
      signedIn();
      const res = await POST(buildPost(`token_hash=${HASH}&type=magiclink&next=${encodeURIComponent(next)}`), L);
      const loc = new URL(res.headers.get("location")!);
      expect(loc.origin).toBe(ORIGIN);
      expect(loc.pathname).toBe("/lt/dashboard");
    }
  });

  it("rt carrying flow=verify_email (template encodes RedirectTo) runs the mailbox proof", async () => {
    signedIn();
    rpcMock.mockResolvedValue({ data: { outcome: "verified" }, error: null });
    const rt = `${ORIGIN}/en/auth/callback?flow=verify_email&next=%2Fen%2Finvite%2Ftok`;
    const res = await POST(buildPost(`token_hash=${HASH}&type=magiclink&rt=${encodeURIComponent(rt)}`), L);
    expect(rpcMock).toHaveBeenCalledWith("confirm_my_email_v1");
    const loc = new URL(res.headers.get("location")!);
    expect(loc.pathname).toBe("/en/invite/tok");
    expect(loc.searchParams.get("email_verify")).toBe("ok");
  });

  it("rt inserted RAW by the template (its own & splits into top-level params) still works", async () => {
    signedIn();
    rpcMock.mockResolvedValue({ data: { outcome: "verified" }, error: null });
    const raw = `token_hash=${HASH}&type=magiclink&rt=${ORIGIN}/en/auth/callback?flow=verify_email&next=%2Fen%2Finvite%2Ftok`;
    const res = await POST(buildPost(raw), L);
    expect(rpcMock).toHaveBeenCalledWith("confirm_my_email_v1");
    const loc = new URL(res.headers.get("location")!);
    expect(loc.pathname).toBe("/en/invite/tok");
    expect(loc.searchParams.get("email_verify")).toBe("ok");
  });

  it("a foreign rt cannot switch on a flow", async () => {
    signedIn();
    const rt = "https://evil.example/en/auth/callback?flow=verify_email";
    await POST(buildPost(`token_hash=${HASH}&type=magiclink&rt=${encodeURIComponent(rt)}`), L);
    expect(rpcMock).not.toHaveBeenCalled();
  });
});
/** Review 2026-12-04 (Codex P2): mail scanners and link previewers PREFETCH a
 *  mailed GET link. A one-time token must never be spent by a GET: the GET
 *  only hands over to /auth/confirm, whose button POSTs the params back. */
describe("auth/callback route — GET never consumes a token_hash (scanner prefetch)", () => {
  const L = { params: Promise.resolve({ locale: "lt" }) };

  it.each(["signup", "recovery", "magiclink", "email", "invite", "email_change"] as const)(
    "GET with type=%s → 303 to the confirm page (in the rt locale) with the query unchanged; verifyOtp is never called",
    async (type) => {
      const rt = `${ORIGIN}/en/auth/callback?flow=email_confirm&next=%2Fen%2Finvite%2Ftok`;
      const qs = `token_hash=${HASH}&type=${type}&rt=${encodeURIComponent(rt)}`;
      const res = await GET(buildRequest(qs), L);
      expect(res.status).toBe(303);
      expect(res.headers.get("location")).toBe(`${ORIGIN}/en/auth/confirm?${qs}`);
      expect(verifyOtpMock).not.toHaveBeenCalled();
      expect(exchangeMock).not.toHaveBeenCalled();
      expect(getUserMock).not.toHaveBeenCalled();
      expect(rpcMock).not.toHaveBeenCalled();
    },
  );

  it("GET without rt, or with a foreign rt, keeps the URL locale", async () => {
    const plain = `token_hash=${HASH}&type=signup`;
    expect((await GET(buildRequest(plain), L)).headers.get("location")).toBe(`${ORIGIN}/lt/auth/confirm?${plain}`);
    const foreign = `token_hash=${HASH}&type=signup&rt=${encodeURIComponent("https://evil.example/en/x")}`;
    expect((await GET(buildRequest(foreign), L)).headers.get("location")).toBe(`${ORIGIN}/lt/auth/confirm?${foreign}`);
    expect(verifyOtpMock).not.toHaveBeenCalled();
  });

  it("POST from the confirm page verifies the token and answers 303 (the browser follows with GET)", async () => {
    verifyOtpMock.mockResolvedValue({ error: null });
    getUserMock.mockResolvedValue({ data: { user: { id: "u1" } } });
    profile("2025-01-01T00:00:00Z");
    const res = await POST(buildPost(`token_hash=${HASH}&type=magiclink`), L);
    expect(verifyOtpMock).toHaveBeenCalledTimes(1);
    expect(verifyOtpMock).toHaveBeenCalledWith({ token_hash: HASH, type: "magiclink" });
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(`${ORIGIN}/lt/dashboard`);
  });

  it("an error outcome of the POST is a 303 too", async () => {
    verifyOtpMock.mockResolvedValue({ error: { name: "AuthApiError", code: "otp_expired", status: 403 } });
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await POST(buildPost(`token_hash=${HASH}&type=signup`), L);
    expect(res.status).toBe(303);
    expect(res.headers.get("location") ?? "").toContain("error=link_expired");
    errorSpy.mockRestore();
  });

  it("a cross-origin POST (login CSRF) is refused before any verification", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const foreign = await POST(buildPost(`token_hash=${HASH}&type=signup`, "https://evil.example"), L);
    expect(foreign.status).toBe(303);
    expect(foreign.headers.get("location") ?? "").toContain("/lt/auth/login?error=callback");
    const noOrigin = await POST(buildPost(`token_hash=${HASH}&type=signup`, null), L);
    expect(noOrigin.headers.get("location") ?? "").toContain("error=callback");
    expect(verifyOtpMock).not.toHaveBeenCalled();
    warnSpy.mockRestore();
  });

  it("Origin: null with Sec-Fetch-Site same-origin is accepted", async () => {
    verifyOtpMock.mockResolvedValue({ error: null });
    getUserMock.mockResolvedValue({ data: { user: { id: "u1" } } });
    profile("2025-01-01T00:00:00Z");
    const req = new Request(`${ORIGIN}/lt/auth/callback`, {
      method: "POST",
      headers: {
        origin: "null",
        "sec-fetch-site": "same-origin",
        "content-type": "application/x-www-form-urlencoded",
      },
      body: `token_hash=${HASH}&type=signup`,
    });
    await POST(req, L);
    expect(verifyOtpMock).toHaveBeenCalledTimes(1);
  });

  it("the POST is the token_hash door only: a code, a provider error or a malformed hash never runs", async () => {
    const res = await POST(buildPost("code=OAUTHCODE"), L);
    expect(res.headers.get("location") ?? "").toContain("error=missing_code");
    const res2 = await POST(buildPost(`token_hash=short&type=signup&code=X`), L);
    expect(res2.headers.get("location") ?? "").toContain("error=missing_code");
    expect(exchangeMock).not.toHaveBeenCalled();
    expect(verifyOtpMock).not.toHaveBeenCalled();
    verifyOtpMock.mockResolvedValue({ error: null });
    getUserMock.mockResolvedValue({ data: { user: { id: "u1" } } });
    profile("2025-01-01T00:00:00Z");
    await POST(buildPost(`token_hash=${HASH}&type=signup&code=X&error=access_denied`), L);
    expect(exchangeMock).not.toHaveBeenCalled();
    expect(verifyOtpMock).toHaveBeenCalledTimes(1);
  });
});

/** Review 2026-12-04 (Codex P2): a rate-limited verification is not an
 *  expired link. GoTrue refused before reading the token, which stays valid. */
describe("auth/callback route — a rate-limited verifyOtp goes back to the confirm page", () => {
  const L = { params: Promise.resolve({ locale: "lt" }) };

  it.each(["recovery", "signup", "magiclink"] as const)(
    "type=%s + 429 → 303 to the confirm page (rt locale, same params) with error=rate_limited",
    async (type) => {
      verifyOtpMock.mockResolvedValue({
        error: { name: "AuthApiError", code: "over_request_rate_limit", status: 429 },
      });
      const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      const rt = `${ORIGIN}/en/auth/reset-password`;
      const res = await POST(buildPost(`token_hash=${HASH}&type=${type}&rt=${encodeURIComponent(rt)}`), L);
      expect(res.status).toBe(303);
      const loc = new URL(res.headers.get("location") ?? "");
      expect(loc.origin).toBe(ORIGIN);
      expect(loc.pathname).toBe("/en/auth/confirm");
      expect(loc.searchParams.get("error")).toBe("rate_limited");
      expect(loc.searchParams.get("token_hash")).toBe(HASH);
      expect(loc.searchParams.get("type")).toBe(type);
      expect(loc.searchParams.get("rt")).toBe(rt);
      expect(getUserMock).not.toHaveBeenCalled();
      errorSpy.mockRestore();
    },
  );

  it("a status-less over_request_rate_limit code is a rate limit too; an expired recovery link still is not", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    verifyOtpMock.mockResolvedValue({ error: { name: "AuthApiError", code: "over_request_rate_limit" } });
    const limited = await POST(buildPost(`token_hash=${HASH}&type=recovery`), L);
    expect(new URL(limited.headers.get("location") ?? "").pathname).toBe("/lt/auth/confirm");
    verifyOtpMock.mockResolvedValue({ error: { name: "AuthApiError", code: "otp_expired", status: 403 } });
    const expired = await POST(buildPost(`token_hash=${HASH}&type=recovery`), L);
    const loc = new URL(expired.headers.get("location") ?? "");
    expect(loc.pathname).toBe("/lt/auth/forgot-password");
    expect(loc.searchParams.get("error")).toBe("link_expired");
    errorSpy.mockRestore();
  });
});

/** Review 2026-12-04: Safari < 16.4 sends `Origin: null` (the confirm page's
 *  no-referrer policy) and no Sec-Fetch-Site. The double-submit token from
 *  lib/auth/confirm-csrf.ts is the third, independent acceptance path. */
describe("auth/callback route — the confirm page's double-submit token", () => {
  const L = { params: Promise.resolve({ locale: "lt" }) };
  const TOKEN = "a1".repeat(32);
  const OTHER = "b2".repeat(32);

  function safariPost(body: string, cookieToken: string | null, origin: string | null = "null"): Request {
    const headers: Record<string, string> = { "content-type": "application/x-www-form-urlencoded" };
    if (origin) headers.origin = origin;
    if (cookieToken !== null) headers.cookie = `NEXT_LOCALE=lt; __Host-lm-auth-confirm=${cookieToken}`;
    return new Request(`${ORIGIN}/lt/auth/callback`, { method: "POST", headers, body });
  }

  function clearsCookie(res: Response): boolean {
    return (res.headers.get("set-cookie") ?? "")
      .split(/,(?=\s*[^;=]+=)/)
      .some((c) => /^\s*__Host-lm-auth-confirm=;/.test(c) && /Max-Age=0/i.test(c) && /HttpOnly/i.test(c));
  }

  it("Origin: null, no Sec-Fetch-Site, cookie == field → accepted; the token is spent and never forwarded", async () => {
    verifyOtpMock.mockResolvedValue({ error: null });
    getUserMock.mockResolvedValue({ data: { user: { id: "u1" } } });
    profile("2025-01-01T00:00:00Z");
    const res = await POST(safariPost(`token_hash=${HASH}&type=signup&csrf=${TOKEN}`, TOKEN), L);
    expect(verifyOtpMock).toHaveBeenCalledTimes(1);
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(`${ORIGIN}/lt/dashboard`);
    expect(clearsCookie(res)).toBe(true);
  });

  it("the token never rides into the rate-limited redirect back to the confirm page", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    verifyOtpMock.mockResolvedValue({ error: { name: "AuthApiError", code: "over_request_rate_limit", status: 429 } });
    const res = await POST(safariPost(`token_hash=${HASH}&type=signup&csrf=${TOKEN}`, TOKEN), L);
    const loc = new URL(res.headers.get("location") ?? "");
    expect(loc.pathname).toBe("/lt/auth/confirm");
    expect(loc.searchParams.has("csrf")).toBe(false);
    expect(clearsCookie(res)).toBe(true);
    errorSpy.mockRestore();
  });

  it.each([
    ["a different token", `csrf=${OTHER}`, TOKEN],
    ["no cookie", `csrf=${TOKEN}`, null],
    ["no field", "", TOKEN],
    ["an empty pair", "csrf=", ""],
    ["a malformed pair", "csrf=abc", "abc"],
  ])("Origin: null without Sec-Fetch-Site and %s → refused before any verification", async (_label, extra, cookie) => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const body = `token_hash=${HASH}&type=signup${extra ? `&${extra}` : ""}`;
    const res = await POST(safariPost(body, cookie), L);
    expect(res.status).toBe(303);
    expect(res.headers.get("location") ?? "").toContain("/lt/auth/login?error=callback");
    expect(verifyOtpMock).not.toHaveBeenCalled();
    expect(clearsCookie(res)).toBe(true);
    warnSpy.mockRestore();
  });

  it("a foreign Origin is refused even with a matching pair", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const res = await POST(safariPost(`token_hash=${HASH}&type=signup&csrf=${TOKEN}`, TOKEN, "https://evil.example"), L);
    expect(res.headers.get("location") ?? "").toContain("error=callback");
    expect(verifyOtpMock).not.toHaveBeenCalled();
    warnSpy.mockRestore();
  });

  it("the Origin and Sec-Fetch-Site paths still need no token, and still clear the cookie", async () => {
    verifyOtpMock.mockResolvedValue({ error: null });
    getUserMock.mockResolvedValue({ data: { user: { id: "u1" } } });
    profile("2025-01-01T00:00:00Z");
    const res = await POST(buildPost(`token_hash=${HASH}&type=signup`), L);
    expect(verifyOtpMock).toHaveBeenCalledTimes(1);
    expect(clearsCookie(res)).toBe(true);
  });
});
