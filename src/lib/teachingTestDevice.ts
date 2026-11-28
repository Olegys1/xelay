const DEVICE_PREFIX = 'xelay:test-device:v1:'

export function teachingTestDevice(owner: string, storage: Pick<Storage, 'getItem' | 'setItem'> = localStorage): string {
  if (!/^[a-f0-9-]{36}$/i.test(owner)) throw new Error('TEST_DEVICE_REQUIRED')
  const key = DEVICE_PREFIX + owner
  const existing = storage.getItem(key)
  if (existing && /^[a-f0-9]{64}$/.test(existing)) return existing
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  const token = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
  storage.setItem(key, token)
  return token
}

// The claim is used only to choose local storage. Authorization is performed by
// Supabase from the verified JWT; this decoded value grants no permissions.
export function teachingTestDeviceTransport(fetcher: typeof fetch): typeof fetch {
  return async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input))
    if (!/\/rpc\/xelay_teaching_test(?:_mutate|_question_image)?$/.test(url.pathname)) return fetcher(input, init)
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined))
    const token = headers.get('Authorization')?.replace(/^Bearer /i, '')
    let owner = ''
    try { owner = JSON.parse(atob((token?.split('.')[1] || '').replace(/-/g, '+').replace(/_/g, '/'))).sub } catch { /* fail closed below */ }
    headers.set('x-xelay-test-device', teachingTestDevice(owner))
    return fetcher(input, { ...init, headers })
  }
}
