import {createContext,useCallback,useContext,useEffect,useRef,useState} from 'react'
import type {BusinessRpcClient} from '../../lib/business/supabaseRepository'
import {PROMOTION_PRODUCTS,PROMOTION_PRICES,promotionDuration,recordLocalPromotionEvent,type PromotionProduct,type PromotionCampaign} from '../../lib/business/promotions'
import './BusinessPromotions.css'
export const ServerPromotionContext=createContext<BusinessRpcClient|null>(null)
export function usePromotionRecorder(){
 const client=useContext(ServerPromotionContext)
 return useCallback((...args:Parameters<typeof recordLocalPromotionEvent>)=>{
  if(client){void command(client,{action:'event',id:args[1],type:args[3]}).catch(()=>{});return}
  recordLocalPromotionEvent(...args)
 },[client])
}
export function useServerPromotionCampaigns(targetIds:string[],enabled=true){
 const client=useContext(ServerPromotionContext),[campaigns,setCampaigns]=useState<PromotionCampaign[]>([])
 const ids=enabled?targetIds.slice(0,200).sort().join(','):''
 useEffect(()=>{let active=true;const refresh=async()=>{if(!client||document.hidden)return;try{const rows=await command(client,{action:'feed',targetIds:ids?ids.split(','):[],placement:'campaigns'});if(active)setCampaigns(rows.map((r:any)=>({id:r.id,ownerId:r.ownerId,target:{...r.target,ownerId:r.ownerId,verified:true,published:true,createdAt:r.startsAt},product:r.product,status:'active',startsAt:r.startsAt,endsAt:r.endsAt,createdAt:r.startsAt,updatedAt:r.startsAt,revision:1,requestId:r.id,estimateMinor:null,demoActivatedAt:null})))}catch{if(active)setCampaigns([])}};void refresh();const timer=setInterval(()=>void refresh(),15000);window.addEventListener('focus',refresh);return()=>{active=false;clearInterval(timer);window.removeEventListener('focus',refresh)}},[client,ids])
 return client?campaigns:null
}
type Target={id:string;title:string;byline:string;description:string;published:boolean;kind:string;companyId?:string}
type Campaign={id:string;product:PromotionProduct;target:Target;revision:number;effectiveStatus:string;status:string;starts_at:string;ends_at:string|null;amount_minor:number|null;mode:string|null;impressions:number;clicks:number}
async function command(client:BusinessRpcClient,value:Record<string,unknown>):Promise<any>{const r=await client.rpc('xelay_business_promotions',{command:value});if(r.error)throw Error(r.error.message||'Не вдалося оновити просування.');if(['list','targets','feed'].includes(String(value.action))&&!Array.isArray(r.data))throw Error('Не вдалося прочитати просування.');return r.data}
const labels:Record<string,string>={awaiting_quote:'Очікує розрахунку',awaiting_payment:'Очікує оплати',active:'Показується',scheduled:'Заплановано',paused:'Призупинено',expired:'Завершено',cancelled:'Скасовано',blocked:'Публікація недоступна'}
const money=(v:number)=>new Intl.NumberFormat('uk-UA',{style:'currency',currency:'UAH'}).format(v/100)
export function ServerPromotions({client,companyId,kind,initialTargetId,admin=false,onCheckout}:{client:BusinessRpcClient;companyId?:string;kind?:string;initialTargetId?:string;admin?:boolean;onCheckout:(id:string)=>Promise<void>}){
 const [campaigns,setCampaigns]=useState<Campaign[]>([]),[targets,setTargets]=useState<Target[]>([]),[target,setTarget]=useState(initialTargetId||''),[product,setProduct]=useState<PromotionProduct>('week'),[error,setError]=useState(''),[busy,setBusy]=useState(false),[quote,setQuote]=useState<Record<string,string>>({})
 const generation=useRef(0),lock=useRef(false)
 async function refresh(){const current=++generation.current;try{const [c,t]=await Promise.all([command(client,{action:'list'}),command(client,{action:'targets'})]);if(current===generation.current){setCampaigns(c);setTargets(t)}}catch(e){if(current===generation.current)setError(e instanceof Error?e.message:'Помилка')}}
 useEffect(()=>{void refresh();const timer=setInterval(()=>{if(document.visibilityState==='visible'&&!lock.current)void refresh()},15000);return()=>{generation.current++;clearInterval(timer)}},[client])
 useEffect(()=>setTarget(initialTargetId||''),[initialTargetId])
 async function run(v:Record<string,unknown>){if(lock.current)return;lock.current=true;setBusy(true);setError('');try{await command(client,v);await refresh()}catch(e){setError(e instanceof Error?e.message:'Помилка')}finally{lock.current=false;setBusy(false)}}
 const available=targets.filter(t=>(!companyId||t.companyId===companyId)&&(!kind||t.kind===kind))
 const visible=campaigns.filter(c=>(!companyId||c.target?.companyId===companyId)&&(!kind||c.target?.kind===kind))
 return <section className="xb-promotions"><header className="xb-promo-heading"><div><h1>Просування</h1><p>Додаткові місця для ваших опублікованих пропозицій. Покази починаються після підтвердження оплати.</p></div></header>
 {error&&<p role="alert" className="xb-promo-error">{error}</p>}
 {!admin&&<div className="xb-promo-builder"><div><label>Пропозиція<select value={target} onChange={e=>setTarget(e.target.value)}><option value="">Оберіть публікацію</option>{available.map(t=><option value={t.id} key={t.id} disabled={!t.published}>{t.title}{!t.published?' · ще не опублікована':''}</option>)}</select></label><div className="xb-promo-products">{(Object.keys(PROMOTION_PRODUCTS) as PromotionProduct[]).map(id=><button key={id} aria-pressed={product===id} className={product===id?'is-selected':''} onClick={()=>setProduct(id)}><strong>{PROMOTION_PRODUCTS[id].title}</strong><p>{PROMOTION_PRODUCTS[id].description}</p><small>{promotionDuration(id)} · {money(PROMOTION_PRICES[id])}</small></button>)}</div></div><aside className="xb-promo-summary"><h2>Умови перед оплатою</h2><p>{PROMOTION_PRODUCTS[product].title}: {money(PROMOTION_PRICES[product])}. Один платіж за одну публікацію. Автоматичного продовження немає.</p><p>Виділення діє до закриття пропозиції. Для інших послуг пауза не подовжує строк. Кількість переглядів не гарантується.</p><button className="xb-promo-primary" disabled={busy||!available.some(t=>t.id===target&&t.published)} onClick={()=>void run({action:'create',targetId:target,kind:available.find(t=>t.id===target)?.kind,product,requestId:crypto.randomUUID()})}>Підготувати оплату</button></aside></div>}
 <div className="xb-promo-campaigns">{visible.map(c=><article key={c.id}><header><div><small>{PROMOTION_PRODUCTS[c.product].title}</small><h2>{c.target?.title||'Публікація недоступна'}</h2></div><span>{labels[c.effectiveStatus]}</span></header><p>{c.amount_minor===null?'Вартість ще не погоджена':money(c.amount_minor)}{c.mode==='test'?' · тестова оплата без списання':''}</p>{c.product==='highlight'&&<p>Діє до закриття пропозиції</p>}{c.ends_at&&<p>До {new Date(c.ends_at).toLocaleString('uk-UA',{timeZone:'Europe/Kyiv'})}</p>}<p>{c.impressions} переглядів · {c.clicks} відкриттів</p><footer>
 {admin&&c.status==='awaiting_quote'&&<><label>Узгоджена сума, грн<input type="number" min="1" step="0.01" value={quote[c.id]||''} onChange={e=>setQuote({...quote,[c.id]:e.target.value})}/></label><button disabled={busy||!Number(quote[c.id])} onClick={()=>void run({action:'quote',id:c.id,revision:c.revision,amountMinor:Math.round(Number(quote[c.id])*100),mode:'live'})}>Надіслати умови</button></>}
 {!admin&&c.status==='awaiting_payment'&&<button onClick={()=>void onCheckout(c.id).catch(e=>setError(e.message))}>Перейти до оплати</button>}
 {c.effectiveStatus==='active'&&<button disabled={busy} onClick={()=>void run({action:'pause',id:c.id,revision:c.revision})}>Призупинити</button>}
 {c.effectiveStatus==='paused'&&<button disabled={busy} onClick={()=>void run({action:'resume',id:c.id,revision:c.revision})}>Відновити</button>}
 {['awaiting_quote','awaiting_payment','active','scheduled','paused'].includes(c.effectiveStatus)&&<button disabled={busy} onClick={()=>{if(confirm('Завершити цю кампанію? Покази припиняться.'))void run({action:'cancel',id:c.id,revision:c.revision})}}>Завершити кампанію</button>}</footer></article>)}</div>
 {!visible.length&&<p>Кампаній ще немає.</p>}</section>
}
export function ServerPromotionShelf({targetIds,onOpen,showcase=false}:{targetIds:string[];onOpen:(id:string)=>void;showcase?:boolean}){
 const client=useContext(ServerPromotionContext),[items,setItems]=useState<Array<{id:string;target:Target;product:string}>>([])
 const ids=targetIds.slice(0,200).sort().join(',')
 useEffect(()=>{let active=true;const refresh=async()=>{if(!client)return;try{const data=await command(client,{action:'feed',targetIds:ids?ids.split(','):[],placement:showcase?'showcase':'top'});if(active)setItems(data)}catch{if(active)setItems([])}};void refresh();const t=setInterval(()=>{if(document.visibilityState==='visible')void refresh()},15000);return()=>{active=false;clearInterval(t)}},[client,ids,showcase])
 if(!client||!items.length)return null
 return <section className="xb-promo-shelf" aria-label="Рекламні пропозиції"><header>Реклама</header><div>{items.map(item=><ServerPromotionCard key={item.id} client={client} item={item} onOpen={onOpen}/>)}</div></section>
}
function ServerPromotionCard({client,item,onOpen}:{client:BusinessRpcClient;item:{id:string;target:Target};onOpen:(id:string)=>void}){
 const ref=useRef<HTMLElement>(null)
 useEffect(()=>{if(!ref.current)return;let timer:ReturnType<typeof setTimeout>|undefined,visible=false;const update=()=>{clearTimeout(timer);if(visible&&document.visibilityState==='visible')timer=setTimeout(()=>void command(client,{action:'event',id:item.id,type:'impression'}).catch(()=>{}),1000)};const observer=new IntersectionObserver(entries=>{visible=entries[0].intersectionRatio>=.5;update()},{threshold:[.5]});observer.observe(ref.current);document.addEventListener('visibilitychange',update);return()=>{observer.disconnect();clearTimeout(timer);document.removeEventListener('visibilitychange',update)}},[client,item.id])
 return <article ref={ref}><small>{item.target.byline}</small><h3>{item.target.title}</h3><p>{item.target.description}</p><button onClick={()=>{void command(client,{action:'event',id:item.id,type:'click'}).catch(()=>{});onOpen(item.target.id)}}>Переглянути</button></article>
}
