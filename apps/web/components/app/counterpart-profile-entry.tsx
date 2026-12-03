import { getFormatter, getTranslations } from "next-intl/server";

import { readCounterpartProfessionalView } from "@/lib/communication/counterpart-professional-view";
import {
  counterpartViewCompleteness,
  type CounterpartProfessionalView,
} from "@/lib/communication/counterpart-professional-view-model";
import { displayLanguageName } from "@/lib/i18n/language-name";
import { countryLabel } from "@/lib/people/person-page-labels";
import { CounterpartProfileSheet, type CounterpartSheetContent } from "./counterpart-profile-sheet";

/**
 * Conversation header entry point for the initiator's professional profile
 * (owner request 2026-12-03). Server side: ONE participant-scoped read, then
 * every value is turned into a localized line here, so the client sheet only
 * renders strings the database already limited to professional facts.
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

export async function CounterpartProfileEntry({
  conversationId,
  locale,
}: {
  conversationId: string;
  locale: string;
}) {
  const read = await readCounterpartProfessionalView(conversationId);
  if (read.status === "none") return null;

  const t = (await getTranslations("counterpartProfile")) as unknown as Translator;
  const base = { title: t("title"), name: null, subtitle: null, basis: null, sections: [], fullProfile: null };
  let content: CounterpartSheetContent;
  if (read.status === "not_available") {
    content = { ...base, state: "not_available", stateText: t("notAvailable") };
  } else if (read.status === "unavailable") {
    content = { ...base, state: "unavailable", stateText: t("unavailable") };
  } else {
    content = await composeContent(read.view, locale, t);
  }

  return <CounterpartProfileSheet openLabel={t("open")} closeLabel={t("close")} content={content} />;
}

async function composeContent(
  view: CounterpartProfessionalView,
  locale: string,
  t: Translator,
): Promise<CounterpartSheetContent> {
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
  const date = (iso: string | null) => {
    if (!iso) return null;
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? null : format.dateTime(d, { year: "numeric", month: "short" });
  };
  const period = (from: string | null, to: string | null, current = false) => {
    const a = date(from);
    const b = current ? t("current") : date(to);
    // No end date and not current is an unknown end, never "now".
    if (!b) return a;
    return `${a ?? "…"} – ${b}`;
  };

  const sections: { key: string; title: string; items: string[] }[] = [];
  const push = (key: string, title: string, items: (string | null)[]) => {
    const clean = items.filter((i): i is string => !!i && i.trim().length > 0);
    if (clean.length > 0) sections.push({ key, title, items: clean });
  };

  let name: string | null = null;
  let subtitle: string | null = null;
  let fullProfile: CounterpartSheetContent["fullProfile"] = null;

  const p = view.person;
  if (p) {
    name = p.displayName;
    const primary = p.professions.find((x) => x.isPrimary) ?? p.professions[0];
    subtitle = [p.headline ?? primary?.label ?? null, country(p.country)].filter(Boolean).join(" · ") || null;
    push("professions", t("professions"), p.professions.map((x) => x.label));
    push(
      "skills",
      t("skills"),
      p.skills.map((s) => {
        const label = catalogue(asT(tSkill), "", s.slug);
        return s.verified ? `${label} · ${t("confirmed")}` : label;
      }),
    );
    push(
      "languages",
      t("languages"),
      p.languages.map((l) => [displayLanguageName(l.lang, locale), l.level?.toUpperCase() ?? null].filter(Boolean).join(" · ")),
    );
    push(
      "workHistory",
      t("workHistory"),
      p.workHistory.map((h) =>
        [h.title ?? catalogue(asT(tRel), "", h.relationship), period(h.startedAt, h.endedAt, h.isCurrent)]
          .filter(Boolean)
          .join(" · "),
      ),
    );
    push(
      "education",
      t("education"),
      p.education.map((e) =>
        [
          e.field,
          e.institution,
          catalogue(asT(tCv), "", e.type),
          e.startYear || e.endYear || e.isCurrent
            ? `${e.startYear ?? "…"} – ${e.isCurrent ? t("current") : (e.endYear ?? "…")}`
            : null,
        ]
          .filter(Boolean)
          .join(" · "),
      ),
    );
    push(
      "achievements",
      t("achievements"),
      p.achievements.map((a) => [a.title, date(a.achievedAt), a.confirmed ? t("confirmed") : null].filter(Boolean).join(" · ")),
    );
    push(
      "documents",
      t("documents"),
      p.documents.map((d) =>
        [
          catalogue(asT(tDocs), "", d.type),
          d.verification === "verified" ? t("verified") : null,
          d.validUntil ? t("validUntil", { date: date(d.validUntil) ?? d.validUntil }) : null,
        ]
          .filter(Boolean)
          .join(" · "),
      ),
    );
    if (p.availabilityStatus === "available") {
      push("availability", t("availability"), [
        p.availableFrom ? t("availableFrom", { date: date(p.availableFrom) ?? p.availableFrom }) : t("available"),
      ]);
    }
    if (p.fullProfileWorkerId) {
      fullProfile = { href: `/${locale}/dashboard/people/${p.fullProfileWorkerId}`, label: t("fullProfile") };
    }
  }

  const o = view.organization;
  if (o) {
    if (!name) {
      name = o.name;
      subtitle = [o.tagline, country(o.country)].filter(Boolean).join(" · ") || null;
    } else {
      push("organization", t("organization"), [o.name]);
    }
    push("description", t("about"), [o.description]);
    push("activityAreas", t("activityAreas"), o.activityAreas.map((r) => catalogue(asT(tRole), "", r)));
    if (o.completedProjects !== null) {
      push("completedProjects", t("completedProjects"), [String(o.completedProjects)]);
    }
  }

  const c = view.crew;
  if (c) {
    push("crew", t("crew"), [
      c.teamName,
      c.memberCountAtOffer !== null ? t("crewSize", { count: c.memberCountAtOffer }) : null,
      t("crewMembersNotShared"),
    ]);
  }

  const thin = counterpartViewCompleteness(view) === "thin";
  return {
    title: t("title"),
    state: thin ? "thin" : "ok",
    stateText: thin ? t("thin") : null,
    name,
    subtitle,
    basis: t(`basis.${view.basis}`),
    sections,
    fullProfile,
  };
}
