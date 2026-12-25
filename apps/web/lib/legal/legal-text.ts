/**
 * Minimal Markdown → blocks for a published legal text. Pure, no HTML input:
 * everything is rendered as React text, so nothing in the source can inject
 * markup. Covers exactly what the Paid Services Terms use: headings, clauses
 * (`1.1.`, `15.3.1.`, `(a)` / `a)`), `-` and `1.` lists, tables, bold, code.
 */
export type LegalBlock =
  | { readonly kind: "heading"; readonly level: 1 | 2 | 3; readonly text: string }
  | { readonly kind: "paragraph"; readonly text: string }
  | { readonly kind: "list"; readonly ordered: boolean; readonly items: readonly string[] }
  | { readonly kind: "table"; readonly head: readonly string[]; readonly rows: readonly (readonly string[])[] };

export interface LegalRun {
  readonly text: string;
  readonly bold: boolean;
}

/** A line that starts its own clause or sub-clause inside a paragraph. */
const CLAUSE_START = /^(\d+(\.\d+)+\. |\(?[a-z]\) )/;
const LIST_ITEM = /^(- |\d+\. )/;

const cells = (line: string): string[] =>
  line.replace(/^\||\|$/g, "").split("|").map((c) => c.trim());

export function parseLegalText(markdown: string): readonly LegalBlock[] {
  const blocks: LegalBlock[] = [];
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  let para: string[] = [];
  const flush = () => {
    if (para.length > 0) blocks.push({ kind: "paragraph", text: para.join(" ") });
    para = [];
  };
  let i = 0;
  while (i < lines.length) {
    const line = lines[i].trimEnd();
    const heading = /^(#{1,3}) (.+)$/.exec(line);
    if (heading) {
      flush();
      blocks.push({ kind: "heading", level: heading[1].length as 1 | 2 | 3, text: heading[2] });
      i += 1;
    } else if (line.trim() === "" || /^-{3,}$/.test(line)) {
      flush();
      i += 1;
    } else if (line.startsWith("|") && /^\|[\s:|-]+\|$/.test((lines[i + 1] ?? "").trim())) {
      flush();
      const head = cells(line);
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length && lines[i].trim().startsWith("|")) {
        rows.push(cells(lines[i].trim()));
        i += 1;
      }
      blocks.push({ kind: "table", head, rows });
    } else if (LIST_ITEM.test(line)) {
      flush();
      const ordered = !line.startsWith("- ");
      const items: string[] = [];
      while (i < lines.length && lines[i].trim() !== "") {
        const l = lines[i];
        // A clause number under the list ends it ("15.4. …" is not an item).
        if (LIST_ITEM.test(l)) items.push(l.replace(LIST_ITEM, "").trim());
        else if (/^\s+\S/.test(l)) items[items.length - 1] += ` ${l.trim()}`;
        else break;
        i += 1;
      }
      blocks.push({ kind: "list", ordered, items });
    } else {
      if (para.length > 0 && CLAUSE_START.test(line)) flush();
      para.push(line.replace(/^> ?/, "").trim());
      i += 1;
    }
  }
  flush();
  return blocks;
}

/** Bold runs of one text; code marks are dropped (shown as plain text). */
export function legalRuns(text: string): readonly LegalRun[] {
  return text
    .replace(/`/g, "")
    .split(/(\*\*[^*]+\*\*)/)
    .filter((part) => part.length > 0)
    .map((part) =>
      part.startsWith("**") && part.endsWith("**")
        ? { text: part.slice(2, -2), bold: true }
        : { text: part, bold: false },
    );
}
