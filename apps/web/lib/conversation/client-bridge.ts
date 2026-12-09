"use server";

import "server-only";

import { listMyConnectionInvites, listSharedRequestsByClient } from "@/lib/agency/bridge-read";
import { requireEmployerCompany } from "@/lib/company/employer-company-context";
import { listCompanyDemands } from "@/lib/scouting/scouting";

import { workspaceHref } from "@/lib/navigation/workspace-href";
import {
  CLIENT_BRIDGE_CHAT_LIMIT,
  CLIENT_BRIDGE_PARTNERS_PATH,
  type ClientBridgeChatResult,
  type ClientBridgeInvite,
  type ClientBridgeShareable,
} from "@/lib/conversation/client-bridge-contract";

/**
 * READ ONLY. The same three reads the partners page makes for a client:
 * invitations addressed to the caller's e-mail (`listMyConnectionInvites`),
 * the company's own open needs (`listCompanyDemands`, RLS) and what is
 * already shared on the active connections (`listSharedRequestsByClient`).
 * The chat then offers chips over the canonical bridge actions; it never
 * writes here (no-direct-write guard).
 */
export async function loadClientBridgeForChat(): Promise<ClientBridgeChatResult> {
  const company = await requireEmployerCompany();
  if (!company.ok) return { kind: "no-company" };
  // The partners chip names the organization this answer was read for (round 7).
  const partnersHref = workspaceHref(CLIENT_BRIDGE_PARTNERS_PATH, company.organizationId);
  try {
    const invitesState = await listMyConnectionInvites();
    if (invitesState.kind === "needs-migration") return { kind: "needs-migration", partnersHref };
    if (invitesState.kind !== "ok") return { kind: "error", partnersHref };

    const invites: ClientBridgeInvite[] = invitesState.rows
      .filter((r) => r.status === "pending")
      .slice(0, CLIENT_BRIDGE_CHAT_LIMIT)
      .map((r) => ({ connectionId: r.id, agencyName: r.agencyName, createdAt: r.createdAt }));

    const active = invitesState.rows.filter((r) => r.status === "active");
    let shareable: ClientBridgeShareable[] = [];
    if (active.length > 0) {
      const [demands, shares] = await Promise.all([
        listCompanyDemands(),
        listSharedRequestsByClient(active.map((a) => a.id)),
      ]);
      // Own needs only: the share RPC accepts the caller's own rows, so a
      // colleague's need offered here could only be refused. The same rows as
      // the share picker on /partners (duplication audit ORG-4).
      const open = demands.filter((d) => d.ownedByCaller && d.status !== "closed" && d.status !== "draft");
      const shared = new Set(
        shares.kind === "ok" ? shares.rows.map((s) => `${s.connectionId}:${s.requestId}`) : [],
      );
      // Bounded: at most the chat limit, newest connection first.
      for (const conn of active) {
        for (const d of open) {
          if (shareable.length >= CLIENT_BRIDGE_CHAT_LIMIT) break;
          if (shared.has(`${conn.id}:${d.id}`)) continue;
          shareable.push({
            connectionId: conn.id,
            agencyName: conn.agencyName,
            requestId: d.id,
            demandTitle: d.title,
          });
        }
      }
      shareable = shareable.slice(0, CLIENT_BRIDGE_CHAT_LIMIT);
    }
    return { kind: "ok", partnersHref, invites, shareable, activeConnections: active.length };
  } catch {
    return { kind: "error", partnersHref };
  }
}
