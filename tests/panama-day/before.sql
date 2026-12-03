-- Run only in a fresh, disposable test database.
create schema boat_control;
create function boat_control.intake_before_inventory_roles(text,text,jsonb) returns date
language sql security definer set search_path='' as $$select (now() at time zone 'America/Buenos_Aires')::date$$;
create function boat_control.expense_operation(text,text,jsonb) returns date
language sql security definer set search_path='' as $$select (now() at time zone 'America/Buenos_Aires')::date$$;
create function boat_control.stock_delta(text,jsonb,numeric,text,text) returns date
language sql as $$select current_date$$;
create function boat_control.admin_stock(text,text,jsonb) returns date
language sql as $$select current_date$$;
create function boat_control.sync_crm_reservations(text) returns date
language sql as $$select current_date$$;
create function boat_control.briefs(text,text,jsonb) returns date[]
language sql as $$select array[current_date, date_trunc('month',current_date)::date]$$;
revoke all on function boat_control.expense_operation(text,text,jsonb) from public;
create temp table prior_permissions as select p.oid,p.proowner,p.proacl,p.prosecdef,p.proconfig
from pg_proc p where pronamespace='boat_control'::regnamespace;
