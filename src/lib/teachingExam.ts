import { supabase } from './supabase'
import { teachingTestDevice } from './teachingTestDevice'

export async function teachingExamRequest(action: string, payload: Record<string, unknown>, signal?: AbortSignal) {
  signal?.throwIfAborted()
  const { data, error } = await supabase.auth.getSession()
  if (error || !data.session) throw new Error('TEST_DEVICE_REQUIRED')
  const session = data.session
  const body = JSON.stringify({ action, payload, device: teachingTestDevice(session.user.id) })
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(body))
  const hash = Array.from(new Uint8Array(digest), value => value.toString(16).padStart(2, '0')).join('')
  const query = new URLSearchParams({ t: String(Date.now()), n: crypto.randomUUID(), h: hash })
  const response = await fetch('/api/teaching-exam?' + query, {
    method: 'POST', headers: { Authorization: 'Bearer ' + session.access_token, 'Content-Type': 'application/json' },
    body, cache: 'no-store', credentials: 'same-origin', redirect: 'error',
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(25000)]) : AbortSignal.timeout(25000),
  })
  const result = await response.json()
  if (!response.ok) throw new Error(result.error || 'TEST_EXAM_UNAVAILABLE')
  return result
}
