import { clearTabDraft, readTabDraft, writeTabDraft } from "@/lib/drafts/tab-draft";

// One pending public form per tab. The random reference carries no text, grants
// no access and is useless without the matching draft in this same tab.
const surface = "company-need";
const owner = "public:company-need";

export function saveNeedText(read: (field: string) => string, next: string): string | null {
  const description = read("description").slice(0, 8000);
  const duration = read("expected_duration").slice(0, 120);
  clearTabDraft(surface);
  if (!description.trim() && !duration.trim()) return next;
  if (!globalThis.crypto?.randomUUID) return null;
  const ref = crypto.randomUUID();
  const search = next.split("?")[1] ?? "";
  writeTabDraft(surface, owner, { ref, search, description, duration });
  const saved = readTabDraft(surface, owner);
  if (saved?.ref !== ref || saved.description !== description || saved.duration !== duration) return null;
  return next + (search ? "&" : "?") + "draft=" + ref;
}

function matchingDraft(params: URLSearchParams) {
  const ref = params.get("draft");
  if (!ref || params.getAll("draft").length !== 1) return null;
  const saved = readTabDraft(surface, owner);
  if (!saved || saved.ref !== ref) return null;
  const choices = new URLSearchParams(params);
  choices.delete("draft");
  if (choices.toString() !== saved.search) return null;
  return saved;
}

export function readNeedText(params: URLSearchParams) {
  const saved = matchingDraft(params);
  return saved ? { description: saved.description, expectedDuration: saved.duration?.slice(0, 120) } : null;
}

export function updateNeedText(params: URLSearchParams, name: string, value: string) {
  if (name !== "description" && name !== "expected_duration") return;
  const saved = matchingDraft(params);
  if (!saved) return;
  writeTabDraft(surface, owner, {
    ...saved, [name === "description" ? name : "duration"]: value.slice(0, name === "description" ? 8000 : 120),
  });
}

export function clearNeedText(params: URLSearchParams) {
  if (matchingDraft(params)) clearTabDraft(surface);
}
