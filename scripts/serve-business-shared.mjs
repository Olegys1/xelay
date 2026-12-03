import { PGlite } from '@electric-sql/pglite'
import { readFile,writeFile,mkdir,rename } from 'node:fs/promises'
import { randomUUID,randomBytes,scryptSync,timingSafeEqual,createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { opportunitiesPlusFixture } from '../tests/helpers/opportunitiesPlusFixture.mjs'
import { createPreviewServer } from './build/local-preview.mjs'
import {sharedServices,syncAcademicCatalog} from './business-shared-services.mjs'
import {businessWayForPayLocal} from './business-wayforpay-local.mjs'
import {businessHostedCheckoutLocal} from './business-hosted-checkout-local.mjs'

// This executable is an isolated loopback test harness, never a deployed auth server.
const root=fileURLToPath(new URL('../',import.meta.url)),dir=path.join(root,'.business-shared.local'),port=3234
await mkdir(dir,{recursive:true})
let db, saved
try{saved=await readFile(path.join(dir,'database.tar'))}catch(e){if(e.code!=='ENOENT')throw e}
if(saved) db=new PGlite({loadDataDir:new Blob([saved])})
else{
 const f=await opportunitiesPlusFixture();db=f.db
 await db.exec(`create table academic_units(id uuid primary key,name text,university_id uuid,is_active boolean);create table academic_specialties(id uuid primary key,name text,academic_unit_id uuid,university_id uuid,is_active boolean);alter table profiles add specialty_id uuid;alter table profiles add experience text;`)
 const files=['20261202150000_resume_self_completion.sql','20261202153000_business_company_courses.sql','20261202153500_business_listing_availability.sql','20261202154729_business_tutoring_foundation.sql','20261202184009_business_tutor_organizer_launch_core.sql','20261202184011_business_paid_entitlements.sql','20261202184012_business_recruiting_and_audience.sql','20261202184209_business_notification_inbox.sql','20261202185704_business_listing_metrics.sql']
 for(const file of files){try{await db.exec(await readFile(path.join(root,'supabase/migrations',file),'utf8'))}catch(e){throw Error(file+': '+e.message)}}
 await db.exec(`create schema local_fixture;create table local_fixture.accounts(id uuid primary key,email text unique,password text,hash text,role text,name text,session_id uuid);create table local_fixture.sessions(token_hash text primary key,user_id uuid,expires_at timestamptz);update business_private.settings set enabled=true;`)
 for(const [key,id] of Object.entries(f.ids)){
  const role=key==='editor'?'tutor':key==='stranger'?'organizer':key,password='Local-'+randomBytes(5).toString('hex')
  await db.query('insert into local_fixture.accounts values($1,$2,$3,$4,$5,$6,$7)',[id,key+'@example.test',password,scryptSync(password,id,32).toString('hex'),role,key,f.sessions[key]])
 }
 const faculty=randomUUID(),uni=randomUUID(),programme=randomUUID()
 await db.query('insert into academic_units values($1,$2,$3,true)',[faculty,'Економічний факультет',uni]);await db.query('insert into academic_specialties values($1,$2,$3,$4,true)',[programme,'Економічна аналітика',faculty,uni])
 await db.query("update profiles set university_id=$1,academic_unit_id=$2,specialty_id=$3,study_year=2,experience='bachelor' where id=$4",[uni,faculty,programme,f.ids.student])
 // Verified example organizations, created through the same moderation commands.
 for(const kind of ['company','school']){const c=f.organization(kind);await f.command(kind,{type:'company.save',company:c});const state=await f.command(kind,{type:'company.submit',id:c.id});await f.command('admin',{type:'company.review',id:c.id,expectedRevision:state.companies.find(x=>x.id===c.id).revision,status:'approved',note:'Локальний приклад'})}
}
let queue=Promise.resolve()
const serial=fn=>{const next=queue.then(fn);queue=next.catch(()=>{});return next}
async function persist(){const dump=await db.dumpDataDir('none');await writeFile(path.join(dir,'database.tmp'),Buffer.from(await dump.arrayBuffer()));await rename(path.join(dir,'database.tmp'),path.join(dir,'database.tar'))}
await persist()
await syncAcademicCatalog(db,dir,{remote:true})
await db.exec('create table if not exists local_fixture.migrations(name text primary key)')
for(const file of ['20261202191449_business_promotions_and_live_catalog.sql','20261202192832_business_promotion_delivery.sql','20261202193146_business_launch_finalization.sql','20261202202128_business_highlighting_prices.sql','20261202203121_business_message_context.sql','20261202205247_business_live_checkout.sql','20261203092037_business_direct_commissions.sql']){
 if(!(await db.query('select 1 from local_fixture.migrations where name=$1',[file])).rows.length){
  try{await db.exec(await readFile(path.join(root,'supabase/migrations',file),'utf8'))}catch(e){console.error(file,e.message,e.position);process.exit(1)}
  await db.query('insert into local_fixture.migrations values($1)',[file])
 }
}
await db.exec('update business_private.settings set promotion_test_mode=true')
await persist()
const definitions={
 xelay_business_promotions:['command'],
 xelay_opportunities_cover_access:['p_company','p_id'],xelay_opportunities_can_upload:['p_path'],
 xelay_opportunities_register_file:['p_file'],xelay_opportunities_can_read_file:['p_path'],
 xelay_opportunities_workspace:[],xelay_opportunities_command:['p_command'],xelay_opportunities_conversation:['p_id'],
 xelay_business_workspace:[],xelay_business_command:['command'],xelay_business_plans:['p_company_id'],xelay_business_plan_order:['command'],xelay_business_entitlement:['p_company_id'],
 xelay_business_audience_options:['p_company_id'],xelay_business_candidates:['p_company_id','p_filters'],xelay_business_recruiting:['p_command'],
 xelay_tutoring_workspace:[],xelay_tutoring_command:['command'],xelay_organizer_workspace:[],xelay_organizer_command:['command'],
 xelay_business_commissions:['command'],xelay_business_notifications:['query'],xelay_business_notification_command:['command'],xelay_business_listing_event:['p_opportunity_id','p_type','p_request_id'],xelay_business_listing_metrics:['p_company_id','p_days']
}
const services=await sharedServices({db,root,dir,rpc,persist})
const wayforpay=await businessWayForPayLocal({db,persist})
const catalogTimer=setInterval(()=>serial(async()=>{await syncAcademicCatalog(db,dir,{remote:true});await persist()}).catch(e=>console.warn(e.message)),60000)
catalogTimer.unref()
async function rpc(actor,name,args){
 const names=definitions[name];if(!names)throw Error('RPC_NOT_ALLOWED')
 await db.exec('begin')
 try{
  await db.query("select set_config('request.jwt.claim.sub',$1,true),set_config('request.jwt.claim.role','authenticated',true),set_config('request.jwt.claim.aal',$2,true),set_config('request.jwt.claim.session_id',$3,true)",[actor.id,actor.role==='admin'?'aal2':'aal1',actor.session_id])
  await db.exec('set local role authenticated')
  const values=names.map(k=>typeof args[k]==='object'&&args[k]!==null?JSON.stringify(args[k]):args[k]??null)
  const result=(await db.query('select public.'+name+'('+names.map((_,i)=>'$'+(i+1)).join(',')+') data',values)).rows[0].data
  await db.exec('commit');return result
 }catch(e){await db.exec('rollback');throw e}
}
await writeFile(path.join(dir,'index.html'),'<!doctype html><html lang="uk"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><div id="root"></div><script type="module" src="./main.tsx"></script></body></html>')
await writeFile(path.join(dir,'main.tsx'),"import React from 'react';import{createRoot}from'react-dom/client';import'../src/index.css';import{SharedBusinessPreview}from'../src/components/business/SharedBusinessPreview';createRoot(document.getElementById('root')).render(<SharedBusinessPreview/>);")
const server=await createPreviewServer({root,htmlPath:path.join(dir,'index.html'),port,watch:true})
const hostedBilling=await businessHostedCheckoutLocal({db,root,dir,persist})
server.middlewares.use(async(req,res,next)=>{
 const url=new URL(req.url,'http://localhost'),route=url.pathname
 if(route==='/__business/payment-return'){const reference=url.searchParams.get('orderReference')||'';res.writeHead(303,{Location:'/?payment=return&orderReference='+encodeURIComponent(reference),'Cache-Control':'no-store'});return res.end()}
 if(!route.startsWith('/__business/'))return next()
 const respond=(code,data)=>{res.writeHead(code,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(data))}
 try{
  let body={};if(req.method==='POST'){if(!(req.headers['content-type']||'').startsWith('application/json'))return respond(415,{});let text='';for await(const chunk of req){text+=chunk;if(Buffer.byteLength(text)>(route==='/__business/file-upload'?14500000:3000000))return respond(413,{})}body=JSON.parse(text||'{}')}
  else if(req.method!=='GET')return respond(405,{})
  const result=await serial(async()=>{
   if(route==='/__business/accounts'&&req.method==='GET')return (await db.query('select email,password,role from local_fixture.accounts order by role')).rows
   if(route==='/__business/login'&&req.method==='POST'){
    const a=(await db.query('select * from local_fixture.accounts where email=$1',[String(body.email||'').toLowerCase()])).rows[0]
    if(!a||!timingSafeEqual(scryptSync(String(body.password||'').slice(0,256),a.id,32),Buffer.from(a.hash,'hex')))throw Error('LOGIN_FAILED')
    const token=randomBytes(32).toString('hex');await db.query("insert into local_fixture.sessions values($1,$2,now()+interval '8 hours')",[createHash('sha256').update(token).digest('hex'),a.id]);await persist();return{token,actor:{id:a.id,name:a.name,role:a.role}}
   }
   const token=(req.headers.authorization||'').replace(/^Bearer /,'')
   const a=(await db.query('select a.* from local_fixture.sessions s join local_fixture.accounts a on a.id=s.user_id where token_hash=$1 and expires_at>now()',[createHash('sha256').update(token).digest('hex')])).rows[0]
   if(!a)throw Error('AUTH_REQUIRED')
   if(route==='/__business/me')return{id:a.id,name:a.name,role:a.role}
   if(route==='/__business/billing'&&req.method==='POST')return hostedBilling(a,body)
   if(route==='/__business/logout'&&req.method==='POST'){await db.query('delete from local_fixture.sessions where token_hash=$1',[createHash('sha256').update(token).digest('hex')]);await persist();return{ok:true}}
   if(route.startsWith('/__business/wayforpay-')&&req.method==='POST')return wayforpay(route.slice('/__business/'.length),a,body)
   if(route==='/__business/rpc'&&req.method==='POST'){
    if(body.name==='xelay_organizer_command'&&body.args?.command?.type==='event.save'&&body.args.command.event?.cover)body.args.command.event.cover=await services('normalize-poster',a,{cover:body.args.command.event.cover})
    const data=await rpc(a,body.name,body.args||{});if(!/workspace|plans$|notifications$|metrics$|candidates$|options$|conversation$|entitlement$/.test(body.name))await persist();return{data,error:null}
   }
   // Explicit local provider simulator. Never exported to the production API.
   if(route==='/__business/test-payment'&&req.method==='POST'){
    if((await db.query("select 1 from local_fixture.wfp_orders where kind='plan' and order_id=$1",[body.id])).rows.length)throw Error('PAYMENT_REQUIRES_WAYFORPAY')
    const o=(await db.query('select * from business_private.plan_orders where id=$1 and owner_id=$2',[body.id,a.id])).rows[0];if(!o||o.status!=='pending')throw Error('PAYMENT_NOT_PENDING')
    await db.query("update business_private.plan_orders set mode='test' where id=$1",[o.id])
    const value=(await db.query("select business_private.settle_plan($1,$2,$3,$4,'UAH','approved','test') data",[o.id,'local-event-'+o.id,'local-payment-'+o.id,o.amount_minor])).rows[0].data;await persist();return value
   }
   return services(route.slice('/__business/'.length),a,body)
  });respond(200,result)
 }catch(e){respond(e.message==='AUTH_REQUIRED'?401:400,{error:{message:e.message}})}
})
await server.listen();console.log('Shared local business: http://127.0.0.1:'+port)
for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>{serial(async()=>{await persist();await db.close();server.httpServer.close();process.exit(0)})})
