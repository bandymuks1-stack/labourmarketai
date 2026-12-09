const INSTRUCTIONS_PATH = "/dashboard/instructions";

export const INSTRUCTION_ATTENTION_ANCHOR = "attention-instruction-records";
export const INSTRUCTION_ATTENTION_HREF = `${INSTRUCTIONS_PATH}?view=attention#${INSTRUCTION_ATTENTION_ANCHOR}`;

export function instructionRecordHref(id: string): string {
  return `${INSTRUCTIONS_PATH}?instruction=${encodeURIComponent(id)}#instruction-${encodeURIComponent(id)}`;
}
