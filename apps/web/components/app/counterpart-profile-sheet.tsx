"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { IdCard } from "lucide-react";

import { useDialogFocus } from "@/lib/hooks/use-dialog-focus";

/**
 * The initiator's professional profile, opened from the conversation header
 * (owner request 2026-12-03). A sheet, not a navigation: the thread, its
 * messages and the composer with an unsent draft stay mounted underneath, so
 * closing the sheet returns to exactly the same conversation state.
 *
 * Bottom sheet on a narrow screen, side panel from `md` up. Every string arrives
 * already localized and already limited to professional facts by the server
 * read (`conversation_counterpart_professional_view_v1`); this component
 * renders, it never reads.
 */
export type CounterpartSheetContent = {
  readonly title: string;
  readonly state: "ok" | "thin" | "none" | "not_available" | "unavailable";
  /** One honest sentence for a non-ok or thin state. */
  readonly stateText: string | null;
  readonly name: string | null;
  readonly subtitle: string | null;
  readonly basis: string | null;
  readonly sections: readonly { readonly key: string; readonly title: string; readonly items: readonly string[] }[];
  readonly fullProfile: { readonly href: string; readonly label: string } | null;
};

export function CounterpartProfileSheet({
  openLabel,
  closeLabel,
  content,
}: {
  openLabel: string;
  closeLabel: string;
  content: CounterpartSheetContent;
}) {
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const panelRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => setMounted(true), []);
  const close = () => setOpen(false);
  useDialogFocus(open, close, panelRef);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        aria-expanded={open}
        className="inline-flex min-h-11 items-center gap-1.5 rounded-md border border-ink-500 px-3 py-1.5 text-xs font-medium text-brand-blue transition-colors hover:border-brand-blue focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue md:min-h-9"
        data-testid="counterpart-profile-open"
        data-state={content.state}
      >
        <IdCard className="h-3.5 w-3.5 shrink-0" aria-hidden />
        {openLabel}
      </button>
      {mounted && open
        ? createPortal(
            <div
              role="dialog"
              aria-modal="true"
              aria-label={content.title}
              data-mobile-sheet=""
              data-testid="counterpart-profile-sheet"
              className="fixed inset-0 z-50 flex flex-col justify-end md:flex-row md:justify-end"
            >
              <button
                type="button"
                aria-label={closeLabel}
                onClick={close}
                className="absolute inset-0 bg-ink-900/70 backdrop-blur-sm"
              />
              <div
                ref={panelRef}
                tabIndex={-1}
                className="relative max-h-[85dvh] w-full overflow-y-auto rounded-t-2xl border-t border-ink-500 bg-ink-900 pb-[env(safe-area-inset-bottom)] shadow-card outline-none md:h-full md:max-h-none md:w-[28rem] md:rounded-none md:border-l md:border-t-0"
              >
                <div className="sticky top-0 z-10 flex items-center justify-between border-b border-ink-600 bg-ink-900/95 px-4 py-3 backdrop-blur">
                  <p className="font-mono text-meta uppercase tracking-label text-text-muted">{content.title}</p>
                  <button
                    type="button"
                    onClick={close}
                    aria-label={closeLabel}
                    className="min-h-11 rounded-md border border-ink-500 px-3 font-mono text-meta uppercase tracking-label text-text-secondary hover:border-brand-blue hover:text-text-primary md:min-h-8"
                    data-testid="counterpart-profile-close"
                  >
                    ✕
                  </button>
                </div>
                <div className="flex flex-col gap-4 px-4 py-4">
                  {content.name || content.subtitle ? (
                    <div className="flex flex-col gap-0.5">
                      {content.name ? (
                        <p className="text-base font-semibold text-text-primary" data-testid="counterpart-profile-name">
                          {content.name}
                        </p>
                      ) : null}
                      {content.subtitle ? <p className="text-sm text-text-secondary">{content.subtitle}</p> : null}
                      {content.basis ? (
                        <p className="text-meta text-text-muted" data-testid="counterpart-profile-basis">
                          {content.basis}
                        </p>
                      ) : null}
                    </div>
                  ) : null}
                  {content.stateText ? (
                    <p
                      className="rounded-md border border-ink-600 bg-ink-800/40 p-3 text-sm text-text-secondary"
                      data-testid="counterpart-profile-state"
                      data-state={content.state}
                      role={content.state === "unavailable" ? "alert" : undefined}
                    >
                      {content.stateText}
                    </p>
                  ) : null}
                  {content.sections.map((s) => (
                    <section key={s.key} className="flex flex-col gap-1.5" data-testid={`counterpart-profile-section-${s.key}`}>
                      <h3 className="font-mono text-meta uppercase tracking-label text-text-muted">{s.title}</h3>
                      <ul className="flex flex-col gap-1 text-sm text-text-primary">
                        {s.items.map((item, i) => (
                          <li key={`${s.key}-${i}`} className="leading-snug">
                            {item}
                          </li>
                        ))}
                      </ul>
                    </section>
                  ))}
                  {content.fullProfile ? (
                    <a
                      href={content.fullProfile.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex min-h-11 w-fit items-center rounded-md border border-ink-500 px-3 text-xs font-medium text-brand-blue hover:border-brand-blue"
                      data-testid="counterpart-profile-full"
                    >
                      {content.fullProfile.label}
                    </a>
                  ) : null}
                </div>
              </div>
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
