-- Align operational SQL with the app's civil date without rewriting existing rows.
-- The CRM also extends briefs(), so preserve the body actually installed.
do $migration$
declare
  signature text;
  definition text;
  revised text;
  panama_date constant text := '(now() at time zone ''America/Panama'')::date';
begin
  foreach signature in array array[
    'boat_control.intake_before_inventory_roles(text,text,jsonb)',
    'boat_control.expense_operation(text,text,jsonb)',
    'boat_control.stock_delta(text,jsonb,numeric,text,text)',
    'boat_control.admin_stock(text,text,jsonb)',
    'boat_control.sync_crm_reservations(text)',
    'boat_control.briefs(text,text,jsonb)'
  ] loop
    definition := pg_catalog.pg_get_functiondef(signature::regprocedure);
    -- Target only the civil-date expressions in these known functions.
    revised := replace(definition, '(now() at time zone ''America/Buenos_Aires'')::date', panama_date);
    revised := regexp_replace(revised, '\mcurrent_date\M', panama_date, 'gi');

    if strpos(revised, 'America/Buenos_Aires') > 0 or strpos(revised, panama_date) = 0 then
      raise exception 'Unexpected civil-date definition in %; inspect the installed revision', signature;
    end if;
    if revised is distinct from definition then
      execute revised;
    end if;
  end loop;
end
$migration$;
