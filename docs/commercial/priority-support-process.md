# Priority support process (PREMIUM) and support allowances per plan

**Status:** written process for the sale gate of the paid-tiers proposal
(`docs/commercial/paid-tiers-proposal-2026-11-23.md`, approved by the owner in #3752), §4.1 row
"Included support hours, priority, named contact: yes, once the support process is written down" and §4.2
("PREMIUM can go on sale when … the written priority-support process" exists). Work item OI-191.

This document promises nothing the proposal does not. It sets **no response-time figure**: the proposal has
none, so none is offered on any card, page or message. A response time exists only in an ENTERPRISE contract
("SLA by contract"). If the owner wants a response time for PREMIUM, it is added to the proposal first, then
here, then to the card.

No personal data and no address is written here. People and mailboxes are named by role; the owner keeps the
names privately.

## 1. What each plan includes (proposal §1 and §2)

| Plan | Support included | Channel |
|---|---|---|
| FREE | help pages | the help pages in the product |
| START | e-mail, up to 30 minutes a month | the support mailbox |
| BUSINESS | 2.5 hours a month, onboarding included | the support mailbox, the in-app support conversation |
| PREMIUM | 3 hours a month, **priority**, a **named contact** | the support mailbox, the in-app support conversation, the named contact |
| ENTERPRISE | SLA by contract | as the contract says |

The hours are the cost cap (§3 and §4 of the proposal: "Support is an included allowance, not open-ended").

## 2. What "priority" means

Priority is an **order**, not a deadline:

1. A request from a PREMIUM organization is taken **before** any waiting request from a FREE, START or
   BUSINESS organization in the same support queue.
2. It is handled by the organization's **named contact** (section 3). When the named contact is away, the
   stand-in (section 3) takes it, still ahead of the standard queue.
3. Nothing else is implied: no response time, no resolution time, no availability outside working days.

The in-app line on the PREMIUM card says exactly this and no more:
"Priority support: 3 hours a month with a named contact; your requests are handled before standard ones"
(`pricing.plans.org_premium.features` in lt, en, ru, nl, de, pl, sv, plus uk, da, et, lv, no).

## 3. Who answers

| Role | What it does |
|---|---|
| **Support handler** (the person the owner assigns to the support mailbox and the admin support inbox, `/dashboard/admin/support`) | Reads every incoming request, tags it with the organization's plan, answers START and BUSINESS requests, and records the time spent. |
| **Named contact** (PREMIUM) | One person the owner assigns to each PREMIUM organization when its subscription starts. Answers that organization's requests first. The organization is told the contact's name and role inside the product or by the support mailbox, never on a public page. |
| **Stand-in** | The person who covers the named contact during absence. Same priority. |
| **Owner** | Escalation point (section 5). Decides anything commercial: extra hours, credits, exceptions. |

Until the owner assigns the people, the owner holds all three roles. A PREMIUM plan is not put on sale until
a named contact can be assigned (owner step, section 7).

## 4. How a request is handled

1. **Intake.** A request arrives by the support mailbox or by the in-app support conversation
   (`kind = support`; the admin support inbox lists them). The handler identifies the organization and reads
   its plan on the organization's account page (never from what the requester says).
2. **Order.** PREMIUM first (to the named contact), then every other plan in arrival order.
3. **Answer.** In the requester's language where possible. A product defect becomes a GitHub issue with no
   personal data in it; the customer is told it is recorded, not when it will be fixed.
4. **Time record.** The time spent is recorded per organization and month (support log kept by the owner
   outside the public repository). Onboarding on BUSINESS counts toward its 2.5 hours.
5. **Allowance used up.** When an organization's included time for the month is used, the handler or named
   contact tells the organization plainly. Further work that month waits for the owner's decision. Nothing
   is charged automatically and no paid extra hours are offered (the proposal has none).

## 5. Escalation

| Situation | To whom | When |
|---|---|---|
| The handler or named contact cannot answer | the owner | the same working day it is found |
| A possible security issue, data exposure or personal-data request | the owner | immediately; follow the security and privacy procedures already in the repository |
| A payment, invoice or plan question that needs a decision (refund, credit, exception) | the owner | the same working day; the handler does not promise an outcome |
| A product defect that blocks the organization's work | GitHub issue (no personal data) plus the owner | the same working day |

## 6. What this process does not do

- It does not set or imply any response time, uptime or resolution figure.
- It does not add support hours, an on-call service, phone support or weekend cover.
- It does not create a new mailbox, tool or paid service; it uses the existing support mailbox and the
  existing in-app support conversation and admin inbox.

## 7. Owner steps before PREMIUM is sold

1. Assign the support handler, and decide who is the named contact and stand-in for each PREMIUM organization.
2. Confirm where the private support time log is kept.
3. Optionally decide a response-time target for PREMIUM; if decided, record it in the proposal first, then
   here and on the card.
