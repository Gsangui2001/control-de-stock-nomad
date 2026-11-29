-- Global guard for the structured receipt flow. Existing permissions,
-- idempotent returns and all other stock operations stay unchanged.
create function boat_control.guard_structured_receipt_destination()
returns trigger language plpgsql security definer set search_path='' as $$
declare supplier text; reference text; doc_date text; photo_hashes text[];
begin
 if new.status<>'applied' or old.status='applied' or new.kind not in ('purchase','expense')
  or jsonb_typeof(new.data->'receipt') is distinct from 'object' then return new; end if;
 -- Serialized fleet-wide verification of new structured monetary tickets.
 -- The transaction owns its boat before reaching this lock; verification
 -- never locks or writes any other boat.
 perform pg_advisory_xact_lock(hashtextextended('boat_control:structured-receipt:global-dedup',0));
 supplier:=nullif(lower(btrim(new.data->>'supplier')),'');
 reference:=nullif(lower(btrim(new.data->>'reference')),'');
 doc_date:=new.data->>'date';
 select array_agg(distinct ph.digest order by ph.digest) into photo_hashes
 from jsonb_array_elements_text(coalesce(new.source->'photos','[]'::jsonb)) p(url)
 join boat_control.photos ph on ph.boat_id=new.boat_id and p.url='/api/boat/photos?boat='||ph.boat_id||'&id='||ph.id::text;
 if exists (
  select 1 from boat_control.stock_intakes i
  where i.id<>new.id and i.status='applied' and i.kind in ('purchase','expense')
  and (
    (supplier is not null and reference is not null and doc_date is not null
      and lower(btrim(i.data->>'supplier'))=supplier
      and lower(btrim(i.data->>'reference'))=reference and i.data->>'date'=doc_date)
    or (photo_hashes is not null and photo_hashes=(
      select array_agg(distinct ph.digest order by ph.digest)
      from jsonb_array_elements_text(coalesce(i.source->'photos','[]'::jsonb)) p(url)
      join boat_control.photos ph on ph.boat_id=i.boat_id and p.url='/api/boat/photos?boat='||ph.boat_id||'&id='||ph.id::text
    ))
  )
 ) then raise exception 'Ese comprobante ya fue registrado. Revisá los gastos de ambos barcos antes de volver a cargarlo.' using errcode='22023';end if;
 return new;
end $$;
revoke all on function boat_control.guard_structured_receipt_destination() from public,anon,authenticated;
create trigger boat_structured_receipt_destination
before update of status on boat_control.stock_intakes
for each row execute function boat_control.guard_structured_receipt_destination();
