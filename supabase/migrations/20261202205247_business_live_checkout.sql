begin;
-- Only the server may bind a provider reference to an immutable business order.
create table business_private.checkouts(
 reference text primary key check(reference ~ '^xelay_biz_[a-f0-9-]{36}$'),
 owner_id uuid not null references auth.users(id), kind text not null check(kind in('plan','promotion')),
 order_id uuid not null, mode text not null check(mode in('test','live')), amount_minor integer not null check(amount_minor>0),
 title text not null, status text not null default 'pending' check(status in('pending','paid','review','refunded','voided','expired')),
 terms_version text not null, accepted_at timestamptz not null default now(), created_at timestamptz not null default now(),
 expires_at timestamptz not null default now()+interval '1 hour', checked_at timestamptz, provider_status text,
 unique(kind,order_id), last_event text
);
alter table business_private.checkouts enable row level security;
create index business_checkout_owner_created on business_private.checkouts(owner_id,created_at desc);
revoke all on business_private.checkouts from public,anon,authenticated,service_role;

create function business_private.checkout_service(action text,u uuid,d jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
#variable_conflict use_variable
declare c business_private.checkouts%rowtype; o business_private.plan_orders%rowtype; p business_private.promotions%rowtype;
 result jsonb; kind text:=d->>'kind'; id uuid; mode text:=d->>'mode'; amount integer; title text; state text; ref text:=d->>'reference';
begin
 if current_setting('role',true) is distinct from 'service_role' then raise exception 'BUSINESS_SERVICE_REQUIRED';end if;
 if action='list' then
  if u is null then raise exception 'BUSINESS_FORBIDDEN';end if;
  return coalesce((select jsonb_agg(to_jsonb(q) order by created_at desc) from (select * from business_private.checkouts where owner_id=u order by created_at desc limit 50) q),'[]'::jsonb);
 end if;
 if action='prepare' then
  if not exists(select 1 from business_private.settings where enabled) then raise exception 'BUSINESS_NOT_ENABLED';end if;
  if u is null or kind not in('plan','promotion') or mode not in('test','live') or d->>'termsVersion' is distinct from 'business-2026-12-02' then raise exception 'BUSINESS_INVALID_INPUT';end if;
  id:=(d->>'orderId')::uuid;
  perform pg_advisory_xact_lock(hashtextextended('business:checkout:'||u::text,0));
  -- Match settlement lock order: checkout first, underlying order second.
  select * into c from business_private.checkouts where checkouts.kind=kind and order_id=id for update;
  if kind='plan' then
   select * into o from business_private.plan_orders where plan_orders.id=id for update;
   if o.id is null or o.owner_id<>u or o.status<>'pending' then raise exception 'BUSINESS_ORDER_UNAVAILABLE';end if;
   if o.company_id is not null and not exists(select 1 from public.opportunities_companies where opportunities_companies.id=o.company_id and owner_id=u and status='approved') then raise exception 'BUSINESS_FORBIDDEN';end if;
   if (business_private.entitlement(coalesce(o.company_id,u))->>'active')::boolean then raise exception 'BUSINESS_ACTIVE_PLAN';end if;
   amount:=o.amount_minor;title:='Xelay: '||coalesce(o.terms->>'title','Тариф для бізнесу');
  else
   select * into p from business_private.promotions where promotions.id=id for update;
   if p.id is null or p.owner_id<>u or p.status<>'awaiting_payment' or not business_private.promotion_eligible(p) then raise exception 'BUSINESS_ORDER_UNAVAILABLE';end if;
   amount:=p.amount_minor;title:='Xelay: просування публікації';
  end if;
  if c.reference is not null then
   if c.mode<>mode or c.owner_id<>u or c.amount_minor<>amount or c.status<>'pending' or c.expires_at<=now() then raise exception 'BUSINESS_CHECKOUT_EXPIRED';end if;
   return to_jsonb(c);
  end if;
  if amount is null or amount<=0 then raise exception 'BUSINESS_INVALID_PAYMENT';end if;
  if (select count(*) from business_private.checkouts where owner_id=u and created_at>now()-interval '1 hour')>=15 then raise exception 'BUSINESS_LIMIT';end if;
  -- Mode comes only from the authenticated server configuration, never the browser.
  if kind='plan' then update business_private.plan_orders set mode=mode where plan_orders.id=id;
  else update business_private.promotions set mode=mode where promotions.id=id;end if;
  insert into business_private.checkouts(reference,owner_id,kind,order_id,mode,amount_minor,title,terms_version)
   values(ref,u,kind,id,mode,amount,title,d->>'termsVersion') returning * into c;
  return to_jsonb(c);
 end if;
 select * into c from business_private.checkouts where reference=ref for update;
 if c.reference is null or c.mode is distinct from mode then raise exception 'BUSINESS_ORDER_UNAVAILABLE';end if;
 if action in('owned','claim') then
  if u is null or c.owner_id<>u then raise exception 'BUSINESS_FORBIDDEN';end if;
  if action='claim' then
   if c.checked_at>now()-interval '60 seconds' then return null;end if;
   update business_private.checkouts set checked_at=now() where reference=ref returning * into c;
  end if;
  return to_jsonb(c);
 end if;
 if action<>'event' or (d->>'amountMinor')::integer is distinct from c.amount_minor or d->>'currency' is distinct from 'UAH' then raise exception 'BUSINESS_INVALID_PAYMENT';end if;
 state:=d->>'status';
 if state not in('Approved','Refunded','Voided','Declined','Expired','Pending','InProcessing','WaitingAuthComplete') then raise exception 'BUSINESS_INVALID_PAYMENT';end if;
 if state='Approved' then
  if c.status in('paid','review','refunded','voided') then return to_jsonb(c);end if;
  if c.status='expired' then
   -- A new order may already exist. Never activate this late charge automatically.
   if c.kind='plan' then
    update business_private.plan_orders set status='refund_pending',provider_reference=ref,paid_at=now() where plan_orders.id=c.order_id and status='cancelled';
   end if;
   update business_private.checkouts set status='review',provider_status='Approved',last_event=d->>'fingerprint' where reference=ref returning * into c;
   return to_jsonb(c);
  end if;
  if c.kind='plan' then
   result:=business_private.settle_plan(c.order_id,'wfp:'||ref||':Approved',ref,c.amount_minor,'UAH','approved',c.mode);
   state:=case when result->>'status'='paid' then 'paid' else 'review' end;
  else
   begin
    result:=public.xelay_business_promotion_payment(c.order_id,ref,c.amount_minor,c.mode);state:='paid';
   exception when others then
    if sqlerrm not in('BUSINESS_LATE_PAYMENT_REQUIRES_REFUND','BUSINESS_PROMOTION_TOO_SHORT','BUSINESS_PROMOTION_OVERLAP') then raise;end if;
    state:='review';
   end;
  end if;
  update business_private.checkouts set status=state where reference=ref;
 elsif state='Expired' and c.status='pending' then
  if c.kind='plan' then
   update business_private.plan_orders set status='cancelled' where plan_orders.id=c.order_id and status='pending';
  else
   update business_private.promotions set status='cancelled',revision=revision+1 where promotions.id=c.order_id and status='awaiting_payment';
  end if;
  update business_private.checkouts set status='expired' where reference=ref;
 elsif state in('Refunded','Voided') then
  if c.status='paid' and c.kind='plan' then
   perform business_private.settle_plan(c.order_id,'wfp:'||ref||':Refunded',ref,c.amount_minor,'UAH','refunded',c.mode);
  elsif c.status='review' and c.kind='plan' then
   perform business_private.settle_plan(c.order_id,'wfp:'||ref||':Refunded',ref,c.amount_minor,'UAH','refunded',c.mode);
  elsif c.kind='promotion' then
   update business_private.promotions set status='cancelled',ends_at=now(),revision=revision+1 where promotions.id=c.order_id and status<>'cancelled';
  end if;
  if c.kind='plan' and c.status='pending' then
   update business_private.plan_orders set status='cancelled' where plan_orders.id=c.order_id and status='pending';
  end if;
  update business_private.checkouts set status=case when state='Refunded' then 'refunded' else 'voided' end where reference=ref;
 end if;
 update business_private.checkouts set provider_status=d->>'status',last_event=d->>'fingerprint' where reference=ref returning * into c;
 return to_jsonb(c);
end$$;
create function public.xelay_business_checkout_service(p_action text,p_user_id uuid,p_data jsonb) returns jsonb
language sql security invoker set search_path='' as $$ select business_private.checkout_service(p_action,p_user_id,p_data) $$;
revoke all on function business_private.checkout_service(text,uuid,jsonb),public.xelay_business_checkout_service(text,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function business_private.checkout_service(text,uuid,jsonb),public.xelay_business_checkout_service(text,uuid,jsonb) to service_role;
commit;
