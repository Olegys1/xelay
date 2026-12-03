import test from 'node:test'
import assert from 'node:assert/strict'
import {createTestInvoice,checkTestInvoice,verifyTestStatus,testSignature,TEST_MERCHANT} from '../server/businessWayForPayTest.mjs'
const order={reference:'xelay_bizqa_12345678-1234-1234-1234-123456789abc',amount_minor:55000,kind:'plan',created_at:'2026-12-02T12:00:00Z'}
const keys=['merchantAccount','orderReference','amount','currency','authCode','cardPan','transactionStatus','reasonCode']
const signed=(extra={})=>{const p={merchantAccount:TEST_MERCHANT,orderReference:order.reference,amount:550,currency:'UAH',authCode:'123',cardPan:'411111****1111',transactionStatus:'Approved',reasonCode:1100,...extra};return {...p,merchantSignature:testSignature(keys.map(k=>p[k]))}}
test('invoice request is fixed to official QA, server amount and no personal contact',async()=>{
 let request
 const url=await createTestInvoice(order,async(url,options)=>{assert.equal(url,'https://api.wayforpay.com/api');assert.equal(options.redirect,'error');request=JSON.parse(options.body);return Response.json({reasonCode:1100,invoiceUrl:'https://secure.wayforpay.com/invoice/qa-fixture'})})
 assert.equal(url,'https://secure.wayforpay.com/invoice/qa-fixture');assert.equal(request.merchantAccount,TEST_MERCHANT);assert.equal(request.amount,550);assert.equal(request.clientEmail,undefined);assert.equal(request.clientPhone,undefined);assert.equal(request.regularMode,'none');assert.equal(request.serviceUrl,undefined)
 await assert.rejects(createTestInvoice({...order,amount_minor:550.1}),/INVALID_ORDER/)
 await assert.rejects(createTestInvoice(order,async()=>Response.json({invoiceUrl:'https://example.com/payment'})),/INVALID_INVOICE_URL/)
})
test('only correctly signed exact order, merchant, amount and currency pass',()=>{
 assert.equal(verifyTestStatus(signed(),order).status,'Approved')
 for(const payload of [{...signed(),amount:1},{...signed(),merchantSignature:'0'.repeat(32)},signed({amount:549}),signed({currency:'USD'}),signed({merchantAccount:'another'}),signed({orderReference:'xelay_bizqa_00000000-1234-1234-1234-123456789abc'}),signed({reasonCode:1122})])assert.throws(()=>verifyTestStatus(payload,order),/WFP_/)
})
test('actual unpaid invoice shape 1151 stays pending, not approved or failed',()=>{
 assert.equal(verifyTestStatus(signed({transactionStatus:'Declined',reasonCode:1151,amount:'',currency:'',authCode:'',cardPan:''}),order).status,'AwaitingPayment')
 assert.throws(()=>verifyTestStatus(signed({transactionStatus:'Approved',reasonCode:1151,amount:'',currency:''}),order),/WFP_/)
})
test('status comes from bounded direct HTTPS request; browser cannot supply result',async()=>{
 let request
 const result=await checkTestInvoice(order,async(url,options)=>{assert.equal(url,'https://api.wayforpay.com/api');request=JSON.parse(options.body);return Response.json(signed({transactionStatus:'Declined',reasonCode:1122}))})
 assert.equal(request.transactionType,'CHECK_STATUS');assert.equal(request.merchantSignature,testSignature([TEST_MERCHANT,order.reference]));assert.equal(result.status,'Declined')
 await assert.rejects(checkTestInvoice(order,async()=>new Response('x'.repeat(32769))),/TOO_LARGE/)
 await assert.rejects(checkTestInvoice(order,async()=>new Response('',{status:503})),/тимчасово/)
})
