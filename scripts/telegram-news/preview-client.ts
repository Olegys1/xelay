export let previewRole = 'student'
export function setPreviewRole(value: string) { previewRole = value }
async function request(action: string, args = {}) {
  const response = await fetch('/database-api', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, role: previewRole, ...args }) })
  return response.json()
}
export const supabase = {
  rpc(name: string, args: any = {}) {
    if (name === 'xelay_is_platform_news_admin') return request('capability')
    if (name === 'xelay_telegram_news_configure') return request('configure', { mode: args.p_mode, paused: args.p_paused })
    if (name === 'xelay_telegram_news_approve') return request('approve', { key: args.p_key })
    throw Error('Unsupported preview RPC')
  },
  from(table: string) {
    const run = () => request(table === 'telegram_news_sources' ? 'source' : 'queue')
    const chain = { select() { return chain }, eq() { return chain }, in() { return chain }, limit: run, maybeSingle: run }
    return chain
  },
  storage: { from() { return { async createSignedUrl(path: string) { return { data: { signedUrl: '/db-media/' + path }, error: null } } } } },
}
