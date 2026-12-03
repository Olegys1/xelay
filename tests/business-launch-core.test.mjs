import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { opportunitiesFixture } from './helpers/opportunitiesFixture.mjs'
import { teacherModuleLoader } from './helpers/loadTeacherModule.mjs'
const {createSupabaseTutoringRepository,createSupabaseOrganizerRepository}=teacherModuleLoader()('src/lib/business/supabaseRepository.ts')

test('authenticated tutor and organizer launch core persists and enforces allocation', {timeout:120000}, async t=>{
 const fx=await opportunitiesFixture();t.after(()=>fx.close());const {db,ids,asUser}=fx
 for(const n of ['20261202154729_business_tutoring_foundation.sql','20261202184009_business_tutor_organizer_launch_core.sql','20261202203121_business_message_context.sql']) await db.exec(await readFile(new URL('../supabase/migrations/'+n,import.meta.url),'utf8'))
 await db.exec('update business_private.settings set enabled=true')
 const rpc=async(user,name,c,aal)=> (await asUser(user,`select ${name}(${c===undefined?'':'$1::jsonb'}) data`,c===undefined?[]:[JSON.stringify(c)],'authenticated',aal)).rows[0].data
 const tc=(u,c,aal)=>rpc(u,'xelay_tutoring_command',c,aal),oc=(u,c,aal)=>rpc(u,'xelay_organizer_command',c,aal)
 const tl=u=>rpc(u,'xelay_tutoring_workspace'),ol=u=>rpc(u,'xelay_organizer_workspace')
 const client=user=>({rpc:async(name,args)=>{try{return {data:await rpc(user,name,args?.command),error:null}}catch(e){return {data:null,error:{message:e.message}}}}})
 const trepo=createSupabaseTutoringRepository(client(ids.student)),orepo=createSupabaseOrganizerRepository(client(ids.student))
 const now=Date.now(),date=minutes=>new Date(now+minutes*60000).toISOString()
 const profile={name:'Synthetic Tutor',subject:'Mathematics',topics:'Integrals and matrices',about:'Detailed synthetic tutor profile for authenticated launch core verification.',languages:'Ukrainian',price:400,minutes:37}
 let tutor,offer,slot,urgent,reply,booking,organizer,event,registration
 const verifiedTutor=async user=>{
  let p=await tc(user,{type:'profile.save',profile,expectedRevision:0})
  p=await tc(user,{type:'profile.submit',id:p.id,expectedRevision:p.revision})
  return tc(ids.admin,{type:'profile.review',id:p.id,status:'approved',note:'',expectedRevision:p.revision})
 }
 const tutorOffer=async(user,p,minutes=60)=>{
  let o=await tc(user,{type:'offer.save',offer:{id:'',tutorId:p.id,title:'Integrals with examples',subject:'Mathematics',description:profile.about,price:430,minutes},expectedRevision:0})
  return tc(user,{type:'offer.publish',id:o.id,expectedRevision:o.revision})
 }
 await t.test('direct tables and hidden helpers denied; authenticated identity overrides supplied actor',async()=>{
  for(const table of ['tutor_offers','tutor_messages','urgent_requests','urgent_replies','organizer_profiles','organizer_events','event_registrations','event_messages']) {
   await assert.rejects(asUser(ids.student,`select * from business_private.${table}`),e=>e.code==='42501')
   assert.equal((await db.query('select relrowsecurity from pg_class where oid=$1::regclass',[`business_private.${table}`])).rows[0].relrowsecurity,true)
  }
  await assert.rejects(asUser(ids.student,"select business_private.command_legacy('{}')"),e=>e.code==='42501')
  await assert.rejects(asUser(null,'select xelay_tutoring_workspace()',[],'anon'),e=>e.code==='42501')
  tutor=await tc(ids.editor,{type:'profile.save',profile:{...profile,ownerId:ids.stranger,status:'approved'},expectedRevision:0})
  assert.equal(tutor.owner_id,ids.editor);assert.equal(tutor.status,'draft');assert.equal(tutor.minutes,37)
  assert.equal((await tl(ids.student)).profiles.length,0)
  tutor=await tc(ids.editor,{type:'profile.submit',id:tutor.id,expectedRevision:tutor.revision})
  await assert.rejects(tc(ids.admin,{type:'profile.review',id:tutor.id,status:'approved',expectedRevision:tutor.revision},'aal1'),/FORBIDDEN/)
  tutor=await tc(ids.admin,{type:'profile.review',id:tutor.id,status:'approved',expectedRevision:tutor.revision})
  offer=await tutorOffer(ids.editor,tutor)
  await assert.rejects(tc(ids.stranger,{type:'offer.pause',id:offer.id,expectedRevision:offer.revision}),/FORBIDDEN/)
 })
 await t.test('custom-minute urgent interval fits within a published free hour without changing agreed times',async()=>{
  slot=await tc(ids.editor,{type:'slot.add',tutorId:tutor.id,offerId:offer.id,startsAt:date(120)})
  urgent=await tc(ids.student,{type:'urgent.create',subject:'Mathematics',topic:'Explain integration by parts',budget:300,minutes:30,startsAt:date(130)})
  reply=await tc(ids.editor,{type:'urgent.reply',requestId:urgent.id,offerId:offer.id,price:250,message:'I can explain this exact topic and time.'})
  await assert.rejects(tc(ids.stranger,{type:'urgent.accept',id:reply.id}),/FORBIDDEN/)
  booking=await tc(ids.student,{type:'urgent.accept',id:reply.id,price:1,minutes:1})
  assert.equal(Date.parse(booking.starts_at),Date.parse(date(130)));assert.equal(Date.parse(booking.ends_at),Date.parse(date(160)))
  assert.equal(booking.price_minor,25000);assert.equal(booking.status,'awaiting_payment')
  assert.equal((await tl(ids.stranger)).slots.some(s=>s.id===slot.id),false)
  assert.equal((await tl(ids.editor)).slots.find(s=>s.id===slot.id).reserved,true)
  const named=(await tl(ids.editor)).bookings.find(b=>b.id===booking.id);assert.ok(named.studentName);assert.equal(named.offerTitle,'Integrals with examples');assert.equal((await tl(ids.stranger)).bookings.some(b=>b.id===booking.id),false)
  // Both new endpoint and legacy alias use the same tutor lock/overlap validation.
  await assert.rejects(tc(ids.stranger,{type:'booking.request',slotId:slot.id,topic:'Other student cannot take occupied time'}),/SLOT_UNAVAILABLE/)
  await assert.rejects(rpc(ids.stranger,'xelay_business_command',{type:'booking.request',slotId:slot.id,topic:'Old alias cannot bypass overlap'}),/SLOT_UNAVAILABLE/)
  await assert.rejects(tc(ids.editor,{type:'slot.remove',id:slot.id}),/SLOT_UNAVAILABLE/)
  await assert.rejects(trepo.execute({type:'booking.demo-pay',id:booking.id,reference:'demo-any'}),/Імітація недоступна/)
 })
 await t.test('message delivery is private and idempotent across independent reloads',async()=>{
  const c={type:'booking.message',id:booking.id,body:'Can we focus on the second problem?',clientRequestId:'student-message-001'}
  const first=await tc(ids.student,c),again=await tc(ids.student,c);assert.equal(first.id,again.id)
  await assert.rejects(tc(ids.student,{...c,body:'Changed message with reused key'}),/STALE/)
  await assert.rejects(tc(ids.stranger,{...c,clientRequestId:'stranger-message-01'}),/FORBIDDEN/)
  assert.equal((await tl(ids.editor)).messages.length,1);assert.equal((await tl(ids.stranger)).messages.length,0)
  const fresh=await trepo.load();assert.equal(fresh.messages[0].body,c.body);assert.equal(fresh.bookings[0].price,250)
  assert.equal(fresh.slots.length,0)
 })
 await t.test('expiry releases the entire ordinary window; old payment cannot steal replacement',async()=>{
  await db.query("update business_private.bookings set hold_until=now()-interval '1 minute' where id=$1",[booking.id])
  assert.equal((await trepo.load()).bookings[0].status,'expired')
  assert.equal((await tl(ids.stranger)).slots.some(s=>s.id===slot.id),true)
  const regular=await tc(ids.stranger,{type:'booking.request',slotId:slot.id,topic:'Now free ordinary hour'})
  assert.equal(regular.price_minor,43000)
  await assert.rejects(asUser(ids.admin,'select xelay_business_confirm_payment($1,$2,$3)',[booking.id,'provider-late-123',25000],'service_role'),/LATE_PAYMENT/)
  await tc(ids.stranger,{type:'booking.cancel',id:regular.id,note:'Testing release without payment'})
  assert.equal((await tl(ids.student)).slots.some(s=>s.id===slot.id),true)
 })
 await t.test('ordinary booking winning first blocks urgent acceptance; different tutor cannot overlap student',async()=>{
  const req=await tc(ids.student,{type:'urgent.create',subject:'Mathematics',topic:'Another precise urgent request',budget:500,minutes:30,startsAt:date(140)})
  const response=await tc(ids.editor,{type:'urgent.reply',requestId:req.id,offerId:offer.id,price:300,message:'I can do that interval.'})
  const regular=await tc(ids.stranger,{type:'booking.request',slotId:slot.id,topic:'Ordinary booking wins this time'})
  await assert.rejects(tc(ids.student,{type:'urgent.accept',id:response.id}),/SLOT_UNAVAILABLE/)
  await tc(ids.stranger,{type:'booking.cancel',id:regular.id,note:'Release current tutor time'})
  const second=await verifiedTutor(ids.school),otherOffer=await tutorOffer(ids.school,second,37)
  const otherSlot=await tc(ids.school,{type:'slot.add',tutorId:second.id,offerId:otherOffer.id,startsAt:date(135)})
  const otherBooking=await tc(ids.student,{type:'booking.request',slotId:otherSlot.id,topic:'Student reserved a different tutor'})
  await assert.rejects(tc(ids.student,{type:'urgent.accept',id:response.id}),/SLOT_UNAVAILABLE/)
  await tc(ids.student,{type:'booking.cancel',id:otherBooking.id,note:'Release the other appointment'})
  const accepted=await tc(ids.student,{type:'urgent.accept',id:response.id})
  assert.equal(accepted.price_minor,30000)
  await tc(ids.editor,{type:'offer.pause',id:offer.id,expectedRevision:offer.revision})
  assert.equal((await trepo.load()).bookings.find(b=>b.id===accepted.id).offerTitle,offer.title)
 })
 await t.test('organizer moderation, draft isolation, event editing and snapshots are server owned',async()=>{
  const p={id:'',ownerId:ids.stranger,name:'Verified Events',about:'Student workshops and meetings, safely organized by our tested team.',contact:'owner@example.test',website:'https://example.test'}
  organizer=await oc(ids.company,{type:'profile.save',profile:p,revision:0});assert.equal(organizer.owner_id,ids.company)
  assert.equal((await ol(ids.student)).profiles.length,0)
  organizer=await oc(ids.company,{type:'profile.submit',id:organizer.id,revision:organizer.revision})
  await assert.rejects(oc(ids.admin,{type:'profile.review',id:organizer.id,approved:true,note:'',revision:organizer.revision},'aal1'),/FORBIDDEN/)
  organizer=await oc(ids.admin,{type:'profile.review',id:organizer.id,approved:true,note:'',revision:organizer.revision})
  assert.equal((await ol(ids.student)).profiles[0].contact,'')
  const e={id:'',organizerId:organizer.id,title:'Data analysis workshop',description:'Learn to work with a real table and prepare your own first analysis.',category:'education',startsAt:date(720),endsAt:date(800),registrationEndsAt:date(600),format:'offline',place:'Kyiv, room 101',capacity:1,price:150.5,cover:'data:image/png;base64,aGVsbG8='}
  event=await oc(ids.company,{type:'event.save',event:e,revision:0})
  const draft=await createSupabaseOrganizerRepository(client(ids.company)).load()
  assert.equal(draft.events[0].publishedAt,'');assert.equal(draft.events[0].publicationEndsAt,'')
  assert.equal((await ol(ids.student)).events.length,0)
  await assert.rejects(oc(ids.stranger,{type:'event.save',event:{...e,id:event.id},revision:event.revision}),/FORBIDDEN/)
  event=await oc(ids.company,{type:'event.submit',id:event.id,revision:event.revision})
  event=await oc(ids.admin,{type:'event.review',id:event.id,revision:event.revision,approved:true,note:''})
  event=await oc(ids.company,{type:'event.publish',id:event.id,revision:event.revision})
  registration=await oc(ids.student,{type:'registration.request',eventId:event.id,contact:'student@example.test',note:'Please send the preparation list.',studentId:ids.stranger,studentName:'FORGED'})
  assert.equal(registration.student_id,ids.student);assert.notEqual(registration.student_name,'FORGED');assert.equal(registration.snapshot.price,150.5)
  assert.equal((await ol(ids.stranger)).registrations.length,0)
  assert.equal((await orepo.load()).registrations[0].id,registration.id)
 })
 await t.test('capacity, cancellation, participant-only messages and closed-event history',async()=>{
  const second=await oc(ids.stranger,{type:'registration.request',eventId:event.id,contact:'other@example.test',note:''})
  await oc(ids.company,{type:'registration.accept',id:registration.id})
  await assert.rejects(oc(ids.company,{type:'registration.accept',id:second.id}),/CAPACITY/)
  const c={type:'message.send',registrationId:registration.id,body:'Is a laptop required?',clientRequestId:'event-message-0001'}
  assert.equal((await oc(ids.student,c)).id,(await oc(ids.student,c)).id)
  assert.equal((await ol(ids.company)).registrations.find(r=>r.id===registration.id).messages.length,1)
  await assert.rejects(oc(ids.stranger,{...c,clientRequestId:'forged-message-0001'}),/FORBIDDEN/)
  await oc(ids.student,{type:'registration.cancel',id:registration.id})
  await oc(ids.company,{type:'registration.accept',id:second.id})
  await assert.rejects(oc(ids.student,{...c,clientRequestId:'after-cancel-0001'}),/STATE/)
  const current=(await ol(ids.company)).events[0]
  await assert.rejects(oc(ids.company,{type:'event.save',event:{...current,capacity:0},revision:current.revision}),/INVALID_INPUT/)
  event=await oc(ids.company,{type:'event.close',id:event.id,revision:current.revision})
  assert.equal((await ol(ids.editor)).events.length,0)
  assert.equal((await orepo.load()).events[0].status,'closed')
  assert.equal((await orepo.load()).registrations[0].messages[0].body,c.body)
 })
})
