import type { Metadata } from "next";
import { TrackedCta } from "@/components/app/tracked-cta";
import { setRequestLocale } from "next-intl/server";
import { Link } from "@/lib/i18n/navigation";
import { buttonLinkClassName } from "@/components/ui/Button";
import { buildPageMetadataFor, resolveActiveLocale } from "@/lib/seo/metadata";
import type { ActiveLocale } from "@/lib/i18n/config";
import { SEO_PROBLEMS, pick } from "@/lib/seo/profession-problem-content";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  return buildPageMetadataFor("skills", locale, "/skills");
}

type L = Record<ActiveLocale, string>;

const SKILL_PROBLEM_KEYS = new Set([
  "verify-skills",
  "worker-without-cv",
  "unknown-real-experience",
  "show-skills",
]);

const CTA_PROFILE: L = {
  en: "Build your profile / CV →",
  lt: "Susikurti profilį / CV →",
  ru: "Создать профиль / CV →",
  nl: "Maak uw profiel / CV →",
  de: "Profil / Lebenslauf erstellen →",
  pl: "Zbuduj swój profil / CV →",
  sv: "Skapa din profil / ditt CV →",
  da: "Opret din profil / dit CV →",
};

const CTA_EMPLOYERS: L = {
  en: "For employers",
  lt: "Darbdaviams",
  ru: "Работодателям",
  nl: "Voor werkgevers",
  de: "Für Arbeitgeber",
  pl: "Dla pracodawców",
  sv: "För arbetsgivare",
  da: "For arbejdsgivere",
};

const INTRO: Record<string, L> = {
  eyebrow: {
    en: "Skills",
    lt: "Įgūdžiai",
    ru: "Навыки",
    nl: "Vaardigheden",
    de: "Fähigkeiten",
    pl: "Umiejętności",
    sv: "Färdigheter",
    da: "Færdigheder",
  },
  title: {
    en: "Prove and check real skills",
    lt: "Įrodykite ir patikrinkite realius įgūdžius",
    ru: "Докажите и проверьте реальные навыки",
    nl: "Bewijs en controleer echte vaardigheden",
    de: "Echte Fähigkeiten nachweisen und prüfen",
    pl: "Udowodnij i sprawdź realne umiejętności",
    sv: "Visa och kontrollera verkliga färdigheter",
    da: "Vis og kontrollér virkelige færdigheder",
  },
  subcopy: {
    en: "The hardest part of the labour market is knowing what someone can really do. LabourMarket.ai keeps skills honest: every skill is shown as verified or self-declared — never silently mixed.",
    lt: "Sunkiausia darbo rinkoje — žinoti, ką žmogus iš tikrųjų moka. LabourMarket.ai laiko įgūdžius sąžiningus: kiekvienas įgūdis rodomas kaip patvirtintas arba savideklaruotas — niekada tyliai nesumaišomas.",
    ru: "Самое сложное на рынке труда — понять, что человек действительно умеет. LabourMarket.ai держит навыки честными: каждый навык показан как подтверждённый или самозаявленный — без тихого смешивания.",
    nl: "Het moeilijkste aan de arbeidsmarkt is weten wat iemand echt kan. LabourMarket.ai houdt vaardigheden eerlijk: elke vaardigheid wordt getoond als bevestigd of zelf opgegeven — nooit stilzwijgend vermengd.",
    de: "Das Schwierigste am Arbeitsmarkt ist zu wissen, was jemand wirklich kann. LabourMarket.ai hält Fähigkeiten ehrlich: Jede Fähigkeit wird als bestätigt oder selbst angegeben angezeigt — niemals stillschweigend vermischt.",
    pl: "Najtrudniejsze na rynku pracy jest wiedzieć, co ktoś naprawdę potrafi. LabourMarket.ai trzyma umiejętności w ryzach uczciwości: każda umiejętność jest pokazana jako zweryfikowana lub zadeklarowana — nigdy po cichu mieszane.",
    sv: "Det svåraste på arbetsmarknaden är att veta vad någon verkligen kan. LabourMarket.ai håller färdigheterna ärliga: varje färdighet visas som verifierad eller självdeklarerad – aldrig tyst sammanblandade.",
    da: "Det sværeste på arbejdsmarkedet er at vide, hvad en person faktisk kan. LabourMarket.ai holder færdighederne ærlige: Hver færdighed vises som verificeret eller selvangivet – aldrig stiltiende blandet sammen.",
  },
  cardsTitle: {
    en: "Two honest skill states",
    lt: "Du sąžiningi įgūdžių būsenos",
    ru: "Два честных состояния навыка",
    nl: "Twee eerlijke statussen van een vaardigheid",
    de: "Zwei ehrliche Zustände einer Fähigkeit",
    pl: "Dwa uczciwe stany umiejętności",
    sv: "Två ärliga lägen för en färdighet",
    da: "To ærlige tilstande for en færdighed",
  },
  problemsTitle: {
    en: "Skill questions people search for",
    lt: "Klausimai apie įgūdžius, kurių ieško žmonės",
    ru: "Что ищут про навыки",
    nl: "Vragen over vaardigheden waar mensen naar zoeken",
    de: "Fragen zu Fähigkeiten, nach denen Menschen suchen",
    pl: "Pytania o umiejętności, które ludzie wyszukują",
    sv: "Frågor om färdigheter som folk söker efter",
    da: "Spørgsmål om færdigheder, som folk søger svar på",
  },
};

const CARDS: { title: L; body: L }[] = [
  {
    title: {
      en: "Verified",
      lt: "Patvirtinta",
      ru: "Подтверждено",
      nl: "Bevestigd",
      de: "Bestätigt",
      pl: "Zweryfikowane",
      sv: "Verifierad",
      da: "Verificeret",
    },
    body: {
      en: "Backed by evidence in the system — a manager confirmation, a work-journal link, or a checked document. Not a claim.",
      lt: "Pagrįsta įrodymais sistemoje — vadovo patvirtinimu, darbo žurnalo nuoroda arba patikrintu dokumentu. Ne deklaracija.",
      ru: "Подкреплено доказательством в системе — подтверждением руководителя, ссылкой в журнале работ или проверенным документом. Не заявление.",
      nl: "Onderbouwd met bewijs in het systeem — een bevestiging van een leidinggevende, een link naar het werkjournaal of een gecontroleerd document. Geen bewering.",
      de: "Durch Nachweise im System belegt — eine Bestätigung durch eine Führungskraft, ein Verweis im Arbeitsjournal oder ein geprüftes Dokument. Keine Behauptung.",
      pl: "Poparte dowodem w systemie — potwierdzeniem menedżera, wpisem w Dzienniku pracy lub sprawdzonym dokumentem. To nie jest deklaracja.",
      sv: "Underbyggd med belägg i systemet – en bekräftelse från en chef, en koppling till arbetsjournalen eller ett granskat dokument. Inget påstående.",
      da: "Underbygget med dokumentation i systemet – en leders bekræftelse, en kobling til arbejdsjournalen eller et gennemgået dokument. Ikke en påstand.",
    },
  },
  {
    title: {
      en: "Self-declared",
      lt: "Savideklaruota",
      ru: "Самозаявлено",
      nl: "Zelf opgegeven",
      de: "Selbst angegeben",
      pl: "Zadeklarowane",
      sv: "Självdeklarerad",
      da: "Selvangivet",
    },
    body: {
      en: "The worker's own statement of a skill. Useful and visible — but clearly marked as not yet verified, so no one is misled.",
      lt: "Paties darbuotojo nurodytas įgūdis. Naudingas ir matomas — bet aiškiai pažymėtas kaip dar nepatvirtintas, kad niekas nebūtų suklaidintas.",
      ru: "Заявление самого работника о навыке. Полезно и видно — но чётко помечено как непроверенное, чтобы никого не вводить в заблуждение.",
      nl: "De eigen verklaring van de werknemer over een vaardigheid. Nuttig en zichtbaar — maar duidelijk gemarkeerd als nog niet bevestigd, zodat niemand wordt misleid.",
      de: "Die eigene Angabe der Arbeitskraft zu einer Fähigkeit. Nützlich und sichtbar — aber klar als noch nicht bestätigt gekennzeichnet, damit niemand in die Irre geführt wird.",
      pl: "Własne oświadczenie pracownika o umiejętności. Przydatne i widoczne — ale wyraźnie oznaczone jako jeszcze niezweryfikowane, żeby nikogo nie wprowadzić w błąd.",
      sv: "Arbetstagarens egen uppgift om en färdighet. Användbar och synlig – men tydligt markerad som ännu inte verifierad, så att ingen vilseleds.",
      da: "Arbejdstagerens egen oplysning om en færdighed. Nyttig og synlig – men tydeligt markeret som endnu ikke verificeret, så ingen vildledes.",
    },
  },
];

export default async function SkillsPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  const l = resolveActiveLocale(locale);
  const skillProblems = SEO_PROBLEMS.filter((p) => SKILL_PROBLEM_KEYS.has(p.key));

  return (
    <div className="mx-auto max-w-container px-6 py-14 sm:px-12">
      <header className="max-w-3xl">
        <p className="font-mono text-meta uppercase tracking-label text-brand-blue">
          {pick(INTRO.eyebrow, l)}
        </p>
        <h1 className="mt-3 font-display text-4xl font-bold tracking-tightest text-text-primary sm:text-5xl">
          {pick(INTRO.title, l)}
        </h1>
        <p className="mt-4 text-sm leading-relaxed text-text-secondary sm:text-base">
          {pick(INTRO.subcopy, l)}
        </p>
      </header>

      <section className="mt-12">
        <h2 className="font-display text-2xl font-bold text-text-primary">
          {pick(INTRO.cardsTitle, l)}
        </h2>
        <ul className="mt-6 grid gap-4 sm:grid-cols-2">
          {CARDS.map((c) => (
            <li
              key={pick(c.title, "en")}
              className="rounded-card border border-border-subtle bg-surface-1 p-5"
            >
              <h3 className="font-display text-base font-semibold text-text-primary">
                {pick(c.title, l)}
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-text-secondary">
                {pick(c.body, l)}
              </p>
            </li>
          ))}
        </ul>
      </section>

      <section className="mt-12">
        <h2 className="font-display text-2xl font-bold text-text-primary">
          {pick(INTRO.problemsTitle, l)}
        </h2>
        <ul className="mt-6 grid gap-4 lg:grid-cols-2">
          {skillProblems.map((p) => (
            <li
              key={p.key}
              className="rounded-card border border-border-subtle bg-surface-1 p-5"
            >
              <h3 className="font-display text-base font-semibold text-text-primary">
                “{pick(p.question, l)}”
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-text-muted">
                {pick(p.pain, l)}
              </p>
              <p className="mt-2 text-sm leading-relaxed text-text-secondary">
                {pick(p.help, l)}
              </p>
            </li>
          ))}
        </ul>
      </section>

      <section className="mt-12 flex flex-wrap gap-3">
        <Link href="/worker-intake" className={buttonLinkClassName()}>
          {pick(CTA_PROFILE, l)}
        </Link>
        <TrackedCta href="/company-need" ctaId="skills_need" audience="companies" className={buttonLinkClassName("secondary")}>
          {pick(CTA_EMPLOYERS, l)}
        </TrackedCta>
      </section>
    </div>
  );
}
