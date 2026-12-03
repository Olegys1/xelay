import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import {teacherModuleLoader} from './helpers/loadTeacherModule.mjs'

function adapter() {
 const module={exports:{}};const forbidden=()=>{throw Error('Production access is forbidden in injected mode')}
 const imports={'../supabase':{supabase:new Proxy({},{get:forbidden})},'./featureApi':{opportunitiesFeature:forbidden,coverBase64:forbidden},'./privateDocument':{privateDocumentPath:forbidden},'../authEmail':{},'../authRegistration':{registrationPrivacyFailure:()=>null},'../legal':{},'../business/listingAnalyticsRepository':teacherModuleLoader()('src/lib/business/listingAnalyticsRepository.ts')}
 const source=ts.transpileModule(readFileSync(new URL('../src/lib/opportunities/supabaseRepository.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText
 vm.runInNewContext(source,{module,exports:module.exports,URL,require:name=>{assert.ok(name in imports);return imports[name]}})
 return module.exports.createSupabaseOpportunitiesRepository
}
test('all data calls use the injected authenticated RPC with no production fallback',async()=>{
 const calls=[];const create=adapter();const repo=create({capabilities:{business:true,recruiting:true},rpc:async(name,args,signal)=>{calls.push({name,args,signal});return{data:name==='xelay_opportunities_workspace'?{actor:{id:'actor'},opportunities:[]}:name==='xelay_opportunities_command'?{actor:{id:'actor'}}:name==='xelay_opportunities_conversation'?{id:args.p_id,messages:[]}:[],error:null}}})
 assert.equal(repo.mode,'supabase');await repo.load();await repo.execute({type:'resume.save',resume:{}});await repo.audienceOptions('company');const signal=new AbortController().signal;await repo.candidates('company',{query:'Excel'},signal);await repo.recruiting({action:'list'});await repo.conversation('thread',signal)
 assert.equal(calls.length,6);assert.equal(calls[3].name,'xelay_business_candidates');assert.equal(calls[3].signal,signal)
 for(const call of [()=>repo.upload({},'resume'),()=>repo.uploadCover({},'company'),()=>repo.fileUrl({}),()=>repo.coverUrl({})]) await assert.rejects(call,/не підключено/)
})
test('server entitlement errors are readable and failed mutations never become local success',async()=>{
 const repo=adapter()({rpc:async()=>({data:null,error:{message:'BUSINESS_PLAN_REQUIRED'}})})
 await assert.rejects(repo.candidates('company',{}),/активний оплачений тариф/)
 await assert.rejects(repo.recruiting({action:'invite'}),/активний оплачений тариф/)
})
