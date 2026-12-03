begin;
-- Reference data is read on every request; no duplicate faculty or programme catalogue.
alter function business_private.audience_options(uuid) rename to audience_options_before_catalog;
create function business_private.audience_options(p_company uuid) returns jsonb
language sql stable security definer set search_path='' as $$
 select business_private.audience_options_before_catalog(p_company) || jsonb_build_object(
 'universities',coalesce((select jsonb_agg(jsonb_build_object('id',id,'name',name) order by name) from public.universities where is_active),'[]'::jsonb),
 'interests',coalesce((select jsonb_agg(v order by v) from (select distinct btrim(value) v from public.opportunities_personal p cross join lateral jsonb_array_elements_text(coalesce(p.preferences->'directions','[]')) where length(btrim(value)) between 1 and 80) d),'[]'::jsonb),
 'updatedAt',now());
$$;

create table business_private.promotions(
 id uuid primary key default gen_random_uuid(), owner_id uuid not null references auth.users(id),
 target_id uuid not null, kind text not null check(kind in('company','school','tutor','organizer')),
 product text not null check(product in('bump','top','showcase','start','week','month')),
 status text not null default 'awaiting_quote' check(status in('awaiting_quote','awaiting_payment','active','paused','cancelled')),
 starts_at timestamptz not null,ends_at timestamptz,amount_minor integer check(amount_minor between 100 and 100000000),
 mode text check(mode in('test','live')),payment_reference text unique,request_id uuid not null,
 revision integer not null default 1,created_at timestamptz not null default now(),unique(owner_id,request_id)
);
create index promotions_owner on business_private.promotions(owner_id,created_at desc);
create index promotions_target on business_private.promotions(target_id,status,ends_at);
create table business_private.promotion_events(
 campaign_id uuid references business_private.promotions(id),viewer_id uuid references auth.users(id),
 day date not null default (now() at time zone 'Europe/Kyiv')::date,type text check(type in('impression','click')),
 primary key(campaign_id,viewer_id,day,type)
);
alter table business_private.promotions enable row level security;
alter table business_private.promotion_events enable row level security;
revoke all on business_private.promotions,business_private.promotion_events from public,anon,authenticated,service_role;

create function business_private.promotion_target(p_id uuid,p_kind text) returns jsonb
language sql stable security definer set search_path='' as $$
 select case when p_kind in('company','school') then
 (select jsonb_build_object('id',i.id,'ownerId',c.owner_id,'companyId',c.id,'title',i.data->>'title','byline',c.data->>'name',
 'category',i.data->>'kind','description',i.data->>'summary','published',i.status='approved' and c.status='approved',
 'closesAt',case when coalesce(i.data->>'deadline','')='' then null else ((i.data->>'deadline')::date+1)::timestamp at time zone 'Europe/Kyiv' end)
 from public.opportunities_items i join public.opportunities_companies c on c.id=i.company_id where i.id=p_id and c.data->>'kind'=p_kind)
 when p_kind='tutor' then
 (select jsonb_build_object('id',o.id,'ownerId',t.owner_id,'title',o.title,'byline',t.data->>'name','category','tutor','description',o.description,
 'published',o.status='published' and t.status='approved' and exists(select 1 from business_private.slots s where s.tutor_id=t.id and s.starts_at>now() and not exists(select 1 from business_private.bookings b where b.slot_id=s.id and b.status in('requested','awaiting_payment','paid','completion_requested','completed','disputed'))))
 from business_private.tutor_offers o join business_private.tutors t on t.id=o.tutor_id where o.id=p_id)
 when p_kind='organizer' then
 (select jsonb_build_object('id',e.id,'ownerId',p.owner_id,'title',e.data->>'title','byline',p.data->>'name','category','event','description',e.data->>'description',
 'published',e.status='published' and p.status='approved','closesAt',coalesce(nullif(e.data->>'registrationEndsAt',''),nullif(e.data->>'startsAt',''))::timestamptz)
 from business_private.organizer_events e join business_private.organizer_profiles p on p.id=e.organizer_id where e.id=p_id)
 end
$$;
create function business_private.promotion_manage(t jsonb) returns boolean
language sql stable security definer set search_path='' as $$
 select t is not null and (t->>'ownerId'=auth.uid()::text or coalesce(public.xelay_opportunities_company_role(nullif(t->>'companyId','')::uuid),'') in('owner','editor'));
$$;
create function business_private.promotion_eligible(c business_private.promotions) returns boolean
language sql stable security definer set search_path='' as $$
 select coalesce((business_private.promotion_target(c.target_id,c.kind)->>'published')::boolean,false)
 and coalesce((business_private.promotion_target(c.target_id,c.kind)->>'closesAt')::timestamptz>now(),true)
$$;
create function business_private.promotion_json(c business_private.promotions) returns jsonb
language sql stable security definer set search_path='' as $$
 select to_jsonb(c)||jsonb_build_object('target',business_private.promotion_target(c.target_id,c.kind),
 'effectiveStatus',case when c.status in('active','paused') and c.ends_at<=now() then 'expired' when c.status='active' and not business_private.promotion_eligible(c) then 'blocked' when c.status='active' and c.starts_at>now() then 'scheduled' else c.status end,
 'impressions',(select count(*) from business_private.promotion_events where campaign_id=c.id and type='impression'),
 'clicks',(select count(*) from business_private.promotion_events where campaign_id=c.id and type='click'));
$$;
create function public.xelay_business_promotions(command jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); a text:=command->>'action';c business_private.promotions;t jsonb;admin boolean; result jsonb;pid uuid;
begin
 perform opportunities_private.assert_actor();perform business_private.require_actor();admin:=opportunities_private.is_moderator();
 if octet_length(command::text)>12000 then raise exception 'BUSINESS_INVALID_INPUT';end if;
 if a='create' then
  t:=business_private.promotion_target((command->>'targetId')::uuid,command->>'kind');
  if not business_private.promotion_manage(t) or not coalesce((t->>'published')::boolean,false) then raise exception 'BUSINESS_PROMOTION_UNAVAILABLE';end if;
  perform pg_advisory_xact_lock(hashtextextended(u::text,918));
  select * into c from business_private.promotions where owner_id=u and request_id=(command->>'requestId')::uuid;
  if c.id is not null then
   if c.target_id<>(command->>'targetId')::uuid or c.product<>command->>'product' then raise exception 'BUSINESS_REQUEST_CONFLICT';end if;
   return business_private.promotion_json(c);
  end if;
  if (select count(*) from business_private.promotions where owner_id=u and created_at>now()-interval '1 day')>=30 then raise exception 'BUSINESS_LIMIT';end if;
  if coalesce((command->>'startsAt')::timestamptz,now()) not between now()-interval '5 minutes' and now()+interval '30 days' then raise exception 'BUSINESS_INVALID_TIME';end if;
  insert into business_private.promotions(owner_id,target_id,kind,product,starts_at,request_id)
  values(u,(command->>'targetId')::uuid,command->>'kind',command->>'product',greatest(now(),coalesce((command->>'startsAt')::timestamptz,now())),(command->>'requestId')::uuid) returning * into c;
  return business_private.promotion_json(c);
 elsif a in('quote','pause','resume','cancel') then
  select * into c from business_private.promotions where id=(command->>'id')::uuid for update;
  if c.id is null or not (admin or business_private.promotion_manage(business_private.promotion_target(c.target_id,c.kind))) then raise exception 'BUSINESS_FORBIDDEN';end if;
  if c.revision is distinct from (command->>'revision')::integer then raise exception 'BUSINESS_STALE_REVISION';end if;
  if a='quote' then
   if not admin or c.status<>'awaiting_quote' or command->>'mode' not in('test','live') or command->>'mode' is null or (command->>'amountMinor')::integer is null then raise exception 'BUSINESS_FORBIDDEN';end if;
   update business_private.promotions set amount_minor=(command->>'amountMinor')::integer,mode=command->>'mode',status='awaiting_payment',revision=revision+1 where id=c.id returning * into c;
  else
   if a='pause' and (c.status<>'active' or c.ends_at<=now()) or a='resume' and (c.status<>'paused' or c.ends_at<=now() or not business_private.promotion_eligible(c)) or a='cancel' and c.status='cancelled' then raise exception 'BUSINESS_INVALID_TRANSITION';end if;
   update business_private.promotions set status=case a when 'pause' then 'paused' when 'resume' then 'active' else 'cancelled' end,revision=revision+1 where id=c.id returning * into c;
  end if;
  insert into business_private.audit(actor_id,action,entity_id) values(u,'promotion.'||a,c.id);
  return business_private.promotion_json(c);
 elsif a='list' then
  return coalesce((select jsonb_agg(business_private.promotion_json(p) order by created_at desc) from business_private.promotions p where (admin or business_private.promotion_manage(business_private.promotion_target(p.target_id,p.kind))) and (coalesce(command->>'targetId','')='' or p.target_id=(command->>'targetId')::uuid)),'[]');
 elsif a='targets' then
  select coalesce(jsonb_agg(t),'[]') into result from (
   select business_private.promotion_target(i.id,c.data->>'kind')||jsonb_build_object('kind',c.data->>'kind') t from public.opportunities_items i join public.opportunities_companies c on c.id=i.company_id where coalesce(public.xelay_opportunities_company_role(c.id),'') in('owner','editor')
   union all select business_private.promotion_target(o.id,'tutor')||'{"kind":"tutor"}' from business_private.tutor_offers o join business_private.tutors p on p.id=o.tutor_id where p.owner_id=u
   union all select business_private.promotion_target(e.id,'organizer')||'{"kind":"organizer"}' from business_private.organizer_events e join business_private.organizer_profiles p on p.id=e.organizer_id where p.owner_id=u
  ) v;
  return result;
 elsif a='feed' then
  if not opportunities_private.catalog_access() then return '[]';end if;
  if jsonb_typeof(command->'targetIds') is distinct from 'array' or jsonb_array_length(command->'targetIds')>200 then raise exception 'BUSINESS_INVALID_INPUT';end if;
  -- Caller supplies already filtered catalogue IDs. Never promote an excluded item.
  return coalesce((select jsonb_agg(v) from (
   select distinct on(p.owner_id) jsonb_build_object('id',p.id,'target',business_private.promotion_target(p.target_id,p.kind),'product',p.product) v
   from business_private.promotions p where p.status='active' and p.starts_at<=now() and p.ends_at>now() and p.owner_id<>u
    and command->'targetIds' ? p.target_id::text and business_private.promotion_eligible(p)
   order by p.owner_id,md5(p.id::text||u::text||floor(extract(epoch from now())/1800)::text) limit 2
  ) s),'[]');
 elsif a='event' then
  select * into c from business_private.promotions where id=(command->>'id')::uuid;
  if not opportunities_private.catalog_access() or c.id is null or c.owner_id=u or c.status<>'active' or c.starts_at>now() or c.ends_at<=now() or not business_private.promotion_eligible(c) or command->>'type' not in('impression','click') then raise exception 'BUSINESS_PROMOTION_UNAVAILABLE';end if;
  insert into business_private.promotion_events(campaign_id,viewer_id,type) values(c.id,u,command->>'type') on conflict do nothing;
  return '{"ok":true}';
 end if;
 raise exception 'BUSINESS_UNKNOWN_COMMAND';
end $$;

create function public.xelay_business_promotion_payment(p_id uuid,p_reference text,p_amount integer,p_mode text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare c business_private.promotions; days integer; finish timestamptz;t jsonb;
begin
 if current_setting('role',true) is distinct from 'service_role' then raise exception 'BUSINESS_SERVICE_REQUIRED';end if;
 if p_reference is null or length(p_reference) not between 8 and 200 or p_mode is null or p_amount is null then raise exception 'BUSINESS_INVALID_PAYMENT';end if;
 select * into c from business_private.promotions where id=p_id for update;
 if c.id is null or c.amount_minor is distinct from p_amount or c.mode is distinct from p_mode then raise exception 'BUSINESS_INVALID_PAYMENT';end if;
 if c.payment_reference=p_reference then return business_private.promotion_json(c);end if;
 if c.status<>'awaiting_payment' or not business_private.promotion_eligible(c) then raise exception 'BUSINESS_LATE_PAYMENT_REQUIRES_REFUND';end if;
 days:=case c.product when 'bump' then 1 when 'start' then 3 when 'month' then 30 else 7 end;
 finish:=greatest(c.starts_at,now())+make_interval(days=>days);
 t:=business_private.promotion_target(c.target_id,c.kind);
 if coalesce((t->>'closesAt')::timestamptz<finish,false) then raise exception 'BUSINESS_PROMOTION_TOO_SHORT';end if;
 perform pg_advisory_xact_lock(hashtextextended(c.target_id::text,919));
 if exists(select 1 from business_private.promotions p where p.target_id=c.target_id and p.id<>c.id and p.status in('active','paused') and p.ends_at>greatest(c.starts_at,now()) and p.starts_at<finish) then raise exception 'BUSINESS_PROMOTION_OVERLAP';end if;
 update business_private.promotions set starts_at=greatest(starts_at,now()),ends_at=finish,payment_reference=p_reference,status='active',revision=revision+1 where id=c.id returning * into c;
 insert into business_private.audit(action,entity_id) values('promotion.payment_confirmed',c.id);
 return business_private.promotion_json(c);
end $$;
revoke all on function business_private.audience_options_before_catalog(uuid),business_private.audience_options(uuid),business_private.promotion_target(uuid,text),business_private.promotion_manage(jsonb),business_private.promotion_eligible(business_private.promotions),business_private.promotion_json(business_private.promotions),public.xelay_business_promotions(jsonb),public.xelay_business_promotion_payment(uuid,text,integer,text) from public,anon,authenticated,service_role;
grant execute on function public.xelay_business_promotions(jsonb) to authenticated;
grant execute on function public.xelay_business_promotion_payment(uuid,text,integer,text) to service_role;
commit;
