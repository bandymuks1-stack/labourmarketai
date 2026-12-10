import { legalRuns, parseLegalText } from "@/lib/legal/legal-text";

/** A published legal text, rendered as plain React text (no HTML input).
 *  Its own title is an h2: the page it stands on has the h1. */
function Runs({ text }: { text: string }) {
  return (
    <>
      {legalRuns(text).map((run, i) =>
        run.bold ? (
          <strong key={i} className="font-semibold text-text-primary">
            {run.text}
          </strong>
        ) : (
          <span key={i}>{run.text}</span>
        ),
      )}
    </>
  );
}

export function LegalDocument({ markdown }: { markdown: string }) {
  return (
    <div className="flex flex-col gap-4 text-sm leading-relaxed text-text-secondary">
      {parseLegalText(markdown).map((block, i) => {
        if (block.kind === "heading") {
          if (block.level === 1) {
            return (
              <h2
                key={i}
                className="font-display text-3xl font-bold tracking-tightest text-text-primary break-words hyphens-auto sm:text-4xl"
              >
                <Runs text={block.text} />
              </h2>
            );
          }
          if (block.level === 2) {
            return (
              <h3 key={i} className="mt-6 font-display text-xl font-semibold text-text-primary">
                <Runs text={block.text} />
              </h3>
            );
          }
          return (
            <h4 key={i} className="mt-2 font-display text-base font-semibold text-text-primary">
              <Runs text={block.text} />
            </h4>
          );
        }
        if (block.kind === "list") {
          const items = block.items.map((item, j) => (
            <li key={j}>
              <Runs text={item} />
            </li>
          ));
          return block.ordered ? (
            <ol key={i} className="flex list-decimal flex-col gap-2 pl-5">
              {items}
            </ol>
          ) : (
            <ul key={i} className="flex list-disc flex-col gap-2 pl-5">
              {items}
            </ul>
          );
        }
        if (block.kind === "table") {
          return (
            <div key={i} className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr>
                    {block.head.map((cell, j) => (
                      <th key={j} scope="col" className="border-b border-ink-600/60 px-2 py-2 text-text-primary">
                        <Runs text={cell} />
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {block.rows.map((row, r) => (
                    <tr key={r}>
                      {row.map((cell, j) => (
                        <td key={j} className="border-b border-ink-600/40 px-2 py-2 align-top">
                          <Runs text={cell} />
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        }
        return (
          <p key={i}>
            <Runs text={block.text} />
          </p>
        );
      })}
    </div>
  );
}
