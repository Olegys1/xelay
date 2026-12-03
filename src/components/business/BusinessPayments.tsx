import {useEffect,useRef,useState} from 'react'
import {CareerModal} from '../opportunities/shared'
import {openHostedCheckout} from '../../lib/billing'
import {businessBillingRequest,BUSINESS_PAYMENT_TERMS,type BusinessPayment,type BusinessPaymentKind} from '../../lib/business/billing'
import type {CheckoutResponse} from '../../lib/billing'

export interface PaymentSelection {id:string;kind:BusinessPaymentKind;amountMinor?:number}
const money=(v:number)=>new Intl.NumberFormat('uk-UA',{style:'currency',currency:'UAH'}).format(v/100)
const labels={pending:'Очікує оплати',paid:'Оплачено',review:'Потрібна перевірка оплати',refunded:'Кошти повернуто',voided:'Платіж анульовано',expired:'Строк рахунку минув. Створіть нове замовлення в кабінеті.'}
export function BusinessPayments({userId,selection,onClose,onChanged,transport}:{userId:string;selection:PaymentSelection|null;onClose:()=>void;onChanged:()=>void;transport?:<T>(body:Record<string,unknown>)=>Promise<T>}){
 const request=<T,>(body:Record<string,unknown>)=>transport?transport<T>(body):businessBillingRequest<T>(userId,body)
 const [orders,setOrders]=useState<BusinessPayment[]>([]),[history,setHistory]=useState(false),[accepted,setAccepted]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(''),[available,setAvailable]=useState(false),[mode,setMode]=useState('disabled'),[cooldown,setCooldown]=useState<Record<string,number>>({})
 const boundary=useRef(0),lock=useRef(false)
 const listRequest=useRef(0)
 async function loadOrders(){
  const epoch=boundary.current,id=++listRequest.current
  try{const result=await request<{orders:BusinessPayment[];available:boolean;mode:string}>({action:'list'});if(epoch===boundary.current&&id===listRequest.current){setOrders(result.orders);setAvailable(result.available);setMode(result.mode)}}
  catch(e){if(epoch===boundary.current&&id===listRequest.current){setAvailable(false);setError(e instanceof Error?e.message:'Не вдалося оновити оплату.')}}
 }
 useEffect(()=>{setAccepted(false);setError('')},[selection?.id])
 useEffect(()=>{if(selection||history)void loadOrders()},[selection?.id,history])
 useEffect(()=>{
  const epoch=++boundary.current
  void loadOrders()
  const params=new URLSearchParams(window.location.search),ref=params.get('orderReference')
  if(params.get('payment')==='return'&&ref&&/^xelay_biz_[a-f0-9-]{36}$/.test(ref)){
   setHistory(true)
   void request({action:'status',reference:ref}).then(()=>{if(epoch===boundary.current){void loadOrders();onChanged()}}).catch(e=>{if(epoch===boundary.current)setError(e.message)})
   const url=new URL(window.location.href);url.searchParams.delete('payment');url.searchParams.delete('orderReference');window.history.replaceState(window.history.state,'',url.pathname+url.search+url.hash)
  }
  return()=>{boundary.current++}
 },[userId])
 async function pay(){
  if(!selection||!accepted||lock.current)return
  lock.current=true;setBusy(true);setError('');const epoch=boundary.current
  try{const result=await request<CheckoutResponse>({action:'checkout',orderId:selection.id,kind:selection.kind,acceptedTerms:true,termsVersion:BUSINESS_PAYMENT_TERMS,recurring:false});if(epoch===boundary.current)openHostedCheckout(result.checkout)}catch(e){if(epoch===boundary.current)setError(e instanceof Error?e.message:'Не вдалося відкрити оплату.')}
  finally{lock.current=false;if(epoch===boundary.current)setBusy(false)}
 }
 async function check(reference:string){
  if(lock.current)return;lock.current=true;setBusy(true);setError('');const epoch=boundary.current
  try{const result=await request<{order:BusinessPayment;retryAfter:number}>({action:'status',reference});if(epoch!==boundary.current)return;setOrders(list=>list.map(o=>o.reference===reference?result.order:o));setCooldown(c=>({...c,[reference]:Date.now()+result.retryAfter*1000}));onChanged()}
  catch(e){if(epoch===boundary.current)setError(e instanceof Error?e.message:'Не вдалося перевірити оплату.')}
  finally{lock.current=false;if(epoch===boundary.current)setBusy(false)}
 }
 return <><button className="op-button op-button-secondary" onClick={()=>setHistory(true)}>Мої платежі</button>
 {selection&&<CareerModal title={selection.kind==='commission'?'Оплата комісії Xelay':selection.kind==='plan'?'Оплата тарифу':'Оплата просування'} onClose={()=>{if(!busy)onClose()}}>
 {selection.amountMinor!==undefined&&<p>До сплати: <strong>{money(selection.amountMinor)}</strong></p>}
 <p>Один платіж через WayForPay. Автоматичного продовження та повторного списання немає. Остаточну суму ви побачите на сторінці оплати.</p>
 <p>{selection.kind==='commission'?'Ви оплачуєте лише комісію Xelay за підтверджені заняття або оплати квитків. Оплата студентом послуги здійснюється безпосередньо вам.':selection.kind==='plan'?'Строк тарифу та його ліміти зазначено в замовленні. Доступ відкриється після підтвердження оплати.':'Виділення діє до закриття пропозиції. Інші послуги мають строк, зазначений у замовленні. Пауза не подовжує його. Кількість переглядів не гарантується.'}</p>
 {mode==='test'&&<p>Тестовий магазин WayForPay. Реальні картки не вводьте. Для перевірки потрібні підтверджені провайдером тестові платіжні дані.</p>}
 <label className="op-check"><input type="checkbox" checked={accepted} onChange={e=>setAccepted(e.target.checked)}/><span>Погоджуюся з умовами замовлення та <a href="/terms" target="_blank" rel="noreferrer">правилами Xelay</a>.</span></label>
 {!available&&<p role="status">Оплата тимчасово недоступна. Замовлення збережено. <button onClick={()=>void loadOrders()}>Оновити</button></p>}{error&&<p role="alert">{error}</p>}
 <button className="op-button" disabled={busy||!accepted||!available} onClick={()=>void pay()}>{busy?'Відкриваємо…':'Перейти до WayForPay'}</button>
 </CareerModal>}
 {history&&!selection&&<CareerModal title="Мої платежі" onClose={()=>setHistory(false)}>{error&&<p role="alert">{error}</p>}{orders.length===0?<p>Платежів ще немає.</p>:orders.map(o=><article key={o.reference} className="xb-payment-row"><strong>{o.kind==='commission'?'Комісія Xelay':o.kind==='plan'?'Тариф':'Просування'} · {money(o.amountMinor)}</strong><p>{labels[o.status]}{o.mode==='test'?' · тестовий платіж':''}</p>{o.status==='review'&&<p>Замовлення потребує перевірки. Не оплачуйте його повторно, зверніться до підтримки.</p>}<button className="op-button op-button-secondary" disabled={busy} onClick={()=>{if((cooldown[o.reference]||0)>Date.now()){setError('Повторна перевірка доступна через хвилину.');return}void check(o.reference)}}>Оновити статус</button></article>)}</CareerModal>}
 </>
}
