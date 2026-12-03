-- Local-first paid entitlements. No production flags or existing subscriptions are changed.
begin;
create table business_private.plan_catalog(
 id text primary key, kind text not null, title text not null, amount_minor integer, days integer not null,
 terms jsonb not null, purchasable boolean not null default false);
insert into business_private.plan_catalog values
 ('company-start','company','Перший набір',80000,30,'{"activeOffers":1,"seats":1,"candidateSearch":false,"candidateInvitesPer30Days":0,"targetingLevel":"faculty"}',true),
 ('company-team','company','Команда',145000,30,'{"activeOffers":3,"seats":3,"candidateSearch":true,"candidateInvitesPer30Days":30,"targetingLevel":"programme"}',true),
 ('company-scale','company','Кілька напрямів',235000,30,'{"activeOffers":7,"seats":5,"candidateSearch":true,"candidateInvitesPer30Days":100,"targetingLevel":"advanced"}',true),
 ('school-course','school','Набір на курс',55000,30,'{"activeOffers":1,"seats":1,"candidateSearch":false,"candidateInvitesPer30Days":0,"targetingLevel":"faculty"}',true),
 ('school-team','school','Кілька програм',null,30,'{"activeOffers":3,"seats":3,"candidateSearch":true,"candidateInvitesPer30Days":30,"targetingLevel":"programme"}',false),
 ('school-scale','school','Освітній простір',null,30,'{"activeOffers":7,"seats":5,"candidateSearch":true,"candidateInvitesPer30Days":100,"targetingLevel":"advanced"}',false),
 ('organizer-event','organizer','Ваша подія',55000,30,'{"activeOffers":1,"seats":1,"candidateSearch":false,"candidateInvitesPer30Days":0,"targetingLevel":"none"}',true),
 ('tutor-free','tutor','Викладайте з Xelay',0,0,'{"activeOffers":0,"seats":1,"candidateSearch":false,"candidateInvitesPer30Days":0,"targetingLevel":"none","commissionBps":1500}',false);
create table business_private.plan_orders(
 id uuid primary key default gen_random_uuid(), owner_id uuid not null references auth.users(id),
 company_id uuid references public.opportunities_companies(id), plan_id text references business_private.plan_catalog(id),
 package_id uuid references business_private.packages(id), request_key uuid not null, amount_minor integer not null check(amount_minor>=0),
 mode text not null default 'live' check(mode in ('live','test')),
 status text not null default 'pending' check(status in ('pending','paid','cancelled','refund_pending','refunded')),
 terms jsonb not null, provider_reference text unique, created_at timestamptz not null default now(), paid_at timestamptz,
 unique(owner_id,request_key));
create table business_private.entitlements(
 scope_id uuid primary key, owner_id uuid not null references auth.users(id), company_id uuid references public.opportunities_companies(id),
 order_id uuid not null references business_private.plan_orders(id), plan_id text, terms jsonb not null,
 starts_at timestamptz not null, paid_until timestamptz not null check(paid_until>starts_at));
create table business_private.payment_events(
 id bigint generated always as identity primary key, order_id uuid not null references business_private.plan_orders(id),
 event_key text not null unique, state text not null, amount_minor integer not null, provider_reference text not null, created_at timestamptz not null default now());
create index business_plan_orders_owner on business_private.plan_orders(owner_id,created_at desc);
create index business_plan_orders_company on business_private.plan_orders(company_id,created_at desc);
do $$declare t text;begin foreach t in array array['plan_catalog','plan_orders','entitlements','payment_events'] loop
 execute format('alter table business_private.%I enable row level security',t);
 execute format('revoke all on business_private.%I from public,anon,authenticated,service_role',t);
end loop;end$$;
create function business_private.entitlement(company uuid) returns jsonb language sql stable security definer set search_path='' as $$
 select coalesce((select e.terms||jsonb_build_object('active',e.starts_at<=now() and e.paid_until>now(),'planId',e.plan_id,'paidUntil',e.paid_until)
 from business_private.entitlements e where e.scope_id=company),
 '{"active":false,"activeOffers":0,"seats":1,"candidateSearch":false,"candidateInvitesPer30Days":0,"targetingLevel":"none","planId":null,"paidUntil":null}'::jsonb)
$$;
create function business_private.plan_workspace(company uuid default null) returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid:=business_private.require_actor(); a boolean:=public.xelay_opportunities_is_admin();begin
 if company is not null and not a and public.xelay_opportunities_company_role(company) is null then raise exception 'BUSINESS_FORBIDDEN';end if;
 return jsonb_build_object('catalog',(select jsonb_agg(to_jsonb(p) order by p.amount_minor nulls last) from business_private.plan_catalog p),
 'entitlement',business_private.entitlement(coalesce(company,u)),
 'orders',coalesce((select jsonb_agg(to_jsonb(o) order by o.created_at desc) from (select * from business_private.plan_orders
 where (a or owner_id=u) and (company is null or company_id=company) order by created_at desc limit 100)o),'[]'::jsonb));
end$$;
create function business_private.plan_order(c jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid:=business_private.require_actor(); co uuid:=nullif(c->>'companyId','')::uuid; key uuid:=(c->>'requestKey')::uuid;
 p business_private.plan_catalog%rowtype;q business_private.packages%rowtype;r business_private.package_requests%rowtype;
 existing business_private.plan_orders%rowtype;v jsonb;amount integer;pid text;kind text;begin
 if jsonb_typeof(c) is distinct from 'object' or octet_length(c::text)>25000 then raise exception 'BUSINESS_INVALID_INPUT';end if;
 if (nullif(c->>'planId','') is null) = (nullif(c->>'packageId','') is null) then raise exception 'BUSINESS_PLAN_UNAVAILABLE';end if;
 if key is null or c->'acceptedTerms' is distinct from 'true'::jsonb then raise exception 'BUSINESS_TERMS_REQUIRED';end if;
 if co is not null and not exists(select 1 from public.opportunities_companies where id=co and owner_id=u and status='approved') then raise exception 'BUSINESS_FORBIDDEN';end if;
 perform pg_advisory_xact_lock(hashtextextended('business:plan-order:'||u::text,0));
 select * into existing from business_private.plan_orders where owner_id=u and request_key=key;
 if found then
  if existing.plan_id is distinct from nullif(c->>'planId','') or existing.company_id is distinct from co or existing.package_id is distinct from nullif(c->>'packageId','')::uuid then raise exception 'BUSINESS_IDEMPOTENCY_CONFLICT';end if;
  return to_jsonb(existing);
 end if;
 if (select count(*) from business_private.plan_orders where owner_id=u and created_at>now()-interval '1 hour')>=15 then raise exception 'BUSINESS_LIMIT';end if;
 if (business_private.entitlement(coalesce(co,u))->>'active')::boolean then raise exception 'BUSINESS_ACTIVE_PLAN';end if;
 if nullif(c->>'packageId','') is not null then
  select * into q from business_private.packages where id=(c->>'packageId')::uuid for update;
  select * into r from business_private.package_requests where id=q.request_id;
  if r.owner_id is distinct from u or r.company_id is distinct from co or q.status<>'accepted' or q.accepted_terms is null then raise exception 'BUSINESS_FORBIDDEN';end if;
  if exists(select 1 from business_private.plan_orders where package_id=q.id and status in ('pending','paid')) then raise exception 'BUSINESS_ORDER_EXISTS';end if;
  v:=q.accepted_terms;amount:=(v->>'amountMinor')::int;kind:=r.kind;
  v:=v||jsonb_build_object('targetingLevel',coalesce(v->>'targetingLevel','faculty'),'candidateInvitesPer30Days',coalesce((v->>'candidateInvitesPer30Days')::int,0));
 else
  select * into p from business_private.plan_catalog where id=c->>'planId';
  if p.id is null or not p.purchasable or p.amount_minor is null or p.amount_minor<=0 then raise exception 'BUSINESS_PLAN_UNAVAILABLE';end if;
  pid:=p.id;kind:=p.kind;amount:=p.amount_minor;v:=p.terms||jsonb_build_object('title',p.title,'days',p.days);
 end if;
 if kind in ('company','school') then
  if co is null or not exists(select 1 from public.opportunities_companies where id=co and coalesce(data->>'kind','company')=kind) then raise exception 'BUSINESS_PLAN_AUDIENCE';end if;
 elsif co is not null then raise exception 'BUSINESS_PLAN_AUDIENCE';end if;
 if kind='organizer' then
  if to_regclass('business_private.organizer_profiles') is null then raise exception 'BUSINESS_ORGANIZER_UNVERIFIED';end if;
  if not exists(select 1 from business_private.organizer_profiles where owner_id=u and status='approved') then raise exception 'BUSINESS_ORGANIZER_UNVERIFIED';end if;
 end if;
 if v->>'targetingLevel' not in ('none','faculty','programme','advanced') or coalesce((v->>'candidateInvitesPer30Days')::int,0) not between 0 and 1000 then raise exception 'BUSINESS_INVALID_TERMS';end if;
 -- A browser cannot select test mode. Local tests use a private fixture provider.
 insert into business_private.plan_orders(owner_id,company_id,plan_id,package_id,request_key,amount_minor,terms)
 values(u,co,pid,q.id,key,amount,v||jsonb_build_object('kind',kind)) returning * into existing;
 return to_jsonb(existing);
end$$;
create function business_private.settle_plan(order_id uuid,event_key text,reference text,amount integer,currency text,state text,mode text)
 returns jsonb language plpgsql security definer set search_path='' as $$
declare o business_private.plan_orders%rowtype;e business_private.entitlements%rowtype;scope uuid;begin
 if event_key is null or length(event_key) not between 4 and 200 or reference is null or length(reference) not between 4 and 160 or currency is distinct from 'UAH' or amount is null or amount<0 or mode is null or mode not in ('live','test') or state is null or state not in ('approved','refunded') then raise exception 'BUSINESS_INVALID_PAYMENT';end if;
 if state='approved' and not exists(select 1 from business_private.settings where enabled) then raise exception 'BUSINESS_NOT_ENABLED';end if;
 select * into o from business_private.plan_orders where id=order_id for update;
 if not found or o.amount_minor<>amount or o.mode<>mode then raise exception 'BUSINESS_INVALID_PAYMENT';end if;
 if exists(select 1 from business_private.payment_events p where p.event_key=settle_plan.event_key) then
  if not exists(select 1 from business_private.payment_events p where p.event_key=settle_plan.event_key and p.order_id=o.id and p.amount_minor=amount and p.state=settle_plan.state and p.provider_reference=reference) then raise exception 'BUSINESS_PAYMENT_CONFLICT';end if;
  return to_jsonb(o);
 end if;
 scope:=coalesce(o.company_id,o.owner_id);
 perform pg_advisory_xact_lock(hashtextextended('business:entitlement:'||scope::text,0));
 if state='approved' then
  if o.status in ('paid','refund_pending') and o.provider_reference=reference then
   insert into business_private.payment_events(order_id,event_key,state,amount_minor,provider_reference)values(o.id,event_key,state,amount,reference);return to_jsonb(o);end if;
  if o.status<>'pending' or (mode='live' and reference like 'local-%') then raise exception 'BUSINESS_PAYMENT_STATE';end if;
  select * into e from business_private.entitlements where scope_id=scope for update;
  -- Paid upgrades do not silently erase an active package; reconcile them before activation.
  if e.paid_until>now() then
   update business_private.plan_orders set status='refund_pending',provider_reference=reference,paid_at=now() where id=o.id returning * into o;
   insert into business_private.payment_events(order_id,event_key,state,amount_minor,provider_reference)values(o.id,event_key,state,amount,reference);
   return to_jsonb(o);
  end if;
  update business_private.plan_orders set status='paid',provider_reference=reference,paid_at=now() where id=o.id returning * into o;
  insert into business_private.entitlements(scope_id,owner_id,company_id,order_id,plan_id,terms,starts_at,paid_until)
  values(scope,o.owner_id,o.company_id,o.id,o.plan_id,o.terms,now(),now()+make_interval(days=>(o.terms->>'days')::int))
  on conflict(scope_id) do update set owner_id=excluded.owner_id,company_id=excluded.company_id,order_id=excluded.order_id,plan_id=excluded.plan_id,terms=excluded.terms,starts_at=excluded.starts_at,paid_until=excluded.paid_until;
 else
  if o.status='refunded' and o.provider_reference=reference then
   insert into business_private.payment_events(order_id,event_key,state,amount_minor,provider_reference)values(o.id,event_key,state,amount,reference);return to_jsonb(o);end if;
  if o.status not in ('paid','refund_pending') or o.provider_reference is distinct from reference then raise exception 'BUSINESS_PAYMENT_STATE';end if;
  update business_private.plan_orders set status='refunded' where id=o.id returning * into o;
  delete from business_private.entitlements where entitlements.order_id=o.id;
 end if;
 insert into business_private.payment_events(order_id,event_key,state,amount_minor,provider_reference)values(o.id,event_key,state,amount,reference);
 return to_jsonb(o);
end$$;
create function business_private.check_launch_quota() returns trigger language plpgsql security definer set search_path='' as $$
declare e jsonb;total integer;owner_scope uuid;begin
 -- Migration installs dormant behavior while launch feature is disabled.
 if not exists(select 1 from business_private.settings where enabled) then return new;end if;
 if tg_table_name='opportunities_items' then
  if new.status<>'approved' then return new;end if;
  if tg_op='UPDATE' and old.status='approved' and old.company_id=new.company_id and (old.deadline is null or old.deadline>=(now() at time zone 'Europe/Kyiv')::date) then return new;end if;
  perform 1 from public.opportunities_companies where id=new.company_id for update;
  e:=business_private.entitlement(new.company_id);
  select count(*) into total from public.opportunities_items where company_id=new.company_id and status='approved' and id<>new.id and (deadline is null or deadline>=(now() at time zone 'Europe/Kyiv')::date);
  if not (e->>'active')::boolean or total>=(e->>'activeOffers')::int then raise exception 'BUSINESS_PUBLICATION_LIMIT';end if;
 elsif tg_table_name='opportunities_members' then
  if new.status not in ('pending','accepted') then return new;end if;
  if tg_op='UPDATE' and old.status=new.status and old.company_id=new.company_id and old.user_id=new.user_id then return new;end if;
  if exists(select 1 from public.opportunities_companies where id=new.company_id and owner_id=new.user_id) then return new;end if;
  perform 1 from public.opportunities_companies where id=new.company_id for update;
  e:=business_private.entitlement(new.company_id);
  select count(*)+1 into total from public.opportunities_members m join public.opportunities_companies c on c.id=m.company_id
  where m.company_id=new.company_id and m.id<>new.id and m.user_id<>c.owner_id and m.status in ('pending','accepted');
  if not (e->>'active')::boolean or total>=(e->>'seats')::int then raise exception 'BUSINESS_SEAT_LIMIT';end if;
 elsif tg_table_name='organizer_events' then
  if new.status<>'published' then return new;end if;
  if tg_op='UPDATE' and old.status='published' and old.organizer_id=new.organizer_id and old.publication_ends_at>now() and (old.data->>'endsAt')::timestamptz>now() then return new;end if;
  select owner_id into owner_scope from business_private.organizer_profiles where id=new.organizer_id and status='approved' for update;
  if owner_scope is null then raise exception 'BUSINESS_ORGANIZER_UNVERIFIED';end if;
  e:=business_private.entitlement(owner_scope);
  select count(*) into total from business_private.organizer_events where organizer_id=new.organizer_id and status='published' and id<>new.id and publication_ends_at>now() and (data->>'endsAt')::timestamptz>now();
  if not (e->>'active')::boolean or e->>'kind' is distinct from 'organizer' or total>=(e->>'activeOffers')::int then raise exception 'BUSINESS_PUBLICATION_LIMIT';end if;
 elsif tg_table_name='opportunities_applications' then
  e:=business_private.entitlement(new.company_id);
  if not (e->>'active')::boolean then raise exception 'BUSINESS_PLAN_EXPIRED';end if;
 end if;
 return new;
end$$;
create trigger business_offer_quota before insert or update on public.opportunities_items for each row execute function business_private.check_launch_quota();
create trigger business_member_quota before insert or update on public.opportunities_members for each row execute function business_private.check_launch_quota();
create trigger business_application_subscription before insert on public.opportunities_applications for each row execute function business_private.check_launch_quota();
create function business_private.install_business_quota_triggers() returns void language plpgsql security definer set search_path='' as $$
begin
 if to_regclass('business_private.organizer_events') is not null then
  execute 'drop trigger if exists business_organizer_event_quota on business_private.organizer_events';
  execute 'create trigger business_organizer_event_quota before insert or update on business_private.organizer_events for each row execute function business_private.check_launch_quota()';
 end if;
end$$;
select business_private.install_business_quota_triggers();
create function public.xelay_business_entitlement(p_company_id uuid) returns jsonb language plpgsql security definer set search_path='' as $$
begin perform business_private.require_actor();if public.xelay_opportunities_company_role(p_company_id) is null and not public.xelay_opportunities_is_admin() then raise exception 'BUSINESS_FORBIDDEN';end if;
return business_private.entitlement(p_company_id);end$$;
create function public.xelay_business_plans(p_company_id uuid default null) returns jsonb language sql security invoker set search_path='' as $$select business_private.plan_workspace(p_company_id)$$;
create function public.xelay_business_plan_order(command jsonb) returns jsonb language sql security invoker set search_path='' as $$select business_private.plan_order(command)$$;
create function public.xelay_business_plan_payment(p_order_id uuid,p_event_key text,p_reference text,p_amount integer,p_currency text,p_state text,p_mode text) returns jsonb language sql security invoker set search_path='' as $$select business_private.settle_plan(p_order_id,p_event_key,p_reference,p_amount,p_currency,p_state,p_mode)$$;
revoke all on function business_private.entitlement(uuid),business_private.plan_workspace(uuid),business_private.plan_order(jsonb),business_private.settle_plan(uuid,text,text,integer,text,text,text),business_private.check_launch_quota(),business_private.install_business_quota_triggers() from public,anon,authenticated,service_role;
grant execute on function business_private.plan_workspace(uuid),business_private.plan_order(jsonb) to authenticated;
grant execute on function business_private.settle_plan(uuid,text,text,integer,text,text,text) to service_role;
revoke all on function public.xelay_business_entitlement(uuid),public.xelay_business_plans(uuid),public.xelay_business_plan_order(jsonb),public.xelay_business_plan_payment(uuid,text,text,integer,text,text,text) from public,anon,authenticated,service_role;
grant execute on function public.xelay_business_entitlement(uuid),public.xelay_business_plans(uuid),public.xelay_business_plan_order(jsonb) to authenticated;
grant execute on function public.xelay_business_plan_payment(uuid,text,text,integer,text,text,text) to service_role;
do $$begin if to_regprocedure('business_private.install_notification_triggers()') is not null then perform business_private.install_notification_triggers();end if;end$$;
commit;
