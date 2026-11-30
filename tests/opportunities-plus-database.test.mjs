import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { opportunitiesPlusFixture } from './helpers/opportunitiesPlusFixture.mjs'

test('separate opportunities subscription, paid periods, accounting and cover permissions', {timeout:180000}, async t => {
 const f=await opportunitiesPlusFixture();t.after(()=>f.close())
 const {db,ids,service,state,run,command}=f
 const order=()=>service('order',ids.student,{mode:'test',termsVersion:'test-terms'})
 let first
 await t.test('only server creates purchases; no catalogue without approved résumé',async()=>{
  await assert.rejects(run('student',"select xelay_opportunities_plus_service('order',$1,'{}')",[ids.student]),/permission denied/)
  await assert.rejects(state('stranger'),/FORBIDDEN/)
  assert.equal((await state()).active,false)
  first=await order();assert.equal(first.amount,99)
  assert.equal((await order()).reference,first.reference)
 })
 const payment=(o,status='Approved')=>service('payment',null,{reference:o.reference,mode:'test',amount:99,currency:'UAH',status})
 await t.test('wrong amount rejected; duplicates grant exactly one month, test grants never leak to live',async()=>{
  await assert.rejects(service('payment',null,{reference:first.reference,mode:'test',amount:1,currency:'UAH',status:'Approved'}),/INVALID_PAYMENT/)
  await payment(first);await payment(first)
  assert.equal((await state()).active,true);assert.equal((await state()).remainingMicros,1000000)
  assert.equal((await state('student','live')).active,false)
  assert.equal((await db.query('select count(*)::int n from opportunities_private.plus_periods')).rows[0].n,1)
  assert.equal((await db.query("select ends_at=starts_at+interval '1 month' valid from opportunities_private.plus_periods")).rows[0].valid,true)
 })
 const requestId=randomUUID(), fingerprint='a'.repeat(64)
 await t.test('reservation, replay and hard spending cap survive reload',async()=>{
  const reserve={id:requestId,mode:'test',fingerprint,reserve:900000}
  assert.equal((await service('reserve',ids.student,reserve)).status,'reserved')
  assert.equal((await state()).remainingMicros,100000)
  assert.equal((await service('reserve',ids.student,reserve)).status,'running')
  await assert.rejects(service('reserve',ids.student,{...reserve,id:randomUUID(),reserve:200000}),/BUSY/)
  await service('finish',ids.student,{id:requestId,cost:850000,result:{summary:'Synthetic checked comparison',choices:[]}})
  assert.equal((await service('reserve',ids.student,reserve)).status,'done')
  await assert.rejects(service('reserve',ids.stranger,reserve),/FORBIDDEN/)
  assert.equal((await state()).history.length,1);assert.equal((await state()).remainingMicros,150000)
  await assert.rejects(service('reserve',ids.student,{...reserve,id:randomUUID(),reserve:150001}),/LIMIT/)
 })
 let second
 await t.test('early renewal queues full allowance without resetting the active month',async()=>{
  second=await order();await payment(second)
  const rows=(await db.query('select * from opportunities_private.plus_periods order by starts_at')).rows
  assert.equal(rows.length,2);assert.equal(String(rows[1].starts_at),String(rows[0].ends_at))
  assert.equal((await state()).remainingMicros,150000)
  await payment(second,'Refunded');await payment(second)
  assert.equal((await state()).active,true)
  assert.equal((await db.query('select revoked from opportunities_private.plus_periods where reference=$1',[second.reference])).rows[0].revoked,true)
 })
 await t.test('unknown usage is charged conservatively; stale workers cannot settle twice',async()=>{
  const id=randomUUID()
  await service('reserve',ids.student,{id,mode:'test',fingerprint:'b'.repeat(64),reserve:100000})
  await service('finish',ids.student,{id,cost:null,result:null})
  await service('finish',ids.student,{id,cost:0,result:null})
  assert.equal((await state()).remainingMicros,50000)
 })
 await t.test('private covers attach only within their organization and survive command reload',async()=>{
  const company=f.organization('company')
  await command('company',{type:'company.save',company})
  const coverId=randomUUID()
  await run('company','select xelay_opportunities_cover_access($1,null)',[company.id])
  await assert.rejects(run('student','select xelay_opportunities_cover_access($1,null)',[company.id]),/FORBIDDEN/)
  const cover=(await run(null,'select xelay_opportunities_cover_register($1,$2,$3,$4) data',[coverId,ids.company,company.id,'My poster.png'],{service:true}))[0].data
  const offer=f.offer(company.id)
  const saved=await command('company',{type:'opportunity.save',opportunity:{...offer,cover}})
  assert.equal(saved.opportunities.find(x=>x.id===offer.id).cover.id,coverId)
  await run('company','select xelay_opportunities_cover_access(null,$1)',[coverId])
  await assert.rejects(run('student','select xelay_opportunities_cover_access(null,$1)',[coverId]),/FORBIDDEN/)
  await run('admin','select xelay_opportunities_cover_access(null,$1)',[coverId])
  await assert.rejects(run('admin','select xelay_opportunities_cover_access(null,$1)',[coverId],{aal:'aal1'}),/FORBIDDEN/)
  await assert.rejects(run('stranger','select * from opportunities_private.covers'),/permission denied/)
  const school=f.organization('school')
  await command('school',{type:'company.save',company:school})
  await assert.rejects(command('school',{type:'opportunity.save',opportunity:{...f.offer(school.id,'course'),cover}}),/FILE_INVALID/)
  const pending=await command('company',{type:'company.submit',id:company.id})
  await command('admin',{type:'company.review',id:company.id,expectedRevision:pending.companies.find(x=>x.id===company.id).revision,status:'approved',note:''})
  const review=await command('company',{type:'opportunity.submit',id:offer.id})
  await assert.rejects(run('student','select xelay_opportunities_cover_access(null,$1)',[coverId]),/FORBIDDEN/)
  await command('admin',{type:'opportunity.review',id:offer.id,expectedRevision:review.opportunities.find(x=>x.id===offer.id).revision,status:'approved',note:''})
  assert.equal((await run('student','select xelay_opportunities_cover_access(null,$1) data',[coverId]))[0].data.path,company.id+'/'+coverId+'.webp')
  await assert.rejects(run('stranger','select xelay_opportunities_cover_access(null,$1)',[coverId]),/FORBIDDEN/)
  const fresh=(await run('student','select xelay_opportunities_workspace() data'))[0].data
  assert.equal(fresh.opportunities.find(x=>x.id===offer.id).cover.id,coverId)
  await db.query("update auth.sessions set not_after=now()-interval '1 minute' where id=$1",[f.sessions.student])
  try { await assert.rejects(run('student','select xelay_opportunities_cover_access(null,$1)',[coverId]),/AUTH_REQUIRED/) }
  finally { await db.query('update auth.sessions set not_after=null where id=$1',[f.sessions.student]) }
 })
 await t.test('company and school events retain review and required date gates',async()=>{
  for(const who of ['company','school']){
   const workspace=(await run(who,'select xelay_opportunities_workspace() data'))[0].data
   const company=workspace.companies.find(x=>x.ownerId===ids[who])
   if(company.status!=='approved'){
    const submitted=await command(who,{type:'company.submit',id:company.id})
    await command('admin',{type:'company.review',id:company.id,expectedRevision:submitted.companies.find(x=>x.id===company.id).revision,status:'approved',note:''})
   }
   let event=f.offer(company.id,'event')
   let snapshot=await command(who,{type:'opportunity.save',opportunity:event})
   await assert.rejects(command(who,{type:'opportunity.submit',id:event.id}),/INVALID_INPUT/)
   event={...snapshot.opportunities.find(x=>x.id===event.id),startsAt:'2027-01-10'}
   await command(who,{type:'opportunity.save',opportunity:event})
   snapshot=await command(who,{type:'opportunity.submit',id:event.id})
   assert.equal(snapshot.opportunities.find(x=>x.id===event.id).status,'pending')
   assert.ok(!(await run('student','select xelay_opportunities_workspace() data'))[0].data.opportunities.some(x=>x.id===event.id))
   await command('admin',{type:'opportunity.review',id:event.id,expectedRevision:snapshot.opportunities.find(x=>x.id===event.id).revision,status:'approved',note:''})
   assert.ok((await run('student','select xelay_opportunities_workspace() data'))[0].data.opportunities.some(x=>x.id===event.id))
  }
 })
 await t.test('refund revokes just this add-on; late approval never restores it',async()=>{
  await payment(first,'Refunded');await payment(first)
  assert.equal((await state()).active,false)
  assert.equal((await db.query('select count(*)::int n from opportunities_private.recruiter_subscriptions')).rows[0].n,0)
 })
})
