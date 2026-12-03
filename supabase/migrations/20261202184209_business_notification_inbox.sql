-- Dormant business notification inbox. Apply locally first; no external provider deliveries.
begin;
create table business_private.notification_events (
 id bigint generated always as identity primary key,
 event_key text not null unique check(length(event_key) between 1 and 300),
 category text not null check(category in ('applications','messages','bookings','urgent','moderation','promotion','billing','access')),
 source_kind text not null, source_id uuid not null, revision text not null check(length(revision) between 1 and 300),
 group_key text check(length(group_key)<=300), title text not null check(length(title)<=160), body text not null check(length(body)<=500),
 target jsonb not null check(jsonb_typeof(target)='object' and octet_length(target::text)<=2000),
 needs_action boolean not null default false, critical boolean not null default false, created_at timestamptz not null default clock_timestamp()
);
create table business_private.notification_receipts (
 recipient_id uuid not null references auth.users(id) on delete cascade,
 event_id bigint not null references business_private.notification_events(id) on delete cascade,
 delivered_at timestamptz not null default clock_timestamp(), read_at timestamptz,
 primary key(recipient_id,event_id)
);
create index business_notifications_unread on business_private.notification_receipts(recipient_id,event_id desc) where read_at is null;
create index business_notifications_event_receipts on business_private.notification_receipts(event_id);
create index business_notifications_created on business_private.notification_events(created_at,id);
create table business_private.notification_preferences (
 user_id uuid primary key references auth.users(id) on delete cascade,
 disabled_categories text[] not null default '{}', updated_at timestamptz not null default now(),
 check(disabled_categories <@ array['applications','messages','bookings','urgent','moderation','promotion','billing']::text[])
);
-- Reserved transactional delivery outbox. No external channel rows are inserted by this release.
create table business_private.notification_outbox (
 id bigint generated always as identity primary key, event_id bigint not null references business_private.notification_events(id) on delete cascade,
 recipient_id uuid not null references auth.users(id) on delete cascade,
 channel text not null check(channel in ('email','push')), status text not null default 'queued' check(status in ('queued','processing','delivered','failed','cancelled')),
 attempts integer not null default 0 check(attempts between 0 and 10), available_at timestamptz not null default now(),
 provider_reference text, last_error_code text, unique(event_id,recipient_id,channel)
);
create index business_notification_delivery_queue on business_private.notification_outbox(available_at,id) where status='queued';
create index business_notification_delivery_recipient on business_private.notification_outbox(recipient_id);
create table business_private.notification_rate (
 user_id uuid not null references auth.users(id) on delete cascade, operation text not null,
 bucket timestamptz not null, calls integer not null default 1, primary key(user_id,operation)
);
do $$declare t text; begin
 foreach t in array array['notification_events','notification_receipts','notification_preferences','notification_outbox','notification_rate'] loop
  execute format('alter table business_private.%I enable row level security',t);
  execute format('revoke all on business_private.%I from public,anon,authenticated,service_role',t);
 end loop;
end$$;

create function business_private.notification_company_access(c uuid,u uuid,recruiting boolean default false) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.opportunities_companies x where x.id=c and (x.owner_id=u or exists(
  select 1 from public.opportunities_members m where m.company_id=c and m.user_id=u and m.status='accepted' and (not recruiting or m.role in ('owner','recruiter')))))
$$;
create function business_private.notification_company_recipients(c uuid,recruiting boolean default false) returns uuid[]
language sql stable security definer set search_path='' as $$
 select coalesce(array_agg(distinct u),'{}'::uuid[]) from (
  select owner_id u from public.opportunities_companies where id=c union all
  select user_id from public.opportunities_members where company_id=c and status='accepted' and (not recruiting or role in ('owner','recruiter'))
 ) x
$$;
create function business_private.notification_admins() returns uuid[] language sql stable security definer set search_path='' as $$
 select coalesce(array_agg(distinct user_id),'{}'::uuid[]) from public.user_roles where role='ADMIN'
$$;

create function business_private.notification_urgent_eligible(i uuid,u uuid) returns boolean language plpgsql stable security definer set search_path='' as $$
begin
 if to_regclass('business_private.urgent_requests') is null then return false;end if;
 return exists(select 1 from business_private.urgent_requests r join business_private.tutor_offers o on lower(o.subject)=lower(r.subject) join business_private.tutors t on t.id=o.tutor_id
 where r.id=i and r.status='open' and r.starts_at>now() and r.student_id<>u and t.owner_id=u and t.status='approved' and o.status='published'
 and not business_private.lesson_busy(t.id,null,r.starts_at,r.starts_at+make_interval(mins=>r.minutes)));
end$$;

create function business_private.notification_can_read(k text,i uuid,u uuid) returns boolean
language plpgsql stable security definer set search_path='' as $$
declare admin boolean:=u=auth.uid() and public.xelay_opportunities_is_admin(); begin
 if u is null then return false; end if;
 if k='application' then return exists(select 1 from public.opportunities_applications a where a.id=i and (a.student_id=u or business_private.notification_company_access(a.company_id,u,true)));
 elsif k='company' then return business_private.notification_company_access(i,u) or admin;
 elsif k='offer' then return exists(select 1 from public.opportunities_items o where o.id=i and (business_private.notification_company_access(o.company_id,u) or admin));
 elsif k='membership' then return exists(select 1 from public.opportunities_members m where m.id=i and (m.user_id=u or business_private.notification_company_access(m.company_id,u)));
 elsif k='tutor' then return exists(select 1 from business_private.tutors t where t.id=i and (t.owner_id=u or admin));
 elsif k='booking' then return exists(select 1 from business_private.bookings b join business_private.tutors t on t.id=b.tutor_id where b.id=i and (b.student_id=u or t.owner_id=u));
 elsif k='booking_review' then return admin and exists(select 1 from business_private.bookings b where b.id=i and b.status='disputed');
 elsif k='package_request' then return exists(select 1 from business_private.package_requests r where r.id=i and (r.owner_id=u or admin));
 elsif k='package' then return exists(select 1 from business_private.packages p join business_private.package_requests r on r.id=p.request_id where p.id=i and (admin or r.owner_id=u and p.status<>'draft'));
 elsif k='package_order' then return exists(select 1 from business_private.package_orders o where o.id=i and (o.owner_id=u or admin));
 elsif k='plan_order' and to_regclass('business_private.plan_orders') is not null then
  return exists(select 1 from business_private.plan_orders o where o.id=i and (o.owner_id=u or exists(select 1 from public.opportunities_companies c where c.id=o.company_id and (c.owner_id=u or exists(select 1 from public.opportunities_members m where m.company_id=c.id and m.user_id=u and m.status='accepted' and m.role='owner'))) or admin));
 elsif k='organizer' and to_regclass('business_private.organizer_profiles') is not null then
  return exists(select 1 from business_private.organizer_profiles p where p.id=i and (p.owner_id=u or admin));
 elsif k='event' and to_regclass('business_private.organizer_events') is not null then
  return exists(select 1 from business_private.organizer_events e join business_private.organizer_profiles p on p.id=e.organizer_id where e.id=i and (p.owner_id=u or admin));
 elsif k='registration' and to_regclass('business_private.event_registrations') is not null then
  return exists(select 1 from business_private.event_registrations r join business_private.organizer_profiles p on p.id=r.organizer_id where r.id=i and (p.owner_id=u or r.student_id=u));
 elsif k='urgent_request' and to_regclass('business_private.urgent_requests') is not null then
  return exists(select 1 from business_private.urgent_requests r where r.id=i and (r.student_id=u or business_private.notification_urgent_eligible(i,u) or exists(select 1 from business_private.urgent_replies x join business_private.tutors t on t.id=x.tutor_id where x.request_id=r.id and t.owner_id=u)));
 elsif k='urgent_reply' and to_regclass('business_private.urgent_replies') is not null then
  return exists(select 1 from business_private.urgent_replies x join business_private.urgent_requests r on r.id=x.request_id join business_private.tutors t on t.id=x.tutor_id where x.id=i and (r.student_id=u or t.owner_id=u));
 elsif k='candidate_invite' and to_regclass('business_private.candidate_invites') is not null then
  return exists(select 1 from business_private.candidate_invites x where x.id=i and (x.student_id=u or business_private.notification_company_access(x.company_id,u,true)));
 end if;
 return false;
end$$;

-- Action badges follow current source state; historical events themselves stay immutable.
create function business_private.notification_needs_action(k text,i uuid,category text,u uuid,fallback boolean) returns boolean language plpgsql stable security definer set search_path='' as $$
declare last_author uuid; st text; student uuid; own uuid; begin
 if k='application' then
  select a.status,a.student_id,(select (m.value->>'authorId')::uuid from jsonb_array_elements(coalesce(a.data->'messages','[]')) with ordinality m(value,n) order by n desc limit 1) into st,student,last_author from public.opportunities_applications a where a.id=i;
  if category='messages' then return st not in ('withdrawn','completed') and case when student=u then last_author is distinct from u else last_author=student end;end if;
  return st='sent' and student<>u or st='invited' and student=u;
 elsif k='booking' then
  select b.status,b.student_id,t.owner_id into st,student,own from business_private.bookings b join business_private.tutors t on t.id=b.tutor_id where b.id=i;
  if category='messages' and to_regclass('business_private.tutor_messages') is not null then
   select author_id into last_author from business_private.tutor_messages where booking_id=i order by created_at desc,id desc limit 1;
   return st not in ('cancelled','expired','completed') and last_author is distinct from u;
  end if;
  return st='requested' and own=u or st in ('awaiting_payment','completion_requested') and student=u;
 elsif k='registration' and to_regclass('business_private.event_registrations') is not null then
  select r.status,r.student_id into st,student from business_private.event_registrations r where r.id=i;
  if category='messages' then
   select author_id into last_author from business_private.event_messages where registration_id=i order by created_at desc,id desc limit 1;
   return st<>'cancelled' and last_author is distinct from u;
  end if;
  return st='requested' and student<>u;
 elsif k='candidate_invite' and to_regclass('business_private.candidate_invites') is not null then
  select x.status,x.student_id into st,student from business_private.candidate_invites x where x.id=i;
  if category='messages' then
   select author_id into last_author from business_private.candidate_messages where invite_id=i order by created_at desc,id desc limit 1;
   return st='accepted' and case when student=u then last_author is distinct from u else last_author=student end;
  end if;
  return st='pending' and student=u;
 elsif k='urgent_request' and to_regclass('business_private.urgent_requests') is not null then
  return business_private.notification_urgent_eligible(i,u) and not exists(select 1 from business_private.urgent_replies r join business_private.tutors t on t.id=r.tutor_id where r.request_id=i and t.owner_id=u and r.status='pending');
 elsif k='urgent_reply' and to_regclass('business_private.urgent_replies') is not null then
  return exists(select 1 from business_private.urgent_replies x join business_private.urgent_requests r on r.id=x.request_id where x.id=i and x.status='pending' and r.status='open' and r.starts_at>now() and r.student_id=u);
 elsif k='package' then return exists(select 1 from business_private.packages p join business_private.package_requests r on r.id=p.request_id where p.id=i and p.status='sent' and r.owner_id=u and (p.terms->>'expiresAt')::timestamptz>now());
 elsif k='package_order' then return exists(select 1 from business_private.package_orders x where x.id=i and x.status='awaiting_payment');
 elsif k='plan_order' and to_regclass('business_private.plan_orders') is not null then return exists(select 1 from business_private.plan_orders x where x.id=i and x.status in ('pending','awaiting_payment'));
 end if;
 return fallback;
end$$;

create policy notification_own_receipts on business_private.notification_receipts for select to authenticated using(recipient_id=(select auth.uid()));
create policy notification_own_preferences on business_private.notification_preferences for select to authenticated using(user_id=(select auth.uid()));
create policy notification_allowed_events on business_private.notification_events for select to authenticated using(
 exists(select 1 from business_private.notification_receipts r where r.event_id=id and r.recipient_id=(select auth.uid())) and business_private.notification_can_read(source_kind,source_id,(select auth.uid())));

create function business_private.enqueue_business_notification(
 p_recipients uuid[], p_event_key text, p_category text, p_source_kind text, p_source_id uuid,
 p_title text,p_body text,p_target jsonb,p_revision text,p_needs_action boolean default false,p_critical boolean default false,p_group_key text default null
) returns bigint language plpgsql security definer set search_path='' as $$
declare eid bigint; begin
 if cardinality(p_recipients)>100 or length(p_event_key)>300 or length(p_revision)>300 or p_source_id is null then raise exception 'BUSINESS_NOTIFICATION_INVALID'; end if;
 if coalesce(cardinality(p_recipients),0)=0 then return null; end if;
 insert into business_private.notification_events(event_key,category,source_kind,source_id,title,body,target,revision,needs_action,critical,group_key)
 values(p_event_key,p_category,p_source_kind,p_source_id,left(p_title,160),left(coalesce(p_body,''),500),p_target,p_revision,p_needs_action,p_critical,p_group_key)
 on conflict(event_key) do nothing returning id into eid;
 if eid is null then select id into eid from business_private.notification_events where event_key=p_event_key; return eid; end if;
 insert into business_private.notification_receipts(recipient_id,event_id)
 select distinct u.id,eid from unnest(p_recipients) r(id) join auth.users u on u.id=r.id
 where u.deleted_at is null and (u.banned_until is null or u.banned_until<=now());
 return eid;
end$$;

create function business_private.notification_throttle(u uuid,op text,max_calls integer) returns void language plpgsql security definer set search_path='' as $$
declare n integer; b timestamptz:=date_trunc('minute',clock_timestamp()); begin
 insert into business_private.notification_rate(user_id,operation,bucket,calls) values(u,op,b,1)
 on conflict(user_id,operation) do update set bucket=excluded.bucket,calls=case when notification_rate.bucket=excluded.bucket then notification_rate.calls+1 else 1 end returning calls into n;
 if n>max_calls then raise exception 'BUSINESS_NOTIFICATION_RATE_LIMIT'; end if;
end$$;

create function business_private.notifications(q jsonb default '{}') returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid:=business_private.require_actor(); lim integer:=coalesce((q->>'limit')::int,30); cursor_id bigint:=coalesce((q->>'cursor')::bigint,9223372036854775807);
 mode text:=coalesce(q->>'filter','all'); cat text:=coalesce(q->>'category','all'); disabled text[]; rows_json jsonb; unread integer; more text;
begin
 if jsonb_typeof(q)<>'object' or octet_length(q::text)>2000 or lim not between 1 and 100 or cursor_id<1 or mode not in ('all','unread','action','messages') then raise exception 'BUSINESS_NOTIFICATION_INVALID'; end if;
 if cat not in ('all','applications','messages','bookings','urgent','moderation','promotion','billing','access') then raise exception 'BUSINESS_NOTIFICATION_INVALID'; end if;
 perform business_private.notification_throttle(u,'list',180);
 select disabled_categories into disabled from business_private.notification_preferences where user_id=u; disabled:=coalesce(disabled,'{}');
 with allowed as (
  select e.*,r.read_at,business_private.notification_needs_action(e.source_kind,e.source_id,e.category,u,e.needs_action) actionable from business_private.notification_receipts r join business_private.notification_events e on e.id=r.event_id
  where r.recipient_id=u and (e.critical or not e.category=any(disabled)) and business_private.notification_can_read(e.source_kind,e.source_id,u)
 ), latest as (select distinct on(coalesce(group_key,'event:'||id)) * from allowed order by coalesce(group_key,'event:'||id),id desc),
 filtered as (select * from latest where id<cursor_id and (cat='all' or category=cat) and (mode<>'unread' or read_at is null) and (mode<>'action' or actionable) and (mode<>'messages' or category='messages') order by id desc limit lim+1),
 page as (select * from filtered order by id desc limit lim)
 select coalesce((select jsonb_agg(jsonb_build_object('id',id::text,'revision',revision,'category',category,'title',title,'body',body,'occurredAt',created_at,'timeLabel','Отримано','needsAction',actionable,'critical',critical,'target',target,'read',read_at is not null) order by id desc) from page),'[]'::jsonb),
 (select count(*)::int from latest where read_at is null),case when (select count(*) from filtered)>lim then (select min(id)::text from page) else null end
 into rows_json,unread,more;
 return jsonb_build_object('items',rows_json,'unreadCount',unread,'nextCursor',more,'preferences',jsonb_build_object('disabledCategories',to_jsonb(disabled)));
end$$;

create function business_private.notification_command(c jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid:=business_private.require_actor(); x jsonb; eid bigint; e business_private.notification_events%rowtype; disabled text[]; mark boolean; begin
 if jsonb_typeof(c)<>'object' or octet_length(c::text)>50000 then raise exception 'BUSINESS_NOTIFICATION_INVALID'; end if;
 perform business_private.notification_throttle(u,'command',120);
 if c->>'type'='read' then
  if jsonb_typeof(c->'items') is distinct from 'array' or jsonb_array_length(c->'items')>100 or jsonb_typeof(c->'read') is distinct from 'boolean' then raise exception 'BUSINESS_NOTIFICATION_INVALID'; end if;
  mark:=(c->>'read')::boolean;
  for x in select value from jsonb_array_elements(c->'items') loop
   eid:=(x->>'id')::bigint; select * into e from business_private.notification_events where id=eid;
   if not exists(select 1 from business_private.notification_receipts where recipient_id=u and event_id=eid) or not business_private.notification_can_read(e.source_kind,e.source_id,u) then raise exception 'BUSINESS_FORBIDDEN' using errcode='42501'; end if;
   if e.revision is distinct from x->>'revision' then raise exception 'BUSINESS_STALE'; end if;
   update business_private.notification_receipts set read_at=case when mark then coalesce(read_at,clock_timestamp()) else null end where recipient_id=u and event_id=eid;
  end loop;
 elsif c->>'type'='preferences' then
  if jsonb_typeof(c->'disabledCategories') is distinct from 'array' or jsonb_array_length(c->'disabledCategories')>7 then raise exception 'BUSINESS_NOTIFICATION_INVALID'; end if;
  select coalesce(array_agg(distinct value),'{}') into disabled from jsonb_array_elements_text(c->'disabledCategories');
  if not disabled <@ array['applications','messages','bookings','urgent','moderation','promotion','billing']::text[] then raise exception 'BUSINESS_NOTIFICATION_INVALID'; end if;
  insert into business_private.notification_preferences(user_id,disabled_categories) values(u,disabled) on conflict(user_id) do update set disabled_categories=excluded.disabled_categories,updated_at=now();
 else raise exception 'BUSINESS_UNKNOWN_ACTION'; end if;
 return jsonb_build_object('ok',true);
end$$;

create function public.xelay_business_notifications(query jsonb default '{}') returns jsonb language sql security invoker set search_path='' as $$select business_private.notifications(query)$$;
create function public.xelay_business_notification_command(command jsonb) returns jsonb language sql security invoker set search_path='' as $$select business_private.notification_command(command)$$;
revoke all on function public.xelay_business_notifications(jsonb),public.xelay_business_notification_command(jsonb) from public,anon,authenticated,service_role;
grant execute on function public.xelay_business_notifications(jsonb),public.xelay_business_notification_command(jsonb) to authenticated;

create function business_private.notify_business_row() returns trigger language plpgsql security definer set search_path='' as $$
declare n jsonb:=to_jsonb(new); o jsonb:=case when tg_op='UPDATE' then to_jsonb(old) else '{}'::jsonb end;
 recipients uuid[]; recipients2 uuid[]; sid uuid:=(n->>'id')::uuid; source text; module text; view text; title text; body text; rev text; event_key text;
 owner_id uuid; student_id uuid; company_id uuid; parent_id uuid; m jsonb; author uuid; actionable boolean:=false; important boolean:=false;
begin
 if not exists(select 1 from business_private.settings where enabled) then return new; end if;
 if tg_table_name='opportunities_applications' then
  company_id:=(n->>'company_id')::uuid;student_id:=(n->>'student_id')::uuid;
  recipients:=business_private.notification_company_recipients(company_id,true);
  select data->>'title' into body from public.opportunities_items where id=(n->>'opportunity_id')::uuid;
  if tg_op='INSERT' or n->>'status' is distinct from o->>'status' then
   recipients2:=case when tg_op='INSERT' then recipients else array_append(recipients,student_id) end;
   recipients2:=array_remove(recipients2,auth.uid());
   perform business_private.enqueue_business_notification(recipients2,'application:'||sid||':'||coalesce(n->>'updated_at',n->>'created_at')||':'||(n->>'status'),'applications','application',sid,
    case when tg_op='INSERT' then 'Нова заявка' when n->>'status'='invited' then 'Є запрошення' when n->>'status'='completed' then 'Розгляд завершено' when n->>'status'='withdrawn' then 'Заявку відкликано' else 'Стан заявки змінився' end,body,
    jsonb_build_object('module','opportunities','view','applications','entityId',sid),n->>'status',n->>'status' in ('sent','invited'),false);
  end if;
  for m in select value from jsonb_array_elements(coalesce(n->'data'->'messages','[]')) x where not exists(select 1 from jsonb_array_elements(coalesce(o->'data'->'messages','[]')) y where y.value->>'id'=x.value->>'id') loop
   author:=(m->>'authorId')::uuid;
   perform business_private.enqueue_business_notification(array_remove(array_append(recipients,student_id),author),'application:message:'||sid||':'||(m->>'id'),'messages','application',sid,'Повідомлення · '||coalesce(body,'Пропозиція'),m->>'body',jsonb_build_object('module','opportunities','view','messages','entityId',sid),m->>'id',true,false,'application:thread:'||sid);
  end loop;
  return new;
 elsif tg_table_name='opportunities_companies' then source:='company';module:='opportunities';view:='profile';owner_id:=(n->>'owner_id')::uuid;body:=n->'data'->>'name';
 elsif tg_table_name='opportunities_items' then source:='offer';module:='opportunities';view:='offers';company_id:=(n->>'company_id')::uuid;body:=n->'data'->>'title';
 elsif tg_table_name='opportunities_members' then
  if tg_op='UPDATE' and n->>'status'=o->>'status' and n->>'role'=o->>'role' then return new; end if;
  perform business_private.enqueue_business_notification(array[(n->>'user_id')::uuid],'membership:'||sid||':'||coalesce(n->>'status','')||':'||coalesce(n->>'role','')||':'||txid_current(),'access','membership',sid,case when n->>'status'='pending' then 'Запрошення до команди' when n->>'status'='revoked' then 'Доступ до команди відкликано' else 'Доступ до команди оновлено' end,'Перегляньте свої права в організації.',jsonb_build_object('module','opportunities','view','membership','entityId',sid,'parentId',n->>'company_id'),n->>'status',n->>'status'='pending',true);
  return new;
 elsif tg_table_name='tutors' then source:='tutor';module:='tutoring';view:='profile';owner_id:=(n->>'owner_id')::uuid;body:=n->'data'->>'name';
 elsif tg_table_name='organizer_profiles' then source:='organizer';module:='organizers';view:='profile';owner_id:=(n->>'owner_id')::uuid;body:=n->'data'->>'name';
 elsif tg_table_name='organizer_events' then source:='event';module:='organizers';view:='events';select p.owner_id into owner_id from business_private.organizer_profiles p where p.id=(n->>'organizer_id')::uuid;body:=n->'data'->>'title';
 elsif tg_table_name in ('bookings','event_registrations') then
  if tg_op='UPDATE' and n->>'status'=o->>'status' then return new; end if;
  student_id:=(n->>'student_id')::uuid;
  if tg_table_name='bookings' then source:='booking';module:='tutoring';view:='bookings';select t.owner_id into owner_id from business_private.tutors t where t.id=(n->>'tutor_id')::uuid;body:=coalesce(n->'snapshot'->>'offerTitle',n->'snapshot'->>'subject',n->>'topic');
  else source:='registration';module:='organizers';view:='registrations';select p.owner_id into owner_id from business_private.organizer_profiles p where p.id=(n->>'organizer_id')::uuid;select e.data->>'title' into body from business_private.organizer_events e where e.id=(n->>'event_id')::uuid;end if;
  recipients:=array_remove(array[owner_id,student_id],auth.uid());
  title:=case n->>'status' when 'requested' then 'Новий запит' when 'accepted' then 'Участь підтверджено' when 'awaiting_payment' then 'Заняття очікує оплати' when 'paid' then 'Запис на заняття підтверджено' when 'cancelled' then 'Запис скасовано' when 'completed' then 'Заняття завершено' when 'completion_requested' then 'Підтвердіть проведення заняття' when 'disputed' then 'Заняття на розгляді' when 'expired' then 'Строк очікування минув' else 'Стан запису змінився' end;
  perform business_private.enqueue_business_notification(recipients,source||':'||sid||':'||(n->>'status')||':'||txid_current(),case when source='booking' then 'bookings' else 'applications' end,source,sid,title,body,jsonb_build_object('module',module,'view',view,'entityId',sid),n->>'status',n->>'status' in ('requested','awaiting_payment','completion_requested'),n->>'status' in ('paid','cancelled','disputed','expired','awaiting_payment','completion_requested'));
  if source='booking' and n->>'status'='disputed' then perform business_private.enqueue_business_notification(business_private.notification_admins(),'dispute:'||sid||':'||txid_current(),'bookings','booking_review',sid,'Заняття потребує розгляду',body,jsonb_build_object('module','tutoring','view','moderation','entityId',sid),n->>'status',true,true);end if;
  return new;
 elsif tg_table_name in ('tutor_messages','event_messages','candidate_messages') then
  if tg_op<>'INSERT' then return new; end if;author:=(n->>'author_id')::uuid;
  if tg_table_name='tutor_messages' then source:='booking';module:='tutoring';parent_id:=(n->>'booking_id')::uuid;select array[b.student_id,t.owner_id] into recipients from business_private.bookings b join business_private.tutors t on t.id=b.tutor_id where b.id=parent_id;
  elsif tg_table_name='event_messages' then source:='registration';module:='organizers';parent_id:=(n->>'registration_id')::uuid;select array[r.student_id,p.owner_id] into recipients from business_private.event_registrations r join business_private.organizer_profiles p on p.id=r.organizer_id where r.id=parent_id;
  else source:='candidate_invite';module:='opportunities';parent_id:=(n->>'invite_id')::uuid;select array_append(business_private.notification_company_recipients(x.company_id,true),x.student_id) into recipients from business_private.candidate_invites x where x.id=parent_id;end if;
  perform business_private.enqueue_business_notification(array_remove(recipients,author),tg_table_name||':'||sid,'messages',source,parent_id,'Нове повідомлення',n->>'body',jsonb_build_object('module',module,'view',case when source='candidate_invite' then 'recruiting' else 'messages' end,'entityId',parent_id),sid::text,true,false,source||':thread:'||parent_id);return new;
 elsif tg_table_name='candidate_invites' then
  if tg_op='UPDATE' and n->>'status'=o->>'status' then return new; end if;
  recipients:=case when tg_op='INSERT' then array[(n->>'student_id')::uuid] else business_private.notification_company_recipients((n->>'company_id')::uuid,true) end;
  perform business_private.enqueue_business_notification(array_remove(recipients,auth.uid()),'candidate:invite:'||sid||':'||(n->>'status')||':'||(n->>'revision'),'applications','candidate_invite',sid,case when tg_op='INSERT' then 'Компанія запрошує до розмови' else 'Відповідь на запрошення' end,case when tg_op='INSERT' then n->>'opening_message' else 'Статус: '||(n->>'status') end,jsonb_build_object('module','opportunities','view','recruiting','entityId',sid),coalesce(n->>'revision',n->>'status'),n->>'status'='pending',false);return new;
 elsif tg_table_name='urgent_requests' then
  if tg_op='INSERT' and n->>'status'='open' then
   select coalesce(array_agg(t.owner_id),'{}'::uuid[]) into recipients from (select distinct p.owner_id from business_private.tutors p where business_private.notification_urgent_eligible(sid,p.owner_id) order by p.owner_id limit 100) t;
   perform business_private.enqueue_business_notification(recipients,'urgent:request:'||sid,'urgent','urgent_request',sid,'Термінове заняття з вашого предмета',(n->>'subject')||' · '||(n->>'topic'),jsonb_build_object('module','tutoring','view','urgent','entityId',sid),'open',true,false);
  end if;return new;
 elsif tg_table_name='urgent_replies' then
  if tg_op='UPDATE' and n->>'status'=o->>'status' then return new; end if;
  select r.student_id,r.subject into student_id,body from business_private.urgent_requests r where r.id=(n->>'request_id')::uuid;
  select t.owner_id into owner_id from business_private.tutors t where t.id=(n->>'tutor_id')::uuid;
  perform business_private.enqueue_business_notification(array_remove(array[student_id,owner_id],auth.uid()),'urgent:reply:'||sid||':'||(n->>'status')||':'||txid_current(),'urgent','urgent_reply',sid,case when n->>'status'='pending' then 'Репетитор відповів на ваш запит' when n->>'status'='accepted' then 'Відповідь репетитора прийнято' else 'Відповідь на запит змінилася' end,body||' · '||coalesce(n->>'message',''),jsonb_build_object('module','tutoring','view','urgent','entityId',n->>'request_id'),n->>'status',n->>'status'='pending',n->>'status'='withdrawn');return new;
 elsif tg_table_name='package_requests' then
  perform business_private.enqueue_business_notification(business_private.notification_admins(),'package:request:'||sid,'billing','package_request',sid,'Запит на індивідуальні умови',n->>'message',jsonb_build_object('module','plans','view','requests','entityId',sid),'created',true,false);return new;
 elsif tg_table_name='packages' then
  if n->>'status'='draft' or tg_op='UPDATE' and n->>'status'=o->>'status' then return new; end if;
  select r.owner_id into owner_id from business_private.package_requests r where r.id=(n->>'request_id')::uuid;
  recipients:=case when n->>'status'='sent' then array[owner_id] else business_private.notification_admins() end;
  perform business_private.enqueue_business_notification(array_remove(recipients,auth.uid()),'package:'||sid||':'||(n->>'revision'),'billing','package',sid,case n->>'status' when 'sent' then 'Є індивідуальна пропозиція' when 'accepted' then 'Умови пакета прийнято' else 'Пропозицію відхилено' end,n->'terms'->>'title',jsonb_build_object('module','plans','view','quotes','entityId',sid,'parentId',n->>'request_id'),n->>'revision',n->>'status'='sent',n->>'status'='accepted');return new;
 elsif tg_table_name in ('package_orders','plan_orders') then
  if tg_op='UPDATE' and n->>'status'=o->>'status' then return new; end if;
  perform business_private.enqueue_business_notification(array[(n->>'owner_id')::uuid],tg_table_name||':'||sid||':'||(n->>'status'),'billing',case when tg_table_name='plan_orders' then 'plan_order' else 'package_order' end,sid,case n->>'status' when 'paid' then 'Оплату пакета підтверджено' when 'refunded' then 'Повернення підтверджено' when 'cancelled' then 'Замовлення скасовано' else 'Пакет очікує оплати' end,n->'terms'->>'title',jsonb_build_object('module','plans','view','orders','entityId',sid),n->>'status',n->>'status' in ('pending','awaiting_payment'),true);return new;
 else return new;end if;
 -- Profile and publication moderation, including author pause without a false alarm.
 if tg_op='UPDATE' and n->>'status'=o->>'status' then return new; end if;
 if n->>'status'='pending' then recipients:=business_private.notification_admins();view:='moderation';title:='Очікує перевірки';actionable:=true;
 elsif n->>'status' in ('approved','changes','rejected','paused','closed') then
  recipients:=case when company_id is not null then business_private.notification_company_recipients(company_id) else array[owner_id] end;
  title:=case n->>'status' when 'approved' then 'Перевірку пройдено' when 'closed' then 'Прийом завершено' when 'paused' then case when n->'data'->>'publisherPaused'='true' then 'Прийом призупинено' else 'Публікацію призупинено' end else 'Потрібні зміни' end;
  actionable:=n->>'status' in ('changes','rejected','paused') and coalesce(n->'data'->>'publisherPaused','false')<>'true';important:=actionable and n->>'status' in ('rejected','paused');
 else return new;end if;
 perform business_private.enqueue_business_notification(array_remove(recipients,auth.uid()),source||':'||sid||':'||(n->>'revision'),'moderation',source,sid,title,body,jsonb_build_object('module',module,'view',view,'entityId',sid),n->>'revision',actionable,important);return new;
end$$;

-- Called again by optional later migrations after their tables exist.
create function business_private.install_notification_triggers() returns void language plpgsql security definer set search_path='' as $$
declare rel text; schema_name text; table_name text; begin
 foreach rel in array array['public.opportunities_applications','public.opportunities_companies','public.opportunities_items','public.opportunities_members','business_private.tutors','business_private.bookings','business_private.package_requests','business_private.packages','business_private.package_orders','business_private.plan_orders','business_private.organizer_profiles','business_private.organizer_events','business_private.event_registrations','business_private.tutor_messages','business_private.event_messages','business_private.urgent_requests','business_private.urgent_replies','business_private.candidate_invites','business_private.candidate_messages'] loop
  if to_regclass(rel) is not null then
   schema_name:=split_part(rel,'.',1);table_name:=split_part(rel,'.',2);
   execute format('drop trigger if exists business_notification_changed on %I.%I',schema_name,table_name);
   execute format('create trigger business_notification_changed after insert or update on %I.%I for each row execute function business_private.notify_business_row()',schema_name,table_name);
  end if;
 end loop;
end$$;
select business_private.install_notification_triggers();
revoke all on function business_private.notification_urgent_eligible(uuid,uuid),business_private.notification_needs_action(text,uuid,text,uuid,boolean),business_private.notification_company_access(uuid,uuid,boolean),business_private.notification_company_recipients(uuid,boolean),business_private.notification_admins(),business_private.notification_can_read(text,uuid,uuid),business_private.enqueue_business_notification(uuid[],text,text,text,uuid,text,text,jsonb,text,boolean,boolean,text),business_private.notification_throttle(uuid,text,integer),business_private.notifications(jsonb),business_private.notification_command(jsonb),business_private.notify_business_row(),business_private.install_notification_triggers() from public,anon,authenticated,service_role;
grant execute on function business_private.notifications(jsonb),business_private.notification_command(jsonb) to authenticated;
commit;
