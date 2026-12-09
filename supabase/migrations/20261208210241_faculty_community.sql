-- Community branches and scoped student parliament leadership. No legacy content is moved.
begin;
set local lock_timeout='5s';
create schema if not exists community_private;
revoke all on schema community_private from public,anon,authenticated;

do $$ declare n text; c text; begin
 foreach n in array array['user_roles_role_check','user_roles_scope_check'] loop
  select pg_get_constraintdef(oid) into c from pg_constraint where conrelid='public.user_roles'::regclass and conname=n and contype='c';
  if c is null or left(c,7)<>'CHECK (' then raise exception 'Unknown role constraint %',n; end if;
  execute format('alter table public.user_roles drop constraint %I',n);
  execute format('alter table public.user_roles add constraint %I check ((%s) or (role=''FACULTY_PARLIAMENT_HEAD'' and university_id is not null and academic_unit_id is not null) or (role=''UNIVERSITY_PARLIAMENT_HEAD'' and university_id is not null and academic_unit_id is null))',n,substr(c,8,length(c)-8));
 end loop;
end $$;
alter table public.user_roles add constraint user_roles_parliament_scope_check check (
 (role<>'FACULTY_PARLIAMENT_HEAD' or (university_id is not null and academic_unit_id is not null)) and
 (role<>'UNIVERSITY_PARLIAMENT_HEAD' or (university_id is not null and academic_unit_id is null)));

create table community_private.branches (
 id uuid primary key default gen_random_uuid(), university_id uuid not null references public.universities(id),
 academic_unit_id uuid, title text not null check(length(btrim(title)) between 3 and 90),
 description text not null default '' check(length(description)<=600),
 color text not null default 'wine' check(color in('wine','blue','green','amber','violet')),
 pinned boolean not null default false, archived boolean not null default false,
 version integer not null default 1, created_by uuid not null references auth.users(id),
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 foreign key(academic_unit_id,university_id) references public.academic_units(id,university_id)
);
create index community_branches_scope on community_private.branches(university_id,academic_unit_id,archived,pinned);
create table community_private.proposals (
 id uuid primary key default gen_random_uuid(), university_id uuid not null references public.universities(id), academic_unit_id uuid,
 user_id uuid not null references auth.users(id), title text not null check(length(btrim(title)) between 3 and 90), description text not null check(length(btrim(description)) between 5 and 600),
 status text not null default 'pending' check(status in('pending','approved','rejected')), resolution text check(length(resolution)<=1000),
 reviewed_by uuid references auth.users(id), branch_id uuid references community_private.branches(id), version integer not null default 1,
 created_at timestamptz not null default now(), reviewed_at timestamptz, foreign key(academic_unit_id,university_id) references public.academic_units(id,university_id)
);
create index community_proposals_scope on community_private.proposals(university_id,academic_unit_id,status,created_at);
create index community_proposals_author on community_private.proposals(user_id,status);
alter table community_private.proposals enable row level security;
create table community_private.posts (
 id uuid primary key default gen_random_uuid(), branch_id uuid not null references community_private.branches(id),
 user_id uuid not null references auth.users(id), title text not null check(length(btrim(title)) between 3 and 180),
 body text not null check(length(btrim(body)) between 1 and 12000), pinned boolean not null default false,
 locked boolean not null default false, hidden boolean not null default false, version integer not null default 1,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create index community_posts_feed on community_private.posts(branch_id,hidden,pinned desc,created_at desc,id);
create table community_private.replies (
 id uuid primary key default gen_random_uuid(),post_id uuid not null references community_private.posts(id),
 user_id uuid not null references auth.users(id),body text not null check(length(btrim(body)) between 1 and 6000),
 hidden boolean not null default false,version integer not null default 1,created_at timestamptz not null default now()
);
create index community_replies_post on community_private.replies(post_id,created_at,id);
create table community_private.reports (
 id uuid primary key default gen_random_uuid(),post_id uuid not null references community_private.posts(id),
 reply_id uuid references community_private.replies(id),user_id uuid not null references auth.users(id),
 reason text not null check(length(btrim(reason)) between 5 and 1000),resolved boolean not null default false,
 resolution text, resolved_by uuid references auth.users(id),created_at timestamptz not null default now()
);
create index community_reports_queue on community_private.reports(resolved,post_id);
create table community_private.audit (
 id bigint generated always as identity primary key,actor_id uuid not null,action text not null,
 target_id uuid,reason text,created_at timestamptz not null default now()
);
create index community_audit_actor on community_private.audit(actor_id,created_at);
create table community_private.receipts (
 actor_id uuid not null, request_id uuid not null,result jsonb not null,primary key(actor_id,request_id)
);
-- All data is accessible only through bounded, explicitly authorized RPCs.
alter table community_private.branches enable row level security;
alter table community_private.posts enable row level security;
alter table community_private.replies enable row level security;
alter table community_private.reports enable row level security;
alter table community_private.audit enable row level security;
alter table community_private.receipts enable row level security;
revoke all on all tables in schema community_private from public,anon,authenticated;
revoke all on all sequences in schema community_private from public,anon,authenticated;


alter table community_private.posts add column kind text not null default 'discussion' check(kind in ('discussion','question'));
alter table community_private.posts add column source_post_id uuid references community_private.posts(id);
alter table community_private.posts add column source_reply_id uuid references community_private.replies(id);
alter table community_private.replies add column parent_id uuid references community_private.replies(id);
alter table community_private.replies add column depth integer not null default 0 check(depth between 0 and 8);
create index community_replies_parent on community_private.replies(parent_id);
create index community_posts_source on community_private.posts(source_post_id);
create table community_private.reactions (
 user_id uuid not null references auth.users(id),post_id uuid not null references community_private.posts(id),
 target_id uuid not null,reply_id uuid references community_private.replies(id),emoji text not null check(emoji in('like','heart','insight','thanks')),
 primary key(user_id,target_id),check(target_id=coalesce(reply_id,post_id))
);
create index community_reactions_post on community_private.reactions(post_id,target_id);
create table community_private.follows(user_id uuid not null references auth.users(id),branch_id uuid not null references community_private.branches(id),primary key(user_id,branch_id));
create table community_private.saved(user_id uuid not null references auth.users(id),post_id uuid not null references community_private.posts(id),primary key(user_id,post_id));
create table community_private.shares(user_id uuid not null references auth.users(id),post_id uuid not null references community_private.posts(id),primary key(user_id,post_id));
create table community_private.views(user_id uuid not null references auth.users(id),post_id uuid not null references community_private.posts(id),day date not null default (now() at time zone 'UTC')::date,primary key(user_id,post_id,day));
create index community_views_post on community_private.views(post_id);
alter table community_private.reactions enable row level security;
alter table community_private.follows enable row level security;
alter table community_private.saved enable row level security;
alter table community_private.shares enable row level security;
alter table community_private.views enable row level security;
revoke all on all tables in schema community_private from public,anon,authenticated;
create function community_private.social(pid uuid, rid uuid default null) returns jsonb language sql stable security definer set search_path=pg_catalog,public as $$
 select jsonb_build_object('reactions',coalesce((select jsonb_object_agg(emoji,n) from(select emoji,count(*) n from community_private.reactions where target_id=coalesce(rid,pid) group by emoji)x),'{}'::jsonb),
 'my_reaction',(select emoji from community_private.reactions where user_id=auth.uid() and target_id=coalesce(rid,pid)),
 'view_count',(select count(*) from community_private.views where post_id=pid),
 'share_count',(select count(*) from community_private.shares where post_id=pid),
 'saved',exists(select 1 from community_private.saved where user_id=auth.uid() and post_id=pid));
$$;

create function community_private.active_user() returns boolean language sql stable security definer set search_path=pg_catalog,public as $$
 select exists(select 1 from auth.users where id=auth.uid() and email_confirmed_at is not null and deleted_at is null and (banned_until is null or banned_until<=now()));
$$;
create function community_private.can_manage(u uuid,f uuid) returns boolean language sql stable security definer set search_path=pg_catalog,public as $$
 select community_private.active_user() and (public.xelay_is_platform_admin() or exists(
 select 1 from public.user_roles r where r.user_id=auth.uid() and r.university_id=u and
 ((r.role='UNIVERSITY_PARLIAMENT_HEAD' and r.academic_unit_id is null) or (r.role='FACULTY_PARLIAMENT_HEAD' and r.academic_unit_id=f and f is not null))));
$$;
create function community_private.can_write(u uuid,f uuid) returns boolean language sql stable security definer set search_path=pg_catalog,public as $$
 select community_private.active_user() and (community_private.can_manage(u,f) or exists(
 select 1 from public.profiles p where p.id=auth.uid() and p.account_type='student' and p.university_id=u and (f is null or p.academic_unit_id=f)));
$$;

create function public.xelay_community_workspace(p_university_id uuid default null,p_branch_id uuid default null,p_offset integer default 0,p_sort text default 'recommended',p_query text default '')
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare u uuid:=p_university_id; v_admin boolean:=false; result jsonb; begin
 if p_offset<0 or p_offset>10000 or p_sort not in('recommended','new','popular','unanswered','saved') or length(p_query)>200 then raise exception 'COMMUNITY_INVALID'; end if;
 if auth.uid() is not null then v_admin:=public.xelay_is_platform_admin(); end if;
 if u is null then select university_id into u from public.profiles where id=auth.uid(); end if;
 if u is null then select id into u from public.universities where is_active order by name limit 1; end if;
 select jsonb_build_object('university_id',u,'is_admin',v_admin,
 'universities',(select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name) order by name),'[]') from public.universities where is_active),
 'units',(select coalesce(jsonb_agg(jsonb_build_object('id',a.id,'name',a.name,'can_manage',community_private.can_manage(u,a.id)) order by a.name),'[]') from public.academic_units a where a.university_id=u and a.is_active),
 'can_manage_university',community_private.can_manage(u,null),
 'can_propose',community_private.can_write(u,null),
 'own_unit_id',(select academic_unit_id from public.profiles where id=auth.uid() and university_id=u),
 'proposals',(select coalesce(jsonb_agg(x),'[]') from (select q.*,a.name as faculty_name,coalesce(nullif(pr.full_name,''),pr.username,'Учасник') as author_name,community_private.can_manage(u,q.academic_unit_id) as can_review from community_private.proposals q left join public.academic_units a on a.id=q.academic_unit_id left join public.profiles pr on pr.id=q.user_id where q.university_id=u and (q.user_id=auth.uid() or community_private.can_manage(u,q.academic_unit_id)) order by (q.status='pending') desc,q.created_at desc limit 200)x),
 'branches',(select coalesce(jsonb_agg(x order by pinned desc,created_at),'[]') from (
  select b.*,exists(select 1 from community_private.follows where user_id=auth.uid() and branch_id=b.id) as followed,a.name as faculty_name,community_private.can_manage(u,b.academic_unit_id) as can_manage,
   community_private.can_write(u,b.academic_unit_id) and not b.archived as can_write,
   (select count(*) from community_private.posts p where p.branch_id=b.id and not p.hidden) as post_count,
   (select count(*) from community_private.replies r join community_private.posts p on p.id=r.post_id where p.branch_id=b.id and not p.hidden and not r.hidden) as reply_count,
   (select count(distinct user_id) from (select user_id from community_private.posts where branch_id=b.id and not hidden union all select r.user_id from community_private.replies r join community_private.posts p on p.id=r.post_id where p.branch_id=b.id and not p.hidden and not r.hidden) people) as participant_count
  from community_private.branches b left join public.academic_units a on a.id=b.academic_unit_id where b.university_id=u
 ) x),
 'posts',(select coalesce(jsonb_agg(to_jsonb(x) || community_private.social(x.id) order by pinned desc,score desc,created_at desc,id),'[]') from (
  select p.*,
 case when exists(select 1 from community_private.follows where user_id=auth.uid() and branch_id=b.id) then 'Тема, за якою ви стежите' when b.academic_unit_id=(select academic_unit_id from profiles where id=auth.uid()) then 'Ваш факультет' else 'Обговорюють в університеті' end as recommendation_reason,
 case when p_sort in('new','unanswered','saved') then 0 else
 (case when p_sort='recommended' then (case when exists(select 1 from community_private.follows where user_id=auth.uid() and branch_id=b.id) then 12 else 0 end)+(case when b.academic_unit_id=(select academic_unit_id from profiles where id=auth.uid()) then 6 else 0 end) else 0 end
 +ln(1+(select count(*) from community_private.reactions where post_id=p.id and reply_id is null))*3
 +ln(1+(select count(distinct user_id) from community_private.replies where post_id=p.id and not hidden))*2)
 /power(1+greatest(0,extract(epoch from(now()-p.created_at))/86400)/3,0.7) end as score,
 coalesce(nullif(pr.full_name,''),pr.username,'Учасник') as author_name,
   (select count(*) from community_private.replies r where r.post_id=p.id and not r.hidden) as reply_count,
   community_private.can_manage(u,b.academic_unit_id) as can_manage
  from community_private.posts p join community_private.branches b on b.id=p.branch_id left join public.profiles pr on pr.id=p.user_id
  where b.university_id=u and (p_branch_id is null or b.id=p_branch_id) and (p_branch_id is not null or not b.archived) and (p_query='' or position(lower(p_query) in lower(p.title||' '||p.body))>0) and (p_sort<>'saved' or exists(select 1 from community_private.saved where user_id=auth.uid() and post_id=p.id)) and (p_sort<>'unanswered' or (p.kind='question' and not exists(select 1 from community_private.replies where post_id=p.id and not hidden))) and (not p.hidden or community_private.can_manage(u,b.academic_unit_id))
  order by p.pinned desc,score desc,p.created_at desc,p.id offset p_offset limit 40
 ) x),
 'leaders',(select coalesce(jsonb_agg(jsonb_build_object('id',r.id,'user_id',r.user_id,'name',p.full_name,'username',p.username,'role',r.role,'academic_unit_id',r.academic_unit_id)),'[]')
  from public.user_roles r join public.profiles p on p.id=r.user_id where v_admin and r.university_id=u and r.role in('FACULTY_PARLIAMENT_HEAD','UNIVERSITY_PARLIAMENT_HEAD')),
 'reports',(select coalesce(jsonb_agg(x),'[]') from (select r.*,p.title as post_title from community_private.reports r
  join community_private.posts p on p.id=r.post_id join community_private.branches b on b.id=p.branch_id
  where not r.resolved and b.university_id=u and community_private.can_manage(u,b.academic_unit_id) order by r.created_at limit 100) x)
 ) into result;
 return result;
end $$;

create function public.xelay_community_thread(p_post_id uuid,p_offset integer default 0)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare p community_private.posts; b community_private.branches; begin
 if p_offset<0 or p_offset>10000 then raise exception 'COMMUNITY_INVALID'; end if;
 select * into p from community_private.posts where id=p_post_id;
 select * into b from community_private.branches where id=p.branch_id;
 if p.id is null or (p.hidden and not community_private.can_manage(b.university_id,b.academic_unit_id)) then raise exception 'COMMUNITY_NOT_FOUND' using errcode='42501'; end if;
 return jsonb_build_object('post',to_jsonb(p) || community_private.social(p.id) || jsonb_build_object('author_name',(select coalesce(nullif(pr.full_name,''),pr.username,'Учасник') from public.profiles pr where pr.id=p.user_id),'can_manage',community_private.can_manage(b.university_id,b.academic_unit_id),'reply_count',(select count(*) from community_private.replies where post_id=p.id and not hidden)), 'can_reply',not p.locked and not p.hidden and not b.archived and community_private.can_write(b.university_id,b.academic_unit_id),
  'related',(select coalesce(jsonb_agg(jsonb_build_object('id',q.id,'title',q.title)),'[]') from community_private.posts q where (q.source_post_id=p.id or q.id=p.source_post_id) and not q.hidden), 'replies',(select coalesce(jsonb_agg(to_jsonb(x) || community_private.social(x.post_id,x.id) order by created_at,id),'[]') from (select r.*,coalesce(nullif(pr.full_name,''),pr.username,'Учасник') as author_name
  from community_private.replies r left join public.profiles pr on pr.id=r.user_id where r.post_id=p.id and (not r.hidden or community_private.can_manage(b.university_id,b.academic_unit_id))
  order by r.created_at,r.id offset p_offset limit 50) x));
end $$;

create function public.xelay_community_mutate(p_action text,p_payload jsonb,p_request_id uuid,p_expected_user_id uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare q community_private.proposals; b community_private.branches; p community_private.posts; r community_private.replies; v_id uuid; u uuid; f uuid; target uuid;
 result jsonb; v_role text; expected integer; begin
 if auth.uid() is null or auth.uid() is distinct from p_expected_user_id or not community_private.active_user() then raise exception 'COMMUNITY_AUTH_REQUIRED' using errcode='42501'; end if;
 if p_request_id is null or p_payload is null or jsonb_typeof(p_payload)<>'object' then raise exception 'COMMUNITY_INVALID'; end if;
 perform pg_advisory_xact_lock(hashtextextended('community:'||auth.uid()::text,0));
 select receipts.result into result from community_private.receipts where actor_id=auth.uid() and request_id=p_request_id;
 if found then return result; end if;
 if (select count(*) from community_private.audit where actor_id=auth.uid() and created_at>now()-interval '1 minute')>=20 then raise exception 'COMMUNITY_RATE_LIMIT'; end if;
 if p_action in('grant_role','revoke_role') then
  if not public.xelay_is_platform_admin() then raise exception 'COMMUNITY_FORBIDDEN' using errcode='42501'; end if;
  u:=(p_payload->>'university_id')::uuid; f:=nullif(p_payload->>'academic_unit_id','')::uuid;
  if p_action='grant_role' then
   v_role:=case when f is null then 'UNIVERSITY_PARLIAMENT_HEAD' else 'FACULTY_PARLIAMENT_HEAD' end;
   select id into target from public.profiles where lower(username)=lower(ltrim(btrim(p_payload->>'username'),'@')) and university_id=u and (f is null or academic_unit_id=f);
   if target is null then raise exception 'COMMUNITY_PROFILE_SCOPE'; end if;
   insert into public.user_roles(user_id,role,university_id,academic_unit_id,granted_by) values(target,v_role,u,f,auth.uid()) on conflict do nothing;
   v_id:=target;
  else
   delete from public.user_roles where id=(p_payload->>'id')::uuid and role in('FACULTY_PARLIAMENT_HEAD','UNIVERSITY_PARLIAMENT_HEAD') returning id into v_id;
   if v_id is null then raise exception 'COMMUNITY_NOT_FOUND'; end if;
  end if;
 elsif p_action='propose_branch' then
  u:=(p_payload->>'university_id')::uuid; f:=nullif(p_payload->>'academic_unit_id','')::uuid;
  if not community_private.can_write(u,f) then raise exception 'COMMUNITY_FORBIDDEN' using errcode='42501'; end if;
  if (select count(*) from community_private.proposals where user_id=auth.uid() and status='pending')>=5 then raise exception 'COMMUNITY_PROPOSAL_LIMIT'; end if;
  insert into community_private.proposals(university_id,academic_unit_id,user_id,title,description) values(u,f,auth.uid(),btrim(p_payload->>'title'),btrim(p_payload->>'description')) returning id into v_id;
 elsif p_action='review_proposal' then
  select * into q from community_private.proposals where id=(p_payload->>'id')::uuid for update;
  if q.id is null or not community_private.can_manage(q.university_id,q.academic_unit_id) then raise exception 'COMMUNITY_FORBIDDEN' using errcode='42501'; end if;
  if q.status<>'pending' or q.version is distinct from (p_payload->>'version')::integer then raise exception 'COMMUNITY_CHANGED'; end if;
  if (p_payload->>'approve')::boolean then
   if (select count(*) from community_private.branches where university_id=q.university_id)>=200 then raise exception 'COMMUNITY_BRANCH_LIMIT'; end if;
   insert into community_private.branches(university_id,academic_unit_id,title,description,created_by) values(q.university_id,q.academic_unit_id,q.title,q.description,auth.uid()) returning id into target;
  else
   if length(btrim(coalesce(p_payload->>'reason','')))<5 then raise exception 'COMMUNITY_REASON_REQUIRED'; end if;
  end if;
  update community_private.proposals set status=case when target is not null then 'approved' else 'rejected' end,resolution=left(p_payload->>'reason',1000),reviewed_by=auth.uid(),reviewed_at=now(),branch_id=target,version=version+1 where id=q.id returning id into v_id;
 elsif p_action='create_branch' then
  u:=(p_payload->>'university_id')::uuid; f:=nullif(p_payload->>'academic_unit_id','')::uuid;
  if not community_private.can_manage(u,f) then raise exception 'COMMUNITY_FORBIDDEN' using errcode='42501'; end if;
  if (select count(*) from community_private.branches where university_id=u)>=200 then raise exception 'COMMUNITY_BRANCH_LIMIT'; end if;
  insert into community_private.branches(university_id,academic_unit_id,title,description,color,created_by)
  values(u,f,btrim(p_payload->>'title'),btrim(coalesce(p_payload->>'description','')),coalesce(p_payload->>'color','wine'),auth.uid()) returning id into v_id;
 elsif p_action='update_branch' then
  select * into b from community_private.branches where id=(p_payload->>'id')::uuid for update;
  if b.id is null or not community_private.can_manage(b.university_id,b.academic_unit_id) then raise exception 'COMMUNITY_FORBIDDEN' using errcode='42501'; end if;
  if b.version is distinct from (p_payload->>'version')::integer then raise exception 'COMMUNITY_CHANGED'; end if;
  update community_private.branches set title=coalesce(btrim(p_payload->>'title'),title),description=coalesce(p_payload->>'description',description),
   color=coalesce(p_payload->>'color',color),pinned=coalesce((p_payload->>'pinned')::boolean,pinned),archived=coalesce((p_payload->>'archived')::boolean,archived),
   version=version+1,updated_at=now() where id=b.id returning id into v_id;
 elsif p_action='create_post' then
  select * into b from community_private.branches where id=(p_payload->>'branch_id')::uuid for update;
  if b.id is null or b.archived or not community_private.can_write(b.university_id,b.academic_unit_id) then raise exception 'COMMUNITY_FORBIDDEN' using errcode='42501'; end if;
  if nullif(p_payload->>'source_post_id','') is not null then
   select * into p from community_private.posts where id=(p_payload->>'source_post_id')::uuid;
   if p.id is null or p.hidden or p.branch_id<>b.id then raise exception 'COMMUNITY_NOT_FOUND'; end if;
   if nullif(p_payload->>'source_reply_id','') is not null and not exists(select 1 from community_private.replies where id=(p_payload->>'source_reply_id')::uuid and post_id=p.id and not hidden) then raise exception 'COMMUNITY_NOT_FOUND'; end if;
  end if;
  insert into community_private.posts(branch_id,user_id,title,body,kind,source_post_id,source_reply_id) values(b.id,auth.uid(),btrim(p_payload->>'title'),btrim(p_payload->>'body'),coalesce(p_payload->>'kind','discussion'),p.id,nullif(p_payload->>'source_reply_id','')::uuid) returning id into v_id;
 elsif p_action in('follow','save','share','view','react') then
  if p_action='follow' then
   select * into b from community_private.branches where id=(p_payload->>'branch_id')::uuid;
   if b.id is null then raise exception 'COMMUNITY_NOT_FOUND'; end if;
   if (p_payload->>'enabled')::boolean then insert into community_private.follows values(auth.uid(),b.id) on conflict do nothing;
   else delete from community_private.follows where user_id=auth.uid() and branch_id=b.id; end if; v_id:=b.id;
  else
   select * into p from community_private.posts where id=(p_payload->>'post_id')::uuid for update;
   select * into b from community_private.branches where id=p.branch_id;
   if p.id is null or p.hidden then raise exception 'COMMUNITY_NOT_FOUND'; end if;
   target:=nullif(p_payload->>'reply_id','')::uuid;
   if target is not null and not exists(select 1 from community_private.replies where id=target and post_id=p.id and not hidden) then raise exception 'COMMUNITY_NOT_FOUND'; end if;
   if p_action='react' then
    if b.archived or not community_private.can_write(b.university_id,b.academic_unit_id) then raise exception 'COMMUNITY_FORBIDDEN' using errcode='42501'; end if;
    if nullif(p_payload->>'emoji','') is null then delete from community_private.reactions where user_id=auth.uid() and target_id=coalesce(target,p.id);
    else insert into community_private.reactions(user_id,post_id,target_id,reply_id,emoji) values(auth.uid(),p.id,coalesce(target,p.id),target,p_payload->>'emoji') on conflict(user_id,target_id) do update set emoji=excluded.emoji; end if;
   elsif p_action='view' then insert into community_private.views(user_id,post_id) values(auth.uid(),p.id) on conflict do nothing;
   elsif p_action='share' then insert into community_private.shares values(auth.uid(),p.id) on conflict do nothing;
   elsif (p_payload->>'enabled')::boolean then insert into community_private.saved values(auth.uid(),p.id) on conflict do nothing;
   else delete from community_private.saved where user_id=auth.uid() and post_id=p.id; end if; v_id:=p.id;
  end if;
 elsif p_action in('reply','moderate_post','moderate_reply','report') then
  select * into p from community_private.posts where id=(p_payload->>'post_id')::uuid;
  select * into b from community_private.branches where id=p.branch_id for update;
  select * into p from community_private.posts where id=p.id for update;
  if p.id is null then raise exception 'COMMUNITY_NOT_FOUND'; end if;
  if p_action in('moderate_post','moderate_reply') then
   if not community_private.can_manage(b.university_id,b.academic_unit_id) then raise exception 'COMMUNITY_FORBIDDEN' using errcode='42501'; end if;
   if length(btrim(coalesce(p_payload->>'reason','')))<5 then raise exception 'COMMUNITY_REASON_REQUIRED'; end if;
   if p_action='moderate_post' then
    if p.version is distinct from (p_payload->>'version')::integer then raise exception 'COMMUNITY_CHANGED'; end if;
    update community_private.posts set hidden=coalesce((p_payload->>'hidden')::boolean,hidden),locked=coalesce((p_payload->>'locked')::boolean,locked),pinned=coalesce((p_payload->>'pinned')::boolean,pinned),version=version+1,updated_at=now() where id=p.id returning id into v_id;
   else
    select * into r from community_private.replies where id=(p_payload->>'reply_id')::uuid and post_id=p.id for update;
    if r.id is null or r.version is distinct from (p_payload->>'version')::integer then raise exception 'COMMUNITY_CHANGED'; end if;
    update community_private.replies set hidden=(p_payload->>'hidden')::boolean,version=version+1 where id=r.id returning id into v_id;
   end if;
  elsif p_action='reply' then
   if p.locked or p.hidden or b.archived or not community_private.can_write(b.university_id,b.academic_unit_id) then raise exception 'COMMUNITY_FORBIDDEN' using errcode='42501'; end if;
   target:=nullif(p_payload->>'parent_id','')::uuid;
   if target is not null then
    select * into r from community_private.replies where id=target and post_id=p.id and not hidden;
    if r.id is null or r.depth>=8 then raise exception 'COMMUNITY_INVALID_PARENT'; end if;
   end if;
   insert into community_private.replies(post_id,user_id,body,parent_id,depth) values(p.id,auth.uid(),btrim(p_payload->>'body'),target,coalesce(r.depth+1,0)) returning id into v_id;
  else
   if p.hidden then raise exception 'COMMUNITY_NOT_FOUND'; end if;
   target:=nullif(p_payload->>'reply_id','')::uuid;
   if target is not null and not exists(select 1 from community_private.replies where id=target and post_id=p.id and not hidden) then raise exception 'COMMUNITY_NOT_FOUND'; end if;
   insert into community_private.reports(post_id,reply_id,user_id,reason) values(p.id,target,auth.uid(),btrim(p_payload->>'reason')) returning id into v_id;
  end if;
 elsif p_action='resolve_report' then
  select branches.* into b from community_private.reports reports join community_private.posts posts on posts.id=reports.post_id join community_private.branches branches on branches.id=posts.branch_id where reports.id=(p_payload->>'id')::uuid;
  if b.id is null or not community_private.can_manage(b.university_id,b.academic_unit_id) then raise exception 'COMMUNITY_FORBIDDEN' using errcode='42501'; end if;
  if length(btrim(coalesce(p_payload->>'reason','')))<5 then raise exception 'COMMUNITY_REASON_REQUIRED'; end if;
  update community_private.reports set resolved=true,resolution=left(p_payload->>'reason',1000),resolved_by=auth.uid() where id=(p_payload->>'id')::uuid and not resolved returning id into v_id;
 else raise exception 'COMMUNITY_INVALID'; end if;
 insert into community_private.audit(actor_id,action,target_id,reason) values(auth.uid(),p_action,v_id,left(p_payload->>'reason',1000));
 result:=jsonb_build_object('id',v_id);
 insert into community_private.receipts(actor_id,request_id,result) values(auth.uid(),p_request_id,result);
 return result;
end $$;
revoke all on all functions in schema community_private from public,anon,authenticated;
revoke all on function public.xelay_community_workspace(uuid,uuid,integer,text,text),public.xelay_community_thread(uuid,integer),public.xelay_community_mutate(text,jsonb,uuid,uuid) from public,anon,authenticated;
grant execute on function public.xelay_community_workspace(uuid,uuid,integer,text,text),public.xelay_community_thread(uuid,integer) to anon,authenticated;
grant execute on function public.xelay_community_mutate(text,jsonb,uuid,uuid) to authenticated;
commit;
