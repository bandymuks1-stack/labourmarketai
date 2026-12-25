# 0035 — Achievements, divisions, leagues and team results come from real activity; no universal score of a person (binding, owner decision 2026-12-19)

**Status:** binding. It applies to every agent, every future PR, every locale and every role.

## The owner's words (chat, 2026-12-19)

> „Nesusiaurinkite pasiekimų, divizionų ir lygų sistemos dėl neteisingai interpretuojamo draudimo
> reitinguoti žmones.“
>
> „Profesiniai pasiekimai, patvirtintų valandų etapai, kompetencijų progresas, divizionai, lygos ir
> komandų rezultatai yra numatyta projekto vizijos dalis. Juos išsaugokite ir plėtokite pagal realius
> duomenis.“
>
> „Negalima vienu universaliu balu vertinti žmogaus vertės, tačiau galima objektyviai vertinti
> konkrečios profesinės veiklos rezultatus.“

## Rule 1: these are part of the product

Professional achievements, steps of confirmed hours, competence progress, divisions, leagues and team
results are built and kept. They are not removed, hidden or renamed away because of the rule against
ranking people. The words "lyga" / "league" and "divizionas" / "division" may be shown to users in every
locale.

## Rule 2: real activity only

Every one of them is derived from recorded activity in the one history (decision 0025): work recorded,
work confirmed by another party, competences used and confirmed, projects, teams. Self-declared data
alone produces no achievement, no step and no place in a division or a league. Evidence states stay
apart (decision 0023). Unknown is said as unknown and never shown as zero. Nothing is invented to fill a
table.

## Rule 3: the result of a concrete professional activity, never the worth of a person

- A result always names what it measures: the profession or kind of work, the activity, the period and
  the source of the figure (for example "plytelių klojimas · patvirtintos valandos · 2026 m.").
- A person or a team can stand in several divisions and leagues at once, one per profession or kind of
  work. They are never combined.
- There is no single number, level, place or label that summarises a person, a company or a team across
  activities. `PRODUCT_CONSTITUTION` §10 and `PLATFORM_DOCTRINE` §19 (a) stay in force: no
  `overall_score`, no OVR, no global rank of a human being, no table of worth.
- Every figure can be opened down to the records it comes from.

## How this reads with the earlier rules

- `PLATFORM_DOCTRINE` §19 („Žmonių mes niekada nereitinguojame“) forbids ranking **people as people**.
  It does not forbid stating and comparing the objective results of a concrete professional activity.
  §19 is not changed.
- The owner decision of 2026-09-30 removed game and sports vocabulary from the public product. This
  decision supersedes it for two words only: league and division. The rest stays banned in user-facing
  text: player and player card, playing field, gamification. `PRODUCT_VISION_LOCK_V1` already says:
  „Lygos nėra žaidimas. Jos yra reputacijos ir motyvacijos sistema. Jos remiasi tik realia veikla.“
- Privacy and isolation are unchanged: a person's results are shown to others only within the access
  rules and the person's own visibility choices (decisions 0024 and 0033).

## Enforcement

- `apps/web/lib/guards/no-gamification-terms.test.ts`: league and division are allowed; the other game
  and sports terms stay banned.
- The no-universal-score guards stay as they are.
