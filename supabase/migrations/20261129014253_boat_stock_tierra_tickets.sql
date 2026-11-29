-- Stock receipt and accounting entry commit together. The selected boat is
-- the financial destination only; the products are received in Stock Tierra.
create function boat_control.depot_ticket(server_key text,payload jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 actor boat_control.accounts%rowtype;
 depot boat_control.stockroom%rowtype;
 previous boat_control.operation_receipts%rowtype;
 k uuid;
 request jsonb;
 data jsonb;
 items jsonb;
 submitted jsonb;
 doc boat_control.stock_intakes%rowtype;
 result jsonb;
 warehouse jsonb;
 row_data jsonb;
 matched jsonb;
 destination text;
 boat_name text;
begin
 if not exists(select 1 from boat_control.config where secret_hash=encode(extensions.digest(server_key,'sha256'),'hex')) then
  raise exception 'Servidor no autorizado' using errcode='42501';
 end if;
 select a.* into actor from boat_control.accounts a join boat_control.sessions s on s.user_id=a.id
 where s.token=payload->>'session' and s.expires>now();
 if actor.id is null then raise exception 'Iniciá sesión' using errcode='28000'; end if;
 if not actor.admin then raise exception 'Solo administración puede confirmar compras.' using errcode='42501';end if;

 destination=payload#>>'{data,receipt,destination}';
 select lower(regexp_replace(normalize(trim(name),NFD),'[^a-zA-Z0-9]','','g')) into boat_name from boat_control.boats where id=payload->>'boat';
 if payload->>'kind' is distinct from 'purchase' or payload->'confirmed' is distinct from 'true'::jsonb
  or coalesce(destination,'') not in ('nomade','pink_flamingo')
  or boat_name is distinct from replace(destination,'_','') then
   raise exception 'Revisá el destino y confirmá la entrada en Stock Tierra.' using errcode='22023';
 end if;
 k=(payload->>'key')::uuid;
 if k is null then raise exception 'Falta el identificador de la carga.' using errcode='22023';end if;
 request=(payload-'session')||jsonb_build_object('operation','depot_ticket');
 perform pg_advisory_xact_lock(hashtextextended(actor.id||k::text,0));
 select * into previous from boat_control.operation_receipts r where r.user_id=actor.id and r.key=k;
 if found then
  if previous.request is distinct from request then raise exception 'Identificador reutilizado con otros datos.' using errcode='22023';end if;
  return previous.result;
 end if;

 -- Use the same lock order as a warehouse transfer: depot before any boat.
 select * into strict depot from boat_control.stockroom where id for update;
 data=payload->'data';
 -- A product ID chosen from an older screen refers to vessel inventory, not
 -- the depot. Match against actual depot names, units, areas and locations.
 select coalesce(jsonb_agg(x-'productId' order by n),'[]'::jsonb) into items
 from jsonb_array_elements(data->'items') with ordinality as rows(x,n);
 data=jsonb_set(jsonb_set(data,'{items}',items),'{receipt,stockScope}','"depot"'::jsonb);
 submitted=boat_control.intake(server_key,'submit',payload||jsonb_build_object(
  'key',md5(k::text||':depot-ticket-submit')::uuid,'kind','expense','data',data));
 select * into strict doc from boat_control.stock_intakes where id=(submitted->>'id')::uuid;
 if doc.status='applied' then return submitted||jsonb_build_object('alreadyApplied',true); end if;
 if doc.status<>'pending' or doc.data#>>'{receipt,stockScope}' is distinct from 'depot' then
  raise exception 'Ese ticket ya está en revisión. Abrí el comprobante existente antes de volver a cargarlo.' using errcode='22023';
 end if;
 -- The accounting operation must not create an on-board stock movement.
 result=boat_control.intake(server_key,'apply',payload||jsonb_build_object(
  'id',doc.id,'key',md5(k::text||':depot-ticket-apply')::uuid,'kind','expense','data',data));
 if result->>'status' is distinct from 'applied' or result->>'alreadyApplied'='true' then return result;end if;

 warehouse=boat_control.stockroom_photo_count(server_key,jsonb_build_object(
  'session',payload->>'session','key',md5(k::text||':depot-ticket-stock')::uuid,
  'mode','replenish','scope','depot','confirmed',true,'revision',depot.revision,'items',items));
 select * into strict depot from boat_control.stockroom where id;
 -- Carry an explicitly printed unit price forward for future transfers only.
 for row_data in select value from jsonb_array_elements(items) loop
  if jsonb_typeof(row_data->'unitCost')='number' then
   matched=boat_control.stockroom_match(depot.products,row_data,trim(row_data->>'location'),null);
   select jsonb_agg(case when x->>'id'=matched->>'id' then
    x||jsonb_build_object('lastInvoiceUnitCost',row_data->'unitCost','costCurrency',data->>'currency')
    else x end order by n) into depot.products
   from jsonb_array_elements(depot.products) with ordinality as rows(x,n);
  end if;
 end loop;
 update boat_control.stockroom set products=depot.products,movements=(select coalesce(jsonb_agg(
  case when x->>'batchId'=md5(k::text||':depot-ticket-stock')::uuid::text
   then x||jsonb_build_object('reason','Compra recibida por ticket','intakeId',doc.id,'date',data->>'date')
   else x end order by n),'[]'::jsonb)
  from jsonb_array_elements(depot.movements) with ordinality as rows(x,n)) where id;
 result=result||jsonb_build_object('stockScope','depot','depotRevision',warehouse->'revision');
 insert into boat_control.operation_receipts(user_id,key,request,result,created_at) values(actor.id,k,request,result,now());
 return result;
end $$;
revoke all on function boat_control.depot_ticket(text,jsonb) from public,anon,authenticated;
grant execute on function boat_control.depot_ticket(text,jsonb) to anon;

create or replace function public.boat_inventory_rpc(server_key text,operation text,payload jsonb)
returns jsonb language sql security invoker set search_path='' as $$
 select case when operation='ticket_confirm'
 then boat_control.depot_ticket(server_key,payload)
 else boat_control.inventory(server_key,operation,payload) end
$$;

-- An already-open legacy draft must not fall back to loading stock on board.
create function boat_control.block_ticket_vessel_stock()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.kind='purchase' and old.status is distinct from 'applied' and new.status='applied' then
  raise exception 'Volvé a cargar este ticket como compra recibida para ingresarlo en Stock Tierra.' using errcode='22023';
 end if;
 return new;
end $$;
revoke all on function boat_control.block_ticket_vessel_stock() from public,anon,authenticated;
create trigger boat_ticket_vessel_stock_guard before update of status on boat_control.stock_intakes
for each row execute function boat_control.block_ticket_vessel_stock();
