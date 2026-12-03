/** Never enable the experiment from request headers or a client-supplied origin. */
export function localTeachingProctoring(origin: string | undefined, hosted = process.env.VERCEL === '1') {
  if (hosted || !origin) return false
  try { return ['localhost', '127.0.0.1', '[::1]'].includes(new URL(origin).hostname) }
  catch { return false }
}
