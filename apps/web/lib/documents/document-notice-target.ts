import { workspaceHref } from "@/lib/navigation/workspace-href";

const DOCUMENTS = "/dashboard/documents";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const TARGETS = {
  document_acknowledgement: "ack",
  worker_document: "workerDocument",
  org_document: "orgDocument",
} as const;

type DocumentEntity = keyof typeof TARGETS;

function documentId(value: unknown): string | null {
  return typeof value === "string" && UUID.test(value) ? value.toLowerCase() : null;
}

/** `organizationId` (org register entries only) names the workspace the entry
 *  belongs to as `?org=`, so the page can offer to open that workspace when
 *  another one is active instead of answering "unavailable". */
export function documentNoticeHref(
  entity: DocumentEntity,
  id: string | undefined,
  organizationId?: string,
): string {
  const valid = documentId(id);
  if (!valid) return DOCUMENTS;
  const org = entity === "org_document" ? documentId(organizationId) : null;
  return workspaceHref(`${DOCUMENTS}?${TARGETS[entity]}=${valid}`, org);
}

/** The `?org=` a document notice names, when it is a uuid. */
export function parseDocumentNoticeOrganization(params: Record<string, unknown>): string | null {
  return documentId(params.org);
}

export function parseDocumentNoticeTarget(params: Record<string, unknown>) {
  const kinds = (Object.keys(TARGETS) as DocumentEntity[]).filter((kind) => params[TARGETS[kind]] !== undefined);
  const kind = kinds[0];
  if (!kind) return null;
  return { kind, id: kinds.length === 1 ? documentId(params[TARGETS[kind]]) : null };
}
