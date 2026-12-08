-- =====================================================================
-- 20261208160000_rls_worker_lookup_initplan_v1  (#3604; was 20261122130000)
-- PERFORMANCE ONLY. Same rule, same rows, same roles: every `auth.uid()`
-- inside the 18 policies that look up the caller's own `workers` row
-- becomes `(select auth.uid())` (Supabase advisor lint 0003,
-- auth_rls_initplan).
--
-- WHY: a policy sub-query `from workers w where ... w.profile_id = auth.uid()`
-- does not use the unique index `workers_profile_id_key`: the inline call is
-- not a constant to the planner. The sub-query then scans EVERY worker row,
-- and the workers table's own select policy (caller_has_worker_relation_v1,
-- ten branches) runs on each of them before the profile filter. Measured on
-- production 2026-11-22 as an authenticated worker: one booking_requests
-- list read 320-380 ms (mean ~317 ms in the later sample); the same lookup
-- written with (select auth.uid()) uses the index and takes 1.7 ms. The cost
-- grows with the number of workers, on every read of these 18 tables.
--
-- SEMANTICS: (select auth.uid()) returns the same value as auth.uid() (one
-- JWT per statement). No predicate, role, command or permissive flag
-- changes. Every body below is production's text as read from pg_policies
-- on 2026-12-08 (after #3575 and every later security migration) with only
-- that substitution; nothing older is written back.
--
-- DRIFT GUARD: the block below refuses to run unless all 18 policies still
-- carry exactly that production text (md5 of pg_policies.qual and
-- with_check, i.e. pg_get_expr). If any later migration has changed one of
-- them, this file stops and must be re-read against production first.
--
-- RED CLASS (ALTER POLICY): human gate before apply. Apply only via
-- Supabase MCP apply_migration, after approval.
-- ROLLBACK: supabase/rollbacks/20261208160000_rls_worker_lookup_initplan_v1.down.sql
-- restores each body exactly as production read 2026-12-08.
-- =====================================================================

begin;

do $guard$
declare
  expected int;
  matched int;
  drifted text;
begin
  with want(tbl, pol, qual_md5, check_md5) as (
    values
      ('asset_assignments', 'asset_assignments_select', '0fc6a070b375fc9aef33b0e9a26859fa', 'd41d8cd98f00b204e9800998ecf8427e'),
      ('booking_request_events', 'booking_request_events_select', '625cf16508c7108a0dfe2b6888410cd7', 'd41d8cd98f00b204e9800998ecf8427e'),
      ('booking_requests', 'booking_requests_select', 'c4a64259764fe1eea683779ee9293568', 'd41d8cd98f00b204e9800998ecf8427e'),
      ('commercial_handoffs', 'commercial_handoffs_worker_select', '830d4c4b5aedfb6d8ab443edec643e12', 'd41d8cd98f00b204e9800998ecf8427e'),
      ('company_worker_engagements', 'company_worker_engagements_select', 'fe8b58417b042fd79189c2b28a690056', 'd41d8cd98f00b204e9800998ecf8427e'),
      ('contact_disclosure_request_events', 'contact_disclosure_request_events_select', 'd7583542a33fc6f1dc6542cf79c95334', 'd41d8cd98f00b204e9800998ecf8427e'),
      ('contact_disclosure_requests', 'contact_disclosure_requests_select', 'aa3425b0c16f0041d20cc69b21a2f86a', 'd41d8cd98f00b204e9800998ecf8427e'),
      ('demand_interest_signals', 'demand_interest_signals_worker_insert', 'd41d8cd98f00b204e9800998ecf8427e', '51af5930f6c35f3cf2c5eb6e313cbfc1'),
      ('demand_interest_signals', 'demand_interest_signals_worker_select', 'f5ce63137a21b37b57509267d34a2c7d', 'd41d8cd98f00b204e9800998ecf8427e'),
      ('demand_interest_signals', 'demand_interest_signals_worker_update', 'f5ce63137a21b37b57509267d34a2c7d', 'f5ce63137a21b37b57509267d34a2c7d'),
      ('organization_people', 'organization_people_subject_decides', '4e80fe3639ac53aa4c01cf8e447418ad', '2d351b9511bb9fb46ced83b25663c167'),
      ('project_worker_operational_statuses', 'pwos_select', '2b3a099c9552be81b21ab242a8e85416', 'd41d8cd98f00b204e9800998ecf8427e'),
      ('project_worker_readiness_items', 'pwri_select', 'cc48fa73f98f597c7a609070d0c676b8', 'd41d8cd98f00b204e9800998ecf8427e'),
      ('work_plan_entries', 'work_plan_entries_select', '83f89055e74468c54be1064dfd4b2530', 'd41d8cd98f00b204e9800998ecf8427e'),
      ('worker_absences', 'worker_absences_select', '2de2cfab1b803ca7a2e832e49c6c3690', 'd41d8cd98f00b204e9800998ecf8427e'),
      ('worker_documents', 'worker_documents_select', 'd54af2eaee108e1e2496d74e59dd3070', 'd41d8cd98f00b204e9800998ecf8427e'),
      ('worker_saved_opportunities', 'worker_saved_opportunities_select', 'bafc36b135f562c1d2c87cf19d26a34f', 'd41d8cd98f00b204e9800998ecf8427e'),
      ('worker_saved_searches', 'worker_saved_searches_select', '8ed5e2eefae1b47121232849577edc5e', 'd41d8cd98f00b204e9800998ecf8427e')
  ), have as (
    select w.tbl, w.pol,
           (p.policyname is not null
            and md5(coalesce(p.qual, '')) = w.qual_md5
            and md5(coalesce(p.with_check, '')) = w.check_md5) as same
      from want w
      left join pg_policies p
        on p.schemaname = 'public' and p.tablename = w.tbl and p.policyname = w.pol
  )
  select count(*), count(*) filter (where same),
         string_agg(tbl || '.' || pol, ', ' order by tbl, pol) filter (where not same)
    into expected, matched, drifted
    from have;
  if expected <> 18 or matched <> 18 then
    raise exception '20261208160000: policy text differs from production as read 2026-12-08, refusing: %', coalesce(drifted, '(none)');
  end if;
end
$guard$;

alter policy asset_assignments_select on public.asset_assignments
  using ((caller_manages_asset(asset_id) OR is_admin() OR (EXISTS ( SELECT 1
   FROM workers w
  WHERE ((w.id = asset_assignments.worker_id) AND (w.profile_id = (select auth.uid())))))));

alter policy booking_request_events_select on public.booking_request_events
  using (((EXISTS ( SELECT 1
   FROM booking_requests br
  WHERE ((br.id = booking_request_events.booking_request_id) AND ((br.owner_id = (select auth.uid())) OR (EXISTS ( SELECT 1
           FROM workers w
          WHERE ((w.id = br.worker_id) AND (w.profile_id = (select auth.uid()))))))))) OR is_admin()));

alter policy booking_requests_select on public.booking_requests
  using ((((owner_id = (select auth.uid())) AND ((organization_id IS NULL) OR has_org_demand_access(organization_id))) OR (EXISTS ( SELECT 1
   FROM workers w
  WHERE ((w.id = booking_requests.worker_id) AND (w.profile_id = (select auth.uid()))))) OR is_admin() OR has_org_demand_access(organization_id)));

alter policy commercial_handoffs_worker_select on public.commercial_handoffs
  using ((is_admin() OR (worker_id IN ( SELECT w.id
   FROM workers w
  WHERE (w.profile_id = (select auth.uid()))))));

alter policy company_worker_engagements_select on public.company_worker_engagements
  using ((owns_company(company_id) OR (EXISTS ( SELECT 1
   FROM workers w
  WHERE ((w.id = company_worker_engagements.worker_id) AND (w.profile_id = (select auth.uid()))))) OR is_admin()));

alter policy contact_disclosure_request_events_select on public.contact_disclosure_request_events
  using (((EXISTS ( SELECT 1
   FROM contact_disclosure_requests r
  WHERE ((r.id = contact_disclosure_request_events.contact_disclosure_request_id) AND ((r.owner_id = (select auth.uid())) OR (EXISTS ( SELECT 1
           FROM workers w
          WHERE ((w.id = r.worker_id) AND (w.profile_id = (select auth.uid()))))))))) OR is_admin()));

alter policy contact_disclosure_requests_select on public.contact_disclosure_requests
  using (((owner_id = (select auth.uid())) OR (EXISTS ( SELECT 1
   FROM workers w
  WHERE ((w.id = contact_disclosure_requests.worker_id) AND (w.profile_id = (select auth.uid()))))) OR is_admin() OR has_org_demand_access(organization_id)));

alter policy demand_interest_signals_worker_insert on public.demand_interest_signals
  with check (((worker_id IN ( SELECT w.id
   FROM workers w
  WHERE (w.profile_id = (select auth.uid())))) AND (status = 'interested'::text) AND (((request_id IS NOT NULL) AND (EXISTS ( SELECT 1
   FROM list_open_demand_for_workers() b(id, role_text, country, team_size, start_period, accommodation, created_at, company_name, route_status, location_label, transport, required_tools, structured, need_skill_slugs, need_skill_source)
  WHERE (b.id = demand_interest_signals.request_id)))) OR ((request_id IS NULL) AND (public_vacancy_id IS NOT NULL)))));

alter policy demand_interest_signals_worker_select on public.demand_interest_signals
  using ((worker_id IN ( SELECT w.id
   FROM workers w
  WHERE (w.profile_id = (select auth.uid())))));

alter policy demand_interest_signals_worker_update on public.demand_interest_signals
  using ((worker_id IN ( SELECT w.id
   FROM workers w
  WHERE (w.profile_id = (select auth.uid())))))
  with check ((worker_id IN ( SELECT w.id
   FROM workers w
  WHERE (w.profile_id = (select auth.uid())))));

alter policy organization_people_subject_decides on public.organization_people
  using ((linked_profile_id = (select auth.uid())))
  with check ((((link_state = 'linked'::text) AND (link_method = 'worker_confirmed'::text) AND (linked_profile_id = (select auth.uid())) AND (EXISTS ( SELECT 1
   FROM workers w
  WHERE ((w.id = organization_people.linked_worker_id) AND (w.profile_id = (select auth.uid())))))) OR ((link_state = 'unlinked'::text) AND (linked_profile_id IS NULL) AND (linked_worker_id IS NULL))));

alter policy pwos_select on public.project_worker_operational_statuses
  using ((can_manage_project(project_id) OR (EXISTS ( SELECT 1
   FROM workers w
  WHERE ((w.id = project_worker_operational_statuses.worker_id) AND (w.profile_id = (select auth.uid()))))) OR is_admin()));

alter policy pwri_select on public.project_worker_readiness_items
  using ((can_manage_project(project_id) OR (EXISTS ( SELECT 1
   FROM workers w
  WHERE ((w.id = project_worker_readiness_items.worker_id) AND (w.profile_id = (select auth.uid()))))) OR is_admin()));

alter policy work_plan_entries_select on public.work_plan_entries
  using ((manages_organization(organization_id) OR (EXISTS ( SELECT 1
   FROM workers w
  WHERE ((w.id = work_plan_entries.worker_id) AND (w.profile_id = (select auth.uid())))))));

alter policy worker_absences_select on public.worker_absences
  using (((EXISTS ( SELECT 1
   FROM workers w
  WHERE ((w.id = worker_absences.worker_id) AND (w.profile_id = (select auth.uid()))))) OR (caller_manages_worker_absence(worker_id) AND (status = 'requested'::text)) OR is_admin()));

alter policy worker_documents_select on public.worker_documents
  using (((EXISTS ( SELECT 1
   FROM workers w
  WHERE ((w.id = worker_documents.worker_id) AND (w.profile_id = (select auth.uid()))))) OR is_admin()));

alter policy worker_saved_opportunities_select on public.worker_saved_opportunities
  using (((EXISTS ( SELECT 1
   FROM workers w
  WHERE ((w.id = worker_saved_opportunities.worker_id) AND (w.profile_id = (select auth.uid()))))) OR is_admin()));

alter policy worker_saved_searches_select on public.worker_saved_searches
  using (((EXISTS ( SELECT 1
   FROM workers w
  WHERE ((w.id = worker_saved_searches.worker_id) AND (w.profile_id = (select auth.uid()))))) OR is_admin()));

commit;
