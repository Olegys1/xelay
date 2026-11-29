// Real student components, synthetic exam database. Optional live Auth only.
import { mkdir, readFile, writeFile, appendFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build } from 'esbuild'
import { createClient } from '@supabase/supabase-js'
import { createPreviewServer } from './build/local-preview.mjs'
import { managedSebFixture } from './security/teaching-managed-seb-fixture.mjs'
import { sebSecret } from '../server/teachingSeb.ts'

const root=fileURLToPath(new URL('../',import.meta.url)), directory=path.join(root,'.managed-seb-preview.local')
const port=3194, origin=`http://127.0.0.1:${port}`, liveAuth=process.argv.includes('--live-auth')
await mkdir(directory,{recursive:true})
const publicAuth=liveAuth?JSON.parse(await readFile(path.join(directory,'public-auth.json'),'utf8')):null
if(publicAuth && (publicAuth.url!=='https://baohfpadxvhqhhjjqtil.supabase.co'||!publicAuth.key.startsWith('sb_publishable_')))throw Error('Expected public Auth configuration')
const authOnlyFetch=(url,options)=>{
  const parsed=new URL(typeof url==='string'?url:url.url||String(url))
  if(parsed.origin!==publicAuth.url||!parsed.pathname.startsWith('/auth/v1/'))throw Error('AUTH_ONLY_NO_DATABASE_ACCESS')
  return fetch(url,options)
}
const verifier=liveAuth?createClient(publicAuth.url,publicAuth.key,{global:{fetch:authOnlyFetch},auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}}):null
await build({entryPoints:[path.join(root,'server/teachingSebHandler.ts')],bundle:true,platform:'node',format:'esm',outfile:path.join(directory,'interactive-handler.mjs')})
const {createSebHandler}=await import(pathToFileURL(path.join(directory,'interactive-handler.mjs')).href)
const fx=await managedSebFixture(),{db,ids,groups,claims,control}=fx
if(liveAuth){claims.aal='aal2';await db.query("insert into auth.mfa_factors(user_id,status) values($1,'verified')",[ids.studentA])}
const {definition}=await fx.createTest({title:'Локальний тест · два запитання',description:'Вигаданий тест. Відповіді та оцінки зберігаються лише в локальній перевірці.',testing_mode:'exam',exam_launch:'managed',exam_exit_policy:'teacher_code',require_access_code:false,variants:[]})
const recoveryCode=(await db.query('select quit_code from teaching_exam_private.settings where test_id=$1',[definition.id])).rows[0].quit_code
await writeFile(path.join(directory,'local-recovery.txt'),recoveryCode)
await writeFile(path.join(directory,'scenario.json'),JSON.stringify({testId:definition.id,groupId:groups[0],liveAuth,recoveryCode}))
const bearer='synthetic-'+sebSecret(), log=event=>appendFile(path.join(directory,'interactive-events.jsonl'),JSON.stringify({at:new Date().toISOString(),...event})+'\n')
let liveToken,liveUser
async function verifyLive(token){
  const {data,error}=await verifier.auth.getUser(token)
  if(error||!data.user||liveUser&&liveUser!==data.user.id)throw Error('TEST_FORBIDDEN')
  // Decode only after Auth has validated this exact token.
  const jwt=JSON.parse(Buffer.from(token.split('.')[1],'base64url').toString('utf8'))
  if(jwt.sub!==data.user.id||jwt.aal!=='aal2'||!jwt.amr?.some(x=>x.method==='oauth')||!data.user.factors?.some(x=>x.status==='verified'))throw Error('TEST_MFA_REQUIRED')
  liveUser=data.user.id
}
const handler=createSebHandler({origin,authenticate:async req=>{
  if(liveAuth){const token=String(req.headers.authorization||'').replace(/^Bearer /,'');await verifyLive(token);liveToken=token;await log({auth:'google-and-aal2-verified'})}
  else if(req.headers.authorization!==`Bearer ${bearer}`)throw Error('TEST_FORBIDDEN')
  return claims
},control:async(action,data)=>{
  try{if(liveAuth)await verifyLive(liveToken);const result=await control(action,data);await log({action,operation:data.action,status:result?.attempt?.status,version:result?.attempt?.version,deadline:result?.attempt?.expires_at,answers:result?.attempt?.answers});return result}
  catch(error){await log({action,operation:data.action,error:error.message});throw error}
}})
await writeFile(path.join(directory,'index.html'),'<!doctype html><html lang="uk"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Xelay · Пробний SEB</title></head><body><div id="root"></div><script type="module" src="/scripts/fixtures/managed-seb-interactive.tsx"></script></body></html>')
const virtual='\0seb-interactive-auth'
const server=await createPreviewServer({root,port,spa:true,htmlPath:path.join(directory,'index.html'),
  ...(liveAuth?{environment:{VITE_SUPABASE_URL:publicAuth.url,VITE_SUPABASE_ANON_KEY:publicAuth.key,VITE_GOOGLE_AUTH_ENABLED:'true'}}:{}),fixture:{
  resolveId(source,importer){if(!importer||!source.startsWith('.'))return null;const file=path.resolve(path.dirname(importer.split('?')[0]),source).replaceAll('\\','/');return ['src/lib/supabase','src/lib/supabase.ts'].some(item=>file===path.join(root,item).replaceAll('\\','/'))?virtual:null},
  load(id){if(id!==virtual)return null;return liveAuth?`
    import {createClient} from '@supabase/supabase-js';
    const client=createClient(${JSON.stringify(publicAuth.url)},${JSON.stringify(publicAuth.key)},{auth:{storageKey:'xelay-seb-local-auth',persistSession:true,autoRefreshToken:true,detectSessionInUrl:false},global:{fetch:(url,options)=>{const parsed=new URL(typeof url==='string'?url:url.url||String(url));if(parsed.origin!==${JSON.stringify(publicAuth.url)}||!parsed.pathname.startsWith('/auth/v1/'))throw Error('AUTH_ONLY_NO_DATABASE_ACCESS');return fetch(url,options)}}});
    export const supabase={auth:client.auth,rpc:()=>Promise.reject(Error('LOCAL_PREVIEW_ONLY'))};
  `:`export const supabase={auth:{getSession:async()=>({data:{session:{access_token:${JSON.stringify(bearer)}}}}),mfa:{getAuthenticatorAssuranceLevel:async()=>({data:{currentLevel:'aal1',nextLevel:'aal1'}})}},rpc:()=>Promise.reject(Error('LOCAL_PREVIEW_ONLY'))};`},
  configureServer(server){server.middlewares.use(async(req,res,next)=>{
    res.setHeader('Content-Security-Policy',`connect-src 'self' ${liveAuth?publicAuth.url:''}; object-src 'none'; frame-src 'none'`)
    res.setHeader('Referrer-Policy','no-referrer')
    const route=req.url?.split('?')[0]
    res.status=code=>{res.statusCode=code;return res};res.json=data=>{res.setHeader('Content-Type','application/json');res.end(JSON.stringify(data))};res.send=data=>res.end(data)
    if(route==='/__native/state')return res.json({attempts:(await db.query('select status,answers,version,expires_at,completion_reason from teaching_test_attempts where test_id=$1',[definition.id])).rows,grades:(await db.query('select count(*)::int count from teaching_grades')).rows[0].count})
    if(route==='/api/teaching-seb'){if(req.method==='POST'){let raw='';for await(const chunk of req){raw+=chunk;if(raw.length>250000)return res.status(413).json({error:'TOO_LARGE'})}req.body=raw}return handler(req,res)}
    if(route?.startsWith('/api/'))return res.status(403).json({error:'LOCAL_PREVIEW_ONLY'})
    next()
  })}
}})
await server.listen();await log({run:'interactive',liveAuth,testId:definition.id});console.log('Interactive SEB: '+origin+'/.managed-seb-preview.local/index.html (live Auth: '+liveAuth+')')
for(const signal of ['SIGINT','SIGTERM'])process.once(signal,()=>{liveToken=undefined;void server.close().then(()=>fx.close()).finally(()=>process.exit(0))})
