#!/usr/bin/env bash
# ============================================================================
# CHAT PARTICIPANT REVOCATION — REAL PostgreSQL proof (no Docker, no Supabase).
#
# P0 chat privacy (owner 2026-11-11). Proves, on a THROWAWAY native cluster
# with the REAL chat migrations (0021, 20260612170000 revocation,
# 20260712130000 attachments, 20261006100100 server authority), that once a participant is removed:
#   3. they cannot read the thread, its messages (old or new), its attachments
#      (metadata rows or stored files) or write to it;
#   4. they cannot re-add or un-revoke themselves;
#   6. a removal committed while a send is in flight closes the send on every
#      path the database decides: the message insert, the sender-side
#      eligibility re-check the alert fan-out runs before each channel
#      (communication-core.ts isLiveParticipant), and the read-time bell filter
#      (events.ts lostConversationIds);
#   1/7. the live participants keep reading, writing and seeing each other;
#   8. (20261130080000) a person ADDED later reads only what was written from
#      the moment they were added: no earlier message, attachment row or
#      stored file; a re-added person does not get the gap back; only the
#      server (service_role) adds, only for the creator or an admin, within
#      the cap, and every add writes an audit_logs row.
# No migration is added or changed by this proof.
#
# Every probe runs under `set role authenticated` with a real
# request.jwt.claim.sub, so RLS and grants genuinely decide.
#
# Usage (Windows git-bash; ports 54290-54389 are outside the Windows excluded range):
#   initdb -D $DIR/data -U postgres --auth=trust -E UTF8
#   pg_ctl -D $DIR/data -o "-p 54300 -c listen_addresses=127.0.0.1" -l $DIR/pg.log start
#   PGPROOF_HOST=127.0.0.1 PGPROOF_PORT=54300 bash scripts/db-proof/chat-participant-revocation.sh
# Never point this at production or at a shared local Supabase stack. It DROPs schema public.
# ============================================================================
set -uo pipefail
export PGCLIENTENCODING=UTF8

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
M="$REPO/supabase/migrations"
LFD="$(mktemp -d)"
for f in "$M"/0021_communication.sql "$M"/20260612170000_conversation_participant_revocation.sql \
         "$M"/20260712130000_conversation_message_attachments.sql \
         "$M"/20261006100100_conversation_participants_server_authority_v1.sql \
         "$M"/20261020171000_conversation_last_activity_v1.sql \
         "$M"/20261020173000_conversation_activity_server_clock_v1.sql \
         "$M"/20261130080000_conversation_participant_add_and_visible_from_v1.sql; do
  tr -d '\r' < "$f" > "$LFD/$(basename "$f")"
done

PGPROOF_HOST=${PGPROOF_HOST:-127.0.0.1}
PGPROOF_PORT=${PGPROOF_PORT:-54300}
case "$PGPROOF_HOST" in 127.0.0.1|localhost|/*) ;; *) echo "refusing non-local host $PGPROOF_HOST"; exit 2;; esac
PSQL="psql -h $PGPROOF_HOST -p $PGPROOF_PORT -U postgres -d postgres -tA -q"

echo "Rebuilding a clean proof database ..."
$PSQL -c "drop schema if exists public cascade; create schema public; drop schema if exists auth cascade; drop schema if exists storage cascade;" >/dev/null 2>&1
for f in "$HERE/chat-participant-revocation.prelude.sql" \
         "$LFD/0021_communication.sql" \
         "$LFD/20260612170000_conversation_participant_revocation.sql" \
         "$LFD/20260712130000_conversation_message_attachments.sql" \
         "$LFD/20261006100100_conversation_participants_server_authority_v1.sql" \
         "$LFD/20261020171000_conversation_last_activity_v1.sql" \
         "$LFD/20261020173000_conversation_activity_server_clock_v1.sql"; do
  tr -d '\r' < "$f" | $PSQL -v ON_ERROR_STOP=1 -f - >/dev/null 2>"$LFD/err" || { echo "BASELINE FAILED: $f"; cat "$LFD/err"; exit 1; }
done

OWNER=11111111-1111-4111-8111-111111111111     # creator of the thread (cannot be revoked)
LIVE=22222222-2222-4222-8222-222222222222      # stays a participant
GONE=33333333-3333-4333-8333-333333333333      # removed by the owner
FRIEND=44444444-4444-4444-8444-444444444444    # an account GONE controls, never a participant
CONV=c0000000-0000-4000-8000-000000000001
OTHER=c0000000-0000-4000-8000-000000000002     # a second thread GONE is still in

$PSQL -v ON_ERROR_STOP=1 >/dev/null <<SQL || { echo "seed FAILED"; exit 1; }
insert into public.profiles(id) values ('$OWNER'),('$LIVE'),('$GONE'),('$FRIEND');
insert into public.conversations(id, created_by, subject) values ('$CONV','$OWNER','site A'), ('$OTHER','$LIVE','site B');
insert into public.conversation_participants(conversation_id, profile_id, added_by) values
  ('$CONV','$OWNER','$OWNER'),('$CONV','$LIVE','$OWNER'),('$CONV','$GONE','$OWNER'),
  ('$OTHER','$LIVE','$LIVE'),('$OTHER','$GONE','$LIVE');
insert into public.conversation_messages(conversation_id, author_id, body) values
  ('$CONV','$OWNER','before removal'), ('$OTHER','$LIVE','other thread');
SQL
# 20261130080000 is applied AFTER the seed, as in production: the rows above
# already exist and must keep their whole history.
tr -d '\r' < "$LFD/20261130080000_conversation_participant_add_and_visible_from_v1.sql" | $PSQL -v ON_ERROR_STOP=1 -f - >/dev/null 2>"$LFD/err" || { echo "MIGRATION FAILED: 20261130080000"; cat "$LFD/err"; exit 1; }

pass=0; fail=0
as() { local who="$1"; shift
  printf '%s\n' "set role authenticated; set request.jwt.claim.sub='$who'; $*" | $PSQL -f - 2>&1 | tr -d '\r' | sed 's/^psql:<stdin>:[0-9]*: //'; }
check() { if [ "$2" = "$3" ]; then echo "  PASS  $1"; pass=$((pass+1)); else echo "  FAIL  $1 (expected [$2], got [$3])"; fail=$((fail+1)); fi; }
has() { if printf '%s' "$3" | grep -qiE "$2"; then echo "  PASS  $1"; pass=$((pass+1)); else echo "  FAIL  $1 (wanted /$2/, got [$3])"; fail=$((fail+1)); fi; }
q() { $PSQL -c "$1" 2>&1 | tr -d '\r' | head -1; }

# The sender-side eligibility re-check, exactly as communication-core.ts
# isLiveParticipant asks it (sender's session, one recipient, live rows only).
recheck() { as "$1" "select count(*) from public.conversation_participants where conversation_id='$2' and profile_id='$3' and revoked_at is null;"; }
# The read-time bell filter, as events.ts lostConversationIds asks it under the
# READER's session: is any live row of the thread visible to them?
open_to() { as "$1" "select count(*) from public.conversation_participants where conversation_id='$2' and revoked_at is null;"; }

ATT=a0000000-0000-4000-8000-0000000000a1
APATH="$CONV/$OWNER/$ATT/photo.png"
MSG1=$($PSQL -c "select id from public.conversation_messages where conversation_id='$CONV' and body='before removal';" | tr -d '\r' | head -1)
check "the owner uploads a file into their own folder of the thread" "INSERT 0 1" "$(printf '%s\n' "set role authenticated; set request.jwt.claim.sub='$OWNER'; insert into storage.objects(bucket_id, name) values ('conversation-attachments','$APATH');" | psql -h $PGPROOF_HOST -p $PGPROOF_PORT -U postgres -d postgres -tA -f - 2>&1 | tr -d '\r' | tail -1)"
as $OWNER "select public.register_conversation_message_attachment('$ATT','$MSG1','photo.png','image/png',120,'$APATH');" >/dev/null

echo; echo "== Before removal: everyone in the thread reads it"
check "GONE sees the owner's attachment row before removal" "1" "$(as $GONE "select count(*) from public.conversation_message_attachments where conversation_id='$CONV';")"
check "GONE sees the stored file before removal" "1" "$(as $GONE "select count(*) from storage.objects where bucket_id='conversation-attachments' and name='$APATH';")"
check "GONE reads the thread's message before removal" "1" "$(as $GONE "select count(*) from public.conversation_messages where conversation_id='$CONV';")"
check "re-check: GONE is eligible before removal" "1" "$(recheck $OWNER $CONV $GONE)"

# GONE writes one message of its own while still a participant, so the
# post-removal registration probe below fails for being REMOVED, not for
# naming someone else's message.
MSGG=$(as $GONE "insert into public.conversation_messages(conversation_id, author_id, body) values ('$CONV','$GONE','gone before removal') returning id;" | grep -oE '[0-9a-f-]{36}' | head -1)
check "GONE could write while a participant" "36" "${#MSGG}"
# Control: while still a participant, GONE can attach a file to its own
# message (upload into its own folder + register). The same call after the
# removal must fail for exactly one reason: the participation check.
GATT=a0000000-0000-4000-8000-0000000000b1
GPATH="$CONV/$GONE/$GATT/g.png"
as $GONE "insert into storage.objects(bucket_id, name) values ('conversation-attachments','$GPATH');" >/dev/null
has "control: an active GONE registers an attachment on its own message" "$GATT" "$(as $GONE "select public.register_conversation_message_attachment('$GATT','$MSGG','g.png','image/png',10,'$GPATH');")"

echo; echo "== The owner removes GONE"
check "revoke_conversation_participant → ok" "ok" "$(as $OWNER "select public.revoke_conversation_participant('$CONV','$GONE');")"
$PSQL -c "insert into public.conversation_messages(conversation_id, author_id, body) values ('$CONV','$OWNER','after removal');" >/dev/null

echo; echo "== 3. A removed participant cannot read or write the thread"
check "conversation row hidden" "0" "$(as $GONE "select count(*) from public.conversations where id='$CONV';")"
check "no message visible (old or new)" "0" "$(as $GONE "select count(*) from public.conversation_messages where conversation_id='$CONV';")"
check "co-participant rows hidden; only their own revoked row" "1" "$(as $GONE "select count(*) from public.conversation_participants where conversation_id='$CONV';")"
has "sending is refused by RLS" "row-level security|violates" "$(as $GONE "insert into public.conversation_messages(conversation_id, author_id, body) values ('$CONV','$GONE','still here?');")"
check "nothing was written by the refused send" "0" "$(q "select count(*) from public.conversation_messages where author_id='$GONE' and body='still here?';")"

check "attachment rows hidden" "0" "$(as $GONE "select count(*) from public.conversation_message_attachments where conversation_id='$CONV';")"
check "the stored file is hidden (no download)" "0" "$(as $GONE "select count(*) from storage.objects where bucket_id='conversation-attachments' and name='$APATH';")"
has "uploading into the thread is refused" "row-level security|violates" "$(as $GONE "insert into storage.objects(bucket_id, name) values ('conversation-attachments','$CONV/$GONE/$ATT/x.png');")"
has "after removal, the same registration on their OWN message fails on participation" "Not a conversation participant" "$(as $GONE "select public.register_conversation_message_attachment('a0000000-0000-4000-8000-0000000000b2','$MSGG','g2.png','image/png',10,'$CONV/$GONE/a0000000-0000-4000-8000-0000000000b2/g2.png');")"

echo; echo "== 4. A removed participant cannot re-add or un-revoke themselves"
has "un-revoke via UPDATE is refused (column grant: last_read_at only)" "permission denied" "$(as $GONE "update public.conversation_participants set revoked_at = null where conversation_id='$CONV' and profile_id='$GONE';")"
has "re-insert of their own row is refused" "duplicate key|row-level security|violates" "$(as $GONE "insert into public.conversation_participants(conversation_id, profile_id, added_by) values ('$CONV','$GONE','$GONE');")"
has "adding a friend account to read for them is refused" "row-level security|violates" "$(as $GONE "insert into public.conversation_participants(conversation_id, profile_id, added_by) values ('$CONV','$FRIEND','$GONE');")"
has "they cannot revoke someone else" "not_authorized" "$(as $GONE "select public.revoke_conversation_participant('$CONV','$LIVE');")"
check "still revoked after every attempt" "1" "$(q "select count(*) from public.conversation_participants where conversation_id='$CONV' and profile_id='$GONE' and revoked_at is not null;")"
check "FRIEND never became a participant" "0" "$(q "select count(*) from public.conversation_participants where profile_id='$FRIEND';")"
has "the creator cannot be revoked (no owner-less thread, no bypass)" "cannot_revoke_creator" "$(as $OWNER "select public.revoke_conversation_participant('$CONV','$OWNER');")"

echo; echo "== 6. Removal while a send is in flight"
# The send read the participant list BEFORE the removal (the fan-out list held
# GONE). After the removal commits, every database-decided step re-reads:
check "re-check before the bell: GONE not eligible" "0" "$(recheck $OWNER $CONV $GONE)"
check "re-check before the e-mail / push: still not eligible" "0" "$(recheck $LIVE $CONV $GONE)"
check "read-time bell filter: the thread is closed to GONE" "0" "$(open_to $GONE $CONV)"
# A concurrent revoke and insert in two sessions: READ COMMITTED re-evaluates
# the insert policy on the committed state, so the late insert is refused.
$PSQL -c "update public.conversation_participants set revoked_at = null where conversation_id='$OTHER' and profile_id='$GONE';" >/dev/null
( printf '%s\n' "begin; set local role authenticated; set local request.jwt.claim.sub='$LIVE'; select public.revoke_conversation_participant('$OTHER','$GONE'); select pg_sleep(1); commit;" | $PSQL -f - >/dev/null 2>&1 ) &
sleep 0.3
LATE=$(as $GONE "select pg_sleep(1.5); insert into public.conversation_messages(conversation_id, author_id, body) values ('$OTHER','$GONE','racing the removal');")
wait
has "a send that lands after the concurrent removal commits is refused" "row-level security|violates" "$LATE"
check "re-check after the concurrent removal: GONE not eligible" "0" "$(recheck $LIVE $OTHER $GONE)"

echo; echo "== 1 / 7. The live participants are untouched"
check "LIVE reads the thread's messages (incl. GONE's earlier one)" "3" "$(as $LIVE "select count(*) from public.conversation_messages where conversation_id='$CONV';")"
check "LIVE can still send" "INSERT 0 1" "$(printf '%s\n' "set role authenticated; set request.jwt.claim.sub='$LIVE'; insert into public.conversation_messages(conversation_id, author_id, body) values ('$CONV','$LIVE','hello');" | psql -h $PGPROOF_HOST -p $PGPROOF_PORT -U postgres -d postgres -tA -f - 2>&1 | tr -d '\r' | tail -1)"
check "re-check: LIVE is still eligible" "1" "$(recheck $OWNER $CONV $LIVE)"
check "re-check: OWNER is eligible for LIVE's messages" "1" "$(recheck $LIVE $CONV $OWNER)"
check "read-time bell filter: the thread stays open to LIVE" "2" "$(open_to $LIVE $CONV)"
check "LIVE still sees the attachment rows and the owner's file" "2 1" "$(as $LIVE "select count(*) from public.conversation_message_attachments where conversation_id='$CONV';") $(as $LIVE "select count(*) from storage.objects where name='$APATH';")"
check "LIVE still sees GONE's revoked row (why the fan-out must filter it)" "1" "$(as $LIVE "select count(*) from public.conversation_participants where conversation_id='$CONV' and profile_id='$GONE' and revoked_at is not null;")"

echo; echo "== 8. Adding people later (20261130080000): history stays closed to them"
NEWBIE=55555555-5555-4555-8555-555555555555    # added after the thread already has messages
ADMIN=66666666-6666-4666-8666-666666666666     # platform admin, not the creator
$PSQL -v ON_ERROR_STOP=1 >/dev/null <<SQL || { echo "seed 8 FAILED"; exit 1; }
insert into public.profiles(id) values ('$NEWBIE'),('$ADMIN');
insert into public.profile_roles(profile_id, role) values ('$ADMIN','admin');
SQL
# The app server's call: service_role, after the contact gate held in TypeScript.
svc() { printf '%s\n' "set role service_role; $*" | $PSQL -f - 2>&1 | tr -d '\r' | sed 's/^psql:<stdin>:[0-9]*: //'; }
add() { svc "select public.add_conversation_participant_v1('$1','$2','$3');"; }
TOTAL=$(q "select count(*) from public.conversation_messages where conversation_id='$CONV';")

check "existing participants keep the whole history (visible_from = -infinity)" "0" "$(q "select count(*) from public.conversation_participants where conversation_id='$CONV' and visible_from <> '-infinity';")"
check "LIVE (an existing participant) still reads every message" "$TOTAL" "$(as $LIVE "select count(*) from public.conversation_messages where conversation_id='$CONV';")"
has "an end-user session cannot call the add RPC at all" "permission denied" "$(as $OWNER "select public.add_conversation_participant_v1('$OWNER','$CONV','$NEWBIE');")"
has "the server refuses an actor who is neither creator nor admin" "not_authorized" "$(add $LIVE $CONV $NEWBIE)"
has "nobody adds themselves through it" "invalid_input" "$(add $OWNER $CONV $OWNER)"
check "the creator adds NEWBIE" "added" "$(add $OWNER $CONV $NEWBIE)"
check "adding a live participant again is a no-op" "already_participant" "$(add $OWNER $CONV $NEWBIE)"
check "the add is audited (actor, thread, person)" "1" "$(q "select count(*) from public.audit_logs where action='conversation_participant_added' and actor_id='$OWNER' and entity_id='$CONV' and payload->>'profile_id'='$NEWBIE';")"
check "a direct thread that gains a third person becomes a team thread" "team" "$(q "select kind from public.conversations where id='$CONV';")"
check "NEWBIE sees the thread" "1" "$(as $NEWBIE "select count(*) from public.conversations where id='$CONV';")"
check "NEWBIE reads none of the $TOTAL earlier messages" "0" "$(as $NEWBIE "select count(*) from public.conversation_messages where conversation_id='$CONV';")"
check "NEWBIE sees no earlier attachment row" "0" "$(as $NEWBIE "select count(*) from public.conversation_message_attachments where conversation_id='$CONV';")"
check "NEWBIE cannot read an earlier stored file" "0" "$(as $NEWBIE "select count(*) from storage.objects where bucket_id='conversation-attachments' and name='$APATH';")"
check "NEWBIE cannot backdate its visibility (column grant: last_read_at only)" "1" "$(as $NEWBIE "update public.conversation_participants set visible_from='-infinity' where conversation_id='$CONV' and profile_id='$NEWBIE';" | grep -c 'permission denied')"
$PSQL -c "insert into public.conversation_messages(conversation_id, author_id, body) values ('$CONV','$OWNER','after newbie');" >/dev/null
check "NEWBIE reads exactly the message written after the add" "after newbie" "$(as $NEWBIE "select string_agg(body, ',') from public.conversation_messages where conversation_id='$CONV';")"
check "NEWBIE can write" "INSERT 0 1" "$(printf '%s\n' "set role authenticated; set request.jwt.claim.sub='$NEWBIE'; insert into public.conversation_messages(conversation_id, author_id, body) values ('$CONV','$NEWBIE','newbie here');" | psql -h $PGPROOF_HOST -p $PGPROOF_PORT -U postgres -d postgres -tA -f - 2>&1 | tr -d '\r' | tail -1)"
NATT=a0000000-0000-4000-8000-0000000000c1
NPATH="$CONV/$OWNER/$NATT/later.png"
MSGN=$(q "select id from public.conversation_messages where conversation_id='$CONV' and body='after newbie';")
as $OWNER "insert into storage.objects(bucket_id, name) values ('conversation-attachments','$NPATH');" >/dev/null
as $OWNER "select public.register_conversation_message_attachment('$NATT','$MSGN','later.png','image/png',10,'$NPATH');" >/dev/null
check "NEWBIE sees the attachment row of the later message only" "$NATT" "$(as $NEWBIE "select string_agg(id::text, ',') from public.conversation_message_attachments where conversation_id='$CONV';")"
check "NEWBIE reads the later stored file, not the earlier one" "1 0" "$(as $NEWBIE "select count(*) from storage.objects where name='$NPATH';") $(as $NEWBIE "select count(*) from storage.objects where name='$APATH';")"
check "LIVE still reads every message and attachment" "$((TOTAL+2)) 3" "$(as $LIVE "select count(*) from public.conversation_messages where conversation_id='$CONV';") $(as $LIVE "select count(*) from public.conversation_message_attachments where conversation_id='$CONV';")"
# A client-chosen visible_from on insert is overwritten by the trigger.
$PSQL -v ON_ERROR_STOP=1 >/dev/null <<SQL || { echo "seed 8b FAILED"; exit 1; }
insert into public.conversations(id, created_by, subject, kind) values ('c0000000-0000-4000-8000-000000000003','$OWNER','own','team');
SQL
as $OWNER "insert into public.conversation_participants(conversation_id, profile_id, added_by, visible_from) values ('c0000000-0000-4000-8000-000000000003','$OWNER','$OWNER','-infinity');" >/dev/null
check "a backdated visible_from on insert is replaced by now()" "0" "$(q "select count(*) from public.conversation_participants where conversation_id='c0000000-0000-4000-8000-000000000003' and visible_from = '-infinity';")"

echo; echo "== 8r. Re-adding a removed person does not give back the gap"
check "the creator re-adds GONE" "readded" "$(add $OWNER $CONV $GONE)"
check "the re-add is audited with the earlier removal" "1" "$(q "select count(*) from public.audit_logs where action='conversation_participant_readded' and entity_id='$CONV' and payload->>'profile_id'='$GONE' and payload ? 'previous_revoked_at';")"
# The re-add overwrites added_at / added_by / visible_from on the row; the
# audit row keeps the earlier grant (Codex P2 on #3878). GONE's row predates
# 20261130080000, so its earlier visible_from is -infinity.
check "the re-add audit keeps the earlier grant: added_by, added_at, visible_from" "$OWNER|true|-infinity" "$(q "select (payload->>'previous_added_by') || '|' || ((payload->>'previous_added_at')::timestamptz < (select added_at from public.conversation_participants where conversation_id='$CONV' and profile_id='$GONE'))::text || '|' || (payload->>'previous_visible_from') from public.audit_logs where action='conversation_participant_readded' and entity_id='$CONV' and payload->>'profile_id'='$GONE' order by created_at limit 1;")"
check "a first add carries no previous grant fields" "0" "$(q "select count(*) from public.audit_logs where action='conversation_participant_added' and (payload ? 'previous_added_at' or payload ? 'previous_added_by' or payload ? 'previous_visible_from');")"
check "GONE reads no message from before the re-add (not even its own)" "0" "$(as $GONE "select count(*) from public.conversation_messages where conversation_id='$CONV';")"
check "GONE sees no earlier attachment row" "0" "$(as $GONE "select count(*) from public.conversation_message_attachments where conversation_id='$CONV';")"
check "GONE still reads its own earlier upload (its own file), not the owner's" "1 0" "$(as $GONE "select count(*) from storage.objects where name='$GPATH';") $(as $GONE "select count(*) from storage.objects where name='$APATH';")"
$PSQL -c "insert into public.conversation_messages(conversation_id, author_id, body) values ('$CONV','$LIVE','after readd');" >/dev/null
check "GONE reads what is written after the re-add" "after readd" "$(as $GONE "select string_agg(body, ',') from public.conversation_messages where conversation_id='$CONV';")"
check "the creator can remove GONE again" "ok" "$(as $OWNER "select public.revoke_conversation_participant('$CONV','$GONE');")"
check "after the second removal GONE reads nothing" "0" "$(as $GONE "select count(*) from public.conversation_messages where conversation_id='$CONV';")"

echo; echo "== 8a. Admin, cap"
check "a platform admin (not the creator) adds someone" "added" "$(add $ADMIN $CONV $FRIEND)"
check "FRIEND reads none of the earlier messages" "0" "$(as $FRIEND "select count(*) from public.conversation_messages where conversation_id='$CONV';")"
has "an unknown profile is refused" "participant_not_found" "$(add $OWNER $CONV 77777777-7777-4777-8777-777777777777)"
CAP=c0000000-0000-4000-8000-000000000004
$PSQL -v ON_ERROR_STOP=1 >/dev/null <<SQL || { echo "seed cap FAILED"; exit 1; }
insert into public.conversations(id, created_by, subject, kind) values ('$CAP','$OWNER','cap','team');
insert into public.profiles(id) select gen_random_uuid() from generate_series(1, 20);
insert into public.conversation_participants(conversation_id, profile_id, added_by)
  select '$CAP', id, '$OWNER' from public.profiles where id not in ('$OWNER','$LIVE','$GONE','$FRIEND','$NEWBIE','$ADMIN') limit 20;
insert into public.conversation_participants(conversation_id, profile_id, added_by) values ('$CAP','$OWNER','$OWNER');
SQL
has "the 22nd live person is refused (creator + 20)" "participant_cap" "$(add $OWNER $CAP $NEWBIE)"
check "the refused add wrote nothing" "0" "$(q "select count(*) from public.conversation_participants where conversation_id='$CAP' and profile_id='$NEWBIE';")"

echo; echo "== 8t. The grant moment is the wall clock, not the transaction start (Codex P2 on #3878)"
LATE=88888888-8888-4888-8888-888888888888
$PSQL -c "insert into public.profiles(id) values ('$LATE');" >/dev/null
# X holds the thread lock (as a concurrent add would); the add for LATE starts,
# waits on the lock; a message is written and committed during that wait.
( printf '%s\n' "begin; select 1 from public.conversations where id='$CONV' for update; select pg_sleep(2); commit;" | $PSQL -f - >/dev/null 2>&1 ) &
sleep 0.3
( printf '%s\n' "set role service_role; begin; select now(); select public.add_conversation_participant_v1('$OWNER','$CONV','$LATE'); commit;" | $PSQL -f - >/dev/null 2>&1 ) &
sleep 0.5
$PSQL -c "insert into public.conversation_messages(conversation_id, author_id, body) values ('$CONV','$LIVE','written while the add waited');" >/dev/null
wait
check "the add that waited on the lock went through" "1" "$(q "select count(*) from public.conversation_participants where conversation_id='$CONV' and profile_id='$LATE' and revoked_at is null;")"
check "LATE cannot read the message committed while its add waited" "0" "$(as $LATE "select count(*) from public.conversation_messages where conversation_id='$CONV';")"
check "visible_from is after that message (wall clock of the grant)" "t" "$(q "select (select visible_from from public.conversation_participants where conversation_id='$CONV' and profile_id='$LATE') > (select created_at from public.conversation_messages where body='written while the add waited');")"
# Re-add after a removal, inside a transaction that started earlier: same rule.
as $OWNER "select public.revoke_conversation_participant('$CONV','$LATE');" >/dev/null
( printf '%s\n' "set role service_role; begin; select now(); select pg_sleep(1); select public.add_conversation_participant_v1('$OWNER','$CONV','$LATE'); commit;" | $PSQL -f - >/dev/null 2>&1 ) &
sleep 0.4
$PSQL -c "insert into public.conversation_messages(conversation_id, author_id, body) values ('$CONV','$LIVE','written before the re-add');" >/dev/null
wait
check "a re-add of a post-migration grant records its earlier wall-clock visible_from" "t" "$(q "select (payload->>'previous_visible_from')::timestamptz > '-infinity' and (payload->>'previous_visible_from')::timestamptz < (select visible_from from public.conversation_participants where conversation_id='$CONV' and profile_id='$LATE') from public.audit_logs where action='conversation_participant_readded' and payload->>'profile_id'='$LATE' order by created_at desc limit 1;")"
check "a re-add stamps its own moment: the message written before it stays closed" "0" "$(as $LATE "select count(*) from public.conversation_messages where conversation_id='$CONV' and body='written before the re-add';")"
check "the re-add went through" "1" "$(q "select count(*) from public.conversation_participants where conversation_id='$CONV' and profile_id='$LATE' and revoked_at is null;")"

echo; echo "== 8c. A thread created in the same transaction keeps its first message readable"
WI=c0000000-0000-4000-8000-000000000005
$PSQL -v ON_ERROR_STOP=1 >/dev/null <<SQL || { echo "seed 8c FAILED"; exit 1; }
begin;
insert into public.conversations(id, created_by, subject) values ('$WI','$OWNER','instruction');
insert into public.conversation_participants(conversation_id, profile_id, added_by) values ('$WI','$OWNER','$OWNER'), ('$WI','$LIVE','$OWNER');
insert into public.conversation_messages(conversation_id, author_id, body) values ('$WI','$OWNER','first instruction');
commit;
SQL
check "the worker reads the instruction written in the creating transaction" "1" "$(as $LIVE "select count(*) from public.conversation_messages where conversation_id='$WI';")"
check "rows inserted with their thread start at -infinity (no earlier history exists)" "2" "$(q "select count(*) from public.conversation_participants where conversation_id='$WI' and visible_from = '-infinity';")"
# The app server adds the other person in a LATER request (createConversationCore):
# the row gets the wall clock, and the first message sent after it is readable.
WJ=c0000000-0000-4000-8000-000000000006
$PSQL -c "insert into public.conversations(id, created_by, subject) values ('$WJ','$OWNER','later add');" >/dev/null
$PSQL -c "insert into public.conversation_participants(conversation_id, profile_id, added_by) values ('$WJ','$OWNER','$OWNER');" >/dev/null
printf '%s\n' "set role service_role; insert into public.conversation_participants(conversation_id, profile_id, added_by) values ('$WJ','$LIVE','$OWNER');" | $PSQL -f - >/dev/null 2>&1
$PSQL -c "insert into public.conversation_messages(conversation_id, author_id, body) values ('$WJ','$OWNER','hello');" >/dev/null
check "a server-side insert in a later request is stamped by the wall clock" "1" "$(q "select count(*) from public.conversation_participants where conversation_id='$WJ' and profile_id='$LIVE' and visible_from > '-infinity';")"
check "and the first message after it is readable" "1" "$(as $LIVE "select count(*) from public.conversation_messages where conversation_id='$WJ';")"

echo; echo "== 8k. A 1:1 thread stays direct when its other person is re-added (Codex P2 on #3878)"
DK=c0000000-0000-4000-8000-000000000007
$PSQL -c "insert into public.conversations(id, created_by, subject, kind) values ('$DK','$OWNER','pair','direct');" >/dev/null
$PSQL -c "insert into public.conversation_participants(conversation_id, profile_id, added_by) values ('$DK','$OWNER','$OWNER'), ('$DK','$LIVE','$OWNER');" >/dev/null
check "the creator removes the other person of the 1:1 thread" "ok" "$(as $OWNER "select public.revoke_conversation_participant('$DK','$LIVE');")"
check "and re-adds them" "readded" "$(add $OWNER $DK $LIVE)"
check "two live people again: the thread is still direct" "direct" "$(q "select kind from public.conversations where id='$DK';")"
check "the re-add audit row claims no kind change" "0" "$(q "select count(*) from public.audit_logs where entity_id='$DK' and payload ? 'kind_changed_from';")"
check "a third live person turns it into a team thread" "added team" "$(add $OWNER $DK $NEWBIE) $(q "select kind from public.conversations where id='$DK';")"
check "that add records the kind change" "1" "$(q "select count(*) from public.audit_logs where entity_id='$DK' and payload->>'kind_changed_from'='direct';")"
# Swap (Codex P1 on #3878): A removes B and adds C. Only A and C are live, but
# the 1:1 lookups still see B's removed row, so the thread must stop being a
# direct thread or A-B contact would resolve to the A-C thread.
DS=c0000000-0000-4000-8000-000000000008
$PSQL -c "insert into public.conversations(id, created_by, subject, kind) values ('$DS','$OWNER','swap','direct');" >/dev/null
$PSQL -c "insert into public.conversation_participants(conversation_id, profile_id, added_by) values ('$DS','$OWNER','$OWNER'), ('$DS','$LIVE','$OWNER');" >/dev/null
as $OWNER "select public.revoke_conversation_participant('$DS','$LIVE');" >/dev/null
check "swapping the other person for someone else makes it a team thread" "added team" "$(add $OWNER $DS $NEWBIE) $(q "select kind from public.conversations where id='$DS';")"
check "so no direct thread pairs OWNER with LIVE any more" "0" "$(q "select count(*) from public.conversations c where c.kind='direct' and c.id='$DS';")"

echo; echo "== 8m. A message whose transaction began before an add, inserted after it, is visible (Codex P2 on #3878)"
PROBE=99999999-9999-4999-8999-999999999999
MC=c0000000-0000-4000-8000-000000000009
MATT=a0000000-0000-4000-8000-0000000000d1
MPATH="$MC/$LIVE/$MATT/m.png"
$PSQL -c "insert into public.profiles(id) values ('$PROBE');" >/dev/null
$PSQL -c "insert into public.conversations(id, created_by, subject, kind) values ('$MC','$OWNER','probe','team');" >/dev/null
$PSQL -c "insert into public.conversation_participants(conversation_id, profile_id, added_by) values ('$MC','$OWNER','$OWNER'), ('$MC','$LIVE','$OWNER');" >/dev/null
# Before the add: a message inserted and committed now must stay closed to PROBE.
printf '%s\n' "set role authenticated; set request.jwt.claim.sub='$LIVE'; insert into public.conversation_messages(conversation_id, author_id, body) values ('$MC','$LIVE','before the add');" | $PSQL -f - >/dev/null 2>&1
# tx M (LIVE's send) begins and runs a statement; tx G adds PROBE and commits;
# then M inserts its message (and an attachment) and commits.
( printf '%s\n' "begin; set local role authenticated; set local request.jwt.claim.sub='$LIVE'; select 1; select pg_sleep(1.5); insert into public.conversation_messages(conversation_id, author_id, body) values ('$MC','$LIVE','sent after the add'); insert into storage.objects(bucket_id, name) values ('conversation-attachments','$MPATH'); select public.register_conversation_message_attachment('$MATT', (select id from public.conversation_messages where body='sent after the add'), 'm.png','image/png',10,'$MPATH'); commit;" | $PSQL -f - > "$LFD/m.out" 2>&1 ) &
sleep 0.5
check "tx G adds PROBE while tx M is open" "added" "$(add $OWNER $MC $PROBE)"
wait
check "tx M committed its message and attachment" "1 1" "$(q "select count(*) from public.conversation_messages where conversation_id='$MC' and body='sent after the add';") $(q "select count(*) from public.conversation_message_attachments where id='$MATT';")"
check "PROBE reads the message inserted after its add (begun before it)" "sent after the add" "$(as $PROBE "select string_agg(body, ',') from public.conversation_messages where conversation_id='$MC';")"
check "PROBE sees that message's attachment row and its stored file" "1 1" "$(as $PROBE "select count(*) from public.conversation_message_attachments where conversation_id='$MC';") $(as $PROBE "select count(*) from storage.objects where name='$MPATH';")"
check "the message committed before the add stays closed to PROBE" "0" "$(as $PROBE "select count(*) from public.conversation_messages where conversation_id='$MC' and body='before the add';")"
check "the message time is the insert's wall clock, after the grant" "t" "$(q "select (select created_at from public.conversation_messages where body='sent after the add') > (select visible_from from public.conversation_participants where conversation_id='$MC' and profile_id='$PROBE');")"
check "an explicit created_at (import / backfill) is kept as given" "2020-01-01 00:00:00+00" "$(printf '%s\n' "set timezone='UTC'; insert into public.conversation_messages(conversation_id, author_id, body, created_at) values ('$MC','$OWNER','imported','2020-01-01T00:00:00Z') returning created_at;" | $PSQL -f - 2>&1 | tr -d '\r' | grep -E '^[0-9]{4}-' | head -1)"

echo; echo "== 8p. createConversationCore's real order: thread, creator row, others, then the first message (prod walk 46493799864 follow-up)"
CP=c0000000-0000-4000-8000-00000000000a
# request 1: the creator's session inserts the thread
printf '%s\n' "set role authenticated; set request.jwt.claim.sub='$OWNER'; insert into public.conversations(id, created_by, subject, kind) values ('$CP','$OWNER','core order','direct');" | $PSQL -f - >/dev/null 2>&1
# request 2: the creator's session adds itself (a later transaction: wall-clock stamp)
printf '%s\n' "set role authenticated; set request.jwt.claim.sub='$OWNER'; insert into public.conversation_participants(conversation_id, profile_id, added_by) values ('$CP','$OWNER','$OWNER');" | $PSQL -f - >/dev/null 2>&1
# request 3: the server adds the other person (service_role)
printf '%s\n' "set role service_role; insert into public.conversation_participants(conversation_id, profile_id, added_by) values ('$CP','$LIVE','$OWNER');" | $PSQL -f - >/dev/null 2>&1
# later: the creator's first message through the composer
printf '%s\n' "set role authenticated; set request.jwt.claim.sub='$OWNER'; insert into public.conversation_messages(conversation_id, author_id, body) values ('$CP','$OWNER','first message');" | $PSQL -f - >/dev/null 2>&1
check "both initial rows are stamped by the wall clock (not -infinity)" "2" "$(q "select count(*) from public.conversation_participants where conversation_id='$CP' and visible_from > '-infinity';")"
check "the creator reads its own first message" "1" "$(as $OWNER "select count(*) from public.conversation_messages where conversation_id='$CP';")"
check "the other person reads the first message" "1" "$(as $LIVE "select count(*) from public.conversation_messages where conversation_id='$CP';")"
check "the first message is after every initial grant" "0" "$(q "select count(*) from public.conversation_participants cp join public.conversation_messages m on m.conversation_id=cp.conversation_id where cp.conversation_id='$CP' and m.created_at < cp.visible_from;")"

echo; echo "Result: $pass passed, $fail failed"
[ "$fail" -eq 0 ]
