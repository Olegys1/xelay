import { useMemo, useState } from 'react'
import { ArrowLeft, Eye } from 'lucide-react'
import { createAdminStudentPreviewRepository } from '../../lib/opportunities/adminStudentPreview'
import { LOCAL_STUDENT_PROFILE } from '../../lib/opportunities/fixtures'
import { OpportunitiesProvider, useOpportunities } from './OpportunitiesContext'
import { StudentOpportunities } from './StudentOpportunities'
import './AdminStudentPreview.css'

const profileSeed = { ...LOCAL_STUDENT_PROFILE, weeklyLessons: [
  { day: 2, start: '09:40', end: '11:00' }, { day: 4, start: '14:30', end: '15:50' },
] }

export default function AdminStudentPreview({ onClose }: { onClose: () => void }) {
  const { data } = useOpportunities()
  const [approved, setApproved] = useState(true)
  const actor = data.actor
  const repository = useMemo(
    () => actor.role === 'admin' ? createAdminStudentPreviewRepository(actor, approved) : null,
    [actor.id, actor.role, approved],
  )
  if (!repository) return null
  return <section aria-label="Перегляд можливостей студента">
    <header className="op-admin-preview-bar">
      <div><strong><Eye size={18} aria-hidden="true" />Перегляд студента</strong>
        <p>Демонстраційні дані. Можна заповнювати резюме, зберігати пропозиції та пробувати відгуки. Листи не надсилаються. Зміни зникають після виходу або зміни прикладу.</p>
      </div>
      <label>Приклад
        <select value={approved ? 'approved' : 'new'} onChange={event => setApproved(event.target.value === 'approved')}>
          <option value="approved">Каталог відкрито</option>
          <option value="new">Резюме ще не схвалено</option>
        </select>
      </label>
      <button type="button" onClick={onClose}><ArrowLeft size={16} aria-hidden="true" />До керування</button>
    </header>
    <OpportunitiesProvider key={String(approved)} repository={repository} profileSeed={profileSeed}>
      <StudentOpportunities />
    </OpportunitiesProvider>
  </section>
}
