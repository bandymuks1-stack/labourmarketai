-- Part 2 of 3: the rollback has run, so these are the answers and the time of the
-- functions production has today.
create temp table pc_old on commit drop as select * from pg_temp.pc_snapshot();
create temp table pc_old_rows on commit drop as select * from pg_temp.pc_rows();
create temp table pc_ms on commit drop as select pg_temp.pc_time() as old_ms;
do $$
begin
  if exists (select 1 from pg_proc p join pg_language l on l.oid = p.prolang
              where p.oid in ('public.is_admin()'::regprocedure, 'public.is_employer()'::regprocedure,
                'public.owns_worker(uuid)'::regprocedure, 'public.worker_profile_discoverable(uuid)'::regprocedure)
                and l.lanname <> 'sql') then
    raise exception 'FAIL PC1: the rollback did not restore the SQL functions';
  end if;
  -- The fixture must be able to tell a wrong answer from a right one.
  if (select count(distinct answers) from pc_old) < 7 then
    raise exception 'FAIL PC2: the fixture yields only % kinds of answer', (select count(distinct answers) from pc_old);
  end if;
  if (select count(distinct seen) from pc_old_rows) < 3 then
    raise exception 'FAIL PC2: row-level security shows only % kinds of result', (select count(distinct seen) from pc_old_rows);
  end if;
  raise notice 'PASS PC1, PC2 rollback restored; % answers of % kinds',
    (select count(*) from pc_old), (select count(distinct answers) from pc_old);
end $$;
