/** Types for the protected-paths module (the rules live once, in protected-paths.mjs). */

export type ProtectionTier = "principle" | "mechanism";

export interface ProtectedEntry {
  pattern: string;
  tier: ProtectionTier;
  why?: string;
}

export interface ProtectedList {
  owner?: string;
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
  /** Changed paths with a control character — refused outright (fail closed). */
  unsafePaths: string[];
  requiresSection: boolean;
  requiresOwnerApproval: boolean;
  /** An unedited `owner-approve <head sha>` comment or an APPROVED review of the head by the owner exists. */
  ownerApproved: boolean;
  ownerApprovalReason: string | null;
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
): ProtectedList;
export declare function protectedHits(changedFiles: readonly string[], list: ProtectedList): ProtectedHit[];
export declare function parsePrinciplesSection(body: string | null | undefined): PrinciplesSection;
export interface PrIssueComment {
  id?: number | string;
  user?: { id?: number | null; login?: string | null; type?: string | null } | null;
  performed_via_github_app?: { id?: number } | true | null;
  body?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
}
export interface PrReview {
  id?: number | string;
  user?: { id?: number | null; login?: string | null; type?: string | null } | null;
  state?: string | null;
  commit_id?: string | null;
  submitted_at?: string | null;
}
export interface OwnerApproval {
  approved: boolean;
  commentId: number | string | null;
  reviewId?: number | string | null;
  reason: string | null;
}
export interface OwnerReviewApproval {
  approved: boolean;
  reviewId: number | string | null;
  olderCommit: boolean;
}
export declare const OWNER_APPROVE_COMMAND: string;
export declare const CONTROL_CHAR_RE: RegExp;
export declare function ownerLogin(owner: string | null | undefined): string;
export declare const OWNER_USER_ID: number;
export declare function isOwnerComment(comment: PrIssueComment, owner: string | null | undefined): boolean;
export declare function isOwnerReview(review: PrReview, owner: string | null | undefined): boolean;
export declare function ownerReviewApproval(input: {
  owner: string | null | undefined;
  headSha: string | null | undefined;
  reviews: readonly PrReview[] | null | undefined;
}): OwnerReviewApproval;
export declare function ownerApproval(input: {
  owner: string | null | undefined;
  headSha: string | null | undefined;
  comments: readonly PrIssueComment[] | null | undefined;
  reviews?: readonly PrReview[] | null;
}): OwnerApproval;
export declare function evaluateProtectedChange(input: {
  changedFiles: readonly string[];
  baseList: ProtectedList | null;
  headList: ProtectedList | null;
  body: string;
  headSha?: string | null;
  comments?: readonly PrIssueComment[] | null;
  reviews?: readonly PrReview[] | null;
}): ProtectedVerdict;
