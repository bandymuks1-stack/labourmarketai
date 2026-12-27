import { isUuid } from "@/lib/organization-evidence/evidence-media-model";
import { PROFESSION_SLUGS } from "@/lib/taxonomy/profession-skills";

/**
 * DOORS BETWEEN THE VISION SURFACES (FN-11.3; vision §1.15 V, VI, X, XVIII).
 *
 * The person's card, the direction tab, the world map, a project's team and
 * the move simulation read the same rows; these are the addresses that lead
 * from one to the next. One module, so a door and the page that answers it
 * agree on the parameter's name and on what it may carry.
 *
 * A door carries only an id its page already holds for the viewer, and the
 * destination decides access again: an address grants nothing.
 *
 * Pure, client- and server-safe.
 */

/** The profile's direction block (Future Command, Career Universe). */
export const DIRECTION_TAB_HREF = "/dashboard/profile?tab=direction";

/** The one map. */
export const MARKET_MAP_HREF = "/dashboard/market-map";

/** The map's layer of public vacancies (`StaticLayerKey` in world-discovery). */
export const MAP_VACANCY_LAYER = "jobs";

/** Names the profession whose public vacancies the map's vacancy layer shows. */
export const MAP_PROFESSION_PARAM = "profession";

/**
 * The profession a map address asks for: a catalogue slug given once, else
 * null. A person's own words are never a slug (the vacancy read takes a
 * catalogue slug only).
 */
export function mapProfessionParam(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const slug = raw.trim();
  return PROFESSION_SLUGS.includes(slug) ? slug : null;
}

/**
 * The map opened on the public vacancies of one profession. Null for a slug
 * the catalogue does not carry: the map would answer with another profession.
 */
export function professionMapHref(professionSlug: string | null | undefined): string | null {
  const slug = mapProfessionParam(professionSlug);
  if (!slug) return null;
  return `${MARKET_MAP_HREF}?layer=${MAP_VACANCY_LAYER}&${MAP_PROFESSION_PARAM}=${encodeURIComponent(slug)}`;
}

/** Names the project a move simulation starts from. */
export const MOVE_SOURCE_PARAM = "move";

/** The move simulation's own section on the workforce planning page. */
export const MOVE_SIMULATION_ANCHOR = "move-simulation";

/** The move simulation with one project chosen as its source. */
export function moveSimulationHref(projectId: string): string {
  return `/dashboard/company/planning?${MOVE_SOURCE_PARAM}=${encodeURIComponent(projectId)}#${MOVE_SIMULATION_ANCHOR}`;
}

/** The project a planning address asks to move people from: one id, else null. */
export function moveSourceParam(raw: unknown): string | null {
  return isUuid(raw) ? raw : null;
}

/**
 * The asked source as the simulation may take it: only a project of the list
 * the simulation itself read for this viewer, and only when there is a second
 * project to move to. Anything else chooses nothing.
 */
export function moveSourceIn(
  projects: readonly { readonly projectId: string }[],
  asked: string | null | undefined,
): string {
  if (!asked || projects.length < 2) return "";
  return projects.some((p) => p.projectId === asked) ? asked : "";
}

/** The people field of a project's own page. */
export const PROJECT_TEAM_ANCHOR = "stadium-field";

/** A project's page, opened at its team. */
export function projectTeamHref(projectId: string): string {
  return `/dashboard/projects/${projectId}#${PROJECT_TEAM_ANCHOR}`;
}
