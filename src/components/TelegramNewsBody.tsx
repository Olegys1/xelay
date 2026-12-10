import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { getNewsLink } from '../lib/news'

export function TelegramPhoto({ path, className = 'my-5 h-auto max-h-[720px] max-w-full rounded-2xl object-contain' }: { path: string; className?: string }) {
  const [url, setUrl] = useState('')
  useEffect(() => {
    let active = true
    setUrl('')
    const load = async () => {
      const result = await supabase.storage.from('xelay-telegram-news-media').createSignedUrl(path, 3600)
      if (active && !result.error) setUrl(result.data?.signedUrl || '')
    }
    void load()
    const timer = setInterval(() => void load(), 50 * 60 * 1000)
    return () => { active = false; clearInterval(timer) }
  }, [path])
  return url ? <img src={url} alt="Фото з публікації Xelay" loading="lazy" className={className} /> : <span className="text-sm text-muted-foreground">Фото завантажується або недоступне</span>
}

export function TelegramNewsBody({ blocks, body, sourceUrl }: { blocks?: unknown; body: string; sourceUrl?: string | null }) {
  const source = getNewsLink(sourceUrl)
  if (!Array.isArray(blocks) || !blocks.length) return <div className="mt-6 whitespace-pre-wrap break-words text-sm leading-7 sm:text-base">{body}</div>
  return <div className="mt-6 min-w-0 space-y-4 break-words text-sm leading-7 sm:text-base">{blocks.slice(0, 300).map((block, index) => {
    if (block?.type === 'text' && typeof block.text === 'string') return <p key={index} className="whitespace-pre-wrap">{block.text}</p>
    if (block?.type === 'photo' && typeof block.path === 'string' && /^telegram\/[0-9]+\/[0-9]+-[0-9]+\.jpg$/.test(block.path)) return <TelegramPhoto key={`${index}:${block.path}`} path={block.path} />
    if (block?.type === 'external' && source) return <a key={index} href={source} target="_blank" rel="noopener noreferrer" className="block rounded-xl border border-border bg-muted/40 p-4 text-primary hover:bg-muted">{block.mediaType === 'video' ? 'Переглянути відео у Telegram ↗' : 'Відкрити матеріал у Telegram ↗'}</a>
    return null
  })}</div>
}
