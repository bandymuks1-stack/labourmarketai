/**
 * The CLIENT's side of the agency bridge, as the chat reads it (2026-09-19).
 * Pure types + limits, importable by the client component; the server read
 * lives in `client-bridge.ts`. Nothing here is a second model: every row is
 * the partners page's own row, keyed by the same ids the RPCs re-check.
 */

export const CLIENT_BRIDGE_CHAT_LIMIT = 3;

export interface ClientBridgeInvite {
  readonly connectionId: string;
  readonly agencyName: string;
  readonly createdAt: string;
}

export interface ClientBridgeShareable {
  readonly connectionId: string;
  readonly agencyName: string;
  readonly requestId: string;
  readonly demandTitle: string;
}

/** The partners page: the client bridge answers' chat chip, bound by the server. */
export const CLIENT_BRIDGE_PARTNERS_PATH = "/dashboard/company/partners";

/**
 * Every kind that knows its organization carries `partnersHref`, the link the
 * SERVER bound to that organization (`workspaceHref`, PR #4014 round 7).
 */
export type ClientBridgeChatResult =
  | {
      readonly kind: "ok";
      readonly partnersHref: string;
      /** Invitations still waiting for THIS company's answer. */
      readonly invites: readonly ClientBridgeInvite[];
      /** Active connections × open needs not yet shared with that agency. */
      readonly shareable: readonly ClientBridgeShareable[];
      readonly activeConnections: number;
    }
  | { readonly kind: "no-company" }
  | { readonly kind: "needs-migration"; readonly partnersHref: string }
  | { readonly kind: "error"; readonly partnersHref: string };
