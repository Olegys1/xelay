import { useState } from 'react'
import { MailPlus, Users, ShieldCheck } from 'lucide-react'
import { useOpportunities } from '../opportunities/OpportunitiesContext'
import { CareerModal, Field } from '../opportunities/shared'
import type { Company, CompanyMembership } from '../../lib/opportunities/types'

const labels = { owner: 'Власник', editor: 'Редактор публікацій', recruiter: 'Менеджер заявок' }
export function OrganizationTeam({ company }: { company?: Company }) {
  const { data, execute, busy, toast, localPreview } = useOpportunities()
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<'editor' | 'recruiter'>('editor')
  const [remove, setRemove] = useState<CompanyMembership | null>(null)
  if (!company) return <p>Спочатку створіть профіль організації.</p>
  const owner = company.ownerId === data.actor.id || data.actor.role === 'admin'
  const members = data.members.filter(item => item.companyId === company.id && item.status !== 'revoked')
  return <section className="xb-team">
    <header className="org-page-title"><div><span className="org-eyebrow">СПІЛЬНИЙ ПРОСТІР</span><h1>Ваша команда</h1><p>Окремий вхід для кожного. Доступ тільки до потрібних розділів.</p></div><Users size={28} /></header>
    <div className="xb-team-list">{members.map(member => <article key={member.id}><div className="org-avatar">{member.email.slice(0, 1).toUpperCase() || 'X'}</div><div><strong>{member.email || company.contactName}</strong><p>{labels[member.role]} · {member.status === 'pending' ? 'Очікує прийняття' : 'Доступ надано'}</p></div>{owner && member.role !== 'owner' && <button className="org-button org-button-outline" onClick={() => setRemove(member)}>Відкликати доступ</button>}</article>)}</div>
    {owner && <form className="xb-team-invite" onSubmit={async event => { event.preventDefault(); if (await execute({ type: 'company.invite', companyId: company.id, email, role })) { setEmail(''); toast(localPreview ? 'Запрошення збережено локально. Лист не надсилався.' : 'Запрошення створено.') } }}>
      <h2><MailPlus size={22} />Запросити колегу</h2><div className="org-form-grid"><Field label="Робоча пошта"><input required type="email" autoComplete="email" maxLength={254} value={email} onChange={event => setEmail(event.target.value)} /></Field><Field label="Доступ"><select value={role} onChange={event => setRole(event.target.value as typeof role)}><option value="editor">Публікації</option><option value="recruiter">Заявки та переписка</option></select></Field></div><p>Редактор працює з публікаціями. Менеджер заявок бачить кандидатів та відповідає їм.</p><button className="org-button" disabled={busy}>Створити запрошення</button>{localPreview && <small>У локальному прикладі запрошення на student@example.com доступне в ролі студента. Листи не надсилаються.</small>}
    </form>}
    <p className="xb-inline-note"><ShieldCheck size={17} />Відкликання доступу зберігає публікації та історію розмов.</p>
    {remove && <CareerModal title="Відкликати доступ?" onClose={() => setRemove(null)}><p>{remove.email} більше не матиме доступу до організації.</p><div className="org-form-footer"><button className="org-button org-button-outline" onClick={() => setRemove(null)}>Залишити</button><button className="org-button" disabled={busy} onClick={async () => { if (await execute({ type: 'company.member', id: remove.id, status: 'revoked' })) setRemove(null) }}>Відкликати</button></div></CareerModal>}
  </section>
}
