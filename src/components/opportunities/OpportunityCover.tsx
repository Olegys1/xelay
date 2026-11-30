import { useEffect, useState } from 'react'
import { Image as ImageIcon } from 'lucide-react'
import type { OpportunityCoverFile } from '../../lib/opportunities/types'
import { useOpportunities } from './OpportunitiesContext'
import './OpportunitiesFeatures.css'

export function OpportunityCover({ cover, title = '', className = '' }: { cover?: OpportunityCoverFile | null; title?: string; className?: string }) {
  const { coverUrl, data } = useOpportunities()
  const [image, setImage] = useState<{ id: string; actor: string; url: string } | null>(null)
  useEffect(() => {
    if (!cover) return
    let active = true, url = ''
    void coverUrl(cover).then(value => { url = value; if (active) setImage({ id: cover.id, actor: data.actor.id, url }); else URL.revokeObjectURL(url) }).catch(() => { if (active) setImage(null) })
    return () => { active = false; if (url.startsWith('blob:')) URL.revokeObjectURL(url) }
  }, [cover?.id, data.actor.id])
  return image?.id === cover?.id && image?.actor === data.actor.id ? <img className={className + ' op-author-cover'} src={image.url} alt={title} loading="lazy" width={880} height={440} />
    : <span className={className + ' op-author-cover-empty'}><ImageIcon size={28} aria-hidden="true" /><span>Обкладинку ще не додано</span></span>
}

export function OpportunityCoverEditor({ cover, companyId, disabled, onChange, onBusy }: { cover?: OpportunityCoverFile | null; companyId: string; disabled: boolean; onChange: (cover: OpportunityCoverFile | null) => void; onBusy: (busy: boolean) => void }) {
  const { uploadCover, toast } = useOpportunities()
  const [uploading, setUploading] = useState(false)
  async function upload(file?: File) {
    if (!file) return
    setUploading(true); onBusy(true)
    try { onChange(await uploadCover(file, companyId)) }
    catch (e) { toast(e instanceof Error ? e.message : 'Не вдалося додати обкладинку.') }
    finally { setUploading(false); onBusy(false) }
  }
  return <section className="op-cover-editor"><strong>Обкладинка або афіша</strong><p>Завантажте власне зображення JPG, PNG або WebP до 2 МБ. Найкраще підійде пропорція 2:1.</p>
    <OpportunityCover cover={cover} />
    <label className="op-business-upload">{uploading ? 'Завантажуємо…' : 'Додати зображення'}<input disabled={disabled || uploading} type="file" accept="image/jpeg,image/png,image/webp" onChange={e => { void upload(e.target.files?.[0]); e.target.value = '' }} /></label>
    {cover && <button type="button" className="org-button org-button-outline" disabled={disabled || uploading} onClick={() => onChange(null)}>Прибрати зображення</button>}
  </section>
}
