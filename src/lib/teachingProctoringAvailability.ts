/** Experimental proctoring is retained only in the local preview. */
export function localTeachingProctoring(hostname = typeof window === 'undefined' ? '' : window.location.hostname) {
  return ['localhost', '127.0.0.1', '[::1]'].includes(hostname)
}
