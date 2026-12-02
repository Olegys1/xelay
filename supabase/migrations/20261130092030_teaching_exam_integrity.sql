begin;
set local lock_timeout='5s';
set local statement_timeout='90s';
alter table teaching_exam_private.settings add column integrity jsonb not null default '{}';
create table teaching_exam_private.integrity_sessions(
 attempt_id uuid primary key references public.teaching_test_attempts(id) on delete cascade,
 policy jsonb not null, watermark text not null default encode(extensions.gen_random_bytes(12),'hex'),
 last_seen timestamptz, event_count integer not null default 0,
 concern_count integer not null default 0, technical_count integer not null default 0,
 expires_at timestamptz not null, decision text not null default 'pending' check(decision in('pending','dismissed','confirmed')),
 review_note text, reviewed_by uuid, reviewed_at timestamptz, review_version integer not null default 0,
 appeal text, appealed_at timestamptz, review_history jsonb not null default '[]'
);
create table teaching_exam_private.integrity_events(
 attempt_id uuid not null references teaching_exam_private.integrity_sessions(attempt_id) on delete cascade,
 event_id uuid not null, kind text not null, observed_at timestamptz not null, received_at timestamptz not null default now(),
 details jsonb not null, primary key(attempt_id,event_id)
);
create index teaching_integrity_expiry on teaching_exam_private.integrity_sessions(expires_at);
create index teaching_integrity_timeline on teaching_exam_private.integrity_events(attempt_id,received_at,event_id);
alter table teaching_exam_private.integrity_sessions enable row level security;
alter table teaching_exam_private.integrity_events enable row level security;
revoke all on teaching_exam_private.integrity_sessions,teaching_exam_private.integrity_events from public,anon,authenticated,service_role;

-- Keep metadata until Storage removal succeeds, even if the attempt/event is deleted.
-- Binary images never enter Postgres, responses, backups of test answers, or public URLs.
create table teaching_exam_private.integrity_snapshots(
 attempt_id uuid not null,event_id uuid not null,storage_path text not null unique,
 sha256 text not null check(sha256~'^[a-f0-9]{64}$'),size integer not null check(size between 1 and 120000),
 kind text not null check(kind in('phone_visible','phone_uncertain','head_turned')),
 observed_at timestamptz not null,expires_at timestamptz not null,stored boolean not null default false,
 lease_until timestamptz not null default(now()+interval '2 minutes'),
 primary key(attempt_id,event_id)
);
create index teaching_integrity_snapshot_expiry on teaching_exam_private.integrity_snapshots(expires_at);
alter table teaching_exam_private.integrity_snapshots enable row level security;
revoke all on teaching_exam_private.integrity_snapshots from public,anon,authenticated,service_role;
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
 values('xelay-exam-evidence','xelay-exam-evidence',false,120000,array['image/jpeg'])
 on conflict(id) do update set public=false,file_size_limit=120000,allowed_mime_types=array['image/jpeg'];
-- Restrictive isolation also excludes any pre-existing broad permissive policies.
create policy exam_evidence_private on storage.objects as restrictive for all to anon,authenticated
 using(bucket_id<>'xelay-exam-evidence') with check(bucket_id<>'xelay-exam-evidence');

create function teaching_exam_private.snapshot_write(p_action text,p jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare uid uuid:=public.xelay_teaching_assert_user(); a public.teaching_test_attempts%rowtype;
 s teaching_exam_private.integrity_sessions%rowtype; e teaching_exam_private.integrity_events%rowtype;
 x teaching_exam_private.integrity_snapshots%rowtype; deadline timestamptz;
begin
 if p-'id'-'attempt_id'-'expected_user_id'-'group_id'-'event_id'-'sha256'-'size'<>'{}'
  or (p->>'expected_user_id')::uuid is distinct from uid then raise exception 'TEST_FORBIDDEN';end if;
 select * into a from public.teaching_test_attempts where id=(p->>'attempt_id')::uuid;
 if a.user_id is distinct from uid or a.test_id is distinct from (p->>'id')::uuid or not teaching_exam_private.matches(a.id) then raise exception 'TEST_FORBIDDEN';end if;
 perform teaching_exam_private.check_browser(a.test_id);
 select * into s from teaching_exam_private.integrity_sessions where attempt_id=a.id for update;
 if s.policy->>'snapshots' is distinct from 'true' or s.policy->>'camera' is distinct from 'true' then raise exception 'TEST_FORBIDDEN';end if;
 select * into e from teaching_exam_private.integrity_events where attempt_id=a.id and event_id=(p->>'event_id')::uuid and kind in('phone_visible','phone_uncertain','head_turned');
 if not found then raise exception 'TEST_EVIDENCE_EVENT_REQUIRED';end if;
 if e.kind='head_turned' and s.policy->>'head_pose' is distinct from 'true' then raise exception 'TEST_FORBIDDEN';end if;
 deadline:=least(s.expires_at,a.expires_at+interval '7 days');
 if deadline<=now() then raise exception 'TEST_INTEGRITY_EXPIRED';end if;
 if p->>'sha256' is null or p->>'sha256'!~'^[a-f0-9]{64}$' or jsonb_typeof(p->'size') is distinct from 'number'
  or (p->>'size')::numeric not between 1 and 120000 or trunc((p->>'size')::numeric)<>(p->>'size')::numeric then raise exception 'TEST_INVALID_INPUT';end if;
 select * into x from teaching_exam_private.integrity_snapshots where attempt_id=a.id and event_id=e.event_id;
 if found then
  if x.sha256<>p->>'sha256' or x.size<>(p->>'size')::int then raise exception 'TEST_CONFLICT';end if;
  if p_action='integrity_snapshot_reserve' then update teaching_exam_private.integrity_snapshots set lease_until=now()+interval '2 minutes' where attempt_id=a.id and event_id=e.event_id;end if;
 elsif p_action='integrity_snapshot_reserve' then
  if (select count(*) from teaching_exam_private.integrity_snapshots where attempt_id=a.id)>=24
   or (e.kind<>'phone_visible' and (select count(*) from teaching_exam_private.integrity_snapshots where attempt_id=a.id and kind<>'phone_visible')>=12)
   or exists(select 1 from teaching_exam_private.integrity_snapshots where attempt_id=a.id and kind=e.kind and abs(extract(epoch from(observed_at-e.observed_at)))<case when e.kind='head_turned' then 60 else 30 end)
   then raise exception 'TEST_INTEGRITY_LIMIT';end if;
  insert into teaching_exam_private.integrity_snapshots(attempt_id,event_id,storage_path,sha256,size,kind,observed_at,expires_at)
   values(a.id,e.event_id,a.id::text||'/'||e.event_id::text||'.jpg',p->>'sha256',(p->>'size')::int,e.kind,e.observed_at,deadline) returning * into x;
 else raise exception 'TEST_EVIDENCE_EVENT_REQUIRED';end if;
 if p_action='integrity_snapshot_commit' then
  -- Only the verified HTTP handler calls this after a successful immutable upload.
  if current_setting('xelay.evidence.write',true) is distinct from 'verified' then raise exception 'TEST_FORBIDDEN';end if;
  update teaching_exam_private.integrity_snapshots set stored=true where attempt_id=a.id and event_id=e.event_id;
 end if;
 return jsonb_build_object('path',x.storage_path,'sha256',x.sha256,'size',x.size,'expires_at',x.expires_at,'stored',x.stored);
end $$;

create function public.xelay_teaching_snapshot_service(p_action text,p_data jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare x teaching_exam_private.integrity_snapshots%rowtype; a public.teaching_test_attempts%rowtype; t public.teaching_tests%rowtype;
 uid uuid; result jsonb; saved text:=current_setting('request.jwt.claims',true);
begin
 if auth.role() is distinct from 'service_role' then raise exception 'TEST_FORBIDDEN';end if;
 if p_action='commit' then
  perform set_config('xelay.evidence.write','verified',true);
  result:=public.xelay_teaching_seb_control('request',p_data);
  perform set_config('xelay.evidence.write','',true);
  return result;
 elsif p_action='expired' then
  return (select coalesce(jsonb_agg(jsonb_build_object('path',storage_path)),'[]') from(
   select storage_path from teaching_exam_private.integrity_snapshots candidate where lease_until<now() and(expires_at<=now()
    or not exists(select 1 from teaching_exam_private.integrity_events e where e.attempt_id=candidate.attempt_id and e.event_id=candidate.event_id))
   order by expires_at limit 200) q);
 elsif p_action='removed' then
  if jsonb_typeof(p_data->'paths') is distinct from 'array' or jsonb_array_length(p_data->'paths')>200 then raise exception 'TEST_INVALID_INPUT';end if;
  delete from teaching_exam_private.integrity_snapshots candidate where lease_until<now() and storage_path in(select jsonb_array_elements_text(p_data->'paths'))
   and(expires_at<=now() or not exists(select 1 from teaching_exam_private.integrity_events e where e.attempt_id=candidate.attempt_id and e.event_id=candidate.event_id));
  return '{"ok":true}';
 elsif p_action<>'read' then raise exception 'TEST_INVALID_INPUT';end if;
 perform teaching_exam_private.check_source(p_data->'claims');
 if p_data->'claims'->>'aal' is distinct from 'aal2' then raise exception 'TEST_MFA_REQUIRED';end if;
 perform set_config('request.jwt.claims',(p_data->'claims')::text,true);
 uid:=public.xelay_teaching_assert_user();
 select * into a from public.teaching_test_attempts where id=(p_data->'payload'->>'attempt_id')::uuid;
 select * into t from public.teaching_tests where id=a.test_id;
 if t.id is null or t.id is distinct from (p_data->'payload'->>'id')::uuid
  or uid is distinct from (p_data->'payload'->>'expected_user_id')::uuid
  or not(public.xelay_is_platform_admin() or public.xelay_private_test_staff(t,uid,'grades')
   and 'grades'=any(public.xelay_teaching_group_permissions(t.course_id,a.group_id,uid))) then raise exception 'TEST_FORBIDDEN';end if;
 select * into x from teaching_exam_private.integrity_snapshots where attempt_id=a.id and event_id=(p_data->'payload'->>'event_id')::uuid and stored and expires_at>now();
 if not found or not exists(select 1 from teaching_exam_private.integrity_events e join teaching_exam_private.integrity_sessions s using(attempt_id)
  where e.attempt_id=a.id and e.event_id=x.event_id and s.expires_at>now()) then raise exception 'TEST_INTEGRITY_EXPIRED';end if;
 perform set_config('request.jwt.claims',coalesce(saved,''),true);
 return jsonb_build_object('path',x.storage_path,'sha256',x.sha256,'size',x.size,'expires_at',x.expires_at);
end $$;
revoke all on function public.xelay_teaching_snapshot_service(text,jsonb) from public,anon,authenticated;
grant execute on function public.xelay_teaching_snapshot_service(text,jsonb) to service_role;

alter function teaching_exam_private.save_settings(uuid,jsonb,uuid) rename to save_settings_before_integrity;
create function teaching_exam_private.save_settings(p_id uuid,p_definition jsonb,p_source uuid default null)
returns void language plpgsql security definer set search_path='' as $$
declare policy jsonb; previous jsonb; current_code text; requested_code text;
begin
 select quit_code into current_code from teaching_exam_private.settings where test_id=p_id for update;
 requested_code:=nullif(p_definition->>'exam_exit_code','');
 if p_definition?'exam_exit_code' and (jsonb_typeof(p_definition->'exam_exit_code') is distinct from 'string'
  or requested_code is not null and requested_code !~ '^[A-Za-z0-9]{6,32}$') then raise exception 'TEST_SEB_EXIT_CODE_INVALID';end if;
 if requested_code is null and p_source is not null and current_code is null then
  select quit_code into requested_code from teaching_exam_private.settings where test_id=p_source;
 end if;
 if requested_code is not null and requested_code is distinct from current_code and (
  exists(select 1 from public.teaching_test_attempts where test_id=p_id)
  or exists(select 1 from teaching_exam_private.launches where test_id=p_id and session_expires_at>now())
 ) then raise exception 'TEST_SEB_EXIT_CODE_LOCKED';end if;
 select integrity into previous from teaching_exam_private.settings where test_id=p_id;
 policy:=coalesce(p_definition->'integrity',(select integrity from teaching_exam_private.settings where test_id=coalesce(p_source,p_id)),'{}');
 if jsonb_typeof(policy) is distinct from 'object' or policy-'level'-'camera'-'head_pose'-'snapshots'-'sensitivity'-'retention_days'-'experimental_render'<>'{}'
  or (policy?'head_pose' and (jsonb_typeof(policy->'head_pose') is distinct from 'boolean' or policy->>'head_pose'='true' and policy->>'camera' is distinct from 'true'))
  or (policy?'snapshots' and (jsonb_typeof(policy->'snapshots') is distinct from 'boolean' or policy->>'snapshots'='true' and policy->>'camera' is distinct from 'true'))
  or (policy<>'{}' and (policy->>'level' is distinct from 'maximum'
   or jsonb_typeof(policy->'camera') is distinct from 'boolean'
   or jsonb_typeof(policy->'sensitivity') is distinct from 'string' or policy->>'sensitivity' not in('normal','relaxed')
   or jsonb_typeof(policy->'retention_days') is distinct from 'number' or policy->>'retention_days' not in('7','14','30')
   or jsonb_typeof(policy->'experimental_render') is distinct from 'boolean')) then raise exception 'TEST_INTEGRITY_CONFIG_INVALID';end if;
 if exists(select 1 from public.teaching_test_attempts where test_id=p_id) and policy is distinct from coalesce(previous,'{}') then raise exception 'TEST_IMMUTABLE';end if;
 perform teaching_exam_private.save_settings_before_integrity(p_id,p_definition,p_source);
 if policy<>'{}' and not exists(select 1 from teaching_exam_private.settings where test_id=p_id and mode='exam' and launch_mode='managed') then raise exception 'TEST_INTEGRITY_SEB_REQUIRED';end if;
 update teaching_exam_private.settings set integrity=policy where test_id=p_id;
 if requested_code is not null then update teaching_exam_private.settings set quit_code=requested_code where test_id=p_id;end if;
end $$;

alter function public.xelay_private_test_view(public.teaching_tests,uuid,boolean) rename to xelay_private_test_view_before_integrity;
create function public.xelay_private_test_view(p_test public.teaching_tests,p_user uuid,p_full boolean)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb; draft_id uuid;
begin
 result:=public.xelay_private_test_view_before_integrity(p_test,p_user,p_full)||jsonb_build_object('integrity',coalesce((select integrity from teaching_exam_private.settings where test_id=p_test.id),'{}'));
 if p_full and jsonb_typeof(result->'publication_draft'->'definition')='object' then
  select draft_test_id into draft_id from public.teaching_test_publication_drafts where test_id=p_test.id;
  result:=jsonb_set(result,'{publication_draft,definition}',(result->'publication_draft'->'definition')||jsonb_build_object('integrity',coalesce((select integrity from teaching_exam_private.settings where test_id=draft_id),'{}')));
 end if;
 return result;
end $$;

create function teaching_exam_private.integrity_snapshot() returns trigger language plpgsql security definer set search_path='' as $$
declare policy jsonb;
begin
 select integrity into policy from teaching_exam_private.settings where test_id=new.test_id;
 if policy->>'level'='maximum' then
  insert into teaching_exam_private.integrity_sessions(attempt_id,policy,expires_at,last_seen)
  values(new.id,policy,new.expires_at+make_interval(days=>(policy->>'retention_days')::int),now());
 end if;
 return new;
end $$;
create trigger teaching_exam_integrity_snapshot after insert on public.teaching_test_attempts for each row execute function teaching_exam_private.integrity_snapshot();

alter function public.xelay_private_test_attempt_view(public.teaching_test_attempts,public.teaching_tests,boolean) rename to xelay_private_test_attempt_view_before_integrity;
create function public.xelay_private_test_attempt_view(p_attempt public.teaching_test_attempts,p_test public.teaching_tests,p_full boolean)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb; s teaching_exam_private.integrity_sessions%rowtype;
begin
 result:=public.xelay_private_test_attempt_view_before_integrity(p_attempt,p_test,p_full);
 select * into s from teaching_exam_private.integrity_sessions where attempt_id=p_attempt.id and expires_at>now();
 if found then result:=result||jsonb_build_object('integrity_summary',jsonb_build_object('policy',s.policy,'watermark',s.watermark,'events',s.event_count,'decision',s.decision,'last_seen',s.last_seen,'expires_at',s.expires_at,
 'status',case when s.decision='confirmed' then 'confirmed' when s.decision='dismissed' then 'dismissed' when s.concern_count>0 or p_attempt.completion_reason='tab_switch' or p_attempt.status='in_progress' and p_attempt.expires_at>now() and s.last_seen<now()-interval '3 minutes' then 'review' when s.technical_count>0 then 'anomalies' else 'none' end));end if;
 return result;
end $$;

-- Preserve all existing exam checks. Only extend their allowlists and carry policy
-- across publication revisions. Maximum does not force a different question order.
do $$declare definition text; anchor text;
begin
 select pg_get_functiondef('public.xelay_teaching_test_mutate(text,jsonb)'::regprocedure) into definition;
 definition:=replace(definition,'''exam_exit_policy'',exit_policy)','''exam_exit_policy'',exit_policy,''integrity'',integrity,''exam_exit_code'',quit_code)');
 definition:=replace(definition,'''exam_launch'',''exam_exit_policy'']','''exam_launch'',''exam_exit_policy'',''exam_exit_code'']');
 definition:=replace(definition,'"shuffle_questions":true,"shuffle_answers":true,','');
 execute definition;
 select pg_get_functiondef('public.xelay_teaching_seb_control(text,jsonb)'::regprocedure) into definition;
 definition:=replace(definition,'''record_tab_exit'',''exit''','''record_tab_exit'',''record_integrity'',''integrity_report'',''integrity_appeal'',''integrity_snapshot_reserve'',''integrity_snapshot_commit'',''exit''');
 definition:=replace(definition,'''quit_code'',s.quit_code,''exit_policy'',s.exit_policy','''quit_code'',s.quit_code,''exit_policy'',s.exit_policy,''integrity'',s.integrity');
 -- A tab-exit envelope intentionally excludes group_id; its attempt already
 -- supplies the verified group. Do not weaken the core strict allowlist.
 anchor:=$old$payload||jsonb_build_object('id',l.test_id,'expected_user_id',uid,'group_id',l.group_id)$old$;
 if strpos(definition,anchor)=0 then raise exception 'TEST_INTEGRITY_SEB_SOURCE_CHANGED';end if;
 definition:=replace(definition,anchor,$new$(case when action='record_tab_exit' then payload-'group_id' else payload||jsonb_build_object('group_id',l.group_id) end)||jsonb_build_object('id',l.test_id,'expected_user_id',uid)$new$);
 execute definition;
 select pg_get_functiondef('public.xelay_teaching_exam_request(jsonb,text,jsonb,text,text,text)'::regprocedure) into definition;
 definition:=replace(definition,'''finish'',''record_tab_exit''','''finish'',''record_tab_exit'',''record_integrity'',''integrity_report'',''integrity_appeal''');
 execute definition;
end $$;

create function teaching_exam_private.integrity_action(p_action text,p_payload jsonb) returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare uid uuid:=public.xelay_teaching_assert_user(); a public.teaching_test_attempts%rowtype; t public.teaching_tests%rowtype;
 s teaching_exam_private.integrity_sessions%rowtype; staff boolean; e jsonb; new_signal boolean:=false; events jsonb; note text; state text;
begin
 if (p_payload->>'expected_user_id')::uuid is distinct from uid then raise exception 'TEST_FORBIDDEN' using errcode='42501';end if;
 select * into a from public.teaching_test_attempts where id=(p_payload->>'attempt_id')::uuid;
 select * into t from public.teaching_tests where id=a.test_id;
 if a.id is null or t.id is distinct from (p_payload->>'id')::uuid then raise exception 'TEST_FORBIDDEN' using errcode='42501';end if;
 staff:=public.xelay_private_test_staff(t,uid,'grades') and 'grades'=any(public.xelay_teaching_group_permissions(t.course_id,a.group_id,uid));
 if a.user_id is distinct from uid and not staff then raise exception 'TEST_FORBIDDEN' using errcode='42501';end if;
 if a.user_id=uid and a.status='in_progress' and not staff and not public.xelay_private_test_allows(t,uid,a.group_id) then raise exception 'TEST_FORBIDDEN' using errcode='42501';end if;
 if a.user_id=uid and a.status='in_progress' then
  perform teaching_exam_private.check_browser(a.test_id);
  if not teaching_exam_private.matches(a.id) then raise exception 'TEST_DEVICE_MISMATCH' using errcode='42501';end if;
 end if;
 select * into s from teaching_exam_private.integrity_sessions where attempt_id=a.id for update;
 if not found or s.expires_at<=now() then raise exception 'TEST_INTEGRITY_EXPIRED';end if;
 if p_action in('integrity_snapshot_reserve','integrity_snapshot_commit') then
  return teaching_exam_private.snapshot_write(p_action,p_payload);
 end if;
 if p_action='record_integrity' then
  if a.user_id is distinct from uid or not teaching_exam_private.matches(a.id) then raise exception 'TEST_FORBIDDEN' using errcode='42501';end if;
  perform teaching_exam_private.check_browser(a.test_id);
  if jsonb_typeof(p_payload->'events') is distinct from 'array' or jsonb_array_length(p_payload->'events')>20 or octet_length(p_payload::text)>16000 then raise exception 'TEST_INVALID_INPUT';end if;
  if (select count(*) from teaching_exam_private.integrity_events where attempt_id=a.id and received_at>now()-interval '1 minute')+jsonb_array_length(p_payload->'events')>120 then raise exception 'TEST_CODE_RATE_LIMITED';end if;
  for e in select value from jsonb_array_elements(p_payload->'events') loop
   if e-'id'-'kind'-'at'-'details'<>'{}' or jsonb_typeof(e->'details') is distinct from 'object'
    or e->>'kind' is null or e->>'kind' not in('camera_ready','camera_lost','camera_blocked','person_absent','multiple_people','phone_visible','phone_uncertain','head_turned','detector_failed','focus_lost','tab_hidden','fullscreen_exit','copy_attempt','offline','online','telemetry_gap')
    or e->>'id' is null or e->>'at' is null or (e->>'at')::timestamptz<a.started_at-interval '2 minutes'
    or (e->>'at')::timestamptz>least(now()+interval '2 minutes',a.expires_at+interval '2 minutes')
    or (e->'details')-'confidence'-'duration_seconds'-'observations'-'model'<>'{}' or octet_length((e->'details')::text)>400 then raise exception 'TEST_INVALID_INPUT';end if;
   if e->'details'?'confidence' and (jsonb_typeof(e->'details'->'confidence') is distinct from 'number' or (e->'details'->>'confidence')::numeric not between 0 and 1) then raise exception 'TEST_INVALID_INPUT';end if;
   if e->'details'?'duration_seconds' and (jsonb_typeof(e->'details'->'duration_seconds') is distinct from 'number' or (e->'details'->>'duration_seconds')::numeric not between 0 and 86400) then raise exception 'TEST_INVALID_INPUT';end if;
   if e->'details'?'observations' and (jsonb_typeof(e->'details'->'observations') is distinct from 'number' or (e->'details'->>'observations')::numeric not between 1 and 24 or trunc((e->'details'->>'observations')::numeric)<>(e->'details'->>'observations')::numeric) then raise exception 'TEST_INVALID_INPUT';end if;
   if e->'details'?'model' and (jsonb_typeof(e->'details'->'model') is distinct from 'string' or e->'details'->>'model' not in('efficientdet-lite0-v1','efficientdet-lite2-f16-v1','face-landmarker-f16-v1')) then raise exception 'TEST_INVALID_INPUT';end if;
   if e->>'kind'='head_turned' and s.policy->>'head_pose' is distinct from 'true' then raise exception 'TEST_FORBIDDEN';end if;
   if exists(select 1 from teaching_exam_private.integrity_events where attempt_id=a.id and event_id=(e->>'id')::uuid) then continue;end if;
   if s.event_count>=1000 then raise exception 'TEST_INTEGRITY_LIMIT';end if;
   insert into teaching_exam_private.integrity_events(attempt_id,event_id,kind,observed_at,details)
   values(a.id,(e->>'id')::uuid,e->>'kind',(e->>'at')::timestamptz,e->'details');s.event_count:=s.event_count+1;
   if e->>'kind' not in('camera_ready','online') then new_signal:=true;end if;
   if e->>'kind' in('phone_visible','phone_uncertain','head_turned','multiple_people','person_absent','tab_hidden','fullscreen_exit','copy_attempt') then s.concern_count:=s.concern_count+1;
   elsif e->>'kind' not in('camera_ready','online') then s.technical_count:=s.technical_count+1;end if;
  end loop;
  update teaching_exam_private.integrity_sessions set event_count=s.event_count,concern_count=s.concern_count,technical_count=s.technical_count,last_seen=case when a.status='in_progress' and a.expires_at>now() then now() else last_seen end,
   decision=case when new_signal and decision='dismissed' then 'pending' else decision end,
   review_version=review_version+case when new_signal then 1 else 0 end where attempt_id=a.id;
  return jsonb_build_object('integrity_ack',true,'server_now',now());
 elsif p_action='integrity_review' then
  note:=btrim(p_payload->>'note');
  if not staff then raise exception 'TEST_FORBIDDEN' using errcode='42501';end if;
  if p_payload->>'decision' is null or p_payload->>'decision' not in('dismissed','confirmed') or length(coalesce(note,''))<5 or length(note)>2000 then raise exception 'TEST_INVALID_INPUT';end if;
  if (p_payload->>'review_version')::int is distinct from s.review_version then raise exception 'TEST_CONFLICT';end if;
  if jsonb_array_length(s.review_history)>=100 then raise exception 'TEST_INTEGRITY_LIMIT';end if;
  update teaching_exam_private.integrity_sessions set decision=p_payload->>'decision',review_note=note,reviewed_by=uid,reviewed_at=now(),review_version=review_version+1,
   review_history=review_history||jsonb_build_array(jsonb_build_object('action','review','decision',p_payload->>'decision','note',note,'actor',uid,'at',now())) where attempt_id=a.id;
 elsif p_action='integrity_appeal' then
  note:=btrim(p_payload->>'note');
  if a.user_id is distinct from uid or length(coalesce(note,''))<5 or length(note)>2000 then raise exception 'TEST_INVALID_INPUT';end if;
  if s.appeal is not null then raise exception 'TEST_CONFLICT';end if;
  update teaching_exam_private.integrity_sessions set appeal=note,appealed_at=now(),decision='pending',review_version=review_version+1,
   review_history=review_history||jsonb_build_array(jsonb_build_object('action','appeal','note',note,'actor',uid,'at',now())) where attempt_id=a.id;
 elsif p_action<>'integrity_report' then raise exception 'TEST_INVALID_INPUT';end if;
 select * into s from teaching_exam_private.integrity_sessions where attempt_id=a.id;
 select coalesce(jsonb_agg(jsonb_build_object('id',e.event_id,'kind',e.kind,'observed_at',e.observed_at,'received_at',e.received_at,'details',e.details,'source','client_telemetry',
 'snapshot',case when exists(select 1 from teaching_exam_private.integrity_snapshots x where x.attempt_id=e.attempt_id and x.event_id=e.event_id and x.stored and x.expires_at>now()) then 'available' else null end) order by e.received_at,e.event_id),'[]') into events from teaching_exam_private.integrity_events e where e.attempt_id=a.id;
 state:=case when s.decision='confirmed' then 'confirmed' when s.decision='dismissed' then 'dismissed'
  when a.completion_reason='tab_switch' or s.concern_count>0 or a.status='in_progress' and a.expires_at>now() and s.last_seen<now()-interval '3 minutes' then 'review'
  when s.technical_count>0 then 'anomalies' else 'none' end;
 return jsonb_build_object('integrity_report',jsonb_build_object('attempt_id',a.id,'status',state,'watermark',s.watermark,'events',events,'last_seen',s.last_seen,'expires_at',s.expires_at,'review_version',s.review_version,
 'decision',s.decision,'review_note',s.review_note,'reviewed_at',s.reviewed_at,'appeal',s.appeal,'appealed_at',s.appealed_at,'review_history',s.review_history,'server_completion_reason',a.completion_reason,'can_review',staff,'can_appeal',a.user_id=uid and s.appeal is null));
end $$;

alter function public.xelay_teaching_test_mutate(text,jsonb) rename to xelay_private_test_mutate_before_integrity;
create function public.xelay_teaching_test_mutate(p_action text,p_payload jsonb) returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare selected uuid; policy jsonb;
begin
 if p_action in('record_integrity','integrity_report','integrity_review','integrity_appeal','integrity_snapshot_reserve','integrity_snapshot_commit') then return teaching_exam_private.integrity_action(p_action,p_payload);end if;
 if p_action='start' then
  selected:=public.xelay_private_publication_preferred((p_payload->>'id')::uuid,public.xelay_teaching_assert_user(),(p_payload->>'group_id')::uuid);
  select integrity into policy from teaching_exam_private.settings where test_id=selected;
  if policy->>'level'='maximum' and (p_payload->>'integrity_notice' is distinct from case when policy->>'head_pose'='true' then 'v3' when policy->>'snapshots'='true' then 'v2' else 'v1' end or policy->>'camera'='true' and p_payload->>'integrity_camera_ready' is distinct from 'true') then raise exception 'TEST_INTEGRITY_PREFLIGHT_REQUIRED';end if;
 end if;
 return public.xelay_private_test_mutate_before_integrity(p_action,p_payload);
end $$;

create function teaching_exam_private.purge_integrity() returns integer language plpgsql security definer set search_path='' as $$
declare n integer;
begin
 delete from teaching_exam_private.integrity_sessions where attempt_id in(select attempt_id from teaching_exam_private.integrity_sessions where expires_at<=now() order by expires_at limit 2000 for update skip locked);
 get diagnostics n=row_count;return n;
end $$;
create function public.xelay_teaching_integrity_cleanup() returns integer language plpgsql security definer set search_path='' as $$
begin
 if auth.role() is distinct from 'service_role' then raise exception 'TEST_FORBIDDEN' using errcode='42501';end if;
 return teaching_exam_private.purge_integrity();
end $$;
-- On hosted Supabase, reuse pg_cron if installed. The protected maintenance
-- endpoint above is the fallback; deployment verification must check a runner.
do $$begin
 if exists(select 1 from pg_extension where extname='pg_cron') then
  perform cron.schedule('xelay-exam-integrity-retention','13 * * * *','select teaching_exam_private.purge_integrity()');
  if exists(select 1 from pg_extension where extname='pg_net') then
   perform cron.schedule('xelay-exam-evidence-retention','23 * * * *',$job$
    select net.http_post(
     url:='https://www.xelay.ink/api/security/media-cleanup?xelay_media_route=exam-evidence-cleanup',
     headers:=jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||decrypted_secret),
     body:='{}'::jsonb,timeout_milliseconds:=55000
    ) from vault.decrypted_secrets where name='xelay_exam_maintenance_secret'
   $job$);
  end if;
 end if;
end $$;
revoke all on all functions in schema teaching_exam_private from public,anon,authenticated,service_role;
revoke all on function public.xelay_private_test_view(public.teaching_tests,uuid,boolean),public.xelay_private_test_view_before_integrity(public.teaching_tests,uuid,boolean),public.xelay_private_test_attempt_view(public.teaching_test_attempts,public.teaching_tests,boolean),public.xelay_private_test_attempt_view_before_integrity(public.teaching_test_attempts,public.teaching_tests,boolean),public.xelay_private_test_mutate_before_integrity(text,jsonb) from public,anon,authenticated,service_role;
revoke all on function public.xelay_teaching_test_mutate(text,jsonb) from public,anon;
grant execute on function public.xelay_teaching_test_mutate(text,jsonb) to authenticated;
revoke all on function public.xelay_teaching_integrity_cleanup() from public,anon,authenticated;
grant execute on function public.xelay_teaching_integrity_cleanup() to service_role;
notify pgrst,'reload schema';
commit;
