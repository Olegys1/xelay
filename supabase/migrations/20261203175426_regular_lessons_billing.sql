begin;
create table business_private.regular_plans(
 id uuid primary key default gen_random_uuid(),owner_id uuid not null references auth.users(id),student_id uuid not null references auth.users(id),
 offer_id uuid not null references business_private.tutor_offers(id),title text not null,price_minor integer not null check(price_minor between 5000 and 1000000),
 minutes integer not null check(minutes between 15 and 240),rate_bps integer not null check(rate_bps in(1500,1300,1100,1000)),
 dates timestamptz[] not null check(cardinality(dates) between 1 and 16),status text not null default 'proposed' check(status in('proposed','active','declined')),
 created_at timestamptz not null default now(),check(owner_id<>student_id)
);
create index regular_plans_owner on business_private.regular_plans(owner_id,created_at desc);
create index regular_plans_student on business_private.regular_plans(student_id,created_at desc);
create table business_private.regular_lessons(
 booking_id uuid primary key references business_private.bookings(id),plan_id uuid not null references business_private.regular_plans(id),
 status text not null default 'scheduled' check(status in('scheduled','pending','settled','disputed','cancelled')),
 proposal jsonb,dispute_until timestamptz,bill_at timestamptz,note text not null default '',reminded_at timestamptz
);
create index regular_lessons_billing on business_private.regular_lessons(status,bill_at);
alter table business_private.regular_plans enable row level security;
alter table business_private.regular_lessons enable row level security;
revoke all on business_private.regular_plans,business_private.regular_lessons from public,anon,authenticated,service_role;
alter table business_private.commission_invoices add column week_start date;
drop index business_private.commission_invoice_pending;
create unique index commission_invoice_pending on business_private.commission_invoices(owner_id) where status='pending' and week_start is null;
create unique index commission_invoice_week on business_private.commission_invoices(owner_id,week_start) where week_start is not null;
-- Discover generated constraint names instead of assuming PostgreSQL naming order.
do $$declare c record;begin for c in select conname from pg_constraint where conrelid='business_private.service_charges'::regclass and contype='c' and pg_get_constraintdef(oid) like '%rate_bps%' loop
 execute format('alter table business_private.service_charges drop constraint %I',c.conname);end loop;end$$;
alter table business_private.service_charges add constraint service_charge_rates check((kind='lesson' and rate_bps in(1500,1300,1100,1000)) or (kind='ticket' and rate_bps=500));
-- Regular lessons accrue through their own 24-hour ledger, not the legacy completed trigger.
create or replace function business_private.accrue_lesson_commission() returns trigger language plpgsql security definer set search_path='' as $$begin
 if new.status='completed' and old.status is distinct from 'completed' and coalesce(new.snapshot->>'commissionPolicy','')<>'regular-v1' then
 insert into business_private.service_charges(kind,source_id,owner_id,student_id,base_minor,rate_bps,title)
 select 'lesson',new.id,t.owner_id,new.student_id,new.price_minor,1500,coalesce(new.snapshot->>'subject','Заняття') from business_private.tutors t where t.id=new.tutor_id on conflict(kind,source_id) do nothing;end if;return new;end$$;
-- Keep manual invoices separate from automatically issued weekly invoices.
do $$declare d text;begin d:=pg_get_functiondef('business_private.commissions(jsonb)'::regprocedure);
 d:=replace(d,'where owner_id=u and status=''pending'' for update','where owner_id=u and status=''pending'' and week_start is null for update');execute d;end$$;

create function business_private.regular_next_week(n timestamptz) returns timestamptz language sql immutable set search_path='' as $$
 select (date_trunc('week',n at time zone 'Europe/Kyiv')+interval '1 week') at time zone 'Europe/Kyiv'$$;
create function business_private.regular_level(u uuid) returns jsonb language sql stable security definer set search_path='' as $$
 with n as(select count(*)::int c from business_private.regular_lessons r join business_private.bookings b on b.id=r.booking_id join business_private.regular_plans p on p.id=r.plan_id
 where p.owner_id=u and r.status='settled' and b.ends_at >= (date_trunc('month',now() at time zone 'Europe/Kyiv')-interval '1 month') at time zone 'Europe/Kyiv'
 and b.ends_at < date_trunc('month',now() at time zone 'Europe/Kyiv') at time zone 'Europe/Kyiv')
 select jsonb_build_object('count',c,'bps',case when c>=100 then 1000 when c>=50 then 1100 when c>=20 then 1300 else 1500 end,'month',to_char(date_trunc('month',now() at time zone 'Europe/Kyiv')-interval '1 month','YYYY-MM')) from n$$;
create function business_private.regular_notice(p business_private.regular_plans,event text,entity uuid,body text,revision text) returns void language plpgsql security definer set search_path='' as $$begin
 perform business_private.enqueue_business_notification(array[p.owner_id,p.student_id],'regular:'||entity||':'||revision,'bookings','regular_plan',p.id,event,body,jsonb_build_object('module','tutoring','view','regular','entityId',entity),revision,true,false,null);end$$;

-- All booking writes use the same transaction lock, including legacy/urgent paths.
create function business_private.regular_calendar_guard() returns trigger language plpgsql security definer set search_path='' as $$begin
 perform pg_advisory_xact_lock(hashtextextended('business:regular-calendar',0));
 if business_private.booking_reserves(new) and exists(select 1 from business_private.bookings b where b.id<>new.id and business_private.booking_reserves(b)
 and (b.tutor_id=new.tutor_id or b.student_id=new.student_id) and b.starts_at<new.ends_at and b.ends_at>new.starts_at) then raise exception 'Цей час уже зайнятий у студента або репетитора.';end if;return new;end$$;
create trigger regular_calendar_guard before insert or update of starts_at,ends_at,status on business_private.bookings for each row execute function business_private.regular_calendar_guard();

create function business_private.regular_tick() returns void language plpgsql security definer set search_path='' as $$
#variable_conflict use_column
declare r record;p business_private.regular_plans%rowtype;i uuid;items jsonb;total bigint;rev text;
begin
 if not exists(select 1 from business_private.settings where enabled) then return;end if;
 perform pg_advisory_xact_lock(hashtextextended('business:regular-calendar',0));
 for r in select l.*,b.ends_at,b.starts_at,b.price_minor,b.commission_bps,b.student_id,b.snapshot,p.owner_id,p.title from business_private.regular_lessons l join business_private.bookings b on b.id=l.booking_id join business_private.regular_plans p on p.id=l.plan_id where l.status in('scheduled','pending') order by b.ends_at for update of l loop
  select * into p from business_private.regular_plans where id=r.plan_id;
  if r.status='scheduled' and r.starts_at>now() and r.starts_at<=now()+interval '1 hour' and r.reminded_at is null then
   perform business_private.regular_notice(p,'Незабаром заняття',r.booking_id,p.title||'. Початок '||to_char(r.starts_at at time zone 'Europe/Kyiv','DD.MM HH24:MI')||' за Києвом.','reminder:'||r.starts_at::text);
   update business_private.regular_lessons set reminded_at=now() where booking_id=r.booking_id;
  end if;
  if r.status='scheduled' and r.ends_at<=now() then
   perform pg_advisory_xact_lock(hashtextextended('business:commission:'||r.owner_id::text,0));
   insert into business_private.service_charges(kind,source_id,owner_id,student_id,base_minor,rate_bps,title,needs_review) values('lesson',r.booking_id,r.owner_id,r.student_id,r.price_minor,r.commission_bps,r.title,true) on conflict(kind,source_id) do nothing;
   update business_private.regular_lessons set status='pending',dispute_until=r.ends_at+interval '24 hours',proposal=null where booking_id=r.booking_id;
   perform business_private.regular_notice(p,'Час заняття завершився',r.booking_id,'Якщо урок не відбувся, повідомте протягом 24 годин. Комісію поки не включено в рахунок.','accrued');
  end if;
  if r.ends_at+interval '24 hours'<=now() then
   update business_private.regular_lessons set status='settled',bill_at=business_private.regular_next_week(r.ends_at+interval '24 hours') where booking_id=r.booking_id;
   update business_private.bookings set status='completed' where id=r.booking_id;
  end if;
 end loop;
 for r in select p.owner_id,(l.bill_at at time zone 'Europe/Kyiv')::date week from business_private.regular_lessons l join business_private.regular_plans p on p.id=l.plan_id join business_private.service_charges c on c.source_id=l.booking_id and c.kind='lesson'
 where l.status='settled' and l.bill_at<=now() and c.invoice_id is null and c.status='due' group by p.owner_id,(l.bill_at at time zone 'Europe/Kyiv')::date order by p.owner_id loop
  perform pg_advisory_xact_lock(hashtextextended('business:commission:'||r.owner_id::text,0));
  -- Never mutate an issued invoice; late administrative decisions go into a later week.
  select id into i from business_private.commission_invoices where owner_id=r.owner_id and week_start=r.week;
  if i is not null then update business_private.regular_lessons l set bill_at=business_private.regular_next_week(now()) from business_private.service_charges c where c.source_id=l.booking_id and c.kind='lesson' and c.owner_id=r.owner_id and c.invoice_id is null and (l.bill_at at time zone 'Europe/Kyiv')::date=r.week;continue;end if;
  select sum(c.amount_minor),jsonb_agg(jsonb_build_object('id',c.id,'lessonId',b.id,'title',c.title,'start',extract(epoch from b.starts_at)*1000,'fee',c.amount_minor,'bps',c.rate_bps,'kind','lesson','baseMinor',c.base_minor,'rateBps',c.rate_bps,'amountMinor',c.amount_minor) order by b.starts_at)
  into total,items from business_private.service_charges c join business_private.regular_lessons l on l.booking_id=c.source_id join business_private.bookings b on b.id=l.booking_id where c.kind='lesson' and c.owner_id=r.owner_id and c.invoice_id is null and c.status='due' and l.status='settled' and (l.bill_at at time zone 'Europe/Kyiv')::date=r.week;
  if total>0 then
   insert into business_private.commission_invoices(owner_id,amount_minor,items,week_start) values(r.owner_id,total,items,r.week) returning id into i;
   update business_private.service_charges set invoice_id=i,needs_review=false where id in(select (x->>'id')::uuid from jsonb_array_elements(items)x);
   perform business_private.enqueue_business_notification(array[r.owner_id],'regular-invoice:'||i,'billing','regular_invoice',i,'Тижневий рахунок Xelay','Комісія за регулярні заняття: '||(total/100.0)::text||' грн.',jsonb_build_object('module','tutoring','view','regular','entityId',i),'created',true,true,null);
  end if;
 end loop;
end$$;

create function business_private.regular_workspace() returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid:=business_private.require_actor();adm boolean:=public.xelay_opportunities_is_admin() and auth.jwt()->>'aal'='aal2';begin
return jsonb_build_object('now',extract(epoch from now())*1000,'level',business_private.regular_level(u),'tiers','[{"count":0,"bps":1500},{"count":20,"bps":1300},{"count":50,"bps":1100},{"count":100,"bps":1000}]'::jsonb,
 'plans',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'title',p.title,'status',p.status,'priceMinor',p.price_minor,'bps',p.rate_bps,'dates',(select jsonb_agg(extract(epoch from d)*1000) from unnest(p.dates)d))) from business_private.regular_plans p where u in(p.owner_id,p.student_id) or adm),'[]'::jsonb),
 'lessons',coalesce((select jsonb_agg(jsonb_build_object('id',b.id,'planId',p.id,'ownerId',p.owner_id,'studentId',p.student_id,'title',p.title,'start',extract(epoch from b.starts_at)*1000,'end',extract(epoch from b.ends_at)*1000,'status',l.status,'priceMinor',b.price_minor,'bps',b.commission_bps,'fee',case when l.status='cancelled' then 0 else coalesce(c.amount_minor,0) end,'proposal',l.proposal,'disputeUntil',extract(epoch from l.dispute_until)*1000,'note',l.note)) from business_private.regular_lessons l join business_private.regular_plans p on p.id=l.plan_id join business_private.bookings b on b.id=l.booking_id left join business_private.service_charges c on c.kind='lesson' and c.source_id=b.id where u in(p.owner_id,p.student_id) or adm),'[]'::jsonb),
 'invoices',coalesce((select jsonb_agg(jsonb_build_object('id',i.id,'issuedAt',i.created_at,'amountMinor',i.amount_minor,'status',i.status,'items',i.items)) from business_private.commission_invoices i where i.week_start is not null and (i.owner_id=u or adm)),'[]'::jsonb),
 'audit',coalesce((select jsonb_agg(jsonb_build_object('id',a.id,'action',a.action,'at',a.created_at,'note',a.details->>'note')) from business_private.commission_audit a join business_private.regular_plans p on p.id=a.source_id where u in(p.owner_id,p.student_id) or adm),'[]'::jsonb),
 'offers',coalesce((select jsonb_agg(jsonb_build_object('id',o.id,'title',o.title,'price',o.price_minor/100.0,'minutes',o.minutes)) from business_private.tutor_offers o join business_private.tutors t on t.id=o.tutor_id where t.owner_id=u and t.status='approved' and o.status='published'),'[]'::jsonb),
 'participants',coalesce((select jsonb_agg(jsonb_build_object('id',v.student_id,'name',coalesce(v.name,'Студент'))) from (select distinct b.student_id,nullif(b.snapshot->>'studentName','') name from business_private.bookings b join business_private.tutors t on t.id=b.tutor_id where t.owner_id=u)v),'[]'::jsonb));end$$;

create function business_private.regular_command(c jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
#variable_conflict use_variable
declare u uuid:=business_private.require_actor();action text:=c->>'type';p business_private.regular_plans%rowtype;b business_private.bookings%rowtype;l business_private.regular_lessons%rowtype;o business_private.tutor_offers%rowtype;t business_private.tutors%rowtype;
 start_time timestamptz;end_time timestamptz;local_time timestamp;ds timestamptz[]:='{}';n integer;k integer;slot uuid;bid uuid;note text:=btrim(coalesce(c->>'note',''));rev text:=gen_random_uuid()::text;adm boolean:=public.xelay_opportunities_is_admin() and auth.jwt()->>'aal'='aal2';
begin
 if jsonb_typeof(c) is distinct from 'object' or octet_length(c::text)>5000 then raise exception 'Некоректна дія.';end if;
 perform pg_advisory_xact_lock(hashtextextended('business:regular-calendar',0));
 perform business_private.regular_tick();
 if action='load' then return business_private.regular_workspace();end if;
 perform business_private.notification_throttle(u,'regular',30);
 if action='plan.create' then
  select * into o from business_private.tutor_offers where id=(c->>'offerId')::uuid;select * into t from business_private.tutors where id=o.tutor_id;
  if t.owner_id is distinct from u or t.status<>'approved' or o.status<>'published' then raise exception 'Оберіть власну опубліковану пропозицію.';end if;
  if (c->>'studentId')::uuid=u or not exists(select 1 from business_private.bookings where tutor_id=t.id and student_id=(c->>'studentId')::uuid) then raise exception 'Оберіть студента з ваших записів на заняття.';end if;
  n:=(c->>'count')::int;if n is null or n not between 1 and 16 then raise exception 'Оберіть від 1 до 16 занять.';end if;
  if coalesce(c->>'first','') !~ '^\d{4}-\d\d-\d\dT\d\d:\d\d$' then raise exception 'Вкажіть час за Києвом.';end if;local_time:=(c->>'first')::timestamp;
  for k in 0..n-1 loop start_time:=(local_time+k*interval '1 week') at time zone 'Europe/Kyiv';
   if start_time<=clock_timestamp() or start_time>now()+interval '180 days' or start_time at time zone 'Europe/Kyiv'<>local_time+k*interval '1 week' or (start_time-interval '1 hour') at time zone 'Europe/Kyiv'=local_time+k*interval '1 week' then raise exception 'Оберіть майбутній однозначний час у межах шести місяців.';end if;
   ds:=array_append(ds,start_time);end loop;
  insert into business_private.regular_plans(owner_id,student_id,offer_id,title,price_minor,minutes,rate_bps,dates) values(u,(c->>'studentId')::uuid,o.id,o.title,o.price_minor,o.minutes,(business_private.regular_level(u)->>'bps')::int,ds) returning * into p;
 elsif action in('plan.accept','plan.decline') then
  select * into p from business_private.regular_plans where id=(c->>'id')::uuid for update;
  if p.student_id is distinct from u or p.status<>'proposed' then raise exception 'Немає доступу або план вже опрацьовано.';end if;
  if action='plan.accept' then
   select * into o from business_private.tutor_offers where id=p.offer_id;
   if not exists(select 1 from business_private.tutors where id=o.tutor_id and status='approved') then raise exception 'Профіль репетитора недоступний.';end if;
   if p.dates[1]<=clock_timestamp() then raise exception 'Початок уже минув. Попросіть новий план.';end if;
   foreach start_time in array p.dates loop
    end_time:=start_time+p.minutes*interval '1 minute';
    insert into business_private.slots(tutor_id,starts_at,ends_at,offer_id) values(o.tutor_id,start_time,end_time,o.id) returning id into slot;
    insert into business_private.bookings(tutor_id,student_id,slot_id,offer_id,status,topic,starts_at,ends_at,price_minor,commission_bps,snapshot) values(o.tutor_id,u,slot,o.id,'confirmed',p.title,start_time,end_time,p.price_minor,p.rate_bps,jsonb_build_object('commissionPolicy','regular-v1','subject',p.title)) returning id into bid;
    insert into business_private.regular_lessons(booking_id,plan_id) values(bid,p.id);
   end loop;
   update business_private.regular_plans set status='active' where id=p.id;
  else update business_private.regular_plans set status='declined' where id=p.id;end if;
 else
  select * into l from business_private.regular_lessons where booking_id=(c->>'id')::uuid for update;select * into b from business_private.bookings where id=l.booking_id for update;select * into p from business_private.regular_plans where id=l.plan_id;
  if p.id is null or (u not in(p.owner_id,p.student_id) and not adm) then raise exception 'Немає доступу до заняття.';end if;
  perform pg_advisory_xact_lock(hashtextextended('business:commission:'||p.owner_id::text,0));
  if action in('lesson.cancel','lesson.move','lesson.dispute','lesson.resolve') and length(note) not between 5 and 1000 then raise exception 'Вкажіть причину від 5 до 1000 символів.';end if;
  if action in('lesson.cancel','lesson.move','lesson.move.accept','lesson.move.decline') then
   if u not in(p.owner_id,p.student_id) or l.status<>'scheduled' or b.starts_at<=clock_timestamp() then raise exception 'Змінити або скасувати заняття можна до початку.';end if;
   if action='lesson.cancel' then update business_private.bookings set status='cancelled' where id=b.id;update business_private.regular_lessons set status='cancelled',proposal=null,note=note where booking_id=b.id;
   elsif action='lesson.move' then
    if coalesce(c->>'start','') !~ '^\d{4}-\d\d-\d\dT\d\d:\d\d$' then raise exception 'Вкажіть час за Києвом.';end if;local_time:=(c->>'start')::timestamp;start_time:=local_time at time zone 'Europe/Kyiv';
    if start_time<=clock_timestamp() or start_time>now()+interval '180 days' or start_time at time zone 'Europe/Kyiv'<>local_time or (start_time-interval '1 hour') at time zone 'Europe/Kyiv'=local_time then raise exception 'Оберіть майбутній однозначний час.';end if;
    update business_private.regular_lessons set proposal=jsonb_build_object('id',rev,'by',u,'start',extract(epoch from start_time)*1000,'note',note) where booking_id=b.id;
   else
    if l.proposal is null or l.proposal->>'id' is distinct from c->>'proposalId' or l.proposal->>'by'=u::text then raise exception 'Перенесення очікує іншу сторону або вже змінилося.';end if;
    if action='lesson.move.accept' then start_time:=to_timestamp((l.proposal->>'start')::numeric/1000);if start_time<=clock_timestamp() then raise exception 'Запропонований час минув.';end if;
     update business_private.bookings set starts_at=start_time,ends_at=start_time+(b.ends_at-b.starts_at) where id=b.id;update business_private.slots set starts_at=start_time,ends_at=start_time+(b.ends_at-b.starts_at) where id=b.slot_id;
    end if;update business_private.regular_lessons set proposal=null,reminded_at=null where booking_id=b.id;
   end if;
  elsif action='lesson.dispute' then
   if u not in(p.owner_id,p.student_id) or l.status not in('scheduled','pending') or clock_timestamp()<b.starts_at or clock_timestamp()>=b.ends_at+interval '24 hours' then raise exception 'Спір доступний від початку до 24 годин після завершення.';end if;
   update business_private.regular_lessons set status='disputed',proposal=null,note=note where booking_id=b.id;update business_private.bookings set status='disputed' where id=b.id;
   update business_private.service_charges set needs_review=true where kind='lesson' and source_id=b.id;
  elsif action='lesson.resolve' then
   if not adm or l.status<>'disputed' or coalesce(c->>'outcome','') not in('settled','cancelled') then raise exception 'Потрібен адміністратор із 2FA.';end if;
   if c->>'outcome'='settled' and b.ends_at>clock_timestamp() then raise exception 'Заняття ще не завершилося.';end if;
   update business_private.regular_lessons set status=c->>'outcome',bill_at=business_private.regular_next_week(now()),note=note where booking_id=b.id;
   update business_private.bookings set status=case when c->>'outcome'='settled' then 'completed' else 'cancelled' end where id=b.id;
   if c->>'outcome'='settled' then insert into business_private.service_charges(kind,source_id,owner_id,student_id,base_minor,rate_bps,title,needs_review) values('lesson',b.id,p.owner_id,p.student_id,b.price_minor,b.commission_bps,p.title,true) on conflict(kind,source_id) do nothing;
   else update business_private.service_charges set status='void',needs_review=false where kind='lesson' and source_id=b.id;end if;
  else raise exception 'Невідома дія.';end if;
 end if;
 insert into business_private.commission_audit(actor_id,action,source_id,details) values(u,action,p.id,jsonb_build_object('note',note,'lessonId',b.id));
 perform business_private.regular_notice(p,case action when 'plan.create' then 'Новий план занять' when 'plan.accept' then 'План погоджено' when 'plan.decline' then 'План відхилено' when 'lesson.move' then 'Запит на перенесення' when 'lesson.move.accept' then 'Час заняття змінено' when 'lesson.cancel' then 'Заняття скасовано' when 'lesson.dispute' then 'Відкрито спір' when 'lesson.resolve' then 'Рішення щодо заняття' else 'Домовленість оновлено' end,coalesce(b.id,p.id),p.title||case when note<>'' then ': '||note else '' end,rev);
 if action='lesson.dispute' then perform business_private.enqueue_business_notification(business_private.notification_admins(),'regular-review:'||b.id||':'||rev,'bookings','regular_plan',p.id,'Спір щодо заняття',note,jsonb_build_object('module','tutoring','view','regular','entityId',b.id),rev,true,true,null);end if;
 return business_private.regular_workspace();end$$;

-- Block the old booking buttons from bypassing regular cancellation/dispute deadlines.
alter function business_private.tutoring_command(jsonb) rename to tutoring_command_before_regular;
revoke all on function business_private.tutoring_command_before_regular(jsonb) from public,anon,authenticated,service_role;
create function business_private.tutoring_command(c jsonb) returns jsonb language plpgsql security definer set search_path='' as $$begin
 if c->>'type' like 'booking.%' and c->>'type' not in('booking.message','booking.review') and exists(select 1 from business_private.regular_lessons where booking_id=(c->>'id')::uuid) then raise exception 'Керуйте цим уроком у розділі «Регулярні заняття».';end if;
 perform pg_advisory_xact_lock(hashtextextended('business:regular-calendar',0));
 return business_private.tutoring_command_before_regular(c);end$$;
alter function business_private.notification_can_read(text,uuid,uuid) rename to notification_can_read_before_regular;
revoke all on function business_private.notification_can_read_before_regular(text,uuid,uuid) from public,anon,authenticated,service_role;
create function business_private.notification_can_read(k text,i uuid,u uuid) returns boolean language plpgsql stable security definer set search_path='' as $$begin
 if k='regular_plan' then return exists(select 1 from business_private.regular_plans where id=i and (u in(owner_id,student_id) or (u=auth.uid() and public.xelay_opportunities_is_admin() and auth.jwt()->>'aal'='aal2')));end if;
 if k='regular_invoice' then return exists(select 1 from business_private.commission_invoices where id=i and owner_id=u);end if;
 return business_private.notification_can_read_before_regular(k,i,u);end$$;
create function public.xelay_regular_lessons(command jsonb) returns jsonb language sql security invoker set search_path='' as $$select business_private.regular_command(command)$$;
create function public.xelay_regular_tick() returns void language plpgsql security definer set search_path='' as $$begin
 if current_setting('role',true) is distinct from 'service_role' then raise exception 'BUSINESS_SERVICE_REQUIRED';end if;perform business_private.regular_tick();end$$;
revoke all on function business_private.regular_next_week(timestamptz),business_private.regular_level(uuid),business_private.regular_notice(business_private.regular_plans,text,uuid,text,text),business_private.regular_calendar_guard(),business_private.regular_tick(),business_private.regular_workspace(),business_private.regular_command(jsonb),business_private.tutoring_command(jsonb),business_private.notification_can_read(text,uuid,uuid),public.xelay_regular_lessons(jsonb),public.xelay_regular_tick() from public,anon,authenticated,service_role;
grant execute on function business_private.regular_command(jsonb),public.xelay_regular_lessons(jsonb),business_private.tutoring_command(jsonb) to authenticated;
grant execute on function public.xelay_regular_tick() to service_role;
-- Supabase installations with pg_cron run accrual even when both users are offline.
do $$begin if not exists(select 1 from pg_namespace where nspname='cron') and exists(select 1 from pg_available_extensions where name='pg_cron') then execute 'create extension if not exists pg_cron';end if;
 if exists(select 1 from pg_namespace where nspname='cron') then execute $q$select cron.schedule('xelay-regular-lessons','* * * * *','select business_private.regular_tick()')$q$;end if;end$$;
commit;
