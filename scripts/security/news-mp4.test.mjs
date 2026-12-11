import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {PGlite} from '@electric-sql/pglite'
test('MP4 migration keeps size, path and owner checks',async()=>{
 const db=new PGlite();
 try {
 await db.exec(`create schema auth; create schema storage; create function auth.uid() returns uuid language sql as $$select null::uuid$$; create table public.profiles(id uuid,university_id uuid); create table public.user_roles(user_id uuid,role text); create function public.xelay_is_platform_admin() returns boolean language sql as $$select false$$; create table storage.buckets(id text,allowed_mime_types text[]); insert into storage.buckets values('xelay-news-files',array['application/pdf']);`);
 const original=await readFile(new URL('../../supabase/migrations/202610050001_news_attachments_links.sql',import.meta.url),'utf8');
 for(const name of ['xelay_news_file_mime','xelay_news_attachments_valid','xelay_can_upload_news_file']){
 const start=original.indexOf('create or replace function public.'+name+'(');const end=original.indexOf('$$;',start)+3;assert.ok(start>=0);await db.exec(original.slice(start,end));
 }
 await db.exec(await readFile(new URL('../../supabase/migrations/20261211091223_news_mp4_attachments.sql',import.meta.url),'utf8'));
 const attachment={path:'10000000-0000-4000-8000-000000000001/20000000-0000-4000-8000-000000000001.mp4',file_name:'Example.mp4',mime_type:'video/mp4',file_size:9861858};
 const valid=async a=>(await db.query('select public.xelay_news_attachments_valid($1::jsonb) as ok',[JSON.stringify([a])])).rows[0].ok;
 assert.equal(await valid(attachment),true);
 assert.equal(await valid({...attachment,file_size:20971521}),false);
 assert.equal(await valid({...attachment,mime_type:'text/html'}),false);
 assert.equal(await valid({...attachment,path:'../bad.mp4'}),false);
 assert.equal((await db.query('select public.xelay_can_upload_news_file($1) as ok',[attachment.path])).rows[0].ok,false);
 assert.deepEqual((await db.query('select allowed_mime_types from storage.buckets')).rows[0].allowed_mime_types,['application/pdf','video/mp4']);
 }finally{await db.close()}
})
