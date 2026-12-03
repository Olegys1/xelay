import assert from 'node:assert/strict'
import {createCanvas} from '@napi-rs/canvas'
const base='http://127.0.0.1:3234/__business/',sessions={}
async function req(who,path,body){const r=await fetch(base+path,{method:body?'POST':'GET',headers:{'Content-Type':'application/json',...(sessions[who]?{Authorization:'Bearer '+sessions[who].token}:{})},body:body?JSON.stringify(body):undefined});const d=await r.json();if(!r.ok)throw Error(d.error?.message||'HTTP '+r.status);return d}
for(const a of await req(null,'accounts'))sessions[a.role]=await req(null,'login',{email:a.email,password:a.password})
const rpc=(who,name,args={})=>req(who,'rpc',{name,args}).then(x=>x.data)
const tc=(who,command)=>rpc(who,'xelay_tutoring_command',{command}),oc=(who,command)=>rpc(who,'xelay_organizer_command',{command})
let tw=await rpc('tutor','xelay_tutoring_workspace'),tutor=tw.profiles.find(p=>p.ownerId===sessions.tutor.actor.id)
if(!tutor){
 tutor=await tc('tutor',{type:'profile.save',profile:{id:'',name:'Локальний репетитор',subject:'Математика',topics:'Інтеграли та матриці',about:'Службовий профіль для перевірки бронювання, повідомлень та тестової оплати заняття.',languages:'Українська',price:400,minutes:60,priority:'any'},expectedRevision:0})
 tutor=await tc('tutor',{type:'profile.submit',id:tutor.id,expectedRevision:tutor.revision})
 tutor=await tc('admin',{type:'profile.review',id:tutor.id,status:'approved',note:'Локальна перевірка',expectedRevision:tutor.revision})
}
let offer=tw.offers.find(o=>o.tutorId===tutor.id)
if(!offer){offer=await tc('tutor',{type:'offer.save',offer:{id:'',tutorId:tutor.id,title:'Математика: локальна перевірка',subject:'Математика',description:'Пояснення інтегралів та розв’язання прикладів для перевірки повного запису на урок.',price:400,minutes:60},expectedRevision:0});offer=await tc('tutor',{type:'offer.publish',id:offer.id,expectedRevision:offer.revision})}
const start=new Date(Math.max(Date.now(),...tw.slots.map(s=>Date.parse(s.endsAt)),...tw.bookings.map(b=>Date.parse(b.endsAt)))+86400000).toISOString()
const slot=await tc('tutor',{type:'slot.add',tutorId:tutor.id,offerId:offer.id,startsAt:start})
let booking=await tc('student',{type:'booking.request',slotId:slot.id,topic:'Пояснити інтеграли, лише тестова перевірка.'})
booking=await tc('tutor',{type:'booking.confirm',id:booking.id})
assert.equal(booking.status,'confirmed')
assert.equal(booking.hold_until,null)
tw=await rpc('tutor','xelay_tutoring_workspace');assert.equal(tw.bookings.find(b=>b.id===booking.id).status,'confirmed')
await tc('student',{type:'booking.message',id:booking.id,body:'Чи можна надіслати перелік тем?',clientRequestId:crypto.randomUUID()})
await tc('tutor',{type:'booking.message',id:booking.id,body:'Так, напишіть теми тут.',clientRequestId:crypto.randomUUID()})
await assert.rejects(tc('company',{type:'booking.message',id:booking.id,body:'Чужий доступ',clientRequestId:crypto.randomUUID()}),/FORBIDDEN/)
console.log('Tutor profile, published offer, confirmed time without platform payment and private messages: OK')
let ow=await rpc('organizer','xelay_organizer_workspace'),organizer=ow.profiles.find(p=>p.ownerId===sessions.organizer.actor.id)
if(!organizer){organizer=await oc('organizer',{type:'profile.save',profile:{id:'',name:'Локальні події',about:'Службовий організатор для перевірки афіш, реєстрації та повідомлень між акаунтами.',contact:'events@example.test',website:'https://example.test'},revision:0});organizer=await oc('organizer',{type:'profile.submit',id:organizer.id,revision:organizer.revision});organizer=await oc('admin',{type:'profile.review',id:organizer.id,approved:true,note:'Локальна перевірка',revision:organizer.revision})}
const plans=await rpc('organizer','xelay_business_plans',{p_company_id:null})
if(!plans.entitlement.active){const plan=plans.catalog.find(p=>p.kind==='organizer'&&p.purchasable&&p.amount_minor!==null);assert.ok(plan);const po=await rpc('organizer','xelay_business_plan_order',{command:{planId:plan.id,requestKey:crypto.randomUUID(),acceptedTerms:true}});const co=await req('organizer','checkout',{kind:'plan',id:po.id,requestId:crypto.randomUUID()});await req('organizer','checkout-result',{id:co.id,result:'approved'})}
const canvas=createCanvas(960,480);canvas.getContext('2d').fillRect(0,0,960,480)
const date=days=>new Date(Date.now()+days*86400000).toISOString()
let event=await oc('organizer',{type:'event.save',event:{id:'',organizerId:organizer.id,title:'Зустріч: локальна перевірка',description:'Перевірка запису на подію, збереження власної афіші та переписки з організатором.',category:'education',startsAt:date(20),endsAt:date(20.1),registrationEndsAt:date(19),format:'offline',place:'Тестова аудиторія',capacity:10,price:0,cover:'data:image/png;base64,'+(await canvas.encode('png')).toString('base64')},revision:0})
event=await oc('organizer',{type:'event.submit',id:event.id,revision:event.revision})
event=await oc('admin',{type:'event.review',id:event.id,revision:event.revision,approved:true,note:'Локальна перевірка'})
event=await oc('organizer',{type:'event.publish',id:event.id,revision:event.revision})
let registration=await oc('student',{type:'registration.request',eventId:event.id,contact:'student@example.test',note:'Локальний тест'})
await oc('organizer',{type:'registration.accept',id:registration.id})
await oc('student',{type:'message.send',registrationId:registration.id,body:'Коли починаємо?',clientRequestId:crypto.randomUUID()})
ow=await rpc('organizer','xelay_organizer_workspace');assert.equal(ow.registrations.find(r=>r.id===registration.id).messages.length,1);assert.ok(ow.events.find(e=>e.id===event.id).cover.startsWith('data:image/webp;'))
console.log('Organizer plan, normalized poster, publication, registration and message: OK')
