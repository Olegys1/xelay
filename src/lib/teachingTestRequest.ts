// A lost response is not proof that a mutation failed. Callers reconcile with
// the server before retrying; optimistic versions keep late writes safe.
export async function teachingTestRequest<T>(run: (signal: AbortSignal) => PromiseLike<T>, timeoutMs = 15000): Promise<T> {
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      Promise.resolve().then(() => run(controller.signal)),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(new Error('TEST_REQUEST_TIMEOUT'))
          controller.abort()
        }, timeoutMs)
      }),
    ])
  } finally { if (timer !== undefined) clearTimeout(timer) }
}
