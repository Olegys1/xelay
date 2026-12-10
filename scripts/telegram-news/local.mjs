import { readFile, writeFile, rename, mkdir, open, unlink, readdir } from 'node:fs/promises';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { CHANNEL_ID, MODES, emptyState, applyUpdates, publicState } from './core.mjs';
import {openLocalDatabase,configure,ingest,asActor,ADMIN,STUDENT,HEAD} from './database.mjs';
import {build} from 'esbuild';
const root = fileURLToPath(new URL('../../', import.meta.url));
const dir = join(root, '.telegram-news.local');
await mkdir(dir, {recursive:true});
await build({entryPoints:[join(root,'scripts/telegram-news/database-preview.tsx')],bundle:true,platform:'browser',format:'iife',jsx:'automatic',outfile:join(dir,'db-preview.js'),plugins:[{name:'isolated-preview-client',setup(builder){builder.onResolve({filter:/\/lib\/supabase$/},()=>({path:join(root,'scripts/telegram-news/preview-client.ts')}));}}]});
// An exclusive lock prevents concurrent polling and lost checkpoints.
const lock = await open(join(dir,'receiver.lock'),'wx').catch(()=>{ throw new Error('Receiver already running; remove stale receiver.lock only after stopping it.'); });
const cleanup=async()=>{await lock.close();await unlink(join(dir,'receiver.lock')).catch(()=>{});};
const token = (await readFile(join(root,'.env.telegram.local'),'utf8')).match(/^TELEGRAM_BOT_TOKEN=(.+)$/m)?.[1]?.trim();
if (!token) {await cleanup();throw new Error('Missing local Telegram configuration');}
let state;
try {state=JSON.parse(await readFile(join(dir,'inbox.json'),'utf8'));} catch(e) {if(e.code!=='ENOENT')throw e;state=emptyState();}
let lastError = null;
const db=await openLocalDatabase(join(dir,'database'));
if(!(await db.query('select channel_id from public.telegram_news_sources')).rows.length)await configure(db,'automatic',false);
async function syncDatabase(){
 const settings=(await db.query('select mode,paused from public.telegram_news_sources')).rows[0];
 state.mode=settings.mode;state.paused=settings.paused;
 if(state.paused)return;
 for(const post of Object.values(state.posts)){
  if(post.readyAt>Date.now()||post.status==='unsupported')continue;
  await ingest(db,post);
 }
}
async function persist(next) {
  await writeFile(join(dir,'inbox.next'),JSON.stringify(next),{mode:0o600});
  await rename(join(dir,'inbox.next'),join(dir,'inbox.json'));state=next;
}
async function telegram(method, args={}) {
  let r;
  try {r=await fetch('https://api.telegram.org/bot'+token+'/'+method,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(args),signal:AbortSignal.timeout(15000)});} catch {throw new Error('Telegram недоступний. Повторимо з’єднання автоматично.');}
  let d;try {d=await r.json();}catch{throw new Error('Некоректна відповідь Telegram');}
  if(!d.ok)throw new Error('Telegram HTTP '+r.status);
  return d.result;
}
async function cachePhotos(next) {
 for(const post of Object.values(next.posts)) for(const message of Object.values(post.messages)) for(const [index,photo] of (message.photos||[message.photo]).entries()) {
  if(!photo || photo.localPath || photo.unavailable)continue;
  if(photo.size>10*1024*1024){photo.unavailable=true;continue;}
  const file=await telegram('getFile',{file_id:photo.fileId});
  if(!file.file_path || file.file_path.includes('..') || !/^[a-zA-Z0-9_/.\-]+$/.test(file.file_path))throw Error('Некоректний шлях фото');
  let response;try{response=await fetch('https://api.telegram.org/file/bot'+token+'/'+file.file_path,{signal:AbortSignal.timeout(15000),redirect:'error'});}catch{throw Error('Не вдалося завантажити фото');}
  if(!response.ok)throw Error('Помилка завантаження фото');
  const reader=response.body.getReader();const chunks=[];let size=0;
  try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>10*1024*1024)throw Error('Фото завелике');chunks.push(Buffer.from(value));}}finally{await reader.cancel().catch(()=>{});}
  const bytes=Buffer.concat(chunks);if(bytes[0]!==255||bytes[1]!==216||bytes[2]!==255)throw Error('Непідтримуваний формат фото');
  const name=String(message.id)+'-'+String(message.revision)+'-'+index+'.jpg';await writeFile(join(dir,name),bytes);
  photo.localPath='/media/'+name;
  // JSON persistence does not preserve shared object references.
  const block=message.blocks?.filter(b=>b.type==='photo')[index];if(block)block.photo.localPath=photo.localPath;
 }
}
let busy=false;
async function poll() {
  if(busy)return;busy=true;
  try {
    await syncDatabase();if(state.paused)return;
    const updates=await telegram('getUpdates',{offset:state.offset,timeout:0,limit:100,allowed_updates:['channel_post','edited_channel_post']});
    // Keep recoverable source data before acknowledging Telegram delivery.
    // Local ignored storage only; never send raw payloads to the browser or logs.
    for (const update of updates) {
      const message=update.channel_post||update.edited_channel_post;
      if(message?.chat?.id===CHANNEL_ID && Number.isSafeInteger(update.update_id)) {
        await writeFile(join(dir,'update-'+update.update_id+'.json'),JSON.stringify(update),{mode:0o600});
      }
    }
    const next=applyUpdates(state,updates);await cachePhotos(next);await persist(next);await syncDatabase();lastError=null;
  } catch(e) {lastError=e.message;} finally {busy=false;}
}
const server=createServer(async(req,res)=>{
  const host=req.headers.host;
  if(host!=='127.0.0.1:3234'&&host!=='localhost:3234'){res.writeHead(403);res.end();return;}
  res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self'; frame-ancestors 'none'; base-uri 'none'");
  const url=new URL(req.url,'http://127.0.0.1:3234');
  if(req.method==='GET'&&url.pathname==='/news'){
    const rows=(await asActor(db,STUDENT,'aal1',tx=>tx.query('select * from public.news_posts order by published_at desc'))).rows;
    res.setHeader('Content-Type','application/json');res.end(JSON.stringify(rows));return;
  }
  if(req.method==='POST'&&url.pathname==='/database-api'){
    if(!['http://127.0.0.1:3234','http://localhost:3234'].includes(req.headers.origin)){res.writeHead(403);res.end();return;}
    try{
      let raw='';for await(const chunk of req){raw+=chunk;if(raw.length>4096)throw Error('Request too large');}
      const input=JSON.parse(raw);
      // Explicit synthetic role simulation is local-only. No production identity is accepted here.
      const actor=input.role==='admin'?ADMIN:input.role==='head'?HEAD:STUDENT;
      const aal=input.role==='admin-no-mfa'?'aal1':'aal2';
      const actorId=input.role==='admin-no-mfa'?ADMIN:actor;
      const data=await asActor(db,actorId,aal,async tx=>{
        if(input.action==='capability')return (await tx.query('select public.xelay_is_platform_news_admin() as ok')).rows[0].ok;
        if(input.action==='source')return (await tx.query('select mode,paused,last_import_at from public.telegram_news_sources')).rows[0]||null;
        if(input.action==='queue')return (await tx.query("select source_key,state,payload from public.telegram_news_imports where state in ('pending','conflict') limit 30")).rows;
        if(input.action==='configure'){await tx.query('select public.xelay_telegram_news_configure($1,$2)',[input.mode,input.paused]);return null;}
        if(input.action==='approve')return (await tx.query('select public.xelay_telegram_news_approve($1) as id',[input.key])).rows[0].id;
        throw Error('Unknown action');
      });res.setHeader('Content-Type','application/json');res.end(JSON.stringify({data,error:null}));
    }catch{res.setHeader('Content-Type','application/json');res.writeHead(403);res.end(JSON.stringify({data:null,error:{message:'Access denied or invalid operation'}}));}return;
  }
  if(req.method==='GET'&&/^\/db-media\/telegram\/\d+\/\d+-\d+\.jpg$/.test(url.pathname)){
    const path=url.pathname.slice('/db-media/'.length);
    const permitted=await asActor(db,STUDENT,'aal1',tx=>tx.query('select id from public.news_posts where telegram_blocks @> $1::jsonb limit 1',[JSON.stringify([{type:'photo',path}])]));
    if(!permitted.rows.length){res.writeHead(403);res.end();return;}
    try{const parts=path.split('/');res.setHeader('Content-Type','image/jpeg');res.end(await readFile(join(dir,parts[1]+'-'+parts[2])));}catch{res.writeHead(404);res.end();}return;
  }
  if(req.method==='GET'&&url.pathname==='/state'){
    res.setHeader('Content-Type','application/json');res.end(JSON.stringify({...publicState(state),error:lastError,localOnly:true,channel:'@xelayknu'}));return;
  }
  if(req.method==='POST'&&url.pathname==='/settings'){
    if(!['http://127.0.0.1:3234','http://localhost:3234'].includes(req.headers.origin)||busy){res.writeHead(busy?409:403);res.end();return;}
    try {let body='';for await(const chunk of req){body+=chunk;if(body.length>1024)throw Error();}
      const input=JSON.parse(body);if(!MODES.includes(input.mode)||typeof input.paused!=='boolean')throw Error();
      busy=true;try{await configure(db,input.mode,input.paused);await persist({...state,mode:input.mode,paused:input.paused});}finally{busy=false;}
      res.writeHead(204);res.end();
    }catch{res.writeHead(400);res.end();}return;
  }
if(req.method==='GET' && /^\/media\/\d+-\d+(?:-\d+)?\.jpg$/.test(url.pathname)){
 try{res.setHeader('Content-Type','image/jpeg');res.end(await readFile(join(dir,url.pathname.split('/').pop())));}catch{res.writeHead(404);res.end();}return;
}
  const files={'/':['preview.html','text/html; charset=utf-8'],'/preview.js':['preview.js','application/javascript'],'/preview.css':['preview.css','text/css'],'/news-preview':['database-preview.html','text/html; charset=utf-8']};
  if(req.method==='GET'&&url.pathname==='/db-preview.js'){res.setHeader('Content-Type','application/javascript');res.end(await readFile(join(dir,'db-preview.js')));return;}
  const entry=files[url.pathname];if(req.method!=='GET'||!entry){res.writeHead(404);res.end();return;}
  res.setHeader('Content-Type',entry[1]);res.end(await readFile(new URL(entry[0],import.meta.url)));
});
server.listen(3234,'127.0.0.1',()=>console.log('Telegram news local preview: http://127.0.0.1:3234 (no production publishing)'));
try {
  const me=await telegram('getMe');const member=await telegram('getChatMember',{chat_id:CHANNEL_ID,user_id:me.id});
  if(!['administrator','creator'].includes(member.status))throw Error('Бот не є адміністратором каналу');
  const hook=await telegram('getWebhookInfo');if(hook.url)throw Error('Для бота вже налаштовано webhook. Локальний прийом зупинено.');
  const saved=[];for(const name of await readdir(dir))if(/^update-\d+\.json$/.test(name))saved.push(JSON.parse(await readFile(join(dir,name),'utf8')));
  saved.sort((a,b)=>a.update_id-b.update_id);
  const replayed=applyUpdates(state,saved);await cachePhotos(replayed);await persist(replayed);await syncDatabase();
  await poll();var timer=setInterval(poll,5000);
}catch(e){lastError=e.message;}
for(const signal of ['SIGINT','SIGTERM'])process.on(signal,async()=>{clearInterval(timer);server.close();await cleanup();process.exit(0);});
