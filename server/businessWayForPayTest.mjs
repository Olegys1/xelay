import {createHmac,timingSafeEqual} from 'node:crypto'

// Official public QA credentials. This adapter cannot select a live merchant.
// https://wiki.wayforpay.com/en/view/852472
export const TEST_MERCHANT='test_merch_n1'
const SECRET='flk3409refn54t54t*FNJRET'
const API='https://api.wayforpay.com/api'
const referencePattern=/^xelay_bizqa_[a-f0-9-]{36}$/
export const testSignature=values=>createHmac('md5',SECRET).update(values.join(';'),'utf8').digest('hex')
function validOrder(order){if(!referencePattern.test(order.reference)||!Number.isSafeInteger(order.amount_minor)||order.amount_minor<100)throw Error('WFP_INVALID_ORDER')}
async function api(body,transport=fetch){
 const response=await transport(API,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(18000)})
 if(!response.ok||!response.body)throw Error('WayForPay тимчасово недоступний. Спробуйте пізніше.')
 const reader=response.body.getReader();let size=0;const parts=[]
 while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>32768){await reader.cancel();throw Error('WFP_RESPONSE_TOO_LARGE')}parts.push(value)}
 const value=JSON.parse(Buffer.concat(parts).toString('utf8'))
 if(!value||typeof value!=='object'||Array.isArray(value))throw Error('WFP_INVALID_RESPONSE')
 return value
}
export async function createTestInvoice(order,transport){
 validOrder(order)
 const amount=order.amount_minor/100,orderDate=Math.floor(new Date(order.created_at).getTime()/1000)
 const name=order.kind==='plan'?'Xelay QA: тариф для бізнесу':'Xelay QA: просування'
 const domain='127.0.0.1'
 const result=await api({transactionType:'CREATE_INVOICE',merchantAccount:TEST_MERCHANT,merchantAuthType:'SimpleSignature',merchantDomainName:domain,apiVersion:1,language:'UA',orderReference:order.reference,orderDate,amount,currency:'UAH',orderTimeout:3600,orderLifetime:3600,regularMode:'none',productName:[name],productPrice:[amount],productCount:[1],paymentSystems:'card',merchantSignature:testSignature([TEST_MERCHANT,domain,order.reference,orderDate,amount,'UAH',name,1,amount])},transport)
 let url;try{url=new URL(result.invoiceUrl)}catch{throw Error('WFP_INVOICE_REJECTED_'+String(result.reasonCode||'UNKNOWN'))}
 if(url.protocol!=='https:'||url.hostname!=='secure.wayforpay.com'||url.username||url.password)throw Error('WFP_INVALID_INVOICE_URL')
 return url.href
}
export function verifyTestStatus(payload,order){
 validOrder(order)
 const keys=['merchantAccount','orderReference','amount','currency','authCode','cardPan','transactionStatus','reasonCode']
 for(const k of keys)if(!['string','number'].includes(typeof payload[k])||String(payload[k]).length>250||String(payload[k]).includes(';'))throw Error('WFP_INVALID_RESPONSE')
 const signature=payload.merchantSignature,expected=testSignature(keys.map(k=>payload[k]))
 if(typeof signature!=='string'||!/^[a-f0-9]{32}$/i.test(signature)||!timingSafeEqual(Buffer.from(signature,'hex'),Buffer.from(expected,'hex')))throw Error('WFP_INVALID_SIGNATURE')
 if(payload.merchantAccount!==TEST_MERCHANT||payload.orderReference!==order.reference)throw Error('WFP_ORDER_MISMATCH')
 // A newly created invoice returns signed Declined/1151 with empty amount/currency.
 // It means awaiting payment, not a failed transaction or an approval.
 if(Number(payload.reasonCode)===1151&&payload.transactionStatus==='Declined'&&payload.amount===''&&payload.currency==='')return {status:'AwaitingPayment',reasonCode:1151,signature:expected}
 if(payload.currency!=='UAH'||!Number.isFinite(Number(payload.amount))||Math.abs(Number(payload.amount)*100-order.amount_minor)>0.00001)throw Error('WFP_ORDER_MISMATCH')
 if(payload.transactionStatus==='Approved'&&Number(payload.reasonCode)!==1100)throw Error('WFP_INVALID_APPROVAL')
 return {status:String(payload.transactionStatus),reasonCode:Number(payload.reasonCode),signature:expected}
}
export async function checkTestInvoice(order,transport){
 validOrder(order)
 const payload=await api({transactionType:'CHECK_STATUS',merchantAccount:TEST_MERCHANT,orderReference:order.reference,merchantSignature:testSignature([TEST_MERCHANT,order.reference]),apiVersion:1},transport)
 // Not found is not proof of failure and cannot issue or revoke access.
 if(Number(payload.reasonCode)===1127&&!payload.merchantSignature)return {status:'NotFound',reasonCode:1127}
 return verifyTestStatus(payload,order)
}
