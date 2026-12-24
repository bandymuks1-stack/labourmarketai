import {
  DA_OCCUPATION_STEM_SOURCE,
  DA_PROFESSION_STATEMENT_ANCHOR_SOURCE,
  DA_SEEK_VERB_SOURCE,
  DA_TRADE_STEM_SOURCE,
  SV_COMPOUND_PREFIX_SOURCE,
  TRADE_STEM_SOURCE,
} from "@/lib/structuring/role-label";
import { DA_PRESENT_ACTIVITY_VERB_SOURCE } from "@/lib/structuring/value-statement";
import { DA_WORD_NUMBER_SOURCE, WORD_NUMBER_SOURCE } from "@/lib/structuring/word-numbers";

import type { ConversationIntent } from "./intent-router";
import { NOT_WITHOUT_PAY_SOURCE, PAY_FIGURE_SOURCE } from "./pay-figure-source";

/**
 * THE DANISH PATTERNS OF THE CHAT ROUTER (da activation) — pure data, one list
 * per intent of `intent-router.ts`, which stays the ONE router: it builds these
 * with `da()` and adds them to the rule of the same intent, so they are scored
 * beside every other language's patterns.
 *
 * They count only in a sentence `looksDanish` reads as Danish, for the reason
 * written at the router's `sv()`: "er", "mit", "mine", "vis" and "for" are
 * other languages' words. Each list mirrors the Swedish one of its intent.
 *
 * Sources are written as the router folds a sentence: lower case, å → a,
 * ø → o. `fold` keeps æ, so it is written `(?:æ|ae)` — how it is typed with
 * and without the letter.
 */
export interface DanishPattern {
  readonly source: string;
  readonly weight: number;
  /** Not counted when the sentence also seeks work or workers — `Pattern.noSeek`. */
  readonly noSeek?: true;
}

const w = (source: string, weight: number): DanishPattern => ({ source, weight });
const noSeek = (source: string, weight: number): DanishPattern => ({ source, weight, noSeek: true });

/** "jeg søger", "vi leder efter", "har brug for" — the sentence also seeks. */
export const DA_SEEK_GUARD_SOURCE = "\\bsoger\\b|\\bleder\\s+efter|\\bbrug\\s+for\\b|\\bmangler\\b";
/** "Hjælp mig med at komme i kontakt" — a contact request that names nobody. */
export const DA_BARE_CONTACT_SOURCE = "\\bhj(?:æ|ae)lp\\s+mig\\b[^?.!]{0,24}(?:kontakt|skrive|na\\s+)";
/** "udfyld timesedlen / dagbogen". */
export const DA_FILL_WORK_RECORD_SOURCE =
  "\\b(?:udfyld(?:e|er|te)?|fyld(?:e|er)?)\\b[^?.!]{0,40}?(timese[dt]|rapport|dagbog|arbejdslog|journal)";
/** "registrer mit arbejde", "indfør timerne". */
export const DA_JOURNAL_REQUEST_SOURCE =
  "(registrer|indfor|skriv\\s+ind|noter)\\w*\\s*.{0,20}(arbejd|job|time)";
/** "Ændr min tilgængelighed". */
export const DA_AVAILABILITY_CHANGE_SOURCE =
  "\\b((?:æ|ae)ndr|opdater|ret|indstil)\\w*\\b.{0,24}tilg(?:æ|ae)ngelighed";

const RENAME_ORG_DA = "(firma|virksomhed|organisation|bureau|selskab)";
const OFFER_TEAM_GAP = "(?:(?!kandidat|medarbejder|arbejder)[^\\s]+\\s+){0,3}?";
/** A figure paid per hour or day: "200 kr. i timen", "1500 kr. om dagen". */
const SMALL_RATE_DA =
  "(?<!\\d|\\d[.,])(?!\\d{4})\\d[\\d.,]*\\s*(€|eur\\w*|kr\\.?|kroner|dkk)?\\s*(/|per|pr\\.?|i|om)\\s*(time\\w*|dag\\w*)";

export const DANISH_INTENT_PATTERNS: Readonly<Partial<Record<ConversationIntent, readonly DanishPattern[]>>> = {
  "offer-capacity": [
    w("(vi\\s+har(?!\\s+brug)|har\\s+vi(?!\\s+brug)|jeg\\s+har(?!\\s+brug)|raader|rader)\\s*.{0,10}[0-9]{1,4}(?![0-9])(?!\\s*(time|dag|uge|maned|ar\\b|ars\\b))\\s*.{0,30}(ledig|til\\s+radighed|tilg(?:æ|ae)ngelig)", 10),
    w(`(vi\\s+har(?!\\s+brug)|har\\s+vi(?!\\s+brug))\\s*.{0,16}[0-9]{1,4}(?![0-9])(?!\\s*(time|dag|uge|maned|ar\\b|ars\\b))\\s*.{0,24}(?:${TRADE_STEM_SOURCE}|${DA_TRADE_STEM_SOURCE})`, 9),
    w("(vi\\s+har(?!\\s+brug)|har\\s+vi(?!\\s+brug))\\s*.{0,20}([0-9]{1,4}|medarbejdere|personale|folk|sjak|team)\\w*\\s*.{0,40}(soger|leder\\s+efter)\\s*.{0,30}(job|arbejde|opgave|projekt)", 10),
    w("(soger|leder\\s+efter|find)\\s*.{0,20}(job|arbejde|opgaver|projekt)\\w*\\s*.{0,24}\\b(til|for)\\s+vores\\b\\s*.{0,24}(medarbejder|personale|folk|sjak|team|ansatte|hold)", 10),
    w("\\b(til|for)\\s+dem\\b\\s*.{0,20}(job|arbejde|opgave|projekt)", 10),
    w("(job|arbejde|opgaver)\\s+til\\s+dem\\b", 10),
    w("\\bvi\\s+kan\\b\\s*.{0,16}(tilbyde|stille|levere)\\s*.{0,16}([0-9]{1,4}|medarbejder|personale|sjak)", 10),
    w("(bemandingsfirma|bemandingsbureau|vikarbureau)\\w*\\s*.{0,40}\\bhar\\b\\s*.{0,10}[0-9]{1,4}", 9),
  ],
  "skill-gap": [
    w("(f(?:æ|ae)rdighed|kompetence|kvalifikation)\\w*\\s*.{0,16}(mangler|har\\s+jeg\\s+brug\\s+for)", 5),
    w("^\\s*hvad\\s+(mangler\\s+jeg|mangler\\s+der)(\\s+stadig|\\s+endnu)?\\s*\\??\\s*$", 6),
    w("\\bhvad\\s+(behover|bor|skal|ma)\\s+jeg\\s*.{0,8}l(?:æ|ae)re\\s*.{0,40}(arbejde|job)", 11),
    w("\\b(omskol|skifte\\s+(fag|branche)|omskoling)", 12),
  ],
  "journal-recent": [
    w("\\b(vis|abn)\\b\\s*.{0,24}(journal|dagbog)", 5),
    w("\\b(seneste|sidste)\\b\\s*.{0,18}(indl(?:æ|ae)g|notat|registrering|optegnelse)", 5),
    w("\\b(min|mit|mine)\\s+(arbejds)?(journal|dagbog)", 4),
    w("\\bhvor\\s+(mange|meget)\\s*.{0,24}(timer|arbejdede|arbejdet|jobbede)", 7),
    w("\\bhvad\\b\\s*.{0,24}(lavede\\s+jeg|arbejdede\\s+jeg|har\\s+jeg\\s+(lavet|arbejdet))", 7),
  ],
  "journal-skill": [
    w("^\\s*hvor\\s+(meget|mange\\s+timer|ofte|l(?:æ|ae)nge)\\s+har\\s+jeg\\s+(?!arbejdet|tjent|faet|tilbage|lmc|kredit)[^\\s]+", 8),
    w("^\\s*hvor\\s+(meget|ofte|l(?:æ|ae)nge)\\s+(?!arbejdede|jobbede|tjente|fik)[^\\s]+(ede|te)\\s+jeg\\b", 8),
    w("\\bhvor\\b\\s+(har\\s+jeg\\s+brugt|brugte\\s+jeg)", 8),
  ],
  "journal-skills-top": [
    w("(hvilke|hvilken|hvad\\s+for)\\s+.{0,12}(f(?:æ|ae)rdighed|kompetence|skill)[^\\s]*\\s*.{0,20}(brug|anvend)", 8),
    w("(hvilke|hvilken|hvad\\s+for)\\s+.{0,12}(f(?:æ|ae)rdighed|kompetence|skill)[^\\s]*\\s*.{0,24}(har\\s+jeg\\s+(faet|l(?:æ|ae)rt|opnaet|udviklet)|l(?:æ|ae)rte\\s+jeg)", 8),
  ],
  "journal-activities-top": [
    w("(aktivitet|opgave|syssel|arbejdsgang)[^\\s]*\\s*.{0,40}\\b(mest|flest)\\b", 8),
    w("\\b(mest|storstedelen)\\b\\s*.{0,24}\\b(tid|tiden)\\b", 8),
    w("\\bhvad\\b\\s*.{0,16}\\bmest\\b\\s*.{0,16}(arbejdede|lavede)", 8),
  ],
  "journal-confirmed": [
    w("^\\s*hvad\\s+(er\\s+)?(allerede\\s+)?(bekr(?:æ|ae)ftet|godkendt)", 8),
    w("^\\s*hvad\\s+(er\\s+)?(stadig\\s+)?(ikke\\s+(endnu\\s+)?(bekr(?:æ|ae)ftet|godkendt)|ubekr(?:æ|ae)ftet)", 8),
    w("\\bhvor\\s+(mange|meget)\\s*.{0,24}(bekr(?:æ|ae)fte|godkend)", 8),
    w("\\bhvilke\\s*.{0,16}(indl(?:æ|ae)g|registrering)[^\\s]*\\s*.{0,12}(bekr(?:æ|ae)fte|godkend)", 8),
  ],
  "journal-growth": [
    w("(v(?:æ|ae)kst|udviklings)[^\\s]*\\s*.{0,6}potential", 8),
    w("\\b(hvor|hvordan|hvad)\\b\\s*.{0,24}(kan\\s+jeg|kunne\\s+jeg)\\s*.{0,16}(vokse|udvikle|fordybe|blive\\s+bedre)", 8),
    w("\\b(hvad|hvilket|hvilke)\\s+(mere|andet|andre|ellers)\\b\\s*.{0,16}(kan\\s+jeg|kunne\\s+jeg)\\s*.{0,12}(arbejde|lave)", 9),
  ],
  "figures": [
    w("(godkend|bekr(?:æ|ae)ft)\\w*\\s*.{0,18}(time|indl(?:æ|ae)g|registrering)", 5),
    w("(forbered|udarbejd|lav|sammens(?:æ|ae)t)\\w*\\s*.{0,16}(rapport|opgorelse|oversigt)", 5),
  ],
  "projects": [
    w("\\b(vis|list)\\b\\s*.{0,15}projekt", 6),
    w("\\b(mine|vores)\\s+projekt", 6),
    w("\\bhvor\\s+er\\s*.{0,10}projekt", 5),
  ],
  "open-project": [
    w("\\babn\\b\\s*.{0,15}projekt", 5),
    w("(det\\s+her|dette)\\s+projekt", 4),
    w("\\bhvad\\s+(sker\\s+der|foregar)\\s*.{0,20}(projekt|byg|arbejdsplads)", 6),
  ],
  "candidates": [
    w("(hvor\\s+mange|hvilke|vores|abne|aktive)\\s+(?:[^\\s]+\\s+){0,2}?(behov|foresporgsler|bemandingsbehov)\\b", 8),
  ],
  "find-workers": [
    w("\\b(find|finde)\\b\\s*.{0,24}(medarbejder|arbejdere|personale|\\bfolk\\b|mennesker|fagfolk|handv(?:æ|ae)rker)", 6),
    w("(soger|mangler|leder\\s+efter|brug\\s+for)\\s*.{0,20}(sjak|\\bteam\\b|\\bhold\\b)\\w*\\s*.{0,24}(projekt|byg|arbejdsplads)", 8),
  ],
  "company-overview": [
    w("\\b(hvad\\s+sker\\s+der|hvad\\s+er\\s+nyt|hvad\\s+foregar\\s+der)\\b\\s*.{0,20}(firma|virksomhed|organisation)", 6),
    w("\\bhvordan\\s+gar\\s+det\\b\\s*.{0,16}(firma|virksomhed)", 5),
  ],
  "create-organization": [
    w("\\b(opret|oprette|registrer|registrere|start|starte|tilfoj)\\b\\s*.{0,24}(firma|virksomhed|organisation|selskab)", 6),
    w("(firma|virksomhed|organisation|selskab)\\w*\\s*.{0,24}\\b(opret|oprette|registrere|starte)\\b", 6),
  ],
  "rename-organization": [
    w(`\\b(skift|(?:æ|ae)ndr|ret)\\w*\\s+navn(et)?\\s+pa\\s+[^?]{0,30}${RENAME_ORG_DA}`, 9),
    w(`\\b((?:æ|ae)ndr|skift|ret|opdater)\\w*\\s+[^?]{0,20}(firmanavn|virksomhedsnavn|organisationsnavn|(firmaets|virksomhedens|organisationens|bureauets)\\s+navn|navnet\\s+pa\\s+[^?]{0,24}${RENAME_ORG_DA})`, 9),
    w(`\\bomdob\\w*\\s+[^?]{0,30}${RENAME_ORG_DA}`, 9),
    w("\\b((?:æ|ae)ndr|skift)\\s+(vores\\s+)?navn(et)?\\s+til\\b", 9),
  ],
  "invite-client": [
    w("\\b(inviter|invitere|tilfoj|tilfoje|tilknyt|tilknytte)\\b\\s*.{0,30}\\b(kunde(n|r|rne)?|klient|bygherre|opdragsgiver)\\b", 8),
    w("\\b(kunde(n|r|rne)?|klient)\\b\\s*.{0,24}(inviteres|invitere|tilfojes|tilfoje)", 8),
  ],
  "invite-candidate": [
    w("\\b(inviter|invitere|tilfoj|tilfoje)\\b\\s*.{0,30}(kandidat|medarbejder|arbejder|ansat|specialist)", 8),
    w("\\b(inviter|invitere|tilfoj|tilfoje)\\b\\s*.{0,30}\\b(til|pa|i)\\s+(vores\\s+|mit\\s+)?(team|hold)", 8),
  ],
  "client-demand": [
    w("^(?!.*(inviter|tilfoj)).*\\b(vis|mine|vores|hvilke)\\b.{0,20}\\bkunder(ne)?\\b", 8),
    w("\\bkunde\\w*\\s*.{0,24}(behov|foresporgs|bestilling|eftersporgs)", 7),
    w("(behov|foresporgs|bestilling)\\w*\\s*.{0,24}\\b(kunde|klient)", 7),
    w("\\bkunde\\w*.{0,40}(mangler|har\\s+stadig\\s+brug\\s+for|ikke\\s+besat)", 9),
  ],
  "propose-candidate": [
    w("\\b(foresla|foreslar|anbefal|anbefale)\\b\\s*.{0,24}(kandidat|medarbejder|arbejder|person|specialist)", 8),
  ],
  "proposal-status": [
    w("\\b(bes(?:æ|ae)ttelse|bemandingsstatus)\\w*", 7),
    w("\\bforslag\\w*\\s*.{0,20}(status|situation)", 7),
    w("\\b(status|stillingen)\\b\\s*.{0,20}(forslag|kandidat)", 7),
    w("\\bhvordan\\s+gar\\s+det\\b\\s*.{0,24}(forslag|kandidat)", 7),
  ],
  "learning-compass": [
    w("(l(?:æ|ae)rings|uddannelses|l(?:æ|ae)re|studie)\\w*\\s*.{0,10}kompas", 8),
    w("\\bhvad\\s+(skal|bor)\\s+jeg\\s*.{0,10}(l(?:æ|ae)re|studere|l(?:æ|ae)se)", 8),
  ],
  "invite-student": [
    w("\\b(inviter|invitere|tilfoj|tilfoje)\\b\\s*.{0,24}(studerende|elev|deltager|praktikant|l(?:æ|ae)rling|kursist)", 8),
  ],
  "programmes": [
    w("\\btildel\\w*\\s+(?:[^\\s]+\\s+){0,2}?(elev|studerende|deltager|kursist|l(?:æ|ae)rling)", 9),
    w("\\b(opret|oprette|registrer|registrere|nyt?|nye)\\b\\s*.{0,20}(program|kursus|uddannelse|\\bhold\\b|forlob)", 7),
    w("(program|kursus|uddannelse|forlob)\\w*\\s*.{0,16}\\b(oprette|registrere)\\b", 7),
    w("\\b(mine|vores)\\s+(program|kurser|hold|uddannelser|forlob)", 6),
    w("\\b(mine|vores)\\s+(studerende|elever|deltagere|kursister)", 9),
    w("\\bhvilke\\s+(studerende|elever|deltagere|kursister)", 9),
  ],
  "context": [
    w("\\bhvad\\s+ved\\s+du\\b", 5),
  ],
  "capabilities": [
    w("\\bhvad\\s+kan\\s+jeg\\s+(gore|lave|udrette)", 6),
    w("\\bhvad\\s+kan\\s+man\\s+(gore|lave)\\s+(her|i\\b)", 6),
    w("\\bhvad\\s+kan\\s+(vores|mit|min|den\\s+her|denne|dette)\\s+[^.]{0,20}(firma|virksomhed|organisation|skole|bureau|konto)", 6),
  ],
  "switch-context": [
    w("\\b(skift|skifte)\\s+(over\\s+)?til\\b", 5),
    w("tilbage\\s+til\\s+(mit\\s+|min\\s+)?(personlig|privat)", 5),
    w("\\b(arbejd|arbejde|handle|optr(?:æ|ae)de)\\s+(nu\\s+)?som\\s+(firma|virksomhed|arbejdsgiver|privatperson|organisation)", 5),
  ],
  "opportunities": [
    w("\\bmulighed", 4),
    w("\\bhvad\\s+passer\\s+(til\\s+mig|mig)", 3),
  ],
  "interest-inbox": [
    w("\\bhvem\\s+.{0,24}(interesse|interesseret|svaret|henvendt\\s+sig)", 6),
    w("\\bvist\\s+interesse", 6),
  ],
  "admin-approvals": [
    w("\\b(hvad|hvilke|hvilket)\\s+.{0,16}(godkende|attestere)", 6),
    w("\\b(godkendelse|attestation)", 4),
  ],
  "hours-import": [
    w("\\b(importer|importere|upload|uploade|indl(?:æ|ae)s)\\b\\s*.{0,20}(timeseddel|timesedler|timerapport|time|excel|xlsx)", 8),
    w("(timeseddel|timesedler|timer|excel)\\w*\\s*.{0,16}(importer|uploades|upload)", 8),
    w("\\b(upload|uploade|importer|importere|indfor|flyt)\\b\\s*.{0,28}(gaml|tidligere|historisk)\\w*\\s*.{0,20}(job|arbejd|time|data|historik|oplysninger)", 8),
  ],
  "timesheets": [
    w("\\b(timese[dt]|timerapport|tidsregistrering)", 6),
  ],
  "work-hours": [
    w("(arbejdstime|arbejdstid)", 5),
    w("\\babn\\b\\s*.{0,12}(timer|tider)", 4),
  ],
  "absences": [
    w("\\b(hvor\\s+mange|hvor\\s+meget)\\b\\s*.{0,24}(ferie|orlov|fridage)", 8),
    w("\\b(feriedage|feriesaldo|feriekonto|frav(?:æ|ae)r)", 6),
    w("\\bhvem\\s+(er\\s+)?(v(?:æ|ae)k|syg|sygemeldt|frav(?:æ|ae)rende|pa\\s+ferie)\\b", 8),
  ],
  "admin-requests": [
    w("(ansog\\w*|anmod\\w*|soge|tage|vil\\s+have|onsker)\\s*.{0,16}(ferie|orlov|fridag|barsel)", 6),
    w("\\b(ferieansogning|orlovsansogning|ferieanmodning)", 6),
  ],
  "documents": [
    w("\\b(udlober|gyldighed)", 5),
    w("\\b(certifikat|bevis(er|et|erne)?\\b|kursusbevis)", 4),
    w("(arbejdstilladelse|opholdstilladelse)", 4),
    w("\\bhvad\\s+(?:[^\\s]+\\s+){0,3}?(skal|behover|ma)\\s*.{0,24}(aflevere|vise|fremvise|medbringe|indsende)", 5),
    w("(aflevere|fremvise|medbringe|indsende|\\bhave\\b)\\s*.{0,16}(for\\s+at\\s+(arbejde|kunne\\s+arbejde)|til\\s+jobbet)", 6),
  ],
  "market-map": [
    w("(arbejdsmarkeds|markeds)kort", 8),
    w("kort\\w*\\s+over\\s+(arbejds)?marked", 8),
  ],
  "my-team": [
    w("\\b(mit|vores)\\s*.{0,12}(team|sjak|hold)\\b", 6),
    w("\\b(vis|abn)\\b\\s*.{0,14}(team|sjak|\\bholdet\\b)", 6),
    w("\\bkolleg(a|aer|aerne|er|erne|aen|en)\\b", 5),
  ],
  "activity": [
    w("\\b(notifikationer|notifikation|underretning(er)?|meddelelser)\\b", 5),
    w("\\bhvad\\s+er\\s+nyt\\b", 4),
  ],
  "create-project": [
    w("\\b(opret|oprette|start|starte|nyt?|nye)\\b\\s*.{0,20}(projekt|byggeri|arbejdsplads)", 8),
    w("(projekt|byggeri)\\w*\\s*.{0,16}\\b(oprettes|oprette|starte)\\b", 8),
  ],
  "agency-invites": [
    w("(bemanding|vikarbureau|rekrutteringsbureau|rekrutteringsfirma|\\bbureau)\\w*\\s*.{0,24}(inviteret|inviterede|inviterer|invitation)", 12),
    w("(inviteret|inviterede|invitation)\\w*\\s*.{0,24}(bemanding|vikarbureau|rekrutteringsbureau|rekrutteringsfirma|\\bbureau)", 12),
    w("\\b(del|dele|delt)\\b\\w*\\s*.{0,40}(bemanding|vikarbureau|rekrutteringsbureau|rekrutteringsfirma|\\bbureau)", 12),
  ],
  "propose-booking": [
    w("\\b(tilbyd\\w*|book|booke)\\b\\s*.{0,24}(job|arbejde|opgave|stilling|ans(?:æ|ae)ttelse)\\w*\\s*.{0,24}(kandidat|medarbejder|arbejder|person)", 14),
    w("\\b(book|booke)\\b\\s*.{0,20}(kandidat|medarbejder|arbejder)", 14),
  ],
  "agency-offers": [
    w("(bemanding|vikarbureau|rekrutteringsbureau|rekrutteringsfirma|\\bbureau)\\w*\\s*.{0,24}(foresla|tilbud|tilbyd|kandidat)", 9),
    w("(kandidat)\\w*\\s*.{0,28}(bemanding|vikarbureau|rekrutteringsbureau|rekrutteringsfirma|\\bbureau)", 9),
    w("(foreslaede|foreslaet|tilbudte)\\w*\\s*.{0,12}kandidat", 9),
  ],
  "add-document": [
    w("\\b(jeg\\s+har|har\\s+faet|fik|forny\\w*|tilfoj|tilfoje|upload|uploade|registrer|registrere)\\b\\s*.{0,40}(dokument|certifikat|kursusbevis|tilladelse|legitimation|korekort|\\bpas\\b|id06|\\ba1\\b)", 9),
    w("\\b(nyt?|nye)\\b\\s*.{0,10}(certifikat|kursusbevis|tilladelse|korekort|\\bpas\\b|id06|\\ba1\\b|legitimation)", 9),
  ],
  "what-changed": [
    w("\\bhvad\\s+(har\\s+|er\\s+)?((?:æ|ae)ndret|(?:æ|ae)ndrer|blevet\\s+(?:æ|ae)ndret|der\\s+(?:æ|ae)ndret)", 6),
    w("\\bsiden\\s+(i\\s*gar|igar)\\b", 3),
  ],
  "evidence-photos": [
    w("\\b(vis|se|abn|kig\\s+pa)\\b\\s*.{0,24}(\\bfoto|\\bbillede)", 8),
    w("(\\bfoto|\\bbillede|\\bfil(en|er|erne)?\\b)\\w*\\s*.{0,24}(uploadede|uploadet|gemt|gemte)", 8),
    w("(uploadet|uploadede|gemt|gemte)\\w*\\s*.{0,16}(\\bfoto|\\bbillede|\\bfil)", 8),
    w("\\b(det\\s+her|dette)\\s+(foto|billede)", 8),
    w("\\bgalleri", 8),
  ],
  "cv-export": [
    w("\\b(download|downloade|hent|hente|eksporter|eksportere|udskriv|print)\\b\\s*.{0,16}\\bcv\\b", 8),
  ],
  "cv-view": [
    w("^(?!.*(upload|importer)).*\\b(arbejdshistorik|erhvervshistorik|karrierehistorik)\\b", 9),
    w("\\b(vis|se|abn|kig\\s+pa)\\b\\s*.{0,16}\\bcv\\b", 8),
    w("\\bhvor\\s+(er|finder\\s+jeg|ligger)\\b\\s*.{0,20}\\bcv\\b", 8),
    w("(hvad\\s+star|viser)\\s*.{0,16}\\bcv\\b", 8),
  ],
  "add-task": [
    w("\\b(tilfoj|tilfoje|opret|oprette|ny|nye)\\b\\s*.{0,16}(opgave|arbejdsopgave)", 9),
  ],
  "who-available": [
    w("\\bhvem\\b\\s+.{0,24}?(ledig|tilg(?:æ|ae)ngelig|til\\s+radighed|kan\\s+arbejde)", 9),
    w("^(?!.*(brug\\s+for|soger|mangler|leder)).*\\b(mine|vores)\\s+(medarbejdere|ansatte|arbejdere)", 8),
    w("(vi\\s+har|jeg\\s+har|har\\s+vi)\\s*.{0,30}(medarbejdere|ansatte|arbejdere)", 5),
    w("(ledige|tilg(?:æ|ae)ngelige)\\s+(medarbejdere|arbejdere|personer|folk)", 8),
    w("\\b(hvilke|hvem)\\b\\s+.{0,24}?(medarbejdere|ansatte|arbejdere|personale)\\w*\\s*.{0,24}?(ledig|tilg(?:æ|ae)ngelig|til\\s+radighed|ikke\\s+optaget)", 9),
    w("\\b(hvem|hvilke)\\b\\s+(?!jeg\\b)(?:[^\\s]+\\s+){0,3}?(arbejder|jobber)\\b(?!\\s+jeg\\b)", 9),
  ],
  "move-worker": [
    w("\\b(flyt|flytte|omplacer)[^\\s]*\\s+.{0,40}projekt", 12),
  ],
  "who-verifies-work": [
    w("\\bhvem\\s+.{0,20}?(kan|kunne)\\s*.{0,28}?(bekr(?:æ|ae)fte|verificere|bevidne)", 12),
    w("\\bhvem\\s+.{0,24}?(sende|sender|aflevere|indberette|rapportere)\\w*\\s*.{0,24}?(arbejd|job|time)", 12),
    w("\\bhvem\\s+.{0,20}?(bekr(?:æ|ae)fter|verificerer|skal\\s+bekr(?:æ|ae)fte)\\s*.{0,20}?(mit|min|mine|arbejd|job)", 12),
  ],
  "confirm-work": [
    w("\\b(bekr(?:æ|ae)fte?|godkende?|attestere?)\\b\\s*.{0,30}?(arbejd|job|indl(?:æ|ae)g|time|journal|dagbog)", 10),
    w("\\bhvad\\s+.{0,12}?(skal|mangler|venter\\s+pa)\\s+.{0,12}?bekr(?:æ|ae)ft", 12),
  ],
  "project-readiness": [
    w("\\bhvad\\s+.{0,12}?(mangler|savner)\\s*.{0,30}?(projekt|team|sjak|byggeri)", 12),
    w("\\ber\\s+.{0,14}?(team|sjak|hold|personale|folk)\\w*\\s*.{0,16}?(klar|parat|forberedt)", 12),
  ],
  "task-status": [
    w("\\b(opgave|arbejdsopgave)\\w*\\s*.{0,60}?\\b(klar|f(?:æ|ae)rdig|lavet|afsluttet|udfort|pabegyndt|startet|fast\\b|blokeret|stoppet)", 10),
    w("\\b(blev\\s+f(?:æ|ae)rdig\\s+med|afsluttede|f(?:æ|ae)rdiggjorde|begyndte\\s+(med|pa)|startede)\\b\\s*.{0,20}?opgave", 10),
  ],
  "project-risk": [
    w("(projekt|arbejde|opgave|job)\\w*\\s*.{0,24}?(forsink|er\\s+bagud|i\\s+fare|truet|i\\s+risiko)", 11),
    w("\\bhvordan\\s+gar\\s+det\\b\\s*.{0,20}?projekt", 10),
  ],
  "stage-status": [
    w("\\b(etape(n|r|rne)?|fase(n|r|rne)?)\\b\\s+.{0,40}\\b(klar|f(?:æ|ae)rdig|afsluttet|gennemfort|pabegyndt|startet|i\\s+gang|fast\\b|blokeret|stoppet)", 9),
    w("\\b(f(?:æ|ae)rdig|afsluttet|pabegyndt|startede|begyndte)\\w*\\s+.{0,20}\\b(etape|fasen)", 9),
  ],
  "log-work": [
    w(`${DA_FILL_WORK_RECORD_SOURCE}`, 12),
    w("\\b(arbejdede|jobbede)\\b", 3),
    w("\\bjeg\\s+har\\s+arbejdet\\b|\\bhar\\s+jeg\\s+arbejdet\\b", 3),
    w("\\bfra\\s*(?:kl\\.?\\s*)?\\d{1,2}(?:[:.]\\d{2})?\\D{0,4}til\\s*(?:kl\\.?\\s*)?\\d{1,2}", 3),
    w(`(?:\\d{1,2}\\s*|\\b(?:${WORD_NUMBER_SOURCE}|${DA_WORD_NUMBER_SOURCE})\\s+)(timer?\\b)`, 2),
    noSeek("\\b(idag|i\\s+dag|igar|i\\s+gar)\\b.{0,80}\\d{1,2}([.,]\\d)?\\s*timer?\\b", 2),
    w("\\b(pause|frokostpause)\\b", 1),
    w("\\b(byggepladsen|arbejdspladsen)\\b", 1),
    w("\\b(registrer|registrere|indfor|skriv\\s+ind|noter)\\b\\s*.{0,20}(arbejd|job|time|dag)", 4),
    w("(arbejde|arbejdet|jobbet|timer|timerne)\\s*.{0,16}\\b(registrer|registrere|indfore|notere)\\b", 4),
    w("\\d+([.,]\\d+)?\\s*(stk\\b|styk|kvm\\b|m2\\b)", 3),
  ],
  "correct-work": [
    w("^\\s*ikke\\s+\\d+([.,]\\d+)?\\s*(timer?|t)?\\s*,?\\s*men\\s+\\d+", 9),
    w("\\b(ret|rette|korriger|korrigere)\\b.{0,30}(indl(?:æ|ae)g|time|registrering)", 9),
    w("\\b(?:æ|ae)ndr(?:e)?\\s+(dagens\\s+|mit\\s+|min\\s+|mine\\s+)?(indl(?:æ|ae)g|timer|registrering)", 9),
  ],
  "skill-statement": [
    noSeek("\\b(har\\s+l(?:æ|ae)rt|l(?:æ|ae)rte|behersker)\\b", 6),
  ],
  "open-tasks": [
    w("\\b(hvilke|vis|list|hvor\\s+mange)\\b.{0,24}opgave", 9),
    w("\\bopgave\\w*.{0,20}(abne|tilbage|ikke\\s+f(?:æ|ae)rdige|venter)", 8),
  ],
  "saved-opportunities": [
    w("\\b(gemte|gemt|bogm(?:æ|ae)rkede)\\w*.{0,24}(job|annonce|mulighed|stilling|opslag)", 9),
    w("(job|annonce|opslag)\\w*.{0,24}(jeg\\s+(har\\s+)?gemt|som\\s+jeg\\s+gemte)", 9),
  ],
  "language-statement": [
    noSeek("\\b(taler|snakker|kan|behersker)\\b.{0,30}\\b(engelsk|svensk|tysk|russisk|litauisk|lettisk|estisk|nederlandsk|hollandsk|dansk|norsk|polsk|ukrainsk)\\b", 7),
  ],
  "pay-statement": [
    noSeek(`\\b${NOT_WITHOUT_PAY_SOURCE}(lon|lonnen|lon(forventning|krav|onske)\\w*|manedslon\\w*|timelon\\w*|vederlag\\w*)\\b.{0,60}${PAY_FIGURE_SOURCE}`, 7),
    noSeek("\\b(mindst|minimum)\\s+\\d[\\d\\s.]{2,}\\s*(kr|kroner|dkk)\\b", 7),
  ],
  "availability": [
    noSeek("\\bkan\\s+(begynde\\s+at\\s+)?(arbejde|jobbe)\\s+(?:(?:i|pa|hos)\\s+[^\\s]+\\s+){0,2}(fra|efter|n(?:æ|ae)ste|i\\s+morgen|om)\\b", 5),
    noSeek("\\bkan\\s+(begynde|starte|tiltr(?:æ|ae)de)\\s+(?:(?:i|pa|hos)\\s+[^\\s]+\\s+){0,2}(fra|efter|n(?:æ|ae)ste|pa|om|straks|i\\s+morgen)\\b", 5),
    noSeek("\\b(er|bliver)\\s+(ledig|tilg(?:æ|ae)ngelig|til\\s+radighed)\\s+(?:(?:i|pa|hos)\\s+[^\\s]+\\s+){0,2}(fra|efter|n(?:æ|ae)ste|om)\\b", 5),
    w("\\b((?:æ|ae)ndr|opdater|ret|indstil)\\b.{0,24}(tilg(?:æ|ae)ngelighed|ledighed)", 6),
  ],
  "offer-value": [
    noSeek(`\\b(?:${DA_PRESENT_ACTIVITY_VERB_SOURCE})\\b`, 5),
    w("\\b(s(?:æ|ae)lge|s(?:æ|ae)lger|s(?:æ|ae)lges|til\\s+salg)\\b", 4),
    w("\\b(tilbyd|tilbyde|tilbyder)\\b\\w*\\s*.{0,24}(tjeneste|service|ydelse)", 6),
    w("\\b(vil|kan)\\s*.{0,16}\\btilbyde\\b", 6),
  ],
  "need-workers": [
    w(`(${DA_SEEK_VERB_SOURCE})\\s+(?:(?![^\\s]*job|arbejde|stilling|ans(?:æ|ae)ttelse|praktik|opgave)[^\\s]+\\s+){0,3}?${SV_COMPOUND_PREFIX_SOURCE}(?:${TRADE_STEM_SOURCE}|${DA_TRADE_STEM_SOURCE}|${DA_OCCUPATION_STEM_SOURCE})`, 6),
    w("(brug\\s+for|soger|leder\\s+efter|vil\\s+ans(?:æ|ae)tte|rekrutterer|mangler)\\s+(?:(?!job|arbejde\\b)[^\\s]+\\s+){0,3}?(personale|medarbejdere|arbejdere|arbejdstagere|folk|mennesker|personer|arbejdskraft|ansatte|en\\s+medarbejder|en\\s+arbejdstager)\\b", 6),
    w("\\b(brug\\s+for|soger|leder\\s+efter|mangler)\\s+[0-9]{1,4}\\s+(?!(time|dag|uge|maned|ar\\b))", 3),
    w("\\b(ans(?:æ|ae)tte|rekruttere|rekrutterer|rekruttering)\\b", 3),
  ],
  "need-service": [
    w("\\bnogen\\s*,?\\s+(der|som|til\\s+at)\\s+(kan\\s+)?(reparere|reparerer|fikse|fikser|ordne|ordner|gore\\s+rent|male|maler|montere|monterer|installere|installerer|skifte|skifter|klippe|klipper|flytte|flytter|rense|renser|lave|laver)", 6),
    w("(brug\\s+for|soger|leder\\s+efter|bestille)\\s+(?:[^\\s]+\\s+){0,3}?(bogforingstjeneste|bogholderiservice|bogforing|rengoringsservice|rengoring|flytteservice|flyttehj(?:æ|ae)lp|reparation|renovering|malerarbejde|hj(?:æ|ae)lp\\s+til)", 13),
  ],
  "offer-team": [
    w(`\\btilbyd\\w*\\s+${OFFER_TEAM_GAP}(team|sjak|hold)\\b`, 12),
  ],
  "find-partners": [
    w("(?:\\bfinde?\\b|\\bsoger\\b|\\bleder\\s+efter\\b|\\bbrug\\s+for\\b|\\bvil\\b)\\s+(?:(?!job|work|arbejd)[^\\s]+\\s+){0,3}?(?:[^\\s]{0,18}partner[^\\s]*|leverandor[^\\s]*|underleverandor[^\\s]*|underentreprenor[^\\s]*|tjenesteudbyder[^\\s]*)", 15),
  ],
  "new-jobs": [
    w("\\bnye\\s+(?:ledige\\s+)?(?:job|stillinger|jobopslag|jobannoncer|annoncer|opgaver|muligheder)\\b", 15),
  ],
  "find-work": [
    w("\\bjeg\\b.{0,40}\\b(soger|leder\\s+efter|vil\\s+have|mangler|har\\s+brug\\s+for)\\s+(?:[^\\s]+\\s+){0,3}?([^\\s]*job(bet)?|arbejde|ans(?:æ|ae)ttelse|en\\s+stilling)\\b", 10),
    w("\\bsoger\\s+(?:[^\\s]+\\s+){0,2}?([^\\s]*job|arbejde)\\b", 3),
    w("\\b(find|finde)\\b\\s+(mig\\s+)?(et\\s+)?(job|arbejde)\\b", 3),
    w("\\bvil\\s+(gerne\\s+)?(arbejde|have\\s+(et\\s+)?job)", 3),
    w("\\b(job|arbejde)\\b", 1),
    w("\\b(ledige\\s+(job|stillinger)|jobopslag|jobannonce)", 2),
    w("\\b(danmark|sverige|norge|tyskland|nederlandene|holland)\\b", 1),
  ],
  "profession-statement": [
    w("(?<![-./\\d])(19|20)\\d{2}(?![-./]\\d{1,2}(?!\\d))\\s*(-|–|—|til)\\s*((19|20)\\d{2}|now|present|nu|i\\s+dag)(?=.*(arbejde(de|t)|jobbede))", 8),
    w("(arbejdede|arbejdet|jobbede).*(?<![-./\\d])(19|20)\\d{2}(?![-./]\\d{1,2}(?!\\d))\\s*(-|–|—|til)\\s*((19|20)\\d{2}|now|present|nu|i\\s+dag)", 8),
    noSeek(`\\b(${DA_PROFESSION_STATEMENT_ANCHOR_SOURCE})\\s+(?:[^\\s]+\\s+){0,2}?${SV_COMPOUND_PREFIX_SOURCE}(${DA_OCCUPATION_STEM_SOURCE}|${TRADE_STEM_SOURCE}|${DA_TRADE_STEM_SOURCE})`, 6),
  ],
  "player-card": [
    w("\\b(vis|abn)\\b\\s*.{0,14}\\bkort(et)?\\b", 7),
    w("\\bmit\\s+kort(et)?\\b", 6),
    w("\\b(mine|mit)\\s+(fag|erhverv)\\b", 7),
    w("\\bmine\\s+(f(?:æ|ae)rdigheder|kompetencer)\\w*.{0,20}(bekr(?:æ|ae)ftet|verificeret|bekr(?:æ|ae)ftede)", 8),
  ],
  "experiences": [
    w("\\b(anmeldelse(r|n|rne)?|bedommelse(r|n|rne)?)\\b", 6),
    w("\\b(give|skrive|afgive|giv|skriv)\\b\\s*.{0,14}(anmeldelse|bedommelse|vurdering)", 7),
    w("\\b(anmeldelser|erfaringer)\\s+(om|med|af)\\s+mig\\b", 7),
  ],
  "current-work": [
    w("\\bhvor\\s+(arbejder|jobber)\\s+jeg\\b", 7),
  ],
  "engagements": [
    w("\\bmed\\s+hvem\\b\\s*.{0,14}(arbejder|jobber)", 7),
    w("\\bhvem\\s+(arbejder|jobber)\\s+jeg\\s+(sammen\\s+)?(med|for|hos)\\b", 10),
    w("\\bhvem\\s+(arbejder|jobber)\\s+(for|hos)\\s+(os|mig)\\b", 10),
    w("\\bafslut\\b\\s*.{0,20}(ans(?:æ|ae)ttelse|opgave|arbejdsforhold)", 8),
  ],
  "messages-view": [
    w("\\b(vis|abn)\\b\\s*.{0,14}besked", 6),
    w("\\bmine\\s+besked", 5),
    w("\\bul(?:æ|ae)st", 4),
  ],
  "invitations": [
    w("\\bmine\\s+invitation(er)?", 6),
    w("\\bhvem\\s+(har\\s+)?(inviteret|inviterede|inviterer)\\s+mig\\b", 6),
    w("\\b(jeg\\s+har\\s+faet|jeg\\s+fik)\\s+(en\\s+)?invitation", 6),
  ],
  "translate": [
    w("\\b(overs(?:æ|ae)t|overs(?:æ|ae)tte|overs(?:æ|ae)ttelse)", 4),
  ],
  "open-conversation": [
    w(`${DA_BARE_CONTACT_SOURCE}`, 10),
    w("\\b(?:abn\\s+(?:en\\s+)?(?:samtale|chat)\\s+med|chat\\s+med|snak\\s+med|tal\\s+med|kontakt|skriv\\s+til)\\s+(?!den\\b|det\\b|dette\\b|denne\\b|mig\\b|os\\b|arbejdsgiver|firma|virksomhed)[^\\s]{3,}", 10),
  ],
  "write-employer": [
    w("\\bskriv\\b", 2),
    w("\\b(skriv|send\\s+(en\\s+)?besked)\\b\\s*.{0,24}(arbejdsgiver|firma|virksomhed)", 3),
    w("(arbejdsgiveren|til\\s+(firmaet|virksomheden))", 2),
  ],
  "reminder": [
    w("\\b(pamind|husk\\s+mig\\s+pa|mind\\s+mig\\s+om)", 3),
  ],
  "calendar-view": [
    w("\\bhvornar\\b.{0,20}(mode|moder|modet|vagt|skift|begivenhed)", 3),
    w("\\bkalender(en)?\\b", 3),
    w("\\bhvad\\b.{0,30}\\b(idag|i\\s+dag)\\b", 3),
    w("(i\\s+morgen|imorgen|morgendagens)\\s*.{0,24}(plan|skema|dagsorden)", 3),
    w("\\b(mit|min|dagens)\\s+(skema|plan)\\b", 2),
    w("\\bmode(t|r)?\\b", 1),
  ],
  "cv": [
    w("\\b(upload|uploade|vedh(?:æ|ae)ft|vedh(?:æ|ae)fte|importer|importere)\\b\\s*.{0,16}\\bcv\\b", 8),
    w("\\bcv\\b\\s*.{0,16}(uploades|uploade|vedh(?:æ|ae)fte)", 8),
  ],
  "employer-visibility": [
    w("\\bsynlig", 5),
    w("\\bhvem\\s+(ser|kan\\s+.{0,12}se)\\b\\s*.{0,16}profil", 7),
    w("arbejdsgiver[^\\s]*\\s*.{0,24}\\b(se|ser)\\b", 6),
    w("\\b(skjul|gem)\\b\\s*.{0,16}profil", 6),
  ],
  "profile": [
    w("\\bf(?:æ|ae)rdighed", 2),
    w("\\btilfoj\\s+.{0,12}(sprog|erfaring|uddannelse)", 2),
    w("\\bsprog\\b", 1),
  ],
  "lmc": [
    w("\\bhvor\\s+meget\\s*.{0,20}(kredit|saldo)", 4),
  ],
  "accept-offer": [
    w("\\b(accepterer|accepteret|accepter|siger\\s+ja\\s+til|takker\\s+ja\\s+til|tager\\s+imod|antager)\\b\\s*.{0,30}(tilbud|invitation|booking|jobbet|opgaven)", 6),
    w("^\\s*(jeg\\s+)?(accepterer|siger\\s+ja|takker\\s+ja)\\s*[.!]*\\s*$", 5),
  ],
  "offers": [
    w("\\btilbud", 3),
    w("\\bbooking", 2),
  ],
  "next-action": [
    w("\\bhvad\\s+(skal|bor|ma)\\s+jeg\\s+(gore|lave)\\s+(nu|sa|derefter|bagefter|herefter|som\\s+det\\s+n(?:æ|ae)ste)\\b", 3),
    w("\\bhvad\\s+(mere|andet|ellers)\\s+(skal|mangler|behover)\\s+jeg\\b", 3),
    w("\\bn(?:æ|ae)ste\\s+(skridt|trin)", 2),
  ],
  "resume": [
    w("\\bhvor\\s+(slap|stoppede|sluttede)\\s+jeg\\b|\\bhvor\\s+var\\s+jeg\\b", 3),
  ],
  "commercial": [
    w("^(?!.*(tilfoj|upload|importer))(?!.*(udlober|slutter|ophorer)).*\\b(mine|vores|min|vis|abn)\\b\\s+.{0,16}(kontrakt|aftale)", 6),
    w("\\b(mine|vores|vis)\\s+.{0,12}(ordre(r|rne)?\\b|bestilling)", 5),
  ],
  "billing-plan": [
    w("\\b(mine|vores|min)\\s+.{0,12}(betaling|faktura)", 5),
  ],
};

/** The router's `OWN_RATE_FALLBACK` in Danish: a rate said as the person's own pay. */
export const DANISH_OWN_RATE: readonly DanishPattern[] = [
  noSeek(`\\b(lon|lonnen|timelon\\w*|vederlag\\w*)\\b.{0,60}${SMALL_RATE_DA}`, 7),
];

/** The router's `MAP_FALLBACK` in Danish. */
export const DANISH_MAP: readonly DanishPattern[] = [
  w("\\bpa\\s+kortet\\b", 4),
  w("^(?!.*(kunde|klient)).*\\b(vis|hvor|hvad)\\b\\s+.{0,30}?\\beftersporgslen\\b", 8),
  w("\\bhvad\\b\\s+.{0,30}?(planlagt|kommende|pa\\s+vej)\\S*\\s+.{0,30}?maned", 8),
];
