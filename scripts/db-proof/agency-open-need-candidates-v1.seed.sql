-- Seed for agency-open-need-candidates-v1.sh — SYNTHETIC rows only, written BEFORE the two migrations
-- under test, so they are the "pre-existing data" whose fingerprint must not change on apply.
--
-- People (profiles)                                     Companies / organizations
--   PA  a1..01 Agency Alpha owner                         AGA  company_type staffing_agency, ORG_AGA
--   PAM a1..02 Agency Alpha org MANAGER (not owner)       AGB  no type, ORG-2 role workforce_provider, ORG_AGB
--   PB  a2..01 Agency Beta owner                          CL   the client company, ORG_CL (needs R, RE)
--   PC  c1..01 Client owner (owns CL, owns needs R, RE)   SUPC a non-agency supplier company, ORG_S (owner PS)
--   PCM c1..02 Client org manager by membership           SUPC2 PS's second company, ORG_S2
--   PS  5a..01 Supplier owner (company offer to work)
--   PX  ff..ff a stranger
-- Workers: W1..W11, WND (no consent), WPA (paused on roster) on AGA's roster; WOFF (consented, no roster);
--          WB on AGB's roster; E1,E2 (SUPC roster, members of brigade BR1); E3 (SUPC2 roster, member of BR_OTHERCO).
begin;

insert into public.profiles (id, active_role, full_name) values
  ('a1000000-0000-0000-0000-000000000001','company','Alpha Owner'),
  ('a1000000-0000-0000-0000-000000000002','company','Alpha Manager'),
  ('a2000000-0000-0000-0000-000000000001','company','Beta Owner'),
  ('c1000000-0000-0000-0000-000000000001','company','Client Owner'),
  ('c1000000-0000-0000-0000-000000000002','company','Client Org Manager'),
  ('5a000000-0000-0000-0000-000000000001','company','Supplier Owner'),
  ('ffffffff-0000-0000-0000-0000000000ff','worker','Stranger');
insert into public.profiles (id, active_role, full_name)
  select ('b0000000-0000-0000-0000-0000000000' || lpad(g::text, 2, '0'))::uuid, 'worker', 'Secretname Worker' || g
    from generate_series(1, 11) g;
insert into public.profiles (id, active_role, full_name) values
  ('b0000000-0000-0000-0000-0000000000a1','worker','Secretname NoConsent'),
  ('b0000000-0000-0000-0000-0000000000a2','worker','Secretname Paused'),
  ('b0000000-0000-0000-0000-0000000000a3','worker','Secretname OffRoster'),
  ('b0000000-0000-0000-0000-0000000000a4','worker','Secretname BetaWorker'),
  ('e0000000-0000-0000-0000-000000000001','worker','Crew One'),
  ('e0000000-0000-0000-0000-000000000002','worker','Crew Two'),
  ('e0000000-0000-0000-0000-000000000003','worker','Crew Three');

insert into public.companies (id, owner_profile_id, profile_id, verification_status, display_name, legal_name, company_type) values
  ('a1c00000-0000-0000-0000-000000000001','a1000000-0000-0000-0000-000000000001','a1000000-0000-0000-0000-000000000001','verified','Agency Alpha','Agency Alpha UAB','staffing_agency'),
  ('a2c00000-0000-0000-0000-000000000001','a2000000-0000-0000-0000-000000000001','a2000000-0000-0000-0000-000000000001','verified','Agency Beta','Agency Beta UAB',null),
  ('c1c00000-0000-0000-0000-000000000001','c1000000-0000-0000-0000-000000000001','c1000000-0000-0000-0000-000000000001','verified','Clientco Shipyard','Clientco Shipyard AS','client'),
  ('5ac00000-0000-0000-0000-000000000001','5a000000-0000-0000-0000-000000000001','5a000000-0000-0000-0000-000000000001','verified','Supplier Works','Supplier Works UAB','contractor'),
  ('5ac00000-0000-0000-0000-000000000002','5a000000-0000-0000-0000-000000000001','5a000000-0000-0000-0000-000000000001','verified','Supplier Two','Supplier Two UAB','contractor');

insert into public.organizations (id, organization_type, display_name, owner_profile_id, legacy_company_id, created_at) values
  ('a1000000-0000-0000-0000-00000000000a','company','Agency Alpha','a1000000-0000-0000-0000-000000000001','a1c00000-0000-0000-0000-000000000001','2026-01-01'),
  ('a2000000-0000-0000-0000-00000000000a','company','Agency Beta','a2000000-0000-0000-0000-000000000001','a2c00000-0000-0000-0000-000000000001','2026-01-01'),
  ('c1000000-0000-0000-0000-00000000000a','company','Clientco Shipyard','c1000000-0000-0000-0000-000000000001','c1c00000-0000-0000-0000-000000000001','2026-01-01'),
  ('5a000000-0000-0000-0000-00000000000a','company','Supplier Works','5a000000-0000-0000-0000-000000000001','5ac00000-0000-0000-0000-000000000001','2026-01-01'),
  ('5a000000-0000-0000-0000-00000000000b','company','Supplier Two','5a000000-0000-0000-0000-000000000001','5ac00000-0000-0000-0000-000000000002','2026-01-01'),
  -- brigades
  ('7b000000-0000-0000-0000-000000000001','team','Crew One Brigade','5a000000-0000-0000-0000-000000000001',null,'2026-02-01'),
  ('7b000000-0000-0000-0000-000000000002','team','Empty Brigade','5a000000-0000-0000-0000-000000000001',null,'2026-02-02'),
  ('7b000000-0000-0000-0000-000000000003','team','Other Company Brigade','5a000000-0000-0000-0000-000000000001',null,'2026-02-03'),
  ('7b000000-0000-0000-0000-000000000004','team','Foreign Brigade','a2000000-0000-0000-0000-000000000001',null,'2026-02-04');
insert into public.organization_roles (organization_id, role_slug) values
  ('a2000000-0000-0000-0000-00000000000a','workforce_provider');

insert into public.engagement_contexts (profile_id, organization_id, status, relationship_slug, created_at) values
  ('a1000000-0000-0000-0000-000000000001','a1000000-0000-0000-0000-00000000000a','active','owner','2026-01-01'),
  ('a1000000-0000-0000-0000-000000000002','a1000000-0000-0000-0000-00000000000a','active','manager','2026-01-01'),
  ('a2000000-0000-0000-0000-000000000001','a2000000-0000-0000-0000-00000000000a','active','owner','2026-01-01'),
  ('c1000000-0000-0000-0000-000000000001','c1000000-0000-0000-0000-00000000000a','active','owner','2026-01-01'),
  ('5a000000-0000-0000-0000-000000000001','5a000000-0000-0000-0000-00000000000a','active','owner','2026-01-01'),
  ('5a000000-0000-0000-0000-000000000001','7b000000-0000-0000-0000-000000000001','active','owner','2026-02-01'),
  ('e0000000-0000-0000-0000-000000000001','7b000000-0000-0000-0000-000000000001','active','employee','2026-02-01'),
  ('e0000000-0000-0000-0000-000000000002','7b000000-0000-0000-0000-000000000001','active','employee','2026-02-01'),
  ('e0000000-0000-0000-0000-000000000003','7b000000-0000-0000-0000-000000000003','active','employee','2026-02-01'),
  ('a2000000-0000-0000-0000-000000000001','7b000000-0000-0000-0000-000000000004','active','owner','2026-02-01'),
  ('b0000000-0000-0000-0000-0000000000a4','7b000000-0000-0000-0000-000000000004','active','employee','2026-02-01');
-- The client org's demand-access manager (has_org_demand_access), not the company owner.
insert into public.company_memberships (profile_id, organization_id, status, role) values
  ('c1000000-0000-0000-0000-000000000002','c1000000-0000-0000-0000-00000000000a','active','manager');

-- Workers. W1 carries the facts the client is allowed to see.
insert into public.workers (id, profile_id, display_name, experience_years, current_location_country, availability_status, available_from)
  select ('b1000000-0000-0000-0000-0000000000' || lpad(g::text, 2, '0'))::uuid,
         ('b0000000-0000-0000-0000-0000000000' || lpad(g::text, 2, '0'))::uuid,
         'Secretname Worker' || g, 2 + g, 'LT', 'available_now', date '2026-12-15'
    from generate_series(1, 11) g;
insert into public.workers (id, profile_id, display_name, experience_years, current_location_country, availability_status) values
  ('b1000000-0000-0000-0000-0000000000a1','b0000000-0000-0000-0000-0000000000a1','Secretname NoConsent',4,'LV','available_now'),
  ('b1000000-0000-0000-0000-0000000000a2','b0000000-0000-0000-0000-0000000000a2','Secretname Paused',4,'LV','available_now'),
  ('b1000000-0000-0000-0000-0000000000a3','b0000000-0000-0000-0000-0000000000a3','Secretname OffRoster',4,'LV','available_now'),
  ('b1000000-0000-0000-0000-0000000000a4','b0000000-0000-0000-0000-0000000000a4','Secretname BetaWorker',4,'PL','available_now'),
  ('e1000000-0000-0000-0000-000000000001','e0000000-0000-0000-0000-000000000001','Crew One',5,'LT','available_now'),
  ('e1000000-0000-0000-0000-000000000002','e0000000-0000-0000-0000-000000000002','Crew Two',5,'LT','available_now'),
  ('e1000000-0000-0000-0000-000000000003','e0000000-0000-0000-0000-000000000003','Crew Three',5,'LT','available_now');
insert into public.skills (id, slug) values
  ('5c000000-0000-0000-0000-000000000001','welding'),
  ('5c000000-0000-0000-0000-000000000002','fitting');
insert into public.worker_skills (worker_id, skill_id, verified) values
  ('b1000000-0000-0000-0000-000000000001','5c000000-0000-0000-0000-000000000001',true),
  ('b1000000-0000-0000-0000-000000000001','5c000000-0000-0000-0000-000000000002',false);
insert into public.worker_languages (worker_id, lang, level) values
  ('b1000000-0000-0000-0000-000000000001','en','B2'),
  ('b1000000-0000-0000-0000-000000000001','lt','native');

-- Rosters.
insert into public.company_workers (company_id, worker_id, status)
  select 'a1c00000-0000-0000-0000-000000000001', ('b1000000-0000-0000-0000-0000000000' || lpad(g::text, 2, '0'))::uuid, 'active'
    from generate_series(1, 11) g;
insert into public.company_workers (company_id, worker_id, status) values
  ('a1c00000-0000-0000-0000-000000000001','b1000000-0000-0000-0000-0000000000a1','active'),
  ('a1c00000-0000-0000-0000-000000000001','b1000000-0000-0000-0000-0000000000a2','paused'),
  ('a2c00000-0000-0000-0000-000000000001','b1000000-0000-0000-0000-0000000000a4','active'),
  ('5ac00000-0000-0000-0000-000000000001','e1000000-0000-0000-0000-000000000001','active'),
  ('5ac00000-0000-0000-0000-000000000001','e1000000-0000-0000-0000-000000000002','active'),
  ('5ac00000-0000-0000-0000-000000000002','e1000000-0000-0000-0000-000000000003','active');

-- Discoverability consent (current version) for everyone except WND.
insert into public.privacy_consent_events (user_id, purpose, action, consent_text_version, created_at)
  select p.id, 'profile_discoverability', 'granted', '2026-07-11.v1', '2026-08-01'
    from public.profiles p
   where p.id::text like 'b0000000-%' and p.id <> 'b0000000-0000-0000-0000-0000000000a1';

-- Needs of the client (owned by PC, attributed to ORG_CL).
insert into public.customer_requests (id, profile_id, organization_id, title, role_or_work_type, country, team_size, start_period, status, kind, payload) values
  ('d1000000-0000-0000-0000-000000000001','c1000000-0000-0000-0000-000000000001','c1000000-0000-0000-0000-00000000000a','Welders for a hull section','welder','NO',4,'2027-01','submitted','company_request','{"contact":"client-private@example.com"}'),
  ('d1000000-0000-0000-0000-000000000002','c1000000-0000-0000-0000-000000000001','c1000000-0000-0000-0000-00000000000a','Fitting crew','fitter','NO',2,'2027-02','submitted','company_request',null);

-- Pre-existing company / team offers (history rows included) and terms.
insert into public.team_demand_offers (id, team_org_id, request_id, status, member_count_at_offer, offered_by, offered_at, responded_by, responded_at, offer_kind) values
  ('0a000000-0000-0000-0000-00000000000a','a1000000-0000-0000-0000-00000000000a','d1000000-0000-0000-0000-000000000001','offered',0,'a1000000-0000-0000-0000-000000000001','2026-12-01',null,null,'organization'),
  ('0b000000-0000-0000-0000-00000000000b','a2000000-0000-0000-0000-00000000000a','d1000000-0000-0000-0000-000000000001','offered',0,'a2000000-0000-0000-0000-000000000001','2026-12-01',null,null,'organization'),
  ('0e000000-0000-0000-0000-00000000000e','5a000000-0000-0000-0000-00000000000a','d1000000-0000-0000-0000-000000000002','offered',0,'5a000000-0000-0000-0000-000000000001','2026-12-01',null,null,'organization'),
  ('07000000-0000-0000-0000-000000000007','7b000000-0000-0000-0000-000000000001','d1000000-0000-0000-0000-000000000002','offered',2,'5a000000-0000-0000-0000-000000000001','2026-12-01',null,null,'team'),
  ('0d000000-0000-0000-0000-00000000000d','7b000000-0000-0000-0000-000000000001','d1000000-0000-0000-0000-000000000001','declined',2,'5a000000-0000-0000-0000-000000000001','2026-11-01','c1000000-0000-0000-0000-000000000001','2026-11-02','team');
insert into public.team_demand_offer_terms (offer_id, version, proposed_side, proposed_by, capacity, rate_text, start_date, end_date, scope_text, status, created_at) values
  ('0e000000-0000-0000-0000-00000000000e',1,'supplier','5a000000-0000-0000-0000-000000000001',2,'30 EUR/h','2027-02-01','2027-04-30','Pipe fitting, deck 3','proposed','2026-12-02');

-- Client project (hand-off target).
insert into public.projects (id, company_id, organization_id) values
  ('9c000000-0000-0000-0000-000000000001','c1c00000-0000-0000-0000-000000000001','c1000000-0000-0000-0000-00000000000a');

-- Pre-existing agency chain rows: a REVOKED Alpha<->Client connection (must not be reused), and a
-- declined booking of the client (pre-existing booking row).
insert into public.agency_client_connections (id, agency_company_id, client_company_id, invited_email, status, invited_by, accepted_by, accepted_at, revoked_by, revoked_at) values
  ('ac000000-0000-0000-0000-000000000001','a1c00000-0000-0000-0000-000000000001','c1c00000-0000-0000-0000-000000000001','client-private@example.com','revoked','a1000000-0000-0000-0000-000000000001','c1000000-0000-0000-0000-000000000001','2026-09-01','c1000000-0000-0000-0000-000000000001','2026-10-01');
insert into public.booking_requests (id, owner_id, request_id, worker_id, status, role_text) values
  ('bb000000-0000-0000-0000-000000000001','c1000000-0000-0000-0000-000000000001','d1000000-0000-0000-0000-000000000002','e1000000-0000-0000-0000-000000000003','declined','fitter');

-- A pre-existing erasure-registry row (must survive both applies and both rollbacks).
insert into public.privacy_erasure_registry_v3 (table_name, column_name, parent, fk_rule_expected, treatment, decided_by, note) values
  ('team_demand_offer_terms','proposed_by','profiles','set null','set_null','engineering','pre-existing row');

commit;
