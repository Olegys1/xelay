import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { opportunitiesFixture } from './helpers/opportunitiesFixture.mjs'

test('student résumé review, gated catalogue, paid discovery and private evidence', { timeout: 180000 }, async t => {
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
 await t.test('before approval no catalogue, directory, ads or direct application; old company workflows still work',async()=>{
  const state=await load('student');assert.equal(state.companies.length,0);assert.equal(state.opportunities.length,0);assert.equal(state.campaigns.length,0)
  assert.equal((await load('company')).opportunities.length,2)
  await assert.rejects(command('student',{type:'application.submit',opportunityId:offer.id,contact:resume.contact,consent:true,message:''}),/RESUME_REVIEW_REQUIRED/)
  await assert.rejects(command('student',{type:'saved.toggle',id:offer.id}),/RESUME_REVIEW_REQUIRED/)
  await assert.rejects(run('student','select opportunities_private.legacy_command($1)',[JSON.stringify({type:'resume.save',resume})]),e=>e.code==='42501')
 })
 await t.test('server ignores forged approval, identity, visibility and avatar; empty experience is allowed',async()=>{
  const state=await command('student',{type:'resume.save',resume:{...resume,ownerId:ids.admin,status:'approved',approvedResume:resume,discoverable:true}})
  resume=state.resume;assert.equal(resume.ownerId,ids.student);assert.equal(resume.avatarUrl,'https://example.test/avatar.png');assert.equal(resume.visibility,'private')
  assert.equal(state.resumeReview.approvedResume,null);assert.equal(state.resumeReview.discoverable,false)
  await assert.rejects(command('student',{type:'resume.visibility',visible:true}),/RESUME_REVIEW_REQUIRED/)
  await assert.rejects(command('student',{type:'resume.save',resume:{...resume,version:0}}),/STALE/)
  await command('student',{type:'resume.submit',expectedVersion:resume.version})
  assert.equal((await load('admin')).resumeQueue.length,1)
  assert.equal((await load('company')).resumeQueue.length,0)
 })
 await t.test('review requires current MFA and version; pending content is frozen',async()=>{
  const decision={type:'resume.review',ownerId:ids.student,expectedVersion:resume.version,status:'approved',note:'',verifiedCredentialIds:[]}
  await assert.rejects(command('student',decision),e=>e.code==='42501')
  await assert.rejects(command('admin',decision,{aal:'aal1'}),e=>e.code==='42501')
  await assert.rejects(command('admin',{...decision,expectedVersion:999}),/STALE/)
  await assert.rejects(command('student',{type:'resume.save',resume}),/RESUME_PENDING/)
  await command('admin',decision)
  const approved=await load('student');assert.equal(approved.opportunities.length,2);assert.equal(approved.resumeReview.status,'approved')
  assert.equal(approved.resumeReview.discoverable,false)
 })
 await t.test('discovery needs opt-in, verified company, recruiting role and a current paid subscription',async()=>{
  assert.equal((await load('company')).candidateResumes.length,0)
  await command('student',{type:'resume.visibility',visible:true})
  assert.equal((await load('company')).candidateResumes.length,0)
  await db.query("insert into opportunities_private.recruiter_subscriptions(company_id,status,starts_at,ends_at,payment_reference) values($1,'paid',now()-interval '1 day',now()+interval '1 month','SYNTHETIC-ONLY')",[companyId])
  const state=await load('company');assert.equal(state.candidateResumes.length,1);assert.equal(state.candidateResumes[0].contact,'');assert.equal(state.candidateResumes[0].file,null)
  assert.equal(state.candidateResumes[0].visibility,'employers')
  await db.query("insert into opportunities_members(company_id,user_id,email,role,status) values($1,$2,'editor@example.test','editor','accepted')",[companyId,ids.editor])
  assert.equal((await load('editor')).candidateResumes.length,0)
  await db.query("update opportunities_members set role='recruiter' where company_id=$1 and user_id=$2",[companyId,ids.editor])
  assert.equal((await load('editor')).candidateResumes.length,1)
  await db.query("update opportunities_members set status='revoked' where company_id=$1 and user_id=$2",[companyId,ids.editor])
  assert.equal((await load('editor')).candidateResumes.length,0)
  await db.query("update opportunities_companies set status='pending' where id=$1",[companyId])
  assert.equal((await load('company')).candidateResumes.length,0)
  await db.query("update opportunities_companies set status='approved' where id=$1",[companyId])
  assert.equal((await load('school')).candidateResumes.length,0)
  await db.exec("update opportunities_private.recruiter_subscriptions set status='refunded'")
  assert.equal((await load('company')).candidateResumes.length,0)
  await db.exec("update opportunities_private.recruiter_subscriptions set status='paid',ends_at=now()-interval '1 second'")
  assert.equal((await load('company')).candidateResumes.length,0)
  await db.exec("update opportunities_private.recruiter_subscriptions set ends_at=now()+interval '1 month'")
  await command('student',{type:'resume.visibility',visible:false});assert.equal((await load('company')).candidateResumes.length,0)
  await command('student',{type:'resume.visibility',visible:true})
 })
 await t.test('queued digests cannot bypass résumé approval or notification preferences',async()=>{
  const source=(await db.query("select pg_get_functiondef('public.xelay_prepare_opportunities_digest()'::regprocedure) source")).rows[0].source
  assert.match(source,/resume_reviews rr where rr.owner_id=pref.user_id/)
  assert.match(source,/xelay_private_notification_channel_enabled/)
  for(const who of ['student','stranger']) {
   await command(who,{type:'preferences.save',preferences:{digest:true,directions:[],hiddenCompanyIds:[],lastEntryAt:null}})
   const id=randomUUID(),token=randomUUID()
   await db.query(`insert into opportunities_digest_outbox(id,recipient_id,week_start,opportunity_ids,status,claim_token,locked_at,delivery_started_at)
    values($1,$2,current_date,$3,'processing',$4,now(),now())`,[id,ids[who],[offer.id],token])
   const context=()=>fx.asUser(null,'select xelay_opportunities_digest_context($1,$2) data',[id,token],'service_role')
   assert.equal((await context()).rows[0].data.eligible,who==='student')
   if(who==='student') {
    await db.exec(`create or replace function public.xelay_private_notification_channel_enabled(uuid,text,text) returns boolean language sql as $$ select false $$`)
    assert.equal((await context()).rows[0].data.eligible,false)
    await db.exec(`create or replace function public.xelay_private_notification_channel_enabled(uuid,text,text) returns boolean language sql as $$ select true $$`)
   }
  }
 })
 await t.test('new drafts do not replace approved discovery or application snapshots',async()=>{
  const state=await command('student',{type:'resume.save',resume:{...resume,headline:'Unreviewed secret draft'}});resume=state.resume
  assert.equal(state.resumeReview.status,'draft');assert.equal(state.opportunities.length,2)
  assert.equal((await load('company')).candidateResumes[0].headline,'Аналітика даних')
  await assert.rejects(command('student',{type:'application.submit',opportunityId:offer.id,contact:resume.contact,message:'',consent:true,resumeVersion:resume.version}),/STALE/)
  const applied=await command('student',{type:'application.submit',opportunityId:offer.id,contact:resume.contact,message:'My application',consent:true})
  assert.equal(applied.applications[0].resumeSnapshot.headline,'Аналітика даних')
  await assert.rejects(command('student',{type:'application.submit',opportunityId:offer.id,contact:resume.contact,message:'',consent:true}),/ALREADY_APPLIED/)
  await command('student',{type:'application.submit',opportunityId:course.id,contact:resume.contact,message:'Course',consent:true})
  const school=(await load('school')).applications[0];assert.equal(school.resumeShared,false);assert.equal(school.resumeSnapshot.education,'')
 })
 const proofId=randomUUID(),proofPath=ids.student+'/resume/'+proofId+'.pdf'
 const file={id:proofId,path:proofPath,ownerId:ids.student,kind:'resume',mime:'application/pdf',name:'synthetic-certificate.pdf',size:80}
 const credential={id:randomUUID(),title:'Навчальний курс',issuer:'Synthetic school',issuedOn:'2026-11-01',description:'',url:'',file,verified:true}
 await t.test('evidence is reviewed separately; only owner and current MFA moderator can open; no signed URL',async()=>{
  await db.query('insert into opportunities_files(id,owner_id,path,kind,data) values($1,$2,$3,$4,$5)',[proofId,ids.student,proofPath,'resume',JSON.stringify(file)])
  await db.query("insert into storage.objects(id,bucket_id,name,owner) values($1,'opportunities-private',$2,$3)",[proofId,proofPath,ids.student])
  resume=(await command('student',{type:'resume.save',resume:{...resume,credentials:[credential]}})).resume
  assert.equal(resume.credentials[0].verified,false)
  await command('student',{type:'resume.submit',expectedVersion:resume.version})
  const rows=async(who,options)=>(await run(who,'select id from storage.objects where id=$1',[proofId],options)).length
  assert.equal(await rows('student'),1);assert.equal(await rows('admin'),1);assert.equal(await rows('company'),0);assert.equal(await rows('stranger'),0)
  await db.exec('create policy synthetic_extra_read on storage.objects for select to authenticated using(true)')
  assert.equal(await rows('stranger'),0);assert.equal(await rows('company'),0)
  await assert.rejects(run('company','select xelay_opportunities_document_access($1)',[proofId]),/NOT_FOUND/)
  assert.equal(await rows('student',{op:'storage.object.sign'}),0);assert.equal(await rows('admin',{aal:'aal1'}),0)
  await assert.rejects(command('admin',{type:'resume.review',ownerId:ids.student,expectedVersion:resume.version,status:'approved',note:'',verifiedCredentialIds:[]}),/RESUME_INCOMPLETE/)
  await command('admin',{type:'resume.review',ownerId:ids.student,expectedVersion:resume.version,status:'approved',note:'Checked source',verifiedCredentialIds:[credential.id]})
  const publicResume=(await load('company')).candidateResumes[0];assert.equal(publicResume.credentials[0].file,null);assert.equal(publicResume.credentials[0].url,'');assert.equal(publicResume.credentials[0].verified,true)
  await assert.rejects(command('student',{type:'resume.save',resume:{...resume,file}}),/FILE_INVALID/)
 })
 await t.test('withdrawal, messages and saved application history remain intact',async()=>{
  let state=await load('student'), application=state.applications.find(a=>a.opportunityId===offer.id)
  await command('student',{type:'application.message',id:application.id,body:'Synthetic message'})
  assert.equal((await load('company')).applications[0].messages.length,1)
  await command('student',{type:'application.status',id:application.id,status:'withdrawn'})
  const withdrawn=(await load('company')).applications[0];assert.equal(withdrawn.contact,'');assert.equal(withdrawn.resumeSnapshot.contact,'')
  await assert.rejects(command('company',{type:'application.message',id:application.id,body:'not allowed'}),/CLOSED/)
 })
 await t.test('revocation and bans fail closed; private state has RLS and no client grants',async()=>{
  await assert.rejects(load('student',{session:randomUUID()}),/AUTH_REQUIRED/)
  await db.query("update auth.sessions set not_after=now()-interval '1 second' where id=$1",[sessions.student])
  await assert.rejects(load('student'),/AUTH_REQUIRED/)
  await db.query('update auth.sessions set not_after=null where id=$1',[sessions.student])
  await db.query("update auth.users set banned_until=now()+interval '1 hour' where id=$1",[ids.student])
  await assert.rejects(load('student'),/AUTH_REQUIRED/)
  for(const table of ['resume_reviews','resume_evidence','recruiter_subscriptions']) {
   await assert.rejects(run('student','select * from opportunities_private.'+table),e=>e.code==='42501')
   const result=await db.query("select relrowsecurity from pg_class where oid=$1::regclass",['opportunities_private.'+table]);assert.equal(result.rows[0].relrowsecurity,true)
  }
  await assert.rejects(load(null),e=>e.code==='42501')
 })
})
