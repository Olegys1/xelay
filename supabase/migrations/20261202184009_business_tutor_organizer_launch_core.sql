-- Authenticated launch core. Dormant behind business_private.settings.enabled.
-- No demo identities, payments, seeds or production activation are introduced.
begin;
alter table business_private.tutors drop constraint tutors_minutes_check;
alter table business_private.tutors add constraint tutors_minutes_check check(minutes between 15 and 240);
alter table business_private.tutors add column priority text not null default 'any' check(priority in ('any','urgent','planned'));
create table business_private.tutor_offers(
 id uuid primary key default gen_random_uuid(), tutor_id uuid not null references business_private.tutors(id),
 title text not null,subject text not null,description text not null,price_minor integer not null check(price_minor between 5000 and 1000000),minutes integer not null check(minutes between 15 and 240),
 status text not null default 'draft' check(status in ('draft','published','paused')),revision integer not null default 1,
 created_at timestamptz not null default now(),updated_at timestamptz not null default now()
);
create index tutor_offers_tutor on business_private.tutor_offers(tutor_id,status);
alter table business_private.slots add column offer_id uuid references business_private.tutor_offers(id);
alter table business_private.slots add column urgent_request_id uuid;
alter table business_private.slots add column removed boolean not null default false;
alter table business_private.bookings add column offer_id uuid references business_private.tutor_offers(id);
create table business_private.tutor_messages(
 id uuid primary key default gen_random_uuid(),booking_id uuid not null references business_private.bookings(id),author_id uuid not null references auth.users(id),
 body text not null check(length(body) between 1 and 3000),client_request_id text not null,created_at timestamptz not null default now(),unique(author_id,client_request_id)
);
create index tutor_messages_booking on business_private.tutor_messages(booking_id,created_at);
create table business_private.urgent_requests(
 id uuid primary key default gen_random_uuid(),student_id uuid not null references auth.users(id),subject text not null check(length(subject) between 3 and 100),topic text not null check(length(topic) between 5 and 1000),
 budget_minor integer not null check(budget_minor between 5000 and 1000000),starts_at timestamptz not null,minutes integer not null check(minutes between 15 and 240),
 status text not null default 'open' check(status in ('open','matched','cancelled','expired')),booking_id uuid references business_private.bookings(id),created_at timestamptz not null default now()
);
alter table business_private.slots add constraint slots_urgent_request_fk foreign key(urgent_request_id) references business_private.urgent_requests(id);
create index urgent_requests_student on business_private.urgent_requests(student_id,created_at);
create index urgent_requests_open_subject on business_private.urgent_requests(lower(subject),starts_at) where status='open';
create table business_private.urgent_replies(
 id uuid primary key default gen_random_uuid(),request_id uuid not null references business_private.urgent_requests(id),tutor_id uuid not null references business_private.tutors(id),offer_id uuid not null references business_private.tutor_offers(id),
 price_minor integer not null check(price_minor between 5000 and 1000000),message text not null check(length(message) between 5 and 1000),status text not null default 'pending' check(status in ('pending','accepted','declined','withdrawn')),created_at timestamptz not null default now()
);
create unique index urgent_reply_pending on business_private.urgent_replies(request_id,tutor_id) where status='pending';
create index urgent_reply_tutor on business_private.urgent_replies(tutor_id,created_at);
create table business_private.organizer_profiles(
 id uuid primary key default gen_random_uuid(),owner_id uuid not null unique references auth.users(id),status text not null default 'draft' check(status in ('draft','pending','approved','rejected')),
 revision integer not null default 1,data jsonb not null,review_note text not null default ''
);
create table business_private.organizer_events(
 id uuid primary key default gen_random_uuid(),organizer_id uuid not null references business_private.organizer_profiles(id),
 status text not null default 'draft' check(status in ('draft','pending','approved','published','rejected','closed')),revision integer not null default 1,data jsonb not null,
 review_note text not null default '',created_at timestamptz not null default now(),published_at timestamptz,publication_ends_at timestamptz
);
create index organizer_events_owner on business_private.organizer_events(organizer_id,status);
create table business_private.event_registrations(
 id uuid primary key default gen_random_uuid(),event_id uuid not null references business_private.organizer_events(id),organizer_id uuid not null references business_private.organizer_profiles(id),
 student_id uuid not null references auth.users(id),student_name text not null,contact text not null check(length(contact) between 3 and 200),note text not null default '' check(length(note)<=2000),
 status text not null default 'requested' check(status in ('requested','accepted','cancelled')),snapshot jsonb not null,created_at timestamptz not null default now(),updated_at timestamptz not null default now()
);
create unique index event_registrations_active on business_private.event_registrations(event_id,student_id) where status<>'cancelled';
create index event_registrations_student on business_private.event_registrations(student_id,created_at);
create index event_registrations_owner on business_private.event_registrations(organizer_id,status);
create table business_private.event_messages(
 id uuid primary key default gen_random_uuid(),registration_id uuid not null references business_private.event_registrations(id),author_id uuid not null references auth.users(id),author_name text not null,
 body text not null check(length(body) between 1 and 3000),client_request_id text not null,created_at timestamptz not null default now(),unique(author_id,client_request_id)
);
create index event_messages_registration on business_private.event_messages(registration_id,created_at);
do $$ declare t text; begin foreach t in array array['tutor_offers','tutor_messages','urgent_requests','urgent_replies','organizer_profiles','organizer_events','event_registrations','event_messages'] loop
 execute format('alter table business_private.%I enable row level security',t);
 execute format('revoke all on business_private.%I from public,anon,authenticated,service_role',t);
end loop;end $$;

-- Existing records receive a real offer; historical booking conditions remain immutable.
insert into business_private.tutor_offers(tutor_id,title,subject,description,price_minor,minutes,status)
 select id,data->>'subject',data->>'subject',data->>'about',price_minor,minutes,case when status='approved' then 'published' else 'draft' end from business_private.tutors;
update business_private.slots s set offer_id=o.id from business_private.tutor_offers o where o.tutor_id=s.tutor_id;
update business_private.bookings b set offer_id=o.id from business_private.tutor_offers o where o.tutor_id=b.tutor_id;

create function business_private.booking_reserves(b business_private.bookings) returns boolean language sql stable set search_path='' as $$
 select b.status in ('paid','completion_requested','completed','disputed') or (b.status in ('requested','awaiting_payment') and b.hold_until>now() and b.starts_at>now())
$$;
create function business_private.lesson_busy(t uuid,student uuid,start_time timestamptz,end_time timestamptz) returns boolean language sql volatile security definer set search_path='' as $$
 select exists(select 1 from business_private.bookings b where (b.tutor_id=t or b.student_id=student) and b.starts_at<end_time and b.ends_at>start_time and business_private.booking_reserves(b))
$$;
create function business_private.expire_lessons(t uuid) returns void language sql security definer set search_path='' as $$
 -- Caller already owns this tutor's row lock. Do not lock unrelated teachers or requests.
 update business_private.bookings set status='expired',hold_until=null where tutor_id=t and status in ('requested','awaiting_payment') and (hold_until<=now() or starts_at<=now());
$$;
alter function business_private.command(jsonb) rename to command_legacy;
revoke all on function business_private.command_legacy(jsonb) from public,anon,authenticated,service_role;

create function business_private.tutoring_command(c jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
<<cmd>>
declare u uuid:=business_private.require_actor(); admin boolean:=public.xelay_opportunities_is_admin(); action text:=c->>'type';
 p business_private.tutors%rowtype; o business_private.tutor_offers%rowtype;s business_private.slots%rowtype;b business_private.bookings%rowtype;
 r business_private.urgent_requests%rowtype;q business_private.urgent_replies%rowtype;m business_private.tutor_messages%rowtype;
 d jsonb; start_time timestamptz; end_time timestamptz; id uuid; result jsonb; price integer; duration integer;
begin
 if jsonb_typeof(c)<>'object' or octet_length(c::text)>25000 then raise exception 'BUSINESS_INVALID_INPUT';end if;
 -- One student lock and one tutor row serialize all allocation paths, including the legacy RPC alias.
 if action in ('booking.request','urgent.create','urgent.accept','booking.message') then perform pg_advisory_xact_lock(hashtextextended(u::text,0));end if;
 if action='profile.save' then
  d:=c->'profile';select * into p from business_private.tutors where owner_id=u for update;
  if coalesce(p.revision,0) is distinct from (c->>'expectedRevision')::int then raise exception 'BUSINESS_STALE';end if;
  if length(btrim(coalesce(d->>'name',''))) not between 3 and 100 or length(btrim(coalesce(d->>'subject',''))) not between 3 and 100 or length(coalesce(d->>'topics','')) not between 3 and 500 or length(coalesce(d->>'about','')) not between 40 and 2000 or length(coalesce(d->>'languages','')) not between 2 and 100
   or coalesce(d->>'price','') !~ '^[0-9]+$' or (d->>'price')::int not between 50 and 10000 or coalesce(d->>'minutes','') !~ '^[0-9]+$' or (d->>'minutes')::int not between 15 and 240 then raise exception 'BUSINESS_INVALID_PROFILE';end if;
  d:=jsonb_build_object('name',btrim(d->>'name'),'subject',btrim(d->>'subject'),'topics',btrim(d->>'topics'),'about',btrim(d->>'about'),'languages',btrim(d->>'languages'));
  if p.id is null then insert into business_private.tutors(owner_id,data,price_minor,minutes) values(u,d,(c->'profile'->>'price')::int*100,(c->'profile'->>'minutes')::int) returning * into p;
  else update business_private.tutors set data=d,price_minor=(c->'profile'->>'price')::int*100,minutes=(c->'profile'->>'minutes')::int,status='draft',review_note='',revision=revision+1,updated_at=now() where tutors.id=p.id returning * into p;end if;
  id:=p.id;result:=to_jsonb(p);
 elsif action='profile.priority' then
  select * into p from business_private.tutors where tutors.id=(c->>'id')::uuid for update;
  if p.id is null or p.owner_id<>u then raise exception 'BUSINESS_FORBIDDEN';end if;
  if p.revision is distinct from (c->>'expectedRevision')::int then raise exception 'BUSINESS_STALE';end if;
  if coalesce(c->>'priority','') not in ('any','urgent','planned') then raise exception 'BUSINESS_INVALID_INPUT';end if;
  update business_private.tutors set priority=c->>'priority',revision=revision+1 where tutors.id=p.id returning * into p;id:=p.id;result:=to_jsonb(p);
 elsif action='offer.save' then
  d:=c->'offer';select * into p from business_private.tutors where tutors.id=(d->>'tutorId')::uuid for update;
  if p.id is null or p.owner_id<>u then raise exception 'BUSINESS_FORBIDDEN';end if;
  if nullif(d->>'id','') is not null then select * into o from business_private.tutor_offers where tutor_offers.id=(d->>'id')::uuid for update;if o.id is null or o.tutor_id<>p.id then raise exception 'BUSINESS_FORBIDDEN';end if;end if;
  if coalesce(o.revision,0) is distinct from (c->>'expectedRevision')::int then raise exception 'BUSINESS_STALE';end if;
  if length(coalesce(d->>'title',''))>120 or length(coalesce(d->>'subject',''))>100 or length(coalesce(d->>'description',''))>2000 or coalesce(d->>'price','') !~ '^[0-9]+$' or (d->>'price')::int not between 50 and 10000 or coalesce(d->>'minutes','') !~ '^[0-9]+$' or (d->>'minutes')::int not between 15 and 240 then raise exception 'BUSINESS_INVALID_INPUT';end if;
  if o.id is not null and o.minutes<>(d->>'minutes')::int and exists(select 1 from business_private.slots where offer_id=o.id and ends_at>now() and not removed) then raise exception 'BUSINESS_DURATION_HAS_SLOTS';end if;
  if o.id is null then insert into business_private.tutor_offers(tutor_id,title,subject,description,price_minor,minutes) values(p.id,btrim(coalesce(d->>'title','')),btrim(coalesce(d->>'subject','')),btrim(coalesce(d->>'description','')),(d->>'price')::int*100,(d->>'minutes')::int) returning * into o;
  else update business_private.tutor_offers set title=btrim(d->>'title'),subject=btrim(d->>'subject'),description=btrim(d->>'description'),price_minor=(d->>'price')::int*100,minutes=(d->>'minutes')::int,status='draft',revision=revision+1,updated_at=now() where tutor_offers.id=o.id returning * into o;end if;id:=o.id;result:=to_jsonb(o);
 elsif action in ('offer.publish','offer.pause') then
  select * into o from business_private.tutor_offers where tutor_offers.id=(c->>'id')::uuid for update;select * into p from business_private.tutors where tutors.id=o.tutor_id;
  if o.id is null or p.owner_id<>u then raise exception 'BUSINESS_FORBIDDEN';end if;
  if o.revision is distinct from (c->>'expectedRevision')::int then raise exception 'BUSINESS_STALE';end if;
  if action='offer.publish' and (p.status<>'approved' or length(o.title)<5 or length(o.subject)<3 or length(o.description)<40 or o.status='published') then raise exception 'BUSINESS_STATE';end if;
  if action='offer.pause' and o.status<>'published' then raise exception 'BUSINESS_STATE';end if;
  update business_private.tutor_offers set status=case when action='offer.publish' then 'published' else 'paused' end,revision=revision+1,updated_at=now() where tutor_offers.id=o.id returning * into o;id:=o.id;result:=to_jsonb(o);
 elsif action='slot.add' then
  select * into p from business_private.tutors where tutors.id=(c->>'tutorId')::uuid for update;if p.id is null or p.owner_id<>u then raise exception 'BUSINESS_FORBIDDEN';end if;
  select * into o from business_private.tutor_offers where tutor_offers.id=(c->>'offerId')::uuid and tutor_id=p.id and status='published';if o.id is null or p.status<>'approved' then raise exception 'BUSINESS_STATE';end if;
  start_time:=(c->>'startsAt')::timestamptz;end_time:=start_time+make_interval(mins=>o.minutes);
  if start_time is null or start_time<=now() or start_time>now()+interval '180 days' then raise exception 'BUSINESS_INVALID_TIME';end if;
  if exists(select 1 from business_private.slots where tutor_id=p.id and not removed and urgent_request_id is null and starts_at<end_time and ends_at>start_time) or business_private.lesson_busy(p.id,null,start_time,end_time) then raise exception 'BUSINESS_OVERLAP';end if;
  insert into business_private.slots(tutor_id,offer_id,starts_at,ends_at) values(p.id,o.id,start_time,end_time) returning * into s;id:=s.id;result:=to_jsonb(s);
 elsif action='slot.remove' then
  select * into s from business_private.slots where slots.id=(c->>'id')::uuid for update;
  if s.id is null or not exists(select 1 from business_private.tutors where tutors.id=s.tutor_id and owner_id=u) then raise exception 'BUSINESS_FORBIDDEN';end if;
  if business_private.lesson_busy(s.tutor_id,null,s.starts_at,s.ends_at) then raise exception 'BUSINESS_SLOT_UNAVAILABLE';end if;
  update business_private.slots set removed=true where slots.id=s.id;id:=s.id;result:=to_jsonb(s);
 elsif action='booking.request' then
  select * into s from business_private.slots where slots.id=(c->>'slotId')::uuid;
  select * into p from business_private.tutors where tutors.id=s.tutor_id for update;
  select * into s from business_private.slots where slots.id=(c->>'slotId')::uuid for update;
  select * into o from business_private.tutor_offers where tutor_offers.id=s.offer_id;
  if s.id is null or s.removed or s.urgent_request_id is not null or p.status<>'approved' or o.status<>'published' or o.id is null or p.owner_id=u or s.starts_at<=now() then raise exception 'BUSINESS_SLOT_UNAVAILABLE';end if;
  perform business_private.expire_lessons(p.id);if business_private.lesson_busy(p.id,u,s.starts_at,s.ends_at) then raise exception 'BUSINESS_SLOT_UNAVAILABLE';end if;
  insert into business_private.bookings(tutor_id,offer_id,slot_id,student_id,status,topic,starts_at,ends_at,price_minor,commission_bps,snapshot,hold_until)
   values(p.id,o.id,s.id,u,'requested',btrim(coalesce(c->>'topic','')),s.starts_at,s.ends_at,o.price_minor,1500,jsonb_build_object('tutorName',p.data->>'name','subject',o.subject,'offerTitle',o.title,'priceMinor',o.price_minor,'commissionBps',1500),least(now()+interval '10 minutes',s.starts_at)) returning * into b;id:=b.id;result:=to_jsonb(b);
 elsif action='booking.message' then
  select * into b from business_private.bookings where bookings.id=(c->>'id')::uuid for update;select * into p from business_private.tutors where tutors.id=b.tutor_id;
  if b.id is null or (b.student_id<>u and p.owner_id<>u) then raise exception 'BUSINESS_FORBIDDEN';end if;
  if b.status in ('completed','cancelled','expired') or (b.status in ('requested','awaiting_payment') and b.hold_until<=now()) then raise exception 'BUSINESS_STATE';end if;
  if coalesce(c->>'clientRequestId','') !~ '^[a-zA-Z0-9_-]{8,100}$' then raise exception 'BUSINESS_INVALID_INPUT';end if;
  select * into m from business_private.tutor_messages where author_id=u and client_request_id=c->>'clientRequestId';
  if m.id is not null then if m.booking_id<>b.id or m.body<>btrim(c->>'body') then raise exception 'BUSINESS_STALE';end if;return to_jsonb(m);end if;
  insert into business_private.tutor_messages(booking_id,author_id,body,client_request_id) values(b.id,u,btrim(coalesce(c->>'body','')),c->>'clientRequestId') returning * into m;id:=m.id;result:=to_jsonb(m);
 elsif action='urgent.create' then
  start_time:=(c->>'startsAt')::timestamptz;duration:=(c->>'minutes')::int;price:=(c->>'budget')::int*100;
  if start_time is null or start_time<=now() or start_time>now()+interval '24 hours' or coalesce(c->>'minutes','') !~ '^[0-9]+$' or duration not between 15 and 240 or coalesce(c->>'budget','') !~ '^[0-9]+$' or price not between 5000 and 1000000 then raise exception 'BUSINESS_INVALID_INPUT';end if;
  if business_private.lesson_busy(null,u,start_time,start_time+make_interval(mins=>duration)) then raise exception 'BUSINESS_SLOT_UNAVAILABLE';end if;
  if exists(select 1 from business_private.urgent_requests where student_id=u and status='open' and starts_at=start_time and lower(subject)=lower(btrim(c->>'subject'))) then raise exception 'BUSINESS_STATE';end if;
  insert into business_private.urgent_requests(student_id,subject,topic,budget_minor,starts_at,minutes) values(u,btrim(coalesce(c->>'subject','')),btrim(coalesce(c->>'topic','')),price,start_time,duration) returning * into r;id:=r.id;result:=to_jsonb(r);
 elsif action in ('urgent.cancel','urgent.reply','urgent.withdraw','urgent.accept') then
  if action in ('urgent.withdraw','urgent.accept') then select * into q from business_private.urgent_replies where urgent_replies.id=(c->>'id')::uuid;id:=q.request_id;
  else id:=coalesce(nullif(c->>'requestId',''),c->>'id')::uuid;end if;
  select * into r from business_private.urgent_requests where urgent_requests.id=cmd.id for update;
  if r.id is null or r.status<>'open' or r.starts_at<=now() then raise exception 'BUSINESS_STATE';end if;
  if action='urgent.cancel' then
   if r.student_id<>u then raise exception 'BUSINESS_FORBIDDEN';end if;update business_private.urgent_requests set status='cancelled' where urgent_requests.id=r.id;
   update business_private.urgent_replies set status='declined' where request_id=r.id and status='pending';result:=to_jsonb(r);
  elsif action='urgent.reply' then
   select * into o from business_private.tutor_offers where tutor_offers.id=(c->>'offerId')::uuid;select * into p from business_private.tutors where tutors.id=o.tutor_id for update;
   if p.id is null or p.owner_id<>u or p.status<>'approved' or o.status<>'published' or r.student_id=u or lower(o.subject)<>lower(r.subject) then raise exception 'BUSINESS_FORBIDDEN';end if;
   if business_private.lesson_busy(p.id,null,r.starts_at,r.starts_at+make_interval(mins=>r.minutes)) then raise exception 'BUSINESS_SLOT_UNAVAILABLE';end if;
   if coalesce(c->>'price','') !~ '^[0-9]+$' or (c->>'price')::int*100 not between 5000 and r.budget_minor then raise exception 'BUSINESS_INVALID_INPUT';end if;
   insert into business_private.urgent_replies(request_id,tutor_id,offer_id,price_minor,message) values(r.id,p.id,o.id,(c->>'price')::int*100,btrim(coalesce(c->>'message',''))) returning * into q;id:=q.id;result:=to_jsonb(q);
  else
   select * into q from business_private.urgent_replies where urgent_replies.id=(c->>'id')::uuid for update;select * into p from business_private.tutors where tutors.id=q.tutor_id for update;
   if q.id is null or q.status<>'pending' then raise exception 'BUSINESS_STATE';end if;
   if action='urgent.withdraw' then if p.owner_id<>u then raise exception 'BUSINESS_FORBIDDEN';end if;update business_private.urgent_replies set status='withdrawn' where urgent_replies.id=q.id;id:=q.id;result:=to_jsonb(q);
   else
    if r.student_id<>u or p.owner_id=u then raise exception 'BUSINESS_FORBIDDEN';end if;
    select * into o from business_private.tutor_offers where tutor_offers.id=q.offer_id;
    if p.status<>'approved' or o.status<>'published' or lower(o.subject)<>lower(r.subject) then raise exception 'BUSINESS_STATE';end if;
    perform business_private.expire_lessons(p.id);start_time:=r.starts_at;end_time:=r.starts_at+make_interval(mins=>r.minutes);
    if business_private.lesson_busy(p.id,u,start_time,end_time) then raise exception 'BUSINESS_SLOT_UNAVAILABLE';end if;
    select * into s from business_private.slots where tutor_id=p.id and offer_id=o.id and starts_at=start_time and ends_at=end_time and urgent_request_id is null and not removed limit 1;
    if s.id is null then insert into business_private.slots(tutor_id,offer_id,starts_at,ends_at,urgent_request_id) values(p.id,o.id,start_time,end_time,r.id) returning * into s;end if;
    insert into business_private.bookings(tutor_id,offer_id,slot_id,student_id,status,topic,starts_at,ends_at,price_minor,commission_bps,snapshot,hold_until)
     values(p.id,o.id,s.id,u,'awaiting_payment',r.topic,start_time,end_time,q.price_minor,1500,jsonb_build_object('tutorName',p.data->>'name','subject',r.subject,'offerTitle',o.title,'priceMinor',q.price_minor,'commissionBps',1500),least(now()+interval '10 minutes',start_time)) returning * into b;
    update business_private.urgent_requests set status='matched',booking_id=b.id where urgent_requests.id=r.id;
    update business_private.urgent_replies set status=case when urgent_replies.id=q.id then 'accepted' else 'declined' end where request_id=r.id and status='pending';id:=b.id;result:=to_jsonb(b);
   end if;
  end if;
 elsif action in ('profile.submit','profile.review','booking.confirm','booking.complete','booking.accept','booking.cancel','booking.dispute','booking.resolve','booking.review') then return business_private.command_legacy(c);
 else raise exception 'BUSINESS_UNKNOWN_ACTION';end if;
 insert into business_private.audit(actor_id,action,entity_id) values(u,action,id);return result;
end $$;

create function business_private.command(c jsonb) returns jsonb language plpgsql security definer set search_path='' as $$ begin
 if c->>'type' like 'package.%' then return business_private.command_legacy(c);end if;return business_private.tutoring_command(c);
end $$;

create function business_private.organizer_event_valid(d jsonb) returns boolean language sql stable set search_path='' as $$
 select length(btrim(coalesce(d->>'title',''))) between 5 and 180 and length(btrim(coalesce(d->>'description',''))) between 30 and 10000
 and (d->>'startsAt')::timestamptz>now() and (d->>'endsAt')::timestamptz>(d->>'startsAt')::timestamptz and (d->>'registrationEndsAt')::timestamptz>now() and (d->>'registrationEndsAt')::timestamptz<=(d->>'startsAt')::timestamptz
 and length(btrim(coalesce(d->>'place',''))) between 4 and 1000 and length(coalesce(d->>'cover',''))>0
$$;
create function business_private.organizer_command(c jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
<<cmd>>
declare u uuid:=business_private.require_actor();admin boolean:=public.xelay_opportunities_is_admin();action text:=c->>'type';
 p business_private.organizer_profiles%rowtype;e business_private.organizer_events%rowtype;r business_private.event_registrations%rowtype;m business_private.event_messages%rowtype;
 d jsonb;result jsonb;id uuid;person_name text;
begin
 if jsonb_typeof(c)<>'object' or octet_length(c::text)>2200000 then raise exception 'BUSINESS_INVALID_INPUT';end if;
 if action='profile.save' then
  d:=c->'profile';select * into p from business_private.organizer_profiles where owner_id=u for update;
  if coalesce(p.revision,0) is distinct from (c->>'revision')::int then raise exception 'BUSINESS_STALE';end if;
  if p.id is not null and nullif(d->>'id','')::uuid is distinct from p.id then raise exception 'BUSINESS_FORBIDDEN';end if;
  if length(btrim(coalesce(d->>'name',''))) not between 1 and 120 or length(coalesce(d->>'about',''))>3000 or length(coalesce(d->>'contact',''))>200 or length(coalesce(d->>'website',''))>300 or coalesce(d->>'website','')<>'' and d->>'website' !~ '^https://' then raise exception 'BUSINESS_INVALID_PROFILE';end if;
  d:=jsonb_build_object('name',btrim(d->>'name'),'about',btrim(coalesce(d->>'about','')),'contact',btrim(coalesce(d->>'contact','')),'website',btrim(coalesce(d->>'website','')));
  if p.id is null then insert into business_private.organizer_profiles(owner_id,data) values(u,d) returning * into p;
  else update business_private.organizer_profiles set data=d,status='draft',review_note='',revision=revision+1 where organizer_profiles.id=p.id returning * into p;end if;id:=p.id;result:=to_jsonb(p);
 elsif action in ('profile.submit','profile.review') then
  select * into p from business_private.organizer_profiles where organizer_profiles.id=(c->>'id')::uuid for update;
  if p.id is null or (action='profile.submit' and p.owner_id<>u) or (action='profile.review' and not admin) then raise exception 'BUSINESS_FORBIDDEN';end if;
  if p.revision is distinct from (c->>'revision')::int then raise exception 'BUSINESS_STALE';end if;
  if action='profile.submit' then
   if p.status not in ('draft','rejected') or length(p.data->>'name')<3 or length(p.data->>'about')<30 or length(p.data->>'contact')<5 then raise exception 'BUSINESS_STATE';end if;
   update business_private.organizer_profiles set status='pending',review_note='',revision=revision+1 where organizer_profiles.id=p.id returning * into p;
  else
   if p.status<>'pending' or jsonb_typeof(c->'approved') is distinct from 'boolean' or (not (c->>'approved')::boolean and length(btrim(coalesce(c->>'note','')))<5) then raise exception 'BUSINESS_STATE';end if;
   update business_private.organizer_profiles set status=case when (c->>'approved')::boolean then 'approved' else 'rejected' end,review_note=left(coalesce(c->>'note',''),2000),revision=revision+1 where organizer_profiles.id=p.id returning * into p;
  end if;id:=p.id;result:=to_jsonb(p);
 elsif action='event.save' then
  d:=c->'event';select * into p from business_private.organizer_profiles where organizer_profiles.id=(d->>'organizerId')::uuid for update;
  if p.id is null or p.owner_id<>u then raise exception 'BUSINESS_FORBIDDEN';end if;
  if nullif(d->>'id','') is not null then select * into e from business_private.organizer_events where organizer_events.id=(d->>'id')::uuid for update;if e.id is null or e.organizer_id<>p.id then raise exception 'BUSINESS_FORBIDDEN';end if;end if;
  if coalesce(e.revision,0) is distinct from (c->>'revision')::int then raise exception 'BUSINESS_STALE';end if;
  if length(coalesce(d->>'title',''))>180 or length(coalesce(d->>'description',''))>10000 or length(coalesce(d->>'place',''))>1000 or coalesce(d->>'category','') not in ('career','education','culture','community') or coalesce(d->>'format','') not in ('offline','online')
   or coalesce(d->>'capacity','') !~ '^[0-9]+$' or (d->>'capacity')::int not between 1 and 10000 or coalesce(d->>'price','') !~ '^[0-9]+([.][0-9]{1,2})?$' or (d->>'price')::numeric not between 0 and 100000
   or length(coalesce(d->>'cover',''))>2100000 or (coalesce(d->>'cover','')<>'' and d->>'cover' !~ '^data:image/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$') then raise exception 'BUSINESS_INVALID_INPUT';end if;
  if (d->>'capacity')::int<(select count(*) from business_private.event_registrations where event_id=e.id and status='accepted') then raise exception 'BUSINESS_CAPACITY';end if;
  d:=jsonb_build_object('title',btrim(coalesce(d->>'title','')),'description',btrim(coalesce(d->>'description','')),'category',d->>'category','startsAt',(d->>'startsAt')::timestamptz,'endsAt',(d->>'endsAt')::timestamptz,'registrationEndsAt',(d->>'registrationEndsAt')::timestamptz,'format',d->>'format','place',btrim(coalesce(d->>'place','')),'capacity',(d->>'capacity')::int,'price',(d->>'price')::numeric,'cover',coalesce(d->>'cover',''));
  if e.id is null then insert into business_private.organizer_events(organizer_id,data) values(p.id,d) returning * into e;
  else update business_private.organizer_events set data=d,status='draft',review_note='',revision=revision+1,publication_ends_at=null where organizer_events.id=e.id returning * into e;end if;id:=e.id;result:=to_jsonb(e);
 elsif action in ('event.submit','event.review','event.publish','event.close','event.delete') then
  select * into e from business_private.organizer_events where organizer_events.id=(c->>'id')::uuid;
  select * into p from business_private.organizer_profiles where organizer_profiles.id=e.organizer_id for update;
  select * into e from business_private.organizer_events where organizer_events.id=(c->>'id')::uuid for update;
  if e.id is null or (action='event.review' and not admin) or (action<>'event.review' and p.owner_id<>u) then raise exception 'BUSINESS_FORBIDDEN';end if;
  if e.revision is distinct from (c->>'revision')::int then raise exception 'BUSINESS_STALE';end if;
  if action in ('event.submit','event.publish') and p.status<>'approved' then raise exception 'BUSINESS_STATE';end if;
  if action in ('event.submit','event.publish') or (action='event.review' and (c->>'approved')::boolean) then if not coalesce(business_private.organizer_event_valid(e.data),false) then raise exception 'BUSINESS_INVALID_EVENT';end if;end if;
  if action='event.submit' then if e.status not in ('draft','rejected') then raise exception 'BUSINESS_STATE';end if;e.status:='pending';
  elsif action='event.review' then if e.status<>'pending' or jsonb_typeof(c->'approved') is distinct from 'boolean' or (not (c->>'approved')::boolean and length(btrim(coalesce(c->>'note','')))<5) then raise exception 'BUSINESS_STATE';end if;e.status:=case when (c->>'approved')::boolean then 'approved' else 'rejected' end;e.review_note:=left(coalesce(c->>'note',''),2000);
  elsif action='event.publish' then if e.status<>'approved' then raise exception 'BUSINESS_STATE';end if;e.status:='published';e.published_at:=now();e.publication_ends_at:=least(now()+interval '30 days',(e.data->>'endsAt')::timestamptz);
  elsif action='event.close' then if e.status<>'published' then raise exception 'BUSINESS_STATE';end if;e.status:='closed';
  elsif action='event.delete' then if e.status not in ('draft','rejected') or exists(select 1 from business_private.event_registrations where event_id=e.id) then raise exception 'BUSINESS_STATE';end if;delete from business_private.organizer_events where organizer_events.id=e.id;end if;
  if action<>'event.delete' then update business_private.organizer_events set status=e.status,review_note=e.review_note,revision=revision+1,published_at=e.published_at,publication_ends_at=e.publication_ends_at where organizer_events.id=e.id returning * into e;end if;id:=e.id;result:=to_jsonb(e);
 elsif action='registration.request' then
  select * into e from business_private.organizer_events where organizer_events.id=(c->>'eventId')::uuid for update;select * into p from business_private.organizer_profiles where organizer_profiles.id=e.organizer_id;
  if e.id is null or p.owner_id=u or p.status<>'approved' or e.status<>'published' or e.publication_ends_at<=now() or (e.data->>'registrationEndsAt')::timestamptz<=now() then raise exception 'BUSINESS_STATE';end if;
  if (select count(*) from business_private.event_registrations where event_id=e.id and status='accepted')>=(e.data->>'capacity')::int then raise exception 'BUSINESS_CAPACITY';end if;
  select coalesce(nullif(full_name,''),'Студент') into person_name from public.profiles where profiles.id=u;
  insert into business_private.event_registrations(event_id,organizer_id,student_id,student_name,contact,note,snapshot) values(e.id,p.id,u,coalesce(person_name,'Студент'),btrim(coalesce(c->>'contact','')),btrim(coalesce(c->>'note','')),e.data||jsonb_build_object('revision',e.revision)) returning * into r;id:=r.id;result:=to_jsonb(r);
 elsif action in ('registration.accept','registration.cancel','message.send') then
  id:=case when action='message.send' then (c->>'registrationId')::uuid else (c->>'id')::uuid end;
  select * into r from business_private.event_registrations where event_registrations.id=cmd.id;select * into e from business_private.organizer_events where organizer_events.id=r.event_id for update;
  select * into r from business_private.event_registrations where event_registrations.id=cmd.id for update;select * into p from business_private.organizer_profiles where organizer_profiles.id=r.organizer_id;
  if r.id is null or (r.student_id<>u and p.owner_id<>u) then raise exception 'BUSINESS_FORBIDDEN';end if;
  if action='registration.accept' then
   if p.owner_id<>u or r.status<>'requested' or e.status<>'published' or (e.data->>'endsAt')::timestamptz<=now() then raise exception 'BUSINESS_STATE';end if;
   if (select count(*) from business_private.event_registrations where event_id=e.id and status='accepted')>=(e.data->>'capacity')::int then raise exception 'BUSINESS_CAPACITY';end if;
   update business_private.event_registrations set status='accepted',updated_at=now() where event_registrations.id=r.id returning * into r;result:=to_jsonb(r);
  elsif action='registration.cancel' then if r.status='cancelled' then raise exception 'BUSINESS_STATE';end if;update business_private.event_registrations set status='cancelled',updated_at=now() where event_registrations.id=r.id returning * into r;result:=to_jsonb(r);
  else
   if r.status='cancelled' then raise exception 'BUSINESS_STATE';end if;
   if coalesce(c->>'clientRequestId','') !~ '^[a-zA-Z0-9_-]{8,100}$' then raise exception 'BUSINESS_INVALID_INPUT';end if;
   select * into m from business_private.event_messages where author_id=u and client_request_id=c->>'clientRequestId';
   if m.id is not null then if m.registration_id<>r.id or m.body<>btrim(c->>'body') then raise exception 'BUSINESS_STALE';end if;return to_jsonb(m);end if;
   person_name:=case when p.owner_id=u then p.data->>'name' else r.student_name end;
   insert into business_private.event_messages(registration_id,author_id,author_name,body,client_request_id) values(r.id,u,person_name,btrim(coalesce(c->>'body','')),c->>'clientRequestId') returning * into m;
   update business_private.event_registrations set updated_at=now() where event_registrations.id=r.id;id:=m.id;result:=to_jsonb(m);
  end if;
 else raise exception 'BUSINESS_UNKNOWN_ACTION';end if;
 insert into business_private.audit(actor_id,action,entity_id) values(u,'organizer.'||action,id);return result;
end $$;

create function business_private.tutoring_workspace() returns jsonb language plpgsql stable security definer set search_path='' as $$
declare u uuid:=business_private.require_actor();admin boolean:=public.xelay_opportunities_is_admin();begin
 return jsonb_build_object('version',1,'audit','[]'::jsonb,
 'profiles',coalesce((select jsonb_agg(t.data||jsonb_build_object('id',t.id,'ownerId',case when t.owner_id=u or admin then t.owner_id::text else '' end,'price',t.price_minor/100.0,'minutes',t.minutes,'revision',t.revision,'review',t.status,'reviewNote',case when t.owner_id=u or admin then t.review_note else '' end,'priority',t.priority)) from business_private.tutors t where t.status='approved' or t.owner_id=u or admin or exists(select 1 from business_private.bookings b where b.tutor_id=t.id and b.student_id=u)),'[]'::jsonb),
 'offers',coalesce((select jsonb_agg(jsonb_build_object('id',o.id,'tutorId',o.tutor_id,'title',o.title,'subject',o.subject,'description',o.description,'price',o.price_minor/100.0,'minutes',o.minutes,'status',o.status,'revision',o.revision,'createdAt',o.created_at,'updatedAt',o.updated_at)) from business_private.tutor_offers o join business_private.tutors t on t.id=o.tutor_id where t.owner_id=u or admin or (t.status='approved' and o.status='published') or exists(select 1 from business_private.bookings b where b.offer_id=o.id and b.student_id=u)),'[]'::jsonb),
 'slots',coalesce((select jsonb_agg(jsonb_build_object('id',s.id,'tutorId',s.tutor_id,'offerId',s.offer_id,'startsAt',s.starts_at,'endsAt',s.ends_at,'urgentRequestId',s.urgent_request_id,'reserved',business_private.lesson_busy(s.tutor_id,null,s.starts_at,s.ends_at))) from business_private.slots s join business_private.tutors t on t.id=s.tutor_id join business_private.tutor_offers o on o.id=s.offer_id where not s.removed and (t.owner_id=u or admin or (s.urgent_request_id is null and t.status='approved' and o.status='published' and not business_private.lesson_busy(s.tutor_id,null,s.starts_at,s.ends_at)))),'[]'::jsonb),
 'bookings',coalesce((select jsonb_agg(jsonb_build_object('id',b.id,'tutorId',b.tutor_id,'studentId',b.student_id,'slotId',b.slot_id,'offerId',b.offer_id,'offerTitle',coalesce(b.snapshot->>'offerTitle',b.snapshot->>'subject'),'topic',b.topic,'startsAt',b.starts_at,'endsAt',b.ends_at,'status',case when b.status in ('requested','awaiting_payment') and (b.hold_until<=now() or b.starts_at<=now()) then 'expired' else b.status end,'price',b.price_minor/100.0,'commissionBps',b.commission_bps,'tutorName',b.snapshot->>'tutorName','subject',b.snapshot->>'subject','holdUntil',b.hold_until,'paymentReference',b.payment_reference,'createdAt',b.created_at,'review',b.review,'note',b.note)) from business_private.bookings b join business_private.tutors t on t.id=b.tutor_id where b.student_id=u or t.owner_id=u or admin),'[]'::jsonb),
 'messages',coalesce((select jsonb_agg(jsonb_build_object('id',m.id,'bookingId',m.booking_id,'authorId',m.author_id,'authorRole',case when m.author_id=b.student_id then 'student' else 'tutor' end,'body',m.body,'createdAt',m.created_at)) from business_private.tutor_messages m join business_private.bookings b on b.id=m.booking_id join business_private.tutors t on t.id=b.tutor_id where b.student_id=u or t.owner_id=u or admin),'[]'::jsonb),
 'urgentRequests',coalesce((select jsonb_agg(jsonb_build_object('id',r.id,'studentId',r.student_id,'subject',r.subject,'topic',r.topic,'budget',r.budget_minor/100.0,'startsAt',r.starts_at,'minutes',r.minutes,'status',case when r.status='open' and r.starts_at<=now() then 'expired' else r.status end,'bookingId',r.booking_id,'createdAt',r.created_at)) from business_private.urgent_requests r where r.student_id=u or admin or exists(select 1 from business_private.urgent_replies q join business_private.tutors t on t.id=q.tutor_id where q.request_id=r.id and t.owner_id=u) or (r.status='open' and r.starts_at>now() and exists(select 1 from business_private.tutor_offers o join business_private.tutors t on t.id=o.tutor_id where t.owner_id=u and t.status='approved' and o.status='published' and lower(o.subject)=lower(r.subject)))),'[]'::jsonb),
 'urgentReplies',coalesce((select jsonb_agg(jsonb_build_object('id',q.id,'requestId',q.request_id,'tutorId',q.tutor_id,'offerId',q.offer_id,'price',q.price_minor/100.0,'message',q.message,'status',q.status,'createdAt',q.created_at)) from business_private.urgent_replies q join business_private.urgent_requests r on r.id=q.request_id join business_private.tutors t on t.id=q.tutor_id where r.student_id=u or t.owner_id=u or admin),'[]'::jsonb));
end $$;

create function business_private.organizer_workspace() returns jsonb language plpgsql stable security definer set search_path='' as $$
declare u uuid:=business_private.require_actor();admin boolean:=public.xelay_opportunities_is_admin();begin
 return jsonb_build_object('version',1,'audit','[]'::jsonb,
 'profiles',coalesce((select jsonb_agg(p.data||jsonb_build_object('id',p.id,'ownerId',case when p.owner_id=u or admin then p.owner_id::text else '' end,'contact',case when p.owner_id=u or admin then p.data->>'contact' else '' end,'status',p.status,'reviewNote',case when p.owner_id=u or admin then p.review_note else '' end,'revision',p.revision)) from business_private.organizer_profiles p where p.owner_id=u or p.status='approved' or admin or exists(select 1 from business_private.event_registrations r where r.organizer_id=p.id and r.student_id=u)),'[]'::jsonb),
 'events',coalesce((select jsonb_agg(e.data||jsonb_build_object('id',e.id,'organizerId',e.organizer_id,'status',e.status,'reviewNote',case when p.owner_id=u or admin then e.review_note else '' end,'revision',e.revision,'createdAt',e.created_at,'publishedAt',coalesce(e.published_at::text,''),'publicationEndsAt',coalesce(e.publication_ends_at::text,''))) from business_private.organizer_events e join business_private.organizer_profiles p on p.id=e.organizer_id where p.owner_id=u or admin or (p.status='approved' and e.status='published' and e.publication_ends_at>now() and (e.data->>'registrationEndsAt')::timestamptz>now()) or exists(select 1 from business_private.event_registrations r where r.event_id=e.id and r.student_id=u)),'[]'::jsonb),
 'registrations',coalesce((select jsonb_agg(jsonb_build_object('id',r.id,'eventId',r.event_id,'organizerId',r.organizer_id,'studentId',r.student_id,'studentName',r.student_name,'contact',r.contact,'note',r.note,'status',r.status,'snapshot',r.snapshot,'createdAt',r.created_at,'updatedAt',r.updated_at,'messages',coalesce((select jsonb_agg(jsonb_build_object('id',m.id,'clientRequestId',m.client_request_id,'authorId',m.author_id,'authorName',m.author_name,'body',m.body,'createdAt',m.created_at) order by m.created_at) from business_private.event_messages m where m.registration_id=r.id),'[]'::jsonb))) from business_private.event_registrations r join business_private.organizer_profiles p on p.id=r.organizer_id where r.student_id=u or p.owner_id=u or admin),'[]'::jsonb));
end $$;

revoke all on function business_private.booking_reserves(business_private.bookings),business_private.lesson_busy(uuid,uuid,timestamptz,timestamptz),business_private.expire_lessons(uuid),business_private.organizer_event_valid(jsonb) from public,anon,authenticated,service_role;
revoke all on function business_private.tutoring_command(jsonb),business_private.organizer_command(jsonb),business_private.tutoring_workspace(),business_private.organizer_workspace(),business_private.command(jsonb) from public,anon,authenticated,service_role;
grant execute on function business_private.tutoring_command(jsonb),business_private.organizer_command(jsonb),business_private.tutoring_workspace(),business_private.organizer_workspace(),business_private.command(jsonb) to authenticated;
create function public.xelay_tutoring_command(command jsonb) returns jsonb language sql security invoker set search_path='' as $$select business_private.tutoring_command(command)$$;
create function public.xelay_organizer_command(command jsonb) returns jsonb language sql security invoker set search_path='' as $$select business_private.organizer_command(command)$$;
create function public.xelay_tutoring_workspace() returns jsonb language sql security invoker set search_path='' as $$select business_private.tutoring_workspace()$$;
create function public.xelay_organizer_workspace() returns jsonb language sql security invoker set search_path='' as $$select business_private.organizer_workspace()$$;
revoke all on function public.xelay_tutoring_command(jsonb),public.xelay_organizer_command(jsonb),public.xelay_tutoring_workspace(),public.xelay_organizer_workspace() from public,anon,authenticated,service_role;
grant execute on function public.xelay_tutoring_command(jsonb),public.xelay_organizer_command(jsonb),public.xelay_tutoring_workspace(),public.xelay_organizer_workspace() to authenticated;
-- The billing extension may have been installed before the optional runtime module.
do $$ begin
 if to_regprocedure('business_private.install_business_quota_triggers()') is not null then perform business_private.install_business_quota_triggers();end if;
end $$;
commit;
