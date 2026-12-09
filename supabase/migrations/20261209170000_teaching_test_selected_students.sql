begin;

-- Missing/null student_ids retains the existing whole-group/subgroup audience.
-- A non-null list is an additional restriction, never a replacement for membership.
create function public.xelay_private_test_selected_student(p_target jsonb,p_user uuid)
returns boolean language sql immutable set search_path='' as $$
 select not(p_target ? 'student_ids') or p_target->'student_ids'='null'::jsonb
   or (jsonb_typeof(p_target->'student_ids')='array' and p_target->'student_ids' @> jsonb_build_array(p_user::text));
$$;
revoke all on function public.xelay_private_test_selected_student(jsonb,uuid) from public,anon,authenticated,service_role;

create function public.xelay_private_test_validate_selected_students()
returns trigger language plpgsql security definer set search_path='' as $$
declare target jsonb; student text;
begin
 if tg_op='UPDATE' and new.targets is not distinct from old.targets then return new;end if;
 -- Preserve access for already-started work; normal test editing has this guard too.
 if tg_op='UPDATE' and exists(select 1 from public.teaching_test_attempts where test_id=old.id) then
   raise exception 'TEST_HAS_ATTEMPTS';
 end if;
 for target in select value from jsonb_array_elements(new.targets) loop
  if not(target ? 'student_ids') or target->'student_ids'='null'::jsonb then continue;end if;
  if jsonb_typeof(target->'student_ids') is distinct from 'array' then raise exception 'TEST_STUDENTS_INVALID';end if;
  if jsonb_array_length(target->'student_ids') not between 1 and 1000 then raise exception 'TEST_STUDENTS_INVALID';end if;
  if exists(select 1 from jsonb_array_elements(target->'student_ids') x where jsonb_typeof(x)<>'string')
    or (select count(distinct x) from jsonb_array_elements_text(target->'student_ids') x)<>jsonb_array_length(target->'student_ids') then raise exception 'TEST_STUDENTS_INVALID';end if;
  for student in select value from jsonb_array_elements_text(target->'student_ids') loop
   if student !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then raise exception 'TEST_STUDENTS_INVALID';end if;
   if not public.xelay_private_teaching_audience_allows(new.course_id,(target->>'group_id')::uuid,target->>'audience_mode',
      array(select value::uuid from jsonb_array_elements_text(coalesce(target->'subgroup_ids','[]'))),'{}',student::uuid) then
     raise exception 'TEST_STUDENTS_INVALID';
   end if;
  end loop;
 end loop;
 return new;
end $$;
revoke all on function public.xelay_private_test_validate_selected_students() from public,anon,authenticated,service_role;
create trigger teaching_test_selected_students_guard before insert or update of targets on public.teaching_tests
 for each row execute function public.xelay_private_test_validate_selected_students();

-- Patch the original audience predicate below admission, module, QA and retake
-- wrappers, retaining all of their existing checks and function privileges.
do $patch$
declare signature regprocedure; source text; anchor text;
begin
 signature:=coalesce(to_regprocedure('public.xelay_private_test_allows_before_personal_retake(public.teaching_tests,uuid,uuid)'),
   to_regprocedure('public.xelay_private_test_allows_before_modules_20261104(public.teaching_tests,uuid,uuid)'),
   to_regprocedure('public.xelay_private_test_allows(public.teaching_tests,uuid,uuid)'));
 source:=replace(pg_get_functiondef(signature),chr(13),'');
 anchor:='and public.xelay_private_teaching_audience_allows(p_test.course_id';
 if (length(source)-length(replace(source,anchor,'')))/length(anchor)<>1 then raise exception 'TEST_STUDENTS_AUDIENCE_SOURCE_CHANGED';end if;
 execute replace(source,anchor,'and public.xelay_private_test_selected_student(t,p_user) '||anchor);
 if to_regprocedure('public.xelay_notify_test_center()') is not null then
  source:=replace(pg_get_functiondef('public.xelay_notify_test_center()'::regprocedure),chr(13),'');
  anchor:='where public.xelay_private_teaching_audience_allows(new.course_id';
  if (length(source)-length(replace(source,anchor,'')))/length(anchor)<>2 then raise exception 'TEST_STUDENTS_NOTICE_SOURCE_CHANGED';end if;
  source:=replace(source,anchor,'where public.xelay_private_test_selected_student(t,p.id) and '||substring(anchor from 7));
  source:=replace(source,'from jsonb_array_elements(new.targets)t where public.xelay_private_test_selected_student(t,p.id)', 'from jsonb_array_elements(new.targets)t where public.xelay_private_test_selected_student(t,v_recipient.id)');
  execute source;
 end if;
end $patch$;

-- Queued notifications must also recheck the current selection before delivery.
do $notices$
begin
 if to_regprocedure('public.xelay_private_notification_current(public.notifications)') is not null then
  alter function public.xelay_private_notification_current(public.notifications) rename to xelay_private_notification_current_before_test_students;
  execute $definition$
  create function public.xelay_private_notification_current(p_notice public.notifications)
  returns boolean language plpgsql stable security definer set search_path='' as $body$
  begin
   if p_notice.teaching_event_key ~ '^teaching-test-(published|admission):[0-9a-f-]{36}:' and not exists(
    select 1 from public.teaching_tests test,jsonb_array_elements(test.targets) target
    where test.id=split_part(p_notice.teaching_event_key,':',2)::uuid
      and (target->>'group_id')::uuid=p_notice.study_group_id
      and public.xelay_private_test_selected_student(target,p_notice.recipient_id::uuid)
   ) then return false;end if;
   return public.xelay_private_notification_current_before_test_students(p_notice);
  end $body$;
  $definition$;
  revoke all on function public.xelay_private_notification_current(public.notifications),public.xelay_private_notification_current_before_test_students(public.notifications) from public,anon,authenticated,service_role;
 end if;
end $notices$;
commit;
