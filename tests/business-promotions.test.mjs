import test from 'node:test'
import assert from 'node:assert/strict'
import { teacherModuleLoader } from './helpers/loadTeacherModule.mjs'
const load=teacherModuleLoader({crypto:globalThis.crypto,structuredClone})
const {createLocalPromotionRepository,readLocalPromotionStore,campaignStatus,selectPromotionSlots,recordLocalPromotionEvent,promotionMetrics,promotionEstimate,rankPromotedTargets,promotionLastBump,promotionHasPlacement,closeLocalHighlights}=load('src/lib/business/promotions.ts')
function fixture(){const map=new Map();let now=Date.parse('2026-12-02T12:00:00Z'),seq=0;const storage={getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v)};return {storage,clock:()=>now,advance:n=>now+=n,repo:owner=>createLocalPromotionRepository(storage,owner,()=>now,()=>`campaign-${++seq}`)}}
function target(owner='org-a',id='offer-a',category='job'){return{id,ownerId:owner,kind:'company',category,title:'Аналітик',byline:'Демо компанія',description:'Студентська вакансія',verified:true,published:true,closesAt:'2027-02-01T12:00:00Z',createdAt:'2026-12-01T12:00:00Z'}}
function activate(f,t,product='top'){const r=f.repo(t.ownerId);let c=r.create(t,product,new Date(f.clock()).toISOString(),crypto.randomUUID());c=r.change(c.id,c.revision,'submit',t);return r.change(c.id,c.revision,'activate_demo',t)}

test('highlight lasts until closing, coexists with top, and survives reload and pause',()=>{
 const f=fixture(),t={...target(),closesAt:null},r=f.repo(t.ownerId)
 let c=activate(f,t,'highlight');assert.equal(c.endsAt,null);assert.equal(c.estimateMinor,4900)
 activate(f,t,'top')
 assert.throws(()=>activate(f,t,'highlight'))
 f.advance(366*86400000)
 assert.equal(campaignStatus(c,t,f.clock()),'active')
 assert.equal(promotionHasPlacement(c,'top',f.clock()),false)
 assert.equal(promotionHasPlacement(c,'highlight',f.clock()),true)
 c=r.change(c.id,c.revision,'pause',t);assert.equal(campaignStatus(c,t,f.clock()),'paused')
 c=r.change(c.id,c.revision,'resume',t);assert.equal(c.endsAt,null)
 assert.equal(r.load().campaigns.find(x=>x.id===c.id).endsAt,null)
 closeLocalHighlights(f.storage,[t.id],f.clock())
 c=r.load().campaigns.find(x=>x.id===c.id)
 assert.equal(campaignStatus(c,t,f.clock()),'cancelled')
 assert.throws(()=>r.change(c.id,c.revision,'resume',t))
})

test('only verified published owned proposals qualify; exact bounds and owner isolation',()=>{const f=fixture(),r=f.repo('org-a'),t=target();for(const bad of [{...t,verified:false},{...t,published:false},{...t,ownerId:'org-b'},{...t,closesAt:'2026-12-03T12:00:00Z'}])assert.throws(()=>r.create(bad,'top',new Date(f.clock()).toISOString(),'x'));const c=activate(f,t);assert.equal(f.repo('org-b').load().campaigns.length,0);assert.throws(()=>f.repo('org-b').change(c.id,c.revision,'pause',t))})
test('draft and quote never create live or paid access; demo start is explicit and agreed prices are consistent',()=>{const f=fixture(),t=target(),r=f.repo(t.ownerId);let c=r.create(t,'top',new Date(f.clock()).toISOString(),'req');assert.equal(c.status,'draft');assert.equal(c.demoActivatedAt,null);c=r.change(c.id,c.revision,'submit',t);assert.equal(c.status,'awaiting_payment');assert.equal(selectPromotionSlots([c],[t],'top','job',f.clock(),'student').length,0);assert.equal(promotionEstimate('tutor','top'),6900);assert.equal(promotionEstimate('company','showcase'),11900);assert.equal(promotionEstimate('company','top'),6900)})
test('idempotent create, duplicate interval and stale update cannot issue multiple campaigns',()=>{const f=fixture(),t=target(),r=f.repo(t.ownerId),at=new Date(f.clock()).toISOString();const c=r.create(t,'top',at,'req');assert.equal(r.create(t,'top',at,'req').id,c.id);assert.throws(()=>r.create(t,'bump',at,'req'));assert.throws(()=>r.create(t,'top',at,'second'));const next=r.change(c.id,c.revision,'submit',t);assert.throws(()=>r.change(c.id,c.revision,'activate_demo',t));assert.equal(next.revision,2)})
test('activation gets a full period, schedule is respected, pause never extends expiry and expired campaigns cannot resume',()=>{const f=fixture(),t=target(),r=f.repo(t.ownerId);let c=r.create(t,'top',new Date(f.clock()+86400000).toISOString(),'req');c=r.change(c.id,c.revision,'submit',t);c=r.change(c.id,c.revision,'activate_demo',t);assert.equal(campaignStatus(c,t,f.clock()),'scheduled');f.advance(86400000);assert.equal(campaignStatus(c,t,f.clock()),'active');const end=c.endsAt;c=r.change(c.id,c.revision,'pause',t);assert.equal(campaignStatus(c,t,f.clock()),'paused');f.advance(3000);c=r.change(c.id,c.revision,'resume',t);assert.equal(c.endsAt,end);f.advance(7*86400000);assert.equal(campaignStatus(c,t,f.clock()),'expired');assert.throws(()=>r.change(c.id,c.revision,'resume',t))})
test('late activation revalidates deadline and starts full purchased period only then',()=>{const f=fixture(),t=target(),r=f.repo(t.ownerId);let c=r.create(t,'top',new Date(f.clock()).toISOString(),'req');c=r.change(c.id,c.revision,'submit',t);f.advance(3600000);assert.throws(()=>r.change(c.id,c.revision,'activate_demo',{...t,closesAt:'2026-12-09T12:30:00Z'}));c=r.change(c.id,c.revision,'activate_demo',t);assert.equal(Date.parse(c.startsAt),f.clock());assert.equal(Date.parse(c.endsAt)-Date.parse(c.startsAt),7*86400000)})
test('rotation respects matching filtered targets, owner diversity, closed proposals and reload stability',()=>{const f=fixture(),a=target(),b=target('org-b','b'),c=target('org-a','c'),d=target('school','d','course');const campaigns=[activate(f,a),activate(f,b),activate(f,c),activate(f,d)];const first=selectPromotionSlots(campaigns,[a,b,c,d],'top','job',f.clock(),'student');assert.equal(first.length,2);assert.equal(new Set(first.map(x=>x.ownerId)).size,2);assert.deepEqual(first.map(x=>x.id),selectPromotionSlots(campaigns,[a,b,c,d],'top','job',f.clock(),'student').map(x=>x.id));assert.equal(selectPromotionSlots(campaigns,[d],'top','job',f.clock(),'student').length,0);assert.equal(selectPromotionSlots(campaigns,[{...a,published:false}],'top','job',f.clock(),'student').length,0);assert.ok(selectPromotionSlots(campaigns,[a,b,c,d],'top','job',f.clock(),'org-a').every(x=>x.ownerId!=='org-a'))})
test('daily metrics deduplicate users and preserve across reload, ignore owner and hidden/closed targets',()=>{const f=fixture(),t=target(),c=activate(f,t);assert.equal(recordLocalPromotionEvent(f.storage,c.id,'student','impression',[t],f.clock()),true);assert.equal(recordLocalPromotionEvent(f.storage,c.id,'student','impression',[t],f.clock()),false);assert.equal(recordLocalPromotionEvent(f.storage,c.id,'org-a','impression',[t],f.clock()),false);assert.equal(recordLocalPromotionEvent(f.storage,c.id,'student','click',[],f.clock()),false);assert.equal(recordLocalPromotionEvent(f.storage,c.id,'student','click',[t],f.clock()),true);let metrics=promotionMetrics(readLocalPromotionStore(f.storage).events,c.id);assert.equal(metrics.impressions,1);assert.equal(metrics.clicks,1);assert.equal(metrics.clickRate,100);f.advance(86400000);assert.equal(recordLocalPromotionEvent(f.storage,c.id,'student','impression',[t],f.clock()),true);assert.equal(f.repo(t.ownerId).load().events.length,3)})
test('bump preserves original creation date and newer ordinary items can overtake it',()=>{const f=fixture(),a=target(),b={...target('b','b'),createdAt:'2026-12-02T12:01:00Z'};const c=activate(f,a,'bump');const ranked=rankPromotedTargets([a,b],[c],f.clock());assert.equal(ranked[0].id,'b');assert.equal(a.createdAt,'2026-12-01T12:00:00Z')})

test('weekly package schedules three bumps without duplicate records and blocks overlapping standalone TOP',()=>{
 const f=fixture(),t=target(),c=activate(f,t,'week'),start=f.clock()
 assert.equal(selectPromotionSlots([c],[t],'top','job',f.clock(),'student').length,1)
 assert.equal(promotionLastBump(c,f.clock()),start)
 f.advance(86400000);assert.equal(promotionLastBump(c,f.clock()),null)
 f.advance(86400000);assert.equal(promotionLastBump(c,f.clock()),f.clock())
 assert.throws(()=>f.repo(t.ownerId).create(t,'top',new Date(f.clock()).toISOString(),'overlap'))
 assert.equal(f.repo(t.ownerId).load().campaigns.length,1)
 f.advance(5*86400000);assert.equal(selectPromotionSlots([c],[t],'top','job',f.clock(),'student').length,0)
})
test('monthly package ends showcase after seven days but keeps TOP for thirty; requires full publication window',()=>{
 const f=fixture(),t=target(),c=activate(f,t,'month')
 assert.equal(c.estimateMinor,29900)
 assert.equal(selectPromotionSlots([c],[t],'showcase',null,f.clock(),'student').length,1)
 f.advance(7*86400000);assert.equal(selectPromotionSlots([c],[t],'showcase',null,f.clock(),'student').length,0)
 assert.equal(selectPromotionSlots([c],[t],'top','job',f.clock(),'student').length,1)
 assert.throws(()=>f.repo('other').create({...target('other','short'),closesAt:new Date(f.clock()+5*86400000).toISOString()},'month',new Date(f.clock()).toISOString(),'short'))
 f.advance(23*86400000);assert.equal(selectPromotionSlots([c],[t],'top','job',f.clock(),'student').length,0)
})

test('delayed activation cannot overlap a later already reserved package',()=>{
 const f=fixture(),t=target(),r=f.repo(t.ownerId)
 let first=r.create(t,'week',new Date(f.clock()).toISOString(),'first')
 first=r.change(first.id,first.revision,'submit',t)
 r.create(t,'week',new Date(f.clock()+7*86400000).toISOString(),'second')
 f.advance(3600000)
 assert.throws(()=>r.change(first.id,first.revision,'activate_demo',t),/перетинається/)
 assert.equal(r.load().campaigns.find(c=>c.id===first.id).demoActivatedAt,null)
})
