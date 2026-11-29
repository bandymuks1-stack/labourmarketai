# Role-aware navigation contract v1

Every route must resolve to the RIGHT view for the CALLER'S role, or to an
honest no-access state — never to a dead explanation aimed at a different
role. Born from production finding F11: a validly assigned worker opening
a project got "Ši lenta skirta įmonės ar agentūros vadovui" — a dead end
on a project they were literally assigned to.

## Project route resolver

`/dashboard/projects/*` branches on the caller's real relationship to the
project (resolver: `apps/web/lib/projects/worker-project-access.ts`):

| Caller | View |
|---|---|
| Manager (company/agency, `MANAGER_ROLES`) | stadium / operations view (unchanged) |
| Assigned worker | worker project view (`components/app/worker-project-panel.tsx`): own assignment, own-photos gallery, project facts |
| No relationship | honest no-access state — one line, no role lecture |

Access is RLS-scoped, not UI-guessed: workers read their own assignments
via the `pwa_select` policy (`owns_worker`); live projects are readable by
any authenticated user. The operations page redirects assigned workers to
their view instead of showing manager chrome. Workers get a "Mano
projektai" list on `/dashboard/projects`.

Rule: the SAME URL may render different views per role, but it must never
render another role's dead end to a valid member.

## Person pages

`/dashboard/people/[workerId]` (new in this branch, F2) is fail-closed on
the `can_view_worker` RLS function (migration `20260711130000`):

- if `can_view_worker` denies → not-found-shaped response, no existence
  leak;
- the page selects NO contact fields — visibility of a person is not
  visibility of their contacts;
- entry points: company-workers-section rows, stadium player cards.

## Primary navigation and function discovery

The public site uses the existing public header and mobile menu. Signed-in
views use the shared dashboard header. The signed-in core is the operating
centre, Work Journal, Calendar and Messages. Shared core items come from
`apps/web/lib/config/navigation.ts`. The active workspace contributes eligible
function doors through `apps/web/lib/navigation/work-areas.ts`. The signed-in
header adapts its disclosure to the viewport. Admin navigation remains subject
to the existing authorization and presentation gates.

For every eligible function, provide a visible path from the relevant entry
through a meaningful category to its canonical localized destination. Reuse the
existing navigation owners and keep workspace context across the path. Keep
frequent direct actions visible, including the worker's one-tap Work Journal.
Support deep links and browser back and forward. The server still checks every
destination using the caller's real role, workspace and relationship.

## What does NOT go in the top bar

- **Galleries** live inside their workspace context: personal gallery
  under the profile/journal context (`/dashboard/gallery` reached from the
  profile entry point), project galleries inside the project view, company
  gallery inside the company workspace. A gallery is a view OF something,
  not a destination of its own.
- **Locations / geography** live in the company workspace section
  (`components/app/company-locations-section.tsx`) and on the map layer —
  not as a nav tab.
- **No second dashboard, no second calendar.** `planning` is the single
  calendar; any surface that needs dates links to it. A feature that wants
  its own calendar embeds or links the canonical one.

## Honest no-access, defined

A no-access state is one short line stating the user cannot view this
object, with at most one CTA that the user can actually perform. It never:

- explains which OTHER role the surface is "for" (F11's anti-pattern),
- exposes whether the object exists when RLS says not-found,
- shows manager controls in a disabled state to non-managers.

## Review checklist for new routes

1. Which roles can reach this URL, and what does each one see?
2. Is access decided by RLS/server, with UI branching only on the
   server-resolved relationship?
3. Does the no-relationship case render the honest no-access state?
4. Which existing category lets each eligible role discover the function,
   and which action should be visible on entry?
5. Follow the route from that entry in the browser. Record the number of
   activations, including opening a menu, and verify the exact localized
   pathname, any required query or anchor, and destination content. Verify
   unavailable or unauthorized destinations follow their access rules.
6. Use every routed locale and the four navigation viewports in both themes
   for the affected flow. Check the initial and expanded states for clipping,
   overflow, 44 × 44 CSS px hit areas, normal-text contrast, keyboard activation,
   visible focus and focus return. The thresholds and viewport rules are in
   [DESIGN.md](../../DESIGN.md#navigation).

Reuse the static guards `one-header-navigation`, `unified-navigation`,
`public-intents` and `role-gated-routes` for source contracts. The isolated
`phone-header-fit-isolated`, `header-desktop-fit-isolated`,
`phone-journeys-isolated` and `role-journeys-isolated` specs are the existing
signed-in browser gates. The isolated workflow's `core-journeys` job aggregates
their verdict. Public interaction precedents include `premium-nav` and
`mobile-marketing-nav`. Report the views and journeys actually exercised.
