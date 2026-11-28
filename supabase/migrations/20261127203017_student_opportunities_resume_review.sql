-- Local preparation only. Does not enable billing, publish listings or alter existing applications.
begin;
create schema if not exists opportunities_private;
revoke all on schema opportunities_private from public,anon,authenticated,service_role;
grant usage on schema opportunities_private to authenticated;

create table opportunities_private.resume_reviews(
  owner_id uuid primary key references auth.users(id) on delete cascade,
  status text not null default 'draft' check(status in('draft','pending','approved','changes','rejected')),
  approved_data jsonb, discoverable boolean not null default false,
  note text not null default '', submitted_at timestamptz, reviewed_at timestamptz, reviewer_id uuid references auth.users(id),
  check(approved_data is null or jsonb_typeof(approved_data)='object')
);
create table opportunities_private.resume_evidence(
  file_id uuid primary key references public.opportunities_files(id) on delete cascade,
  owner_id uuid not null references auth.users(id) on delete cascade
);
-- Payment-backed access only. No client or moderator command can fabricate a subscription.
-- The business billing package will populate this ledger after verified payments.
create table opportunities_private.recruiter_subscriptions(
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.opportunities_companies(id) on delete cascade,
  status text not null check(status in('paid','refunded','cancelled')),
  starts_at timestamptz not null, ends_at timestamptz not null,
  payment_reference text not null unique check(length(btrim(payment_reference)) between 1 and 300),
  check(ends_at>starts_at)
);
create index resume_review_reviewer_idx on opportunities_private.resume_reviews(reviewer_id);
create index resume_evidence_owner_idx on opportunities_private.resume_evidence(owner_id);
create index recruiter_subscription_owner_idx on opportunities_private.recruiter_subscriptions(company_id);
create index resume_review_pending_idx on opportunities_private.resume_reviews(submitted_at) where status='pending';
create index resume_discovery_idx on opportunities_private.resume_reviews(owner_id) where discoverable and approved_data is not null;
create index recruiter_subscription_company_idx on opportunities_private.recruiter_subscriptions(company_id,ends_at) where status='paid';
alter table opportunities_private.resume_reviews enable row level security;
alter table opportunities_private.resume_evidence enable row level security;
alter table opportunities_private.recruiter_subscriptions enable row level security;
revoke all on all tables in schema opportunities_private from public,anon,authenticated,service_role;

create function opportunities_private.assert_actor()
returns void language plpgsql stable security definer set search_path='' as $$
begin
  if auth.uid() is null or not exists(select 1 from auth.users u join auth.sessions s on s.user_id=u.id
    where u.id=auth.uid() and u.email_confirmed_at is not null and u.deleted_at is null
    and (u.banned_until is null or u.banned_until<=now())
    and s.id=nullif(auth.jwt()->>'session_id','')::uuid and (s.not_after is null or s.not_after>now())) then
    raise exception 'OPPORTUNITIES_AUTH_REQUIRED' using errcode='42501';
  end if;
end $$;
create function opportunities_private.is_moderator()
returns boolean language sql stable security definer set search_path='' as $$
 select public.xelay_opportunities_is_admin() and exists(select 1 from auth.sessions s
   where s.user_id=auth.uid() and s.id=nullif(auth.jwt()->>'session_id','')::uuid and s.aal::text='aal2'
     and (s.not_after is null or s.not_after>now()))
$$;
create function opportunities_private.catalog_access()
returns boolean language sql stable security definer set search_path='' as $$
 select opportunities_private.is_moderator()
   or exists(select 1 from opportunities_private.resume_reviews where owner_id=auth.uid() and approved_data is not null)
   or exists(select 1 from public.opportunities_business_accounts where user_id=auth.uid())
$$;
create function opportunities_private.candidate_access()
returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.opportunities_companies c
  join opportunities_private.recruiter_subscriptions s on s.company_id=c.id
  where c.status='approved' and coalesce(c.data->>'kind','company')='company'
    and public.xelay_opportunities_company_role(c.id) in('owner','recruiter')
    and s.status='paid' and s.starts_at<=now() and s.ends_at>now())
$$;
create function opportunities_private.resume_public(p_data jsonb,p_application boolean default false)
returns jsonb language sql immutable security invoker set search_path='' as $$
 select p_data||jsonb_build_object('visibility',case when p_application then 'private' else 'employers' end,
   'contact',case when p_application then coalesce(p_data->>'contact','') else '' end,
   'file',case when p_application then p_data->'file' else 'null'::jsonb end,
   'credentials',coalesce((select jsonb_agg(c-'file'-'url'||'{"file":null,"url":""}'::jsonb)
     from jsonb_array_elements(coalesce(p_data->'credentials','[]')) c),'[]'::jsonb))
$$;
create function opportunities_private.resume_complete(p_data jsonb)
returns boolean language sql immutable security invoker set search_path='' as $$
 select length(btrim(coalesce(p_data->>'fullName',''))) between 2 and 120
  and length(coalesce(p_data->>'avatarUrl',''))>0
  and length(btrim(coalesce(p_data->>'headline',''))) between 3 and 160
  and length(btrim(coalesce(p_data->>'about',''))) between 30 and 2500
  and length(btrim(coalesce(p_data->>'education',''))) between 8 and 3000
  and length(btrim(coalesce(p_data->>'languages',''))) between 2 and 1000
  and length(btrim(coalesce(p_data->>'city',''))) between 2 and 120
  and length(btrim(coalesce(p_data->>'contact',''))) between 4 and 240
  and jsonb_array_length(coalesce(p_data->'skills','[]'))>0
  and jsonb_array_length(coalesce(p_data->'seeking','[]'))>0
  and not exists(select 1 from jsonb_array_elements(coalesce(p_data->'credentials','[]')) c
    where length(btrim(coalesce(c->>'title','')))<2 or length(btrim(coalesce(c->>'issuer','')))<2
      or (coalesce(c->>'url','')='' and coalesce(c->'file','null')='null'::jsonb))
$$;
create function opportunities_private.review_json(p_owner uuid)
returns jsonb language sql stable security definer set search_path='' as $$
 select coalesce((select jsonb_build_object('status',r.status,'note',r.note,'submittedAt',r.submitted_at,
   'reviewedAt',r.reviewed_at,'approvedResume',r.approved_data,'discoverable',r.discoverable)
   from opportunities_private.resume_reviews r where r.owner_id=p_owner),
   '{"status":"draft","note":"","submittedAt":null,"reviewedAt":null,"approvedResume":null,"discoverable":false}'::jsonb)
$$;

-- Keep existing organization workflows behind a private entrypoint; callers cannot bypass the new gate.
alter function public.xelay_opportunities_command(jsonb) set schema opportunities_private;
alter function opportunities_private.xelay_opportunities_command(jsonb) rename to legacy_command;
revoke all on function opportunities_private.legacy_command(jsonb) from public,anon,authenticated,service_role;

create function opportunities_private.command(p_command jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 uid uuid:=auth.uid(); target uuid; kind text:=p_command->>'type'; moderator boolean;
 draft jsonb; old public.opportunities_resumes%rowtype; review opportunities_private.resume_reviews%rowtype;
 proof jsonb; proofs jsonb:='[]'; file jsonb; avatar text; v_note text; decision text; rid uuid;
 item public.opportunities_items%rowtype; shared boolean; snapshot jsonb; application_id uuid; command_id uuid;
begin
 perform opportunities_private.assert_actor();
 moderator:=opportunities_private.is_moderator();
 if not public.xelay_opportunities_enabled() and not moderator then raise exception 'OPPORTUNITIES_DEVELOPMENT'; end if;
 if jsonb_typeof(p_command) is distinct from 'object' or octet_length(p_command::text)>100000 then raise exception 'OPPORTUNITIES_INVALID_INPUT'; end if;
 if exists(select 1 from public.opportunities_audit where actor_id=uid and created_at>now()-interval '1 minute' group by actor_id having count(*)>=100) then raise exception 'OPPORTUNITIES_LIMIT'; end if;
 target:=case when kind='resume.review' then (p_command->>'ownerId')::uuid else uid end;
 if kind like 'resume.%' or kind='application.submit' then
  if kind='resume.review' then
    if not moderator then raise exception 'OPPORTUNITIES_FORBIDDEN' using errcode='42501'; end if;
  elsif exists(select 1 from public.opportunities_business_accounts where user_id=uid) then
    raise exception 'OPPORTUNITIES_FORBIDDEN' using errcode='42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('xelay:opportunities:resume:'||target::text,0));
  select * into old from public.opportunities_resumes where owner_id=target for update;
  select * into review from opportunities_private.resume_reviews where owner_id=target for update;
 end if;
 if kind in('saved.toggle','hidden.toggle','report.submit','event.record','entry.reserve') and not opportunities_private.catalog_access() then
   raise exception 'OPPORTUNITIES_RESUME_REVIEW_REQUIRED' using errcode='42501';
 end if;
 case kind
 when 'resume.save' then
   draft:=p_command->'resume';
   perform public.xelay_opportunities_validate(draft);
   perform public.xelay_opportunities_strings(draft,array['fullName','headline','about','education','languages','experience','projects','city','format','availability','salary','portfolioUrl','contact']);
   if review.status='pending' then raise exception 'OPPORTUNITIES_RESUME_PENDING'; end if;
   if coalesce((draft->>'version')::int,-1)<>coalesce(old.version,0) then raise exception 'OPPORTUNITIES_STALE'; end if;
   if length(btrim(coalesce(draft->>'fullName',''))) not between 2 and 120
    or length(coalesce(draft->>'headline',''))>160 or length(coalesce(draft->>'about',''))>2500
    or length(coalesce(draft->>'education',''))>3000 or length(coalesce(draft->>'languages',''))>1000
    or length(coalesce(draft->>'contact',''))>240
    or jsonb_typeof(draft->'skills') is distinct from 'array' or jsonb_array_length(draft->'skills')>30
    or jsonb_typeof(draft->'seeking') is distinct from 'array' or jsonb_array_length(draft->'seeking')>6
    or exists(select 1 from jsonb_array_elements(draft->'skills') x where jsonb_typeof(x)<>'string' or length(x#>>'{}') not between 1 and 80)
    or exists(select 1 from jsonb_array_elements_text(draft->'seeking') x where x not in('job','internship','course','event','scholarship','offer'))
    or jsonb_typeof(coalesce(draft->'credentials','[]'))<>'array' or jsonb_array_length(coalesce(draft->'credentials','[]'))>10
    then raise exception 'OPPORTUNITIES_INVALID_INPUT'; end if;
   file:=public.xelay_opportunities_file(draft->'file','resume');
   if file is not null and exists(select 1 from opportunities_private.resume_evidence e where e.file_id=(file->>'id')::uuid) then raise exception 'OPPORTUNITIES_FILE_INVALID'; end if;
   for proof in select value from jsonb_array_elements(coalesce(draft->'credentials','[]')) loop
     perform public.xelay_opportunities_strings(proof,array['title','issuer','issuedOn','description','url']);
     rid:=(proof->>'id')::uuid;
     if rid is null or proofs @> jsonb_build_array(jsonb_build_object('id',rid::text))
       or length(coalesce(proof->>'title',''))>180 or length(coalesce(proof->>'issuer',''))>180
       or length(coalesce(proof->>'description',''))>2000 or length(coalesce(proof->>'url',''))>2000
       or (coalesce(proof->>'url','')<>'' and proof->>'url'!~'^https://[^/@[:space:]]+([/:?#]|$)')
       or (coalesce(proof->>'issuedOn','')<>'' and proof->>'issuedOn'!~'^\d{4}-\d{2}-\d{2}$')
       then raise exception 'OPPORTUNITIES_INVALID_INPUT'; end if;
     proof:=public.xelay_opportunities_pick(proof,array['id','title','issuer','issuedOn','description','url'])
        ||jsonb_build_object('file',public.xelay_opportunities_file(proof->'file','resume'),'verified',false);
     if coalesce(proof->'file','null')<>'null'::jsonb then
       if proof->'file'->>'id'=file->>'id'
         or exists(select 1 from public.opportunities_applications a where a.data->'resumeSnapshot'->'file'->>'id'=proof->'file'->>'id')
         or exists(select 1 from opportunities_private.resume_reviews r where r.approved_data->'file'->>'id'=proof->'file'->>'id')
         then raise exception 'OPPORTUNITIES_FILE_INVALID'; end if;
       insert into opportunities_private.resume_evidence(file_id,owner_id) values((proof->'file'->>'id')::uuid,uid) on conflict do nothing;
     end if;
     proofs:=proofs||jsonb_build_array(proof);
   end loop;
   -- Avatar comes from the authenticated student's own profile, never a supplied remote tracking URL.
   select coalesce(p.avatar_url,'') into avatar from public.profiles p where p.id=uid;
   draft:=public.xelay_opportunities_pick(draft,array['fullName','headline','about','education','skills','languages','experience','projects','city','format','availability','salary','portfolioUrl','contact','seeking'])
     ||jsonb_build_object('id',coalesce(old.id,gen_random_uuid()),'ownerId',uid,'file',file,'avatarUrl',coalesce(avatar,''),
       'credentials',proofs,'visibility','private','version',coalesce(old.version,0)+1,'updatedAt',now());
   insert into public.opportunities_resumes(owner_id,id,version,visibility,data) values(uid,(draft->>'id')::uuid,(draft->>'version')::int,'private',draft)
     on conflict(owner_id) do update set version=excluded.version,visibility='private',data=excluded.data,updated_at=now();
   insert into opportunities_private.resume_reviews(owner_id,status) values(uid,'draft')
     on conflict(owner_id) do update set status='draft',note='',submitted_at=null;
 when 'resume.submit' then
   if old.owner_id is null or coalesce((p_command->>'expectedVersion')::int,-1)<>old.version then raise exception 'OPPORTUNITIES_STALE'; end if;
   if review.status='pending' then raise exception 'OPPORTUNITIES_RESUME_PENDING'; end if;
   if not opportunities_private.resume_complete(old.data) then raise exception 'OPPORTUNITIES_RESUME_INCOMPLETE'; end if;
   insert into opportunities_private.resume_reviews(owner_id,status,submitted_at) values(uid,'pending',now())
     on conflict(owner_id) do update set status='pending',note='',submitted_at=now();
   perform public.xelay_opportunities_notify_admins('Резюме на перевірці','Студент подав профіль можливостей.');
 when 'resume.withdraw' then
   if old.owner_id is null or coalesce((p_command->>'expectedVersion')::int,-1)<>old.version or review.status is distinct from 'pending' then raise exception 'OPPORTUNITIES_STALE'; end if;
   update opportunities_private.resume_reviews set status='draft',submitted_at=null where owner_id=uid;
 when 'resume.visibility' then
   if review.approved_data is null or jsonb_typeof(p_command->'visible') is distinct from 'boolean' then raise exception 'OPPORTUNITIES_RESUME_REVIEW_REQUIRED'; end if;
   update opportunities_private.resume_reviews set discoverable=(p_command->>'visible')::boolean where owner_id=uid;
 when 'resume.review' then
   if old.owner_id is null or review.status is distinct from 'pending' or coalesce((p_command->>'expectedVersion')::int,-1)<>old.version then raise exception 'OPPORTUNITIES_STALE'; end if;
   decision:=p_command->>'status'; v_note:=btrim(coalesce(p_command->>'note',''));
   if decision not in('approved','changes','rejected') or length(v_note)>2000 or (decision<>'approved' and v_note='') then raise exception 'OPPORTUNITIES_INVALID_INPUT'; end if;
   if decision='approved' then
     if not opportunities_private.resume_complete(old.data)
       or jsonb_typeof(p_command->'verifiedCredentialIds') is distinct from 'array'
       or exists(select 1 from jsonb_array_elements(old.data->'credentials') c where not (p_command->'verifiedCredentialIds' ? (c->>'id')))
       then raise exception 'OPPORTUNITIES_RESUME_INCOMPLETE'; end if;
     draft:=old.data||jsonb_build_object('credentials',coalesce((select jsonb_agg(c||'{"verified":true}'::jsonb) from jsonb_array_elements(old.data->'credentials') c),'[]'::jsonb));
   end if;
   update opportunities_private.resume_reviews set status=decision,note=v_note,reviewed_at=now(),reviewer_id=uid,
     approved_data=case when decision='approved' then draft else approved_data end where owner_id=target;
   insert into public.opportunities_notifications(user_id,title,body) values(target,
     case when decision='approved' then 'Резюме схвалено' else 'Коментар до резюме' end,coalesce(nullif(v_note,''),'Відкрий можливості Xelay.'));
 when 'application.submit' then
   if review.approved_data is null then raise exception 'OPPORTUNITIES_RESUME_REVIEW_REQUIRED' using errcode='42501'; end if;
   if p_command->'consent' is distinct from 'true'::jsonb then raise exception 'OPPORTUNITIES_CONSENT_REQUIRED'; end if;
   select * into item from public.opportunities_items where id=(p_command->>'opportunityId')::uuid;
   if not found or item.status<>'approved' or item.data->>'applicationMode'<>'internal'
     or not exists(select 1 from public.opportunities_companies where id=item.company_id and status='approved') then raise exception 'OPPORTUNITIES_NOT_FOUND'; end if;
   if item.deadline<(now() at time zone 'Europe/Kyiv')::date then raise exception 'OPPORTUNITIES_CLOSED'; end if;
   if exists(select 1 from public.opportunities_applications where student_id=uid and opportunity_id=item.id) then raise exception 'OPPORTUNITIES_ALREADY_APPLIED'; end if;
   if (select count(*) from public.opportunities_applications where student_id=uid and created_at>now()-interval '1 day')>=30 then raise exception 'OPPORTUNITIES_LIMIT'; end if;
   if length(btrim(coalesce(p_command->>'contact',''))) not between 4 and 240 or length(coalesce(p_command->>'message',''))>3000 then raise exception 'OPPORTUNITIES_INVALID_INPUT'; end if;
   if p_command ? 'resumeVersion' and (p_command->>'resumeVersion')::int is distinct from (review.approved_data->>'version')::int then raise exception 'OPPORTUNITIES_STALE'; end if;
   shared:=item.data->>'kind' not in('course','event');
   snapshot:=case when shared then opportunities_private.resume_public(review.approved_data,true)
     else jsonb_build_object('id',gen_random_uuid(),'ownerId',uid,'fullName',review.approved_data->>'fullName','headline','','about','','education','','skills','[]'::jsonb,'languages','','experience','','projects','','city','','format','','availability','','salary','','portfolioUrl','','contact','','seeking','[]'::jsonb,'visibility','private','file',null,'credentials','[]'::jsonb,'version',0,'updatedAt',now()) end;
   snapshot:=snapshot||jsonb_build_object('contact',p_command->>'contact');
   application_id:=gen_random_uuid();
   insert into public.opportunities_applications(id,opportunity_id,company_id,student_id,status,data)
     values(application_id,item.id,item.company_id,uid,'sent',jsonb_build_object('id',application_id,'opportunityId',item.id,'companyId',item.company_id,
       'studentId',uid,'studentName',snapshot->>'fullName','message',coalesce(p_command->>'message',''),'contact',p_command->>'contact',
       'resumeShared',shared,'resumeSnapshot',snapshot,'status','sent','messages','[]'::jsonb,'createdAt',now(),'updatedAt',now()));
   perform public.xelay_opportunities_notify_company(item.company_id,'Новий відгук','Нова заявка на вашу пропозицію.');
 else
   return opportunities_private.legacy_command(p_command);
 end case;
 insert into public.opportunities_audit(actor_id,action,entity_id,note) values(uid,kind,target,'');
 return public.xelay_opportunities_workspace();
end $$;
create function public.xelay_opportunities_command(p_command jsonb)
returns jsonb language sql security invoker set search_path='' as $$select opportunities_private.command(p_command)$$;

-- Authenticated document opening for résumé PDFs and private achievement evidence.
create or replace function public.xelay_opportunities_can_open_document(p_path text)
returns boolean language plpgsql stable security definer set search_path='' as $$
declare f public.opportunities_files%rowtype;
begin
 perform opportunities_private.assert_actor();
 if not (public.xelay_opportunities_enabled() or opportunities_private.is_moderator()) then return false; end if;
 select * into f from public.opportunities_files where path=p_path and kind in('company','resume');
 if not found then return false; end if;
 if f.owner_id=auth.uid() then return true; end if;
 if opportunities_private.is_moderator() and (f.kind='company' or exists(
   select 1 from opportunities_private.resume_reviews q join public.opportunities_resumes r on r.owner_id=q.owner_id
   where q.status='pending' and (r.data->'file'->>'id'=f.id::text
    or exists(select 1 from jsonb_array_elements(coalesce(r.data->'credentials','[]')) c where c->'file'->>'id'=f.id::text)))) then return true; end if;
 return f.kind='resume' and not exists(select 1 from opportunities_private.resume_evidence where file_id=f.id)
   and exists(select 1 from public.opportunities_applications a where a.status<>'withdrawn'
     and a.data->'resumeSnapshot'->'file'->>'id'=f.id::text and public.xelay_opportunities_company_role(a.company_id) in('owner','recruiter'));
end $$;
create or replace function public.xelay_opportunities_document_access(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare f public.opportunities_files%rowtype;
begin
 perform opportunities_private.assert_actor();
 select * into f from public.opportunities_files where id=p_id and kind in('company','resume');
 if not found or not public.xelay_opportunities_can_open_document(f.path) then raise exception 'OPPORTUNITIES_NOT_FOUND' using errcode='42501'; end if;
 return f.data||jsonb_build_object('id',f.id,'path',f.path,'kind',f.kind,'ownerId',f.owner_id);
end $$;
alter function public.xelay_opportunities_can_read_file(text) set schema opportunities_private;
alter function opportunities_private.xelay_opportunities_can_read_file(text) rename to legacy_can_read_file;
create function public.xelay_opportunities_can_read_file(p_path text)
returns boolean language plpgsql stable security definer set search_path='' as $$
begin
 perform opportunities_private.assert_actor();
 if split_part(p_path,'/',2) in('resume','company') then return public.xelay_opportunities_can_open_document(p_path); end if;
 return opportunities_private.catalog_access() and opportunities_private.legacy_can_read_file(p_path);
end $$;
create policy "Resume authenticated requests only" on storage.objects as restrictive for select to anon,authenticated using(
 bucket_id<>'opportunities-private' or split_part(name,'/',2)<>'resume'
 or (storage.allow_any_operation(array['storage.object.get_authenticated','object.get_authenticated_info','object.head_authenticated_info',
   'storage.object.info_authenticated','storage.object.delete','storage.object.delete_many']) and public.xelay_opportunities_can_open_document(name))
);
alter function public.xelay_opportunities_file_unreferenced(text) set schema opportunities_private;
alter function opportunities_private.xelay_opportunities_file_unreferenced(text) rename to legacy_file_unreferenced;
create function public.xelay_opportunities_file_unreferenced(p_path text)
returns boolean language sql stable security definer set search_path='' as $$
 select opportunities_private.legacy_file_unreferenced(p_path)
  and not exists(select 1 from opportunities_private.resume_evidence e join public.opportunities_files f on f.id=e.file_id where f.path=p_path)
  and not exists(select 1 from opportunities_private.resume_reviews where approved_data->'file'->>'path'=p_path)
$$;
-- Remaining workspace replacement and explicit grants appended below.

create or replace function opportunities_private.workspace()
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare v_uid uuid:=auth.uid(); v_admin boolean; v_access boolean; v_companies uuid[]; v_settings jsonb; v_personal public.opportunities_personal%rowtype; begin
  perform opportunities_private.assert_actor();
  v_access:=opportunities_private.catalog_access();
  if v_uid is null then raise exception 'OPPORTUNITIES_AUTH_REQUIRED' using errcode='42501'; end if;
  if not exists(select 1 from auth.users where id=v_uid and email_confirmed_at is not null and deleted_at is null and (banned_until is null or banned_until<=now())) then
    raise exception 'OPPORTUNITIES_AUTH_REQUIRED' using errcode='42501'; end if;
  v_admin:=opportunities_private.is_moderator();
  select data into v_settings from public.opportunities_settings where id;
  if not coalesce((v_settings->>'enabled')::boolean,false) and not v_admin then raise exception 'OPPORTUNITIES_DEVELOPMENT'; end if;
  select coalesce(array_agg(c.id),'{}'::uuid[]) into v_companies from public.opportunities_companies c
    where public.xelay_opportunities_company_role(c.id) is not null;
  select * into v_personal from public.opportunities_personal where user_id=v_uid;
  return jsonb_build_object(
    'actor',jsonb_build_object('id',v_uid,'name',public.xelay_opportunities_name(v_uid),
      'role',case when v_admin then 'admin'
        when exists(select 1 from public.opportunities_business_accounts where user_id=v_uid and organization_kind='school') then 'school'
        when exists(select 1 from public.opportunities_business_accounts where user_id=v_uid)
          or (cardinality(v_companies)>0 and not exists(select 1 from public.profiles where id=v_uid)) then 'company' else 'student' end,
      'companyIds',to_jsonb(v_companies),'premium',public.xelay_has_participant_access(v_uid)),
    'companies',coalesce((select jsonb_agg(case when v_admin or c.owner_id=v_uid then c.data
      else c.data||'{"ownerId":"","contactEmail":"","contactName":"","registrationCode":"","legalName":"","reviewNote":"","verificationNote":"","verificationFile":null}'::jsonb end order by c.created_at desc)
      from public.opportunities_companies c where v_admin or c.id=any(v_companies) or (v_access and c.status='approved')),'[]'::jsonb),
    'opportunities',coalesce((select jsonb_agg(case when v_admin or i.company_id=any(v_companies) then i.data
      else i.data||'{"reviewNote":""}'::jsonb end order by i.created_at desc)
      from public.opportunities_items i join public.opportunities_companies c on c.id=i.company_id
      where v_admin or i.company_id=any(v_companies) or (v_access and i.status in ('approved','closed') and c.status='approved')
        or exists(select 1 from public.opportunities_applications a where a.opportunity_id=i.id and a.student_id=v_uid)),'[]'::jsonb),
    'resume',(select data from public.opportunities_resumes where owner_id=v_uid),
    'resumeReview',opportunities_private.review_json(v_uid),
    'candidateAccess',opportunities_private.candidate_access(),
    'resumeQueue',case when v_admin then coalesce((select jsonb_agg(jsonb_build_object('resume',x.data,'review',opportunities_private.review_json(x.owner_id))) from
      (select r.data,r.owner_id from public.opportunities_resumes r join opportunities_private.resume_reviews q on q.owner_id=r.owner_id
       where q.status='pending' order by q.submitted_at,r.owner_id limit 100) x),'[]'::jsonb) else '[]'::jsonb end,
    'candidateResumes',case when opportunities_private.candidate_access() then coalesce((select jsonb_agg(opportunities_private.resume_public(x.approved_data)) from
      (select r.approved_data from opportunities_private.resume_reviews r join auth.users u on u.id=r.owner_id
       where r.discoverable and r.approved_data is not null and r.owner_id<>v_uid
        and u.email_confirmed_at is not null and u.deleted_at is null and (u.banned_until is null or u.banned_until<=now())
       order by r.reviewed_at desc,r.owner_id limit 60) x),'[]'::jsonb) else '[]'::jsonb end,
    'applications',coalesce((select jsonb_agg(case when a.status='withdrawn' and a.student_id<>v_uid
      then a.data||jsonb_build_object('resumeSnapshot',(a.data->'resumeSnapshot')||'{"file":null,"contact":""}'::jsonb,'contact','')
      else a.data end order by a.created_at desc) from public.opportunities_applications a
      where a.student_id=v_uid or public.xelay_opportunities_company_role(a.company_id) in ('owner','recruiter')),'[]'::jsonb),
    'savedIds',to_jsonb(coalesce(v_personal.saved_ids,'{}'::uuid[])),
    'hiddenIds',to_jsonb(coalesce(v_personal.hidden_ids,'{}'::uuid[])),
    'campaigns',coalesce((select jsonb_agg(a.data||case when v_admin or a.company_id=any(v_companies) then '{}'::jsonb else '{"reviewNote":""}'::jsonb end)
      from public.opportunities_campaigns a where v_admin or a.company_id=any(v_companies)
        or (v_access and public.xelay_opportunities_campaign_live(a.id) and public.xelay_opportunities_campaign_matches(a.id)
          and not public.xelay_has_participant_access(v_uid))),'[]'::jsonb),
    'orders',coalesce((select jsonb_agg(o.data order by o.created_at desc) from public.opportunities_orders o
      where v_admin or public.xelay_opportunities_company_role(o.company_id)='owner'),'[]'::jsonb),
    'events','[]'::jsonb,
    'metrics',coalesce((select jsonb_agg(jsonb_build_object('campaignId',a.id,
      'impressions',case when counts.reach>=coalesce((v_settings->>'minimumSegmentSize')::int,30) then counts.impressions else null end,
      'clicks',case when counts.reach>=coalesce((v_settings->>'minimumSegmentSize')::int,30) then counts.clicks else null end,
      'saves',case when counts.reach>=coalesce((v_settings->>'minimumSegmentSize')::int,30) then counts.saves else null end,
      'hides',case when counts.reach>=coalesce((v_settings->>'minimumSegmentSize')::int,30) then counts.hides else null end,
      'reach',case when counts.reach>=coalesce((v_settings->>'minimumSegmentSize')::int,30) then counts.reach else null end,
      'applications',case when counts.reach>=coalesce((v_settings->>'minimumSegmentSize')::int,30) then
        (select count(*) from public.opportunities_applications p where p.opportunity_id=a.opportunity_id and p.status<>'withdrawn') else null end,
      'suppressed',counts.reach<coalesce((v_settings->>'minimumSegmentSize')::int,30)))
      from public.opportunities_campaigns a cross join lateral (
        select count(distinct e.actor_id) reach,count(*) filter(where type='impression') impressions,
          count(*) filter(where type='click') clicks,count(*) filter(where type='save') saves,count(*) filter(where type='hide') hides
        from public.opportunities_events e where e.campaign_id=a.id and e.created_at>now()-interval '90 days') counts
      where v_admin or public.xelay_opportunities_company_role(a.company_id) in ('owner','editor')),'[]'::jsonb),
    'members',coalesce((select jsonb_agg(jsonb_build_object('id',m.id,'companyId',m.company_id,'userId',m.user_id,'email',m.email,'role',m.role,'status',m.status))
      from public.opportunities_members m where m.user_id=v_uid or public.xelay_opportunities_company_role(m.company_id)='owner'),'[]'::jsonb),
    'reports',coalesce((select jsonb_agg(jsonb_build_object('id',r.id,'actorId',r.actor_id,'opportunityId',r.opportunity_id,
      'reason',r.reason,'status',r.status,'createdAt',r.created_at)) from public.opportunities_reports r where v_admin or r.actor_id=v_uid),'[]'::jsonb),
    'notifications',coalesce((select jsonb_agg(jsonb_build_object('id',n.id,'userId',n.user_id,'title',n.title,'body',n.body,'read',n.read,'createdAt',n.created_at))
      from (select * from public.opportunities_notifications where user_id=v_uid order by created_at desc limit 100) n),'[]'::jsonb),
    'audit',case when v_admin then coalesce((select jsonb_agg(jsonb_build_object('id',a.id,'actorId',a.actor_id,'action',a.action,'entityId',a.entity_id,'note',a.note,'createdAt',a.created_at))
      from (select * from public.opportunities_audit order by created_at desc limit 200) a),'[]'::jsonb) else '[]'::jsonb end,
    'settings',v_settings,
    'preferences',coalesce(v_personal.preferences,'{"digest":false,"directions":[],"hiddenCompanyIds":[],"lastEntryAt":null}'::jsonb));
end $$;


create or replace function public.xelay_opportunities_workspace()
returns jsonb language sql volatile security invoker set search_path='' as $$select opportunities_private.workspace()$$;

-- Refresh policy references after moving old helpers into the private schema.
drop policy "Opportunities authorized PDF read" on storage.objects;
create policy "Opportunities authorized PDF read" on storage.objects for select to authenticated
 using(bucket_id='opportunities-private' and public.xelay_opportunities_can_read_file(name));
drop policy "Opportunities PDF read guard" on storage.objects;
create policy "Opportunities PDF read guard" on storage.objects as restrictive for select to anon,authenticated
 using(bucket_id<>'opportunities-private' or public.xelay_opportunities_can_read_file(name));
drop policy "Opportunities unattached PDF cleanup" on storage.objects;
create policy "Opportunities unattached PDF cleanup" on storage.objects for delete to authenticated
 using(bucket_id='opportunities-private' and public.xelay_opportunities_file_unreferenced(name));
drop policy "Opportunities PDF delete guard" on storage.objects;
create policy "Opportunities PDF delete guard" on storage.objects as restrictive for delete to anon,authenticated
 using(bucket_id<>'opportunities-private' or public.xelay_opportunities_file_unreferenced(name));

revoke all on all functions in schema opportunities_private from public,anon,authenticated,service_role;
grant execute on function opportunities_private.workspace(),opportunities_private.command(jsonb) to authenticated;
revoke all on function public.xelay_opportunities_workspace(),public.xelay_opportunities_command(jsonb),
 public.xelay_opportunities_document_access(uuid),public.xelay_opportunities_can_open_document(text),
 public.xelay_opportunities_can_read_file(text),public.xelay_opportunities_file_unreferenced(text) from public,anon,authenticated,service_role;
grant execute on function public.xelay_opportunities_workspace(),public.xelay_opportunities_command(jsonb),
 public.xelay_opportunities_document_access(uuid) to authenticated;
grant execute on function public.xelay_opportunities_can_open_document(text),public.xelay_opportunities_can_read_file(text),
 public.xelay_opportunities_file_unreferenced(text) to anon,authenticated;
notify pgrst,'reload schema';
-- Retain the existing digest opt-in, notification-center rules and cadence.
-- Gate both preparation and final delivery so old queued mail cannot bypass review.
do $resume_digest_gate$
declare source text; needle text;
begin
 if to_regprocedure('public.xelay_prepare_opportunities_digest()') is not null then
  select pg_get_functiondef('public.xelay_prepare_opportunities_digest()'::regprocedure) into source;
  needle := 'where pref.preferences->''digest''=''true''::jsonb';
  if strpos(source,needle)=0 then raise exception 'OPPORTUNITIES_DIGEST_PREPARE_CHANGED'; end if;
  execute replace(source,needle,needle||' and exists(select 1 from opportunities_private.resume_reviews rr where rr.owner_id=pref.user_id and rr.approved_data is not null)');
 end if;
 if to_regprocedure('public.xelay_opportunities_digest_context(uuid,uuid)') is not null then
  select pg_get_functiondef('public.xelay_opportunities_digest_context(uuid,uuid)'::regprocedure) into source;
  needle := 'where u.id=v_job.recipient_id';
  if strpos(source,needle)=0 then raise exception 'OPPORTUNITIES_DIGEST_CONTEXT_CHANGED'; end if;
  execute replace(source,needle,needle||' and exists(select 1 from opportunities_private.resume_reviews rr where rr.owner_id=u.id and rr.approved_data is not null)');
 end if;
end $resume_digest_gate$;
commit;
