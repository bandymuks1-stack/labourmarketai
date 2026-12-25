Work item: <!-- existing OI-N or FN-N.N register row -->

## What and why

<!-- One paragraph: the user-visible change and the reason. -->

## Reuse check (docs/AGENT_CHANGE_RULES.md)

Required when this PR adds a function, page, route, component, navigation, store, API/RPC, SQL function, table, agent tool or AI assistant. Otherwise write "No new structure".

- Function row(s) in `docs/program/FUNCTION_REGISTER.md` and capability id(s) in `lib/product-gate/capability-register.ts`:
- Existing implementations found (paths) and why they do or do not fit:
- Overlapping open PRs / lane work (query used):
- Governing decision(s):
- Class: CONNECT / FIX / EXTEND / REPLACE / NEW
- If NEW: why nothing existing can be extended, and the register entry added in this PR:

## Foundational principles (§1.14)

Required when the PR touches a path in `.github/protected-paths.json` (the `architecture-protection` check enforces it). Tick every principle the change touches and answer both questions on the same line. A change to a protection mechanism (CI, workflows, CODEOWNERS, gate scripts, owner waivers, deploy gates, agent rules, principle guards) also waits for the owner's approval of the exact head commit: the owner comments `owner-approve <full head sha>` (unedited; any new push needs a new approval). Agents never post it. Otherwise write "No protected path".

- [ ] P1 One person, one lifelong identity
- [ ] P2 Roles are context and access attributes, not identities
- [ ] P3 Organizations, workspaces and projects do not split history
- [ ] P4 Organization isolation never costs the person their history
- [ ] P5 The journal records actual activity
- [ ] P6 The Living CV is all accumulated experience
- [ ] P7 Competences are not limited by profession, role or a closed list
- [ ] P8 Nothing is counted twice
- [ ] P9 Declarations, organization confirmations and verified facts stay apart
- [ ] P10 No parallel systems
- [ ] P11 Owner approval gates, including over the gates themselves

- (A) Did we break something that worked?
- (B) Did we make impossible something the architecture allowed?

## Functional state (§1.15.3)

Required when the PR removes, disables or newly limits an existing function (the `architecture-protection` check blocks the cases it can see). Otherwise write "Nothing removed, disabled or limited".

- Before: <!-- what a user could do, and the evidence -->
- After: <!-- what they can do now, and the evidence that it is kept or extended -->
- Temporary limit: <!-- "none", or the removal condition and who removes it -->

## Class

GREEN / RED (RED: draft + `needs-human-gate`, exact SQL and RLS diff below)

## Evidence

<!-- Commands and output, CI links, production run ids, screenshots. No PASS without a production run. -->
