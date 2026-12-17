# Web UI tools: ADOPT / PILOT / REJECT

Checked 2026-12-17 against the GitHub licence files, the npm registry and this repository. Owner order 2026-12-17, section 3.
Rule: an existing solution wins; nothing here becomes a runtime dependency; no paid plan.

| Tool | Licence, upkeep | Already here | Decision | Why |
|---|---|---|---|---|
| Inspo MCP `0.2.0` | MIT, pushed 2026-10-28 | no | **PILOT** | Read-only design references. Wired in `.mcp.json` as the local server at a fixed version. Its readme states the local server sends no telemetry; it downloads a public catalogue. |
| shadcn MCP `4.24.1` | MIT, pushed 2026-12-16 | own components in `components/ui` with token guards | **PILOT, not wired** | No `components.json` exists. Wire it only when a concrete component is missing; a second component vocabulary is not allowed. |
| Magic UI | MIT, pushed 2026-12-15 | no | **PILOT, not wired** | Single effects for public pages, copied in and reduced to our tokens, one review each. |
| React Bits | MIT + Commons Clause | no | **REJECT** | The licence forbids redistributing the components. This repository is public. |
| Motion (`framer-motion` 12) | MIT, pushed 2026-12-15 | **yes** | **ADOPT (in use)** | The one motion engine. Keeps `prefers-reduced-motion`. |
| Motion Primitives `0.1.0` | MIT, pushed 2026-09-28 | Motion covers it | **REJECT as a package** | It wraps the engine we already have. |
| Embla Carousel `8.6.0` | MIT, pushed 2026-12-14 | CSS scroll-snap, `CAROUSEL_NAVIGATION_SPEC.md` | **REJECT for now** | No journey needs more than scroll-snap. |
| One Page Love MCP | no public server found | Inspo covers it | **REJECT** | Nothing to verify; would duplicate Inspo. |
| GSAP `3.15.1` | own no-charge licence, 6.3 MB unpacked | Motion covers it | **REJECT** | A second animation engine. |

## Inspo: limits of the pilot

- Design questions in general words only. Never personal data, CVs, production screens, database output, mail or secrets.
- References inform our own design system. Sites are not copied.
- No `TOGETHER_API_KEY`, no hosted endpoint, no automatic update: the version is fixed.
- Each person confirms the project server in their own session before it starts; this is not bypassed.
- The package was read, not run. The pilot ends with an ADOPT or REJECT line here after the first surface is designed with it.
