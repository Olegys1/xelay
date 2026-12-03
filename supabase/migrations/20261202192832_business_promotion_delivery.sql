begin;
alter table business_private.settings add column promotion_test_mode boolean not null default false;
do $$
declare source text;
begin
 source:=pg_get_functiondef('public.xelay_business_promotions(jsonb)'::regprocedure);
 source:=replace(source,'promotion_target(i.id,c.data->>''kind'')','promotion_target(i.id,co.data->>''kind'')');
 source:=replace(source,'jsonb_build_object(''kind'',c.data->>''kind'')','jsonb_build_object(''kind'',co.data->>''kind'')');
 source:=replace(source,'public.opportunities_companies c on c.id=i.company_id where coalesce(public.xelay_opportunities_company_role(c.id)','public.opportunities_companies co on co.id=i.company_id where coalesce(public.xelay_opportunities_company_role(co.id)');
 execute source;
 source:=pg_get_functiondef('business_private.promotion_json(business_private.promotions)'::regprocedure);
 source:=replace(source,'''target'',business_private.promotion_target(c.target_id,c.kind)', '''target'',business_private.promotion_target(c.target_id,c.kind)||jsonb_build_object(''kind'',c.kind)');
 execute source;
end $$;
create function business_private.promotion_placement(c business_private.promotions,placement text) returns boolean language sql stable set search_path='' as $$
 select case placement when 'campaigns' then true when 'top' then c.product in('top','start','week','month')
 when 'showcase' then c.product='showcase' or (c.product='month' and now()<c.starts_at+interval '7 days')
 when 'bump' then exists(select 1 from unnest(case c.product when 'bump' then array[0] when 'start' then array[0] when 'week' then array[0,2,4] when 'month' then array[0,3,6,9,12,15,18,21,24] else array[]::integer[] end) day
 where now()>=c.starts_at+make_interval(days=>day) and now()<c.starts_at+make_interval(days=>day+1)) else false end;
$$;
alter function public.xelay_business_promotions(jsonb) rename to promotions_before_delivery;
alter function public.promotions_before_delivery(jsonb) set schema business_private;
create function public.xelay_business_promotions(command jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare placement text:=coalesce(command->>'placement','top'); result jsonb;
begin
 if command->>'action' is distinct from 'feed' then return business_private.promotions_before_delivery(command);end if;
 perform opportunities_private.assert_actor();perform business_private.require_actor();
 if not opportunities_private.catalog_access() then return '[]';end if;
 if placement not in('top','showcase','bump','campaigns') or jsonb_typeof(command->'targetIds') is distinct from 'array' or jsonb_array_length(command->'targetIds')>200 then raise exception 'BUSINESS_INVALID_INPUT';end if;
 select coalesce(jsonb_agg(v),'[]') into result from (
  select jsonb_build_object('id',p.id,'product',p.product,'startsAt',p.starts_at,'endsAt',p.ends_at,'ownerId',md5(p.owner_id::text),
   'target',business_private.promotion_target(p.target_id,p.kind)-'ownerId'||jsonb_build_object('kind',p.kind)) v
  from (
   select p.*,row_number() over(partition by p.owner_id order by md5(p.id::text||auth.uid()::text||floor(extract(epoch from now())/1800)::text)) owner_rank
   from business_private.promotions p where p.status='active' and p.starts_at<=now() and p.ends_at>now() and p.owner_id<>auth.uid()
   and (p.mode='live' or p.mode='test' and exists(select 1 from business_private.settings where promotion_test_mode))
   and command->'targetIds' ? p.target_id::text and business_private.promotion_eligible(p) and business_private.promotion_placement(p,placement)
  ) p where placement in('campaigns','bump') or p.owner_rank=1
  order by md5(p.id::text||auth.uid()::text||floor(extract(epoch from now())/1800)::text)
  limit case placement when 'showcase' then 1 when 'top' then 2 else 200 end
 ) f;
 return result;
end $$;
revoke all on function business_private.promotions_before_delivery(jsonb),business_private.promotion_placement(business_private.promotions,text),public.xelay_business_promotions(jsonb) from public,anon,authenticated,service_role;
grant execute on function public.xelay_business_promotions(jsonb) to authenticated;
commit;
