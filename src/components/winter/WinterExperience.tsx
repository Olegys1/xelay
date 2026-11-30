import { lazy, Suspense } from 'react'
import { useOnboarding } from '../../context/OnboardingContext'
import { useAuth } from '../../context/AuthContext'
import { useWinterCampaign } from '../../hooks/useWinterCampaign'
import { winterRouteAllowed } from '../../lib/winterCampaign'
import { useTheme } from '../../context/ThemeContext'
import { wantsWinterTheme } from '../../lib/dailyTheme'
import './winterPlatform.css'

const WinterAmbient = lazy(() => import('./WinterAmbient').then(module => ({ default: module.WinterAmbient })))

export function WinterExperience({ pathname, blocked = false }: { pathname: string; blocked?: boolean }) {
  const { suspended } = useOnboarding()
  const { authUser } = useAuth()
  const { now, decorationsAvailable } = useWinterCampaign()
  const { preference } = useTheme()
  const decorationsEnabled = wantsWinterTheme(preference, decorationsAvailable)
  if ((!decorationsEnabled && !decorationsAvailable) || !winterRouteAllowed(pathname)) return null
  return <>{decorationsEnabled && <span hidden className="winter-theme-skin" aria-hidden="true"/>}{!suspended && !blocked && <Suspense fallback={null}><WinterAmbient now={now} pathname={pathname} userId={authUser?.id || null} decorationsEnabled={decorationsEnabled}/></Suspense>}</>
}
