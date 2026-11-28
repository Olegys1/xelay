begin;
set local lock_timeout='5s';
set local statement_timeout='90s';

create schema teaching_exam_private;
revoke all on schema teaching_exam_private from public,anon,authenticated,service_role;
create table teaching_exam_private.settings(
 test_id uuid primary key references public.teaching_tests(id) on delete cascade,
 mode text not null check(mode in('standard','exam')),
 browser_keys text[] not null default '{}',
 check(cardinality(browser_keys)<=8)
);
create table teaching_exam_private.bindings(
 attempt_id uuid primary key references public.teaching_test_attempts(id) on delete cascade,
 session_id uuid not null, device_hash text not null,
 bound_at timestamptz not null default clock_timestamp()
);
alter table teaching_exam_private.settings enable row level security;
alter table teaching_exam_private.bindings enable row level security;
revoke all on all tables in schema teaching_exam_private from public,anon,authenticated,service_role;

create function teaching_exam_private.matches(p_attempt uuid)
returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from teaching_exam_private.bindings b where b.attempt_id=p_attempt
  and b.session_id::text=auth.jwt()->>'session_id'
  and b.device_hash=encode(extensions.digest(coalesce(
   nullif(current_setting('request.headers',true),'')::jsonb->>'x-xelay-test-device',''),'sha256'),'hex'))
$$;

create function teaching_exam_private.check_browser(p_test uuid)
returns void language plpgsql stable security definer set search_path='' as $$
begin
 if exists(select 1 from teaching_exam_private.settings where test_id=p_test and mode='exam')
  and coalesce(current_setting('xelay.exam.test',true),'')<>p_test::text then
  raise exception 'TEST_EXAM_BROWSER_REQUIRED' using errcode='42501';
 end if;
end $$;

create function teaching_exam_private.bind(p_attempt uuid)
returns void language plpgsql volatile security definer set search_path='' as $$
declare a public.teaching_test_attempts%rowtype; device text;
 sid uuid:=nullif(auth.jwt()->>'session_id','')::uuid;
begin
 select * into a from public.teaching_test_attempts where id=p_attempt;
 if a.user_id is distinct from auth.uid() then raise exception 'TEST_FORBIDDEN' using errcode='42501';end if;
 if a.status<>'in_progress' or exists(select 1 from public.teaching_tests where id=a.test_id and qa_own_attempt) then return;end if;
 perform teaching_exam_private.check_browser(a.test_id);
 device:=nullif(current_setting('request.headers',true),'')::jsonb->>'x-xelay-test-device';
 if sid is null or device is null or device !~ '^[a-f0-9]{64}$' then
  raise exception 'TEST_DEVICE_REQUIRED' using errcode='42501';end if;
 insert into teaching_exam_private.bindings(attempt_id,session_id,device_hash)
 values(a.id,sid,encode(extensions.digest(device,'sha256'),'hex')) on conflict do nothing;
 if not teaching_exam_private.matches(a.id) then raise exception 'TEST_DEVICE_MISMATCH' using errcode='42501';end if;
end $$;

create function teaching_exam_private.bind_new_attempt()
returns trigger language plpgsql security definer set search_path='' as $$
begin perform teaching_exam_private.bind(new.id);return new;end $$;
create trigger teaching_exam_bind_attempt after insert on public.teaching_test_attempts
 for each row execute function teaching_exam_private.bind_new_attempt();

alter function public.xelay_private_test_view(public.teaching_tests,uuid,boolean)
 rename to xelay_private_test_view_before_device;
create function public.xelay_private_test_view(p_test public.teaching_tests,p_user uuid,p_full boolean)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb; draft_id uuid;
begin
 result:=public.xelay_private_test_view_before_device(p_test,p_user,p_full)
 ||jsonb_build_object('testing_mode',coalesce((select mode from teaching_exam_private.settings where test_id=p_test.id),'standard'),
 'exam_configured',exists(select 1 from teaching_exam_private.settings where test_id=p_test.id and cardinality(browser_keys)>0));
 if p_full and jsonb_typeof(result->'publication_draft'->'definition')='object' then
  select draft_test_id into draft_id from public.teaching_test_publication_drafts where test_id=p_test.id;
  result:=jsonb_set(result,'{publication_draft,definition}',(result->'publication_draft'->'definition')
   ||jsonb_build_object('testing_mode',coalesce((select mode from teaching_exam_private.settings where test_id=draft_id),'standard'),
    'exam_configured',exists(select 1 from teaching_exam_private.settings where test_id=draft_id and cardinality(browser_keys)>0)));
 end if;
 return result;
end
$$;

-- List and history paths must not become an alternative route to active questions.
alter function public.xelay_private_test_attempt_view(public.teaching_test_attempts,public.teaching_tests,boolean)
 rename to xelay_private_test_attempt_view_before_device;
create function public.xelay_private_test_attempt_view(p_attempt public.teaching_test_attempts,p_test public.teaching_tests,p_full boolean)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
 result:=public.xelay_private_test_attempt_view_before_device(p_attempt,p_test,p_full);
 if not p_full and p_attempt.status='in_progress' and not p_test.qa_own_attempt and
  (not teaching_exam_private.matches(p_attempt.id) or
   exists(select 1 from teaching_exam_private.settings where test_id=p_test.id and mode='exam')
    and coalesce(current_setting('xelay.exam.test',true),'')<>p_test.id::text) then
  result:=result-array['current_question','questions','answers','question_results'];
 end if;
 return result;
end $$;

alter function public.xelay_teaching_test(uuid) rename to xelay_private_test_detail_before_device;
create function public.xelay_teaching_test(p_test_id uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare uid uuid:=public.xelay_teaching_assert_user(); t public.teaching_tests%rowtype; a uuid; selected uuid;
begin
 selected:=public.xelay_private_publication_preferred(p_test_id,uid);
 select * into t from public.teaching_tests where id=selected;
 if not (public.xelay_private_test_staff(t,uid,'assignments') or public.xelay_private_test_staff(t,uid,'grades')) then
  select id into a from public.teaching_test_attempts where test_id=selected and user_id=uid and status='in_progress';
  if a is not null then perform teaching_exam_private.bind(a);end if;
 end if;
 return public.xelay_private_test_detail_before_device(p_test_id);
end $$;

create function teaching_exam_private.image_attempt(p_image uuid)
returns uuid language sql stable security definer set search_path='' as $$
 select a.id from public.teaching_test_attempts a join public.teaching_tests t on t.id=a.test_id
 where a.user_id=auth.uid() and a.status='in_progress' and a.expires_at>statement_timestamp()
  and t.status='published' and public.xelay_private_test_allows(t,auth.uid(),a.group_id)
  and ((a.questions->a.current_index)@>jsonb_build_object('images',jsonb_build_array(jsonb_build_object('id',p_image)))
   or (a.questions->a.current_index)@>jsonb_build_object('options',jsonb_build_array(
    jsonb_build_object('images',jsonb_build_array(jsonb_build_object('id',p_image))))))
 order by teaching_exam_private.matches(a.id) desc,a.id limit 1
$$;
alter function public.xelay_teaching_test_question_image(uuid) rename to xelay_private_test_image_before_device;
create function public.xelay_teaching_test_question_image(p_image_id uuid)
returns text language plpgsql volatile security definer set search_path='' as $$
declare uid uuid:=public.xelay_teaching_assert_user(); img public.teaching_test_question_images%rowtype; a uuid;
begin
 select * into img from public.teaching_test_question_images where id=p_image_id;
 if not found then raise exception 'TEST_FORBIDDEN' using errcode='42501';end if;
 if not public.xelay_private_test_question_image_staff_can_read(img.id,img.course_id,img.created_by,uid) then
  a:=teaching_exam_private.image_attempt(p_image_id);
  if a is null then raise exception 'TEST_FORBIDDEN' using errcode='42501';end if;
  perform teaching_exam_private.bind(a);
 end if;
 return public.xelay_private_test_image_before_device(p_image_id);
end $$;

create function teaching_exam_private.save_settings(p_id uuid,p_definition jsonb,p_source uuid default null)
returns void language plpgsql security definer set search_path='' as $$
declare mode text; keys text[]; old teaching_exam_private.settings%rowtype; current_settings teaching_exam_private.settings%rowtype;
begin
 select * into current_settings from teaching_exam_private.settings where test_id=p_id;
 select * into old from teaching_exam_private.settings where test_id=coalesce(p_source,p_id);
 mode:=coalesce(p_definition->>'testing_mode',old.mode,'standard');
 keys:=case when p_definition='{}'::jsonb then old.browser_keys else coalesce(current_settings.browser_keys,old.browser_keys) end;
 if p_definition?'exam_browser_keys' then
  if jsonb_typeof(p_definition->'exam_browser_keys')<>'array' then raise exception 'TEST_EXAM_CONFIG_INVALID';end if;
  select array_agg(lower(value)) into keys from jsonb_array_elements_text(p_definition->'exam_browser_keys');
 end if;
 keys:=coalesce(keys,'{}');
 if mode not in('standard','exam') or cardinality(keys)>8 or exists(select 1 from unnest(keys) k where k !~ '^[a-f0-9]{64}$') then
  raise exception 'TEST_EXAM_CONFIG_INVALID';end if;
 if mode='exam' and cardinality(keys)=0 then raise exception 'TEST_EXAM_CONFIG_REQUIRED';end if;
 if exists(select 1 from public.teaching_test_attempts where test_id=p_id) and
  (mode is distinct from coalesce(current_settings.mode,'standard') or keys is distinct from coalesce(current_settings.browser_keys,'{}')) then
  raise exception 'TEST_IMMUTABLE';end if;
 insert into teaching_exam_private.settings values(p_id,mode,keys)
 on conflict(test_id) do update set mode=excluded.mode,browser_keys=excluded.browser_keys;
end $$;

alter function public.xelay_teaching_test_mutate(text,jsonb) rename to xelay_private_test_mutate_before_device;
create function public.xelay_teaching_test_mutate(p_action text,p_payload jsonb)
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
   payload:=payload||'{"require_access_code":true,"restrict_tab_switch":true,"discourage_capture":true,"restrict_copy":true,"shuffle_questions":true,"shuffle_answers":true,"allow_skip":false,"allow_return":false,"allow_external_links":false}'::jsonb;
  end if;
  payload:=payload-array['testing_mode','exam_browser_keys','exam_configured'];
 end if;
 if p_action='save_published_draft' then
  if coalesce(payload->'definition'->>'testing_mode',(select mode from teaching_exam_private.settings where test_id=id))='exam' then
   payload:=jsonb_set(payload,'{definition}',(payload->'definition')||'{"require_access_code":true,"restrict_tab_switch":true,"discourage_capture":true,"restrict_copy":true,"shuffle_questions":true,"shuffle_answers":true,"allow_skip":false,"allow_return":false,"allow_external_links":false}'::jsonb);
  end if;
  payload:=jsonb_set(payload,'{definition}',(payload->'definition')-array['testing_mode','exam_browser_keys','exam_configured']);
 end if;
 if p_action='republish_test' then
  select draft_test_id into draft_id from public.teaching_test_publication_drafts where test_id=id;
  select jsonb_build_object('testing_mode',mode,'exam_browser_keys',to_jsonb(browser_keys)) into security_definition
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

-- Only the server endpoint can enter this dispatcher. The endpoint verifies the
-- bearer with Auth and sends its verified claims, never claims from the body.
create function public.xelay_teaching_exam_request(p_claims jsonb,p_action text,p_payload jsonb,
 p_device text,p_url text,p_browser_hash text)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare uid uuid:=(p_claims->>'sub')::uuid; sid uuid:=(p_claims->>'session_id')::uuid;
 selected uuid; id uuid:=(p_payload->>'id')::uuid; previous_claims text;
 previous_headers text; result jsonb;
begin
 if auth.role()<>'service_role' or uid is null or sid is null or p_claims->>'role'<>'authenticated'
  or p_action not in('detail','image','start','save_answer','navigate','finish','record_tab_exit') then
  raise exception 'TEST_FORBIDDEN' using errcode='42501';end if;
 if not exists(select 1 from auth.sessions s where s.id=sid and s.user_id=uid and (s.not_after is null or s.not_after>now())) then
  raise exception 'TEST_DEVICE_REQUIRED' using errcode='42501';end if;
 -- Resolve image access under the verified caller, never the service identity.
 if p_action='image' then
  previous_claims:=current_setting('request.jwt.claims',true);
  previous_headers:=current_setting('request.headers',true);
  perform set_config('request.jwt.claims',p_claims::text,true);
  perform set_config('request.headers',jsonb_build_object('x-xelay-test-device',p_device)::text,true);
  select at.test_id into selected from public.teaching_test_attempts at
   where at.id=teaching_exam_private.image_attempt((p_payload->>'image_id')::uuid);
  perform set_config('request.jwt.claims',coalesce(previous_claims,''),true);
  perform set_config('request.headers',coalesce(previous_headers,''),true);
 else
  selected:=public.xelay_private_publication_preferred(id,uid,(p_payload->>'group_id')::uuid);
 end if;
 if p_payload?'attempt_id' then
  select at.test_id into selected from public.teaching_test_attempts at where at.id=(p_payload->>'attempt_id')::uuid and at.user_id=uid;
 end if;
 if p_url is null or length(p_url)>2048 or p_browser_hash is null or p_browser_hash !~ '^[a-f0-9]{64}$'
  or not exists(select 1 from teaching_exam_private.settings s,unnest(s.browser_keys) k where s.test_id=selected and s.mode='exam'
   and encode(extensions.digest(p_url||k,'sha256'),'hex')=p_browser_hash) then
  raise exception 'TEST_EXAM_BROWSER_REQUIRED' using errcode='42501';end if;
 previous_claims:=current_setting('request.jwt.claims',true);previous_headers:=current_setting('request.headers',true);
 perform set_config('request.jwt.claims',p_claims::text,true);
 perform set_config('request.headers',jsonb_build_object('x-xelay-test-device',p_device)::text,true);
 perform set_config('xelay.exam.test',selected::text,true);
 if p_action='detail' then result:=public.xelay_teaching_test(id);
 elsif p_action='image' then result:=to_jsonb(public.xelay_teaching_test_question_image((p_payload->>'image_id')::uuid));
 else result:=public.xelay_teaching_test_mutate(p_action,p_payload);end if;
 perform set_config('request.jwt.claims',coalesce(previous_claims,''),true);
 perform set_config('request.headers',coalesce(previous_headers,''),true);
 perform set_config('xelay.exam.test','',true);
 return result;
end $$;

revoke all on all functions in schema teaching_exam_private from public,anon,authenticated,service_role;
revoke all on function public.xelay_private_test_detail_before_device(uuid),
 public.xelay_private_test_image_before_device(uuid), public.xelay_teaching_test_question_image(uuid),
 public.xelay_private_test_mutate_before_device(text,jsonb),
 public.xelay_private_test_view_before_device(public.teaching_tests,uuid,boolean),
 public.xelay_private_test_attempt_view_before_device(public.teaching_test_attempts,public.teaching_tests,boolean),
 public.xelay_private_test_view(public.teaching_tests,uuid,boolean),
 public.xelay_private_test_attempt_view(public.teaching_test_attempts,public.teaching_tests,boolean),
 public.xelay_teaching_test(uuid),public.xelay_teaching_test_mutate(text,jsonb),
 public.xelay_teaching_exam_request(jsonb,text,jsonb,text,text,text) from public,anon,authenticated,service_role;
grant execute on function public.xelay_teaching_test(uuid),public.xelay_teaching_test_mutate(text,jsonb) to authenticated;
grant execute on function public.xelay_teaching_test_question_image(uuid) to authenticated;
grant execute on function public.xelay_teaching_exam_request(jsonb,text,jsonb,text,text,text) to service_role;
commit;
