# Seller of record, VAT and OSS — owner decision 2026-12-09

Status: **DECIDED, binding.** Do not ask the owner these questions again.

## 1. Seller

- Every LabourMarket.ai paid service — organization plans (START, BUSINESS,
  PREMIUM) and personal add-ons (AI Plus, CV in more languages, bundle) — is
  sold directly by **UAB „Nonstop Group“**, an ordinary Lithuanian VAT payer.
- Stripe account, Checkout, receipts, invoices, the B2B Paid Services Terms and
  the B2C Personal Add-on Terms all name this seller.
- The only source of the seller's details is `PLATFORM_OPERATOR` in
  `apps/web/lib/legal/entity-identity.ts` (company code, VAT code, registered
  office). `lib/guards/legal-entity-truth.test.ts` guards it. Code and documents
  import or quote that constant; nobody types the details by hand.
- "LabourMarket.ai" is a brand, never a party. The Polish IP owner is never the
  seller.

## 2. VAT registration

Settled: the seller is VAT registered. It is not a blocker and is not raised
again.

## 3. VAT treatment by buyer

| Buyer | Where | VAT on the invoice/receipt |
|---|---|---|
| Business with a VIES-valid VAT number | other EU state | 0%, reverse charge ("Atvirkštinis apmokestinimas" / "Reverse charge"), both VAT numbers; reported in FR0564 |
| Business | Lithuania | LT VAT 21% |
| Business without a valid VAT number | other EU state | treated as a consumer for VAT until VIES confirms |
| Consumer | Lithuania | LT VAT 21% |
| Consumer | other EU state, below the OSS threshold | LT VAT 21% |
| Consumer | other EU state, at or above the threshold | VAT of the consumer's state, declared through the Union OSS |
| Anyone | outside the EU | outside the scope of EU VAT (accountant confirms per country) |

Organization plan prices are B2B prices excluding VAT; personal add-on prices
are consumer prices including VAT (owner 2026-12-09: AI Plus €2.99/month or
€24.99/year, CV in more languages €2.49/month, bundle €3.99/month).

## 4. OSS — judged on actual sales, not a sales blocker

- Threshold: **€10,000 net of VAT, EU-wide**, counting only B2C sales of
  electronically supplied services to consumers in **other** EU states, in the
  current or previous calendar year.
- Below it: no OSS, consumer sales taxed as Lithuanian supplies.
- The sale that crosses the threshold, and every later one, carries the
  consumer state's VAT. Register in the Union OSS at vmi.lt/oss ("Nauja
  registracija (OSS)") so that it applies from that sale: notify VMI by the 10th
  day of the month after the crossing sale. Quarterly OSS returns (also nil) by
  the end of the month after each quarter; records kept 10 years.
- No voluntary early opt-in (it binds for two years).
- Before the first OSS-taxed sale, the checkout must be able to charge the
  consumer state's rate (Stripe Tax or a rate table). That work starts when the
  running total reaches €7,500, giving room before the threshold.

## 5. Tracking from the first sale (required)

Every completed paid sale stores:

1. buyer subject (organization or person) and buyer type (business / consumer);
2. billing country (required at Checkout);
3. a second location proof: card issuer (BIN) country or IP country, plus a
   conflict flag when they disagree with the billing country;
4. net, VAT rate, VAT and gross amounts, currency, Stripe ids;
5. for a business VAT number: the VIES check result and time. Reverse charge
   applies only after a VIES-valid result (Stripe alone accepts a well-formed
   number).

A running total of cross-border consumer sales (net, per calendar year) is
computed from these records and shown to operators, with alerts at €7,500 and
€10,000. Retention: 10 years.

## 6. Open points for the accountant (do not block sales)

- Which Government Resolution No. 780 exception lets online consumer
  subscriptions in Lithuania go without an invoice, or whether a simplified
  invoice is issued.
- Confirmation of the crossing-sale rule wording against EUR-Lex (Directive
  2006/112/EC art. 59c) and the 2026-07-01 version of the Lithuanian VAT law.

Research behind this memo (sources and read dates) is kept with the coordinator
(`oss-vat-2026-12-09.md`, read 2026-12-09: VMI OSS Q&A, European Commission OSS
guide, Implementing Regulation 282/2011 art. 24b, Lithuanian VAT law arts.
13, 79, 80, 95).
