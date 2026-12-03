import {useCallback,useEffect,useRef,useState} from 'react'
import type {BusinessRpcClient} from '../../lib/business/supabaseRepository'
import type {PaymentSelection} from './BusinessPayments'
import './BusinessCommissions.css'

type Charge={id:string;title:string;kind:'lesson'|'ticket';base_minor:number;amount_minor:number;rate_bps:number;status:string;needs_review:boolean}
type Invoice={id:string;amount_minor:number;status:string;created_at:string;items:Array<{id:string;title:string;amountMinor:number}>}
type Ticket={id:string;title:string;owner_id:string;student_id:string;student_name:string;registration_status:string;status:string;base_minor:number}
type Ledger={charges:Charge[];invoices:Invoice[];tickets:Ticket[];dueMinor:number;paidMinor:number;reviewMinor:number}
const money=(n:number)=>new Intl.NumberFormat('uk-UA',{style:'currency',currency:'UAH'}).format(n/100)
const labels:Record<string,string>={due:'До оплати',paid:'Оплачено',void:'Скасовано',credit_due:'Повернення комісії на розгляді',pending:'Очікує оплати',expired:'Термін рахунку минув',refunded:'Повернено',voided:'Скасовано',review:'Потрібна перевірка',unreported:'Оплату не підтверджено',reported:'Очікує підтвердження студента',confirmed:'Обидві сторони підтвердили оплату',disputed:'Оплата оскаржена',refund_reported:'Очікує підтвердження повернення'}

export function BusinessCommissions({client,userId,owner,onCheckout}:{client:BusinessRpcClient;userId:string;owner:boolean;onCheckout:(value:PaymentSelection)=>void}){
 const [ledger,setLedger]=useState<Ledger|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false)
 const epoch=useRef(0),working=useRef(false)
 const call=useCallback(async(command:Record<string,unknown>)=>{const result=await client.rpc('xelay_business_commissions',{command});if(result.error)throw Error(result.error.message);return result.data},[client])
 const load=useCallback(async()=>{const token=++epoch.current;try{const data=await call({action:'list'});if(token===epoch.current){setLedger(data as Ledger);setError('')}}catch(e){if(token===epoch.current)setError(e instanceof Error?e.message:'Не вдалося завантажити дані.')}},[call])
 useEffect(()=>{setLedger(null);void load();return()=>{epoch.current++}},[load,userId])
 async function act(action:string,id?:string){if(working.current)return;working.current=true;setBusy(true);setError('');const token=epoch.current;try{const result=await call({action,id});if(token!==epoch.current)return;await load();if(action==='invoice'){const invoice=result as Invoice;onCheckout({id:invoice.id,kind:'commission',amountMinor:invoice.amount_minor})}}catch(e){if(token===epoch.current)setError(e instanceof Error?e.message:'Не вдалося виконати дію.')}finally{working.current=false;setBusy(false)}}
 return <main className="bc-panel">
  <header><div><h1>{owner?'Комісія Xelay':'Оплата подій'}</h1><p>{owner?'Студенти платять вам напряму. Тут ви оплачуєте лише комісію Xelay: 15% за заняття та 5% за оплачений квиток. Для нових термінових занять комісія нараховується після остаточного підтвердження репетитором. Для інших — після підтвердження проведення.':'Оплатіть квиток безпосередньо організатору за погодженими реквізитами. Потім підтвердьте оплату тут.'}</p></div><button className="op-button op-button-secondary" disabled={busy} onClick={()=>void load()}>Оновити</button></header>
  {error&&<p role="alert">{error}</p>}{!ledger&&!error&&<p role="status">Завантажуємо розрахунки…</p>}
  {ledger&&<>
   {owner&&<><div className="bc-totals"><div><span>До оплати</span><strong>{money(ledger.dueMinor)}</strong></div><div><span>Оплачена комісія</span><strong>{money(ledger.paidMinor)}</strong></div><div><span>На перевірці</span><strong>{money(ledger.reviewMinor)}</strong></div></div>
    <p>Термінове заняття: нарахування після підтвердження репетитором. Скасування до початку анулює неоплачену комісію. Спірні суми перевіряємо окремо. Автоматичних списань з картки немає.</p>
    <button className="op-button" disabled={busy||ledger.dueMinor<100} onClick={()=>void act('invoice')}>{busy?'Зачекайте…':'Оплатити комісію'}</button>
    <p className="bc-muted">Мінімальний рахунок становить 1 грн. Менша сума залишається в обліку до наступного нарахування.</p>
    <section><h2>За що нараховано</h2>{!ledger.charges.length&&<p>Нарахувань поки немає.</p>}{ledger.charges.map(c=><article className="bc-row" key={c.id}><div><strong>{c.title}</strong><p>{c.kind==='lesson'?'Заняття':'Квиток'} · {money(c.base_minor)} × {c.rate_bps/100}%</p><span>{c.needs_review?'Потрібна перевірка':labels[c.status]||c.status}</span></div><strong>{money(c.amount_minor)}</strong></article>)}</section>
    <section><h2>Рахунки</h2>{!ledger.invoices.length&&<p>Рахунок з’явиться, коли ви перейдете до оплати.</p>}{ledger.invoices.map(i=><article className="bc-row" key={i.id}><div><strong>{money(i.amount_minor)}</strong><p>{new Date(i.created_at).toLocaleDateString('uk-UA')} · {labels[i.status]||i.status}</p><details><summary>Склад рахунку</summary>{i.items.map(item=><p key={item.id}>{item.title}: {money(item.amountMinor)}</p>)}</details></div>{i.status==='pending'&&<button className="op-button op-button-secondary" disabled={busy} onClick={()=>onCheckout({id:i.id,kind:'commission',amountMinor:i.amount_minor})}>Перейти до оплати</button>}</article>)}</section>
   </>}
   <section><h2>Підтвердження оплати квитків</h2><p>Ці відмітки не замінюють банківську квитанцію. Xelay не приймає оплату квитка і не переказує її організатору.</p>{!ledger.tickets.length&&<p>Платних реєстрацій поки немає.</p>}{ledger.tickets.map(t=>{const seller=t.owner_id===userId;return <article className="bc-row" key={t.id}><div><strong>{t.title}</strong><p>{money(t.base_minor)}{seller?` · ${t.student_name}`:''}</p><span>{labels[t.status]||t.status}</span></div><div className="bc-actions">
    {seller&&t.status==='unreported'&&t.registration_status==='accepted'&&<button disabled={busy} className="op-button" onClick={()=>void act('ticket.report',t.id)}>Оплату отримано</button>}
    {!seller&&t.status==='reported'&&t.registration_status==='accepted'&&<button disabled={busy} className="op-button" onClick={()=>void act('ticket.confirm',t.id)}>Підтверджую, що оплатив</button>}
    {['reported','confirmed'].includes(t.status)&&<button disabled={busy} className="op-button op-button-secondary" onClick={()=>void act('ticket.dispute',t.id)}>Повідомити про проблему</button>}
    {seller&&['confirmed','disputed'].includes(t.status)&&<button disabled={busy} className="op-button op-button-secondary" onClick={()=>void act('ticket.refund_report',t.id)}>Усю оплату повернуто</button>}
    {!seller&&t.status==='refund_reported'&&<button disabled={busy} className="op-button" onClick={()=>void act('ticket.refund_confirm',t.id)}>Усі кошти отримано назад</button>}
   </div></article>})}</section>
  </>}
 </main>
}
