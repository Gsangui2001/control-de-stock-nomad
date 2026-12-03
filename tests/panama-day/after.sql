-- The operation and month boundary must use the same day in every session zone.
set timezone='Asia/Tokyo';
do $test$
declare
  r record;
  expression text;
  actual date;
  expected date;
  inst timestamptz;
begin
  if exists (
    select 1 from prior_permissions a full join (
      select p.oid,p.proowner,p.proacl,p.prosecdef,p.proconfig
      from pg_proc p where pronamespace='boat_control'::regnamespace
    ) b using (oid)
    where a.oid is null or b.oid is null or
      (a.proowner,a.proacl,a.prosecdef,a.proconfig) is distinct from
      (b.proowner,b.proacl,b.prosecdef,b.proconfig)
  ) then raise exception 'Function identity or access changed'; end if;
  for r in select proname,prosrc from pg_proc where pronamespace='boat_control'::regnamespace loop
    if r.prosrc ~* '\mcurrent_date\M' or r.prosrc like '%Buenos_Aires%' then
      raise exception 'Legacy civil date in %',r.proname;
    end if;
    for inst, expected in values
      ('2027-01-01 03:30:00+00'::timestamptz, date '2026-12-31'),
      ('2027-01-01 04:59:59+00'::timestamptz, date '2026-12-31'),
      ('2027-01-01 05:00:00+00'::timestamptz, date '2027-01-01')
    loop
      expression := replace(r.prosrc, 'now()', quote_literal(inst)::text || '::timestamptz');
      if r.proname='briefs' then
        execute 'select (' || substring(expression from 8) || ')[1]' into actual;
        if actual is distinct from expected then raise exception 'Wrong brief day'; end if;
        execute 'select (' || substring(expression from 8) || ')[2]' into actual;
        if actual is distinct from date_trunc('month',expected)::date then raise exception 'Wrong agenda month'; end if;
      else
        execute expression into actual;
        if actual is distinct from expected then raise exception 'Wrong day in %',r.proname; end if;
      end if;
    end loop;
  end loop;
end
$test$;
