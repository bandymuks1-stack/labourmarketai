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

## What it serves

- `translate_message`: this engine first, then Cloudflare and DeepL (each only
  if enabled and granted), then the LLM chain.
- `translate_vacancy`: this engine first, then the LLM chain (no external
  provider holds a grant). E-mail addresses, links and phone numbers are taken
  out before sending; a short local number can be missed. A long ad goes in pieces of up to 1,500 characters, each with an
  8-second limit, and the whole ad has 18 seconds. An ad that loses a number is
  refused.

If all are unavailable, the ORIGINAL text is shown. A failing engine never
breaks a conversation or a job page.

For ads the plans also need a translation quantity (`vacancy_translations` in
`apps/web/lib/commercial/plan-catalogue.ts`). None is set, so the job page says
there is no automatic translation yet, even with the engine running.

## Languages

en, lt, lv, et, ru, pl, de, nl, da, nb (Norwegian), sv, uk. Georgian is not
available in LibreTranslate; it falls through to the next engine.
Quality: good for EN/DE/NL/PL/RU, acceptable for LT/LV/ET (Argos models).
