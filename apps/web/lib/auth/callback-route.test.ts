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
import { confirmFormFields } from "@/lib/auth/email-confirm";
import { buildVerifyEmailRedirectTo } from "@/lib/auth/email-verification";

const ORIGIN = "https://labourmarket.ai";

function buildRequest(qs: string): Request {
  return new Request(`${ORIGIN}/lt/auth/callback?${qs}`);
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
    const res = await GET(
      buildRequest(`token_hash=${HASH}&type=signup&next=${encodeURIComponent(next)}`),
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

    const res = await GET(
      buildRequest(`token_hash=${HASH}&type=signup&next=%2Flt%2Fdashboard`),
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
    const res = await GET(buildRequest(`token_hash=${HASH}&type=sms`), {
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
    const res = await GET(
      buildRequest(`token_hash=${HASH}&type=signup&rt=${encodeURIComponent(rt)}`),
      { params: Promise.resolve({ locale: "lt" }) },
    );
    expect(res.headers.get("location")).toBe(`${ORIGIN}/en/dashboard/journal`);

    const foreign = `https://evil.example/en/auth/callback?next=%2Fen%2Fdashboard%2Fjournal`;
    const res2 = await GET(
      buildRequest(`token_hash=${HASH}&type=signup&rt=${encodeURIComponent(foreign)}`),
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
    const res = await GET(proxied(`/lt/auth/callback?token_hash=${HASH}&type=signup&rt=${encodeURIComponent(rt)}`), {
      params: Promise.resolve({ locale: "lt" }),
    });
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
    const res = await GET(
      buildRequest(`token_hash=${HASH}&type=signup&flow=email_confirm&next=${encodeURIComponent(invite)}`),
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
    // The link travels too: a sign-in from a link considers only that link (review round 3).
    expect(retryMock.mock.calls[0]).toEqual(["en", "2026-11-10T10:30:00Z", invite]);
    expect(new URL(res.headers.get("location")!).pathname).toBe(invite);
  });

  it("e-mail link sign-in of an onboarded person retries too", async () => {
    verifyOtpMock.mockResolvedValue({ error: null });
    getUserMock.mockResolvedValue({ data: { user: { id: "u-back", created_at: "2026-11-10T10:30:00Z" } } });
    profile("2025-01-01T00:00:00Z");
    // magiclink is recovery-compatible: only the confirm-form POST verifies it.
    await POST(new Request(`${ORIGIN}/en/auth/callback`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", origin: ORIGIN },
      body: `token_hash=${HASH}&type=magiclink`,
    }), { params: Promise.resolve({ locale: "en" }) });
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
    const res = await GET(buildRequest(`token_hash=${HASH}&type=signup`), {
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
    await POST(new Request(`${ORIGIN}/en/auth/callback`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", origin: ORIGIN },
      body: `token_hash=${HASH}&type=magiclink`,
    }), { params: Promise.resolve({ locale: "en" }) });
    expect(rpcMock).not.toHaveBeenCalled();
  });

  it("a Google exchange asks the database about a live referral without asserting email proof", async () => {
    exchangeMock.mockResolvedValue({ error: null });
    getUserMock.mockResolvedValue({ data: { user: { id: "u-google", identities: [{ provider: "google" }] } } });
    profile(null);
    rpcMock.mockRejectedValueOnce(new Error("unavailable"));
    const res = await GET(buildRequest("code=PROVIDER"), { params: Promise.resolve({ locale: "en" }) });
    expect(rpcMock).toHaveBeenCalledExactlyOnceWith("confirm_my_email_v1", { p_invitation_google: true });
    expect(new URL(res.headers.get("location")!).pathname).toBe("/en/onboarding");
  });

  it("a failing proof write never blocks the confirmation", async () => {
    verifyOtpMock.mockResolvedValue({ error: null });
    getUserMock.mockResolvedValue({ data: { user: { id: "u-new" } } });
    profile(null);
    rpcMock.mockRejectedValue(new Error("down"));
    const res = await GET(buildRequest(`token_hash=${HASH}&type=signup`), {
      params: Promise.resolve({ locale: "en" }),
    });
    expect(new URL(res.headers.get("location")!).pathname).toBe("/en/onboarding");
  });
});

describe("password recovery token hashes", () => {
  const fields = `token_hash=${HASH}&type=recovery`;
  const csrf = "ab".repeat(32);
  const params = (locale = "lt") => ({ params: Promise.resolve({ locale }) });
  const post = (body = fields, headers: Record<string, string> = { origin: ORIGIN }, locale = "lt") =>
    POST(new Request(`${ORIGIN}/${locale}/auth/callback`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", ...headers },
      body,
    }), params(locale));

  function expectNoSignInWork() {
    for (const mock of [getUserMock, getSessionMock, rpcMock, exchangeMock, fromMock, retryMock]) {
      expect(mock).not.toHaveBeenCalled();
    }
  }

  it.each([
    [`${ORIGIN}/en/auth/reset-password?next=/en/onboarding`, "en"],
    ["https://elsewhere.example/en/auth/reset-password", "lt"],
    [`${ORIGIN}/unknown/auth/reset-password`, "lt"],
    ["bad hint", "lt"],
  ])("a scanner GET spends nothing and takes only the trusted locale from %s", async (rt, locale) => {
    const res = await GET(buildRequest(`${fields}&next=/lt/signup&flow=email_confirm&rt=${encodeURIComponent(rt)}`), params());
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(`${ORIGIN}/${locale}/auth/forgot-password?${fields}`);
    expect(res.headers.get("cache-control")).toContain("no-store");
    expect(res.headers.get("referrer-policy")).toBe("no-referrer");
    expect(verifyOtpMock).not.toHaveBeenCalled();
    expectNoSignInWork();
  });

  it("the automatic HEAD handler uses the same scanner-safe GET path", async () => {
    const request = new Request(buildRequest(fields), { method: "HEAD" });
    const res = await GET(request, params());
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(`${ORIGIN}/lt/auth/forgot-password?${fields}`);
    expect(verifyOtpMock).not.toHaveBeenCalled();
    expectNoSignInWork();
  });

  it("verifies just this recovery token and opens the localized, clean reset form", async () => {
    verifyOtpMock.mockResolvedValue({ data: { session: { user: { id: "recovery" } } }, error: null });
    const res = await post(`${fields}&next=/lt/signup&flow=verify_email&rt=/lt`, { origin: ORIGIN }, "en");
    expect(verifyOtpMock).toHaveBeenCalledExactlyOnceWith({ token_hash: HASH, type: "recovery" });
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(`${ORIGIN}/en/auth/reset-password`);
    expect(res.headers.get("set-cookie")).toMatch(/__Host-lm-auth-confirm=;.*Max-Age=0/i);
    expectNoSignInWork();
  });

  it("an expired or already used link offers a new recovery mail, even with another session", async () => {
    getSessionMock.mockResolvedValue({ data: { session: { user: { id: "other" } } } });
    verifyOtpMock.mockResolvedValue({ error: { status: 403, code: "otp_expired" } });
    const res = await post(`${fields}&next=/lt/signup&flow=email_confirm`);
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(`${ORIGIN}/lt/auth/forgot-password?error=link_expired`);
    expectNoSignInWork();
  });

  it.each([
    [{ status: 429 }, "rate_limited"],
    [{ code: "over_request_rate_limit" }, "rate_limited"],
    [{ status: 503 }, "retry"],
    [null, "retry"],
  ] as const)("error %j or a missing fresh session never grants recovery", async (error, notice) => {
    verifyOtpMock.mockResolvedValue({ data: { session: null }, error });
    const res = await post(`${fields}&next=/lt/signup&csrf=${csrf}`);
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(`${ORIGIN}/lt/auth/forgot-password?${fields}&error=${notice}`);
    expectNoSignInWork();
  });

  it("a transport failure allows a deliberate retry without spending a fallback session", async () => {
    verifyOtpMock.mockRejectedValue(new Error("offline"));
    const res = await post();
    expect(res.headers.get("location")).toBe(`${ORIGIN}/lt/auth/forgot-password?${fields}&error=retry`);
    expectNoSignInWork();
  });

  it.each([`${fields}&code=ignored`, `type=signup&token_hash=${HASH}`, "type=recovery&token_hash=short", `${fields}&type=signup`, `${fields}&token_hash=${HASH}`])(
    "refuses non-recovery, malformed or ambiguous forms (%s)", async (body) => {
      const res = await post(body);
      expect(res.headers.get("location")).toBe(`${ORIGIN}/lt/auth/forgot-password?error=link_expired`);
      expect(verifyOtpMock).not.toHaveBeenCalled();
      expectNoSignInWork();
    },
  );

  it.each(["type=recovery&token_hash=bad", "type=recovery", fields, `${fields}&type=signup`])(
    "a malformed or mixed recovery GET cannot use an unrelated code or next (%s)", async (query) => {
      getSessionMock.mockResolvedValue({ data: { session: { user: { id: "other" } } } });
      const res = await GET(buildRequest(`${query}&code=ignored&next=/lt/signup`), params());
      expect(res.headers.get("location")).toBe(`${ORIGIN}/lt/auth/forgot-password?error=link_expired`);
      expect(verifyOtpMock).not.toHaveBeenCalled();
      expectNoSignInWork();
    },
  );

  it.each<Record<string, string>>([
    { origin: "null", "sec-fetch-site": "same-origin" },
    { origin: "null", cookie: `__Host-lm-auth-confirm=${csrf}` },
  ])("supports a no-referrer POST with same-origin evidence", async (headers) => {
    verifyOtpMock.mockResolvedValue({ data: { session: { user: { id: "recovery" } } }, error: null });
    const res = await post(`${fields}&csrf=${csrf}`, headers);
    expect(res.headers.get("location")).toBe(`${ORIGIN}/lt/auth/reset-password`);
    expectNoSignInWork();
  });

  it.each<Record<string, string>>([
    { origin: "null" },
    { origin: "null", cookie: `__Host-lm-auth-confirm=${"cd".repeat(32)}` },
    { origin: "https://elsewhere.example", cookie: `__Host-lm-auth-confirm=${csrf}` },
  ])("refuses a foreign origin or a missing or mismatched pair", async (headers) => {
    const res = await post(`${fields}&csrf=${csrf}`, headers);
    expect(res.headers.get("location")).toBe(`${ORIGIN}/lt/auth/login?error=callback`);
    expect(res.headers.get("set-cookie")).toMatch(/__Host-lm-auth-confirm=;.*Max-Age=0/i);
    expect(verifyOtpMock).not.toHaveBeenCalled();
    expectNoSignInWork();
  });
});

/** Codex P2 (PR #4007): GoTrue verifies a RECOVERY token under `magiclink`
 *  and `email` too, so neither is ever verified on GET. Both get the same
 *  confirm form; only its same-origin POST spends the token. */
describe("recovery-compatible magiclink / email token hashes", () => {
  const csrf = "ab".repeat(32);
  const params = (locale = "lt") => ({ params: Promise.resolve({ locale }) });
  const post = (body: string, headers: Record<string, string> = { origin: ORIGIN }, locale = "lt") =>
    POST(new Request(`${ORIGIN}/${locale}/auth/callback`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", ...headers },
      body,
    }), params(locale));

  function expectNoSignInWork() {
    for (const mock of [verifyOtpMock, getUserMock, getSessionMock, rpcMock, exchangeMock, fromMock, retryMock]) {
      expect(mock).not.toHaveBeenCalled();
    }
  }

  it.each(["magiclink", "email"])("a GET with type=%s renders the confirm form and spends nothing", async (type) => {
    const res = await GET(buildRequest(`token_hash=${HASH}&type=${type}`), params());
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(`${ORIGIN}/lt/auth/forgot-password?token_hash=${HASH}&type=${type}`);
    expect(res.headers.get("cache-control")).toContain("no-store");
    expect(res.headers.get("referrer-policy")).toBe("no-referrer");
    expectNoSignInWork();
  });

  it("a recovery link relabelled type=magiclink keeps next + flow, never rt, and spends nothing", async () => {
    const rt = `${ORIGIN}/en/auth/callback?next=%2Fen%2Fjobs`;
    const res = await GET(
      buildRequest(`token_hash=${HASH}&type=magiclink&flow=verify_email&rt=${encodeURIComponent(rt)}`),
      params(),
    );
    const loc = new URL(res.headers.get("location")!);
    expect(loc.pathname).toBe("/en/auth/forgot-password");
    expect([...loc.searchParams]).toEqual([
      ["token_hash", HASH], ["type", "magiclink"], ["next", "/en/jobs"], ["flow", "verify_email"],
    ]);
    expectNoSignInWork();
  });

  it.each([
    `token_hash=${HASH}&type=magiclink&type=signup`,
    `token_hash=${HASH}&type=signup&type=email`,
    `token_hash=${HASH}&token_hash=${HASH}&type=email`,
    "token_hash=short&type=magiclink",
    `token_hash=${HASH}&type=magiclink&code=ignored`,
    `token_hash=${HASH}&type=email&error=access_denied`,
  ])("a malformed, mixed or error-carrying GET never verifies (%s)", async (query) => {
    getSessionMock.mockResolvedValue({ data: { session: { user: { id: "other" } } } });
    const res = await GET(buildRequest(query), params());
    expect(res.status).toBe(303);
    expect(new URL(res.headers.get("location")!).pathname).toBe("/lt/auth/login");
    expect(new URL(res.headers.get("location")!).searchParams.get("error")).toBe("link_expired");
    expectNoSignInWork();
  });

  it.each(["magiclink", "email"] as const)("the same-origin POST verifies type=%s once and signs in with 303", async (type) => {
    verifyOtpMock.mockResolvedValue({ data: { session: { user: { id: "u" } } }, error: null });
    getUserMock.mockResolvedValue({ data: { user: { id: "u", created_at: "2026-11-10T10:30:00Z" } } });
    profile("2025-01-01T00:00:00Z");
    const res = await post(`token_hash=${HASH}&type=${type}&next=%2Flt%2Fjobs`);
    expect(verifyOtpMock).toHaveBeenCalledExactlyOnceWith({ token_hash: HASH, type });
    expect(res.status).toBe(303);
    expect(new URL(res.headers.get("location")!).pathname).toBe("/lt/jobs");
    expect(res.headers.get("set-cookie")).toMatch(/__Host-lm-auth-confirm=;.*Max-Age=0/i);
  });

  /** The documented *Magic Link* template (docs/human-gates/email-delivery-gate.md,
   *  Step 3): nothing but token_hash, type and rt at the top level. */
  const mailedLink = (rt: string) =>
    buildRequest(`token_hash=${HASH}&type=magiclink&rt=${encodeURIComponent(rt)}`);

  it("the REAL verify-email mail (flow only inside rt) ends in the mailbox proof", async () => {
    const opened = await GET(mailedLink(buildVerifyEmailRedirectTo(ORIGIN, "en", "/en/jobs")), params());
    const form = new URL(opened.headers.get("location")!);
    expect(form.pathname).toBe("/en/auth/forgot-password");
    expectNoSignInWork();
    // The page renders exactly these query fields as the form's hidden fields.
    expect(confirmFormFields(Object.fromEntries(form.searchParams))).toEqual([
      ["token_hash", HASH], ["type", "magiclink"], ["next", "/en/jobs"], ["flow", "verify_email"],
    ]);
    verifyOtpMock.mockResolvedValue({ data: { session: {} }, error: null });
    getUserMock.mockResolvedValue({ data: { user: { id: "u" } } });
    profile("2025-01-01T00:00:00Z");
    rpcMock.mockResolvedValue({ data: { outcome: "verified" }, error: null });
    const res = await post(form.searchParams.toString(), { origin: ORIGIN }, "en");
    expect(rpcMock).toHaveBeenCalledExactlyOnceWith("confirm_my_email_v1");
    const landed = new URL(res.headers.get("location")!);
    expect([landed.pathname, landed.searchParams.get("email_verify")]).toEqual(["/en/jobs", "ok"]);
  });

  it.each([
    ["a foreign origin", "https://elsewhere.example/en/auth/callback?flow=verify_email"],
    ["a look-alike host", `${ORIGIN}.elsewhere.example/en/auth/callback?flow=verify_email`],
    ["a flow outside the list", `${ORIGIN}/en/auth/callback?flow=admin`],
    ["a relative value", "/en/auth/callback?flow=verify_email"],
  ])("rt from %s carries no flow", async (_name, rt) => {
    const res = await GET(mailedLink(rt), params());
    expect(new URL(res.headers.get("location")!).searchParams.has("flow")).toBe(false);
    expectNoSignInWork();
  });

  it("flow=verify_email after the POST records the progressive mailbox proof", async () => {
    verifyOtpMock.mockResolvedValue({ data: { session: {} }, error: null });
    getUserMock.mockResolvedValue({ data: { user: { id: "u" } } });
    profile("2025-01-01T00:00:00Z");
    rpcMock.mockResolvedValue({ data: { outcome: "verified" }, error: null });
    const res = await post(`token_hash=${HASH}&type=magiclink&flow=verify_email`);
    expect(rpcMock).toHaveBeenCalledWith("confirm_my_email_v1");
    expect(new URL(res.headers.get("location")!).searchParams.get("email_verify")).toBe("ok");
  });

  it.each<Record<string, string>>([
    {},
    { origin: "null" },
    { origin: "https://elsewhere.example", cookie: `__Host-lm-auth-confirm=${csrf}` },
    { origin: "null", cookie: `__Host-lm-auth-confirm=${"cd".repeat(32)}` },
  ])("the POST still requires same-origin evidence or the one-time token (%j)", async (headers) => {
    const res = await post(`token_hash=${HASH}&type=magiclink&csrf=${csrf}`, headers);
    expect(res.headers.get("location")).toBe(`${ORIGIN}/lt/auth/login?error=callback`);
    expect(res.headers.get("set-cookie")).toMatch(/__Host-lm-auth-confirm=;.*Max-Age=0/i);
    expectNoSignInWork();
  });

  it("an Origin:null POST with the matching one-time token is accepted", async () => {
    verifyOtpMock.mockResolvedValue({ data: { session: {} }, error: null });
    getUserMock.mockResolvedValue({ data: { user: { id: "u" } } });
    profile(null);
    const res = await post(`token_hash=${HASH}&type=email&csrf=${csrf}`, {
      origin: "null", cookie: `__Host-lm-auth-confirm=${csrf}`,
    });
    expect(verifyOtpMock).toHaveBeenCalledExactlyOnceWith({ token_hash: HASH, type: "email" });
    expect(new URL(res.headers.get("location")!).pathname).toBe("/lt/onboarding");
  });

  it("an expired token goes to login link_expired; a rate limit returns to the form without csrf", async () => {
    verifyOtpMock.mockResolvedValueOnce({ data: { session: null }, error: { status: 403, code: "otp_expired" } });
    let res = await post(`token_hash=${HASH}&type=magiclink&next=%2Flt%2Fjobs`);
    expect(res.headers.get("location")).toBe(`${ORIGIN}/lt/auth/login?next=%2Flt%2Fjobs&error=link_expired`);
    verifyOtpMock.mockResolvedValueOnce({ data: { session: null }, error: { status: 429 } });
    res = await post(`token_hash=${HASH}&type=magiclink&csrf=${csrf}`);
    expect(res.headers.get("location")).toBe(
      `${ORIGIN}/lt/auth/forgot-password?token_hash=${HASH}&type=magiclink&error=rate_limited`,
    );
    expect(getUserMock).not.toHaveBeenCalled();
  });
});
