import {randomUUID} from 'node:crypto'
import {createTestInvoice,checkTestInvoice} from '../server/businessWayForPayTest.mjs'

export async function businessWayForPayLocal({db,persist}){
 await db.exec(`create table if not exists local_fixture.wfp_orders(id uuid primary key,owner_id uuid not null,kind text not null,order_id uuid not null,amount_minor integer not null,reference text unique not null,created_at timestamptz not null default now(),invoice_url text,status text not null default 'pending',provider_status text,last_checked timestamptz,unique(kind,order_id));`)
 const safe=o=>({id:o.id,kind:o.kind,amount_minor:o.amount_minor,invoiceUrl:o.invoice_url,status:o.status,providerStatus:o.provider_status,reference:o.reference,provider:'wayforpay-test'})
 async function settle(o,result){
  await db.exec('begin')
  try{
   if(result.status==='Approved'&&o.status!=='paid'){
    await db.exec("set local role service_role;select set_config('request.jwt.claim.role','service_role',true)")
    if(o.kind==='plan')await db.query("select public.xelay_business_plan_payment($1,$2,$3,$4,'UAH','approved','test')",[o.order_id,'wfp-'+o.id,o.reference,o.amount_minor])
    else await db.query("select public.xelay_business_promotion_payment($1,$2,$3,'test')",[o.order_id,o.reference,o.amount_minor])
    await db.exec('reset role')
   }
   const status=result.status==='Approved'?'paid':['Declined','Expired','Voided'].includes(result.status)?'declined':['Refunded','RefundInProcessing'].includes(result.status)?'review':o.status
   const value=(await db.query('update local_fixture.wfp_orders set status=$2,provider_status=$3 where id=$1 returning *',[o.id,status,result.status])).rows[0]
   await db.exec('commit');await persist();return safe(value)
  }catch(e){await db.exec('rollback');throw e}
 }
 return async(route,actor,body)=>{
  if(route==='wayforpay-orders')return (await db.query('select * from local_fixture.wfp_orders where owner_id=$1 order by created_at desc limit 20',[actor.id])).rows.map(safe)
  if(route==='wayforpay-checkout'){
   if(!['plan','promotion'].includes(body.kind))throw Error('WFP_INVALID_KIND')
   let o=(await db.query('select * from local_fixture.wfp_orders where kind=$1 and order_id=$2 and owner_id=$3',[body.kind,body.id,actor.id])).rows[0]
   if(!o){
    const sql=body.kind==='plan'?"select amount_minor from business_private.plan_orders where id=$1 and owner_id=$2 and status='pending'":"select amount_minor from business_private.promotions where id=$1 and owner_id=$2 and status='awaiting_payment' and mode='test'"
    const source=(await db.query(sql,[body.id,actor.id])).rows[0];if(!source)throw Error('PAYMENT_NOT_PENDING')
    if(body.kind==='plan')await db.query("update business_private.plan_orders set mode='test' where id=$1",[body.id])
    const id=randomUUID();o=(await db.query('insert into local_fixture.wfp_orders(id,owner_id,kind,order_id,amount_minor,reference) values($1,$2,$3,$4,$5,$6) returning *',[id,actor.id,body.kind,body.id,source.amount_minor,'xelay_bizqa_'+id])).rows[0];await persist()
   }
   if(!o.invoice_url&&o.status==='pending'){
    if(new Date(o.created_at).getTime()+3600000<Date.now())throw Error('WFP_INVOICE_EXPIRED')
    const url=await createTestInvoice(o);o=(await db.query('update local_fixture.wfp_orders set invoice_url=$2 where id=$1 returning *',[o.id,url])).rows[0];await persist()
   }
   return safe(o)
  }
  if(route==='wayforpay-check'){
   const o=(await db.query('select * from local_fixture.wfp_orders where id=$1 and owner_id=$2',[body.id,actor.id])).rows[0]
   if(!o)throw Error('WFP_ORDER_NOT_FOUND')
   if(o.status==='paid')return safe(o)
   if(o.last_checked&&new Date(o.last_checked).getTime()+5000>Date.now())return safe(o)
   await db.query('update local_fixture.wfp_orders set last_checked=now() where id=$1',[o.id]);await persist()
   return settle(o,await checkTestInvoice(o))
  }
  throw Error('WFP_ROUTE_NOT_FOUND')
 }
}
