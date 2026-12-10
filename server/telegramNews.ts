import { createHash, timingSafeEqual } from 'node:crypto'
import { mediaMaintenanceClient } from './mediaMaintenance.js'
import { authenticateRequest, enforceSameOrigin } from './billing.js'
import { applyUpdates, emptyState, CHANNEL_ID } from '../scripts/telegram-news/core.mjs'

const BUCKET = 'xelay-telegram-news-media'
export function validTelegramSecret(value: unknown, expected: string) {
  if (typeof value !== 'string' || value.length > 256 || expected.length < 32) return false
  const hash = (s: string) => createHash('sha256').update(s).digest()
  return timingSafeEqual(hash(value), hash(expected))
}
async function photoBytes(token: string, fileId: string) {
  const result = await fetch(`https://api.telegram.org/bot${token}/getFile`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ file_id: fileId }), signal: AbortSignal.timeout(8000) })
  const info = await result.json()
  const path = info.result?.file_path
  if (!info.ok || typeof path !== 'string' || path.includes('..') || !/^[a-zA-Z0-9_/.-]+$/.test(path) || info.result.file_size > 10485760) throw Error('TELEGRAM_PHOTO_UNAVAILABLE')
  const response = await fetch(`https://api.telegram.org/file/bot${token}/${path}`, { redirect: 'error', signal: AbortSignal.timeout(10000) })
  if (!response.ok || !response.body) throw Error('TELEGRAM_PHOTO_UNAVAILABLE')
  const reader = response.body.getReader(), chunks: Buffer[] = []
  let size = 0
  try { while (true) { const { done, value } = await reader.read(); if (done) break; size += value.length; if (size > 10485760) throw Error('PHOTO_TOO_LARGE'); chunks.push(Buffer.from(value)) } }
  finally { await reader.cancel().catch(() => {}) }
  const bytes = Buffer.concat(chunks)
  if (bytes[0] !== 255 || bytes[1] !== 216 || bytes[2] !== 255) throw Error('INVALID_JPEG')
  return bytes
}
export async function publishTelegramKey(service: ReturnType<typeof mediaMaintenanceClient>, key: string, token: string) {
  const deadline = Date.now() + 42000
  const source = await service.from('telegram_news_sources').select('paused').eq('channel_id', CHANNEL_ID).single()
  if (source.error) throw Error('SOURCE_UNAVAILABLE')
  if (source.data.paused) return { state: 'paused' }
  const rows = await service.from('telegram_news_messages').select('payload,revision,message_id').eq('channel_id', CHANNEL_ID).eq('source_key', key).order('update_id')
  if (rows.error || !rows.data?.length) throw Error('MESSAGE_UNAVAILABLE')
  const revision = Math.max(...rows.data.map(row => Number(row.revision)))
  const previous = await service.from('telegram_news_imports').select('revision,state,post_id').eq('channel_id', CHANNEL_ID).eq('source_key', key).maybeSingle()
  if (previous.error) throw Error('IMPORT_UNAVAILABLE')
  if (previous.data && Number(previous.data.revision) >= revision) return { state: previous.data.state, duplicate: true }
  const normalized = applyUpdates(emptyState(), rows.data.map(row => row.payload))
  const post: any = normalized.posts[key]
  if (!post || post.status === 'unsupported') return { state: 'unsupported' }
  const blocks: any[] = []
  for (const message of Object.values(post.messages) as any[]) {
    let photoIndex = 0
    const mediaRevision = rows.data.find(row => Number(row.message_id) === message.id)!.revision
    for (const block of message.blocks) {
      if (block.type === 'text') blocks.push({ type: 'text', text: block.text })
      else if (block.type === 'photo') {
        const path = `telegram/${message.id}/${mediaRevision}-${photoIndex++}.jpg`
        if (Date.now() > deadline) throw Error('RETRY_REMAINING_MEDIA')
        const folder = path.slice(0, path.lastIndexOf('/')), filename = path.slice(path.lastIndexOf('/') + 1)
        const existing = await service.storage.from(BUCKET).list(folder, { search: filename, limit: 100 })
        if (existing.error) throw Error('MEDIA_LOOKUP_FAILED')
        if (existing.data?.some(file => file.name === filename)) { blocks.push({ type: 'photo', path }); continue }
        const bytes = await photoBytes(token, block.photo.fileId)
        const uploaded = await service.storage.from(BUCKET).upload(path, bytes, { contentType: 'image/jpeg', upsert: false })
        if (uploaded.error && !['409', 'Duplicate'].includes(String((uploaded.error as any).statusCode))) throw Error('MEDIA_UPLOAD_FAILED')
        blocks.push({ type: 'photo', path })
      } else blocks.push({ type: 'external', mediaType: block.mediaType, size: block.size || 0 })
    }
  }
  const payload = { title: post.title.length >= 3 ? post.title : 'Новина Xelay', body: post.body || 'Медіапублікація Xelay', blocks, sourceUrl: post.sourceUrl, hashtag: /(^|\s)#xelay(?=$|[\s.,!?:;])/iu.test(post.body) }
  const saved = await service.rpc('xelay_telegram_news_ingest', { p_channel: CHANNEL_ID, p_key: key, p_revision: revision, p_payload: payload })
  if (saved.error) throw Error('NEWS_SAVE_FAILED')
  return saved.data
}
export async function handleTelegramNews(req: any, res: any) {
  res.setHeader('Cache-Control', 'no-store, private')
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  if (!process.env.TELEGRAM_NEWS_BOT_TOKEN) return res.status(503).json({ error: 'Import unavailable' })
  const token = process.env.TELEGRAM_NEWS_BOT_TOKEN
  try {
    const service = mediaMaintenanceClient()
    const supplied = req.headers?.['x-telegram-bot-api-secret-token']
    if (supplied !== undefined) {
      if (!validTelegramSecret(supplied, process.env.TELEGRAM_NEWS_WEBHOOK_SECRET || '')) return res.status(401).json({ error: 'Unauthorized' })
      const update = typeof req.body === 'string' ? JSON.parse(req.body) : req.body
      if (!update || JSON.stringify(update).length > 524288 || !Number.isSafeInteger(update.update_id)) return res.status(400).json({ error: 'Invalid update' })
      const saved = await service.rpc('xelay_telegram_news_receive', { p_update: update })
      if (saved.error) throw Error('RECEIVE_FAILED')
      if (!saved.data) return res.status(200).json({ ok: true, ignored: true })
      // Telegram retries non-2xx responses; the durable inbox survives function failures.
      if ((update.channel_post || update.edited_channel_post)?.media_group_id) await new Promise(resolve => setTimeout(resolve, 2500))
      await publishTelegramKey(service, saved.data, token)
      return res.status(200).json({ ok: true })
    }
    enforceSameOrigin(req)
    const auth = await authenticateRequest(req)
    const permission = await auth!.userClient.rpc('xelay_is_platform_news_admin')
    if (permission.error || permission.data !== true) return res.status(403).json({ error: 'Admin MFA required' })
    const latest = await service.from('telegram_news_messages').select('source_key').eq('channel_id', CHANNEL_ID).order('received_at', { ascending: false }).limit(50)
    if (latest.error) throw Error('INBOX_UNAVAILABLE')
    const keys = [...new Set((latest.data || []).map(row => row.source_key))].slice(0, 1)
    for (const key of keys) await publishTelegramKey(service, key, token)
    return res.status(200).json({ ok: true, checked: keys.length })
  } catch (error: any) {
    // Do not log fetch errors: Telegram request URLs contain the bot token.
    const status = [401, 403].includes(error?.status) ? error.status : 503
    return res.status(status).json({ error: status === 503 ? 'Import temporarily unavailable; retry later' : 'Unauthorized' })
  }
}
