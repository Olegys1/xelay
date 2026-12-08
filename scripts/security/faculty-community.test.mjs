import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { createFixture } from './fixture.mjs'
const sql = name => readFile(new URL(`../../supabase/migrations/${name}`, import.meta.url), 'utf8')
const first = r => r.rows[0]?.value
const deny = p => assert.rejects(p, e => e.code === '42501')
test('community scopes, management, moderation and retry safety', async t => {
 const f = await createFixture({ through:'202610030016' }); const { db, asUser } = f
 const ids = Object.fromEntries(['admin','faculty','university','student','other','foreign','teacher'].map(k=>[k,randomUUID()]))
 const u=randomUUID(), u2=randomUUID(), a=randomUUID(), b=randomUUID(), c=randomUUID(); let branch, global, post
 const call=(id,action,payload,request=randomUUID(),aal='aal1')=>asUser(id,'select xelay_community_mutate($1,$2::jsonb,$3,$4) value',[action,JSON.stringify(payload),request,id],{aal})
 const work=(id,university=u,aal='aal1')=>asUser(id,'select xelay_community_workspace($1) value',[university],{aal})
 try {
  await db.exec("alter table profiles add column account_type text not null default 'student'")
  await db.exec(await sql('20261208141752_admin_mfa_server_enforcement.sql'))
  await db.exec(await sql('20261208210241_faculty_community.sql'))
  await db.query("insert into universities(id,name,slug) values($1,'University A',$1::uuid::text),($2,'University B',$2::uuid::text)",[u,u2])
  await db.query("insert into academic_units(id,university_id,name,slug,unit_type) values($1,$3,'Faculty A',$1::uuid::text,'faculty'),($2,$3,'Faculty B',$2::uuid::text,'faculty')",[a,b,u])
  await db.query("insert into academic_units(id,university_id,name,slug,unit_type) values($1,$2,'Foreign faculty','foreign','faculty')",[c,u2])
  const specialties={};for (const unit of [a,b,c]) {const spec=randomUUID();specialties[unit]=spec;await db.query("insert into academic_specialties(id,university_id,academic_unit_id,code,specialty_name,name) values($1,$2,$3,'QA','Synthetic specialty','Synthetic program')",[spec,unit===c?u2:u,unit])}
  for (const [name,id] of Object.entries(ids)) {const unit=name==='foreign'?c:name==='other'?b:a;await f.seedUser(id,{university_id:name==='foreign'?u2:u,academic_unit_id:unit,specialty_id:specialties[unit],account_type:name==='teacher'?'teacher':'student'})}
  await db.query("insert into user_roles(user_id,role) values($1,'ADMIN')",[ids.admin])
  await db.query("insert into auth.mfa_factors(user_id,status) values($1,'verified')",[ids.admin])
  await t.test('only MFA admin can appoint leaders; scopes match profile and existing roles stay constrained', async()=>{
   const username=first(await db.query('select username value from profiles where id=$1',[ids.faculty]))
   await deny(call(ids.student,'grant_role',{university_id:u,academic_unit_id:a,username}))
   await deny(call(ids.admin,'grant_role',{university_id:u,academic_unit_id:a,username}))
   await call(ids.admin,'grant_role',{university_id:u,academic_unit_id:a,username},randomUUID(),'aal2')
   const uniUsername=first(await db.query('select username value from profiles where id=$1',[ids.university]))
   await call(ids.admin,'grant_role',{university_id:u,username:uniUsername},randomUUID(),'aal2')
   await assert.rejects(db.query("insert into user_roles(user_id,role) values($1,'FACULTY_PARLIAMENT_HEAD')",[ids.foreign]),e=>e.code==='23514')
   await assert.rejects(db.query("insert into user_roles(user_id,role,university_id) values($1,'ADMIN',$2)",[ids.foreign,u]),e=>e.code==='23514')
  })
  await t.test('faculty head cannot edit other faculties or general topics; SPU covers own university only',async()=>{
   branch=first(await call(ids.faculty,'create_branch',{university_id:u,academic_unit_id:a,title:'Faculty discussions'})).id
   await deny(call(ids.faculty,'create_branch',{university_id:u,academic_unit_id:b,title:'Foreign faculty'}))
   await deny(call(ids.faculty,'create_branch',{university_id:u,title:'General topic'}))
   global=first(await call(ids.university,'create_branch',{university_id:u,title:'University initiatives'})).id
   await deny(call(ids.university,'create_branch',{university_id:u2,title:'Foreign university'}))
   await call(ids.university,'update_branch',{id:branch,version:1,pinned:true})
   await assert.rejects(call(ids.faculty,'update_branch',{id:branch,version:1,pinned:false}),/COMMUNITY_CHANGED/)
  })
  await t.test('all read, only own faculty students write; own university students write general topics',async()=>{
   const request=randomUUID(),payload={branch_id:branch,title:'A genuine question',body:'A useful discussion'}
   post=first(await call(ids.student,'create_post',payload,request)).id
   assert.equal(first(await call(ids.student,'create_post',payload,request)).id,post)
   assert.equal(first(await db.query('select count(*)::int value from community_private.posts')),1)
   for(const who of [ids.other,ids.foreign,ids.teacher]) await deny(call(who,'reply',{post_id:post,body:'Not allowed'}))
   await call(ids.other,'create_post',{branch_id:global,title:'General topic reply',body:'Everyone in university'})
   await deny(call(ids.foreign,'create_post',{branch_id:global,title:'Outside university',body:'No access'}))
   assert.equal(first(await work(ids.foreign)).posts.length,2)
   assert.equal(first(await asUser(null,'select xelay_community_workspace($1) value',[u],{role:'anon'})).posts.length,2)
   await deny(asUser(ids.student,'select * from community_private.posts'))
   await deny(call(ids.student,'update_branch',{id:branch,version:2,title:'Hijack'}))
   await deny(asUser(ids.student,'select xelay_community_mutate($1,$2::jsonb,$3,$4)',['reply',JSON.stringify({post_id:post,body:'impersonation'}),randomUUID(),ids.faculty]))
  })
  await t.test('forum reactions, view deduplication, nested replies and linked branches',async()=>{
   await db.exec('delete from community_private.audit');
   const thread=async()=>first(await asUser(ids.student,'select xelay_community_thread($1) value',[post]));
   await call(ids.student,'react',{post_id:post,emoji:'like'});
   await call(ids.student,'react',{post_id:post,emoji:'like'});
   assert.equal((await thread()).post.reactions.like,1);
   await call(ids.student,'react',{post_id:post,emoji:'heart'});
   assert.equal((await thread()).post.reactions.like,undefined);
   assert.equal((await thread()).post.reactions.heart,1);
   await deny(call(ids.other,'react',{post_id:post,emoji:'like'}));
   await call(ids.student,'view',{post_id:post});await call(ids.student,'view',{post_id:post});
   assert.equal((await thread()).post.view_count,1);
   const parent=first(await call(ids.student,'reply',{post_id:post,body:'Parent answer'})).id;
   const child=first(await call(ids.student,'reply',{post_id:post,parent_id:parent,body:'Nested answer'})).id;
   assert.equal((await thread()).replies.find(r=>r.id===child).parent_id,parent);
   await assert.rejects(call(ids.student,'reply',{post_id:post,parent_id:randomUUID(),body:'Forged parent'}),/COMMUNITY_INVALID_PARENT/);
   const fork=first(await call(ids.student,'create_post',{branch_id:branch,title:'Parallel question',body:'New direction',kind:'question',source_post_id:post,source_reply_id:parent})).id;
   assert.ok((await thread()).related.some(r=>r.id===fork));
   await assert.rejects(call(ids.other,'create_post',{branch_id:global,title:'Forbidden fork',body:'Wrong branch',source_post_id:post}),/COMMUNITY_NOT_FOUND/);
   await call(ids.student,'save',{post_id:post,enabled:true});
   const saved=first(await asUser(ids.student,"select xelay_community_workspace($1,null,0,'saved') value",[u]));
   assert.deepEqual(saved.posts.map(p=>p.id),[post]);
   const others=first(await asUser(ids.other,"select xelay_community_workspace($1,null,0,'saved') value",[u]));assert.equal(others.posts.length,0);
   await call(ids.student,'follow',{branch_id:branch,enabled:true});assert.equal(first(await work(ids.student)).branches.find(b=>b.id===branch).followed,true);
   const search=first(await asUser(ids.student,"select xelay_community_workspace($1,null,0,'unanswered','Parallel') value",[u]));assert.equal(search.posts[0].id,fork);
   await db.exec('delete from community_private.audit');
  });
  await t.test('proposals are private, scoped and reviewed exactly once',async()=>{
   const proposal=first(await call(ids.student,'propose_branch',{university_id:u,academic_unit_id:a,title:'Student wellbeing',description:'A place to discuss student wellbeing'})).id;
   const uniProposal=first(await call(ids.student,'propose_branch',{university_id:u,title:'University wellbeing',description:'Discuss support across university'})).id;
   await deny(call(ids.student,'propose_branch',{university_id:u,academic_unit_id:b,title:'Wrong scope',description:'Should not work'}));
   await deny(call(ids.foreign,'propose_branch',{university_id:u,title:'Wrong university',description:'Should not work'}));
   assert.equal(first(await work(ids.other)).proposals.length,0);
   assert.equal(first(await work(ids.faculty)).proposals.length,1);
   assert.equal(first(await work(ids.university)).proposals.length,2);
   await deny(call(ids.faculty,'review_proposal',{id:uniProposal,version:1,approve:true}));
   await deny(call(ids.student,'review_proposal',{id:proposal,version:1,approve:true}));
   const req=randomUUID();await call(ids.faculty,'review_proposal',{id:proposal,version:1,approve:true},req);await call(ids.faculty,'review_proposal',{id:proposal,version:1,approve:true},req);
   const own=first(await work(ids.student)).proposals.find(p=>p.id===proposal);assert.equal(own.status,'approved');assert.ok(own.branch_id);
   assert.equal(first(await db.query('select count(*)::int value from community_private.branches where id=$1',[own.branch_id])),1);
   await assert.rejects(call(ids.faculty,'review_proposal',{id:proposal,version:1,approve:true}),/COMMUNITY_CHANGED/);
   await call(ids.university,'review_proposal',{id:uniProposal,version:1,approve:false,reason:'Already covered by existing theme'});
   assert.equal(first(await work(ids.student)).proposals.find(p=>p.id===uniProposal).status,'rejected');
  });
  await t.test('archive and locked threads reject replies; moderation and reports stay scoped',async()=>{
   await call(ids.faculty,'moderate_post',{post_id:post,version:1,locked:true,reason:'Discussion completed'})
   await deny(call(ids.student,'reply',{post_id:post,body:'Closed'}))
   await call(ids.faculty,'moderate_post',{post_id:post,version:2,locked:false,reason:'Discussion reopened'})
   await call(ids.student,'reply',{post_id:post,body:'Student answer'})
   await call(ids.foreign,'report',{post_id:post,reason:'Please review this post'})
   assert.equal(first(await work(ids.other)).reports.length,0)
   const report=first(await work(ids.faculty)).reports[0]
   await deny(call(ids.other,'resolve_report',{id:report.id,reason:'Unauthorized resolution'}))
   await call(ids.faculty,'resolve_report',{id:report.id,reason:'Reviewed and resolved'})
   await call(ids.faculty,'update_branch',{id:branch,version:2,archived:true})
   await deny(call(ids.student,'reply',{post_id:post,body:'Archived'}))
   assert.equal(first(await work(ids.student)).branches.find(x=>x.id===branch).can_write,false)
   await call(ids.faculty,'moderate_post',{post_id:post,version:3,hidden:true,reason:'Moderator review'})
   assert.equal(first(await work(ids.student)).posts.some(x=>x.id===post),false)
   await deny(asUser(ids.student,'select xelay_community_thread($1)',[post]))
  })
  await t.test('role revocation applies immediately and never grants a platform admin role',async()=>{
   const leader=first(await work(ids.admin,u,'aal2')).leaders.find(x=>x.user_id===ids.faculty)
   await call(ids.admin,'revoke_role',{id:leader.id},randomUUID(),'aal2')
   await deny(call(ids.faculty,'update_branch',{id:branch,version:3,archived:false}))
   assert.equal(first(await asUser(ids.university,'select xelay_is_platform_admin() value',[],{aal:'aal2'})),false)
  })
 } finally { await f.close() }
})
