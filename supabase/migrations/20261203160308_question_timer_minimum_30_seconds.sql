begin;
set local lock_timeout='5s';
set local statement_timeout='90s';

-- Validate future edits, imports and publications only. Historical definitions
-- and the question snapshots/deadlines of existing attempts remain unchanged.
alter function public.xelay_private_test_validate_question(jsonb)
 rename to xelay_private_test_validate_question_before_timer_minimum;
create function public.xelay_private_test_validate_question(p_question jsonb)
returns boolean language plpgsql immutable set search_path='' as $$
begin
 if jsonb_typeof(p_question->'time_limit_seconds')='number'
  and (p_question->>'time_limit_seconds')::numeric < 30 then return false; end if;
 return public.xelay_private_test_validate_question_before_timer_minimum(p_question);
end $$;
revoke all on function public.xelay_private_test_validate_question(jsonb),
 public.xelay_private_test_validate_question_before_timer_minimum(jsonb)
 from public,anon,authenticated,service_role;

notify pgrst,'reload schema';
commit;
