import test from 'node:test'
import assert from 'node:assert/strict'
import { teacherModuleLoader } from './helpers/loadTeacherModule.mjs'
const load = teacherModuleLoader({ structuredClone })
const { businessRecommendation, rankBusinessOpportunities } = load('src/lib/business/recommendations.ts')
const now = Date.parse('2026-12-02T12:00:00Z')
const ctx = { now, directions:['Аналітика'], resume:{seeking:['internship'], skills:['SQL'], city:'Київ',format:'Дистанційно'}, weeklyLessons:[{day:1,start:'10:00',end:'11:20'}] }
const offer = (id, overrides={}) => ({id,companyId:id,kind:'job',title:'Пропозиція',summary:'',description:'',direction:'',city:'',format:'office',createdAt:'2026-11-20T00:00:00Z',...overrides})
test('personal fit outranks a paid bump; reasons do not infer unknown schedules',()=>{
 const relevant=offer('a',{kind:'internship',direction:'Аналітика',description:'Робота із SQL',format:'remote',city:'Київ'})
 const unrelated=offer('b'); const ranked=rankBusinessOpportunities([unrelated,relevant],ctx,new Map([['b',now]]))
 assert.equal(ranked[0].item.id,'a');assert.equal(businessRecommendation(relevant,ctx).scheduleKnown,false)
 assert.ok(!businessRecommendation(relevant,ctx).reasons.some(x=>x.includes('Без збігів')))
})
test('known timetable collisions reduce rank without hiding the offer; unknown stays neutral',()=>{
 const colliding=offer('a',{schedule:'Пн, 10:00–12:00'}),clear=offer('b',{schedule:'Вт, 16:00–18:00'})
 assert.ok(businessRecommendation(clear,ctx).score>businessRecommendation(colliding,ctx).score)
 assert.equal(rankBusinessOpportunities([colliding,clear],ctx).length,2)
 assert.ok(businessRecommendation(colliding,ctx).reasons.some(x=>x.includes('Увага')))
})
test('selection diversifies equally relevant organizations and is deterministic across reload',()=>{
 const items=[offer('a',{companyId:'one'}),offer('b',{companyId:'one'}),offer('c',{companyId:'two'})]
 assert.deepEqual(Array.from(rankBusinessOpportunities(items,ctx),x=>x.item.id),['a','c','b'])
 assert.deepEqual(Array.from(rankBusinessOpportunities([...items].reverse(),ctx),x=>x.item.id),['a','c','b'])
 assert.equal(rankBusinessOpportunities(items,ctx,new Map([['a',now-86400001]]))[0].paidBonus,0)
})
test('verified audience fit raises relevance without hiding unmatched offers',()=>{
 const matching=offer('a',{audienceMatch:true,audience:{programmeId:'actual-programme'}}),other=offer('b',{audienceMatch:false}),neutral=offer('c')
 const ranked=rankBusinessOpportunities([other,neutral,matching],ctx)
 assert.equal(ranked[0].item.id,'a');assert.equal(ranked.length,3)
 assert.equal(businessRecommendation(other,ctx).score,businessRecommendation(neutral,ctx).score)
 assert.ok(businessRecommendation(matching,ctx).reasons.includes('Для твоєї освітньої програми'))
})
