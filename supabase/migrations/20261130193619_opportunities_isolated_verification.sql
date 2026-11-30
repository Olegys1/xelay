begin;
-- Explicit, expiring verification accounts. No client can enroll itself.
create table opportunities_private.qa_accounts (
 user_id uuid primary key references auth.users(id),
 created_at timestamptz not null default now(),
 expires_at timestamptz not null,
 check(expires_at>created_at and expires_at<=created_at+interval '72 hours')
);
create table opportunities_private.qa_companies (
 company_id uuid primary key references public.opportunities_companies(id)
);
alter table opportunities_private.qa_accounts enable row level security;
alter table opportunities_private.qa_companies enable row level security;
revoke all on opportunities_private.qa_accounts,opportunities_private.qa_companies from public,anon,authenticated,service_role;

create function opportunities_private.qa_active(p_user uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from opportunities_private.qa_accounts q join auth.users u on u.id=q.user_id
 where q.user_id=p_user and q.expires_at>now() and u.email_confirmed_at is not null and u.deleted_at is null
 and (u.banned_until is null or u.banned_until<=now()))
$$;
create function opportunities_private.qa_company_visible(p_company uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select not exists(select 1 from opportunities_private.qa_companies where company_id=p_company)
 or opportunities_private.qa_active(auth.uid()) or opportunities_private.is_moderator()
 or public.xelay_opportunities_company_role(p_company) is not null
$$;
revoke all on function opportunities_private.qa_active(uuid),opportunities_private.qa_company_visible(uuid) from public,anon,authenticated,service_role;

-- Filter before data leaves the security-definer workspace; direct table access is already revoked.
do $$
declare d text;
begin
 d:=pg_get_functiondef('opportunities_private.workspace()'::regprocedure);
 if position('from public.opportunities_companies c where v_admin' in d)=0
  or position('where v_admin or i.company_id=any(v_companies)' in d)=0 then raise exception 'OPPORTUNITIES_QA_WORKSPACE_DRIFT'; end if;
 d:=replace(d,'from public.opportunities_companies c where v_admin','from public.opportunities_companies c where opportunities_private.qa_company_visible(c.id) and (v_admin');
 d:=replace(d,'or (v_access and c.status=''approved''))','or (v_access and c.status=''approved'')))');
 d:=replace(d,'where v_admin or i.company_id=any(v_companies)','where opportunities_private.qa_company_visible(i.company_id) and (v_admin or i.company_id=any(v_companies)');
 d:=replace(d,'a.student_id=v_uid)),''[]''::jsonb)','a.student_id=v_uid))),''[]''::jsonb)');
 execute d;
end $$;

-- Guard direct mutations as well as the catalogue. QA organizations cannot advertise.
alter function public.xelay_opportunities_command(jsonb) rename to command_before_qa;
alter function public.command_before_qa(jsonb) set schema opportunities_private;
revoke all on function opportunities_private.command_before_qa(jsonb) from public,anon,authenticated,service_role;
create function public.xelay_opportunities_command(p_command jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare kind text:=p_command->>'type'; cid uuid; iid uuid;
begin
 perform opportunities_private.assert_actor();
 if kind like 'company.%' then cid:=coalesce((p_command->>'id')::uuid,(p_command->'company'->>'id')::uuid);
 elsif kind like 'opportunity.%' then
  if kind='opportunity.save' then cid:=(p_command->'opportunity'->>'companyId')::uuid;
  else select company_id into cid from public.opportunities_items where id=(p_command->>'id')::uuid; end if;
 elsif kind in('application.submit','saved.toggle','hidden.toggle','report.submit') then
  iid:=coalesce((p_command->>'opportunityId')::uuid,(p_command->>'id')::uuid);
  select company_id into cid from public.opportunities_items where id=iid;
 elsif kind='campaign.save' then cid:=(p_command->'campaign'->>'companyId')::uuid;
 end if;
 if cid is not null and not opportunities_private.qa_company_visible(cid) then raise exception 'OPPORTUNITIES_NOT_FOUND'; end if;
 if kind='campaign.save' and exists(select 1 from opportunities_private.qa_companies where company_id=cid) then raise exception 'OPPORTUNITIES_FORBIDDEN'; end if;
 return opportunities_private.command_before_qa(p_command);
end $$;
revoke all on function public.xelay_opportunities_command(jsonb) from public,anon,authenticated,service_role;
grant execute on function public.xelay_opportunities_command(jsonb) to authenticated;

-- Exclude QA entirely from outgoing digests, including jobs queued before this migration.
do $$
declare signature text; d text;
begin
 foreach signature in array array['public.xelay_prepare_opportunities_digest()','public.xelay_opportunities_digest_context(uuid,uuid)'] loop
  d:=pg_get_functiondef(signature::regprocedure);
  if position('c.status=''approved''' in d)=0 then raise exception 'OPPORTUNITIES_QA_DIGEST_DRIFT'; end if;
  execute replace(d,'c.status=''approved''','c.status=''approved'' and not exists(select 1 from opportunities_private.qa_companies qa where qa.company_id=c.id)');
 end loop;
 d:=pg_get_functiondef('opportunities_private.legacy_can_read_file(text)'::regprocedure);
 if position('i.status=''approved'' and c.status=''approved''' in d)=0 then raise exception 'OPPORTUNITIES_QA_FILES_DRIFT'; end if;
 execute replace(d,'i.status=''approved'' and c.status=''approved''','i.status=''approved'' and c.status=''approved'' and opportunities_private.qa_company_visible(c.id)');
 d:=pg_get_functiondef('public.xelay_opportunities_cover_access(uuid,uuid)'::regprocedure);
 if position('if c.id is null then' in d)=0 then raise exception 'OPPORTUNITIES_QA_COVER_DRIFT'; end if;
 execute replace(d,'if c.id is null then','if c.id is null or not opportunities_private.qa_company_visible(c.company_id) then');
end $$;

alter function public.xelay_opportunities_plus_state(text) rename to plus_state_before_qa;
alter function public.plus_state_before_qa(text) set schema opportunities_private;
revoke all on function opportunities_private.plus_state_before_qa(text) from public,anon,authenticated,service_role;
create function public.xelay_opportunities_plus_state(p_mode text) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
 return opportunities_private.plus_state_before_qa(p_mode)||jsonb_build_object('qaTest',opportunities_private.qa_active(auth.uid()));
end $$;
revoke all on function public.xelay_opportunities_plus_state(text) from public,anon,authenticated,service_role;
grant execute on function public.xelay_opportunities_plus_state(text) to authenticated;

-- A callback from the public test merchant may affect only an explicitly enrolled QA order.
create function public.xelay_opportunities_qa_order(p_reference text) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from opportunities_private.plus_orders o join opportunities_private.qa_accounts q on q.user_id=o.user_id
 where o.reference=p_reference and o.mode='test' and o.created_at>=q.created_at
 and opportunities_private.qa_active(o.user_id))
$$;
revoke all on function public.xelay_opportunities_qa_order(text) from public,anon,authenticated,service_role;
grant execute on function public.xelay_opportunities_qa_order(text) to service_role;

alter function public.xelay_opportunities_plus_service(text,uuid,jsonb) rename to plus_service_before_qa;
alter function public.plus_service_before_qa(text,uuid,jsonb) set schema opportunities_private;
revoke all on function opportunities_private.plus_service_before_qa(text,uuid,jsonb) from public,anon,authenticated,service_role;
create function public.xelay_opportunities_plus_service(p_action text,p_user_id uuid,p_data jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare q opportunities_private.qa_accounts;
begin
 select * into q from opportunities_private.qa_accounts where user_id=p_user_id;
 if q.user_id is not null and p_action in('order','reserve','owned','claim') then
  if not opportunities_private.qa_active(p_user_id) or p_data->>'mode' is distinct from 'test' then raise exception 'OPPORTUNITIES_FORBIDDEN'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text,819));
  if p_action='order' and exists(select 1 from opportunities_private.plus_orders where user_id=p_user_id and mode='test' and created_at>=q.created_at
    and (status<>'pending' or created_at<=now()-interval '50 minutes')) then raise exception 'OPPORTUNITIES_LIMIT'; end if;
 end if;
 if p_action='payment' and exists(select 1 from opportunities_private.plus_orders o join opportunities_private.qa_accounts a on a.user_id=o.user_id where o.reference=p_data->>'reference')
  and not public.xelay_opportunities_qa_order(p_data->>'reference') then raise exception 'OPPORTUNITIES_FORBIDDEN'; end if;
 return opportunities_private.plus_service_before_qa(p_action,p_user_id,p_data);
end $$;
revoke all on function public.xelay_opportunities_plus_service(text,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.xelay_opportunities_plus_service(text,uuid,jsonb) to service_role;
commit;
