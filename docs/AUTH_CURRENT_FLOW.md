# Authentication — current implementation (2026-12-27)

This document describes the current code, not a deployment checklist or a claim that every production path has been exercised. The historical magic-link-only setup instructions in `docs/AUTH_SETUP.md` describe an earlier implementation; do not follow them as the current login procedure.

## Entry points and request flow

- `apps/web/components/app/login-form.tsx` signs in with `supabase.auth.signInWithPassword({ email, password })` or an enabled social OAuth provider. Passwordless magic-link **login** was removed in the M1 refactor. The signup flow still uses email **confirmation**, which is different from magic-link login.
- `apps/web/app/[locale]/auth/signup/page.tsx` renders the signup form and obtains provider availability server-side from `apps/web/lib/auth/enabled-providers.ts`. Unavailable providers are not advertised. Provider settings are cached for 300 seconds.
- `apps/web/app/[locale]/auth/callback/route.ts` handles OAuth PKCE `code` exchange and email-confirmation `token_hash` verification. It establishes a session and redirects to a validated local `next` destination, onboarding, or dashboard. Recovery and confirmation have distinct handling; a link scanner must not consume a recovery token merely by issuing GET.
- `apps/web/lib/auth/redirect.ts` validates return paths. Do not construct redirects from arbitrary user-provided URLs.
- `apps/web/lib/auth/actions.ts` completes person-first onboarding and records participation modes separately from organization permission roles.

## Sessions and credentials

- Browser: `apps/web/lib/supabase/client.ts` uses `createBrowserClient` from `@supabase/ssr` with the public anon key. It is not a service-role client.
- Server: `apps/web/lib/supabase/server.ts` uses `createServerClient` with request cookies and the anon key. `auth.getUser()` validates the user against Supabase Auth; request-scoped memoization is invalidated on auth state changes. User-scoped database access remains subject to RLS.
- API bearer clients are a separate path: `apps/web/lib/api/bearer-caller-scope.ts` is entered only after external API identity resolution. Do not treat a bearer token as an organization permission by itself.
- Mobile: `apps/mobile/src/secure-session-store.ts` stores persistent credentials in `expo-secure-store` (iOS Keychain / Android secure storage), not AsyncStorage. The web development preview uses memory-only storage.
- Configuration: `.env.example` and `README.md` document the required keys. Never commit passwords, refresh/access tokens, service-role keys, or production secrets. The README locates production server secrets outside the repository.

## Authorization is not login

- `apps/web/lib/auth/require-role.ts` checks the verified user and held `profile_roles`, and can derive company-space access from the **active** organization membership. Membership in another organization does not open the active one.
- Organization membership, actor type, participation mode, and plan entitlement are separate concepts. A signed-in session alone does not grant organization access; server-side checks and PostgreSQL RLS remain mandatory.
- A failed role read is an error, **not** evidence that the user lacks a role. Do not silently downgrade an unavailable authorization result into a denial explanation or a grant.

## Verification boundaries

These file-level observations do not establish production verification. Before marking a register row `LIVE_VERIFIED`, record actual production evidence for: password login, OAuth and cross-device email confirmation, expiry/refresh, logout and revocation, invitation handoff, role switching, active-organization isolation, and mobile credential recovery. Green CI alone is `PASS_CI_ONLY` under `docs/program/FUNCTION_REGISTER.md`.

## Historical setup reference

`docs/AUTH_SETUP.md` is retained for migration history, but its magic-link login template, old Vercel site URL, manual admin bootstrap and old locale list are **not** authoritative current deployment instructions. Use `README.md`, the current auth code, and approved deployment documentation for current configuration.
