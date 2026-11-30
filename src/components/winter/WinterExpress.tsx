import { useEffect, useId, useRef, type CSSProperties } from 'react'
import './winterExpress.css'
import { WinterRailJourney } from './WinterRailJourney'

const loaderArt = '/images/winter/snow-loader-drivers-v3.webp'

function Wheel({ art, canvas, x, y, r, driving = false }: {
  art: string; canvas: [number, number]; x: number; y: number; r: number; driving?: boolean
}) {
  const id = useId().replace(/:/g, '')
  return <svg className="winter-moving-wheel" viewBox={`0 0 ${r * 2} ${r * 2}`}
    style={{ left: `${(x - r) / canvas[0] * 100}%`, top: `${(y - r) / canvas[1] * 100}%`,
      width: `${r * 2 / canvas[0] * 100}%`, '--wheel-period': `${r / 30}s` } as CSSProperties}>
    <defs>
      <clipPath id={id}><circle cx={r} cy={r} r={r}/></clipPath>
      <radialGradient id={id + 'metal'}><stop stopColor="#574735"/><stop offset=".8" stopColor="#272724"/><stop offset="1" stopColor="#9b8060"/></radialGradient>
    </defs>
    <g clipPath={`url(#${id})`}>
      <g className="winter-wheel-turn">
        {driving ? <>
          <circle cx={r} cy={r} r={r} fill={`url(#${id}metal)`} stroke="#bc9870" strokeWidth="3"/>
          {Array.from({ length: 10 }, (_, i) => <path key={i} d={`M${r} ${r + 6}V5`}
            transform={`rotate(${i * 36} ${r} ${r})`} stroke="#b59b77" strokeWidth="4"/>)}
          <circle cx={r} cy={r} r="12" fill="#b78036" stroke="#f1cd86" strokeWidth="3"/>
        </> : <image href={art} x={r - x} y={r - y} width={canvas[0]} height={canvas[1]}/>}
      </g>
    </g>
  </svg>
}

/** Decorative only; the shared CSS timeline pauses when the page is hidden. */
export function WinterExpress({ active = true }: { active?: boolean }) {
  const ground = useRef<HTMLDivElement>(null)
  useEffect(() => {
    let bottom = 0
    const place = () => {
      if (ground.current) {
        ground.current.style.transform = `translateY(${bottom - window.scrollY - innerHeight}px)`
        ground.current.style.visibility = 'visible'
      }
    }
    const measure = () => { bottom = Math.max(document.body.scrollHeight, document.documentElement.clientHeight); place() }
    const observer = new ResizeObserver(measure)
    observer.observe(document.body)
    window.addEventListener('resize', measure)
    window.addEventListener('scroll', place, { passive: true })
    measure()
    return () => { observer.disconnect(); window.removeEventListener('resize', measure); window.removeEventListener('scroll', place) }
  }, [])
  return <><WinterRailJourney active={active}><OverheadTrainArtwork/></WinterRailJourney><div ref={ground} className="winter-railway" data-active={active} aria-hidden="true" style={{visibility:'hidden'}}>
    <div className="winter-snow-trail"><span/><span/></div>
    <div className="winter-snow-bank"/>
    <div className="winter-snow-recover"/>
    <div className="winter-loader-travel"><div className="winter-loader-body">
      <img src={loaderArt} width="600" height="400" alt="" draggable={false} decoding="async"/>
      {[[122,300,65],[337,302,64]].map(([x,y,r])=><Wheel key={x} art={loaderArt} canvas={[600,400]} x={x} y={y} r={r}/>)}
      <span className="winter-loader-beacon"/><span className="winter-loader-spray"><i/><i/><i/></span>
    </div></div>
  </div></>
}


function OverheadTrainArtwork(){return <div className="winter-express-body winter-overhead-train"><img src="/images/winter/gift-express-overhead-clean-v5.webp" width="1200" height="400" alt="" draggable={false}/></div>}
