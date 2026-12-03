import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { opportunitiesFixture } from './helpers/opportunitiesFixture.mjs'
import { teacherModuleLoader } from './helpers/loadTeacherModule.mjs'
const {decodeListingAnalytics,recordServerListingEvent}=teacherModuleLoader({crypto:{randomUUID}})('src/lib/business/listingAnalyticsRepository.ts')

test('listing traffic and applications are authenticated, bounded, private aggregates', {timeout:120000}, async t=>{
 const f=await opportunitiesFixture();t.after(()=>f.close());const {db,ids,asUser}=f
 for(const name of ['20261202154729_business_tutoring_foundation.sql','20261202185704_business_listing_metrics.sql'])await db.exec(await readFile(new URL('../supabase/migrations/'+name,import.meta.url),'utf8'))
 await db.exec('update business_private.settings set enabled=true')
 const cid=await f.approveOrganization('company'),offer=f.offer(cid)
 await f.publish(ids.company,offer)
 const event=async(user,type='impression',id=offer.id,key=randomUUID())=>(await asUser(user,'select xelay_business_listing_event($1,$2,$3) data',[id,type,key])).rows[0].data
 const metrics=async(user=ids.company,company=cid,days=30,aal)=>(await asUser(user,'select xelay_business_listing_metrics($1,$2) data',[company,days],'authenticated',aal)).rows[0].data
 await t.test('anonymous and direct table/helper writes cannot bypass authorization',async()=>{
  for(const table of ['listing_events','listing_rate_limits']){
   assert.equal((await db.query('select relrowsecurity from pg_class where oid=$1::regclass',['business_private.'+table])).rows[0].relrowsecurity,true)
   await assert.rejects(asUser(ids.student,'select * from business_private.'+table),e=>e.code==='42501')
  }
  await assert.rejects(asUser(null,'select xelay_business_listing_event($1,$2,$3)',[offer.id,'open',randomUUID()],'anon'),e=>e.code==='42501')
  await assert.rejects(asUser(ids.student,'select business_private.prune_listing_metrics()'),e=>e.code==='42501')
  await assert.rejects(metrics(ids.student),/FORBIDDEN/)
  await assert.rejects(metrics(ids.admin,cid,30,'aal1'),/FORBIDDEN/)
 })
 await t.test('one student/offer/type/day; retry and changed request key cannot inflate counts',async()=>{
  const key=randomUUID()
  assert.equal(await event(ids.student,'impression',offer.id,key),true)
  assert.equal(await event(ids.student,'impression',offer.id,key),false)
  assert.equal(await event(ids.student,'impression'),false)
  assert.equal(await event(ids.student,'open'),true)
  assert.equal(await event(ids.stranger,'impression'),true)
  const data=decodeListingAnalytics(await metrics(),cid,30)
  assert.deepEqual(JSON.parse(JSON.stringify(data.totals)),{impressions:2,opens:1,visitors:2,applications:0})
  assert.equal(data.offers[0].opportunityId,offer.id)
  assert.equal(JSON.stringify(data).includes(ids.student),false)
  assert.equal(JSON.stringify(data).includes(ids.stranger),false)
  assert.equal(await event(ids.company),false);assert.equal(await event(ids.admin),false)
  await assert.rejects(event(ids.student,'application'),/INVALID_INPUT/)
 })
 await t.test('only published unexpired offers of verified organizations count',async()=>{
  const draft=f.offer(cid);await f.rpc(ids.company,{type:'opportunity.save',opportunity:draft})
  assert.equal(await event(ids.student,'open',draft.id),false)
  assert.equal(await event(ids.student,'open',randomUUID()),false)
  await db.query("update opportunities_items set status='paused' where id=$1",[offer.id])
  assert.equal(await event(ids.editor,'impression'),false)
  await db.query("update opportunities_items set status='approved',deadline=(now() at time zone 'Europe/Kyiv')::date-1 where id=$1",[offer.id])
  assert.equal(await event(ids.editor,'impression'),false)
  await db.query('update opportunities_items set deadline=null where id=$1',[offer.id])
  await db.query("update opportunities_companies set status='pending' where id=$1",[cid])
  assert.equal(await event(ids.editor,'impression'),false)
  await db.query("update opportunities_companies set status='approved' where id=$1",[cid])
 })
 await t.test('submitted applications are counted from their actual transaction, never an event payload',async()=>{
  await db.query("insert into opportunities_resumes(owner_id,id,version,visibility,data) values($1,$2,1,'private',$3::jsonb)",[ids.student,randomUUID(),JSON.stringify({fullName:'Synthetic Student',contact:'student@example.test'})])
  await f.rpc(ids.student,{type:'application.submit',opportunityId:offer.id,contact:'student@example.test',message:'Interested in this opportunity',consent:true})
  assert.equal((await metrics()).totals.applications,1)
  await assert.rejects(f.rpc(ids.student,{type:'application.submit',opportunityId:offer.id,contact:'student@example.test',message:'Retry submission',consent:true}),/ALREADY_APPLIED/)
  assert.equal((await metrics()).offers.find(o=>o.opportunityId===offer.id).applications,1)
 })
 await t.test('editor access is revoked immediately; no access to unrelated company or raw visitors',async()=>{
  await f.rpc(ids.company,{type:'company.invite',companyId:cid,email:'editor@example.test',role:'editor'})
  const membership=(await f.load(ids.editor)).members.find(m=>m.companyId===cid)
  await f.rpc(ids.editor,{type:'company.member',id:membership.id,status:'accepted'})
  assert.equal((await metrics(ids.editor)).totals.impressions,2)
  assert.equal(await event(ids.editor,'open'),false)
  await f.rpc(ids.company,{type:'company.member',id:membership.id,status:'revoked'})
  await assert.rejects(metrics(ids.editor),/FORBIDDEN/)
  const other=await f.approveOrganization('school')
  await assert.rejects(metrics(ids.company,other),/FORBIDDEN/)
  await assert.rejects(metrics(ids.company,cid,365),/INVALID_INPUT/)
 })
 await t.test('rate counters bound fresh events and scheduled cleanup deletes inactive old records',async()=>{
  await db.query("insert into business_private.listing_rate_limits values($1,date_trunc('minute',now()),120) on conflict(actor_id,minute_bucket) do update set hits=120",[ids.editor])
  assert.equal(await event(ids.editor),false)
  await db.query("update business_private.listing_events set created_at=now()-interval '91 days' where actor_id=$1",[ids.stranger])
  assert.equal((await metrics()).totals.impressions,1)
  await asUser(ids.admin,'select business_private.prune_listing_metrics()',[],'service_role')
  assert.equal((await db.query('select count(*)::int n from business_private.listing_events where actor_id=$1',[ids.stranger])).rows[0].n,0)
 })
})

test('metrics decoder rejects foreign report, malformed counts; client retries retain request key',async()=>{
 const value={companyId:'c',days:7,generatedAt:new Date().toISOString(),totals:{impressions:1,opens:1,visitors:1,applications:0},offers:[]}
 assert.equal(decodeListingAnalytics(value,'c',7).totals.impressions,1)
 assert.throws(()=>decodeListingAnalytics(value,'other',7))
 assert.throws(()=>decodeListingAnalytics({...value,totals:{...value.totals,opens:-1}},'c',7))
 const keys=[];let fail=true
 const repository={recordListingEvent:async(id,type,key)=>{keys.push(key);if(fail){fail=false;throw Error('network')}return true}}
 await recordServerListingEvent(repository,'a','b','open');await recordServerListingEvent(repository,'a','b','open');await recordServerListingEvent(repository,'a','b','open')
 assert.equal(keys.length,2);assert.equal(keys[0],keys[1])
})
