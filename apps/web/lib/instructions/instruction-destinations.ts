const INSTRUCTIONS_PATH = "/dashboard/instructions";

export const INSTRUCTION_ATTENTION_ANCHOR = "attention-instruction-records";
export const INSTRUCTION_ATTENTION_HREF = `${INSTRUCTIONS_PATH}?view=attention#${INSTRUCTION_ATTENTION_ANCHOR}`;

/** The person's own received instructions, whichever side of the page they
 *  stand on: a manager's bare page is the composer. */
export const INSTRUCTION_RECEIVED_HREF = `${INSTRUCTIONS_PATH}?view=received`;

/**
 * The instructions page is two things under one path. Its bare address is the
 * COMPOSER for a manager: it lists one organization's projects and people, so a
 * link to it names that organization. The person's own instructions
 * (`view=received`, `view=attention`, one `instruction=`) are theirs in every
 * workspace and name none. Read the way the page reads its params: a repeated
 * `view` is no view.
 */
export function instructionsAddressIsPersonal(params: { getAll(name: string): string[] }): boolean {
  if (params.getAll("instruction").length > 0) return true;
  const view = params.getAll("view");
  return view.length === 1 && (view[0] === "received" || view[0] === "attention");
}

export function instructionRecordHref(id: string): string {
  return `${INSTRUCTIONS_PATH}?instruction=${encodeURIComponent(id)}#instruction-${encodeURIComponent(id)}`;
}
