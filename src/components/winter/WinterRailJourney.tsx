import { useEffect, useRef, useState, type ReactNode } from 'react'

type Layout = { width: number; height: number; viewport: number; lanes: number[] }
const initial: Layout = { width: 1200, height: 1400, viewport: 800, lanes: [600,900,1200] }

/** Page-sized route; measuring only on layout changes, never on animation frames. */
export function WinterRailJourney({ active, children }: { active: boolean; children: ReactNode }) {
  const [layout, setLayout] = useState(initial)
  const [ties, setTies] = useState<{ x: number; y: number; angle: number }[]>([])
  const path = useRef<SVGPathElement>(null)
  const world = useRef<SVGGElement>(null)
  const cars = useRef<(SVGGElement | null)[]>([])
  const progress = useRef(210)
  const narrow = layout.width <= 700
  const scale = narrow ? .14 : .24
  const unitWidth = 1200 * scale
  const edge = narrow ? 40 : 64
  const left = edge, right = layout.width - edge
  const [top, middle, bottom] = layout.lanes
  const bend = Math.max(30, Math.min(140, layout.width / 3, (middle-top)/2, (bottom-middle)/2))
  // On phones the reserved gap below the controls is the whole railway:
  // side bends otherwise sweep through the full-width content cards.
  const route = narrow ? `M -180 ${top} H ${layout.width + 220}`
    : `M -180 ${top} H ${right - bend} Q ${right} ${top} ${right} ${top + bend} V ${middle - bend} Q ${right} ${middle} ${right - bend} ${middle} H ${left + bend} Q ${left} ${middle} ${left} ${middle + bend} V ${bottom - bend} Q ${left} ${bottom} ${left + bend} ${bottom} H ${layout.width + 220}`

  useEffect(() => {
    let frame = 0
    const measure = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        const markers = Array.from(document.querySelectorAll('[data-winter-rail-lane]'))
        const controls = document.querySelector('.hd-section-controls')?.getBoundingClientRect()
        const discover = document.querySelector('.hd-discover-grid')?.getBoundingClientRect()
        const footer = document.querySelector('.hd-page-footer')?.getBoundingClientRect()
        const lanes = markers.length >= 3 ? markers.slice(0,3).map(el => {const r=el.getBoundingClientRect();return r.top+window.scrollY+r.height/2})
          : controls && discover && footer ? [controls.bottom+window.scrollY+70,discover.top+window.scrollY-70,footer.top+window.scrollY-70]
          : [600,900,1200]
        const next = { width: document.documentElement.clientWidth, height: Math.max(document.body.scrollHeight, innerHeight), viewport: innerHeight, lanes }
        setLayout(previous => JSON.stringify(previous) === JSON.stringify(next) ? previous : next)
      })
    }
    const scroll = () => world.current?.setAttribute('transform', `translate(0 ${-window.scrollY})`)
    const observer = new ResizeObserver(measure)
    observer.observe(document.body)
    window.addEventListener('resize', measure)
    window.addEventListener('scroll', scroll, { passive: true })
    measure(); scroll()
    return () => { observer.disconnect(); cancelAnimationFrame(frame); window.removeEventListener('resize', measure); window.removeEventListener('scroll', scroll) }
  }, [])

  useEffect(() => {
    const track = path.current
    if (!track) return
    const length = track.getTotalLength()
    const step = 34
    const segments: { x: number; y: number; angle: number }[] = []
    for (let d = 0; d < length; d += step) {
      const a = track.getPointAtLength(d), b = track.getPointAtLength(Math.min(length, d + 1))
      segments.push({ x: a.x, y: a.y, angle: Math.atan2(b.y - a.y, b.x - a.x) * 180 / Math.PI })
    }
    setTies(segments)
  }, [route])

  useEffect(() => {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
    if (!active || narrow || reduced.matches) return
    const track = path.current
    if (!track) return
    let frame = 0, last = 0
    const length = track.getTotalLength()
    // Each car follows its own point on the same track, including both bends.
    const lengths = [585,310,305].map(n => n * scale)
    const run = (now: number) => {
      const dt = last ? Math.min(now - last, 50) : 0
      last = now
      progress.current = (progress.current + dt * .065) % (length + unitWidth)
      let frontDistance = progress.current
      cars.current.forEach((car, index) => {
        if (!car) return
        const a = track.getPointAtLength(Math.max(0, Math.min(length, frontDistance)))
        // A shared coupler and chord-length solve keep rigid cars connected on curves.
        let lo = lengths[index], hi = lengths[index] * 1.8
        for(let step=0;step<9;step++){
          const delta=(lo+hi)/2, b=track.getPointAtLength(Math.max(0, Math.min(length,frontDistance-delta)))
          if(Math.hypot(a.x-b.x,a.y-b.y)<lengths[index])lo=delta;else hi=delta
        }
        const backDistance=frontDistance-(lo+hi)/2
        const b=track.getPointAtLength(Math.max(0,Math.min(length,backDistance)))
        car.style.opacity = backDistance < 0 || frontDistance > length ? '0' : '1'
        const angle=Math.atan2(a.y-b.y,a.x-b.x)*180/Math.PI
        car.setAttribute('transform', `translate(${(a.x+b.x)/2} ${(a.y+b.y)/2}) rotate(${angle})`)
        frontDistance=backDistance-1
      })
      frame = requestAnimationFrame(run)
    }
    frame = requestAnimationFrame(run)
    return () => cancelAnimationFrame(frame)
  }, [active, narrow, route, unitWidth, scale])

  return <svg className="winter-page-railway" data-active={active} aria-hidden="true"
    width={layout.width} height={layout.viewport} viewBox={`0 0 ${layout.width} ${layout.viewport}`}>
    <g ref={world} transform={`translate(0 ${typeof window === 'undefined' ? 0 : -window.scrollY})`}>
      <defs><clipPath id="winter-mobile-rail-lane"><rect x="0" y={top - 65} width={layout.width} height="130" /></clipPath></defs>
      <g clipPath={narrow ? 'url(#winter-mobile-rail-lane)' : undefined}>
        <path ref={path} d={route} fill="none" stroke="#7194a33b" strokeWidth="14"/>
        {ties.map((tie, i) => <image key={i} href="/images/winter/snow-rail-track.webp" x="-18" y="-6" width="36" height="12"
          transform={`translate(${tie.x} ${tie.y}) rotate(${tie.angle})`}/>)}
        {[{start:615,end:1200},{start:305,end:615},{start:0,end:305}].map((crop, i) =>
          <g key={i} ref={node => { cars.current[i] = node }}>
            <foreignObject x={-(crop.end-crop.start)*scale/2} y={-200*scale} width={(crop.end-crop.start)*scale} height={400*scale + 5} overflow="visible">
              <div className="winter-rail-car-clip" data-rail-car={i === 0 ? 'engine' : 'wagon'} style={{width:(crop.end-crop.start)*scale,height:400*scale}}>
                <div className="winter-rail-car-art" style={{width:unitWidth,left:-crop.start*scale}}>{children}</div>
              </div>
            </foreignObject>
            {i === 0 && <foreignObject x="-150" y="-150" width="360" height="270" overflow="visible" className="winter-free-smoke">
              <div style={{position:'relative',width:'100%',height:'100%',overflow:'visible'}}>
                <span className="winter-express-steam" style={{left:150+(1056-907.5)*scale,top:150-48*scale}}>
                  {Array.from({length:8},(_,n)=><i key={n} style={{animationDelay:`${-n*.45}s`}}/>)}
                </span>
              </div>
            </foreignObject>}
          </g>)}
      </g>
    </g>
  </svg>
}
