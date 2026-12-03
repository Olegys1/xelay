alter table business_private.tutors add column accepts_urgent boolean not null default true;

create function business_private.set_tutor_urgent(p_enabled boolean,p_revision integer) returns jsonb
language plpgsql security definer set search_path='' as $$
declare u uuid:=business_private.require_actor(); t business_private.tutors%rowtype;
begin
 select * into t from business_private.tutors where owner_id=u for update;
 if t.id is null then raise exception 'BUSINESS_FORBIDDEN';end if;
 if p_enabled is null or p_revision is null then raise exception 'BUSINESS_INVALID_INPUT';end if;
 if t.revision<>p_revision then raise exception 'BUSINESS_STALE';end if;
 update business_private.tutors set accepts_urgent=p_enabled,revision=revision+1,updated_at=now() where id=t.id;
 return jsonb_build_object('enabled',p_enabled);
end$$;
create function public.xelay_set_tutor_urgent(p_enabled boolean,p_revision integer) returns jsonb
language sql security invoker set search_path='' as $$select business_private.set_tutor_urgent(p_enabled,p_revision)$$;
revoke all on function business_private.set_tutor_urgent(boolean,integer),public.xelay_set_tutor_urgent(boolean,integer) from public,anon,authenticated,service_role;
grant execute on function business_private.set_tutor_urgent(boolean,integer),public.xelay_set_tutor_urgent(boolean,integer) to authenticated;

-- Patch the existing bodies rather than bypassing their actor checks and locking order.
do $patch$
declare f regprocedure; old text; updated text; pair record;
begin
 for pair in select * from (values
 ('business_private.tutoring_workspace_before_urgent_commission()', '''priority'',t.priority', '''priority'',t.priority,''acceptsUrgent'',t.accepts_urgent'),
 ('business_private.tutoring_workspace_before_urgent_commission()', 't.owner_id=u and t.status=''approved'' and o.status=''published''', 't.owner_id=u and t.accepts_urgent and t.status=''approved'' and o.status=''published'''),
 ('business_private.notification_urgent_eligible(uuid,uuid)', 't.owner_id=u and t.status=''approved''', 't.owner_id=u and t.accepts_urgent and t.status=''approved'''),
 ('business_private.tutoring_command_before_urgent_commission(jsonb)', 'p.owner_id<>u or p.status<>''approved'' or o.status<>''published'' or r.student_id=u', 'p.owner_id<>u or not p.accepts_urgent or p.status<>''approved'' or o.status<>''published'' or r.student_id=u'),
 ('business_private.tutoring_command_before_urgent_commission(jsonb)', 'if p.status<>''approved'' or o.status<>''published'' or lower(o.subject)<>lower(r.subject)', 'if not p.accepts_urgent or p.status<>''approved'' or o.status<>''published'' or lower(o.subject)<>lower(r.subject)')
 ) as changes(signature,needle,replacement) loop
  f:=pair.signature::regprocedure;old:=pg_get_functiondef(f);
  if strpos(old,pair.needle)=0 then raise exception 'Availability migration source drift: %',pair.signature;end if;
  updated:=replace(old,pair.needle,pair.replacement);execute updated;
 end loop;
end $patch$;
