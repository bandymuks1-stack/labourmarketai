-- Rollback of 20261225100000_leadership_history_v1. Nothing was stored, so
-- nothing is lost: the worked-periods read returns to its previous body, the
-- new read and its index go.
create or replace function public.my_worked_organization_periods_v1(p_org_ids uuid[])
 returns table (
   id uuid,
   organization_id uuid,
   period_label text,
   legal_entity_label text,
   legal_entity_relation text,
   basis text,
   period_start date,
   period_end date,
   continuity text,
   source_labels text[],
   supersedes_id uuid,
   created_at timestamptz
 )
 language sql
 stable security definer
 set search_path to 'public'
as $function$
  select p.id, p.organization_id, p.period_label, p.legal_entity_label,
         p.legal_entity_relation, p.basis, p.period_start, p.period_end, p.continuity,
         p.source_labels, p.supersedes_id, p.created_at
    from public.organization_history_periods p
   where auth.uid() is not null
     and p.organization_id = any (p_org_ids[1:100])
     and (
       exists (select 1 from public.engagement_contexts ec
                where ec.organization_id = p.organization_id
                  and ec.profile_id = auth.uid())
       or exists (select 1 from public.organization_people op
                   where op.organization_id = p.organization_id
                     and op.linked_profile_id = auth.uid()
                     and op.link_state = 'linked'
                     and op.link_method = 'worker_confirmed'))
   order by p.created_at, p.id;
$function$;

revoke all on function public.my_worked_organization_periods_v1(uuid[]) from public;
revoke all on function public.my_worked_organization_periods_v1(uuid[]) from anon;
grant execute on function public.my_worked_organization_periods_v1(uuid[]) to authenticated;

drop function if exists public.my_leadership_history_v1();
drop function if exists public._my_leadership_episodes_v1();
drop index if exists public.audit_logs_membership_role_change_idx;
