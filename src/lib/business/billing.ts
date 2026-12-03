import {supabase} from '../supabase'
import type {CheckoutResponse} from '../billing'

export const BUSINESS_PAYMENT_TERMS='business-2026-12-02'
export type BusinessPaymentKind='plan'|'promotion'|'commission'
export interface BusinessPayment {reference:string;kind:BusinessPaymentKind;amountMinor:number;status:'pending'|'paid'|'review'|'refunded'|'voided'|'expired';mode:'test'|'live';providerStatus:string|null}
export async function businessBillingRequest<T>(userId:string,body:Record<string,unknown>):Promise<T>{
 const {data:{session}}=await supabase.auth.getSession()
 if(!session||session.user.id!==userId)throw Error('Акаунт змінився. Увійдіть повторно.')
 const response=await fetch('/api/billing/business',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+session.access_token},body:JSON.stringify(body),signal:AbortSignal.timeout(20000)})
 const value=await response.json()
 const {data:{session:current}}=await supabase.auth.getSession()
 if(current?.user.id!==userId)throw Error('Акаунт змінився. Оновіть сторінку.')
 if(!response.ok)throw Error(typeof value.error==='string'?value.error:'Не вдалося перевірити оплату. Спробуйте ще раз.')
 return value as T
}
export function createBusinessCheckout(userId:string,orderId:string,kind:BusinessPaymentKind){return businessBillingRequest<CheckoutResponse&{orderReference:string}>(userId,{action:'checkout',orderId,kind,acceptedTerms:true,termsVersion:BUSINESS_PAYMENT_TERMS,recurring:false})}
export function checkBusinessPayment(userId:string,reference:string){return businessBillingRequest<{order:BusinessPayment;checked:boolean;retryAfter:number}>(userId,{action:'status',reference})}
