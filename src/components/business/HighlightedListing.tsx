import {useEffect,useRef,type ReactNode} from 'react'
import {usePromotionRecorder} from './ServerPromotions'
import {campaignStatus,promotionHasPlacement,type PromotionCampaign,type PromotionTarget} from '../../lib/business/promotions'
import './BusinessPromotions.css'

export function listingHighlight(campaigns:PromotionCampaign[],targets:PromotionTarget[],id:string,now=Date.now()){
 return campaigns.find(c=>c.target.id===id&&promotionHasPlacement(c,'highlight',now)&&campaignStatus(c,targets.find(t=>t.id===id),now)==='active')
}
export function HighlightedListing({campaign,targets,visitorId,children}:{campaign?:PromotionCampaign;targets:PromotionTarget[];visitorId:string;children:ReactNode}){
 const ref=useRef<HTMLDivElement>(null),record=usePromotionRecorder()
 useEffect(()=>{
  if(!campaign||!ref.current)return
  let timer:ReturnType<typeof setTimeout>|undefined,visible=false
  const update=()=>{clearTimeout(timer);if(visible&&document.visibilityState==='visible')timer=setTimeout(()=>record(localStorage,campaign.id,visitorId,'impression',targets),1000)}
  const observer=new IntersectionObserver(entries=>{visible=entries[0].intersectionRatio>=.5;update()},{threshold:[.5]})
  observer.observe(ref.current);document.addEventListener('visibilitychange',update)
  return()=>{observer.disconnect();clearTimeout(timer);document.removeEventListener('visibilitychange',update)}
 },[campaign?.id,targets,visitorId,record])
 if(!campaign)return <>{children}</>
 return <div ref={ref} className="xb-listing-highlight" onClickCapture={e=>{if(e.target instanceof Element&&e.target.closest('button:not(:disabled),a'))record(localStorage,campaign.id,visitorId,'click',targets)}}>
  <span className="xb-highlight-label">Реклама · виділено</span>{children}
 </div>
}
