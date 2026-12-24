import { createHash } from "node:crypto";

import { z } from "zod";

import type { CapabilityDescriptor } from "@/lib/capabilities/contract";

import type { McpToolDef } from "./protocol";
import { CHATGPT_PUBLIC_TOOLS, CHATGPT_TOOL_PROFILE } from "./chatgpt-profile";

const CHATGPT_PROFILE_NAMES: ReadonlySet<string> = new Set(CHATGPT_TOOL_PROFILE);
const CHATGPT_PUBLIC_NAMES: ReadonlySet<string> = new Set(CHATGPT_PUBLIC_TOOLS);

/** MCP tool names allow [a-zA-Z0-9_-]; capability ids use dots. */
export const toolName = (capabilityId: string): string => capabilityId.replace(/\./g, "_");

/**
 * Tool arguments are always an object, and strict function-calling clients
 * (OpenAI-API-style, Gemini) refuse a parameters schema whose ROOT does not
 * say `type: "object"`. A zod intersection serializes as a bare root `allOf`
 * (evidence_record_correct_confirm did). When every root branch already is an
 * object, declaring the root type alongside it changes nothing a validator
 * accepts — it only makes the object root explicit.
 */
function objectRoot(schema: Record<string, unknown>): Record<string, unknown> {
  if (schema.type !== undefined) return schema;
  const branches = (["allOf", "anyOf", "oneOf"] as const).flatMap((k) =>
    Array.isArray(schema[k]) ? (schema[k] as Record<string, unknown>[]) : [],
  );
  if (branches.length === 0 || !branches.every((b) => b?.type === "object")) return schema;
  return { ...schema, type: "object" };
}

/**
 * WHICH TOOLS A DOOR LISTS. `full` is every exposed capability. `read` keeps a
 * capability only when it is a read in every way the contract can say so:
 * kind `read`, and annotations that claim no change and no destruction. A
 * draft writes nothing either, but it mints a confirmation for a write, so it
 * is not a read here.
 */
export type McpProfile = "full" | "read" | "chatgpt";

/**
 * A list a caller can be shown. One per door, plus the ChatGPT door's list for
 * a caller with NO credential (`CHATGPT_PUBLIC_TOOLS`), which is not a door:
 * the door picks it, nobody can ask for it by address.
 */
export type McpToolList = McpProfile | "chatgpt-signed-out";

export function isReadProfileCapability(c: CapabilityDescriptor): boolean {
  return c.kind === "read" && c.annotations.readOnlyHint && !c.annotations.destructiveHint;
}

export function profileCapabilities(
  capabilities: readonly CapabilityDescriptor[],
  profile: McpToolList,
): readonly CapabilityDescriptor[] {
  if (profile === "read") return capabilities.filter(isReadProfileCapability);
  // The curated ChatGPT profile: exactly the pinned list in
  // `chatgpt-profile.ts`, in the registry's own order. A new registry
  // capability never joins it by existing.
  if (profile === "chatgpt") return capabilities.filter((c) => CHATGPT_PROFILE_NAMES.has(toolName(c.id)));
  // Named AND a read: a write can never become public by being named.
  if (profile === "chatgpt-signed-out") {
    return capabilities.filter((c) => CHATGPT_PUBLIC_NAMES.has(toolName(c.id)) && isReadProfileCapability(c));
  }
  return capabilities;
}

/** The tool list a client is shown — derived from the capability registry. */
export function toolDefsOf(capabilities: readonly CapabilityDescriptor[]): McpToolDef[] {
  return capabilities.map((c) => ({
    name: toolName(c.id),
    title: c.title,
    description: c.description,
    inputSchema: objectRoot(z.toJSONSchema(c.inputSchema) as Record<string, unknown>),
    // Honest behavior hints declared per capability in review — clients can
    // tell reads from writes without parsing prose.
    annotations: c.annotations,
    ...(c.meta ? { _meta: c.meta } : {}),
  }));
}

/** Semver core of the MCP server. */
export const SERVER_VERSION_CORE = "0.1.0";

/**
 * THE PUBLISHED TOOLSET, AS A VERSION: `0.1.0+t<count>.<schema hash>`.
 * The server is stateless streamable HTTP, so it cannot push
 * `notifications/tools/list_changed`; instead this identity field every client
 * reads on connect changes exactly when a deploy adds, removes or re-describes
 * a tool. Comparing it with what a client (ChatGPT) reports tells SERVER
 * CURRENT from CLIENT STALE at a glance. Semver build metadata — ignored for
 * precedence by design. Every release's value is recorded in
 * docs/integrations/MCP_TOOLSET_FINGERPRINTS.md (pinned by a test).
 */
export function toolsetVersionOf(defs: readonly McpToolDef[]): string {
  const digest = createHash("sha256")
    // `_meta` joins the hashed tuple ONLY where a tool declares it, so the
    // fingerprint of every tool published before it existed is unchanged.
    .update(
      JSON.stringify(
        defs.map((d) => (d._meta ? [d.name, d.description, d.inputSchema, d.annotations, d._meta] : [d.name, d.description, d.inputSchema, d.annotations])),
      ),
    )
    .digest("hex")
    .slice(0, 8);
  return `${SERVER_VERSION_CORE}+t${defs.length}.${digest}`;
}
