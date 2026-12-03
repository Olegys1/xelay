begin;
set local lock_timeout='5s';
set local statement_timeout='90s';

-- Keep a private recovery copy. Do not touch questions, attempts, grades,
-- device bindings, access codes, or ordinary test rules.
create table teaching_exam_private.paused_settings as
 select s.*, clock_timestamp() as preserved_at from teaching_exam_private.settings s;
alter table teaching_exam_private.paused_settings enable row level security;
revoke all on teaching_exam_private.paused_settings from public,anon,authenticated,service_role;

update teaching_exam_private.settings set mode='standard',integrity='{}'
 where mode<>'standard' or integrity<>'{}';

create function teaching_exam_private.keep_proctoring_paused()
returns trigger language plpgsql set search_path='' as $$
begin new.mode:='standard'; new.integrity:='{}'::jsonb; return new; end $$;
revoke all on function teaching_exam_private.keep_proctoring_paused() from public,anon,authenticated,service_role;
create trigger teaching_proctoring_paused before insert or update on teaching_exam_private.settings
 for each row execute function teaching_exam_private.keep_proctoring_paused();

-- Stale tabs cannot re-enable SEB/camera. Preserve the original implementation
-- for local development and a separately reviewed future release.
alter function teaching_exam_private.save_settings(uuid,jsonb,uuid) rename to save_settings_before_pause;
create function teaching_exam_private.save_settings(p_id uuid,p_definition jsonb,p_source uuid default null)
returns void language plpgsql security definer set search_path='' as $$
begin
 perform teaching_exam_private.save_settings_before_pause(p_id,
  (p_definition-'exam_exit_code'-'exam_browser_keys')||jsonb_build_object('testing_mode','standard','integrity','{}'::jsonb),p_source);
end $$;
revoke all on function teaching_exam_private.save_settings(uuid,jsonb,uuid),teaching_exam_private.save_settings_before_pause(uuid,jsonb,uuid) from public,anon,authenticated,service_role;

alter function public.xelay_teaching_test_mutate(text,jsonb) rename to xelay_private_test_mutate_before_pause;
create function public.xelay_teaching_test_mutate(p_action text,p_payload jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
 if p_action in('record_integrity','integrity_snapshot_reserve','integrity_snapshot_commit') then
  raise exception 'TEST_EXAM_UNAVAILABLE';
 end if;
 return public.xelay_private_test_mutate_before_pause(p_action,p_payload);
end $$;
revoke all on function public.xelay_private_test_mutate_before_pause(text,jsonb) from public,anon,authenticated,service_role;
revoke all on function public.xelay_teaching_test_mutate(text,jsonb) from public,anon;
grant execute on function public.xelay_teaching_test_mutate(text,jsonb) to authenticated;

alter function public.xelay_teaching_seb_control(text,jsonb) rename to xelay_private_seb_control_before_pause;
create function public.xelay_teaching_seb_control(p_action text,p_data jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
begin raise exception 'TEST_EXAM_UNAVAILABLE'; end $$;
revoke all on function public.xelay_private_seb_control_before_pause(text,jsonb) from public,anon,authenticated,service_role;
revoke all on function public.xelay_teaching_seb_control(text,jsonb) from public,anon,authenticated;
grant execute on function public.xelay_teaching_seb_control(text,jsonb) to service_role;

notify pgrst,'reload schema';
commit;
