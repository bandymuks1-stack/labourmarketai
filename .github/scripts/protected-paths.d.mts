/** Types for the protected-paths module (the rules live once, in protected-paths.mjs). */

export type ProtectionTier = "principle" | "mechanism";

export interface ProtectedEntry {
  pattern: string;
  tier: ProtectionTier;
  why?: string;
}

export interface ProtectedList {
  owner?: string;
  ownerGateLabel?: string;
  paths: readonly ProtectedEntry[];
}

export interface ProtectedHit {
  file: string;
  pattern: string;
  tier: ProtectionTier;
}

export interface PrinciplesSection {
  present: boolean;
  ticked: string[];
  answerA: string;
  answerB: string;
}

export interface ProtectedVerdict {
  hits: ProtectedHit[];
  requiresSection: boolean;
  requiresOwnerGate: boolean;
  /** Present AND (when freshness was checked) added after the latest push. */
  ownerGatePresent: boolean;
  /** The label is on the PR but predates the latest push. */
  ownerGateStale: boolean;
  ownerGateLabel: string;
  problems: string[];
  pass: boolean;
}

export declare const PROTECTED_LIST_FILE: string;
export declare const PRINCIPLE_IDS: readonly string[];
export declare const MIN_ANSWER_LENGTH: number;
export declare function patternToRegExp(pattern: string): RegExp;
export declare function matchesPattern(file: string, pattern: string): boolean;
export declare function mergeLists(
  baseList: ProtectedList | null,
  headList: ProtectedList | null,
): Required<Pick<ProtectedList, "ownerGateLabel">> & ProtectedList;
export declare function protectedHits(changedFiles: readonly string[], list: ProtectedList): ProtectedHit[];
export declare function parsePrinciplesSection(body: string | null | undefined): PrinciplesSection;
export interface PrIssueEvent {
  event: string;
  created_at: string;
  label?: { name: string } | null;
}
export interface OwnerGateFreshness {
  fresh: boolean;
  labeledAt: string | null;
  reason: string | null;
}
export declare function headPushedAt(input: {
  commitDate?: string | null;
  firstRunAt?: string | null;
  events?: readonly PrIssueEvent[];
}): string | null;
export declare function ownerGateFreshness(input: {
  label: string;
  events: readonly PrIssueEvent[];
  headPushedAt: string | null;
}): OwnerGateFreshness;
export declare function evaluateProtectedChange(input: {
  changedFiles: readonly string[];
  baseList: ProtectedList | null;
  headList: ProtectedList | null;
  body: string;
  labels: readonly string[];
  ownerGateFreshness?: Pick<OwnerGateFreshness, "fresh" | "reason">;
}): ProtectedVerdict;
