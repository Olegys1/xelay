-- Requires the business entitlement migration. Prepared locally; no production application.
begin;
create schema if not exists business_private;
create table business_private.candidate_invites(
 id uuid primary key default gen_random_uuid(), company_id uuid not null references public.opportunities_companies(id),
 student_id uuid not null references auth.users(id), listing_id uuid references public.opportunities_items(id),
 status text not null default 'pending' check(status in('pending','accepted','declined','blocked')),
 opening_message text not null check(length(opening_message) between 1 and 2000), request_id uuid not null,
 response_request_id uuid, revision integer not null default 1,
 created_at timestamptz not null default now(),updated_at timestamptz not null default now(),
 unique(company_id,student_id),unique(company_id,request_id)
);
create index candidate_invites_student on business_private.candidate_invites(student_id,created_at desc);
create index candidate_invites_quota on business_private.candidate_invites(company_id,created_at desc);
create table business_private.candidate_messages(
 id uuid primary key default gen_random_uuid(),invite_id uuid not null references business_private.candidate_invites(id),
 author_id uuid not null references auth.users(id),body text not null check(length(body) between 1 and 4000),
 request_id uuid not null,created_at timestamptz not null default now(),unique(invite_id,author_id,request_id)
);
create index candidate_messages_thread on business_private.candidate_messages(invite_id,created_at);
alter table business_private.candidate_invites enable row level security;
alter table business_private.candidate_messages enable row level security;
revoke all on business_private.candidate_invites,business_private.candidate_messages from public,anon,authenticated,service_role;

create function business_private.recruiting_access(p_company uuid,p_paid boolean default true)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare ent jsonb;
begin
 perform opportunities_private.assert_actor(); perform business_private.require_actor();
 if coalesce(public.xelay_opportunities_company_role(p_company),'') not in('owner','recruiter') then raise exception 'OPPORTUNITIES_FORBIDDEN' using errcode='42501'; end if;
 if p_paid and not exists(select 1 from public.opportunities_companies where id=p_company and status='approved') then raise exception 'OPPORTUNITIES_VERIFICATION_REQUIRED'; end if;
 ent:=business_private.entitlement(p_company);
 if p_paid and (coalesce((ent->>'active')::boolean,false)=false or coalesce((ent->>'candidateSearch')::boolean,false)=false) then raise exception 'BUSINESS_PLAN_REQUIRED'; end if;
 return ent;
end $$;

create function business_private.validate_audience(p_company uuid,p_audience jsonb)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare a jsonb:=coalesce(p_audience,'{}'::jsonb); ent jsonb:=business_private.entitlement(p_company); depth text; key text; v text; fid uuid; pid uuid;
begin
 if jsonb_typeof(a)<>'object' or octet_length(a::text)>4000 then raise exception 'OPPORTUNITIES_INVALID_INPUT'; end if;
 if exists(select 1 from jsonb_object_keys(a) k where k not in('facultyId','programmeId','years','studyLevels','interests')) then raise exception 'OPPORTUNITIES_INVALID_INPUT'; end if;
 fid:=nullif(a->>'facultyId','')::uuid;pid:=nullif(a->>'programmeId','')::uuid;
 foreach key in array array['years','studyLevels','interests'] loop
  if a ? key and (jsonb_typeof(a->key)<>'array' or jsonb_array_length(a->key)>20) then raise exception 'OPPORTUNITIES_INVALID_INPUT';end if;
 end loop;
 if exists(select 1 from jsonb_array_elements_text(coalesce(a->'years','[]')) x where x !~ '^[1-6]$')
 or exists(select 1 from jsonb_array_elements_text(coalesce(a->'studyLevels','[]')) x where x not in('bachelor','master','postgraduate'))
 or exists(select 1 from jsonb_array_elements_text(coalesce(a->'interests','[]')) x where length(btrim(x)) not between 1 and 80) then raise exception 'OPPORTUNITIES_INVALID_INPUT';end if;
 a:=jsonb_strip_nulls(jsonb_build_object('facultyId',fid,'programmeId',pid,'years',coalesce(a->'years','[]'),'studyLevels',coalesce(a->'studyLevels','[]'),'interests',coalesce(a->'interests','[]')));
 depth:=coalesce(ent->>'targetingLevel','none');
 if fid is not null and (not coalesce((ent->>'active')::boolean,false) or depth='none') then raise exception 'BUSINESS_TARGETING_LEVEL';end if;
 if pid is not null and (fid is null or depth not in('programme','advanced')) then raise exception 'BUSINESS_TARGETING_LEVEL';end if;
 if jsonb_array_length(a->'years')+jsonb_array_length(a->'studyLevels')+jsonb_array_length(a->'interests')>0 and (pid is null or depth<>'advanced') then raise exception 'BUSINESS_TARGETING_LEVEL';end if;
 if fid is not null and not exists(select 1 from public.academic_units where id=fid and is_active) then raise exception 'OPPORTUNITIES_INVALID_INPUT';end if;
 if pid is not null and not exists(select 1 from public.academic_specialties where id=pid and academic_unit_id=fid and is_active) then raise exception 'OPPORTUNITIES_INVALID_INPUT';end if;
 return a;
end $$;

create function business_private.audience_eligible(p_company uuid,p_audience jsonb)
returns boolean language plpgsql stable security definer set search_path='' as $$
begin
 perform business_private.validate_audience(p_company,p_audience);return true;
exception when others then return false;
end $$;

create function business_private.audience_options(p_company uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 perform opportunities_private.assert_actor(); perform business_private.require_actor();
 if coalesce(public.xelay_opportunities_company_role(p_company),'') not in('owner','editor','recruiter') then raise exception 'OPPORTUNITIES_FORBIDDEN' using errcode='42501';end if;
 return jsonb_build_object('targetingLevel',case when coalesce((business_private.entitlement(p_company)->>'active')::boolean,false) then coalesce(business_private.entitlement(p_company)->>'targetingLevel','none') else 'none' end,
 'faculties',coalesce((select jsonb_agg(jsonb_build_object('id',id,'name',name,'universityId',university_id) order by name) from public.academic_units where is_active),'[]'::jsonb),
 'programmes',coalesce((select jsonb_agg(jsonb_build_object('id',id,'name',name,'universityId',university_id,'facultyId',academic_unit_id) order by name) from public.academic_specialties where is_active),'[]'::jsonb),
 'interests','[]'::jsonb);
end $$;

create function business_private.audience_matches(p_audience jsonb,p_user uuid)
returns boolean language sql stable security definer set search_path='' as $$
 select case when coalesce(p_audience->>'facultyId','')='' then null else exists(select 1 from public.profiles p left join public.opportunities_personal q on q.user_id=p.id where p.id=p_user
 and (coalesce(p_audience->>'facultyId','')='' or p.academic_unit_id::text=p_audience->>'facultyId')
 and (coalesce(p_audience->>'programmeId','')='' or p.specialty_id::text=p_audience->>'programmeId')
 and (jsonb_array_length(coalesce(p_audience->'years','[]'))=0 or exists(select 1 from jsonb_array_elements_text(p_audience->'years') y where y=p.study_year::text))
 and (jsonb_array_length(coalesce(p_audience->'studyLevels','[]'))=0 or p_audience->'studyLevels' ? p.experience)
 and (jsonb_array_length(coalesce(p_audience->'interests','[]'))=0 or exists(select 1 from jsonb_array_elements_text(p_audience->'interests') i join jsonb_array_elements_text(coalesce(q.preferences->'directions','[]')) d on lower(btrim(i))=lower(btrim(d))))) end
$$;

create function business_private.candidates(p_company uuid,p_filters jsonb)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare ent jsonb; a jsonb; f jsonb:=coalesce(p_filters,'{}'); rows jsonb; cursor_id uuid; next_id text;
begin
 ent:=business_private.recruiting_access(p_company);
 if jsonb_typeof(f)<>'object' or octet_length(f::text)>6000 then raise exception 'OPPORTUNITIES_INVALID_INPUT';end if;
 a:=business_private.validate_audience(p_company,f-'query'-'skills'-'format'-'city'-'cursor');
 cursor_id:=nullif(f->>'cursor','')::uuid;
 if f ? 'skills' and (jsonb_typeof(f->'skills')<>'array' or jsonb_array_length(f->'skills')>20) then raise exception 'OPPORTUNITIES_INVALID_INPUT';end if;
 if length(coalesce(f->>'query',''))>120 or length(coalesce(f->>'city',''))>120 or coalesce(f->>'format','') not in('','remote','office','hybrid') then raise exception 'OPPORTUNITIES_INVALID_INPUT';end if;
 select coalesce(jsonb_agg(v order by (v->>'id')::uuid),'[]') into rows from (
  select jsonb_build_object('id',r.owner_id,'fullName',coalesce(r.approved_data->>'fullName',''),'headline',coalesce(r.approved_data->>'headline',''),
   'about',coalesce(r.approved_data->>'about',''),'education',coalesce(r.approved_data->>'education',''),'skills',coalesce(r.approved_data->'skills','[]'),
   'city',coalesce(r.approved_data->>'city',''),'format',coalesce(r.approved_data->>'format',''),'avatarUrl',coalesce(r.approved_data->>'avatarUrl',''),
   'faculty',coalesce(u.name,''),'programme',coalesce(s.name,''),'year',p.study_year,'level',coalesce(p.experience,'')) v
  from opportunities_private.resume_reviews r join public.profiles p on p.id=r.owner_id
  left join public.academic_units u on u.id=p.academic_unit_id left join public.academic_specialties s on s.id=p.specialty_id
  join auth.users au on au.id=r.owner_id and au.deleted_at is null and (au.banned_until is null or au.banned_until<=now())
  where r.discoverable and r.approved_data is not null and r.owner_id<>auth.uid()
   and (cursor_id is null or r.owner_id>cursor_id)
   and coalesce(business_private.audience_matches(a,r.owner_id),true)
   and not exists(select 1 from business_private.candidate_invites i where i.company_id=p_company and i.student_id=r.owner_id and i.status='blocked')
   and (coalesce(f->>'city','')='' or lower(coalesce(r.approved_data->>'city',''))=lower(f->>'city'))
   and (coalesce(f->>'format','')='' or r.approved_data->>'format'=case f->>'format' when 'remote' then 'Дистанційно' when 'office' then 'На місці' when 'hybrid' then 'Гібридно' end)
   and not exists(select 1 from jsonb_array_elements_text(coalesce(f->'skills','[]')) sk where not exists(select 1 from jsonb_array_elements_text(coalesce(r.approved_data->'skills','[]')) rs where lower(rs)=lower(sk)))
   and (coalesce(f->>'query','')='' or strpos(lower(concat_ws(' ',r.approved_data->>'fullName',r.approved_data->>'headline',r.approved_data->>'about')),lower(f->>'query'))>0)
  order by r.owner_id limit 21
 ) q;
 if jsonb_array_length(rows)>20 then next_id:=rows->19->>'id';rows:=rows-20;end if;
 return business_private.audience_options(p_company)||jsonb_build_object('items',rows,'nextCursor',next_id,'invitesRemaining',greatest(0,coalesce((ent->>'candidateInvitesPer30Days')::integer,0)-(select count(*) from business_private.candidate_invites where company_id=p_company and created_at>now()-interval '30 days')));
end $$;

create function business_private.recruiting_state(p_company uuid default null,p_invite uuid default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 perform opportunities_private.assert_actor(); perform business_private.require_actor();
 if p_company is not null then perform business_private.recruiting_access(p_company,false);end if;
 return jsonb_build_object('serverAt',now(),'invitations',coalesce((select jsonb_agg(v order by created_at desc) from (
 select i.created_at,jsonb_build_object('id',i.id,'companyId',i.company_id,'companyName',coalesce(c.data->>'name',''),'studentId',i.student_id,
  'studentName',coalesce(p.full_name,''),'listingId',i.listing_id,'listingTitle',coalesce(o.data->>'title',''),'status',i.status,
  'openingMessage',i.opening_message,'revision',i.revision,'createdAt',i.created_at,
  'messages',coalesce((select jsonb_agg(jsonb_build_object('id',m.id,'authorId',m.author_id,'authorName',coalesce(mp.full_name,''),'body',m.body,'createdAt',m.created_at) order by m.created_at,m.id)
    from (select * from business_private.candidate_messages where invite_id=i.id order by created_at desc,id desc limit 100) m left join public.profiles mp on mp.id=m.author_id),'[]'::jsonb)) v
 from business_private.candidate_invites i join public.opportunities_companies c on c.id=i.company_id join public.profiles p on p.id=i.student_id
 left join public.opportunities_items o on o.id=i.listing_id
 where (p_company is null or i.company_id=p_company) and (p_invite is null or i.id=p_invite)
 and (i.student_id=auth.uid() or coalesce(public.xelay_opportunities_company_role(i.company_id),'') in('owner','recruiter'))
 order by i.created_at desc limit 50) q),'[]'::jsonb));
end $$;

create function business_private.recruiting(p_command jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare act text:=p_command->>'action'; c uuid; s uuid; lid uuid; iid uuid; req uuid; txt text; ent jsonb; inv business_private.candidate_invites; oldmsg business_private.candidate_messages; response text;
begin
 perform opportunities_private.assert_actor(); perform business_private.require_actor();
 if octet_length(p_command::text)>12000 then raise exception 'OPPORTUNITIES_INVALID_INPUT';end if;
 if act='list' then return business_private.recruiting_state(nullif(p_command->>'companyId','')::uuid,nullif(p_command->>'inviteId','')::uuid);end if;
 req:=nullif(p_command->>'requestId','')::uuid;if req is null then raise exception 'OPPORTUNITIES_INVALID_INPUT';end if;
 if act='invite' then
  c:=(p_command->>'companyId')::uuid;s:=(p_command->>'studentId')::uuid;lid:=nullif(p_command->>'listingId','')::uuid;txt:=btrim(p_command->>'body');
  perform pg_advisory_xact_lock(hashtextextended('candidate-invite:'||c::text,0));
  ent:=business_private.recruiting_access(c);
  select * into inv from business_private.candidate_invites where company_id=c and request_id=req;
  if found then
   if inv.student_id<>s or inv.opening_message is distinct from txt or inv.listing_id is distinct from lid then raise exception 'OPPORTUNITIES_INVALID_INPUT';end if;
   return business_private.recruiting_state(c,inv.id);
  end if;
  if txt is null or length(txt) not between 1 and 2000 or s=auth.uid() then raise exception 'OPPORTUNITIES_INVALID_INPUT';end if;
  if not exists(select 1 from opportunities_private.resume_reviews r join auth.users u on u.id=r.owner_id where r.owner_id=s and r.discoverable and r.approved_data is not null and u.deleted_at is null and (u.banned_until is null or u.banned_until<=now()))
    or exists(select 1 from business_private.candidate_invites where company_id=c and student_id=s) then raise exception 'BUSINESS_INVITE_UNAVAILABLE';end if;
  if lid is not null and not exists(select 1 from public.opportunities_items where id=lid and company_id=c and status='approved' and (deadline is null or deadline>=(now() at time zone 'Europe/Kyiv')::date)) then raise exception 'OPPORTUNITIES_CLOSED';end if;
  if (select count(*) from business_private.candidate_invites where company_id=c and created_at>now()-interval '30 days')>=coalesce((ent->>'candidateInvitesPer30Days')::integer,0) then raise exception 'BUSINESS_CANDIDATE_QUOTA';end if;
  if (select count(*) from business_private.candidate_invites where company_id=c and created_at>now()-interval '1 minute')>=10 then raise exception 'BUSINESS_RATE_LIMIT';end if;
  insert into business_private.candidate_invites(company_id,student_id,listing_id,opening_message,request_id) values(c,s,lid,txt,req) returning id into iid;
  insert into business_private.audit(actor_id,action,entity_id) values(auth.uid(),'candidate.invite',iid);
  return business_private.recruiting_state(c,iid);
 end if;
 iid:=nullif(p_command->>'id','')::uuid;
 select * into inv from business_private.candidate_invites where id=iid for update;
 if not found or (inv.student_id<>auth.uid() and coalesce(public.xelay_opportunities_company_role(inv.company_id),'') not in('owner','recruiter')) then raise exception 'OPPORTUNITIES_NOT_FOUND';end if;
 if act in('respond','block') then
  if inv.student_id<>auth.uid() then raise exception 'OPPORTUNITIES_FORBIDDEN';end if;
  response:=case when act='block' then 'blocked' else p_command->>'response' end;
  if response='accepted' and not exists(select 1 from public.opportunities_companies where id=inv.company_id and status='approved') then raise exception 'OPPORTUNITIES_VERIFICATION_REQUIRED';end if;
  if response not in('accepted','declined','blocked') or response is null then raise exception 'OPPORTUNITIES_INVALID_INPUT';end if;
  if inv.response_request_id=req then
   if inv.status<>response then raise exception 'OPPORTUNITIES_INVALID_INPUT';end if;
   return business_private.recruiting_state(null,iid);
  end if;
  if act='respond' and (inv.revision<>coalesce((p_command->>'revision')::int,-1) or inv.status<>'pending') then raise exception 'OPPORTUNITIES_STALE';end if;
  if act='block' and inv.status='blocked' then return business_private.recruiting_state(null,iid);end if;
  update business_private.candidate_invites set status=response,revision=revision+1,updated_at=now(),response_request_id=req where id=iid;
 elsif act='message' then
  txt:=btrim(p_command->>'body');
  select * into oldmsg from business_private.candidate_messages where invite_id=iid and author_id=auth.uid() and request_id=req;
  if found then
   if oldmsg.body is distinct from txt then raise exception 'OPPORTUNITIES_INVALID_INPUT';end if;
   return business_private.recruiting_state(null,iid);
  end if;
  if inv.student_id<>auth.uid() and not exists(select 1 from public.opportunities_companies where id=inv.company_id and status='approved') then raise exception 'OPPORTUNITIES_VERIFICATION_REQUIRED';end if;
  if inv.status<>'accepted' then raise exception 'BUSINESS_DIRECT_NOT_ACCEPTED';end if;
  if txt is null or length(txt) not between 1 and 4000 then raise exception 'OPPORTUNITIES_INVALID_INPUT';end if;
  perform pg_advisory_xact_lock(hashtextextended('candidate-message:'||auth.uid()::text,0));
  if (select count(*) from business_private.candidate_messages where author_id=auth.uid() and created_at>now()-interval '1 minute')>=30 then raise exception 'BUSINESS_RATE_LIMIT';end if;
  insert into business_private.candidate_messages(invite_id,author_id,body,request_id) values(iid,auth.uid(),txt,req);
  update business_private.candidate_invites set updated_at=now() where id=iid;
 else raise exception 'OPPORTUNITIES_INVALID_INPUT';end if;
 insert into business_private.audit(actor_id,action,entity_id) values(auth.uid(),'candidate.'||act,iid);
 return business_private.recruiting_state(null,iid);
end $$;

-- Wrap the public entry points; all older consent/moderation/revision rules run unchanged.
alter function public.xelay_opportunities_workspace() rename to workspace_before_recruiting;
alter function public.workspace_before_recruiting() set schema business_private;
create function public.xelay_opportunities_workspace() returns jsonb language plpgsql security definer set search_path='' as $$
declare state jsonb; offers jsonb;
begin
 perform opportunities_private.assert_actor(); state:=business_private.workspace_before_recruiting();
 if not exists(select 1 from business_private.settings where enabled) then return state;end if;
 select coalesce(jsonb_agg(o||jsonb_build_object('audienceMatch',business_private.audience_matches(o->'audience',auth.uid()))),'[]') into offers from jsonb_array_elements(coalesce(state->'opportunities','[]')) o
 where opportunities_private.is_moderator() or public.xelay_opportunities_company_role((o->>'companyId')::uuid) is not null
 or (coalesce((business_private.entitlement((o->>'companyId')::uuid)->>'active')::boolean,false)
   and business_private.audience_eligible((o->>'companyId')::uuid,coalesce(o->'audience','{}')));
 return state||jsonb_build_object('candidateResumes','[]'::jsonb,'opportunities',offers);
end $$;
alter function public.xelay_opportunities_command(jsonb) rename to command_before_recruiting;
alter function public.command_before_recruiting(jsonb) set schema business_private;
create function public.xelay_opportunities_command(p_command jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb; a jsonb; item jsonb:=p_command->'opportunity'; cid uuid; typ text:=p_command->>'type';
begin
 perform opportunities_private.assert_actor();
 if not exists(select 1 from business_private.settings where enabled) then return business_private.command_before_recruiting(p_command);end if;
 if typ='opportunity.save' then
  cid:=(item->>'companyId')::uuid;
  if coalesce(public.xelay_opportunities_company_role(cid),'') not in('owner','editor') then raise exception 'OPPORTUNITIES_FORBIDDEN';end if;
  a:=business_private.validate_audience(cid,coalesce(item->'audience','{}'));
 elsif typ='opportunity.submit' or (typ='opportunity.availability' and p_command->>'action'='resume') or (typ='opportunity.review' and p_command->>'status'='approved') then
  select data,company_id into item,cid from public.opportunities_items where id=(p_command->>'id')::uuid;
  if item is not null then perform business_private.validate_audience(cid,coalesce(item->'audience','{}'));end if;
 elsif typ='application.submit' then
  select data,company_id into item,cid from public.opportunities_items where id=(p_command->>'opportunityId')::uuid;
  if item is not null and not business_private.audience_eligible(cid,coalesce(item->'audience','{}')) then raise exception 'OPPORTUNITIES_CLOSED';end if;
 end if;
 result:=business_private.command_before_recruiting(p_command);
 if typ='opportunity.save' then update public.opportunities_items set data=data||jsonb_build_object('audience',a) where id=(item->>'id')::uuid;end if;
 return public.xelay_opportunities_workspace();
end $$;

create function public.xelay_business_audience_options(p_company_id uuid) returns jsonb language sql security definer set search_path='' as $$select business_private.audience_options(p_company_id)$$;
create function public.xelay_business_candidates(p_company_id uuid,p_filters jsonb default '{}') returns jsonb language sql security definer set search_path='' as $$select business_private.candidates(p_company_id,p_filters)$$;
create function public.xelay_business_recruiting(p_command jsonb) returns jsonb language sql security definer set search_path='' as $$select business_private.recruiting(p_command)$$;
-- The public SECURITY DEFINER wrappers are the only authenticated command/catalogue entrances.
revoke all on function opportunities_private.workspace(),opportunities_private.command(jsonb) from public,anon,authenticated,service_role;
revoke all on function business_private.recruiting_access(uuid,boolean),business_private.validate_audience(uuid,jsonb),business_private.audience_eligible(uuid,jsonb),business_private.audience_options(uuid),business_private.audience_matches(jsonb,uuid),business_private.candidates(uuid,jsonb),business_private.recruiting_state(uuid,uuid),business_private.recruiting(jsonb),business_private.workspace_before_recruiting(),business_private.command_before_recruiting(jsonb) from public,anon,authenticated,service_role;
revoke all on function public.xelay_opportunities_workspace(),public.xelay_opportunities_command(jsonb),public.xelay_business_audience_options(uuid),public.xelay_business_candidates(uuid,jsonb),public.xelay_business_recruiting(jsonb) from public,anon,authenticated,service_role;
grant execute on function public.xelay_opportunities_workspace(),public.xelay_opportunities_command(jsonb),public.xelay_business_audience_options(uuid),public.xelay_business_candidates(uuid,jsonb),public.xelay_business_recruiting(jsonb) to authenticated;
do $$begin if to_regprocedure('business_private.install_notification_triggers()') is not null then perform business_private.install_notification_triggers();end if;end$$;
commit;
