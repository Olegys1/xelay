// Run after editing inline structured data or the static SEO renderer.
import { readFile, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { publicPageBody, renderSeoHtml, seoStaticDocuments } from '../publicSeoHtml.ts'
import { metadataForPath } from '../../src/lib/seo.ts'
const path = new URL('../../vercel.json', import.meta.url)
const config = JSON.parse(await readFile(path, 'utf8'))
const html = await readFile(new URL('../../index.html', import.meta.url), 'utf8')
const generated = renderSeoHtml(html, metadataForPath('/'), publicPageBody('/'))
const documents = [html, generated, ...seoStaticDocuments(generated).values()]
const hashes = [...new Set(documents.flatMap(document => [...document.matchAll(/<script\b(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)]).flatMap((m) => {
  const lf = m[1].replaceAll('\r\n','\n')
  return [lf,lf.replaceAll('\n','\r\n')].map((content) => `'sha256-${createHash('sha256').update(content).digest('base64')}'`)
}))]
const headers = config.headers.find((entry) => entry.source === '/(.*)').headers
const security = {
  'Content-Security-Policy': `default-src 'self'; script-src 'self' ${hashes.join(' ')}; script-src-attr 'none'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' data: https://fonts.gstatic.com; img-src 'self' https: data: blob:; media-src 'self' https: data: blob:; connect-src 'self' https://*.supabase.co wss://*.supabase.co; frame-src https://secure.wayforpay.com; form-action 'self' https://secure.wayforpay.com; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; upgrade-insecure-requests`,
  'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'camera=(self), microphone=(self), geolocation=(), payment=(self "https://secure.wayforpay.com")',
}
for (const [key,value] of Object.entries(security)) {
  const previous = headers.find((header) => header.key === key)
  if (previous && key === 'Content-Security-Policy') {
    // Preserve provider domains and unrelated restrictions. Only the trusted
    // generated inline-script hashes are refreshed.
    previous.value = previous.value.replace(/(^|;)\s*script-src\s+([^;]*)/, (_, prefix, sources) =>
      `${prefix} script-src ${sources.replace(/'sha256-[^']+'\s*/g, '').trim()} ${hashes.join(' ')}`)
  }
  else if (previous) continue
  else headers.push({key,value})
}
if (!config.headers.some((entry) => entry.source === '/api/(.*)')) config.headers.push({ source: '/api/(.*)', headers: [{ key: 'Cache-Control', value: 'no-store' }] })
await writeFile(path, JSON.stringify(config,null,2) + '\n')
