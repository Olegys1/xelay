import { randomUUID } from 'node:crypto'
import { createCanvas, loadImage } from '@napi-rs/canvas'
import { authenticateRequest, BillingError, enforceSameOrigin, privateResponse, sendError } from './billing.js'
import { validateUploadContent } from './uploadContentValidation.js'

function boundedPng(bytes: Buffer) {
  const invalid = () => { throw new BillingError(400, 'Некоректне PNG-зображення.') }
  if (bytes.length < 45 || !bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) invalid()
  let offset = 8, count = 0, ended = false
  while (offset + 12 <= bytes.length) {
    const size = bytes.readUInt32BE(offset), type = bytes.toString('ascii', offset + 4, offset + 8)
    if (++count > 4096 || offset + size + 12 > bytes.length || ['acTL', 'fcTL', 'fdAT'].includes(type)) invalid()
    if (count === 1) {
      if (type !== 'IHDR' || size !== 13) invalid()
      const w = bytes.readUInt32BE(offset + 8), h = bytes.readUInt32BE(offset + 12)
      if (w < 320 || h < 160 || w * h > 16_000_000) invalid()
    } else if (type === 'IHDR') invalid()
    offset += size + 12
    if (type === 'IEND') { if (size !== 0 || offset !== bytes.length) invalid(); ended = true; break }
  }
  if (!ended) invalid()
}

export async function normalizeOpportunityCover(data: unknown, mime: unknown): Promise<Buffer> {
  const ext = ({ 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' } as Record<string, string>)[String(mime)]
  if (!ext || typeof data !== 'string' || data.length > 2_796_204 || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) throw new BillingError(400, 'Додайте JPG, PNG або WebP до 2 МБ.')
  const bytes = Buffer.from(data, 'base64')
  if (bytes.length < 12 || bytes.length > 2 * 1024 * 1024 || bytes.toString('base64') !== data) throw new BillingError(400, 'Некоректний файл зображення.')
  // Flat poster PNGs legitimately compress above the generic document ratio limit.
  // Bound dimensions/chunks before native decoding, and store only re-encoded WebP.
  try { if (ext === 'png') boundedPng(bytes); else await validateUploadContent(bytes, ext, String(mime)) } catch { throw new BillingError(400, 'Файл пошкоджений або має непідтримуваний формат.') }
  const source = await loadImage(bytes)
  if (source.width < 320 || source.height < 160 || source.width * source.height > 16_000_000) throw new BillingError(400, 'Потрібне зображення від 320 × 160, не більше 16 мегапікселів.')
  const scale = Math.min(1, 1600 / Math.max(source.width, source.height))
  const canvas = createCanvas(Math.round(source.width * scale), Math.round(source.height * scale))
  canvas.getContext('2d').drawImage(source, 0, 0, canvas.width, canvas.height)
  // Re-encoding discards location/EXIF and trailing content. No external URLs are fetched.
  const output = await canvas.encode('webp', 84)
  if (output.length > 2 * 1024 * 1024) throw new BillingError(400, 'Спробуйте зображення меншого розміру.')
  await validateUploadContent(output, 'webp', 'image/webp')
  return output
}
export async function handleOpportunitiesCover(req: any, res: any) {
  privateResponse(res)
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  try {
    enforceSameOrigin(req)
    const auth = await authenticateRequest(req)
    const raw = typeof req.body === 'string' ? req.body : JSON.stringify(req.body)
    if (!raw || Buffer.byteLength(raw) > 2_800_000) throw new BillingError(413, 'Зображення завелике.')
    const body = JSON.parse(raw)
    const uuid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
    if (!auth || !body || !['upload', 'view'].includes(body.action) || !uuid.test(body.action === 'upload' ? body.companyId : body.id)) throw new BillingError(400, 'Некоректний запит.')
    const access = await auth.userClient.rpc('xelay_opportunities_cover_access', { p_company: body.action === 'upload' ? body.companyId : null, p_id: body.action === 'view' ? body.id : null })
    if (access.error || !access.data) throw new BillingError(403, 'Немає доступу до цього зображення.')
    const bucket = auth.service.storage.from('opportunities-covers')
    if (body.action === 'view') {
      const result = await bucket.download(access.data.path)
      if (result.error || !result.data || result.data.size > 2 * 1024 * 1024) throw new BillingError(404, 'Зображення недоступне.')
      res.setHeader('Content-Type', 'image/webp'); res.setHeader('Content-Disposition', 'inline'); res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox")
      return res.status(200).send(Buffer.from(await result.data.arrayBuffer()))
    }
    const bytes = await normalizeOpportunityCover(body.data, body.mime)
    const id = randomUUID(), path = body.companyId + '/' + id + '.webp'
    const uploaded = await bucket.upload(path, bytes, { contentType: 'image/webp', upsert: false, cacheControl: '0' })
    if (uploaded.error) throw new BillingError(503, 'Не вдалося зберегти обкладинку.')
    const registered = await auth.service.rpc('xelay_opportunities_cover_register', { p_id: id, p_user: auth.user.id, p_company: body.companyId, p_name: typeof body.name === 'string' ? body.name.slice(0, 160) : 'Обкладинка' })
    if (registered.error) { await bucket.remove([path]); throw new BillingError(409, 'Не вдалося прикріпити обкладинку. Оновіть сторінку.') }
    return res.status(200).json(registered.data)
  } catch (error) { return sendError(res, error) }
}
