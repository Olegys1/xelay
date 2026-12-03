import {createHash,randomUUID} from 'node:crypto'
import {billingConfiguration,BillingError,signature,signatureMatches,type BillingMode} from './billing.js'
import type {SupabaseClient} from '@supabase/supabase-js'

export const BUSINESS_TERMS='business-2026-12-02'
export const BUSINESS_REFERENCE=/^xelay_biz_[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/
type Config=ReturnType<typeof billingConfiguration>
export type BusinessCheckout={reference:string;owner_id:string;kind:'plan'|'promotion'|'commission';mode:BillingMode;amount_minor:number;created_at:string;expires_at:string;title:string;status:string;provider_status?:string}
export async function businessService(service:SupabaseClient,action:string,user:string|null,data:Record<string,unknown>):Promise<BusinessCheckout|null>{
 const result=await service.rpc('xelay_business_checkout_service',{p_action:action,p_user_id:user,p_data:data})
 if(result.error){const message=result.error.message||'';throw new BillingError(message.includes('FORBIDDEN')?403:409,message.includes('EXPIRED')?'Строк рахунку минув. Перевірте статус попередньої оплати перед новим замовленням.':message.includes('ACTIVE_PLAN')?'У вас уже діє тариф. Перегляньте його строк у кабінеті.':'Замовлення недоступне або його умови змінилися. Оновіть кабінет.')}
 return result.data
}
export function signedBusinessCheckout(order:BusinessCheckout,userId:string,config:Config){
 const date=Math.floor(Date.parse(order.created_at)/1000),lifetime=Math.floor(Date.parse(order.expires_at)/1000)-date
 if(!config.checkoutAvailable||order.owner_id!==userId||order.status!=='pending'||!BUSINESS_REFERENCE.test(order.reference)||order.mode!==config.mode||!Number.isSafeInteger(order.amount_minor)||order.amount_minor<100||!Number.isFinite(date)||lifetime<1||lifetime>3600||Date.parse(order.expires_at)<=Date.now())throw new BillingError(409,'Не вдалося підготувати оплату. Оновіть замовлення.')
 const amount=order.amount_minor/100,name=order.title.replace(/;/g,',').slice(0,160)
 const fields={merchantAccount:config.merchant,merchantAuthType:'SimpleSignature',merchantDomainName:config.domain,orderReference:order.reference,orderDate:date,amount,currency:'UAH',productName:[name],productCount:[1],productPrice:[amount],language:'UA',regularMode:'none',orderLifetime:lifetime,
  serviceUrl:config.origin+'/api/billing/business?action=webhook',returnUrl:config.origin+'/api/billing/business?action=return&orderReference='+encodeURIComponent(order.reference),
  merchantSignature:signature([config.merchant,config.domain,order.reference,date,amount,'UAH',name,1,amount],config.secret)}
 return {action:'https://secure.wayforpay.com/pay',fields}
}
export function verifyBusinessPayment(payload:Record<string,unknown>,config:Config,expected?:string){
 if(!config.callbacksAvailable)throw new BillingError(503,'Перевірка платежів тимчасово недоступна.')
 const keys=['merchantAccount','orderReference','amount','currency','authCode','cardPan','transactionStatus','reasonCode']
 for(const k of keys)if(!['string','number'].includes(typeof payload[k])||String(payload[k]).includes(';')||String(payload[k]).length>250)throw new BillingError(400,'Некоректні дані платежу.')
 const reference=String(payload.orderReference)
 if(payload.merchantAccount!==config.merchant||!BUSINESS_REFERENCE.test(reference)||expected&&reference!==expected)throw new BillingError(403,'Платіж не відповідає замовленню.')
 const digest=signature(keys.map(k=>payload[k] as string|number),config.secret)
 if(!signatureMatches(payload.merchantSignature,digest))throw new BillingError(403,'Некоректний підпис платежу.')
 // Signed not-yet-paid invoice response is not a failed or approved charge.
 if(payload.transactionStatus==='Declined'&&Number(payload.reasonCode)===1151&&payload.amount===''&&payload.currency==='')return {reference,pending:true,amountMinor:0,status:'AwaitingPayment',fingerprint:digest}
 const amount=Number(payload.amount),minor=Math.round(amount*100)
 if(payload.currency!=='UAH'||!Number.isSafeInteger(minor)||minor<1||Math.abs(minor-amount*100)>0.000001||payload.transactionStatus==='Approved'&&Number(payload.reasonCode)!==1100)throw new BillingError(400,'Некоректна сума або статус платежу.')
 return {reference,pending:false,amountMinor:minor,status:String(payload.transactionStatus),fingerprint:createHash('sha256').update(config.mode+';'+reference+';'+digest).digest('hex')}
}
export async function applyBusinessPayment(service:SupabaseClient,payload:Record<string,unknown>,config:Config,expected?:string){
 const v=verifyBusinessPayment(payload,config,expected)
 if(!v.pending)await businessService(service,'event',null,{reference:v.reference,mode:config.mode,amountMinor:v.amountMinor,currency:'UAH',status:v.status,fingerprint:v.fingerprint})
 const time=Math.floor(Date.now()/1000)
 return {orderReference:v.reference,status:'accept',time,signature:signature([v.reference,'accept',time],config.secret)}
}
export async function reconcileBusinessPayment(service:SupabaseClient,userId:string,reference:string,config:Config,transport:typeof fetch=fetch){
 if(!BUSINESS_REFERENCE.test(reference)||!config.callbacksAvailable)throw new BillingError(400,'Оберіть своє замовлення.')
 const data={reference,mode:config.mode},owned=await businessService(service,'owned',userId,data)
 const claim=await businessService(service,'claim',userId,data)
 if(!claim)return {order:publicBusinessOrder(owned!),checked:false,retryAfter:60}
 const response=await transport('https://api.wayforpay.com/api',{method:'POST',headers:{'Content-Type':'application/json'},redirect:'error',signal:AbortSignal.timeout(10000),body:JSON.stringify({transactionType:'CHECK_STATUS',merchantAccount:config.merchant,orderReference:reference,merchantSignature:signature([config.merchant,reference],config.secret),apiVersion:1})})
 if(!response.ok||!response.body)throw new BillingError(502,'WayForPay тимчасово не відповідає. Спробуйте пізніше.')
 const reader=response.body.getReader(),parts:Uint8Array[]=[];let size=0
 while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>32768){await reader.cancel();throw new BillingError(502,'Завелика відповідь платіжного сервісу.')}parts.push(value)}
 const payload=JSON.parse(Buffer.concat(parts).toString('utf8'))
 if(!payload||typeof payload!=='object'||Array.isArray(payload))throw new BillingError(502,'Некоректна відповідь платіжного сервісу.')
 if(Number(payload.reasonCode)===1127&&!payload.merchantSignature){
  // The authenticated, fixed-origin status API reports no transaction. Allow a
  // fresh order only after the original payment window and a settlement grace.
  // Retain the old reference so any late approval is routed to manual review.
  if(owned!.status==='pending'&&Date.parse(owned!.expires_at)+300000<Date.now()){
   const expired=await businessService(service,'event',null,{...data,amountMinor:owned!.amount_minor,currency:'UAH',status:'Expired',fingerprint:'provider-not-found-after-expiry'})
   return {order:publicBusinessOrder(expired!),checked:true,retryAfter:60}
  }
  return {order:publicBusinessOrder(owned!),checked:false,retryAfter:60}
 }
 await applyBusinessPayment(service,payload,config,reference)
 return {order:publicBusinessOrder((await businessService(service,'owned',userId,data))!),checked:true,retryAfter:60}
}
export const publicBusinessOrder=(o:BusinessCheckout)=>({reference:o.reference,kind:o.kind,amountMinor:o.amount_minor,status:o.status,providerStatus:o.provider_status||null,mode:o.mode})
export const businessReference=()=>'xelay_biz_'+randomUUID()
