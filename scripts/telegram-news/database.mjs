import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';
export const ADMIN='00000000-0000-0000-0000-000000000001';
export const STUDENT='00000000-0000-0000-0000-000000000002';
export const HEAD='00000000-0000-0000-0000-000000000003';
// This isolated database has no network connection and only synthetic accounts.
export async function openLocalDatabase(path) {
 const db=new PGlite(path);
 if(!(await db.query("select to_regclass('public.telegram_news_sources') as t")).rows[0].t){
 await db.exec(`
 create role anon;create role authenticated;create role service_role bypassrls;
 create schema auth;create schema storage;
 create table public.profiles(id uuid primary key);
 create table public.user_roles(user_id uuid,role text);
 create table auth.users(id uuid primary key,deleted_at timestamptz,banned_until timestamptz);
 create table auth.mfa_factors(user_id uuid,status text);
 create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
 create function auth.jwt() returns jsonb language sql stable as $$select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb$$;
 create function public.xelay_is_platform_admin() returns boolean language sql stable security definer set search_path='' as $$select exists(select 1 from public.user_roles where user_id=auth.uid() and role='ADMIN')$$;
 create function public.xelay_is_platform_news_admin() returns boolean language sql stable security definer set search_path='' as $$
 select auth.uid() is not null and public.xelay_is_platform_admin() and coalesce(auth.jwt()->>'aal','')='aal2'
 and exists(select 1 from auth.mfa_factors where user_id=auth.uid() and status='verified')
 and exists(select 1 from auth.users where id=auth.uid() and deleted_at is null and coalesce(banned_until,'-infinity'::timestamptz)<=now())$$;
 create function public.xelay_platform_news_is_trusted_backend() returns boolean language sql stable as $$select current_setting('role',true)='service_role'$$;
 create table public.news_posts(id uuid primary key default gen_random_uuid(),university_id uuid,academic_unit_id uuid,post_type text,
 title text not null check(length(title) between 3 and 180),excerpt text,body text,status text,published_by uuid references public.profiles,
 link_url text,created_at timestamptz default now(),published_at timestamptz default now(),updated_at timestamptz default now());
 create table public.news_comments(id uuid primary key default gen_random_uuid(),post_id uuid references public.news_posts,body text);
 alter table public.news_posts enable row level security;
 create policy news_read on public.news_posts for select to authenticated using(status='published' or public.xelay_is_platform_news_admin());
 create policy news_update on public.news_posts for update to authenticated using(public.xelay_is_platform_news_admin()) with check(public.xelay_is_platform_news_admin());
 create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
 create table storage.objects(bucket_id text,name text);
 alter table storage.objects enable row level security;
 grant usage on schema public,auth,storage to authenticated,service_role,anon;
 grant select,update on public.news_posts to authenticated;grant all on public.news_posts to service_role;
 grant select on storage.objects to authenticated;grant all on storage.objects to service_role;
 insert into public.profiles values('${ADMIN}'),('${STUDENT}'),('${HEAD}');
 insert into auth.users(id) select id from public.profiles;
 insert into public.user_roles values('${ADMIN}','ADMIN'),('${STUDENT}','STUDENT'),('${HEAD}','SPU_HEAD');
 insert into auth.mfa_factors values('${ADMIN}','verified');
 `);
 await db.exec(await readFile(new URL('../../supabase/migrations/20261210222204_telegram_platform_news.sql',import.meta.url),'utf8'));
 }
 return db;
}
export async function asActor(db,id,aal,fn){
 return db.transaction(async tx=>{
  await tx.exec('set local role authenticated');
  await tx.query("select set_config('request.jwt.claim.sub',$1,true),set_config('request.jwt.claims',$2,true)",[id,JSON.stringify({aal})]);
  return fn(tx);
 });
}
export async function configure(db,mode,paused){return asActor(db,ADMIN,'aal2',tx=>tx.query('select public.xelay_telegram_news_configure($1,$2)',[mode,paused]));}
export function importPayload(post){
 const blocks=Object.values(post.messages).sort((a,b)=>a.id-b.id).flatMap(m=>(m.blocks||[]).map(b=>{
  if(b.type==='text')return {type:'text',text:b.text};
  if(b.type==='photo'){
   if(!b.photo.localPath)throw Error('Photo not ready');
   return {type:'photo',path:'telegram/'+m.id+'/'+b.photo.localPath.split('/').pop().split('-').slice(1).join('-')};
  }
  return {type:'external',mediaType:b.mediaType,size:b.size||0};
 }));
 return {title:post.title.length>=3?post.title:'Новина Xelay',body:post.body||'Медіапублікація Xelay',blocks,
 sourceUrl:post.sourceUrl,hashtag:/(^|\s)#xelay(?=$|[\s.,!?:;])/iu.test(post.body)};
}
export async function ingest(db,post){
 const payload=importPayload(post);
 return db.transaction(async tx=>{
  await tx.exec('set local role service_role');
  return (await tx.query('select public.xelay_telegram_news_ingest($1,$2,$3,$4) as result',[-1003902949000,post.key,post.changedAt,JSON.stringify(payload)])).rows[0].result;
 });
}
