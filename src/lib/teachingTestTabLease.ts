export type TestTabLeaseState = 'checking' | 'owned' | 'busy' | 'unavailable'

// This coordinates tabs in one browser profile. Server authorization and
// deadlines remain responsible for the attempt across devices.
export function acquireTeachingTestTab(
  locks: LockManager | undefined,
  scope: string,
  onState: (state: TestTabLeaseState) => void,
) {
  let active = true
  let release = () => {}
  const finished = new Promise<void>(resolve => { release = resolve })
  onState('checking')
  if (!locks || !scope) {
    onState('unavailable')
  } else {
    void locks.request(`xelay:teaching-test:${scope}`, { ifAvailable: true }, async lock => {
      if (!active) return
      if (!lock) { onState('busy'); return }
      onState('owned')
      await finished
    }).catch(() => { if (active) onState('unavailable') })
  }
  return () => { active = false; release() }
}
