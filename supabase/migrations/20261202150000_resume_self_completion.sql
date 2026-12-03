-- Preserve all subsequent authorization and isolation changes to the command.
begin;
do $migration$
declare source text; needle text := $old$ when 'resume.submit' then
   if old.owner_id is null or coalesce((p_command->>'expectedVersion')::int,-1)<>old.version then raise exception 'OPPORTUNITIES_STALE'; end if;
   if review.status='pending' then raise exception 'OPPORTUNITIES_RESUME_PENDING'; end if;
   if not opportunities_private.resume_complete(old.data) then raise exception 'OPPORTUNITIES_RESUME_INCOMPLETE'; end if;
   insert into opportunities_private.resume_reviews(owner_id,status,submitted_at) values(uid,'pending',now())
     on conflict(owner_id) do update set status='pending',note='',submitted_at=now();
   perform public.xelay_opportunities_notify_admins('Резюме на перевірці','Студент подав профіль можливостей.');
$old$; replacement text := $new$ when 'resume.submit' then
   if old.owner_id is null or coalesce((p_command->>'expectedVersion')::int,-1)<>old.version then raise exception 'OPPORTUNITIES_STALE'; end if;
   if not opportunities_private.resume_complete(old.data) then raise exception 'OPPORTUNITIES_RESUME_INCOMPLETE'; end if;
   if p_command ? 'discoverable' and jsonb_typeof(p_command->'discoverable') is distinct from 'boolean' then raise exception 'OPPORTUNITIES_INVALID'; end if;
   insert into opportunities_private.resume_reviews(owner_id,status,submitted_at,approved_data,discoverable) values(uid,'approved',now(),old.data,coalesce((p_command->>'discoverable')::boolean,review.discoverable,false))
     on conflict(owner_id) do update set status='approved',note='',submitted_at=now(),reviewed_at=null,approved_data=excluded.approved_data,discoverable=excluded.discoverable;
$new$;
begin
 source := replace(pg_get_functiondef('opportunities_private.command(jsonb)'::regprocedure), E'\r\n', E'\n');
 if position(needle in source)=0 then raise exception 'Resume submit definition changed; migration stopped'; end if;
 execute replace(source,needle,replacement);
end $migration$;
update opportunities_private.resume_reviews q set status='approved',note='',reviewed_at=null,approved_data=r.data from public.opportunities_resumes r where q.owner_id=r.owner_id and q.status='pending' and opportunities_private.resume_complete(r.data);
update opportunities_private.resume_reviews set status='draft',note='',submitted_at=null where status='pending';
commit;
