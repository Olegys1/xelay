import spefLogo from '../assets/badges/spef-white.png'

// Decorative assignment only: this list must never be used for authorization.
const spefRecipients = new Set(['877cb1fe-62f2-4ed7-a076-e3e03be4b469'])

export function PersonalProfileBadge({ userId }: { userId?: string }) {
  if (!userId || !spefRecipients.has(userId)) return null
  return <span title="СПЕФ" className="inline-flex h-6 w-14 shrink-0 items-center justify-center align-middle">
    <img src={spefLogo} alt="СПЕФ" width={56} height={20} draggable={false}
      className="h-5 w-14 select-none object-contain brightness-0 dark:brightness-100" />
  </span>
}
