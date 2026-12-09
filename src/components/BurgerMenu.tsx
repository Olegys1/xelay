import { useEffect, useRef } from 'react'
import { useNavigate } from '@tanstack/react-router'
import {
  X,
  Home,
  Newspaper,
  CalendarCheck,
  Sparkles,
  Heart,
  User,
  ChevronRight,
  CircleHelp,
  UsersRound,
  BriefcaseBusiness,
  BookOpen,
  ExternalLink,
  Wrench,
  Search,
  Snowflake,
  MessagesSquare,
  ArrowUpRight,
} from 'lucide-react'
import { useAuth } from '../context/AuthContext'
import { useNewsUnread } from '../context/NewsUnreadContext'
import { openPlatformGuide } from '../lib/onboarding'
import { useWinterCampaign } from '../hooks/useWinterCampaign'
import { CATEGORIES, categoryToSlug } from '../types'
import { SPEF_CATEGORY } from '../lib/facultyParliament'
import { useFacultyParliament } from '../hooks/useFacultyParliament'
import { CategoryIcon } from './CategoryIcon'
import { FacultyParliamentLink } from './FacultyParliamentLink'
import { ThemeToggle } from './ThemeToggle'
import { useTheme } from '../context/ThemeContext'
import { wantsWinterTheme } from '../lib/dailyTheme'
import './winter/winterDrawer.css'
import './community/communityEntry.css'
import { XelayLogo } from './XelayLogo'
import { GroupQuickAccess } from './GroupQuickAccess'
import { categoryLabel } from '../translations/categories'
import { useTranslation }
  from '../hooks/useTranslation'

interface BurgerMenuProps {
  isOpen: boolean
  onClose: () => void
}



export function BurgerMenu({ isOpen, onClose }: BurgerMenuProps) {
  const { started: winterStarted, decorationsAvailable } = useWinterCampaign()
  const { preference } = useTheme()
  const winterMenu = wantsWinterTheme(preference, decorationsAvailable)
  const menuRef = useRef<HTMLElement>(null)
  const { isAuthenticated, authUser, xelayUser } = useAuth()
  const parliament = useFacultyParliament(isOpen)
  const { hasUnread: hasUnreadNews } = useNewsUnread()
  const { t } =
  useTranslation()
  const mainMenuItems = [
  {
    label: t('home'),
    icon: Home,
    path: '/',
  },

  {
    label: 'Новини',
    icon: Newspaper,
    path: '/news',
  },

  {
    label: t('profile'),
    icon: User,
    path: '/profile',
  },
  { label: 'Органайзер', icon: CalendarCheck, path: '/organizer' },
  ...(isAuthenticated?[{label:'Мій навчальний простір',icon:BookOpen,path:'/learning'}]:[]),
  { label: 'Навчальні групи', icon: UsersRound, path: '/groups' },
  ...(isAuthenticated ? [{ label: 'Викладання', icon: BookOpen, path: '/teaching' }] : []),
  { label: 'Можливості', icon: BriefcaseBusiness, path: '/opportunities' },
  { label: 'Пошук', icon: Search, path: '/search' },
  { label: 'Корисні інструменти', icon: Wrench, path: '/tools' },
  { label: 'Моя підписка', icon: Sparkles, path: '/subscription' },
  { label: 'Підтримати команду', icon: Heart, path: '/support' },
  ...(winterStarted ? [{ label: 'Зима в Xelay', icon: Snowflake, path: '/winter' }] : []),

]
  const navigate = useNavigate()

  useEffect(() => {
    if (!isOpen) return
    const previous = document.activeElement as HTMLElement | null
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    menuRef.current?.focus({ preventScroll: true })
    return () => {
      document.body.style.overflow = previousOverflow
      if (previous?.isConnected) previous.focus({ preventScroll: true })
    }
  }, [isOpen])

const handleNav = (path: string) => {
  // Quick links include a query string; href lets the router parse it as search.
  void navigate({ href: path })

  onClose()
}

const handleCategoryNav = (cat: string) => {
  navigate({
    to: `/category/${categoryToSlug(cat)}`,
  })

  onClose()
}

  if (!isOpen) return null

  return (
    <>
      {/* Overlay */}
      <div
        className="xelay-dialog-backdrop fixed inset-0 z-40 bg-foreground/40 backdrop-blur-sm"
        onClick={onClose}
        aria-hidden="true"
      />
      {/* Menu Panel */}
      <aside
        ref={menuRef}
        data-winter-menu={winterMenu || undefined}
        tabIndex={-1}
        className="xelay-drawer fixed inset-y-0 left-0 z-50 w-80 max-w-full bg-background border-r border-border flex flex-col overflow-y-auto outline-none"
        role="dialog"
        aria-modal="true"
        aria-label="Меню навігації"
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault()
            event.stopPropagation()
            onClose()
            return
          }
          if (event.key !== 'Tab') return
          const items = Array.from(menuRef.current?.querySelectorAll<HTMLElement>('button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]') || [])
            .filter((item) => item.tabIndex >= 0 && item.offsetParent !== null)
          const first = items[0]; const last = items[items.length - 1]
          if (!first) { event.preventDefault(); return }
          if (event.shiftKey && (document.activeElement === first || document.activeElement === menuRef.current)) {
            event.preventDefault(); last.focus()
          } else if (!event.shiftKey && (document.activeElement === last || document.activeElement === menuRef.current)) {
            event.preventDefault(); first.focus()
          }
        }}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-8 py-6 border-b border-border sticky top-0 bg-background z-10">
          <button
            type="button"
            className="shrink-0 transition-opacity hover:opacity-70 xelay-btn"
            onClick={() => handleNav('/')}
            aria-label="Xelay — на головну"
          >
            <XelayLogo className="h-12 w-[120px]" />
          </button>
          <div className="flex shrink-0 items-center gap-1">
            <ThemeToggle />
            <button
              onClick={onClose}
              className="p-2 rounded-full hover:bg-muted transition-colors xelay-btn"
              aria-label="Закрити меню"
            >
              <X size={20} className="text-foreground" />
            </button>
          </div>
        </div>

        <nav className="community-entry" aria-label="Спільнота Xelay">
          <a className="community-entry-card" href="/community" onClick={(event) => {
            if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
            event.preventDefault(); handleNav('/community')
          }}>
            <span className="community-entry-icon"><MessagesSquare size={24} aria-hidden="true" /></span>
            <span className="community-entry-copy"><strong>Спільнота</strong><span>Твій факультет. Твій університет.</span></span>
            <ArrowUpRight size={20} className="community-entry-arrow" aria-hidden="true" />
            <span className="community-entry-footer">Запитання, ідеї та розмови<ChevronRight size={15} aria-hidden="true" /></span>
          </a>
        </nav>

        {isAuthenticated && authUser && xelayUser?.id === authUser.id && <GroupQuickAccess key={authUser.id}
          userId={authUser.id} isTeacher={xelayUser.isTeacher || xelayUser.accountType === 'teacher'} onNavigate={handleNav} />}

        {/* Main nav items */}
        {winterMenu && <div className="winter-menu-season"><Snowflake size={16} aria-hidden="true"/><span>Зима у Xelay</span><span aria-hidden="true">✦</span></div>}
        <nav className="py-4 px-6 flex flex-col gap-1">
          {mainMenuItems.map((item) => (
            <button
              key={item.path}
              onClick={() => handleNav(item.path)}
              className="flex items-center gap-5 px-4 py-3.5 rounded-lg text-left
                         text-foreground hover:bg-muted transition-colors group w-full xelay-btn"
            >
              <item.icon
                size={20}
                className="text-muted-foreground group-hover:text-foreground transition-colors"
              />
              <span className="text-base font-medium">{item.label}{item.path === '/news' && hasUnreadNews && <span className="ml-2 inline-flex items-center align-middle" title="Є непрочитані новини"><span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-full bg-red-500" /><span className="sr-only"> — є нові непрочитані новини</span></span>}</span>
            </button>
          ))}
          <a href="/guides/" target="_blank" rel="noopener noreferrer" onClick={onClose}
            className="flex min-h-11 items-center gap-5 rounded-lg px-4 py-3.5 text-left text-foreground hover:bg-muted">
            <BookOpen size={20} className="text-muted-foreground" /><span className="text-base font-medium">Посібники<span className="sr-only"> — відкриються в новій вкладці</span></span>
          </a>
          {isAuthenticated && <button type="button" onClick={() => { onClose(); openPlatformGuide() }} className="flex min-h-11 items-center gap-5 rounded-lg px-4 py-3.5 text-left text-foreground hover:bg-muted">
            <CircleHelp size={20} className="text-muted-foreground" /><span className="text-base font-medium">Як користуватися Xelay</span>
          </button>}
        </nav>

        {/* Preserve access to original discussions. */}
        <details className="community-legacy px-6 pb-4">
          <summary>Попередні обговорення<ChevronRight size={16} aria-hidden="true" /></summary>
          <button type="button" onClick={() => handleNav('/categories')} className="community-legacy-all">Усі попередні теми<ArrowUpRight size={15} aria-hidden="true" /></button>
          <div className="flex flex-col gap-0.5">
            {CATEGORIES.map((cat) => {
              if (cat === SPEF_CATEGORY && parliament?.kind !== 'spef') {
                return parliament && <FacultyParliamentLink key={cat} entry={parliament} onClick={onClose}
                  className="flex w-full items-center gap-3 rounded-lg px-4 py-2.5 text-left text-foreground transition-colors hover:bg-muted">
                  <UsersRound size={24} className="shrink-0 text-primary" aria-hidden="true" />
                  <span className="min-w-0 flex-1 break-words text-sm font-medium leading-snug">
                    {parliament.title}
                    {parliament.kind === 'news' && <small className="mt-0.5 block text-xs font-normal text-muted-foreground">Новини підрозділу</small>}
                  </span>
                  {parliament.kind === 'external' && <ExternalLink size={14} className="shrink-0 text-muted-foreground" aria-hidden="true" />}
                </FacultyParliamentLink>
              }
              return (
                <button
                  key={cat}
                  onClick={() => handleCategoryNav(cat)}
                  className="flex items-center gap-3 px-4 py-2.5 rounded-lg text-left
                             text-foreground hover:bg-muted transition-colors group w-full xelay-btn"
                >
                  <CategoryIcon category={cat} className="h-6 w-6 text-base" />
                  <span className="min-w-0 text-sm font-medium flex-1 break-words leading-snug">{categoryLabel(cat)}</span>
                  <ChevronRight
                    size={14}
                    className="text-muted-foreground/0 group-hover:text-muted-foreground transition-colors flex-shrink-0"
                  />
                </button>
              )
            })}
          </div>
        </details>

        {/* Footer */}
        <div className="px-8 py-6 border-t border-border mt-auto">
          <p className="text-xs text-muted-foreground tracking-wide uppercase">
            {t('knowledgePlatform')}
          </p>
        </div>
      </aside>
    </>
  )
}
