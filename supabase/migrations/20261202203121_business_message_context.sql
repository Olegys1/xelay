begin;
-- Only the existing, authorized booking snapshot receives its participant name.
do $$ declare source text;before text;begin
 source:=pg_get_functiondef('business_private.tutoring_workspace()'::regprocedure);before:=source;
 source:=replace(source,'''studentId'',b.student_id,','''studentId'',b.student_id,''studentName'',coalesce((select p.full_name from public.profiles p where p.id=b.student_id),''Студент''),');
 if source=before then raise exception 'Tutoring workspace definition changed';end if;
 execute source;
end $$;
commit;
