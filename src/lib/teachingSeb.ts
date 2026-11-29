export type SebSession = { test_id: string; group_id: string; user_id: string }
export function teachingSebDevice(storage: Pick<Storage, 'getItem' | 'setItem'> = localStorage) {
  const key = 'xelay:seb-device:v1'
  const previous = storage.getItem(key)
  if (previous && /^[a-f0-9]{64}$/.test(previous)) return previous
  const value = Array.from(crypto.getRandomValues(new Uint8Array(32)), b => b.toString(16).padStart(2, '0')).join('')
  storage.setItem(key, value)
  return value
}
export async function teachingSebRequest(action: string, payload: Record<string, unknown> = {}, signal?: AbortSignal, ticket?: string) {
  const body = JSON.stringify({ action, payload, device: teachingSebDevice(), ...(ticket ? { ticket } : {}) })
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(body))
  const h = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('')
  const query = new URLSearchParams({ t: String(Date.now()), n: crypto.randomUUID(), h })
  const response = await fetch('/api/teaching-seb?' + query, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body,
    credentials: 'same-origin', cache: 'no-store', redirect: 'error',
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(25000)]) : AbortSignal.timeout(25000),
  })
  const data = await response.json()
  if (!response.ok) throw Error(data.error || 'TEST_EXAM_UNAVAILABLE')
  if (data.access_error) throw Error(data.access_error)
  return data
}
