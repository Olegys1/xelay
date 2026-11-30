import { readFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { opportunitiesFixture } from './opportunitiesFixture.mjs'

export async function opportunitiesPlusFixture() {
 const fx = await opportunitiesFixture({ release: true }), { db, ids } = fx
 const sessions = Object.fromEntries(Object.keys(ids).map(key => [key, randomUUID()]))
 await db.exec(`
  create table auth.sessions(id uuid primary key,user_id uuid,aal text,not_after timestamptz);
  alter table public.profiles add column avatar_url text;
  create or replace function auth.jwt() returns jsonb language sql stable as $$select jsonb_build_object('aal',current_setting('request.jwt.claim.aal',true),'session_id',current_setting('request.jwt.claim.session_id',true))$$;
  create function storage.allow_any_operation(operations text[]) returns boolean language sql stable as $$select coalesce(current_setting('storage.operation',true)=any(operations),false)$$;
  alter table storage.objects enable row level security; grant select,delete on storage.objects to anon,authenticated;
 `)
 for (const key of Object.keys(ids)) {
  await db.query('insert into auth.sessions values($1,$2,$3,null)',[sessions[key],ids[key],key==='admin'?'aal2':'aal1'])
  await db.query('insert into profiles(id,full_name,avatar_url) values($1,$2,$3)',[ids[key],key,'https://example.test/avatar.png'])
 }
 for (const file of ['20261118214310_opportunities_private_documents.sql','20261127203017_student_opportunities_resume_review.sql','20261130155423_opportunities_plus_and_covers.sql']) {
  if (file.includes('resume_review')) {
   await db.exec('create function public.xelay_private_notification_channel_enabled(uuid,text,text) returns boolean language sql as $$select true$$')
   for (const signature of ['public.xelay_prepare_opportunities_digest()','public.xelay_opportunities_digest_context(uuid,uuid)']) {
    const source=(await db.query('select pg_get_functiondef($1::regprocedure) source',[signature])).rows[0].source
    await db.exec(source.replace('coalesce(n.notifications_enabled,true)',"public.xelay_private_notification_channel_enabled(n.user_id,'community','email')"))
   }
  }
  try { await db.exec(await readFile(new URL('../../supabase/migrations/'+file,import.meta.url),'utf8')) }
  catch(e) { await db.close(); throw e }
 }
 async function run(who,sql,args=[],options={}) {
  await db.exec('begin')
  try {
   const role=options.service?'service_role':who?'authenticated':'anon'
   await db.query("select set_config('request.jwt.claim.sub',$1,true),set_config('request.jwt.claim.role',$2,true),set_config('request.jwt.claim.aal',$3,true),set_config('request.jwt.claim.session_id',$4,true)",[ids[who]||'',role,options.aal||(who==='admin'?'aal2':'aal1'),options.session??sessions[who]??''])
   await db.exec('set local role '+role)
   const result=await db.query(sql,args);await db.exec('commit');return result.rows
  } catch(e) {await db.exec('rollback');throw e}
 }
 const service=async(action,user,data)=>(await run(null,'select public.xelay_opportunities_plus_service($1,$2,$3::jsonb) data',[action,user,JSON.stringify(data)],{service:true}))[0].data
 const state=async(who='student',mode='test')=>(await run(who,'select public.xelay_opportunities_plus_state($1) data',[mode]))[0].data
 const command=async(who,data)=>(await run(who,'select public.xelay_opportunities_command($1::jsonb) data',[JSON.stringify(data)]))[0].data
 await db.query("insert into opportunities_private.resume_reviews(owner_id,status,approved_data)values($1,'approved',$2)",[ids.student,JSON.stringify({skills:['Excel'],fullName:'Synthetic Student'})])
 return {...fx,sessions,run,service,state,command}
}
