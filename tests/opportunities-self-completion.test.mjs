import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { opportunitiesFixture } from './helpers/opportunitiesFixture.mjs'

test('self-completed resume opens catalogue without moderation', { timeout: 180000 }, async t => {
 const fx=await opportunitiesFixture({release:true}); t.after(()=>fx.close())
 const {db,ids}=fx, sessions=Object.fromEntries(Object.keys(ids).map(k=>[k,randomUUID()]))
 await db.exec(`
  create table auth.sessions(id uuid primary key,user_id uuid,aal text,not_after timestamptz);
  alter table public.profiles add column avatar_url text;
  create or replace function auth.jwt() returns jsonb language sql stable as $$select jsonb_build_object(
    'aal',current_setting('request.jwt.claim.aal',true),'session_id',current_setting('request.jwt.claim.session_id',true))$$;
  create function storage.allow_any_operation(operations text[]) returns boolean language sql stable as $$
    select coalesce(current_setting('storage.operation',true)=any(operations),false)$$;
  alter table storage.objects enable row level security;
  grant select,delete on storage.objects to anon,authenticated;
 `)
 for(const who of Object.keys(ids)) {
  await db.query('insert into auth.sessions values($1,$2,$3,null)',[sessions[who],ids[who],who==='admin'?'aal2':'aal1'])
  await db.query('insert into profiles(id,full_name,avatar_url) values($1,$2,$3)',[ids[who],who,'https://example.test/avatar.png'])
 }
 await db.exec(await readFile(new URL('../supabase/migrations/20261118214310_opportunities_private_documents.sql',import.meta.url),'utf8'))
 // Match the notification-center update without loading unrelated production features.
 await db.exec(`create function public.xelay_private_notification_channel_enabled(uuid,text,text) returns boolean language sql as $$ select true $$`)
 for(const signature of ['public.xelay_prepare_opportunities_digest()','public.xelay_opportunities_digest_context(uuid,uuid)']) {
  const source=(await db.query('select pg_get_functiondef($1::regprocedure) source',[signature])).rows[0].source
  await db.exec(source.replace('coalesce(n.notifications_enabled,true)',"public.xelay_private_notification_channel_enabled(n.user_id,'community','email')"))
 }
 await db.exec(await readFile(new URL('../supabase/migrations/20261127203017_student_opportunities_resume_review.sql',import.meta.url),'utf8'))
 async function run(who,sql,args=[],options={}) {
  await db.exec('begin')
  try {
   const role=who?'authenticated':'anon'
   await db.query(`select set_config('request.jwt.claim.sub',$1,true),set_config('request.jwt.claim.role',$2,true),
    set_config('request.jwt.claim.aal',$3,true),set_config('request.jwt.claim.session_id',$4,true),set_config('storage.operation',$5,true)`,
    [ids[who]||'',role,options.aal||(who==='admin'?'aal2':'aal1'),options.session??sessions[who]??'',options.op||'storage.object.get_authenticated'])
   await db.exec('set local role '+role)
   const result=await db.query(sql,args); await db.exec('commit'); return result.rows
  } catch(error) {await db.exec('rollback');throw error}
 }
 const command=async(who,c,opts)=>(await run(who,'select public.xelay_opportunities_command($1::jsonb) data',[JSON.stringify(c)],opts))[0].data
 const load=async(who,opts)=>(await run(who,'select public.xelay_opportunities_workspace() data',[],opts))[0].data
 async function organization(who) {
  const c=fx.organization(who);await command(who,{type:'company.save',company:c})
  let state=await command(who,{type:'company.submit',id:c.id}), revision=state.companies.find(x=>x.id===c.id).revision
  await command('admin',{type:'company.review',id:c.id,expectedRevision:revision,status:'approved',note:''})
  return c.id
 }
 const companyId=await organization('company'),schoolId=await organization('school')
 const offer=fx.offer(companyId),course=fx.offer(schoolId,'course')
 for(const [who,item]of [['company',offer],['school',course]]){
  await command(who,{type:'opportunity.save',opportunity:item})
  const s=await command(who,{type:'opportunity.submit',id:item.id})
  await command('admin',{type:'opportunity.review',id:item.id,expectedRevision:s.opportunities.find(x=>x.id===item.id).revision,status:'approved',note:''})
 }
 let resume={id:randomUUID(),ownerId:ids.student,fullName:'Synthetic Student',headline:'Аналітика даних',about:'Вивчаю аналіз даних і хочу застосовувати навички в навчальних та командних проєктах.',education:'Економіка, другий курс',skills:['Excel'],languages:'Українська, англійська B1',experience:'',projects:'',city:'Київ',format:'Будь-який',availability:'20 годин на тиждень',salary:'',portfolioUrl:'',contact:'synthetic@example.test',seeking:['internship','course','event'],visibility:'employers',file:null,version:0,updatedAt:new Date().toISOString(),avatarUrl:'https://malicious.invalid/tracking',credentials:[]}
 await db.exec(await readFile(new URL('../supabase/migrations/20261202150000_resume_self_completion.sql',import.meta.url),'utf8'))
 let state=await command('student',{type:'resume.save',resume})
 resume=state.resume
 await assert.rejects(command('student',{type:'resume.submit',expectedVersion:999}),/STALE/)
 state=await command('student',{type:'resume.submit',expectedVersion:resume.version})
 assert.equal(state.resumeReview.status,'approved')
 assert.equal(state.resumeReview.discoverable,false)
 assert.equal(state.opportunities.length,2)
 assert.equal((await load('admin')).resumeQueue.length,0)
 assert.equal((await load('student')).resume.id,resume.id)
 assert.equal((await load('student')).resumeReview.approvedResume.version,resume.version)
 // Discovery must be an explicit boolean at completion. Legacy clients stay private.
 await assert.rejects(command('student',{type:'resume.submit',expectedVersion:resume.version,discoverable:'true'}),/INVALID/)
 state=await command('student',{type:'resume.submit',expectedVersion:resume.version,discoverable:true})
 assert.equal(state.resumeReview.discoverable,true)
 assert.equal((await load('student')).resumeReview.discoverable,true)
 assert.equal((await load('school')).candidateResumes.length,0)
 assert.equal((await load('company')).candidateResumes.length,0)
 state=await command('student',{type:'application.submit',opportunityId:offer.id,message:'Хочу дізнатися більше про стажування.',contact:'synthetic@example.test',consent:true,resumeVersion:resume.version})
 const application=state.applications.find(item=>item.opportunityId===offer.id)
 assert.ok(application)
 await command('student',{type:'resume.visibility',visible:false})
 state=await command('student',{type:'resume.submit',expectedVersion:resume.version})
 assert.equal(state.resumeReview.discoverable,false)
 assert.equal(state.applications.find(item=>item.id===application.id).resumeSnapshot.fullName,resume.fullName)
 state=await command('student',{type:'resume.submit',expectedVersion:resume.version,discoverable:false})
 assert.equal(state.resumeReview.discoverable,false)
 const incomplete=await command('stranger',{type:'resume.save',resume:{...resume,id:randomUUID(),ownerId:ids.stranger,version:0,about:''}})
 await assert.rejects(command('stranger',{type:'resume.submit',expectedVersion:incomplete.resume.version}),/INCOMPLETE/)
 await assert.rejects(command('student',{type:'resume.review',ownerId:ids.stranger,expectedVersion:incomplete.resume.version,status:'approved',note:'',verifiedCredentialIds:[]}),e=>e.code==='42501')
})
