import { redirect } from "next/navigation";
import { PageBack } from "@/components/app/premium/page-back";
import { PageTitle } from "@/components/app/premium/page-title";
import Link from "next/link";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { Images, NotebookPen } from "lucide-react";

import { createClient } from "@/lib/supabase/server";
import { getPersonalGallery } from "@/lib/journal/personal-gallery";
import { isIsoDay } from "@/lib/journal/journal-calendar";
import { journalRecordHref } from "@/lib/journal/journal-record-selection";
import { dashboardPageMetadata } from "@/lib/navigation/dashboard-metadata";
import { formatUtcDate } from "@/lib/time/display";

// The document title names this page (WCAG 2.4.2) — lib/navigation/dashboard-metadata.ts.
export const generateMetadata = dashboardPageMetadata("/dashboard/gallery", "personalGallery.title");


export const dynamic = "force-dynamic";

/**
 * Personal gallery (F13). The user's OWN photo evidence across all their
 * journal entries — the same rows the journal already owns (owner-scoped
 * RLS), presented as one findable place. Photos are added through journal
 * entries (the honest, evidence-anchored path), so the empty state points
 * there instead of offering a second upload system.
 */
export default async function PersonalGalleryPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams?: Promise<{ fromJournalDay?: string | string[] }>;
}) {
  const [{ locale }, query] = await Promise.all([params, searchParams]);
  setRequestLocale(locale);
  const t = await getTranslations("personalGallery");
  const fromJournalDay = isIsoDay(query?.fromJournalDay) ? query.fromJournalDay : null;
  const journalTitle = fromJournalDay ? (await getTranslations("journal"))("navTitle") : null;

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect(`/${locale}/auth/login`);

  const { photos, previewsUnavailable } = await getPersonalGallery();

  return (
    <div
      className="mx-auto flex w-full max-w-content flex-col gap-5"
      data-testid="personal-gallery"
    >
      {fromJournalDay ? (
        <PageBack
          href={`/dashboard/journal?date=${fromJournalDay}#journal-day-actions`}
          data-testid="personal-gallery-journal-day-back"
        >
          {journalTitle} · {formatUtcDate(fromJournalDay, locale)}
        </PageBack>
      ) : null}
      <header className="flex flex-col gap-1">
        <span className="inline-flex items-center gap-2 font-mono text-meta uppercase tracking-label text-text-muted">
          <Images className="h-3.5 w-3.5" aria-hidden />
          {t("eyebrow")}
        </span>
        <PageTitle>
          {t("title")}
          {photos.length > 0 ? (
            <span className="ml-2 align-middle font-mono text-sm font-normal text-text-secondary">
              · {photos.length}
            </span>
          ) : null}
        </PageTitle>
      </header>

      {photos.length === 0 ? (
        <div
          className="card-border flex flex-col items-start gap-3 p-6"
          data-testid="personal-gallery-empty"
        >
          <p className="text-sm leading-relaxed text-text-secondary">
            {t("empty")}
          </p>
          <Link
            href={`/${locale}/dashboard/journal`}
            data-testid="personal-gallery-journal-cta"
            className="inline-flex min-h-11 items-center gap-2 rounded-md bg-gradient-cta px-5 py-3 text-sm font-semibold text-text-on-brand transition-transform duration-fast ease-out hover:-translate-y-0.5"
          >
            <NotebookPen className="h-4 w-4" aria-hidden />
            {t("emptyCta")}
          </Link>
        </div>
      ) : (
        <>
          {previewsUnavailable ? (
            <p className="rounded-md border border-state-warning/30 bg-state-warning/5 px-3 py-2 text-meta leading-relaxed text-text-secondary">
              {t("previewsUnavailable")}
            </p>
          ) : null}
          <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {photos.map((p) => (
              <li
                key={p.photoId}
                data-testid="personal-gallery-photo"
              >
                {/* The photo opens the journal record it belongs to. */}
                <Link
                  href={`/${locale}${journalRecordHref(p.entryId)}`}
                  className="card-border flex h-full flex-col gap-2 overflow-hidden hover:border-brand-blue focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue"
                >
                {p.signedUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={p.signedUrl}
                    alt={t("photoAlt")}
                    className="aspect-[4/3] w-full bg-ink-800 object-cover"
                    loading="lazy"
                  />
                ) : (
                  <div className="flex aspect-[4/3] w-full items-center justify-center bg-ink-800 px-3 text-center text-meta leading-relaxed text-text-muted">
                    {t("previewUnavailable")}
                  </div>
                )}
                <div className="flex flex-col gap-1 p-3 pt-0">
                  {p.entrySnippet ? (
                    <p className="text-xs leading-relaxed text-text-secondary">
                      {p.entrySnippet}
                    </p>
                  ) : null}
                  <span className="font-mono text-meta uppercase tracking-label text-text-muted">
                    {p.entryCreatedAt.slice(0, 10)}
                  </span>
                </div>
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
