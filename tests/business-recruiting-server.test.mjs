import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { opportunitiesPlusFixture } from './helpers/opportunitiesPlusFixture.mjs'

test('paid targeting and consent-based recruiting between accounts', {timeout:120000}, async t => {
 const f=await opportunitiesPlusFixture();t.after(()=>f.close());const {db,ids,run,command}=f
 await db.exec(`create table academic_units(id uuid primary key,name text,university_id uuid,is_active boolean);create table academic_specialties(id uuid primary key,name text,academic_unit_id uuid,university_id uuid,is_active boolean);alter table profiles add specialty_id uuid;alter table profiles add experience text;`)
 for(const name of ['20261202154729_business_tutoring_foundation.sql','20261202184011_business_paid_entitlements.sql','20261202184012_business_recruiting_and_audience.sql','20261202184209_business_notification_inbox.sql']) await db.exec(await readFile(new URL('../supabase/migrations/'+name,import.meta.url),'utf8'))
 await db.exec('update business_private.settings set enabled=true');
 const c=f.organization();await command('company',{type:'company.save',company:c});let state=await command('company',{type:'company.submit',id:c.id});await command('admin',{type:'company.review',id:c.id,expectedRevision:state.companies.find(x=>x.id===c.id).revision,status:'approved',note:'Synthetic verification'})
 const uni=randomUUID(),faculty=randomUUID(),programme=randomUUID();await db.query('insert into academic_units values($1,$2,$3,true)',[faculty,'Synthetic Faculty',uni]);await db.query('insert into academic_specialties values($1,$2,$3,$4,true)',[programme,'Synthetic Programme',faculty,uni]);await db.query('update profiles set university_id=$1,academic_unit_id=$2,specialty_id=$3,study_year=2,experience=$4 where id=$5',[uni,faculty,programme,'bachelor',ids.student]);
 await db.query(`update opportunities_private.resume_reviews set discoverable=true,approved_data=$1 where owner_id=$2`,[JSON.stringify({fullName:'Synthetic Student',skills:['Excel'],format:'Дистанційно',city:'Kyiv',contact:'NEVER-RETURN',file:{path:'PRIVATE'},credentials:[{url:'SECRET'}],portfolioUrl:'PRIVATE-PORTFOLIO'}),ids.student])
 const order=randomUUID();await db.query(`insert into business_private.plan_orders(id,owner_id,company_id,plan_id,request_key,amount_minor,terms,status) values($1,$2,$3,'company-scale',$4,235000,'{}','paid')`,[order,ids.company,c.id,randomUUID()]);
 const terms={activeOffers:7,seats:5,candidateSearch:true,candidateInvitesPer30Days:1,targetingLevel:'advanced'};
 await db.query(`insert into business_private.entitlements values($1,$2,$1,$3,'company-scale',$4,now(),now()+interval '30 days')`,[c.id,ids.company,order,JSON.stringify(terms)])
 const search=async(who,filters={})=>(await run(who,'select xelay_business_candidates($1,$2::jsonb) data',[c.id,JSON.stringify(filters)]))[0].data
 const recruit=async(who,cmd)=>(await run(who,'select xelay_business_recruiting($1::jsonb) data',[JSON.stringify(cmd)]))[0].data
 const notices=async(who)=>(await run(who,"select xelay_business_notifications('{}') data"))[0].data
 await t.test('role, private tables and safe public resume shape',async()=>{
  await assert.rejects(search('stranger'),/FORBIDDEN/);await assert.rejects(run('company','select * from business_private.candidate_invites'),e=>e.code==='42501');
  await assert.rejects(run('company',"select opportunities_private.command('{}')"),e=>e.code==='42501');
  await db.query("insert into opportunities_members(company_id,user_id,email,role,status) values($1,$2,'editor@example.test','editor','accepted')",[c.id,ids.editor]);await assert.rejects(search('editor'),/FORBIDDEN/);
  const page=await search('company',{facultyId:faculty,programmeId:programme,years:[2],studyLevels:['bachelor'],skills:['excel'],format:'remote'});assert.equal(page.items.length,1);assert.equal(page.items[0].programme,'Synthetic Programme');assert.equal(JSON.stringify(page).includes('NEVER-RETURN'),false);assert.equal(JSON.stringify(page).includes('PRIVATE'),false);
  assert.equal((await search('company',{facultyId:faculty,programmeId:programme,years:[3]})).items.length,0);
  await db.query('update opportunities_private.resume_reviews set discoverable=false where owner_id=$1',[ids.student]);assert.equal((await search('company')).items.length,0);await db.query('update opportunities_private.resume_reviews set discoverable=true where owner_id=$1',[ids.student]);
 })
 let invitation;const req=randomUUID();const invite={action:'invite',companyId:c.id,studentId:ids.student,body:'Запрошуємо обговорити навчання.',requestId:req};
 await t.test('idempotent invitation consumes one quota and consent opens chat',async()=>{
  invitation=(await recruit('company',invite)).invitations[0];assert.equal(invitation.status,'pending');assert.equal((await recruit('company',invite)).invitations[0].id,invitation.id);assert.equal((await search('company')).invitesRemaining,0);
  const received=(await notices('student')).items.filter(n=>n.target.entityId===invitation.id);assert.equal(received.length,1);assert.equal(received[0].target.view,'recruiting');assert.equal((await notices('editor')).items.filter(n=>n.target.entityId===invitation.id).length,0);
  await assert.rejects(recruit('company',{...invite,body:'Changed'}),/INVALID_INPUT/);
  await assert.rejects(recruit('company',{action:'message',id:invitation.id,body:'Too early',requestId:randomUUID()}),/DIRECT_NOT_ACCEPTED/);
  assert.equal((await recruit('stranger',{action:'list'})).invitations.length,0);
  await assert.rejects(recruit('company',{action:'respond',id:invitation.id,revision:1,response:'accepted',requestId:randomUUID()}),/FORBIDDEN/);
  invitation=(await recruit('student',{action:'respond',id:invitation.id,revision:1,response:'accepted',requestId:randomUUID()})).invitations[0];assert.equal(invitation.status,'accepted');
  const message={action:'message',id:invitation.id,body:'Так, мені цікаво.',requestId:randomUUID()};await recruit('student',message);await recruit('student',message);assert.equal((await recruit('company',{action:'list',companyId:c.id})).invitations[0].messages.length,1);
  assert.equal((await notices('company')).items.filter(n=>n.target.entityId===invitation.id&&n.category==='messages').length,1);
 })
 await t.test('cursor paging and quota do not reveal private or already blocked profiles',async()=>{
  for(let i=0;i<22;i++){const id=randomUUID();await db.query('insert into auth.users(id,email) values($1,$2)',[id,`synthetic${i}@example.test`]);await db.query('insert into profiles(id,full_name) values($1,$2)',[id,`Synthetic ${i}`]);await db.query("insert into opportunities_private.resume_reviews(owner_id,status,approved_data,discoverable)values($1,'approved',$2,true)",[id,JSON.stringify({fullName:`Synthetic ${i}`,skills:[]})])}
  const first=await search('company'),second=await search('company',{cursor:first.nextCursor});assert.equal(first.items.length,20);assert.equal(second.items.length,3);assert.equal(new Set([...first.items,...second.items].map(i=>i.id)).size,23);assert.equal(second.nextCursor,null);
  const another=first.items.find(i=>i.id!==ids.student);await assert.rejects(recruit('company',{...invite,studentId:another.id,requestId:randomUUID()}),/CANDIDATE_QUOTA/);
 })
 let publishedId
 await t.test('server audience depth and actual academic scope',async()=>{
  const offer={...f.offer(c.id),audience:{facultyId:faculty,programmeId:programme,years:[2]}};let state=await command('company',{type:'opportunity.save',opportunity:offer});assert.deepEqual(state.opportunities.find(x=>x.id===offer.id).audience.years,[2]);
  state=await command('company',{type:'opportunity.submit',id:offer.id});state=await command('admin',{type:'opportunity.review',id:offer.id,expectedRevision:state.opportunities.find(x=>x.id===offer.id).revision,status:'approved',note:''});publishedId=offer.id;
  assert.equal((await run('student','select xelay_opportunities_workspace() data'))[0].data.opportunities.find(x=>x.id===offer.id).audienceMatch,true);
  await db.query(`update business_private.entitlements set terms=terms||'{"targetingLevel":"faculty"}' where scope_id=$1`,[c.id]);await assert.rejects(command('company',{type:'opportunity.save',opportunity:{...offer,revision:1}}),/TARGETING_LEVEL/);await assert.rejects(command('company',{type:'opportunity.submit',id:offer.id}),/TARGETING_LEVEL/);
  assert.equal((await run('student','select xelay_opportunities_workspace() data'))[0].data.opportunities.some(x=>x.id===offer.id),false);
  await assert.rejects(command('student',{type:'application.submit',opportunityId:offer.id,contact:'consented@example.test',consent:true}),/CLOSED/);
  await db.query(`update business_private.entitlements set terms=terms||'{"targetingLevel":"advanced"}' where scope_id=$1`,[c.id]);await assert.rejects(search('company',{facultyId:faculty,programmeId:randomUUID()}),/INVALID_INPUT/);
 })
 await t.test('paid access expires but messages persist; student blocking stops follow-up',async()=>{
  await db.query(`update business_private.entitlements set starts_at=now()-interval '31 days',paid_until=now()-interval '1 day' where scope_id=$1`,[c.id]);await assert.rejects(search('company'),/PLAN_REQUIRED/);
  assert.equal((await run('student','select xelay_opportunities_workspace() data'))[0].data.opportunities.some(x=>x.id===publishedId),false);assert.equal((await run('company','select xelay_opportunities_workspace() data'))[0].data.opportunities.some(x=>x.id===publishedId),true);
  await recruit('company',{action:'message',id:invitation.id,body:'Домовленості зберігаються.',requestId:randomUUID()});await recruit('student',{action:'block',id:invitation.id,requestId:randomUUID()});
  await assert.rejects(recruit('company',{action:'message',id:invitation.id,body:'Blocked',requestId:randomUUID()}),/DIRECT_NOT_ACCEPTED/);assert.equal((await recruit('student',{action:'list'})).invitations[0].messages.length,2);
 })
})
