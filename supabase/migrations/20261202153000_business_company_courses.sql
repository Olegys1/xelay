-- Local release preparation only: company-owned training uses the existing review flow.
-- Authorization, course completeness, file ownership and application privacy remain unchanged.
begin;
do $$
declare definition text;
  original_guard constant text := 'then v_data->>''kind'' in (''course'',''event'') else v_data->>''kind'' in (''job'',''internship'',''event'')';
  expanded_guard constant text := 'then v_data->>''kind'' in (''course'',''event'') else v_data->>''kind'' in (''job'',''internship'',''course'',''event'')';
begin
  definition := pg_get_functiondef('opportunities_private.legacy_command(jsonb)'::regprocedure);
  if position(original_guard in definition) = 0
     or length(definition) - length(replace(definition, original_guard, '')) <> length(original_guard)
  then raise exception 'OPPORTUNITIES_COMPANY_COURSE_GUARD_DRIFT'; end if;
  execute replace(definition, original_guard, expanded_guard);
end $$;
commit;
