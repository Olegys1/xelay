import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openLocalDatabase,asActor,configure,ingest,ADMIN,STUDENT,HEAD} from '../telegram-news/database.mjs';
const denied=p=>assert.rejects(p,e=>e.code==='42501');
const post={key:'-1003902949000:77',changedAt:1000,title:'Test news',body:'First body',sourceUrl:'https://t.me/xelayknu/77',messages:{77:{id:77,blocks:[{type:'text',text:'First body'}]}}};
test('Telegram database: admin MFA, publication, repeat, edit, comments, pause and manual conflict',async t=>{
 const db=await openLocalDatabase();t.after(()=>db.close());
 for(const [id,aal] of [[STUDENT,'aal2'],[HEAD,'aal2'],[ADMIN,'aal1']])await denied(asActor(db,id,aal,tx=>tx.query("select public.xelay_telegram_news_configure('automatic',false)")));
 await configure(db,'automatic',false);
 await denied(asActor(db,ADMIN,'aal2',tx=>tx.query("select public.xelay_telegram_news_ingest(-1003902949000,'fake',1,'{}')")));
 const first=await ingest(db,post);assert.equal(first.state,'published');
 await db.query('insert into public.news_comments(post_id,body) values($1,$2)',[first.post_id,'Comment']);
 const repeat=await ingest(db,post);assert.equal(repeat.duplicate,true);assert.equal(repeat.post_id,first.post_id);
 const updated=await ingest(db,{...post,changedAt:2000,body:'Second body'});assert.equal(updated.post_id,first.post_id);
 const rows=(await asActor(db,STUDENT,'aal1',tx=>tx.query('select * from public.news_posts'))).rows;
 assert.equal(rows.length,1);assert.equal(rows[0].body,'Second body');assert.equal(rows[0].university_id,null);
 assert.equal((await db.query('select count(*)::int as n from public.news_comments')).rows[0].n,1);
 assert.equal((await asActor(db,HEAD,'aal2',tx=>tx.query('select * from public.telegram_news_sources'))).rows.length,0);
 await configure(db,'automatic',true);assert.equal((await ingest(db,{...post,changedAt:3000})).state,'paused');
 await configure(db,'automatic',false);
 await asActor(db,ADMIN,'aal2',tx=>tx.query('update public.news_posts set body=$1 where id=$2',['Manual',first.post_id]));
 assert.equal((await ingest(db,{...post,changedAt:4000})).state,'conflict');
 assert.equal((await db.query('select body from public.news_posts')).rows[0].body,'Manual');
});
test('review approval and pending edits retain published baseline; private media obeys news visibility',async t=>{
 const db=await openLocalDatabase();t.after(()=>db.close());await configure(db,'review',false);
 const rich={...post,messages:{77:{id:77,blocks:[{type:'text',text:post.body},{type:'photo',photo:{localPath:'/media/77-100-0.jpg'}}]}}};
 assert.equal((await ingest(db,rich)).state,'pending');
 assert.equal((await asActor(db,STUDENT,'aal1',tx=>tx.query('select * from public.news_posts'))).rows.length,0);
 await denied(asActor(db,HEAD,'aal2',tx=>tx.query('select public.xelay_telegram_news_approve($1)',[post.key])));
 const approved=await asActor(db,ADMIN,'aal2',tx=>tx.query('select public.xelay_telegram_news_approve($1) as id',[post.key]));const id=approved.rows[0].id;
 await db.query("insert into storage.objects values('xelay-telegram-news-media','telegram/77/100-0.jpg')");
 assert.equal((await asActor(db,STUDENT,'aal1',tx=>tx.query('select * from storage.objects'))).rows.length,1);
 assert.equal((await ingest(db,{...rich,changedAt:2000,body:'Edit one'})).state,'pending');
 assert.equal((await ingest(db,{...rich,changedAt:3000,body:'Edit two'})).state,'pending');
 await asActor(db,ADMIN,'aal2',tx=>tx.query('select public.xelay_telegram_news_approve($1)',[post.key]));
 assert.equal((await db.query('select body from public.news_posts where id=$1',[id])).rows[0].body,'Edit two');
 await asActor(db,ADMIN,'aal2',tx=>tx.query("update public.news_posts set status='archived' where id=$1",[id]));
 assert.equal((await asActor(db,STUDENT,'aal1',tx=>tx.query('select * from storage.objects'))).rows.length,0);
});
test('database survives close/reopen and repeated import keeps identity',async()=>{
 const folder=await mkdtemp(join(tmpdir(),'xelay-telegram-db-'));let db;
 try{db=await openLocalDatabase(join(folder,'db'));await configure(db,'automatic',false);const first=await ingest(db,post);await db.close();db=await openLocalDatabase(join(folder,'db'));const again=await ingest(db,post);assert.equal(again.post_id,first.post_id);assert.equal(again.duplicate,true);assert.equal((await db.query('select count(*)::int as n from public.news_posts')).rows[0].n,1);}finally{await db?.close();await rm(folder,{recursive:true,force:true});}
});
test('durable webhook receive orders edits, rejects client writes and ignores other channels',async t=>{
 const db=await openLocalDatabase();t.after(()=>db.close());await configure(db,'automatic',false);
 const update=(uid,date,text)=>({update_id:uid,edited_channel_post:{chat:{id:-1003902949000,type:'channel'},message_id:90,date:1,edit_date:date,text}});
 const receive=u=>db.transaction(async tx=>{await tx.exec('set local role service_role');return tx.query('select public.xelay_telegram_news_receive($1)',[JSON.stringify(u)]);});
 await denied(asActor(db,ADMIN,'aal2',tx=>tx.query('select public.xelay_telegram_news_receive($1)',[JSON.stringify(update(1,2,'x'))])));
 await receive(update(1,3,'new'));await receive(update(1,3,'new'));await receive(update(0,2,'old'));
 const before=(await db.query('select * from public.telegram_news_messages')).rows;assert.equal(before.length,1);assert.equal(Number(before[0].revision),1);assert.equal(before[0].payload.edited_channel_post.text,'new');
 await receive(update(2,3,'same second edit'));assert.equal(Number((await db.query('select revision from public.telegram_news_messages')).rows[0].revision),2);
 const wrong=update(3,4,'foreign');wrong.edited_channel_post.chat.id=-222;await receive(wrong);assert.equal((await db.query('select count(*)::int as n from public.telegram_news_messages')).rows[0].n,1);
});
