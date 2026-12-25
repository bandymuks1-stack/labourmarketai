/**
 * Types for the shared scoped-owner-waiver module.
 *
 * The RULES live once, in `owner-waivers.mjs`, because the CI gate is plain
 * ESM and cannot import TypeScript. This declaration file gives the vitest
 * guard real types over that same module — so there is one implementation and
 * still no `any` at the test boundary.
 */

export type WaivableAxiom = "A-01" | "A-09";
export type WaiverResolution = "E.7" | "B.6" | "W6-map-slice";

export type WaiverRejection =
  | "no-waiver"
  | "pr-not-covered"
  | "sha-not-covered"
  | "expired"
  | "axiom-not-waivable"
  | "file-not-covered"
  /** The run's PR is listed in the waiver AND changes owner-waivers.mjs
   *  (owner order 2026-12-05, §1.14 P11). */
  | "self-granted";

export interface ExpectedFinding {
  code: string;
  /** The gate's `what` for this finding — the file or surface id. */
  file: string;
}

export interface ScopedOwnerWaiver {
  id: string;
  axioms: readonly string[];
  scope: string;
  /** THE BINDING KEY. A PR not listed here matches nothing. */
  pullRequests: readonly number[];
  /** Audit trail; enforced when a run supplies a SHA to check. */
  approvedHeadShas: readonly string[];
  /** Branches where the SAME finding is tolerated after the waived PRs merged.
   *  Widens WHERE, never WHAT — every other constraint still applies. */
  postMergeBranches?: readonly string[];
  files: readonly string[];
  expectedFindings: readonly ExpectedFinding[];
  reason: string;
  resolvedBy: string;
  /** ISO date of the owner ruling. The waiver holds the 12-month rolling
   *  internal term from it (owner P0 2026-10-22,
   *  `apps/web/lib/authority/internal-authority-validity.mjs`). */
  approvedAt: string;
  /** ONLY when the owner set a term for this specific record: inclusive ISO
   *  date that still expires by the calendar. Never set by an agent. */
  ownerSetExpiresAt?: string;
  owner: string;
}

export interface GateFinding {
  code: string;
  axiom: string;
  what: string;
}

export interface WaiverContext {
  pullRequest: number | null;
  /** Branch name for non-PR runs (push to main). */
  branch?: string | null;
  headSha: string | null;
  /** ISO date of the run — injected so the expiry rule is testable. */
  today: string;
  /** The run's changed files. `null` = unknown → treated as touching everything. */
  changedFiles?: readonly string[] | null;
}

export interface WaiverDecision {
  waived: boolean;
  waiver: ScopedOwnerWaiver | null;
  rejection: WaiverRejection | null;
  detail: string;
}

export interface WaiverVerdict {
  pass: boolean;
  waivedFindings: { finding: GateFinding; decision: WaiverDecision }[];
  blockingFindings: { finding: GateFinding; decision: WaiverDecision }[];
}

export declare const WAIVER_FILE: string;

export declare const SCOPED_OWNER_WAIVERS: readonly ScopedOwnerWaiver[];

/** The waivers of `headWaivers` that exist unchanged in `baseWaivers` (the
 *  list on the PR's base commit). Added or edited records are dropped; a
 *  `null` base list yields `[]` (fail closed). Owner order 2026-12-05. */
export declare function waiversOnBase(
  headWaivers: readonly ScopedOwnerWaiver[],
  baseWaivers: readonly ScopedOwnerWaiver[] | null,
): ScopedOwnerWaiver[];

export declare function decideWaiver(
  finding: GateFinding,
  ctx: WaiverContext,
  waivers?: readonly ScopedOwnerWaiver[],
): WaiverDecision;

export declare function evaluateFindings(
  findings: readonly GateFinding[],
  ctx: WaiverContext,
  waivers?: readonly ScopedOwnerWaiver[],
): WaiverVerdict;

export declare function waiverContextFromEnv(
  env?: Record<string, string | undefined>,
  now?: Date,
): WaiverContext;

/** Last valid day (inclusive ISO date) of a waiver as of `today`: the
 *  owner-set term if any, else the end of the current 12-month rolling term
 *  from `approvedAt`. `null` = unreadable `approvedAt` (fail closed). */
export declare function waiverValidUntil(
  w: Pick<ScopedOwnerWaiver, "approvedAt" | "ownerSetExpiresAt">,
  today: string,
): string | null;
