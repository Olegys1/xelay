-- Local candidate migration. No secrets or channel messages are embedded here.
begin;
alter table public.news_posts add column if not exists telegram_blocks jsonb;
create table public.telegram_news_sources (
  channel_id bigint primary key check(channel_id=-1003902949000),
  username text not null check(username='xelayknu'),
  mode text not null default 'automatic' check(mode in ('automatic','review','hashtag')),
  paused boolean not null default false,
  publisher_id uuid not null references public.profiles(id),
  updated_at timestamptz not null default now(),
  last_import_at timestamptz
);
alter table public.telegram_news_sources add column next_revision bigint not null default 0;
create table public.telegram_news_messages(
 channel_id bigint not null references public.telegram_news_sources(channel_id),message_id bigint not null,
 source_key text not null,telegram_date bigint not null,update_id bigint not null,revision bigint not null,
 payload jsonb not null,received_at timestamptz not null default now(),primary key(channel_id,message_id)
);
alter table public.telegram_news_messages enable row level security;
revoke all on public.telegram_news_messages from public,anon,authenticated;
grant all on public.telegram_news_messages to service_role;
create function public.xelay_telegram_news_receive(p_update jsonb) returns text
language plpgsql security invoker set search_path='' as $$
declare m jsonb:=coalesce(p_update->'edited_channel_post',p_update->'channel_post');s public.telegram_news_sources;
 old public.telegram_news_messages;k text;d bigint;r bigint;u bigint;
begin
 if m is null or (m->'chat'->>'id')::bigint is distinct from -1003902949000 or m->'chat'->>'type' is distinct from 'channel' then return null; end if;
 if octet_length(p_update::text)>524288 then raise exception 'UPDATE_TOO_LARGE'; end if;
 select * into s from public.telegram_news_sources where channel_id=-1003902949000 for update;
 if not found then raise exception 'SOURCE_NOT_CONFIGURED'; end if;
 u:=(p_update->>'update_id')::bigint;d:=coalesce((m->>'edit_date')::bigint,(m->>'date')::bigint);
 if u is null or d is null or (m->>'message_id')::bigint is null then raise exception 'INVALID_UPDATE'; end if;
 k:=s.channel_id::text||':'||case when m->>'media_group_id' is not null then 'album:'||(m->>'media_group_id') else m->>'message_id' end;
 select * into old from public.telegram_news_messages where channel_id=s.channel_id and message_id=(m->>'message_id')::bigint;
 if found and (old.telegram_date>d or (old.telegram_date=d and old.update_id>=u)) then return old.source_key; end if;
 update public.telegram_news_sources set next_revision=next_revision+1 where channel_id=s.channel_id returning next_revision into r;
 insert into public.telegram_news_messages(channel_id,message_id,source_key,telegram_date,update_id,revision,payload)
 values(s.channel_id,(m->>'message_id')::bigint,k,d,u,r,p_update)
 on conflict(channel_id,message_id) do update set source_key=excluded.source_key,telegram_date=excluded.telegram_date,update_id=excluded.update_id,revision=excluded.revision,payload=excluded.payload,received_at=now();
 return k;
end $$;
revoke all on function public.xelay_telegram_news_receive(jsonb) from public,anon,authenticated,service_role;
grant execute on function public.xelay_telegram_news_receive(jsonb) to service_role;
create table public.telegram_news_imports (
  channel_id bigint not null references public.telegram_news_sources(channel_id),
  source_key text not null check(length(source_key) between 1 and 180),
  post_id uuid unique references public.news_posts(id) on delete restrict,
  revision bigint not null default -1,
  payload jsonb not null default '{}',
  published_payload jsonb,
  state text not null default 'pending' check(state in ('pending','published','skipped','unsupported','conflict')),
  primary key(channel_id,source_key)
);
alter table public.telegram_news_sources enable row level security;
alter table public.telegram_news_imports enable row level security;
revoke all on public.telegram_news_sources,public.telegram_news_imports from public,anon,authenticated;
grant select on public.telegram_news_sources,public.telegram_news_imports to authenticated;
grant all on public.telegram_news_sources,public.telegram_news_imports to service_role;
create policy telegram_sources_admin_read on public.telegram_news_sources for select to authenticated
  using(public.xelay_is_platform_news_admin());
create policy telegram_imports_admin_read on public.telegram_news_imports for select to authenticated
  using(public.xelay_is_platform_news_admin());

create function public.xelay_telegram_news_configure(p_mode text,p_paused boolean)
returns void language plpgsql security definer set search_path='' as $$
begin
  if not public.xelay_is_platform_news_admin() then raise exception 'ADMIN_MFA_REQUIRED' using errcode='42501'; end if;
  if p_mode is null or p_mode not in ('automatic','review','hashtag') or p_paused is null then raise exception 'INVALID_SETTINGS'; end if;
  insert into public.telegram_news_sources(channel_id,username,mode,paused,publisher_id)
    values(-1003902949000,'xelayknu',p_mode,p_paused,auth.uid())
    on conflict(channel_id) do update set mode=excluded.mode,paused=excluded.paused,updated_at=now();
end $$;
revoke all on function public.xelay_telegram_news_configure(text,boolean) from public,anon,authenticated,service_role;
grant execute on function public.xelay_telegram_news_configure(text,boolean) to authenticated;

-- Only the trusted receiver can call this. The source row serializes all writes,
-- making concurrent duplicate deliveries safe without touching the post identity.
create function public.xelay_telegram_news_ingest(p_channel bigint,p_key text,p_revision bigint,p_payload jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare s public.telegram_news_sources; i public.telegram_news_imports; n public.news_posts;
  new_id uuid; target_status text; b jsonb;
begin
  select * into s from public.telegram_news_sources where channel_id=p_channel for update;
  if not found then raise exception 'SOURCE_NOT_CONFIGURED'; end if;
  if s.paused then return jsonb_build_object('state','paused'); end if;
  if p_revision is null or p_revision<0 or p_key is null or length(p_key)>180 or jsonb_typeof(p_payload)<>'object'
    or length(coalesce(p_payload->>'title','')) not between 3 and 180
    or length(coalesce(p_payload->>'body','')) not between 1 and 16000
    or coalesce(p_payload->>'sourceUrl','') !~ '^https://t\.me/xelayknu/[0-9]+$'
    or jsonb_typeof(p_payload->'blocks') is distinct from 'array' then raise exception 'INVALID_IMPORT'; end if;
  if jsonb_array_length(p_payload->'blocks')>300 then raise exception 'TOO_MANY_BLOCKS'; end if;
  for b in select value from jsonb_array_elements(p_payload->'blocks') loop
    if b->>'type'='photo' then
      if coalesce(b->>'path','') !~ '^telegram/[0-9]+/[0-9]+-[0-9]+\.jpg$' then raise exception 'INVALID_MEDIA'; end if;
    elsif b->>'type'='text' then
      if jsonb_typeof(b->'text') is distinct from 'string' or length(b->>'text')>16000 then raise exception 'INVALID_TEXT'; end if;
    elsif b->>'type' is distinct from 'external' then raise exception 'INVALID_BLOCK'; end if;
  end loop;
  select * into i from public.telegram_news_imports where channel_id=p_channel and source_key=p_key;
  if found and i.revision>=p_revision then return jsonb_build_object('state',i.state,'post_id',i.post_id,'duplicate',true); end if;
  if i.post_id is not null then
    select * into n from public.news_posts where id=i.post_id for update;
    -- Preserve manual edits and archived posts instead of silently overwriting them.
    if n.status='archived' or n.title is distinct from i.published_payload->>'title' or n.body is distinct from i.published_payload->>'body'
      or n.telegram_blocks is distinct from i.published_payload->'blocks' then
      update public.telegram_news_imports set state='conflict',revision=p_revision where channel_id=p_channel and source_key=p_key;
      return jsonb_build_object('state','conflict','post_id',i.post_id);
    end if;
  end if;
  target_status:=case when s.mode='review' then 'pending'
    when s.mode='hashtag' and coalesce((p_payload->>'hashtag')::boolean,false)=false then 'skipped' else 'published' end;
  new_id:=i.post_id;
  if target_status='published' then
    if new_id is null then
      insert into public.news_posts(university_id,academic_unit_id,post_type,title,excerpt,body,status,published_by,link_url,telegram_blocks)
      values(null,null,'news',p_payload->>'title',left(p_payload->>'body',280),p_payload->>'body','published',s.publisher_id,p_payload->>'sourceUrl',p_payload->'blocks') returning id into new_id;
    else
      update public.news_posts set title=p_payload->>'title',excerpt=left(p_payload->>'body',280),body=p_payload->>'body',
        telegram_blocks=p_payload->'blocks',updated_at=now() where id=new_id;
    end if;
  end if;
  insert into public.telegram_news_imports(channel_id,source_key,post_id,revision,payload,state)
    values(p_channel,p_key,new_id,p_revision,p_payload,target_status)
    on conflict(channel_id,source_key) do update set post_id=excluded.post_id,revision=excluded.revision,payload=excluded.payload,state=excluded.state;
  update public.telegram_news_sources set last_import_at=now() where channel_id=p_channel;
  if target_status='published' then update public.telegram_news_imports set published_payload=p_payload where channel_id=p_channel and source_key=p_key; end if;
  return jsonb_build_object('state',target_status,'post_id',new_id);
end $$;
revoke all on function public.xelay_telegram_news_ingest(bigint,text,bigint,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.xelay_telegram_news_ingest(bigint,text,bigint,jsonb) to service_role;

create function public.xelay_telegram_news_approve(p_key text) returns uuid
language plpgsql security definer set search_path='' as $$
declare s public.telegram_news_sources; i public.telegram_news_imports; n public.news_posts; new_id uuid;
begin
 if not public.xelay_is_platform_news_admin() then raise exception 'ADMIN_MFA_REQUIRED' using errcode='42501'; end if;
 select * into s from public.telegram_news_sources where channel_id=-1003902949000 for update;
 if not found or s.paused then raise exception 'SOURCE_PAUSED'; end if;
 select * into i from public.telegram_news_imports where channel_id=s.channel_id and source_key=p_key for update;
 if not found or i.state<>'pending' then raise exception 'NOT_PENDING'; end if;
 new_id:=i.post_id;
 if new_id is null then
  insert into public.news_posts(university_id,academic_unit_id,post_type,title,excerpt,body,status,published_by,link_url,telegram_blocks)
   values(null,null,'news',i.payload->>'title',left(i.payload->>'body',280),i.payload->>'body','published',auth.uid(),i.payload->>'sourceUrl',i.payload->'blocks') returning id into new_id;
 else
  select * into n from public.news_posts where id=new_id for update;
  if n.status='archived' or n.title is distinct from i.published_payload->>'title' or n.body is distinct from i.published_payload->>'body'
    or n.telegram_blocks is distinct from i.published_payload->'blocks' then raise exception 'MANUAL_EDIT_CONFLICT'; end if;
  update public.news_posts set title=i.payload->>'title',excerpt=left(i.payload->>'body',280),body=i.payload->>'body',telegram_blocks=i.payload->'blocks',updated_at=now() where id=new_id;
 end if;
 update public.telegram_news_imports set state='published',post_id=new_id,published_payload=payload where channel_id=s.channel_id and source_key=p_key;
 return new_id;
end $$;
revoke all on function public.xelay_telegram_news_approve(text) from public,anon,authenticated,service_role;
grant execute on function public.xelay_telegram_news_approve(text) to authenticated;

-- Editors, faculty heads and SPU heads must not edit or delete imported platform news.
create function public.xelay_telegram_news_guard() returns trigger language plpgsql security definer set search_path='' as $$
begin
  if public.xelay_platform_news_is_trusted_backend() then
    if tg_op='DELETE' then return old; else return new; end if;
  end if;
  if (tg_op<>'INSERT' and exists(select 1 from public.telegram_news_imports where post_id=old.id))
    or (tg_op<>'DELETE' and new.telegram_blocks is not null) then
    if not public.xelay_is_platform_news_admin() then raise exception 'ADMIN_MFA_REQUIRED' using errcode='42501'; end if;
  end if;
  if tg_op='DELETE' then return old; else return new; end if;
end $$;
revoke all on function public.xelay_telegram_news_guard() from public,anon,authenticated,service_role;
create trigger xelay_telegram_news_guard before insert or update or delete on public.news_posts
 for each row execute function public.xelay_telegram_news_guard();
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
 values('xelay-telegram-news-media','xelay-telegram-news-media',false,10485760,array['image/jpeg']);
create policy telegram_news_media_read on storage.objects for select to authenticated using (
 bucket_id='xelay-telegram-news-media' and exists (
   select 1 from public.news_posts n where n.telegram_blocks @> jsonb_build_array(jsonb_build_object('type','photo','path',storage.objects.name))
 ));
-- No client uploads/deletions: only the server receiver writes this bucket.
commit;
