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
  ownerGatePresent: boolean;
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
export declare function evaluateProtectedChange(input: {
  changedFiles: readonly string[];
  baseList: ProtectedList | null;
  headList: ProtectedList | null;
  body: string;
  labels: readonly string[];
}): ProtectedVerdict;
