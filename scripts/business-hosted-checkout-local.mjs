import {build} from 'esbuild'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'

// Loopback-only transport for the production payment code, pinned to the public test merchant.
export async function businessHostedCheckoutLocal({db,root,dir,persist}){
 const file=join(dir,'hosted-checkout.mjs')
 await build({entryPoints:[join(root,'server/businessBilling.ts')],bundle:true,platform:'node',format:'esm',packages:'external',outfile:file,logLevel:'silent'})
 const {businessService,businessReference,signedBusinessCheckout,reconcileBusinessPayment,publicBusinessOrder,BUSINESS_TERMS}=await import(pathToFileURL(file).href)
 const config={mode:'test',merchant:'test_merch_n1',secret:'flk3409refn54t54t*FNJRET',domain:'127.0.0.1',origin:'http://127.0.0.1:3234',checkoutAvailable:true,callbacksAvailable:true}
 const service={rpc:async(name,args)=>{
  if(name!=='xelay_business_checkout_service')throw Error('RPC_NOT_ALLOWED')
  await db.exec('begin')
  try{await db.exec('set local role service_role');const data=(await db.query('select public.xelay_business_checkout_service($1,$2,$3) data',[args.p_action,args.p_user_id,JSON.stringify(args.p_data)])).rows[0].data;await db.exec('commit');await persist();return {data,error:null}}
  catch(e){await db.exec('rollback');return {data:null,error:{message:e.message}}}
 }}
 return async(actor,body)=>{
  if(body.action==='list'){const result=await service.rpc('xelay_business_checkout_service',{p_action:'list',p_user_id:actor.id,p_data:{}});if(result.error)throw Error(result.error.message);return {orders:result.data.map(publicBusinessOrder),available:true,mode:'test'}}
  if(body.action==='status')return reconcileBusinessPayment(service,actor.id,String(body.reference),config)
  if(body.action!=='checkout'||!['plan','promotion','commission'].includes(body.kind)||body.acceptedTerms!==true||body.termsVersion!==BUSINESS_TERMS||body.recurring===true||body.amount!==undefined||body.mode!==undefined)throw Error('INVALID_CHECKOUT')
  // Previous invoice adapter orders cannot be charged a second time through a different reference.
  if((await db.query('select 1 from local_fixture.wfp_orders where order_id=$1 and kind=$2',[body.orderId,body.kind])).rows.length)throw Error('Це старий тестовий рахунок. Створіть нове тестове замовлення.')
  const order=await businessService(service,'prepare',actor.id,{orderId:body.orderId,kind:body.kind,mode:'test',reference:businessReference(),termsVersion:BUSINESS_TERMS})
  const checkout=signedBusinessCheckout(order,actor.id,config)
  // The preview server deliberately blocks /api/* production routes.
  checkout.fields.returnUrl=config.origin+'/__business/payment-return?orderReference='+encodeURIComponent(order.reference)
  return {checkout,mode:'test',orderReference:order.reference}
 }
}
