import {RegularLessons,type RegularView} from './RegularLessons'
import {useCallback,useMemo,useState} from 'react'
import {Link} from '@tanstack/react-router'
import {supabase} from '../../lib/supabase'
import {createSupabaseOpportunitiesRepository} from '../../lib/opportunities/supabaseRepository'
import {OpportunitiesProvider,useOpportunities,type ProfileSeed} from '../opportunities/OpportunitiesContext'
import {OpportunitiesWorkspace} from '../opportunities/OpportunitiesWorkspace'
import {createSupabaseOrganizerRepository,createSupabaseTutoringRepository} from '../../lib/business/supabaseRepository'
import {createServerBusinessNotificationRepository} from '../../lib/business/notificationRepository'
import type {BusinessNotificationTarget,BusinessNotificationRole} from '../../lib/business/notifications'
import {BusinessNotificationCenter} from './BusinessNotificationCenter'
import {ServerPromotionContext,ServerPromotions} from './ServerPromotions'
import {ServerBusinessPlans} from './ServerBusinessPlans'
import {TutorsWorkspace} from './TutorsWorkspace'
import {OrganizerWorkspace} from './OrganizerWorkspace'
import {BusinessPayments,type PaymentSelection} from './BusinessPayments'
import {BusinessCommissions} from './BusinessCommissions'
import './BusinessRuntime.css'

/** All repositories use the authenticated session; roles and scope come from the server. */
export function BusinessRuntime({surface,profileSeed,onSignOut}:{surface:'business'|'student';profileSeed?:ProfileSeed;onSignOut?:()=>void}){
 const repository=useMemo(()=>createSupabaseOpportunitiesRepository({capabilities:{business:true,recruiting:true,listingMetrics:true}}),[])
 return <OpportunitiesProvider repository={repository} profileSeed={profileSeed}><ServerPromotionContext.Provider value={supabase}><BusinessRuntimeContents surface={surface} onSignOut={onSignOut}/></ServerPromotionContext.Provider></OpportunitiesProvider>
}
function BusinessRuntimeContents({surface,onSignOut}:{surface:'business'|'student';onSignOut?:()=>void}){
 const {data}=useOpportunities()
 return <BusinessActorRuntime key={data.actor.id+':'+surface} surface={surface} onSignOut={onSignOut}/>
}
function BusinessActorRuntime({surface,onSignOut}:{surface:'business'|'student';onSignOut?:()=>void}){
 const {data}=useOpportunities(),actor=data.actor,admin=actor.role==='admin',organization=['company','school'].includes(actor.role)
 const [tab,setTab]=useState<'opportunities'|'tutors'|'events'|'plans'|'promotion'|'commissions'|'regular'>(surface==='business'&&!organization&&!admin?'tutors':'opportunities')
 const [selection,setSelection]=useState<PaymentSelection|null>(null),[revision,setRevision]=useState(0),[target,setTarget]=useState<(BusinessNotificationTarget&{token:number})>()
 const tutors=useMemo(()=>createSupabaseTutoringRepository(supabase),[]),organizers=useMemo(()=>createSupabaseOrganizerRepository(supabase),[]),notifications=useMemo(()=>createServerBusinessNotificationRepository(supabase),[])
 const owner=surface==='business',kind=tab==='tutors'||tab==='regular'?'tutor':'organizer'
 const regularRequest=useCallback(async(_path:string,command?:unknown):Promise<RegularView>=>{const result=await supabase.rpc('xelay_regular_lessons',{command});if(result.error)throw new Error(result.error.message);return result.data as RegularView},[])
 const changed=useCallback(()=>setRevision(n=>n+1),[])
 function open(value:BusinessNotificationTarget){setTarget({...value,token:Date.now()});setTab(value.view.startsWith('regular')?'regular':value.view==='promotion'?'promotion':value.module==='tutoring'?'tutors':value.module==='organizers'?'events':value.module==='plans'?'plans':'opportunities')}
 const navTarget=target?{section:target.view,entityId:target.entityId,token:target.token}:undefined
 const payPlan=(order:{id:string;amountMinor:number})=>setSelection({id:order.id,kind:'plan',amountMinor:order.amountMinor})
 const payPromotion=async(id:string)=>{setSelection({id,kind:'promotion'})}
 const actorForNotices:{id:string;role:BusinessNotificationRole}={id:actor.id,role:admin?'admin':organization?actor.role as 'company'|'school':owner?kind:'student'}
 return <div className="xb-runtime">
 <nav className="xb-runtime-nav" aria-label={owner?'Кабінети Xelay':'Розділи можливостей'}>
 {(!organization||admin)&&<button aria-pressed={tab==='regular'} onClick={()=>setTab('regular')}>Регулярні заняття</button>}
 {(organization||admin||!owner)&&<button aria-pressed={tab==='opportunities'} onClick={()=>setTab('opportunities')}>{admin?'Компанії та школи':organization?'Мій кабінет':'Можливості'}</button>}
 {(!organization||admin)&&<><button aria-pressed={tab==='tutors'} onClick={()=>setTab('tutors')}>{owner&&!admin?'Кабінет репетитора':'Репетитори'}</button><button aria-pressed={tab==='events'} onClick={()=>setTab('events')}>{owner&&!admin?'Кабінет організатора':'Події'}</button></>}
 {(!organization||admin)&&<button aria-pressed={tab==='commissions'} onClick={()=>setTab('commissions')}>{owner?'Комісія Xelay':'Оплата подій'}</button>}
 {admin&&<><button aria-pressed={tab==='plans'} onClick={()=>setTab('plans')}>Індивідуальні тарифи</button><button aria-pressed={tab==='promotion'} onClick={()=>setTab('promotion')}>Просування</button></>}
 {!organization&&!admin&&<Link to={owner?'/opportunities':'/business'}>{owner?'Я шукаю можливості':'Викладати або організувати подію'}</Link>}
 <div className="xb-runtime-actions">{owner&&<BusinessPayments userId={actor.id} selection={selection} onClose={()=>setSelection(null)} onChanged={changed}/>}<BusinessNotificationCenter audience={actorForNotices} repository={notifications} onOpen={open}/>{onSignOut&&<button onClick={onSignOut}>Вийти</button>}</div>
 </nav>
 <div key={revision}>
 {tab==='regular'?<RegularLessons initialSection={target?.view==='regular-finance'?'finance':'lessons'} actor={{id:actor.id,role:admin?'admin':owner?'tutor':'student'}} request={regularRequest} onCheckout={id=>setSelection({id,kind:'commission'})}/>:tab==='commissions'?<BusinessCommissions key={actor.id} client={supabase} userId={actor.id} owner={owner} onCheckout={setSelection}/>:tab==='tutors'?<TutorsWorkspace onOpenRegular={section=>{setTarget({view:section==='finance'?'regular-finance':'regular',module:'tutoring',entityId:'',token:Date.now()});setTab('regular')}} repository={tutors} actor={{id:actor.id,name:actor.name,role:admin?'admin':owner?'tutor':'student'}} mode={admin?'admin':owner?'tutor':'student'} notificationTarget={navTarget} plansContent={<ServerBusinessPlans client={supabase} kind="tutor" onCheckout={payPlan}/>} promotionContent={<ServerPromotions client={supabase} kind="tutor" onCheckout={payPromotion}/>}/>
 :tab==='events'?<OrganizerWorkspace repository={organizers} actor={{id:actor.id,name:actor.name,role:admin?'admin':owner?'organizer':'student'}} mode={admin?'admin':owner?'organizer':'student'} notificationTarget={navTarget} plansContent={<ServerBusinessPlans client={supabase} kind="organizer" onCheckout={payPlan}/>} promotionContent={id=><ServerPromotions client={supabase} kind="organizer" initialTargetId={id} onCheckout={payPromotion}/>}/>
 :tab==='promotion'?<ServerPromotions client={supabase} admin={admin} onCheckout={payPromotion}/>
 :tab==='plans'?<ServerBusinessPlans client={supabase} admin={admin} onCheckout={payPlan}/>
 :<OpportunitiesWorkspace notificationContent={<></>} notificationTarget={navTarget} plansContent={(companyId,kind)=><ServerBusinessPlans client={supabase} companyId={companyId} kind={kind} onCheckout={payPlan}/>} promotionContent={(companyId,kind,id)=><ServerPromotions client={supabase} companyId={companyId} kind={kind} initialTargetId={id} onCheckout={payPromotion}/>}/>
 }
 </div>
 </div>
}
