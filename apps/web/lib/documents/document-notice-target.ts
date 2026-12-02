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

export function documentNoticeHref(entity: DocumentEntity, id: string | undefined): string {
  const valid = documentId(id);
  return valid ? `${DOCUMENTS}?${TARGETS[entity]}=${valid}` : DOCUMENTS;
}

export function parseDocumentNoticeTarget(params: Record<string, unknown>) {
  const kinds = (Object.keys(TARGETS) as DocumentEntity[]).filter((kind) => params[TARGETS[kind]] !== undefined);
  const kind = kinds[0];
  if (!kind) return null;
  return { kind, id: kinds.length === 1 ? documentId(params[TARGETS[kind]]) : null };
}
