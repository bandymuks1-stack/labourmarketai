# Voice transcription: production runbook (V1, 2026-10-08; host section revised 2026-12-04)

DEFERRED (owner decision 2026-10-08): production transcription is a later implementation stage. Do not deploy or purchase a service now, and do not treat the missing host as a current product failure. This runbook is kept for that later stage.

Status: the voice journal's contract is built and tested (`docs/VOICE_DOOR_ADAPTER_V1.md`,
`services/transcribe`). What is missing is an always-on HTTPS transcription host.
Production now runs on the VPS behind nginx (`ops/vps/labourmarket.ai.nginx.conf`,
which holds ports 80/443); its environment lives in `/root/lm-prod/env` and is changed
only with `ops/vps/lm-env-set.sh`. Without `VOICE_TRANSCRIBE_URL` +
`VOICE_TRANSCRIBE_TOKEN` in that environment the voice surface shows its honest
not-configured state (capability COM-6). (On 2026-10-08 both were absent from the
then-production Vercel environment; their presence on the VPS has not been checked
by this PR.)

## Option analysis (cost for the EXISTING contract)

| Option | Fits the contract? | Cost | Verdict |
|---|---|---|---|
| Serverless functions (Vercel Functions / Sandbox) | No. No ffmpeg or whisper binary, ephemeral filesystem, model reload per call, 300 s budget; direct browser upload of up to 25 MB is the contract and the host must be one long-lived origin. | usage billed | Rejected |
| Supabase Edge Functions | No. ~2 s CPU, 150 MB memory. | n/a | Rejected |
| In-browser wasm whisper | Changes the contract (no server transcript, no replay/rate/caps). Owner said do not redesign. | $0 | Rejected |
| Hosted STT API | Violates "audio never leaves our infrastructure" and the no-new-paid-AI rule. | per minute | Rejected |
| Free third-party container hosts (HF Spaces, etc.) | Audio leaves our control, sleeps when idle. | $0 | Rejected |
| **The production VPS, behind its existing nginx** | Yes, if it has spare RAM/CPU (see Hardware). Container on loopback only, nginx in front. | **$0 incremental** | **Preferred** |
| A separate dedicated host (Oracle Cloud Always Free ARM, or a new small VPS) | Yes (whisper.cpp builds on arm64). Uses the bundled Caddy TLS front. | $0 / ~EUR 4-8 per month | Fallback |

Hardware: model `small` needs ~1.2 GB RAM working set and 2 or more vCPU. For
Lithuanian quality use `medium` (about 2.8 GB RAM, slower). On the production VPS
check free RAM first (`free -m`): the web app and its zero-downtime swap twin share
the machine, and the container's memory cap (`TRANSCRIBE_MEMORY`, default 3g) must
fit beside them. The service runs one transcription at a time (`MAX_CONCURRENT_JOBS`,
default 1); a second upload while one is running gets `503 busy` with `Retry-After: 30`
and the app shows "try again shortly". The slot is taken only once an upload has fully
arrived, so a slow uploader never blocks others (at most `MAX_CONCURRENT_UPLOADS`, default 4,
bodies are received at once, and one signed-in user has at most one upload in flight: a
second concurrent one gets `429` with `Retry-After: 30`). Raise `MAX_CONCURRENT_JOBS` only together with
`TRANSCRIBE_MEMORY` (about one model working set per job) and `TRANSCRIBE_TMPFS_SIZE`
(64m per job; the service refuses to start when /tmp is too small). Measure the real-time factor before relying on
10 minutes (below).

## Option A (preferred): the production VPS, no Caddy

nginx already owns 80/443 there, so the bundled Caddy service is NOT started (it sits
behind the `standalone-tls` compose profile; enabling it on this host would fail to
bind or take the site down). The transcription container is published only on
`127.0.0.1:${TRANSCRIBE_HOST_PORT:-8085}`; nginx terminates TLS for a separate
hostname and proxies only `/healthz` and `/v1/transcribe` to it.

1. Check the loopback port is free: `ss -ltn | grep ':8085 '` (empty). Otherwise pick
   another port, export `TRANSCRIBE_HOST_PORT=<port>` before `bootstrap.sh`, and change
   the two `proxy_pass` lines in the nginx file.
2. DNS: an `A` record `transcribe.labourmarket.ai` pointing at the VPS IP, **DNS-only**
   (Cloudflare grey cloud, never proxied; see TLS below).
3. On the VPS (Docker + compose plugin installed):
   ```sh
   git clone https://github.com/bandymuks1-stack/labourmarketai.git && cd labourmarketai/services/transcribe/deploy
   export TRANSCRIBE_HOSTNAME=transcribe.labourmarket.ai
   sh bootstrap.sh                               # writes .env with a CSPRNG token (not printed)
   docker compose -f docker-compose.prod.yml up -d --build   # no profile: transcribe only, loopback only
   curl -fsS http://127.0.0.1:8085/healthz       # local health before any public door
   ```
4. nginx: install `services/transcribe/deploy/transcribe.labourmarket.ai.nginx.conf`
   as `/etc/nginx/conf.d/domains/transcribe.conf` only once the certificate exists at
   the paths it names (its 443 block refuses to load without it; see the two-step
   bootstrap below), then `nginx -t && systemctl reload nginx`.
5. Web app environment, one owner-approved step per variable, on the VPS:
   ```sh
   printf '%s' 'https://transcribe.labourmarket.ai' | sh /root/lm-prod/bin/lm-env-set.sh VOICE_TRANSCRIBE_URL
   sh /root/lm-prod/bin/lm-env-set.sh VOICE_TRANSCRIBE_TOKEN --from-file <600 file holding the token> --restart
   ```
   The token is read on the VPS from `deploy/.env`; it never goes through chat, argv
   or a commit. `--from-file` shreds the copy after reading it.

### TLS: DNS-only record, TLS ends on our origin

The main site sits behind a proxied Cloudflare record with an Origin CA certificate.
The transcription host must NOT: a proxied (orange-cloud) record terminates TLS at
Cloudflare, so every raw recording would be decrypted on a third party's edge. That
breaks the promise that audio stays on LabourMarket.ai infrastructure. The only
supported setup is a **DNS-only (grey-cloud) record with TLS terminated by our own
nginx** (or, on Option B, our own Caddy). Requests then go straight to nginx, so the
400 s `proxy_read_timeout` holds for the full `MAX_DURATION_SECONDS` recording and no
edge timeout shortens it. The certificate comes from Let's Encrypt over HTTP-01, in
two steps, because the full vhost's 443 block needs the certificate before nginx will
load it:

1. Install only an HTTP block first, as `/etc/nginx/conf.d/domains/transcribe.conf`:
   ```nginx
   server {
       listen 80;
       server_name transcribe.labourmarket.ai;
       location /.well-known/acme-challenge/ { root /var/www/letsencrypt; }
       location / { return 404; }
   }
   ```
   then `mkdir -p /var/www/letsencrypt && nginx -t && systemctl reload nginx`.
2. Obtain the certificate through that webroot, copy it to the paths the full vhost
   names, then replace the file with the full vhost and reload:
   ```sh
   certbot certonly --webroot -w /var/www/letsencrypt -d transcribe.labourmarket.ai
   install -m 644 /etc/letsencrypt/live/transcribe.labourmarket.ai/fullchain.pem /etc/ssl/labourmarket/transcribe.pem
   install -m 600 /etc/letsencrypt/live/transcribe.labourmarket.ai/privkey.pem /etc/ssl/labourmarket/transcribe.key
   cp services/transcribe/deploy/transcribe.labourmarket.ai.nginx.conf /etc/nginx/conf.d/domains/transcribe.conf
   nginx -t && systemctl reload nginx
   ```
   Renewals keep working: the full vhost still serves the same webroot on port 80.
   A renewal must copy the new files again (a certbot `--deploy-hook` running the two
   `install` lines and `systemctl reload nginx`).

Check after the DNS change: `dig +short transcribe.labourmarket.ai` must return the
VPS IP itself, never a Cloudflare address. If the record is ever switched to proxied,
unset `VOICE_TRANSCRIBE_URL` (Rollback below) until it is DNS-only again.

## Option B: a separate dedicated host

Only on a host where nothing else uses 80/443. Same steps 2-3 and 5 as Option A (the
record is DNS-only there too; Caddy terminates TLS on that host), but
start the stack with the Caddy TLS front (automatic Let's Encrypt certificate):
```sh
docker compose -f docker-compose.prod.yml --profile standalone-tls up -d --build
```
Free hostname alternative with no DNS change: `<ip-with-dashes>.sslip.io`.

## What gets verified afterwards (technical proof, no human mic)

Run it on the host that holds `deploy/.env`, from the repository root. The token is read
from that file inside a subshell, so it is never typed, never in shell history and never
left in the session environment:
```sh
( set -a; . services/transcribe/deploy/.env; set +a
  TRANSCRIBE_URL=https://<hostname> AUDIO_FILE=speech.wav node services/transcribe/deploy/verify-live.mjs )
```
`AUDIO_FILE` (a short real-speech recording) is required; without it the script stops.
It proves: TLS health, no-auth and wrong-token refused, signed token from another
origin refused (403), CORS preflight only for the app origin, single-use replay
refused, a signed upload reaching the decoder (exactly `400 undecodable` for the non-audio
probe; a 5xx is a failure), and a real transcript plus the measured real-time factor.
Then: production session-token mint, upload of a synthetic speech fixture, transcript
into the chat preview/confirm path (rolled-back DB proof). Physical microphone and
speech remain HUMAN PROOF, only after this passes.

## Realtime factor

Record `wall / durationSeconds` from `verify-live.mjs`. If a 600 s file exceeds
`WHISPER_TIMEOUT_MS` (default 300 000; with ffmpeg 60 s + ffprobe 20 s the service may need
380 s after the upload, the proxies wait 400 s and the browser 420 s), raise
`WHISPER_THREADS`, use a smaller model, or lower `VOICE_MAX_SECONDS`. Do not
advertise 10 minutes before this is measured.

## Rollback

`sh /root/lm-prod/bin/lm-env-set.sh VOICE_TRANSCRIBE_URL --unset` and the same for
`VOICE_TRANSCRIBE_TOKEN` with `--restart` (voice returns to its honest unavailable
state); remove `/etc/nginx/conf.d/domains/transcribe.conf` and reload nginx; then
`docker compose -f docker-compose.prod.yml down` in the deploy folder.
