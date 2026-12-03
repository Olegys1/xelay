import test from 'node:test'
import assert from 'node:assert/strict'
import {teacherModuleLoader} from './helpers/loadTeacherModule.mjs'
const {createPaidPlansRepository,decodePaidPlans,decodeServerPackages}=teacherModuleLoader()('src/lib/business/paidPlansRepository.ts')
const terms={activeOffers:3,seats:3,candidateSearch:true,candidateInvitesPer30Days:30,targetingLevel:'programme',commissionBps:0}
const state={catalog:[{id:'school-team',kind:'school',title:'Кілька програм',amount_minor:null,days:30,purchasable:false,terms}],entitlement:{...terms,active:false,planId:null,paidUntil:null},orders:[]}
const quote={...terms,title:'Умови школи',amountMinor:100000,days:30,details:'Три набори й відкриті резюме.',expiresAt:'2026-12-20T00:00:00Z'}
test('pending school price remains null and cannot become free in decoding',()=>{
 const decoded=decodePaidPlans(state);assert.equal(decoded.catalog[0].amountMinor,null);assert.equal(decoded.catalog[0].purchasable,false);assert.equal(decoded.entitlement.active,false)
 assert.throws(()=>decodePaidPlans({...state,catalog:[{...state.catalog[0],amount_minor:-10}]}))
 assert.throws(()=>decodePaidPlans({...state,entitlement:{...state.entitlement,active:'true'}}))
})
test('order creation uses authenticated RPC and idempotency key without inventing activation',async()=>{
 const calls=[],order={id:'order',company_id:'company',plan_id:'school-course',package_id:null,amount_minor:55000,status:'pending',created_at:'2026-12-02T00:00:00Z',terms:{title:'Набір на курс'}}
 const repo=createPaidPlansRepository({rpc:async(name,args)=>{calls.push({name,args});return{data:name==='xelay_business_plans'?state:order,error:null}}})
 await repo.load('company');const result=await repo.order({companyId:'company',planId:'school-course',requestKey:'stable-request',acceptedTerms:true});assert.equal(result.status,'pending');assert.equal(calls[1].args.command.requestKey,'stable-request');assert.equal(calls.some(c=>c.name.includes('payment')),false)
 assert.equal(state.entitlement.active,false)
})
test('custom quotes preserve scope and academic targeting through reload and acceptance',async()=>{
 const raw={requests:[{id:'request',owner_id:'owner',company_id:'company',kind:'school',message:'Потрібно три програми.',created_at:'2026-12-02T00:00:00Z'}],packages:[{id:'quote',request_id:'request',owner_id:'owner',revision:2,status:'sent',terms:quote,accepted_terms:null,created_at:'2026-12-02T00:00:00Z'}]}
 const decoded=decodeServerPackages(raw);assert.equal(decoded.requests[0].companyId,'company');assert.equal(decoded.packages[0].terms.targetingLevel,'programme');assert.equal(decoded.packages[0].terms.candidateInvitesPer30Days,30)
 const calls=[];const repo=createPaidPlansRepository({rpc:async(name,args)=>{calls.push({name,args});return{data:name==='xelay_business_workspace'?raw:{ok:true},error:null}}})
 await repo.respond('quote',2,true);assert.equal(calls[0].args.command.expectedRevision,2);assert.equal(calls[0].args.command.accepted,true);assert.equal(calls[1].name,'xelay_business_workspace')
})
test('server refusal remains an error without a local order or silent upgrade',async()=>{
 const repo=createPaidPlansRepository({rpc:async()=>({data:null,error:{message:'BUSINESS_ACTIVE_PLAN'}})})
 await assert.rejects(repo.order({planId:'company-scale',requestKey:'x',acceptedTerms:true}),/уже діє тариф/)
})
