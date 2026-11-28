import { useEffect, useRef } from 'react'
import './CatalogueLight.css'

const clamp = (value: number) => Math.max(0, Math.min(1, value))
const smooth = (value: number) => value * value * (3 - 2 * value)

function scrollParent(element: HTMLElement) {
  for (let parent = element.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
    if (/^(auto|scroll|overlay)$/.test(getComputedStyle(parent).overflowY)) return parent
  }
  return null
}

export function CatalogueLight() {
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const layer = ref.current
    const surface = layer?.parentElement
    const content = layer?.nextElementSibling
    if (!layer || !surface || !content) return

    const port = scrollParent(surface)
    const header = document.querySelector<HTMLElement>('.xelay-app-header')
    const scrollTarget = port ?? window
    const preference = window.matchMedia('(prefers-reduced-motion: reduce)')
    const offset = () => port ? port.scrollTop : window.scrollY
    let frame = 0
    let dirty = true
    let start = 0, peak = 0, stop = 0
    let previous = -1

    function measure() {
      if (!surface || !content || !layer) return
      const height = port?.clientHeight ?? document.documentElement.clientHeight
      if (port) layer.style.setProperty('--od-light-height', height + 'px')
      const viewTop = port ? port.getBoundingClientRect().top + port.clientTop : 0
      const headerBox = header?.getBoundingClientRect()
      const inset = headerBox ? Math.max(0, Math.min(headerBox.height, headerBox.bottom - viewTop)) : 0
      const scroll = offset()
      const top = (element: Element) => scroll + element.getBoundingClientRect().top - viewTop
      start = Math.max(0, top(surface))
      // Mixed feeds can show internships and events before the first vacancy.
      const anchor = content.querySelector('.od-work-job') ?? content.querySelector('.op-student-card')
      const heading = content.querySelector('.od-feed-heading')
      const maxScroll = (port ?? document.documentElement).scrollHeight - height
      // Finish while the card is comfortably in view, including on tall screens
      // where it cannot scroll all the way up to the header.
      const readingLine = inset + (height - inset) * .34
      stop = anchor ? Math.max(start, Math.min(top(anchor) - readingLine, maxScroll)) : start
      const duration = stop - start
      const headingOffset = heading ? top(heading) - start - height * .39 : duration * .5
      peak = start + Math.min(duration * .74, Math.max(duration * .34, headingOffset))
    }

    function update() {
      frame = 0
      if (!layer) return
      if (dirty) { measure(); dirty = false }
      const y = offset()
      const progress = stop <= start || preference.matches ? 0
        : y <= peak ? clamp((y - start) / (peak - start))
        : 1 + clamp((y - peak) / (stop - peak))
      if (progress === previous) return
      previous = progress
      layer.style.setProperty('--od-arrival', smooth(clamp(progress)).toFixed(3))
      layer.style.setProperty('--od-rest', smooth(clamp(progress - 1)).toFixed(3))
      layer.style.setProperty('--od-pass', (Math.sin(Math.PI * progress / 2) ** 2).toFixed(3))
      layer.style.setProperty('--od-travel', ((progress - 1) * 38).toFixed(2) + '%')
    }

    function schedule() {
      if (!frame) frame = requestAnimationFrame(update)
    }
    function remeasure() { dirty = true; schedule() }
    function motionChanged() {
      scrollTarget.removeEventListener('scroll', schedule)
      if (!preference.matches) scrollTarget.addEventListener('scroll', schedule, { passive: true })
      remeasure()
    }

    const resize = new ResizeObserver(remeasure)
    resize.observe(content)
    if (header) resize.observe(header)
    if (port) resize.observe(port)
    // Reordering or filtering can move the anchor without changing the page height.
    const listChanges = new MutationObserver(remeasure)
    listChanges.observe(content, { childList: true, subtree: true })
    window.addEventListener('resize', remeasure)
    preference.addEventListener('change', motionChanged)
    motionChanged()
    return () => {
      cancelAnimationFrame(frame)
      resize.disconnect()
      listChanges.disconnect()
      scrollTarget.removeEventListener('scroll', schedule)
      window.removeEventListener('resize', remeasure)
      preference.removeEventListener('change', motionChanged)
    }
  }, [])

  return <div ref={ref} className="od-catalogue-light" aria-hidden="true">
    <span className="od-light-arrival" /><span className="od-light-pass" /><span className="od-light-rest" />
  </div>
}
