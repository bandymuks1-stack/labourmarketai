# LabourMarket.ai Paid B2B Services Terms — version 4 (DRAFT, English translation)

> **DRAFT FOR LAWYER AND ACCOUNTANT REVIEW. DO NOT PUBLISH.**
> Not served on the site, not in `messages/*.json`, changes no code and enables no payment.
> Work item OI-192. Proposed version id on publication: `2026-12-09.v4` (the checkout still
> records the corrected v3 draft, `2026-12-09.v3.1-draft` (OI-193), in `apps/web/lib/billing/paid-terms-core.ts`;
> that file moves to v4 only when the lawyer-approved text is published).
>
> - The **Lithuanian text is the governing version** (`paid-b2b-services-terms-v4.lt.md`). This
>   English text says the same thing with the same numbering.
> - Supersedes the v3 draft (`paid-services-terms-draft-v1.en.md` / `.lt.md`). What changed is listed
>   at the end.
> - Written against the product **as built**: `main` @ `0135baac5a` plus the open PRs #4042 (pilot
>   pass retired), #4043 (caps), #4044 (BUSINESS / PREMIUM and plan change), #4045 (billing e-mails,
>   dispute hold), #4046 (terms acceptance), #4047 (agency tools, storage, priority support) and
>   #2704 (invoices in the account). If any of them is not merged when this text is published, the
>   consistency table (`paid-b2b-services-terms-v4-consistency.md`) shows which clause would be wrong.
> - Markers: **[LAWYER: …]** legal judgement needed; **[LAWYER/ACCOUNTANT: …]** tax or accounting
>   judgement; **[OWNER DECISION: …]** a business decision not yet taken.
> - Legal references are indicative and must be verified by the lawyer.

---

## 1. Parties and definitions

1.1. **Provider.** UAB “Nonstop Group”, company code 302676973, VAT payer code LT100010790613,
registered office Mūšos g. 2C, Aukštikalnių k., LT-39103 Pasvalio r. sav., Lithuania (the
**Provider**). These details are the ones stated in the platform's Terms of Service.
**[LAWYER: confirm the details against the Register of Legal Entities on the publication date.]**

1.2. **Customer.** The legal person, or the natural person acting for their trade, business, craft
or profession, whose organization account orders a Paid Plan (the **Customer**).

1.3. **Definitions.**
- **Platform**: the LabourMarket.ai service at labourmarket.ai and its applications, connectors
  and interfaces.
- **Terms of Service**: the platform's general terms published at `/legal/terms`.
- **Privacy Policy**: the platform's privacy policy published at `/legal/privacy`.
- **Organization Account**: the Customer's organization space on the Platform.
- **Authorised User**: a person who is an active member of the Organization Account or holds a
  pending invitation to it.
- **Billing Manager**: an Authorised User who has billing authority in the Organization Account.
- **Plan**: FREE, START, BUSINESS, PREMIUM or ENTERPRISE, as described in Annex A.
- **Paid Plan**: START, BUSINESS or PREMIUM (and ENTERPRISE where a separate contract says so).
- **Subscription**: the Customer's order of a Paid Plan, renewed under section 7.
- **Billing Period**: one calendar month counted from the day the Subscription starts.
- **Payment Provider**: Stripe, which processes payments, issues invoices and receipts and
  hosts the customer billing portal for the Provider.
- **Customer Data**: data that the Customer or its Authorised Users enter or upload into the
  Organization Account.
- **Business Day**: a working day in the Republic of Lithuania.

1.4. **Documents and order of precedence.** The contract for a Paid Plan consists of: (a) a separate
signed ENTERPRISE contract, if any; (b) these Paid B2B Services Terms with Annex A; (c) the Terms of
Service; (d) the Privacy Policy and the data processing terms referred to in section 14. If they
conflict, the earlier one in this list prevails for the paid services. These terms do not repeat
the Terms of Service and the Privacy Policy, which also apply.

1.5. The software, brand and related intellectual property of the Platform are owned by a licensor
named in the Terms of Service and licensed to the Provider. The licensor is not a party to the
contract with the Customer.

## 2. Scope and business customers only

2.1. These terms apply to Paid Plans of organizations on the Platform. They do not apply to free use
of the Platform by workers and other individuals, which stays free and is governed by the Terms of
Service.

2.2. **Paid Plans are sold to business customers only.** The Platform does not sell Paid Plans to
consumers. By ordering, the person ordering confirms that (a) the Customer buys for its trade,
business, craft or profession, (b) the Customer is not a consumer, and (c) the person ordering is
authorised to bind the Customer.

2.3. **Consumer law.** Because the contract is concluded with a business customer only, the
provisions of consumer protection law (including the right of withdrawal from a distance contract)
do not apply, **to the extent the law allows**. If, despite the confirmation in 2.2, the Customer is
a consumer under mandatory law, the rights that mandatory law gives it are not excluded; the
Provider may then end the Subscription under 9.4.
**[LAWYER: confirm that the exclusion of consumer law is effective for a B2B-only offer under the
Civil Code rules on consumer contracts and distance contracts, and that a false B2B
confirmation lets the Provider end the contract; decide whether any consumer wording must still be
shown.]**

2.4. **ENTERPRISE** is not ordered online. Its scope, limits, support and price are set in a separate
contract; these terms apply to it only where that contract says so.

## 3. Plans

3.1. The Plans, their prices, functions and limits are listed in **Annex A**. Annex A is part of
these terms. A change to Annex A is a change to these terms under 15.7, except where 15.7.4 allows
it to take effect at once.

3.2. **FREE** costs nothing and is not a Subscription. A free function is never switched off because
a Paid Plan was not ordered, has ended or is suspended.

3.3. **What a limit means.** Each limit in Annex A is checked by the Platform at the moment an
action would pass it (for example inviting a user, adding a person or creating a project). The
action is refused with a plain message and a link to the next Plan. Nothing is charged
automatically, and nothing already recorded is hidden, deleted or revoked because a limit is reached.

3.4. **“No fixed limit” is not “unlimited”.** Where Annex A says “no fixed limit”, no numeric
ceiling applies, but the Platform's general protections against abuse and overload (for example
request rate limits and intake throttles) still apply. They are not a plan feature and are not
sold.

3.5. **Only working functions are sold.** A Plan, or a function in a Plan, is offered and charged
for only once it works in the Platform and its limit is enforced. A function that is planned but
not yet available is marked as coming or left out of the plan card and is not part of the price
(Annex A, part 3).

3.6. **What the plan card shows.** Before payment the plan card and the payment page show the Plan
name, the price excluding VAT, the Billing Period and that the Subscription renews. If the plan card
and Annex A differ, Annex A prevails.

## 4. Ordering and acceptance

4.1. A Paid Plan is ordered in the Organization Account by a Billing Manager. A person without
billing authority cannot order.

4.2. Before the payment page opens, the person ordering must:
(a) tick a box accepting these terms, which names the version of the terms (for example
“I accept the Paid Services Terms (version 2026-12-09.v4)”), with a link to the published text; and
(b) tick a separate box confirming the purchase is for a business and not as a consumer.
The order button stays inactive until both boxes are ticked, and the Platform's server refuses the
order if either confirmation is missing or refers to a version other than the one in force.

4.3. **Record of acceptance.** Before any payment page is created, the Platform records: the
organization, the person who accepted, the Plan, the name and version of the terms, a fingerprint
(SHA-256) of the governing Lithuanian text of that version, the business confirmation, the
language of the page and the time. The record cannot be edited. If it cannot be stored, the order
does not proceed. The Customer's Authorised Users can view the record; the Provider keeps it as
evidence of the contract.

4.4. **Conclusion of the contract.** The contract for a Paid Plan is concluded when the Payment
Provider confirms the first payment of the Subscription. Before that nothing is owed.
**[LAWYER: confirm the moment of conclusion (acceptance on payment) and that the checkbox plus the
stored record satisfy the form requirements for a B2B electronic contract.]**

4.5. Each version of these terms is dated and kept. The version the Customer accepted stays
available to it in the published archive of versions.
**[OWNER DECISION: v3 promised to e-mail the accepted version to the buyer; this is not built.
Either build it or keep this clause (archive only).]**

4.6. A change of Plan under section 8 is made under the version of these terms in force at the time
of the change. **[OWNER DECISION: the plan-change route (#4044) does not ask for or record a new
acceptance; decide whether it must, see the consistency table.]**

## 5. Prices, billing and payment

5.1. Prices are stated in **euro (EUR)**, **per month** and **excluding VAT** (Annex A). VAT is dealt
with under section 6.

5.2. A Subscription is paid **monthly in advance**. The first Billing Period starts on the day of the
first payment, and each later payment is taken at the start of the next Billing Period. No trial
period is offered.

5.3. **Payment.** Payment is made through the Payment Provider's secure payment page, with the
payment methods it offers there (card at present). A payment method is always collected and is
charged automatically for each renewal. The Platform does not see or store card details.

5.4. **Invoices and receipts.** For each payment the Payment Provider issues an electronic invoice
on behalf of the Provider. The Customer receives:
(a) an e-mail confirming the payment, with a link to the invoice and receipt hosted by the Payment
Provider;
(b) access to the Organization Account's invoices in the billing section, for Billing Managers; and
(c) access to the Payment Provider's billing portal (“Manage subscription”), where invoices, payment
history and the payment method can be seen and changed.
Billing e-mails go to the billing e-mail given at payment, or, if none, to the organization's active
owners, in the owner's language where available.
**[LAWYER/ACCOUNTANT: confirm that the Payment Provider's invoice, with the Provider's VAT number on
it, meets Lithuanian invoice requirements and i.SAF reporting.]**

5.5. At payment the Customer gives its company name, billing address and, where it has one, its VAT
or tax number. The Customer keeps them correct in the billing portal.

5.6. Amounts the Customer owes are payable without set-off. Late-payment interest is not charged;
the consequences of non-payment are those in section 11.
**[LAWYER: confirm whether statutory late-payment interest for commercial transactions should be
reserved instead.]**

## 6. VAT

6.1. **Prices exclude VAT.** Any VAT due is added to the price on the invoice.

6.2. The VAT treatment depends on the Customer's country and VAT status at the time of the payment:
(a) **Customer established in Lithuania**: Lithuanian VAT at the applicable rate (21 % at the date of
this draft) is added, whether or not the Customer has a VAT number;
(b) **Customer registered for VAT in another EU member state** that gives a valid VAT number: no
Lithuanian VAT is charged and the **reverse charge** applies; the Customer accounts for VAT in its
own country;
(c) **any other Customer** (an EU business without a valid VAT number, or a business outside the
EU): **[LAWYER/ACCOUNTANT: the VAT decision record leaves this open; state the treatment for an EU
business without a VAT number and for non-EU customers.]**

6.3. VAT is calculated at payment by the Payment Provider's tax service (Stripe Tax) from the billing
address and the VAT number the Customer gives. Where the tax service cannot determine the treatment
reliably, or a VAT number is not yet verified, no exemption is granted on that basis alone: the
transaction is reviewed by the Provider.
**[LAWYER/ACCOUNTANT: under the owner VAT decision of 2026-10-23 (Option A, conditional) and owner
decision 4 of 2026-11-30, the tax service stays switched off until the accountant confirms the model
and the Provider's Lithuanian VAT registration is entered in Stripe. This section may be published
only after a live payment has completed with a correct VAT line; until then no public page may
state how VAT is calculated.]**

6.4. **The Customer's duty.** The Customer must give a correct and valid VAT number and billing
address and tell the Provider at once if either changes or the VAT number ceases to be valid. If
the reverse charge was applied on the basis of wrong or invalid information, the Customer pays the
VAT that should have been charged, and the Provider may issue a corrected invoice.
**[LAWYER/ACCOUNTANT: confirm the corrected-invoice mechanism and its time limit.]**

6.5. Each party bears its own other taxes. Prices do not include any withholding tax; if the
Customer must withhold tax by law, it pays the amount needed so that the Provider receives the full
price. **[LAWYER/ACCOUNTANT: confirm whether a gross-up clause is wanted for non-EU customers.]**

## 7. Term and automatic renewal

7.1. A Subscription runs for one Billing Period and **renews automatically** for further Billing
Periods of one month at the then-current price of the same Plan, charged to the same payment method,
until it is cancelled under section 9.

7.2. **Renewal reminder.** Before a renewal the Provider sends a reminder e-mail to the billing
e-mail or the active owners. **[OWNER DECISION: the reminder is sent only if the Stripe account is
set to send upcoming-renewal events; choose the number of days before renewal and state it here.]**

7.3. Annual billing is not offered.

## 8. Upgrades and downgrades

8.1. A Billing Manager can move the Subscription from one Paid Plan to another in the Organization
Account. The Subscription stays one Subscription; the Customer is never billed for two Paid Plans
at the same time, and an organization that already has a Paid Plan cannot order a second one.

8.2. **Upgrade** (to a more expensive Plan) takes effect **immediately**. The difference for the rest
of the current Billing Period is calculated **pro rata** by the Payment Provider and added to the
**next invoice**; from the next Billing Period the price of the new Plan applies.

8.3. **Downgrade** (to a cheaper Paid Plan) takes effect at the **end of the current Billing
Period**. Until then the current Plan and its limits stay in force; no credit or refund is given for
the rest of the period.

8.4. **Moving to FREE** is a cancellation (section 9).

8.5. **Data on a downgrade.** Nothing is deleted, hidden or revoked when a Plan changes to a smaller
one or to FREE. If the organization is above a limit of its new Plan, what already exists stays, but
**only new additions** on that axis (for example a new user, person or project, a new agency action,
or a new file) are refused until it is back under the limit or on a larger Plan.

8.6. A plan change can be made only while the Subscription is active (not while a payment is
outstanding). A pending downgrade can be undone on request to the Provider before it takes effect.
**[OWNER DECISION: the product has no self-service way to undo a pending downgrade (#4044, known
limitation); decide whether to build one.]**

## 9. Cancellation and termination

9.1. **By the Customer.** A Billing Manager can cancel the Subscription **at any time** in the billing
section (“Manage subscription”), or by writing to the address in 15.10. No reason is needed.

9.2. Cancellation takes effect at the **end of the current Billing Period**. Paid functions stay
available until then, nothing more is charged, and the organization then continues on FREE.
**[OWNER DECISION: the cancellation mode (at period end, not immediate) is set in the Stripe
customer-portal settings, not in the code; confirm it is set to “at end of billing period”.]**

9.3. The cancellation and its end date are shown in the billing section.
**[OWNER DECISION: v3 promised a cancellation e-mail; the Platform does not send one. Either enable
the Payment Provider's cancellation e-mail, build one, or keep this clause as it is.]**

9.4. **By the Provider.** The Provider may end or suspend a Paid Plan with immediate effect by
written notice with the reason, if the Customer:
(a) materially breaches these terms or the Terms of Service (including section 15.1) and does not
remedy a remediable breach within 10 days of notice;
(b) gave a false business-customer confirmation (2.2, 2.3); or
(c) is insolvent or enters liquidation, to the extent the law allows termination on that ground.
Free functions continue under the Terms of Service unless the account itself is closed under them.
**[LAWYER: confirm the grounds, the cure period and the insolvency ground.]**

9.5. **Ending a Plan.** The Provider may stop offering a Plan with at least 30 days' notice; the
Subscription then ends at the end of the Billing Period in which the notice period expires, or the
Customer may move to another Plan. **[OWNER DECISION: confirm the 30-day period.]**

9.6. On termination for the Customer's breach no refund is given for the current Billing Period
(section 10).

## 10. Refunds

10.1. **No refund for a started Billing Period.** Payments are not refunded, in whole or pro rata,
when the Customer cancels, downgrades or stops using the Platform. Paid functions stay available until
the end of the paid period (9.2).

10.2. An amount charged **by mistake, twice, or after the cancellation took effect** is always
refunded in full, to the payment method used.

10.3. A refund is also made where **mandatory law** requires one.

10.4. **Provider fault.** If paid functions were not available for a material part of a Billing Period
because of the Provider's fault, the Provider refunds or credits the affected part of the price.
**[OWNER DECISION: v3 decided “no refunds except law or payment error”; this provider-fault refund is
a proposed addition. Decide whether to keep it and, if so, the threshold (for example more than 3
consecutive days).]**

10.5. Refunds are made within 14 days of the decision to refund. When the money reaches the Customer
depends on the bank or card issuer. A refund does not by itself end or change the Subscription.

## 11. Failed payments

11.1. If a payment fails, the Payment Provider retries it automatically, and the Provider sends a
payment-failed e-mail with a link to the billing section, where the payment method can be updated,
and to the unpaid invoice.

11.2. **Grace period.** While the payment is outstanding and the Payment Provider is still retrying,
the paid functions stay available and the billing section shows that payment is due. The grace period
lasts up to **[N] days** from the failed payment.
**[OWNER DECISION — PLACEHOLDER, FILL IN BEFORE PUBLICATION: replace [N] with the number of days of the
retry schedule configured in the Stripe account. The Platform does not set this length; it keeps paid
functions for as long as Stripe is still retrying. [N] must equal the Stripe setting.]**

11.3. If the payment still fails when the retries end, the Subscription ends or becomes unpaid at the
Payment Provider, the paid functions stop, and the organization **returns to FREE**. Nothing is
deleted; section 8.5 applies. The Customer can order a Paid Plan again at any time.

11.4. Amounts that remain unpaid stay owed for the period in which paid functions were available.
**[LAWYER: confirm whether to claim the unpaid grace-period amount or to waive it; the Payment
Provider may void the unpaid invoice depending on its settings.]**

## 12. Payment disputes and chargebacks

12.1. **Contact the Provider first.** Before opening a payment dispute or chargeback with its bank or
card issuer, the Customer must contact the Provider at the address in 15.10 and give it a reasonable
chance (at least 10 Business Days) to resolve the issue. **[LAWYER: confirm that this obligation is
enforceable against a business customer and what follows if it is ignored.]**

12.2. **While a dispute is open**, the paid functions of the organization are **suspended** and the
organization is treated as on FREE until the dispute is closed. The Provider answers the dispute
through the Payment Provider with the payment and usage evidence it holds.

12.3. If the dispute is closed **in the Provider's favour**, or closed with a warning only, the paid
functions are **restored** automatically.

12.4. If the dispute is closed **against the Provider** (the disputed amount is returned to the
Customer), the paid functions stay suspended, and the organization stays on FREE, until a **new
payment** for the Plan is made. **[LAWYER: confirm this rule; it reverses v3 10.3, which said functions
are restored when the dispute is resolved in the buyer's favour.]**

12.5. Suspension never deletes data and never switches off free functions (section 8.5 applies). The
Customer is told of the dispute, its outcome and the suspension by e-mail and in the billing section.

12.6. A chargeback opened without a valid reason after the service was provided is a breach of these
terms; the Provider may recover the disputed amount and the dispute fee charged by the Payment
Provider. **[LAWYER: confirm.]**

## 13. Service delivery and availability

13.1. The Provider provides the Platform as an online service, continuously developed. It may change,
improve or replace functions, provided that the functions listed for the Customer's Plan in Annex A
are not materially reduced during a paid Billing Period.

13.2. **Availability.** The Provider takes reasonable care to keep the Platform available and monitors
it continuously, but gives **no availability or uptime commitment** and no service level. Planned
maintenance is done, where possible, at times of low use. A service level is offered only in an
ENTERPRISE contract.

13.3. **Support** is given as stated in Annex A, through the channels named there:
(a) FREE: help pages in the product;
(b) START: e-mail to the support mailbox, up to 30 minutes a month;
(c) BUSINESS: the support mailbox and the in-app support conversation, up to 2.5 hours a month,
onboarding included;
(d) PREMIUM: the support mailbox, the in-app support conversation and a **named contact**, up to 3
hours a month, with **priority**, meaning PREMIUM requests are handled before waiting requests of
other Plans. Priority is an order of handling, not a response time.
Requests are handled on Business Days. No response or resolution time is promised. When the included
time for a month is used, the Customer is told; further support that month is at the Provider's
discretion and is not charged automatically. Unused time does not carry over.
**[OWNER DECISION: the support mailbox address; whether unused time carries over (proposed: no).]**

13.4. The Platform helps organizations find, present and coordinate labour-market opportunities with
a human operator involved. It does **not** guarantee that workers or work will be found, that a
contract will be concluded or that any business result will be achieved, and it does not create an
employment relationship.

## 14. Customer data

14.1. **Ownership.** Customer Data remains the Customer's. The Provider uses it only to provide the
Platform to the Customer, to keep it secure and to meet legal obligations, as described in the Privacy
Policy.

14.2. **Personal data.** Where the Customer enters personal data of other people (for example its
workers, crew or candidates), the parties' roles and duties are set in the data processing terms.
**[LAWYER: no customer-facing data processing agreement (GDPR Art. 28) is published on `main`; the
entity-role matrix records UAB “Nonstop Group” as controller of platform profiles. Decide the role of
each party for Customer Data the organization enters (controller/processor or joint controllers),
draft the DPA, and replace this clause with a link to it.]** Until then the Privacy Policy applies.

14.3. The Customer is responsible for having a lawful basis for the personal data it enters and for
the accuracy of the information it records. Information entered by workers, companies and other users,
and the contracts between them, are the responsibility of those who entered or concluded them; the
Platform shows who recorded the information and whether it was confirmed.

14.4. **After cancellation or downgrade**, Customer Data is not deleted. The organization keeps its
data, projects, work records and confirmations on FREE, subject to 8.5.

14.5. **Closing the account and deletion** follow the Terms of Service, the Privacy Policy and the
platform's data deletion page. **[LAWYER: the retention matrix is still a draft; state the period for
which data of a closed organization account is kept and the deletion procedure.]**

14.6. **Export.** While the account is open, on any Plan, the Customer can export its records with the
export functions available in the product (at present: finance, work journal, timesheet and
institution report exports, and each person's own data export). **[OWNER DECISION: there is no single
full export of an organization's data; decide whether one is promised.]**

14.7. Payment card data is handled only by the Payment Provider.

## 15. General terms

15.1. **Acceptable use.** The Customer and its Authorised Users use the Platform under the Terms of
Service and the marketplace rules, and must not: use it unlawfully or to discriminate; enter data they
have no right to enter; attempt to bypass limits, security or plan checks; share accounts in order to
avoid a limit; resell or sublicense access, except where the agency tools of the Plan allow working
with client organizations; or overload the Platform by automated means beyond the connectors the
Platform provides.

15.2. **Suspension.** The Provider may suspend access in whole or in part, with prompt notice and the
reason, where needed to stop a serious breach of 15.1, a security threat or unlawful use. Suspension
lasts only as long as needed. Paid time lost through a justified suspension is not refunded.

15.3. **Liability.**
15.3.1. The Provider is liable for providing the paid services properly. The Provider's total
liability arising out of or in connection with Paid Plans, in contract, tort or otherwise, is limited
to the amounts the Customer paid for Paid Plans in the **12 months** before the event giving rise to
the claim.
15.3.2. The Provider is not liable for indirect or consequential loss, lost profit, lost revenue, lost
contracts or loss of goodwill.
15.3.3. Liability is not limited or excluded for damage caused intentionally or by gross negligence,
for harm to life or health, or where the law forbids limiting it (Civil Code Art. 6.252).
15.3.4. The Provider is not liable for failures of third parties it does not control (for example the
Payment Provider, e-mail or internet providers), but acts to reduce their effect and informs the
Customer.
**[LAWYER: confirm the cap, the exclusions and their enforceability under Lithuanian law.]**

15.4. **Indemnity.** The Customer indemnifies the Provider against third-party claims, fines and
reasonable costs arising from Customer Data the Customer had no right to enter, or from the Customer's
breach of 15.1 or of data protection law. **[LAWYER: confirm scope and procedure (notice, control of
the defence).]**

15.5. **Intellectual property.** The Platform, its software, content and brand remain the property of
their owner (see 1.5). The Customer receives a non-exclusive, non-transferable right to use the Platform
for its own business during the Subscription, within its Plan. Feedback the Customer gives may be used
freely to improve the Platform.

15.6. **Confidentiality.** Each party keeps confidential the non-public information of the other it
receives under the contract (including Customer Data and commercial terms of an ENTERPRISE contract),
uses it only for the contract, and discloses it only to those who need it and are bound by
confidentiality, or where the law requires. This lasts for 3 years after the contract ends, and for
trade secrets and personal data for as long as they remain such.

15.7. **Changes to these terms and prices.**
15.7.1. The Provider gives notice of a **price increase**, of a reduction of a Plan's functions or
limits, or of another change to these terms that is unfavourable to the Customer, by e-mail and in the
Organization Account at least **30 days** before it takes effect. **[OWNER DECISION: 30 days or
longer.]**
15.7.2. A new price applies only from the first Billing Period that starts after the change takes
effect. A period already paid is not changed.
15.7.3. A Customer that does not agree may cancel before the change takes effect, without extra cost
(section 9). If it does not cancel, the change applies from the next Billing Period.
15.7.4. A price reduction, a higher limit, a new function or a change required by law may take effect
at once; notice is given as early as possible.
15.7.5. Each version of these terms has a dated version identifier and a fingerprint of the governing
Lithuanian text; earlier versions stay available in the archive. Continuing a Subscription after a
change has taken effect is acceptance of the new version. **[LAWYER: confirm that tacit acceptance by
continued use is enough, or whether the new version must be accepted by checkbox at the next
renewal.]**

15.8. **Force majeure.** Neither party is liable for failure caused by circumstances beyond its
reasonable control within the meaning of Civil Code Art. 6.212.

15.9. **Governing law and disputes.** The contract is governed by the law of the Republic of
Lithuania. The parties first try to settle a dispute by negotiation. A dispute not settled within 30
days is resolved by the competent court of the Republic of Lithuania according to the Provider's
registered office. **[LAWYER: confirm the forum clause (the Terms of Service say “competent Lithuanian
courts”; decide whether to name a court, e.g. by the Provider's registered office, or Vilnius).]**

15.10. **Notices and complaints.** Notices to the Customer are sent to the billing e-mail or the
e-mails of the organization's active owners and shown in the Organization Account. Notices,
complaints and payment questions to the Provider are sent in writing to **[OWNER DECISION: the billing
mailbox; v3 used the general platform mailbox]**. A complaint should give the organization's name,
the account e-mail, what happened and what is asked. Receipt is acknowledged within **[OWNER DECISION:
2 Business Days]** and a reply is given within **[OWNER DECISION: 14 / 30 days]**.

15.11. **Language.** These terms are published in Lithuanian and in other platform languages. If they
differ, the **Lithuanian text prevails**. **[LAWYER: confirm.]**

15.12. **Other provisions.** The Customer may not assign the contract without the Provider's written
consent; the Provider may assign it to a successor of its business with notice. If a provision is
invalid, the rest remains in force and the invalid provision is replaced by a valid one closest to its
purpose. These terms, with the documents in 1.4, are the entire agreement on Paid Plans.

---

## Annex A — Plans, prices and limits

Prices per month, in EUR, **excluding VAT**. “Users” = active members plus pending invitations.
“People” = active or paused worker links, pending worker invitations and people in the organization's
list not yet linked to an account. “Projects” = projects that are not completed. 1 GB = 10⁹ bytes.

### Part 1 — Plans on sale

| | FREE | START | BUSINESS | PREMIUM | ENTERPRISE |
|---|---|---|---|---|---|
| **Price / month, excl. VAT** | €0 | **€95** | **€495** | **€995** | by contract |
| **Open work needs at a time** | 1 | no fixed limit | no fixed limit | no fixed limit | by contract |
| **Users** | no plan limit | 5 | 25 | 100 | by contract |
| **People managed** | no plan limit | 50 | 500 | 2,000 | by contract |
| **Open projects** | no plan limit | 10 | 100 | 1,000 | by contract |
| **File storage** | fair-use limit set by the Provider | 5 GB | 50 GB | 150 GB | by contract |
| **Search, matching, contact, messaging, offers, bookings, projects, work journal, readiness** | ✓ | ✓ | ✓ | ✓ | ✓ |
| **Reports and CSV export** | ✓ (as available in the product) | ✓ | ✓ | ✓ | ✓ |
| **Agency tools** (inviting client organizations, offering workers to clients, client needs) | — | — | ✓ | ✓ | ✓ |
| **Support** | help pages | e-mail, up to 30 min / month | 2.5 h / month incl. onboarding | 3 h / month, priority, named contact | by contract |
| **Billing** | — | monthly in advance, auto-renewal | monthly in advance, auto-renewal | monthly in advance, auto-renewal | by contract |

Notes:
1. FREE keeps everything it could do before Paid Plans existed; it has no plan limit on users, people
   or projects. **[OWNER DECISION: the proposal's “1 GB for new FREE organizations” is not applied; the
   existing fair-use limit (default 2 GiB, configurable) applies. Decide the figure and a cut-off date,
   or keep “fair-use limit”.]**
2. On FREE and START, agency work that already exists is kept; only new agency actions are refused
   (8.5). The client side of agency work (accepting, declining, answering an offer) is open on every
   Plan.
3. A permanent courtesy arrangement granted by the Provider to a specific organization is not a Paid
   Plan and is outside these terms.

### Part 2 — How limits behave

- Reaching a limit refuses only the action that would pass it (3.3, 8.5).
- If the Platform cannot read the current count for a numeric limit, the action is refused rather than
  allowed; it can be retried.

### Part 3 — Not sold, not included in any price

The following are **not** part of any Plan at present and are not charged for. They will be added to
Annex A only when they work and their limit is enforced (3.5):
- **AI actions** (monthly quota): built but switched off; not sold.
- **Integrations** (MCP connector and other connectors) as a counted plan difference: the connector
  exists, but its per-plan count is not enforced; it is not sold as a plan difference.
- **Calendar feeds, webhooks, automations**: not built.
- **Several sites / several clients as a plan difference**: not restricted by plan.
- **Annual billing**: not offered.

---

## Changes from v3 (2026-11-29)

- Rewritten as a complete contract (parties, definitions, precedence, acceptable use, indemnity, IP,
  confidentiality, force majeure, notices); the plan figures moved to Annex A.
- Consumer section replaced by the B2B-only rule and the exclusion of consumer law to the extent the
  law allows (2.2–2.3).
- Pilot pass removed (retired as an offer by #4042).
- BUSINESS and PREMIUM functions and limits stated as built (#4043, #4044, #4047).
- Ordering: the two checkboxes and the acceptance record (#4046).
- Upgrade proration corrected to the built behaviour: added to the next invoice, not charged at once
  (8.2).
- Failed payments: the grace period is the Stripe retry window (11.2); dispute hold, restore and
  lost-dispute rule as built (#4045).
- Billing e-mails and in-account invoices (#4045, #2704).
- Support channels by role and the meaning of “priority” (#4047 process).
- No availability commitment (none is documented).

---

## Open decisions for the owner

1. **Grace period** after a failed payment: set the Stripe retry schedule and fill in the placeholder
   **[N] days** in 11.2 with the same number.
2. **Renewal reminder**: switch on Stripe upcoming-renewal events and choose the days before renewal
   (7.2).
3. **Portal cancellation mode**: confirm Stripe's customer portal cancels at period end (9.2).
4. **Cancellation e-mail**: enable Stripe's, build one, or drop the promise (9.3).
5. **Provider-fault refund**: keep 10.4 or not; threshold.
6. **Plan change and terms acceptance**: should a plan change record a fresh acceptance (4.6)?
7. **E-mailing the accepted version** to the buyer (4.5).
8. **Notice period** for price and unfavourable changes: 30 days or longer (15.7.1); notice for ending
   a Plan (9.5).
9. **Billing / complaints mailbox**, acknowledgement and reply times (15.10, 13.3).
10. **FREE storage** figure and cut-off date (Annex A note 1).
11. **Full organization data export**: promise or not (14.6).
12. **Unused support time**: no carry-over (13.3).
13. Before publication: accountant confirmation of the VAT model, Stripe Tax switched on, and one live
    payment with a correct VAT line (6.3); then the public page `/legal/paid-terms` and a new version
    and hash in `paid-terms-core.ts` (separate PR).
14. **Undoing a pending downgrade**: build a self-service undo or keep “on request” (8.6).
