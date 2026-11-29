begin;
alter table teaching_exam_private.settings add column launch_mode text not null default 'manual' check(launch_mode in('manual','managed'));
alter table teaching_exam_private.settings add column exit_policy text not null default 'after_submit' check(exit_policy in('after_submit','teacher_code'));
alter table teaching_exam_private.settings add column quit_code text not null default encode(extensions.gen_random_bytes(8),'hex');
create table teaching_exam_private.launches(
 ticket_hash text primary key check(ticket_hash ~ '^[a-f0-9]{64}$'),
 test_id uuid not null references public.teaching_tests(id) on delete cascade,
 group_id uuid not null, claims jsonb not null, created_at timestamptz not null default now(),
 expires_at timestamptz not null default now()+interval '5 minutes',
 session_expires_at timestamptz not null default now()+interval '8 hours',
 config_key text, configuration jsonb, quit_url text, settings_fingerprint text not null,
 consumed_at timestamptz, session_hash text unique, device text
);
alter table teaching_exam_private.launches enable row level security;
create index teaching_seb_launch_user on teaching_exam_private.launches((claims->>'sub'),created_at);
revoke all on teaching_exam_private.launches from public,anon,authenticated,service_role;

create or replace function teaching_exam_private.save_settings(p_id uuid,p_definition jsonb,p_source uuid default null)
returns void language plpgsql security definer set search_path='' as $$
declare mode text; keys text[]; launch text; policy text; old teaching_exam_private.settings%rowtype; current_settings teaching_exam_private.settings%rowtype;
begin
 select * into current_settings from teaching_exam_private.settings where test_id=p_id;
 select * into old from teaching_exam_private.settings where test_id=coalesce(p_source,p_id);
 mode:=coalesce(p_definition->>'testing_mode',old.mode,'standard');
 launch:=coalesce(p_definition->>'exam_launch',old.launch_mode,'managed');
 policy:=coalesce(p_definition->>'exam_exit_policy',old.exit_policy,'after_submit');
 keys:=case when p_definition='{}'::jsonb then old.browser_keys else coalesce(current_settings.browser_keys,old.browser_keys) end;
 if p_definition?'exam_browser_keys' then
  if jsonb_typeof(p_definition->'exam_browser_keys')<>'array' then raise exception 'TEST_EXAM_CONFIG_INVALID';end if;
  select array_agg(lower(value)) into keys from jsonb_array_elements_text(p_definition->'exam_browser_keys');
 end if;
 keys:=case when launch='managed' then '{}'::text[] else coalesce(keys,'{}') end;
 if mode not in('standard','exam') or launch not in('manual','managed') or policy not in('after_submit','teacher_code')
  or cardinality(keys)>8 or exists(select 1 from unnest(keys) k where k !~ '^[a-f0-9]{64}$') then raise exception 'TEST_EXAM_CONFIG_INVALID';end if;
 if mode='exam' and launch='manual' and cardinality(keys)=0 then raise exception 'TEST_EXAM_CONFIG_REQUIRED';end if;
 if exists(select 1 from public.teaching_test_attempts where test_id=p_id) and
  (mode is distinct from coalesce(current_settings.mode,'standard') or keys is distinct from coalesce(current_settings.browser_keys,'{}')
   or launch is distinct from current_settings.launch_mode or policy is distinct from current_settings.exit_policy) then raise exception 'TEST_IMMUTABLE';end if;
 insert into teaching_exam_private.settings(test_id,mode,browser_keys,launch_mode,exit_policy)
 values(p_id,mode,keys,launch,policy) on conflict(test_id) do update set mode=excluded.mode,browser_keys=excluded.browser_keys,launch_mode=excluded.launch_mode,exit_policy=excluded.exit_policy;
end $$;

alter function public.xelay_private_test_view(public.teaching_tests,uuid,boolean) rename to xelay_private_test_view_before_managed_seb;
create function public.xelay_private_test_view(p_test public.teaching_tests,p_user uuid,p_full boolean)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb; draft_id uuid; flags jsonb;
begin
 result:=public.xelay_private_test_view_before_managed_seb(p_test,p_user,p_full);
 select jsonb_build_object('exam_launch',launch_mode,'exam_exit_policy',exit_policy,'exam_configured',mode='exam' and (launch_mode='managed' or cardinality(browser_keys)>0)) into flags from teaching_exam_private.settings where test_id=p_test.id;
 result:=result||coalesce(flags,'{}');
 if p_full and jsonb_typeof(result->'publication_draft'->'definition')='object' then
  select draft_test_id into draft_id from public.teaching_test_publication_drafts where test_id=p_test.id;
  select jsonb_build_object('exam_launch',launch_mode,'exam_exit_policy',exit_policy,'exam_configured',mode='exam' and (launch_mode='managed' or cardinality(browser_keys)>0)) into flags from teaching_exam_private.settings where test_id=draft_id;
  result:=jsonb_set(result,'{publication_draft,definition}',(result->'publication_draft'->'definition')||coalesce(flags,'{}'));
 end if;
 return result;
end $$;

create or replace function public.xelay_teaching_test_mutate(p_action text,p_payload jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare uid uuid:=public.xelay_teaching_assert_user(); id uuid:=(p_payload->>'id')::uuid;
 selected uuid; a uuid; result jsonb; payload jsonb:=p_payload;
 draft_id uuid; published_id uuid; r record; security_definition jsonb;
begin
 if p_action in('start','save_answer','navigate','finish','record_tab_exit') then
  selected:=public.xelay_private_publication_preferred(id,uid,(p_payload->>'group_id')::uuid);
  if p_payload?'attempt_id' then
   select at.test_id into selected from public.teaching_test_attempts at where at.id=(p_payload->>'attempt_id')::uuid and at.user_id=uid;
  end if;
  perform teaching_exam_private.check_browser(selected);
  select at.id into a from public.teaching_test_attempts at where at.test_id=selected and user_id=uid and status='in_progress';
  if a is not null then perform teaching_exam_private.bind(a);end if;
 end if;
 if p_action='save_test' then
  if coalesce(payload->>'testing_mode',(select mode from teaching_exam_private.settings where test_id=id))='exam' then
   payload:=payload||'{"restrict_tab_switch":true,"discourage_capture":true,"restrict_copy":true,"shuffle_questions":true,"shuffle_answers":true,"allow_skip":false,"allow_return":false,"allow_external_links":false}'::jsonb;
  end if;
  payload:=payload-array['testing_mode','exam_browser_keys','exam_configured','exam_launch','exam_exit_policy'];
 end if;
 if p_action='save_published_draft' then
  if coalesce(payload->'definition'->>'testing_mode',(select mode from teaching_exam_private.settings where test_id=id))='exam' then
   payload:=jsonb_set(payload,'{definition}',(payload->'definition')||'{"restrict_tab_switch":true,"discourage_capture":true,"restrict_copy":true,"shuffle_questions":true,"shuffle_answers":true,"allow_skip":false,"allow_return":false,"allow_external_links":false}'::jsonb);
  end if;
  payload:=jsonb_set(payload,'{definition}',(payload->'definition')-array['testing_mode','exam_browser_keys','exam_configured','exam_launch','exam_exit_policy']);
 end if;
 if p_action='republish_test' then
  select draft_test_id into draft_id from public.teaching_test_publication_drafts where test_id=id;
  select jsonb_build_object('testing_mode',mode,'exam_browser_keys',to_jsonb(browser_keys),'exam_launch',launch_mode,'exam_exit_policy',exit_policy) into security_definition
   from teaching_exam_private.settings where test_id=draft_id;
 end if;
 result:=public.xelay_private_test_mutate_before_device(p_action,payload);
 if p_action='save_test' then
  perform teaching_exam_private.save_settings(id,p_payload);
  return public.xelay_teaching_test(id);
 elsif p_action='save_published_draft' then
  select draft_test_id into draft_id from public.teaching_test_publication_drafts where test_id=id;
  perform teaching_exam_private.save_settings(draft_id,p_payload->'definition',id);
  return public.xelay_teaching_test(id);
 elsif p_action='republish_test' and draft_id is not null then
  published_id:=(result->'test'->>'id')::uuid;
  perform teaching_exam_private.save_settings(published_id,coalesce(security_definition,'{}'));
  result:=jsonb_set(result,'{test}',public.xelay_private_test_view(
   (select t from public.teaching_tests t where t.id=published_id),uid,true));
 end if;
 if p_action in('grant_retake','republish_test') then
  for r in select g.child_test_id,g.parent_test_id from public.teaching_test_retake_grants g
   where g.parent_test_id in(select public.xelay_private_publication_tests((p_payload->>'id')::uuid))
    and not exists(select 1 from teaching_exam_private.settings s where s.test_id=g.child_test_id) loop
   perform teaching_exam_private.save_settings(r.child_test_id,'{}',r.parent_test_id);
  end loop;
 end if;
 return result;
end $$;



create function public.xelay_teaching_seb_exit_code(p_test_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare uid uuid:=public.xelay_teaching_assert_user(); t public.teaching_tests%rowtype; s teaching_exam_private.settings%rowtype;
begin
 select * into t from public.teaching_tests where id=p_test_id;
 if t.id is null or not public.xelay_private_test_staff(t,uid,'assignments') then raise exception 'TEST_FORBIDDEN';end if;
 select * into s from teaching_exam_private.settings where test_id=p_test_id and mode='exam' and launch_mode='managed';
 if not found then raise exception 'TEST_EXAM_CONFIG_REQUIRED';end if;
 return jsonb_build_object('code',s.quit_code,'policy',s.exit_policy);
end $$;
revoke all on function public.xelay_teaching_seb_exit_code(uuid) from public,anon;
grant execute on function public.xelay_teaching_seb_exit_code(uuid) to authenticated;

create function teaching_exam_private.check_source(p_claims jsonb)
returns void language plpgsql security definer set search_path='' as $$
declare saved_claims text:=current_setting('request.jwt.claims',true);
begin
 if p_claims->>'role' is distinct from 'authenticated' or not exists(
  select 1 from auth.sessions s where s.id=(p_claims->>'session_id')::uuid and s.user_id=(p_claims->>'sub')::uuid
  and (s.not_after is null or s.not_after>now())) then raise exception 'TEST_DEVICE_REQUIRED';end if;
 if exists(select 1 from auth.mfa_factors where user_id=(p_claims->>'sub')::uuid and status='verified')
  and p_claims->>'aal' is distinct from 'aal2' then raise exception 'TEST_MFA_REQUIRED';end if;
 perform set_config('request.jwt.claims',p_claims::text,true);
 if public.xelay_teaching_assert_user() is distinct from (p_claims->>'sub')::uuid then raise exception 'TEST_FORBIDDEN';end if;
 perform set_config('request.jwt.claims',coalesce(saved_claims,''),true);
end $$;

-- This dispatcher is service-only. The API verifies prepare claims with Auth;
-- all later identity comes exclusively from a redeemed, scoped capability.
create function public.xelay_teaching_seb_control(p_action text,p_data jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare l teaching_exam_private.launches%rowtype; s teaching_exam_private.settings%rowtype;
 t public.teaching_tests%rowtype; verified_claims jsonb; uid uuid; selected_id uuid; gid uuid; result jsonb; payload jsonb;
 previous_claims text:=current_setting('request.jwt.claims',true); previous_headers text:=current_setting('request.headers',true);
 previous_exam text:=current_setting('xelay.exam.test',true); request_device text:=p_data->>'device'; action text:=p_data->>'action';
begin
 if auth.role() is distinct from 'service_role' then raise exception 'TEST_FORBIDDEN';end if;
 if p_action='prepare' then
  verified_claims:=p_data->'claims';perform teaching_exam_private.check_source(verified_claims);uid:=(verified_claims->>'sub')::uuid;gid:=(p_data->>'group_id')::uuid;
  selected_id:=public.xelay_private_publication_preferred((p_data->>'test_id')::uuid,uid,gid);
  select * into t from public.teaching_tests where id=selected_id;
  select * into s from teaching_exam_private.settings where test_id=selected_id;
  if t.id is null or t.status<>'published' or s.mode is distinct from 'exam' or s.launch_mode is distinct from 'managed'
   or gid is null or not public.xelay_private_test_allows(t,uid,gid)
   or public.xelay_private_test_staff(t,uid,'assignments') or public.xelay_private_test_staff(t,uid,'grades') then raise exception 'TEST_FORBIDDEN';end if;
  perform pg_advisory_xact_lock(hashtextextended(uid::text,581));
  if (select count(*) from teaching_exam_private.launches where claims->>'sub'=uid::text and created_at>now()-interval '10 minutes')>=10 then raise exception 'TEST_CODE_RATE_LIMITED';end if;
  if p_data->>'ticket_hash' is null or p_data->>'ticket_hash' !~ '^[a-f0-9]{64}$' then raise exception 'TEST_INVALID_INPUT';end if;
  insert into teaching_exam_private.launches(ticket_hash,test_id,group_id,claims,settings_fingerprint) values(p_data->>'ticket_hash',selected_id,gid,verified_claims,md5(to_jsonb(s)::text));
  return jsonb_build_object('quit_code',s.quit_code,'exit_policy',s.exit_policy);
 elsif p_action in('configure','download','redeem') then
  select * into l from teaching_exam_private.launches where ticket_hash=p_data->>'ticket_hash' for update;
  if not found or l.consumed_at is not null or l.expires_at<=now() then raise exception 'TEST_SEB_LAUNCH_EXPIRED';end if;
 elsif p_action='request' then
  select * into l from teaching_exam_private.launches where session_hash=p_data->>'session_hash' for update;
  if not found or l.consumed_at is null or l.session_expires_at<=now() then raise exception 'TEST_SEB_SESSION_EXPIRED';end if;
 else raise exception 'TEST_FORBIDDEN';end if;
 perform teaching_exam_private.check_source(l.claims);
 select * into s from teaching_exam_private.settings where test_id=l.test_id;
 if s.mode is distinct from 'exam' or s.launch_mode is distinct from 'managed' or md5(to_jsonb(s)::text) is distinct from l.settings_fingerprint then raise exception 'TEST_SEB_LAUNCH_EXPIRED';end if;
 if p_action='configure' then
  if l.config_key is not null or p_data->>'config_key' is null or p_data->>'config_key' !~ '^[a-f0-9]{64}$'
   or jsonb_typeof(p_data->'configuration') is distinct from 'object' then raise exception 'TEST_INVALID_INPUT';end if;
  update teaching_exam_private.launches set config_key=p_data->>'config_key',configuration=p_data->'configuration',quit_url=p_data->'configuration'->>'quitURL' where ticket_hash=l.ticket_hash;
  return '{"ok":true}';
 elsif p_action='download' then
  if l.config_key is null then raise exception 'TEST_EXAM_UNAVAILABLE';end if;
  return l.configuration;
 end if;
 if request_device is null or request_device !~ '^[a-f0-9]{64}$' or l.config_key is null or p_data->>'proof' is null
  or p_data->>'proof' !~ '^[a-f0-9]{64}$' or p_data->>'url' is null or length(p_data->>'url')>2048
  or encode(extensions.digest((p_data->>'url')||l.config_key,'sha256'),'hex')<>p_data->>'proof' then raise exception 'TEST_EXAM_BROWSER_REQUIRED';end if;
 if p_action='redeem' then
  if p_data->>'session_hash' is null or p_data->>'session_hash' !~ '^[a-f0-9]{64}$' then raise exception 'TEST_INVALID_INPUT';end if;
  update teaching_exam_private.launches set consumed_at=now(),session_hash=p_data->>'session_hash',device=request_device,configuration=null where ticket_hash=l.ticket_hash;
  return jsonb_build_object('test_id',l.test_id,'group_id',l.group_id,'user_id',l.claims->>'sub');
 end if;
 if l.device<>request_device then raise exception 'TEST_DEVICE_MISMATCH';end if;
 if action='session' then return jsonb_build_object('test_id',l.test_id,'group_id',l.group_id,'user_id',l.claims->>'sub');end if;
 if action not in('detail','image','start','save_answer','navigate','finish','record_tab_exit','exit') or action is null then raise exception 'TEST_FORBIDDEN';end if;
 payload:=coalesce(p_data->'payload','{}');uid:=(l.claims->>'sub')::uuid;
 if (payload?'id' and (payload->>'id')::uuid is distinct from l.test_id)
  or (payload?'group_id' and (payload->>'group_id')::uuid is distinct from l.group_id)
  or (payload?'expected_user_id' and (payload->>'expected_user_id')::uuid is distinct from uid)
  or (payload?'attempt_id' and not exists(select 1 from public.teaching_test_attempts where id=(payload->>'attempt_id')::uuid and test_id=l.test_id and user_id=uid and group_id=l.group_id)) then raise exception 'TEST_FORBIDDEN';end if;
 perform set_config('request.jwt.claims',l.claims::text,true);
 perform set_config('request.headers',jsonb_build_object('x-xelay-test-device',request_device)::text,true);
 perform set_config('xelay.exam.test',l.test_id::text,true);
 if action='image' then
  if not exists(select 1 from public.teaching_test_attempts where id=teaching_exam_private.image_attempt((payload->>'image_id')::uuid) and test_id=l.test_id) then raise exception 'TEST_FORBIDDEN';end if;
  result:=to_jsonb(public.xelay_teaching_test_question_image((payload->>'image_id')::uuid));
 elsif action in('detail','exit') then
  result:=public.xelay_teaching_test(l.test_id);
  if action='exit' then
   select * into s from teaching_exam_private.settings where test_id=l.test_id;
   if s.exit_policy<>'after_submit' or coalesce(result->'attempt'->>'status','')<>'submitted' then raise exception 'TEST_SEB_EXIT_LOCKED';end if;
   result:=jsonb_build_object('quit_url',l.quit_url);
  end if;
 else result:=public.xelay_teaching_test_mutate(action,payload||jsonb_build_object('id',l.test_id,'expected_user_id',uid,'group_id',l.group_id));end if;
 perform set_config('request.jwt.claims',coalesce(previous_claims,''),true);
 perform set_config('request.headers',coalesce(previous_headers,''),true);
 perform set_config('xelay.exam.test',coalesce(previous_exam,''),true);
 return result;
end $$;
revoke all on all functions in schema teaching_exam_private from public,anon,authenticated,service_role;
revoke all on function public.xelay_private_test_view(public.teaching_tests,uuid,boolean) from public,anon,authenticated,service_role;
revoke all on function public.xelay_private_test_view_before_managed_seb(public.teaching_tests,uuid,boolean) from public,anon,authenticated,service_role;
revoke all on function public.xelay_teaching_seb_control(text,jsonb) from public,anon,authenticated;
grant execute on function public.xelay_teaching_seb_control(text,jsonb) to service_role;
commit;
