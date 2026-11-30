-- Local-only release preparation. Separate ledger; no student/teacher grants are edited.
begin;
-- Organizations may publish their own event posters through the existing review flow.
do $$
declare definition text;
begin
 definition:=pg_get_functiondef('opportunities_private.legacy_command(jsonb)'::regprocedure);
 if position('then v_data->>''kind''=''course'' else v_data->>''kind'' in (''job'',''internship'')' in definition)=0 then raise exception 'OPPORTUNITIES_ORGANIZATION_GUARD_DRIFT'; end if;
 execute replace(definition,'then v_data->>''kind''=''course'' else v_data->>''kind'' in (''job'',''internship'')','then v_data->>''kind'' in (''course'',''event'') else v_data->>''kind'' in (''job'',''internship'',''event'')');
end $$;
create table opportunities_private.plus_orders(
 reference text primary key check(reference ~ '^xelay_opp_[0-9a-f-]{36}$'),
 user_id uuid not null references auth.users(id), mode text not null check(mode in('live','test')),
 amount numeric not null default 99 check(amount=99), currency text not null default 'UAH' check(currency='UAH'),
 status text not null default 'pending' check(status in('pending','paid','failed','refunded')),
 terms_version text not null, created_at timestamptz not null default now(), checked_at timestamptz
);
create table opportunities_private.plus_periods(
 id uuid primary key default gen_random_uuid(), reference text not null unique references opportunities_private.plus_orders(reference),
 user_id uuid not null references auth.users(id), mode text not null check(mode in('live','test')),
 starts_at timestamptz not null, ends_at timestamptz not null, revoked boolean not null default false,
 budget_micros bigint not null default 1000000 check(budget_micros=1000000), check(ends_at>starts_at)
);
create table opportunities_private.plus_requests(
 id uuid primary key, user_id uuid not null references auth.users(id), period_id uuid not null references opportunities_private.plus_periods(id),
 fingerprint text not null, reserved bigint not null check(reserved between 1 and 1000000),
 cost bigint check(cost>=0), result jsonb, status text not null default 'running' check(status in('running','done','failed')),
 created_at timestamptz not null default now()
);
create index plus_orders_owner on opportunities_private.plus_orders(user_id,mode,created_at);
create index plus_period_owner on opportunities_private.plus_periods(user_id,mode,ends_at);
create index plus_requests_period on opportunities_private.plus_requests(period_id);
create index plus_requests_owner on opportunities_private.plus_requests(user_id,created_at);
alter table opportunities_private.plus_orders enable row level security;
alter table opportunities_private.plus_periods enable row level security;
alter table opportunities_private.plus_requests enable row level security;
revoke all on opportunities_private.plus_orders,opportunities_private.plus_periods,opportunities_private.plus_requests from public,anon,authenticated,service_role;

create function public.xelay_opportunities_plus_state(p_mode text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare p opportunities_private.plus_periods; used bigint; result jsonb;
begin
 perform opportunities_private.assert_actor();
 if p_mode not in('live','test') or not opportunities_private.catalog_access() then raise exception 'OPPORTUNITIES_FORBIDDEN'; end if;
 select * into p from opportunities_private.plus_periods where user_id=auth.uid() and mode=p_mode and not revoked and starts_at<=now() and ends_at>now() order by starts_at limit 1;
 select coalesce(sum(coalesce(cost,reserved)),0) into used from opportunities_private.plus_requests where period_id=p.id;
 result:=jsonb_build_object('active',p.id is not null,'endsAt',p.ends_at,'remainingMicros',greatest(0,coalesce(p.budget_micros,0)-used),'price',99,
 'history',coalesce((select jsonb_agg(x.data order by x.created_at desc) from (select jsonb_build_object('id',r.id,'createdAt',r.created_at,'result',r.result) data,r.created_at from opportunities_private.plus_requests r join opportunities_private.plus_periods pp on pp.id=r.period_id where r.user_id=auth.uid() and pp.mode=p_mode and r.status='done' order by r.created_at desc limit 10)x),'[]'::jsonb),
 'orders',coalesce((select jsonb_agg(jsonb_build_object('reference',o.reference,'status',o.status,'createdAt',o.created_at) order by o.created_at desc) from (select * from opportunities_private.plus_orders where user_id=auth.uid() and mode=p_mode order by created_at desc limit 5)o),'[]'::jsonb));
 return result;
end $$;

-- Invoked only by the verified server. User-facing entry validates the fresh session and catalogue access first.
create function public.xelay_opportunities_plus_service(p_action text,p_user_id uuid,p_data jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare o opportunities_private.plus_orders; p opportunities_private.plus_periods; r opportunities_private.plus_requests; start_at timestamptz; mode_value text:=p_data->>'mode'; rid uuid;
begin
 if p_action in('order','reserve','finish','owned','claim') then
  if p_user_id is null or not exists(select 1 from auth.users where id=p_user_id and email_confirmed_at is not null and deleted_at is null and (banned_until is null or banned_until<=now())) then raise exception 'OPPORTUNITIES_FORBIDDEN'; end if;
 end if;
 if p_action='order' then
  if mode_value not in('live','test') or coalesce(length(p_data->>'termsVersion'),0) not between 1 and 100 then raise exception 'OPPORTUNITIES_INVALID_INPUT'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text,819));
  select * into o from opportunities_private.plus_orders where user_id=p_user_id and mode=mode_value and status='pending' and terms_version=p_data->>'termsVersion' and created_at>now()-interval '50 minutes' order by created_at desc limit 1;
  if o.reference is null then
   insert into opportunities_private.plus_orders(reference,user_id,mode,terms_version) values('xelay_opp_'||gen_random_uuid(),p_user_id,mode_value,p_data->>'termsVersion') returning * into o;
  end if;
  return to_jsonb(o)||jsonb_build_object('order_reference',o.reference,'product','opportunities_plus','group_id',null);
 elsif p_action='payment' then
  select * into o from opportunities_private.plus_orders where reference=p_data->>'reference' for update;
  if o.reference is null or o.mode is distinct from mode_value or (p_data->>'amount')::numeric is distinct from 99 or p_data->>'currency' is distinct from 'UAH' then raise exception 'OPPORTUNITIES_INVALID_PAYMENT'; end if;
  perform pg_advisory_xact_lock(hashtextextended(o.user_id::text,819));
  if p_data->>'status' in('Refunded','Voided') then
   update opportunities_private.plus_orders set status='refunded' where reference=o.reference;
   update opportunities_private.plus_periods set revoked=true where reference=o.reference;
  elsif p_data->>'status'='Approved' and o.status not in('paid','refunded') then
   select greatest(now(),coalesce(max(ends_at),now())) into start_at from opportunities_private.plus_periods where user_id=o.user_id and mode=o.mode and not revoked;
   insert into opportunities_private.plus_periods(reference,user_id,mode,starts_at,ends_at) values(o.reference,o.user_id,o.mode,start_at,start_at+interval '1 month');
   update opportunities_private.plus_orders set status='paid' where reference=o.reference;
  elsif p_data->>'status' in('Declined','Expired') and o.status='pending' then
   update opportunities_private.plus_orders set status='failed' where reference=o.reference;
  end if;
  return jsonb_build_object('accepted',true);
 elsif p_action in('owned','claim') then
  select * into o from opportunities_private.plus_orders where reference=p_data->>'reference' and user_id=p_user_id and mode=mode_value for update;
  if o.reference is null then raise exception 'OPPORTUNITIES_NOT_FOUND'; end if;
  if p_action='owned' then return jsonb_build_object('order_reference',o.reference); end if;
  if o.checked_at>now()-interval '60 seconds' then return 'false'; end if;
  update opportunities_private.plus_orders set checked_at=now() where reference=o.reference; return 'true';
 elsif p_action='reserve' then
  if mode_value not in('live','test') or coalesce(length(p_data->>'fingerprint'),0)<>64 then raise exception 'OPPORTUNITIES_INVALID_INPUT'; end if;
  rid:=(p_data->>'id')::uuid;
  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text,819));
  select * into r from opportunities_private.plus_requests where id=rid;
  if r.id is not null then
   if r.user_id<>p_user_id or r.fingerprint<>p_data->>'fingerprint' or not exists(select 1 from opportunities_private.plus_periods pp where pp.id=r.period_id and pp.mode=mode_value) then raise exception 'OPPORTUNITIES_FORBIDDEN'; end if;
   return jsonb_build_object('status',r.status,'result',r.result);
  end if;
  select * into p from opportunities_private.plus_periods where user_id=p_user_id and mode=mode_value and not revoked and starts_at<=now() and ends_at>now() order by starts_at limit 1 for update;
  if p.id is null then raise exception 'OPPORTUNITIES_PLUS_REQUIRED'; end if;
  -- A crashed invocation remains charged at its bounded reservation, never a free retry.
  update opportunities_private.plus_requests set status='failed',cost=reserved where user_id=p_user_id and status='running' and created_at<now()-interval '2 minutes';
  if exists(select 1 from opportunities_private.plus_requests where user_id=p_user_id and status='running') then raise exception 'OPPORTUNITIES_PLUS_BUSY'; end if;
  if (p_data->>'reserve')::bigint is null or (p_data->>'reserve')::bigint<1 or (select coalesce(sum(coalesce(cost,reserved)),0) from opportunities_private.plus_requests where period_id=p.id)+(p_data->>'reserve')::bigint>p.budget_micros then raise exception 'OPPORTUNITIES_PLUS_LIMIT'; end if;
  insert into opportunities_private.plus_requests(id,user_id,period_id,fingerprint,reserved) values(rid,p_user_id,p.id,p_data->>'fingerprint',(p_data->>'reserve')::bigint);
  return '{"status":"reserved"}';
 elsif p_action='finish' then
  select * into r from opportunities_private.plus_requests where id=(p_data->>'id')::uuid and user_id=p_user_id for update;
  if r.id is null then raise exception 'OPPORTUNITIES_NOT_FOUND'; end if;
  if r.status<>'running' then return jsonb_build_object('status',r.status); end if;
  if pg_column_size(p_data->'result')>20000 then raise exception 'OPPORTUNITIES_INVALID_INPUT'; end if;
  update opportunities_private.plus_requests set cost=coalesce((p_data->>'cost')::bigint,reserved),status=case when p_data->'result' is not null and p_data->'result'<>'null'::jsonb then 'done' else 'failed' end,result=p_data->'result' where id=r.id;
  return '{"ok":true}';
 end if;
 raise exception 'OPPORTUNITIES_INVALID_INPUT';
end $$;
revoke all on function public.xelay_opportunities_plus_state(text),public.xelay_opportunities_plus_service(text,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.xelay_opportunities_plus_state(text) to authenticated;
grant execute on function public.xelay_opportunities_plus_service(text,uuid,jsonb) to service_role;

create table opportunities_private.covers(
 id uuid primary key, company_id uuid not null references public.opportunities_companies(id), owner_id uuid not null references auth.users(id),
 name text not null check(length(name) between 1 and 160), path text not null unique,
 created_at timestamptz not null default now()
);
create index covers_company on opportunities_private.covers(company_id);
create index covers_owner on opportunities_private.covers(owner_id);
alter table opportunities_private.covers enable row level security;
revoke all on opportunities_private.covers from public,anon,authenticated,service_role;
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
 values('opportunities-covers','opportunities-covers',false,2097152,array['image/webp']) on conflict(id) do nothing;
-- No client storage write/read policies. Only normalized bytes from the server are stored.
create function public.xelay_opportunities_cover_access(p_company uuid default null,p_id uuid default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare c opportunities_private.covers;
begin
 perform opportunities_private.assert_actor();
 if p_id is null then
  if coalesce(public.xelay_opportunities_company_role(p_company),'') not in('owner','editor') then raise exception 'OPPORTUNITIES_FORBIDDEN'; end if;
  if (select count(*) from opportunities_private.covers where owner_id=auth.uid() and created_at>now()-interval '1 hour')>=20 then raise exception 'OPPORTUNITIES_LIMIT'; end if;
  return '{"allowed":true}';
 end if;
 select * into c from opportunities_private.covers where id=p_id;
 if c.id is null then raise exception 'OPPORTUNITIES_NOT_FOUND'; end if;
 if not (coalesce(public.xelay_opportunities_company_role(c.company_id),'') in('owner','editor') or opportunities_private.is_moderator()
  or (opportunities_private.catalog_access() and exists(select 1 from public.opportunities_items i join public.opportunities_companies co on co.id=i.company_id where i.company_id=c.company_id and i.data->'cover'->>'id'=c.id::text and i.status='approved' and co.status='approved'))) then raise exception 'OPPORTUNITIES_FORBIDDEN'; end if;
 return jsonb_build_object('path',c.path);
end $$;
create function public.xelay_opportunities_cover_register(p_id uuid,p_user uuid,p_company uuid,p_name text) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
 if not (exists(select 1 from public.opportunities_companies where id=p_company and owner_id=p_user) or exists(select 1 from public.opportunities_members where company_id=p_company and user_id=p_user and status='accepted' and role in('owner','editor'))) then raise exception 'OPPORTUNITIES_FORBIDDEN'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_user::text,820));
 if (select count(*) from opportunities_private.covers where owner_id=p_user and created_at>now()-interval '1 hour')>=20 then raise exception 'OPPORTUNITIES_LIMIT'; end if;
 insert into opportunities_private.covers(id,owner_id,company_id,name,path) values(p_id,p_user,p_company,left(p_name,160),p_company::text||'/'||p_id::text||'.webp');
 return jsonb_build_object('id',p_id,'companyId',p_company,'name',left(p_name,160));
end $$;
-- Preserve all previous consent, revision, moderation and attachment checks.
alter function public.xelay_opportunities_command(jsonb) rename to xelay_opportunities_command_before_covers;
alter function public.xelay_opportunities_command_before_covers(jsonb) set schema opportunities_private;
revoke all on function opportunities_private.xelay_opportunities_command_before_covers(jsonb) from public,anon,authenticated,service_role;
create function public.xelay_opportunities_command(p_command jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare c opportunities_private.covers; result jsonb; item jsonb:=p_command->'opportunity';
begin
 perform opportunities_private.assert_actor();
 if p_command->>'type'='opportunity.submit' then
  select data into item from public.opportunities_items where id=(p_command->>'id')::uuid;
  if item->>'kind'='event' and (coalesce(item->>'startsAt','')='' or (item->>'format'<>'remote' and coalesce(btrim(item->>'city'),'')='')) then raise exception 'OPPORTUNITIES_INVALID_INPUT'; end if;
  item:=p_command->'opportunity';
 end if;
 if p_command->>'type'='opportunity.save' and item->'cover' is not null and item->'cover'<>'null'::jsonb then
  select * into c from opportunities_private.covers where id=(item->'cover'->>'id')::uuid and company_id=(item->>'companyId')::uuid;
  if c.id is null then raise exception 'OPPORTUNITIES_FILE_INVALID'; end if;
 end if;
 result:=opportunities_private.xelay_opportunities_command_before_covers(p_command);
 if p_command->>'type'='opportunity.save' then
  update public.opportunities_items set data=jsonb_set(data,'{cover}',case when c.id is null then 'null'::jsonb else jsonb_build_object('id',c.id,'companyId',c.company_id,'name',c.name) end) where id=(item->>'id')::uuid;
  return public.xelay_opportunities_workspace();
 end if;
 return result;
end $$;
revoke all on function public.xelay_opportunities_cover_access(uuid,uuid),public.xelay_opportunities_cover_register(uuid,uuid,uuid,text),public.xelay_opportunities_command(jsonb) from public,anon,authenticated,service_role;
grant execute on function public.xelay_opportunities_cover_access(uuid,uuid),public.xelay_opportunities_command(jsonb) to authenticated;
grant execute on function public.xelay_opportunities_cover_register(uuid,uuid,uuid,text) to service_role;
commit;
