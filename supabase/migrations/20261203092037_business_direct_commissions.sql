begin;
-- Student money is paid directly to the provider. Only Xelay's commission is
-- collected by this merchant. No wallet, seller payout or automatic card debit.
create table business_private.commission_invoices(
 id uuid primary key default gen_random_uuid(),owner_id uuid not null references auth.users(id),
 amount_minor integer not null check(amount_minor>0),items jsonb not null,
 status text not null default 'pending' check(status in('pending','paid','expired','refunded','voided','review')),
 created_at timestamptz not null default now(),paid_at timestamptz
);
create unique index commission_invoice_pending on business_private.commission_invoices(owner_id) where status='pending';
create table business_private.service_charges(
 id uuid primary key default gen_random_uuid(),kind text not null check(kind in('lesson','ticket')),source_id uuid not null,
 owner_id uuid not null references auth.users(id),student_id uuid not null references auth.users(id),
 base_minor integer not null check(base_minor>=0),rate_bps integer not null check(rate_bps in(500,1500)),
 amount_minor integer generated always as (((base_minor::bigint*rate_bps+5000)/10000)::integer) stored,
 title text not null,status text not null default 'due' check(status in('due','paid','void','credit_due')),
 needs_review boolean not null default false,invoice_id uuid references business_private.commission_invoices(id),
 created_at timestamptz not null default now(),unique(kind,source_id),
 check((kind='lesson' and rate_bps=1500) or (kind='ticket' and rate_bps=500))
);
create index service_charge_owner on business_private.service_charges(owner_id,created_at desc);
create table business_private.ticket_receipts(
 registration_id uuid primary key references business_private.event_registrations(id),
 status text not null check(status in('reported','confirmed','disputed','refund_reported','refunded')),
 base_minor integer not null check(base_minor>0),reported_at timestamptz not null default now(),confirmed_at timestamptz,
 updated_at timestamptz not null default now()
);
create table business_private.commission_audit(
 id bigint generated always as identity primary key,actor_id uuid,action text not null,source_id uuid not null,created_at timestamptz not null default now()
);
do $$ declare n text;begin foreach n in array array['commission_invoices','service_charges','ticket_receipts','commission_audit'] loop
 execute format('alter table business_private.%I enable row level security',n);
 execute format('revoke all on business_private.%I from public,anon,authenticated,service_role',n);
end loop;end $$;

-- A time confirmation is not proof of payment. Retain legacy paid records.
alter table business_private.bookings drop constraint bookings_status_check;
alter table business_private.bookings add constraint bookings_status_check check(status in('requested','awaiting_payment','confirmed','paid','completion_requested','completed','cancelled','disputed','expired'));
drop index if exists business_private.business_booking_one_slot;
create unique index business_booking_one_slot on business_private.bookings(slot_id)
 where status in('requested','awaiting_payment','confirmed','paid','completion_requested','completed','disputed');
create function business_private.direct_lesson_state() returns trigger language plpgsql security definer set search_path='' as $$begin
 if new.status='awaiting_payment' and (tg_op='INSERT' or old.status='requested') then new.status:='confirmed';new.hold_until:=null;end if;
 return new;
end$$;
create trigger direct_lesson_state before insert or update on business_private.bookings for each row execute function business_private.direct_lesson_state();
create or replace function business_private.booking_reserves(b business_private.bookings) returns boolean language sql stable set search_path='' as $$
 select b.status in('confirmed','paid','completion_requested','completed','disputed') or (b.status in('requested','awaiting_payment') and b.hold_until>now() and b.starts_at>now())
$$;
do $$ declare definition text;begin
 definition:=pg_get_functiondef('business_private.command_legacy(jsonb)'::regprocedure);
 if position('b.status<>''paid''' in definition)=0 then raise exception 'DIRECT_COMMISSION_LEGACY_MISMATCH';end if;
 definition:=replace(definition,'b.status<>''paid''','b.status not in (''paid'',''confirmed'')');
 definition:=replace(definition,'b.status in (''paid'',''completion_requested'')','b.status in (''confirmed'',''paid'',''completion_requested'')');
 execute definition;
end$$;
create function business_private.accrue_lesson_commission() returns trigger language plpgsql security definer set search_path='' as $$begin
 if new.status='completed' and old.status is distinct from 'completed' then
  insert into business_private.service_charges(kind,source_id,owner_id,student_id,base_minor,rate_bps,title)
   select 'lesson',new.id,t.owner_id,new.student_id,new.price_minor,1500,coalesce(new.snapshot->>'subject','Заняття')
   from business_private.tutors t where t.id=new.tutor_id on conflict(kind,source_id) do nothing;
 end if;
 return new;
end$$;
create trigger accrue_lesson_commission after update on business_private.bookings for each row execute function business_private.accrue_lesson_commission();

create function business_private.commissions(command jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
#variable_conflict use_variable
declare u uuid:=business_private.require_actor();action text:=command->>'action'; r business_private.event_registrations%rowtype;
 receipt business_private.ticket_receipts%rowtype; invoice business_private.commission_invoices%rowtype;
 owner uuid;total bigint;details jsonb;is_owner boolean;target uuid;name text;
begin
 if jsonb_typeof(command) is distinct from 'object' or octet_length(command::text)>5000 then raise exception 'BUSINESS_INVALID_INPUT';end if;
 if action='list' then return jsonb_build_object(
  'charges',coalesce((select jsonb_agg(to_jsonb(q)) from (select * from business_private.service_charges where owner_id=u order by created_at desc limit 100) q),'[]'::jsonb),
  'invoices',coalesce((select jsonb_agg(to_jsonb(q)) from (select * from business_private.commission_invoices where owner_id=u order by created_at desc limit 50) q),'[]'::jsonb),
  'dueMinor',coalesce((select sum(amount_minor) from business_private.service_charges where owner_id=u and status='due' and not needs_review),0),
  'reviewMinor',coalesce((select sum(amount_minor) from business_private.service_charges where owner_id=u and (needs_review or status='credit_due')),0),
  'paidMinor',coalesce((select sum(amount_minor) from business_private.service_charges where owner_id=u and status='paid'),0),
  'tickets',coalesce((select jsonb_agg(to_jsonb(q)) from (
   select er.id,er.student_id,p.owner_id,coalesce(er.snapshot->>'title','Подія') title,er.student_name,er.status registration_status,
    round((er.snapshot->>'price')::numeric*100)::integer base_minor,coalesce(t.status,'unreported') status
   from business_private.event_registrations er join business_private.organizer_profiles p on p.id=er.organizer_id
   left join business_private.ticket_receipts t on t.registration_id=er.id
   where (p.owner_id=u or er.student_id=u) and (er.snapshot->>'price')::numeric>0 order by er.created_at desc limit 100
  ) q),'[]'::jsonb));end if;
 if action='invoice' then
  perform pg_advisory_xact_lock(hashtextextended('business:commission:'||u::text,0));
  select * into invoice from business_private.commission_invoices where owner_id=u and status='pending' for update;
  if invoice.id is not null then
   if exists(select 1 from business_private.service_charges where invoice_id=invoice.id and (needs_review or status<>'due'))
     and not exists(select 1 from business_private.checkouts where kind='commission' and order_id=invoice.id) then
    update business_private.service_charges set invoice_id=null where invoice_id=invoice.id;
    update business_private.commission_invoices set status='voided' where id=invoice.id;
   else return to_jsonb(invoice);end if;
  end if;
  perform id from business_private.service_charges where owner_id=u and status='due' and not needs_review and invoice_id is null order by id for update;
  select sum(amount_minor),jsonb_agg(jsonb_build_object('id',id,'title',title,'kind',kind,'baseMinor',base_minor,'rateBps',rate_bps,'amountMinor',amount_minor) order by created_at,id)
   into total,details from business_private.service_charges where owner_id=u and status='due' and not needs_review and invoice_id is null and amount_minor>0;
  if total is null or total<100 or total>100000000 then raise exception 'BUSINESS_COMMISSION_AMOUNT';end if;
  insert into business_private.commission_invoices(owner_id,amount_minor,items) values(u,total::integer,details) returning * into invoice;
  update business_private.service_charges set invoice_id=invoice.id where id in(select (j->>'id')::uuid from jsonb_array_elements(details) j);
  insert into business_private.commission_audit(actor_id,action,source_id) values(u,'invoice.created',invoice.id);
  return to_jsonb(invoice);
 end if;
 if coalesce(action,'') not in('ticket.report','ticket.confirm','ticket.dispute','ticket.refund_report','ticket.refund_confirm') then raise exception 'BUSINESS_INVALID_INPUT';end if;
 target:=(command->>'id')::uuid;
 select * into r from business_private.event_registrations where id=target for update;
 select owner_id into owner from business_private.organizer_profiles where id=r.organizer_id;
 if r.id is null or u not in(owner,r.student_id) then raise exception 'BUSINESS_FORBIDDEN';end if;
 -- Match invoice creation lock order: owner advisory lock, then charges.
 perform pg_advisory_xact_lock(hashtextextended('business:commission:'||owner::text,0));
 is_owner:=u=owner;
 select * into receipt from business_private.ticket_receipts where registration_id=target for update;
 if action='ticket.report' then
  if not is_owner or r.status<>'accepted' then raise exception 'BUSINESS_STATE';end if;
  if receipt.registration_id is not null then return jsonb_build_object('status',receipt.status);end if;
  total:=round((r.snapshot->>'price')::numeric*100);
  if total is null or total<=0 or total>10000000 then raise exception 'BUSINESS_INVALID_INPUT';end if;
  insert into business_private.ticket_receipts(registration_id,status,base_minor) values(target,'reported',total);
 elsif action='ticket.confirm' then
  if u<>r.student_id or receipt.status not in('reported','confirmed') or receipt.registration_id is null or r.status<>'accepted' then raise exception 'BUSINESS_STATE';end if;
  update business_private.ticket_receipts set status='confirmed',confirmed_at=coalesce(confirmed_at,now()),updated_at=now() where registration_id=target;
  insert into business_private.service_charges(kind,source_id,owner_id,student_id,base_minor,rate_bps,title)
   values('ticket',target,owner,r.student_id,receipt.base_minor,500,coalesce(r.snapshot->>'title','Подія')) on conflict(kind,source_id) do nothing;
 elsif action='ticket.dispute' then
  if receipt.registration_id is null or receipt.status not in('reported','confirmed','disputed') then raise exception 'BUSINESS_STATE';end if;
  update business_private.ticket_receipts set status='disputed',updated_at=now() where registration_id=target;
  update business_private.service_charges set needs_review=true where kind='ticket' and source_id=target;
 elsif action='ticket.refund_report' then
  if not is_owner or receipt.registration_id is null or receipt.status not in('confirmed','disputed','refund_reported') then raise exception 'BUSINESS_STATE';end if;
  update business_private.ticket_receipts set status='refund_reported',updated_at=now() where registration_id=target;
  update business_private.service_charges set needs_review=true where kind='ticket' and source_id=target;
 else
  if u<>r.student_id or receipt.registration_id is null or receipt.status not in('refund_reported','refunded') then raise exception 'BUSINESS_STATE';end if;
  update business_private.ticket_receipts set status='refunded',updated_at=now() where registration_id=target;
  update business_private.service_charges set status=case when status in('paid','credit_due') then 'credit_due' else 'void' end,needs_review=true where kind='ticket' and source_id=target;
 end if;
 insert into business_private.commission_audit(actor_id,action,source_id) values(u,action,target);
 return jsonb_build_object('ok',true);
end$$;
create function public.xelay_business_commissions(command jsonb) returns jsonb language sql security invoker set search_path='' as $$select business_private.commissions(command)$$;
revoke all on function business_private.direct_lesson_state(),business_private.accrue_lesson_commission(),business_private.commissions(jsonb),public.xelay_business_commissions(jsonb) from public,anon,authenticated,service_role;
grant execute on function business_private.commissions(jsonb),public.xelay_business_commissions(jsonb) to authenticated;

alter table business_private.checkouts drop constraint checkouts_kind_check;
alter table business_private.checkouts add constraint checkouts_kind_check check(kind in('plan','promotion','commission'));
alter function business_private.checkout_service(text,uuid,jsonb) rename to checkout_service_catalog;
revoke all on function business_private.checkout_service_catalog(text,uuid,jsonb) from public,anon,authenticated,service_role;
create function business_private.checkout_service(action text,u uuid,d jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
#variable_conflict use_variable
declare c business_private.checkouts%rowtype;i business_private.commission_invoices%rowtype;ref text:=d->>'reference';state text:=d->>'status';
begin
 if current_setting('role',true) is distinct from 'service_role' then raise exception 'BUSINESS_SERVICE_REQUIRED';end if;
 if action='prepare' and d->>'kind'='commission' then
  if u is null or not exists(select 1 from business_private.settings where enabled) or coalesce(d->>'mode','') not in('test','live') or d->>'termsVersion' is distinct from 'business-2026-12-02' then raise exception 'BUSINESS_INVALID_INPUT';end if;
  perform pg_advisory_xact_lock(hashtextextended('business:checkout:'||u::text,0));
  select * into c from business_private.checkouts where kind='commission' and order_id=(d->>'orderId')::uuid for update;
  perform pg_advisory_xact_lock(hashtextextended('business:commission:'||u::text,0));
  select * into i from business_private.commission_invoices where id=(d->>'orderId')::uuid for update;
  if i.id is null or i.owner_id<>u or i.status<>'pending' or exists(select 1 from business_private.service_charges where invoice_id=i.id and (status<>'due' or needs_review)) then raise exception 'BUSINESS_ORDER_UNAVAILABLE';end if;
  if c.reference is not null then
   if c.mode is distinct from d->>'mode' or c.status<>'pending' or c.expires_at<=now() then raise exception 'BUSINESS_CHECKOUT_EXPIRED';end if;
   return to_jsonb(c);
  end if;
  if (select count(*) from business_private.checkouts where owner_id=u and created_at>now()-interval '1 hour')>=15 then raise exception 'BUSINESS_LIMIT';end if;
  insert into business_private.checkouts(reference,owner_id,kind,order_id,mode,amount_minor,title,terms_version)
   values(ref,u,'commission',i.id,d->>'mode',i.amount_minor,'Xelay: комісія платформи',d->>'termsVersion') returning * into c;
  return to_jsonb(c);
 end if;
 if action<>'event' then return business_private.checkout_service_catalog(action,u,d);end if;
 select * into c from business_private.checkouts where reference=ref for update;
 if c.kind is distinct from 'commission' then return business_private.checkout_service_catalog(action,u,d);end if;
 if c.mode is distinct from d->>'mode' or c.amount_minor is distinct from (d->>'amountMinor')::integer or d->>'currency' is distinct from 'UAH' or coalesce(state,'') not in('Approved','Refunded','Voided','Declined','Expired','Pending','InProcessing','WaitingAuthComplete') then raise exception 'BUSINESS_INVALID_PAYMENT';end if;
 -- Serialize allocation changes with invoice creation and external-payment disputes.
 perform pg_advisory_xact_lock(hashtextextended('business:commission:'||c.owner_id::text,0));
 select * into i from business_private.commission_invoices where id=c.order_id for update;
 if state='Approved' then
  if c.status in('paid','review','refunded','voided') then return to_jsonb(c);end if;
  if c.status='expired' or i.status<>'pending' or exists(select 1 from business_private.service_charges where invoice_id=i.id and (needs_review or status<>'due')) then
   update business_private.commission_invoices set status='review' where id=i.id;
   update business_private.checkouts set status='review' where reference=ref;
  else
   update business_private.service_charges set status='paid' where invoice_id=i.id and status='due';
   update business_private.commission_invoices set status='paid',paid_at=now() where id=i.id;
   update business_private.checkouts set status='paid' where reference=ref;
  end if;
 elsif state='Expired' and c.status='pending' then
  update business_private.service_charges set invoice_id=null where invoice_id=i.id and status='due';
  update business_private.commission_invoices set status='expired' where id=i.id;
  update business_private.checkouts set status='expired' where reference=ref;
 elsif state in('Refunded','Voided') then
  if c.status in('refunded','voided') then return to_jsonb(c);end if;
  update business_private.service_charges set status=case when status='paid' then 'due' when status='credit_due' then 'void' else status end,invoice_id=null where invoice_id=i.id;
  update business_private.commission_invoices set status=case when state='Refunded' then 'refunded' else 'voided' end where id=i.id;
  update business_private.checkouts set status=case when state='Refunded' then 'refunded' else 'voided' end where reference=ref;
 end if;
 update business_private.checkouts set provider_status=state,last_event=d->>'fingerprint' where reference=ref returning * into c;
 insert into business_private.commission_audit(actor_id,action,source_id) values(null,'payment.'||state,i.id);
 return to_jsonb(c);
end$$;
create or replace function public.xelay_business_checkout_service(p_action text,p_user_id uuid,p_data jsonb) returns jsonb
 language sql security invoker set search_path='' as $$select business_private.checkout_service(p_action,p_user_id,p_data)$$;
revoke all on function business_private.checkout_service(text,uuid,jsonb),public.xelay_business_checkout_service(text,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function business_private.checkout_service(text,uuid,jsonb),public.xelay_business_checkout_service(text,uuid,jsonb) to service_role;
commit;
