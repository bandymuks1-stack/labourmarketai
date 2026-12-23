const INSTRUCTIONS_PATH = "/dashboard/instructions";

export const INSTRUCTION_ATTENTION_ANCHOR = "attention-instruction-records";
export const INSTRUCTION_ATTENTION_HREF = `${INSTRUCTIONS_PATH}?view=attention#${INSTRUCTION_ATTENTION_ANCHOR}`;

/** The person's own received instructions, whichever side of the page they
 *  stand on: a manager's bare page is the composer. */
export const INSTRUCTION_RECEIVED_HREF = `${INSTRUCTIONS_PATH}?view=received`;

export function instructionRecordHref(id: string): string {
  return `${INSTRUCTIONS_PATH}?instruction=${encodeURIComponent(id)}#instruction-${encodeURIComponent(id)}`;
}
