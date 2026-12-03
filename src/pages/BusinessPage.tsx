import { useState } from 'react'
import { Link } from '@tanstack/react-router'
import { useAuth } from '../context/AuthContext'
import { CompanyAccountPanel } from '../components/opportunities/CompanyAccountPanel'
import {BusinessRuntime} from '../components/business/BusinessRuntime'
import '../components/opportunities/Opportunities.css'

export function BusinessPage() {
  const { authUser, isLoading, refreshUser, signOut, authReadEpoch, authReadBlocked } = useAuth()
  const [error, setError] = useState('')
  async function leave() { try { setError(''); await signOut() } catch { setError('Не вдалося вийти. Спробуйте ще раз.') } }
  if (isLoading) return <main className="op-empty" role="status">Готуємо ваш кабінет…</main>
  if (!authUser) return <main className="op-business-entry"><Link to="/" className="org-wordmark">Xelay</Link><CompanyAccountPanel mode="supabase" onReady={() => { void refreshUser() }} /><Link to="/opportunities" className="op-button op-button-secondary">Шукаю роботу або навчання</Link></main>
  if (authReadBlocked) return <main className="op-empty" role="status">Підтвердьте вхід, щоб відкрити кабінет.</main>
  return <><BusinessRuntime key={`${authUser.id}:${authReadEpoch}`} surface="business" onSignOut={() => void leave()} />{error && <p className="op-toast" role="alert">{error}</p>}</>
}
