#!/bin/sh
# Creates deploy/.env on the VM with a CSPRNG token. The token is written to
# the file only (mode 600) and is NEVER printed. Safe to re-run: an existing
# .env is kept untouched.
# POSIX sh has no `pipefail`: the token is generated in its own assignment (not
# inside `echo "$(...)"`, which hides a failing openssl), checked, written to a
# temp file and moved into place only when complete, so no broken .env is left.
set -eu
cd "$(dirname "$0")"
if [ -f .env ]; then echo ".env exists - leaving it untouched"; exit 0; fi
: "${TRANSCRIBE_HOSTNAME:?export TRANSCRIBE_HOSTNAME=<public hostname> first}"
umask 077
token=$(openssl rand -hex 32)
case "$token" in
  *[!0-9a-f]* | "") echo "token generation failed - no .env written" >&2; exit 1 ;;
esac
if [ "${#token}" -ne 64 ]; then echo "token generation failed - no .env written" >&2; exit 1; fi
tmp=$(mktemp .env.XXXXXX)
trap 'rm -f "$tmp"' EXIT
{
  echo "TRANSCRIBE_TOKEN=${token}"
  echo "TRANSCRIBE_HOSTNAME=${TRANSCRIBE_HOSTNAME}"
  echo "ALLOWED_ORIGINS=${ALLOWED_ORIGINS:-https://labourmarket.ai}"
  echo "WHISPER_MODEL=${WHISPER_MODEL:-small}"
  echo "TRANSCRIBE_HOST_PORT=${TRANSCRIBE_HOST_PORT:-8085}"
} > "$tmp"
mv "$tmp" .env
trap - EXIT
echo ".env created (token generated, not shown)"
