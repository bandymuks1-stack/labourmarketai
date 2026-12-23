# LabourMarket.ai translation service (self-hosted LibreTranslate)

Free, open-source machine translation for conversation messages and for job ads
a reader asks to translate. The text stays on infrastructure the owner controls,
so the data-egress gate treats it as `local` (no third party receives it).

## Deploy (owner action: any Docker host with about 2 GB of free RAM)

```bash
docker compose up -d
docker compose exec libretranslate ltmanage keys add 120   # prints the API key
```

Then set, in the web app environment (production runs on the VPS: one
`ops/vps/lm-env-set.sh` call per variable, `docs/ops/VPS_PRODUCTION_RUNBOOK.md`):

```
AI_LIBRETRANSLATE_ENABLED=true
AI_LIBRETRANSLATE_SELF_HOSTED=true
LIBRETRANSLATE_URL=<private URL>          # the URL the web app reaches
LIBRETRANSLATE_API_KEY=<key from the command above>

AI_PROVIDER_MODE=live
AI_PROVIDER=cloudflare                    # or mistral / groq, with its own key set
```

The last two are required: with `AI_PROVIDER_MODE=disabled`, or with an
`AI_PROVIDER` that has no key, the AI runtime is off and nothing is asked,
LibreTranslate included. The named provider does not have to be allowed to
translate: it receives no message and no ad without an owner grant.
`AI_LIBRETRANSLATE_SELF_HOSTED=true` states a fact about the host. Without it
the engine counts as external and receives neither messages nor ads.

Local translations cost nothing but count as AI runs: every message and every ad
is one run in `AI_DAILY_RUN_BUDGET` (500 a day for the whole platform by default)
and, for a person working in an organization, one in `AI_ORG_DAILY_RUN_CAP` (100
a day for each organization by default). Once a limit is reached, translation and
the other AI functions stop until the next UTC day, for everyone or for that
organization. Set both to fit the traffic.

## What it serves

- `translate_message`: this engine first, then Cloudflare and DeepL (each only
  if enabled and granted), then the LLM chain.
- `translate_vacancy`: this engine first, then the LLM chain (no external
  provider holds a grant). E-mail addresses, links and phone numbers are taken
  out before sending; a short local number can be missed. A long ad goes in
  pieces of up to 1,500 characters, each with an 8-second limit, and the whole
  ad has 18 seconds. An ad that loses a number is refused.

If all are unavailable, the ORIGINAL text is shown. A conversation and the work
instructions show the original first and the translation follows, so they do not
wait for the engine; a job ad is translated only when the reader asks. An engine
that times out is not asked again for 30 seconds, and for longer (up to 15
minutes) while it keeps timing out. Messages and ads are counted apart.

For ads the plans also need a translation quantity (`vacancy_translations` in
`apps/web/lib/commercial/plan-catalogue.ts`). None is set, so the job page says
there is no automatic translation yet, even with the engine running.

## Languages

en, lt, lv, et, ru, pl, de, nl, da, nb (Norwegian), sv, uk. A text in or into
any other language (Georgian, for example) is not sent here: another allowed
provider takes it, or the original stays and no run is counted.
Quality: good for EN/DE/NL/PL/RU, acceptable for LT/LV/ET (Argos models).
