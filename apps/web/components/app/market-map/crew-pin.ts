import { playerInitials } from "@/lib/identity/player-identity";
import type { CrewAtPlace } from "@/lib/projects/project-crew-model";
import { escapeHtml } from "./own-location-layer";

/** Faces drawn over one place; the rest is a number, or a bare "+" when it is not known. */
export const CREW_PIN_FACES = 4;

/**
 * The people working at one place, as a row of small portraits over its circle.
 * Inline styles for the same reason as `identityPinHtml` (Leaflet injects the
 * DOM). The circle below stays the control; the faces only show who is there.
 */
export function crewPinHtml({ faces, complete }: CrewAtPlace): string {
  const frame =
    "position:relative;flex:none;width:26px;height:32px;border-radius:8px;overflow:hidden;border:2px solid #0B1014;" +
    "background:rgb(var(--c-ink-700));color:rgb(var(--c-text-primary));display:flex;align-items:center;justify-content:center;" +
    "font:700 10px/1 ui-sans-serif,system-ui,sans-serif";
  const cells = faces.slice(0, CREW_PIN_FACES).map((p, i) => {
    const photo = p.avatarUrl
      ? `<img src="${escapeHtml(p.avatarUrl)}" alt="" style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover" />`
      : "";
    return `<span style="${frame};margin-left:${i === 0 ? 0 : -8}px">${escapeHtml(playerInitials(p.name ?? ""))}${photo}</span>`;
  });
  const more = faces.length - CREW_PIN_FACES;
  if (more > 0 || !complete) cells.push(`<span style="${frame};margin-left:-8px">+${complete ? more : ""}</span>`);
  return `<div aria-hidden="true" style="display:flex;justify-content:center;pointer-events:none">${cells.join("")}</div>`;
}
