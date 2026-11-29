// Loopback-only synthetic database and identities. Never connects to Supabase.
import { mkdir, writeFile, appendFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build } from 'esbuild'
import { createPreviewServer } from './build/local-preview.mjs'
import { managedSebFixture } from './security/teaching-managed-seb-fixture.mjs'
import { sebConfiguration, sebFile, sebHash, sebSecret } from '../server/teachingSeb.ts'

const root=fileURLToPath(new URL('../',import.meta.url)), directory=path.join(root,'.managed-seb-preview.local'), port=3194, origin=`http://127.0.0.1:${port}`
await mkdir(directory,{recursive:true})
await build({entryPoints:[path.join(root,'server/teachingSebHandler.ts')],bundle:true,platform:'node',format:'esm',outfile:path.join(directory,'handler.mjs')})
const {createSebHandler}=await import(pathToFileURL(path.join(directory,'handler.mjs')).href)
const fx=await managedSebFixture(),{db,ids,groups,claims,control}=fx
const {definition,detail}=await fx.createTest({title:'Локальний пробний екзамен',testing_mode:'exam',exam_launch:'managed',exam_exit_policy:'teacher_code',require_access_code:false,variants:[]})
const recoveryCode=(await db.query('select quit_code from teaching_exam_private.settings where test_id=$1',[definition.id])).rows[0].quit_code
await writeFile(path.join(directory,'local-recovery.txt'),recoveryCode)
const bearer='synthetic-'+sebSecret()
const log=event=>appendFile(path.join(directory,'events.jsonl'),JSON.stringify({at:new Date().toISOString(),...event})+'\n')
const handler=createSebHandler({origin,authenticate:async req=>{if(req.headers.authorization!==`Bearer ${bearer}`)throw Error('TEST_FORBIDDEN');return claims},control:async(action,data)=>{try{const result=await control(action,data);await log({action,operation:data.action,status:result?.attempt?.status});return result}catch(e){await log({action,operation:data.action,error:e.message});throw e}}})
const config={testId:definition.id,groupId:groups[0],userId:ids.studentA}
await writeFile(path.join(directory,'index.html'),'<!doctype html><html lang="uk"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Xelay · SEB</title></head><body><div id="root"></div><script type="module" src="/.managed-seb-preview.local/main.tsx"></script></body></html>')
await writeFile(path.join(directory,'main.tsx'),`
import React,{useState,useEffect}from'react';import{createRoot}from'react-dom/client';import'../src/index.css';import'../src/components/teaching/teaching.css';import'../src/components/teaching/teaching-workflow.css';
import{SeasonalThemePreviewProvider}from'../src/context/ThemeContext';import{ToastProvider}from'../src/context/ToastContext';import{TeachingSebLaunch}from'../src/components/teaching/TeachingSebLaunch';import{TeachingTestIntegritySettings}from'../src/components/teaching/TeachingTestIntegritySettings';import{teachingSebRequest as request}from'../src/lib/teachingSeb';
const config=${JSON.stringify(config)};let running=false;
function App(){const[launch,setLaunch]=useState(false),[test,setTest]=useState(${JSON.stringify(detail.test)}),[result,setResult]=useState('Готово до перевірки. Усі дані вигадані.');
useEffect(()=>{if(location.pathname==='/exam'&&!running){running=true;void nativeCheck()}},[]);
async function nativeCheck(){try{const ticket=new URLSearchParams(location.hash.slice(1)).get('launch');history.replaceState(null,'','/exam');if(ticket)await request('redeem',{},undefined,ticket);else await request('session');
const checkKey='managed-native-check:'+config.testId;const saved=JSON.parse(sessionStorage.getItem(checkKey)||'null');
if(!saved){let state=await request('start');const q=state.attempt.current_question,answer=q.options[0].id;state=await request('save_answer',{attempt_id:state.attempt.id,version:state.attempt.version,question_id:q.id,answer});sessionStorage.setItem(checkKey,JSON.stringify({attempt:state.attempt.id,deadline:state.attempt.expires_at,question:q.id,answer}));setResult('Відповідь збережено. Оновлюємо сторінку…');setTimeout(()=>location.reload(),1500);return}
let state=await request('detail');if(state.attempt.id!==saved.attempt||state.attempt.expires_at!==saved.deadline||state.attempt.answers[saved.question]!==saved.answer)throw Error('RELOAD_MISMATCH');
state=await request('finish',{attempt_id:state.attempt.id,version:state.attempt.version});if(state.attempt.status!=='submitted')throw Error('FINISH_FAILED');let exitLocked=false;try{await request('exit')}catch(e){exitLocked=e.message==='TEST_SEB_EXIT_LOCKED'}if(!exitLocked)throw Error('EXIT_NOT_LOCKED');setResult('Відповідь після оновлення збережена, таймер не скинувся, роботу здано. Самостійний вихід заблоковано. Перевірте кнопку виходу SEB: неправильний код 000000, потім локальний код '+${JSON.stringify(recoveryCode)});await fetch('/__native/result',{method:'POST',body:JSON.stringify({ok:true,exitLocked,deadline:state.attempt.expires_at})});
}catch(e){setResult(String(e.message));await fetch('/__native/result',{method:'POST',body:JSON.stringify({ok:false,error:String(e.message)})})}}
return <main style={{padding:32,maxWidth:800,margin:'auto'}}><h1 className="text-2xl font-semibold">Xelay · запуск SEB</h1><p role="status" className="my-5">{result}</p>{location.pathname!=='/exam'&&<><TeachingTestIntegritySettings test={test} onChange={patch=>setTest(current=>({...current,...patch}))}/><p className="my-5 text-sm">У цій локальній перевірці: вихід тільки за кодом викладача. Жодних реальних оцінок. Код для відновлення: ${recoveryCode}.</p><button className="teaching-button" onClick={()=>setLaunch(true)}>Перевірити запуск студента</button>{launch&&<TeachingSebLaunch testId={config.testId} groupId={config.groupId} onClose={()=>setLaunch(false)}/>}</>}</main>}
createRoot(document.getElementById('root')).render(<SeasonalThemePreviewProvider initialTheme="light"><ToastProvider><App/></ToastProvider></SeasonalThemePreviewProvider>);
`)
const virtual='\0managed-seb-local-auth'
let offlineUntil=0
const server=await createPreviewServer({root,port,spa:true,htmlPath:path.join(directory,'index.html'),fixture:{
resolveId(source,importer){if(!importer||!source.startsWith('.'))return null;const file=path.resolve(path.dirname(importer.split('?')[0]),source).replaceAll('\\','/');return ['src/lib/supabase','src/lib/supabase.ts'].some(item=>file===path.join(root,item).replaceAll('\\','/'))?virtual:null},
load(id){return id===virtual?`export const supabase={auth:{getSession:async()=>({data:{session:{access_token:${JSON.stringify(bearer)}}}}),mfa:{getAuthenticatorAssuranceLevel:async()=>({data:{currentLevel:'aal1',nextLevel:'aal1'}})}},rpc:()=>Promise.reject(Error('LOCAL_PREVIEW_ONLY'))};`:null},
configureServer(server){server.middlewares.use(async(req,res,next)=>{
res.setHeader('Content-Security-Policy',"connect-src 'self'; object-src 'none'; frame-src 'none'")
const route=req.url?.split('?')[0]
res.status=code=>{res.statusCode=code;return res};res.json=data=>{res.setHeader('Content-Type','application/json');res.end(JSON.stringify(data))};res.send=data=>res.end(data)
if(route==='/__native/config'){
 try{const ticket=sebSecret(),ticketHash=sebHash(ticket);const setup=await control('prepare',{claims,test_id:definition.id,group_id:groups[0],ticket_hash:ticketHash});const{settings,configKey}=sebConfiguration(origin,ticket,setup.quit_code,setup.exit_policy,sebSecret());await control('configure',{ticket_hash:ticketHash,configuration:settings,config_key:configKey});const file=sebFile(settings);await writeFile(path.join(directory,'Xelay-managed.seb'),file);await writeFile(path.join(directory,'local-recovery.txt'),setup.quit_code);res.setHeader('Content-Type','application/seb');res.setHeader('Content-Disposition','attachment; filename="Xelay-managed.seb"');return res.end(file)}catch(e){return res.status(403).json({error:e.message})}
}
if(route==='/__native/state')return res.json({attempts:(await db.query('select status,answers,expires_at,completion_reason from teaching_test_attempts where test_id=$1',[definition.id])).rows})
if(route==='/api/teaching-seb'||route?.startsWith('/__native/')){
 if(req.method==='POST'){let raw='';for await(const c of req){raw+=c;if(raw.length>250000)return res.status(413).json({error:'TOO_LARGE'})}req.body=raw}
 if(route==='/__native/result'){await log({nativeResult:JSON.parse(req.body)});return res.json({ok:true})}
 if(route==='/__native/offline'){offlineUntil=Date.now()+20000;return res.json({ok:true})}
 if(Date.now()<offlineUntil)return res.status(503).json({error:'LOCAL_SIMULATED_OFFLINE'})
 if(route==='/api/teaching-seb')return handler(req,res)
 return res.status(404).json({error:'NOT_FOUND'})
}
if(route?.startsWith('/api/'))return res.status(403).json({error:'LOCAL_PREVIEW_ONLY'})
return next()
})}
}})
await server.listen();console.log('Managed SEB local preview: '+origin+'/.managed-seb-preview.local/index.html')
for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>{void server.close().then(()=>fx.close()).finally(()=>process.exit(0))})
