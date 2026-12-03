import type { ListingAnalytics, ListingMetricsCount, OpportunitiesRepository } from '../opportunities/types'

const invalid = (): never => { throw new Error('Не вдалося прочитати статистику публікацій.') }
export function decodeListingAnalytics(value: unknown, companyId: string, days: 7 | 30 | 90): ListingAnalytics {
 if (!value || typeof value !== 'object') return invalid()
 const d=value as Record<string,unknown>
 if(d.companyId!==companyId || d.days!==days || typeof d.generatedAt!=='string' || !Number.isFinite(Date.parse(d.generatedAt)) || !Array.isArray(d.offers)) return invalid()
 const counts=(input:unknown):ListingMetricsCount=>{
  if(!input || typeof input!=='object')return invalid()
  const r=input as Record<string,unknown>
  for(const key of ['impressions','opens','visitors','applications'])if(!Number.isSafeInteger(r[key]) || Number(r[key])<0)return invalid()
  return {impressions:r.impressions as number,opens:r.opens as number,visitors:r.visitors as number,applications:r.applications as number}
 }
 return {companyId,days,generatedAt:d.generatedAt,totals:counts(d.totals),offers:d.offers.map(input=>{
  const r=input as Record<string,unknown>;if(!r || typeof r.opportunityId!=='string')return invalid()
  return {...counts(r),opportunityId:r.opportunityId}
 })}
}

// Dedupe is an optimization only. Server independently enforces actor/day/offer/type uniqueness.
const records=new Map<string,{at:number;requestId:string;promise?:Promise<void>;done?:boolean}>()
export async function recordServerListingEvent(repository:OpportunitiesRepository,actorId:string,opportunityId:string,type:'impression'|'open') {
 if(!repository.recordListingEvent)return
 const day=new Date().toLocaleDateString('en-CA',{timeZone:'Europe/Kyiv'}),key=[actorId,day,opportunityId,type].join(':')
 for(const [old,item] of records)if(Date.now()-item.at>86400000)records.delete(old)
 if(records.size>2000)records.delete(records.keys().next().value!)
 const item=records.get(key)||{at:Date.now(),requestId:crypto.randomUUID()}
 if(item.done)return
 if(item.promise)return item.promise
 records.set(key,item)
 item.promise=repository.recordListingEvent(opportunityId,type,item.requestId).then(()=>{item.done=true}).catch(()=>{
  // Analytics failures never block opening an offer or sending an application.
 }).finally(()=>{item.promise=undefined})
 return item.promise
}
