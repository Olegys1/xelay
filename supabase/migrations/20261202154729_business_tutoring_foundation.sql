-- Dormant local-first foundation. No existing account, subscription or schedule is changed.
begin;
create schema if not exists business_private;
revoke all on schema business_private from public, anon;
grant usage on schema business_private to authenticated, service_role;

create table business_private.settings(id boolean primary key default true check(id), enabled boolean not null default false);
insert into business_private.settings(id) values(true);
create table business_private.tutors(
 id uuid primary key default gen_random_uuid(), owner_id uuid not null unique references auth.users(id),
 revision integer not null default 1 check(revision>0), status text not null default 'draft' check(status in ('draft','pending','approved','changes')),
 data jsonb not null, price_minor integer not null check(price_minor between 5000 and 1000000),
 minutes integer not null check(minutes in (30,45,60,90)), review_note text not null default '', updated_at timestamptz not null default now()
);
create table business_private.slots(
 id uuid primary key default gen_random_uuid(), tutor_id uuid not null references business_private.tutors(id),
 starts_at timestamptz not null, ends_at timestamptz not null check(ends_at>starts_at)
);
create index business_slots_time on business_private.slots(tutor_id,starts_at);
create table business_private.bookings(
 id uuid primary key default gen_random_uuid(), tutor_id uuid not null references business_private.tutors(id),
 slot_id uuid not null references business_private.slots(id), student_id uuid not null references auth.users(id),
 status text not null check(status in ('requested','awaiting_payment','paid','completion_requested','completed','cancelled','disputed','expired')),
 topic text not null check(length(topic) between 5 and 1000), starts_at timestamptz not null, ends_at timestamptz not null,
 price_minor integer not null check(price_minor>0), commission_bps integer not null default 1500 check(commission_bps between 0 and 10000),
 snapshot jsonb not null, hold_until timestamptz, payment_reference text unique, review jsonb, note text not null default '',
 created_at timestamptz not null default now()
);
create unique index business_booking_one_slot on business_private.bookings(slot_id)
 where status in ('requested','awaiting_payment','paid','completion_requested','completed','disputed');
create index business_bookings_student on business_private.bookings(student_id,starts_at);
create index business_bookings_tutor on business_private.bookings(tutor_id,starts_at);
create table business_private.package_requests(
 id uuid primary key default gen_random_uuid(), owner_id uuid not null references auth.users(id), company_id uuid references public.opportunities_companies(id),
 kind text not null check(kind in ('company','school','organizer','tutor')), message text not null check(length(message) between 20 and 3000), created_at timestamptz not null default now()
);
create table business_private.packages(
 id uuid primary key default gen_random_uuid(), request_id uuid not null references business_private.package_requests(id), revision integer not null default 1,
 status text not null default 'draft' check(status in ('draft','sent','accepted','declined')), terms jsonb not null, accepted_terms jsonb, accepted_at timestamptz, created_at timestamptz not null default now()
);
create table business_private.package_orders(
 id uuid primary key default gen_random_uuid(), package_id uuid not null unique references business_private.packages(id), owner_id uuid not null references auth.users(id),
 amount_minor integer not null check(amount_minor>=0), status text not null default 'awaiting_payment' check(status in ('awaiting_payment','paid','cancelled','refunded')),
 terms jsonb not null, created_at timestamptz not null default now()
);
create index business_requests_owner on business_private.package_requests(owner_id);
create index business_requests_company on business_private.package_requests(company_id);
create index business_packages_request on business_private.packages(request_id);
create index business_orders_owner on business_private.package_orders(owner_id);
create table business_private.audit(id bigint generated always as identity primary key, actor_id uuid references auth.users(id), action text not null, entity_id uuid, created_at timestamptz not null default now());
do $$ declare t text; begin
 foreach t in array array['settings','tutors','slots','bookings','package_requests','packages','package_orders','audit'] loop
  execute format('alter table business_private.%I enable row level security',t);
  execute format('revoke all on business_private.%I from public,anon,authenticated,service_role',t);
 end loop;
end $$;

create function business_private.require_actor() returns uuid language plpgsql stable security definer set search_path='' as $$
declare u uuid:=auth.uid(); begin
 if u is null or not exists(select 1 from auth.users where id=u and email_confirmed_at is not null and deleted_at is null and (banned_until is null or banned_until<=now())) then raise exception 'BUSINESS_AUTH_REQUIRED' using errcode='42501'; end if;
 if not exists(select 1 from business_private.settings where enabled) then raise exception 'BUSINESS_NOT_ENABLED'; end if;
 return u;
end $$;
create function business_private.validate_terms(t jsonb) returns void language plpgsql set search_path='' as $$ begin
 if jsonb_typeof(t) is distinct from 'object'
 or length(btrim(coalesce(t->>'title',''))) not between 1 and 120
 or length(btrim(coalesce(t->>'details',''))) not between 10 and 4000
 or coalesce(t->>'amountMinor','') !~ '^[0-9]+$' or (t->>'amountMinor')::bigint not between 0 and 100000000
 or coalesce(t->>'days','') !~ '^[0-9]+$' or (t->>'days')::int not between 1 and 366
 or coalesce(t->>'activeOffers','') !~ '^[0-9]+$' or (t->>'activeOffers')::int not between 0 and 10000
 or coalesce(t->>'seats','') !~ '^[0-9]+$' or (t->>'seats')::int not between 1 and 1000
 or coalesce(t->>'commissionBps','') !~ '^[0-9]+$' or (t->>'commissionBps')::int not between 0 and 10000
 or jsonb_typeof(t->'candidateSearch') is distinct from 'boolean'
 or (t->>'expiresAt')::timestamptz is null or (t->>'expiresAt')::timestamptz<=now()
 then raise exception 'BUSINESS_INVALID_TERMS'; end if;
end $$;
create function business_private.command(c jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid:=business_private.require_actor(); admin boolean:=public.xelay_opportunities_is_admin();
 action text:=c->>'type'; p business_private.tutors%rowtype; s business_private.slots%rowtype; b business_private.bookings%rowtype;
 r business_private.package_requests%rowtype; q business_private.packages%rowtype; id uuid; d jsonb; result jsonb; st text; start_time timestamptz;
begin
 if octet_length(c::text)>20000 then raise exception 'BUSINESS_INVALID_INPUT'; end if;
 if action='profile.save' then
  d:=c->'profile'; select * into p from business_private.tutors where owner_id=u for update;
  if p.id is not null and p.revision is distinct from (c->>'expectedRevision')::int then raise exception 'BUSINESS_STALE'; end if;
  if p.id is null and coalesce((c->>'expectedRevision')::int,0)<>0 then raise exception 'BUSINESS_STALE'; end if;
  if length(coalesce(d->>'name','')) not between 3 and 100 or length(coalesce(d->>'subject','')) not between 3 and 100
    or length(coalesce(d->>'topics','')) not between 3 and 500 or length(coalesce(d->>'about','')) not between 40 and 2000
    or length(coalesce(d->>'languages','')) not between 2 and 100 or coalesce(d->>'price','') !~ '^[0-9]+$'
    or (d->>'price')::int not between 50 and 10000 or (d->>'minutes')::int is null or (d->>'minutes')::int not in (30,45,60,90)
  then raise exception 'BUSINESS_INVALID_PROFILE'; end if;
  if p.id is not null and p.minutes<>(c->'profile'->>'minutes')::int and exists(select 1 from business_private.slots where tutor_id=p.id and starts_at>now()) then raise exception 'BUSINESS_DURATION_HAS_SLOTS'; end if;
  d:=jsonb_build_object('name',btrim(d->>'name'),'subject',btrim(d->>'subject'),'topics',btrim(d->>'topics'),'about',btrim(d->>'about'),'languages',btrim(d->>'languages'));
  if p.id is null then
   insert into business_private.tutors(owner_id,data,price_minor,minutes) values(u,d,(c->'profile'->>'price')::int*100,(c->'profile'->>'minutes')::int) returning * into p;
  else
   update business_private.tutors set data=d,price_minor=(c->'profile'->>'price')::int*100,minutes=(c->'profile'->>'minutes')::int,status='draft',review_note='',revision=revision+1,updated_at=now() where tutors.id=p.id returning * into p;
  end if;
  id:=p.id; result:=to_jsonb(p);
 elsif action in ('profile.submit','profile.review') then
  select * into p from business_private.tutors where tutors.id=(c->>'id')::uuid for update;
  if p.id is null or (action='profile.submit' and p.owner_id<>u) or (action='profile.review' and not admin) then raise exception 'BUSINESS_FORBIDDEN' using errcode='42501'; end if;
  if p.revision is distinct from (c->>'expectedRevision')::int then raise exception 'BUSINESS_STALE'; end if;
  if action='profile.submit' then
   if p.status not in ('draft','changes') then raise exception 'BUSINESS_STATE'; end if; st:='pending';
  else
   if p.status<>'pending' or coalesce(c->>'status','') not in ('approved','changes') or (c->>'status'='changes' and length(btrim(coalesce(c->>'note','')))<5) then raise exception 'BUSINESS_STATE'; end if;
   st:=c->>'status';
  end if;
  update business_private.tutors set status=st,review_note=case when action='profile.review' then left(coalesce(c->>'note',''),1000) else '' end,revision=revision+1,updated_at=now() where tutors.id=p.id returning * into p;
  id:=p.id; result:=to_jsonb(p);
 elsif action='slot.add' then
  select * into p from business_private.tutors where tutors.id=(c->>'tutorId')::uuid for update;
  if p.id is null or p.owner_id<>u then raise exception 'BUSINESS_FORBIDDEN' using errcode='42501'; end if;
  start_time:=(c->>'startsAt')::timestamptz;
  if start_time is null or start_time<=now() or start_time>now()+interval '180 days' then raise exception 'BUSINESS_INVALID_TIME'; end if;
  if exists(select 1 from business_private.slots where tutor_id=p.id and starts_at<start_time+make_interval(mins=>p.minutes) and ends_at>start_time) then raise exception 'BUSINESS_OVERLAP'; end if;
  insert into business_private.slots(tutor_id,starts_at,ends_at) values(p.id,start_time,start_time+make_interval(mins=>p.minutes)) returning * into s;
  id:=s.id;result:=to_jsonb(s);
 elsif action='slot.remove' then
  select * into s from business_private.slots where slots.id=(c->>'id')::uuid for update;
  if s.id is null or not exists(select 1 from business_private.tutors where tutors.id=s.tutor_id and owner_id=u) then raise exception 'BUSINESS_FORBIDDEN' using errcode='42501'; end if;
  -- Retain slots referenced by historical bookings. Deletion is only for unused times.
  if exists(select 1 from business_private.bookings where slot_id=s.id) then raise exception 'BUSINESS_SLOT_HAS_HISTORY'; end if;
  delete from business_private.slots where slots.id=s.id;id:=s.id;result:=jsonb_build_object('id',id);
 elsif action='booking.request' then
  -- Serialise each student's requests across different tutors, then lock the selected slot.
  perform pg_advisory_xact_lock(hashtextextended(u::text,0));
  select * into s from business_private.slots where slots.id=(c->>'slotId')::uuid for update;
  select * into p from business_private.tutors where tutors.id=s.tutor_id;
  if s.id is null or p.status<>'approved' or p.owner_id=u or s.starts_at<=now() then raise exception 'BUSINESS_SLOT_UNAVAILABLE'; end if;
  update business_private.bookings set status='expired',hold_until=null where status in ('requested','awaiting_payment') and (hold_until<=now() or starts_at<=now()) and (slot_id=s.id or student_id=u);
  if exists(select 1 from business_private.bookings where status in ('requested','awaiting_payment','paid','completion_requested','completed','disputed') and (slot_id=s.id or (student_id=u and starts_at<s.ends_at and ends_at>s.starts_at))) then raise exception 'BUSINESS_SLOT_UNAVAILABLE'; end if;
  insert into business_private.bookings(tutor_id,slot_id,student_id,status,topic,starts_at,ends_at,price_minor,commission_bps,snapshot,hold_until)
   values(p.id,s.id,u,'requested',btrim(c->>'topic'),s.starts_at,s.ends_at,p.price_minor,1500,jsonb_build_object('tutorName',p.data->>'name','subject',p.data->>'subject','priceMinor',p.price_minor,'commissionBps',1500),least(now()+interval '10 minutes',s.starts_at)) returning * into b;
  id:=b.id;result:=to_jsonb(b);
 elsif action like 'booking.%' then
  select * into b from business_private.bookings where bookings.id=(c->>'id')::uuid for update;
  select * into p from business_private.tutors where tutors.id=b.tutor_id;
  if b.id is null or (b.student_id<>u and p.owner_id<>u and not admin) then raise exception 'BUSINESS_FORBIDDEN' using errcode='42501'; end if;
  if b.status in ('requested','awaiting_payment') and (b.hold_until<=now() or b.starts_at<=now()) then raise exception 'BUSINESS_HOLD_EXPIRED'; end if;
  st:=b.status;
  if action='booking.confirm' then
   if p.owner_id<>u or b.status<>'requested' then raise exception 'BUSINESS_STATE'; end if;
   st:='awaiting_payment'; b.hold_until:=least(now()+interval '10 minutes',b.starts_at);
  elsif action='booking.complete' then
   if p.owner_id<>u or b.status<>'paid' or b.ends_at>now() then raise exception 'BUSINESS_STATE'; end if;st:='completion_requested';
  elsif action='booking.accept' then
   if b.student_id<>u or b.status<>'completion_requested' then raise exception 'BUSINESS_STATE'; end if;st:='completed';
  elsif action in ('booking.cancel','booking.dispute') then
   if u not in (b.student_id,p.owner_id) or length(btrim(coalesce(c->>'note',''))) not between 5 and 1000 then raise exception 'BUSINESS_STATE'; end if;
   if action='booking.cancel' and b.status in ('requested','awaiting_payment') then st:='cancelled';
   elsif b.status in ('paid','completion_requested') then st:='disputed'; else raise exception 'BUSINESS_STATE'; end if;
   b.note:=btrim(c->>'note'); b.hold_until:=null;
  elsif action='booking.resolve' then
   if not admin or b.status<>'disputed' or coalesce(c->>'outcome','') not in ('completed','cancelled') or length(btrim(coalesce(c->>'note',''))) not between 5 and 1000 or (c->>'outcome'='completed' and b.ends_at>now()) then raise exception 'BUSINESS_STATE'; end if;
   st:=c->>'outcome';b.note:=btrim(c->>'note');
  elsif action='booking.review' then
   if b.student_id<>u or b.status<>'completed' or b.review is not null or coalesce(c->>'rating','') !~ '^[1-5]$' or length(btrim(coalesce(c->>'text',''))) not between 5 and 1000 then raise exception 'BUSINESS_STATE'; end if;
   b.review:=jsonb_build_object('rating',(c->>'rating')::int,'text',btrim(c->>'text'));
  else raise exception 'BUSINESS_UNKNOWN_ACTION'; end if;
  update business_private.bookings set status=st,hold_until=b.hold_until,note=b.note,review=b.review where bookings.id=b.id returning * into b;
  id:=b.id;result:=to_jsonb(b);
 elsif action='package.request' then
  if coalesce(c->>'kind','') not in ('company','school','organizer','tutor') then raise exception 'BUSINESS_INVALID_INPUT'; end if;
  id:=nullif(c->>'companyId','')::uuid;
  if c->>'kind'='tutor' then
   if id is not null or not exists(select 1 from business_private.tutors where owner_id=u) then raise exception 'BUSINESS_FORBIDDEN' using errcode='42501'; end if;
  elsif id is null or not exists(select 1 from public.opportunities_companies org where org.id=(c->>'companyId')::uuid and org.owner_id=u and org.status='approved') then
   raise exception 'BUSINESS_FORBIDDEN' using errcode='42501';
  end if;
  insert into business_private.package_requests(owner_id,company_id,kind,message) values(u,id,c->>'kind',btrim(c->>'message')) returning * into r;
  id:=r.id;result:=to_jsonb(r);
 elsif action in ('package.draft','package.update','package.send','package.respond') then
  if action='package.draft' then
   if not admin then raise exception 'BUSINESS_FORBIDDEN' using errcode='42501'; end if;
   select * into r from business_private.package_requests where package_requests.id=(c->>'requestId')::uuid;
   if r.id is null then raise exception 'BUSINESS_NOT_FOUND'; end if;
   perform business_private.validate_terms(c->'terms');
   insert into business_private.packages(request_id,terms) values(r.id,c->'terms') returning * into q;
  else
   select * into q from business_private.packages where packages.id=(c->>'id')::uuid for update;
   select * into r from business_private.package_requests where package_requests.id=q.request_id;
   if q.id is null or (action='package.respond' and (r.owner_id<>u or (r.company_id is not null and not exists(select 1 from public.opportunities_companies org where org.id=r.company_id and org.owner_id=u and org.status='approved')))) or (action<>'package.respond' and not admin) then raise exception 'BUSINESS_FORBIDDEN' using errcode='42501'; end if;
   if q.revision is distinct from (c->>'expectedRevision')::int then raise exception 'BUSINESS_STALE'; end if;
   if action='package.update' then
    if q.status<>'draft' then raise exception 'BUSINESS_IMMUTABLE'; end if;
    perform business_private.validate_terms(c->'terms'); update business_private.packages set terms=c->'terms',revision=revision+1 where packages.id=q.id returning * into q;
   elsif action='package.send' then
    if q.status<>'draft' then raise exception 'BUSINESS_STATE'; end if;
    perform business_private.validate_terms(q.terms); update business_private.packages set status='sent',revision=revision+1 where packages.id=q.id returning * into q;
   else
    if q.status<>'sent' or (q.terms->>'expiresAt')::timestamptz<=now() or jsonb_typeof(c->'accepted') is distinct from 'boolean' then raise exception 'BUSINESS_STATE'; end if;
    if (c->>'accepted')::boolean then
     update business_private.packages set status='accepted',accepted_at=now(),accepted_terms=terms,revision=revision+1 where packages.id=q.id returning * into q;
     insert into business_private.package_orders(package_id,owner_id,amount_minor,terms) values(q.id,u,(q.terms->>'amountMinor')::int,q.terms);
    else update business_private.packages set status='declined',revision=revision+1 where packages.id=q.id returning * into q; end if;
   end if;
  end if;
  id:=q.id;result:=to_jsonb(q);
 else raise exception 'BUSINESS_UNKNOWN_ACTION'; end if;
 insert into business_private.audit(actor_id,action,entity_id) values(u,action,id);
 return result;
end $$;

create function business_private.workspace() returns jsonb language plpgsql stable security definer set search_path='' as $$
declare u uuid:=business_private.require_actor(); admin boolean:=public.xelay_opportunities_is_admin(); begin
 return jsonb_build_object(
 'profiles',coalesce((select jsonb_agg(case when t.owner_id=u or admin then to_jsonb(t) else to_jsonb(t)-'review_note'-'owner_id' end) from business_private.tutors t where status='approved' or owner_id=u or admin),'[]'::jsonb),
 'slots',coalesce((select jsonb_agg(to_jsonb(s)||jsonb_build_object('available',s.starts_at>now() and not exists(select 1 from business_private.bookings b where b.slot_id=s.id and (b.status in ('paid','completion_requested','completed','disputed') or (b.status in ('requested','awaiting_payment') and b.hold_until>now()))))) from business_private.slots s join business_private.tutors t on t.id=s.tutor_id where t.status='approved' or t.owner_id=u or admin),'[]'::jsonb),
 'bookings',coalesce((select jsonb_agg(to_jsonb(b)||jsonb_build_object('status',case when b.status in ('requested','awaiting_payment') and b.hold_until<=now() then 'expired' else b.status end)) from business_private.bookings b join business_private.tutors t on t.id=b.tutor_id where b.student_id=u or t.owner_id=u or admin),'[]'::jsonb),
 'requests',coalesce((select jsonb_agg(to_jsonb(r)) from business_private.package_requests r where r.owner_id=u or admin),'[]'::jsonb),
 'packages',coalesce((select jsonb_agg(to_jsonb(q)||jsonb_build_object('owner_id',r.owner_id)) from business_private.packages q join business_private.package_requests r on r.id=q.request_id where admin or (r.owner_id=u and q.status<>'draft')),'[]'::jsonb),
 'orders',coalesce((select jsonb_agg(to_jsonb(o)) from business_private.package_orders o where o.owner_id=u or admin),'[]'::jsonb));
end $$;

-- Invoked only by a trusted server AFTER verifying provider signature, amount and order binding.
create function business_private.confirm_payment(booking_id uuid,reference text,amount_minor integer) returns jsonb language plpgsql security definer set search_path='' as $$
declare b business_private.bookings%rowtype; begin
 if current_setting('role',true) is distinct from 'service_role' then raise exception 'BUSINESS_SERVICE_REQUIRED' using errcode='42501'; end if;
 if not exists(select 1 from business_private.settings where enabled) then raise exception 'BUSINESS_NOT_ENABLED'; end if;
 if reference is null or length(reference) not between 5 and 200 or reference like 'demo-%' then raise exception 'BUSINESS_INVALID_PAYMENT'; end if;
 select * into b from business_private.bookings where id=booking_id for update;
 if b.id is null or b.price_minor is distinct from amount_minor then raise exception 'BUSINESS_INVALID_PAYMENT'; end if;
 if b.payment_reference=reference then return to_jsonb(b); end if;
 if b.status<>'awaiting_payment' or b.hold_until<=now() or b.starts_at<=now() then raise exception 'BUSINESS_LATE_PAYMENT_REQUIRES_REFUND'; end if;
 update business_private.bookings set status='paid',payment_reference=reference,hold_until=null where id=booking_id returning * into b;
 insert into business_private.audit(action,entity_id) values('booking.payment_confirmed',b.id);
 return to_jsonb(b);
end $$;

revoke all on all functions in schema business_private from public, anon, authenticated, service_role;
grant execute on function business_private.command(jsonb),business_private.workspace() to authenticated;
grant execute on function business_private.confirm_payment(uuid,text,integer) to service_role;
create function public.xelay_business_command(command jsonb) returns jsonb language sql security invoker set search_path='' as $$select business_private.command(command)$$;
create function public.xelay_business_workspace() returns jsonb language sql security invoker set search_path='' as $$select business_private.workspace()$$;
create function public.xelay_business_confirm_payment(booking_id uuid,reference text,amount_minor integer) returns jsonb language sql security invoker set search_path='' as $$select business_private.confirm_payment(booking_id,reference,amount_minor)$$;
revoke all on function public.xelay_business_command(jsonb),public.xelay_business_workspace(),public.xelay_business_confirm_payment(uuid,text,integer) from public,anon,authenticated,service_role;
grant execute on function public.xelay_business_command(jsonb),public.xelay_business_workspace() to authenticated;
grant execute on function public.xelay_business_confirm_payment(uuid,text,integer) to service_role;
commit;
