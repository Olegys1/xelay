import {authenticateRequest,billingConfiguration,BillingError,enforceSameOrigin,privateResponse,requestBody,sendError,serverSupabase} from '../../server/billing.js'
import {applyBusinessPayment,businessReference,businessService,BUSINESS_REFERENCE,BUSINESS_TERMS,publicBusinessOrder,reconcileBusinessPayment,signedBusinessCheckout} from '../../server/businessBilling.js'
import {legalMerchant} from '../../src/lib/legal.js'
export default async function handler(req:any,res:any){
 privateResponse(res)
 if(req.query?.action==='return'&&['GET','POST'].includes(req.method)){
  const reference=String(req.query?.orderReference||'')
  res.setHeader('Referrer-Policy','no-referrer')
  res.setHeader('Location','/business'+(BUSINESS_REFERENCE.test(reference)?'?payment=return&orderReference='+encodeURIComponent(reference):''))
  return res.status(303).end()
 }
 if(req.method!=='POST'){res.setHeader('Allow','POST');return res.status(405).json({error:'Метод не підтримується.'})}
 try{
  const config=billingConfiguration(),body=requestBody(req)
  if(req.query?.action==='webhook')return res.status(200).json(await applyBusinessPayment(serverSupabase(),body,config))
  enforceSameOrigin(req);const auth=(await authenticateRequest(req))!
  if(body.action==='list'){
   const result=await auth.service.rpc('xelay_business_checkout_service',{p_action:'list',p_user_id:auth.user.id,p_data:{}})
   if(result.error)throw new BillingError(503,'Не вдалося оновити платежі.')
   return res.status(200).json({orders:(result.data||[]).map(publicBusinessOrder),available:config.checkoutAvailable&&legalMerchant.ready,mode:config.mode})
  }
  if(body.action==='status')return res.status(200).json(await reconcileBusinessPayment(auth.service,auth.user.id,String(body.reference||''),config))
  if(body.action!=='checkout'||!['plan','promotion','commission'].includes(body.kind)||typeof body.orderId!=='string'||!/^[a-f0-9-]{36}$/i.test(body.orderId))throw new BillingError(400,'Оберіть замовлення у своєму кабінеті.')
  if(!config.checkoutAvailable||!legalMerchant.ready)throw new BillingError(503,'Оплата зараз недоступна.')
  if(body.acceptedTerms!==true||body.termsVersion!==BUSINESS_TERMS||body.recurring===true)throw new BillingError(400,'Підтвердьте умови одноразової оплати.')
  if(body.amount!==undefined||body.amountMinor!==undefined||body.mode!==undefined)throw new BillingError(400,'Суму та режим оплати визначає Xelay.')
  const order=await businessService(auth.service,'prepare',auth.user.id,{orderId:body.orderId,kind:body.kind,mode:config.mode,reference:businessReference(),termsVersion:BUSINESS_TERMS})
  return res.status(200).json({checkout:signedBusinessCheckout(order!,auth.user.id,config),mode:config.mode,orderReference:order!.reference})
 }catch(error){return sendError(res,error)}
}
