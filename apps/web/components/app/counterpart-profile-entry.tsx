import type { ReactNode } from "react";
import { getFormatter, getTranslations } from "next-intl/server";

import { IdentityDisclosure, PersonIdentityCard, type IdentityMeta } from "@/components/app/identity/person-identity-card";
import { readCounterpartProfessionalView } from "@/lib/communication/counterpart-professional-view";
import {
  counterpartViewCompleteness,
  type CounterpartProfessionalView,
} from "@/lib/communication/counterpart-professional-view-model";
import { displayLanguageName } from "@/lib/i18n/language-name";
import { playerInitials } from "@/lib/identity/player-identity";
import { countryLabel } from "@/lib/people/person-page-labels";
import { CounterpartProfileToggle } from "./counterpart-profile-toggle";

/**
 * Conversation header entry point for the request initiator's professional
 * identity (owner request 2026-12-03; owner decision 2026-12-07: one feature,
 * built on the existing identity layer). Server side: ONE participant-scoped
 * read, then every value becomes a localized line inside the SAME
 * PersonIdentityCard the candidate and team lists use (variant `counterpart`),
 * with IdentityDisclosure layers for the depth. The client toggle only opens
 * and closes it (inline on desktop, the existing MobileSheet on phones).
 *
 * Rendered by the thread page only for a thread a request opened (a typed
 * source or a team offer). A thread where no request makes the counterpart's
 * record visible (`none`) shows no entry at all — no dead button.
 */

type Translator = ((key: string, values?: Record<string, string | number>) => string) & {
  has: (key: string) => boolean;
};

function humanize(slug: string): string {
  const s = slug.replace(/[_-]+/g, " ").trim();
  return s ? s[0]!.toUpperCase() + s.slice(1) : slug;
}

function catalogue(t: Translator, prefix: string, slug: string | null): string | null {
  if (!slug) return null;
  const key = prefix ? `${prefix}.${slug}` : slug;
  return t.has(key) ? t(key) : humanize(slug);
}

const joined = (parts: (string | null | undefined)[]) => parts.filter(Boolean).join(" · ");

export async function CounterpartProfileEntry({
  conversationId,
  locale,
  fallbackName,
}: {
  conversationId: string;
  locale: string;
  /** The name the thread header already shows (never a restricted one). */
  fallbackName: string | null;
}) {
  const read = await readCounterpartProfessionalView(conversationId);
  if (read.status === "none") return null;

  const t = (await getTranslations("counterpartProfile")) as unknown as Translator;
  let body: ReactNode;
  let state: string = read.status;
  if (read.status === "not_available" || read.status === "unavailable") {
    body = (
      <p
        className="rounded-md border border-ink-600 bg-ink-800/40 p-3 text-sm text-text-secondary"
        data-testid="counterpart-profile-state"
        data-state={read.status}
        role={read.status === "unavailable" ? "alert" : undefined}
      >
        {t(read.status === "not_available" ? "notAvailable" : "unavailable")}
      </p>
    );
  } else {
    const thin = counterpartViewCompleteness(read.view) === "thin";
    state = thin ? "thin" : "ok";
    body = await identity(read.view, locale, t, fallbackName, thin);
  }

  return (
    <CounterpartProfileToggle openLabel={t("open")} title={t("title")} closeLabel={t("close")} state={state}>
      {body}
    </CounterpartProfileToggle>
  );
}

async function identity(
  view: CounterpartProfessionalView,
  locale: string,
  t: Translator,
  fallbackName: string | null,
  thin: boolean,
): Promise<ReactNode> {
  const [tSkill, tMarket, tDocs, tCv, tRel, tRole, format] = await Promise.all([
    getTranslations("skillNames"),
    getTranslations("labourMarket"),
    getTranslations("documents.types"),
    getTranslations("cvSections.educationTypes"),
    getTranslations("relationshipTypes"),
    getTranslations("evidenceImport.role"),
    getFormatter(),
  ]);
  const asT = (x: unknown) => x as Translator;
  const country = (code: string | null) =>
    code ? countryLabel(code, { has: (k) => tMarket.has(k), get: (k) => tMarket(k as never) }) : null;
  const parse = (iso: string | null) => {
    if (!iso) return null;
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? null : d;
  };
  /** History and achievements: the month is the precision they are kept at. */
  const month = (iso: string | null) => {
    const d = parse(iso);
    return d ? format.dateTime(d, { year: "numeric", month: "short" }) : null;
  };
  /** Calendar DATE columns (available_from, document valid_until): the exact
   *  day, read in UTC so "2027-01-01" never becomes 31 December. */
  const day = (iso: string | null) => {
    const d = parse(iso);
    return d ? format.dateTime(d, { year: "numeric", month: "short", day: "numeric", timeZone: "UTC" }) : null;
  };
  const period = (from: string | null, to: string | null, current = false) => {
    const a = month(from);
    const b = current ? t("current") : month(to);
    // No end date and not current is an unknown end, never "now".
    if (!b) return a;
    return `${a ?? "…"} – ${b}`;
  };

  const layers: { id: string; title: string; items: string[] }[] = [];
  const layer = (id: string, title: string, items: (string | null)[]) => {
    const clean = items.filter((i): i is string => !!i && i.trim().length > 0);
    if (clean.length > 0) layers.push({ id, title, items: clean });
  };

  const p = view.person;
  const o = view.organization;
  const c = view.crew;
  const meta: IdentityMeta[] = [];
  let professions: string[] = [];
  let fullProfile: { href: string; label: string } | null = null;

  if (p) {
    professions = p.professions.map((x) => x.label);
    if (professions.length === 0 && p.headline) professions = [p.headline];
    const where = country(p.country);
    if (where) meta.push({ key: "country", kind: "location", label: where });
    if (p.availabilityStatus === "available") {
      const from = day(p.availableFrom);
      meta.push({
        key: "availability",
        kind: "availability",
        label: from ? t("availableFrom", { date: from }) : t("available"),
        live: !from,
      });
    }
    layer(
      "skills",
      t("skills"),
      // "confirmed" ONLY while the confirmation stands (the shared database
      // rule); a withdrawn or self-made one reads as the plain skill.
      p.skills.map((s) => {
        const label = catalogue(asT(tSkill), "", s.slug);
        return s.confirmation === "standing" ? `${label} · ${t("confirmed")}` : label;
      }),
    );
    layer(
      "languages",
      t("languages"),
      p.languages.map((l) => joined([displayLanguageName(l.lang, locale), l.level?.toUpperCase() ?? null])),
    );
    layer(
      "workHistory",
      t("workHistory"),
      p.workHistory.map((h) =>
        joined([h.title ?? catalogue(asT(tRel), "", h.relationship), period(h.startedAt, h.endedAt, h.isCurrent)]),
      ),
    );
    layer(
      "education",
      t("education"),
      p.education.map((e) =>
        joined([
          e.field,
          e.institution,
          catalogue(asT(tCv), "", e.type),
          e.startYear || e.endYear || e.isCurrent
            ? `${e.startYear ?? "…"} – ${e.isCurrent ? t("current") : (e.endYear ?? "…")}`
            : null,
        ]),
      ),
    );
    layer(
      "achievements",
      t("achievements"),
      p.achievements.map((a) => joined([a.title, month(a.achievedAt), a.confirmed ? t("confirmed") : null])),
    );
    layer(
      "documents",
      t("documents"),
      p.documents.map((d) => {
        const until = day(d.validUntil);
        return joined([
          catalogue(asT(tDocs), "", d.type),
          d.verification === "verified" ? t("verified") : null,
          until ? t("validUntil", { date: until }) : null,
        ]);
      }),
    );
    if (p.fullProfileWorkerId) {
      fullProfile = { href: `/${locale}/dashboard/people/${p.fullProfileWorkerId}`, label: t("fullProfile") };
    }
  }

  if (o) {
    if (p) {
      layer("organization", t("organization"), [o.name]);
    } else {
      const where = country(o.country);
      if (where) meta.push({ key: "country", kind: "location", label: where });
    }
    layer("about", t("about"), [o.tagline, o.description]);
    layer("activityAreas", t("activityAreas"), o.activityAreas.map((r) => catalogue(asT(tRole), "", r)));
  }

  if (c) {
    layer("crew", t("crew"), [
      c.teamName,
      c.memberCountAtOffer !== null ? t("crewSize", { count: c.memberCountAtOffer }) : null,
      t("crewMembersNotShared"),
    ]);
  }

  const name = p?.displayName ?? o?.name ?? c?.teamName ?? fallbackName ?? t("title");

  return (
    <PersonIdentityCard
      variant="counterpart"
      testid="counterpart-profile"
      name={name}
      initials={playerInitials(name)}
      professions={professions}
      meta={meta}
      status={
        <span className="text-meta text-text-muted" data-testid="counterpart-profile-basis">
          {t(`basis.${view.basis}`)}
        </span>
      }
      actions={
        thin || fullProfile ? (
          <div className="flex flex-col gap-2">
            {thin ? (
              <p className="text-sm text-text-secondary" data-testid="counterpart-profile-state" data-state="thin">
                {t("thin")}
              </p>
            ) : null}
            {fullProfile ? (
              <a
                href={fullProfile.href}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-11 w-fit items-center rounded-md border border-ink-500 px-3 text-xs font-medium text-brand-blue hover:border-brand-blue"
                data-testid="counterpart-profile-full"
              >
                {fullProfile.label}
              </a>
            ) : null}
          </div>
        ) : undefined
      }
    >
      {layers.length > 0
        ? layers.map((l) => (
            <IdentityDisclosure key={l.id} id={`counterpart-${l.id}`} title={l.title}>
              <ul className="flex flex-col gap-1 text-sm text-text-primary">
                {l.items.map((item, i) => (
                  <li key={`${l.id}-${i}`} className="leading-snug">
                    {item}
                  </li>
                ))}
              </ul>
            </IdentityDisclosure>
          ))
        : null}
    </PersonIdentityCard>
  );
}
