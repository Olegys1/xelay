import test from 'node:test'
import assert from 'node:assert/strict'
import { teacherModuleLoader } from './helpers/loadTeacherModule.mjs'
const {createSupabaseBusinessRepository,decodeBusinessWorkspace}=teacherModuleLoader()('src/lib/business/supabaseRepository.ts')
const empty=()=>({profiles:[],slots:[],bookings:[],requests:[],packages:[],orders:[]})

test('live adapter never falls back to local data when disabled or unavailable',async()=>{
 const repo=createSupabaseBusinessRepository({rpc:async()=>({data:null,error:{message:'BUSINESS_NOT_ENABLED'}})})
 await assert.rejects(repo.load(),/ще не запущено/)
 assert.throws(()=>decodeBusinessWorkspace({}),/прочитати/)
 assert.throws(()=>decodeBusinessWorkspace({...empty(),bookings:[{status:'paid'}]}),/прочитати/)
})
test('live adapter rejects simulation before sending a request and exposes no payment confirmation',async()=>{
 const calls=[];const repo=createSupabaseBusinessRepository({rpc:async(...args)=>{calls.push(args);return {data:empty(),error:null}}})
 await assert.rejects(repo.executeTutor({type:'booking.demo-pay',id:'x',reference:'demo-x'}),/платіжний сервіс/)
 assert.equal(calls.length,0);assert.equal(repo.confirmPayment,undefined)
 await repo.executeTutor({type:'booking.confirm',id:'booking-id'})
 assert.equal(calls[0][0],'xelay_business_command')
 assert.equal(calls[0][1].command.id,'booking-id')
 assert.equal(calls[1][0],'xelay_business_workspace')
})
test('quote acceptance sends expected revision, never a client price or payment status',async()=>{
 const calls=[];const repo=createSupabaseBusinessRepository({rpc:async(...args)=>{calls.push(args);return {data:empty(),error:null}}})
 await repo.respondPackage('quote',3,true)
 assert.equal(JSON.stringify(calls[0][1]),JSON.stringify({command:{type:'package.respond',id:'quote',expectedRevision:3,accepted:true}}))
 await repo.requestPackage('company','More hiring capacity','company-id')
 assert.equal(calls[2][1].command.companyId,'company-id')
})
test('available public tutor DTO does not require owner identity or private review note',()=>{
 const state=decodeBusinessWorkspace({...empty(),profiles:[{id:'t',revision:1,status:'approved',price_minor:40000,minutes:60,data:{name:'Tutor',subject:'Math',topics:'Algebra',about:'Experienced',languages:'Ukrainian'}}],slots:[{id:'s',tutor_id:'t',starts_at:'2027-01-01T10:00:00Z',ends_at:'2027-01-01T11:00:00Z',available:true},{id:'taken',tutor_id:'t',starts_at:'2027-01-01T12:00:00Z',ends_at:'2027-01-01T13:00:00Z',available:false}]})
 assert.equal(state.tutoring.profiles[0].ownerId,'');assert.equal(state.tutoring.profiles[0].price,400)
 assert.equal(state.tutoring.slots.length,1)
})
