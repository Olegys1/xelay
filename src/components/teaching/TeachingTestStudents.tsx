import { useState } from 'react'
import type { TeachingSnapshot } from '../../lib/teaching'
import type { TeachingTestTarget } from '../../lib/teachingTests'
import { TeachingField, teachingInput } from './TeachingUI'

export function TeachingTestStudents({ target, members, disabled, onChange }: {
  target: TeachingTestTarget; members: TeachingSnapshot['members']; disabled: boolean
  onChange: (ids: string[] | null) => void
}) {
  const [query, setQuery] = useState('')
  const selected = target.student_ids
  const students = members.filter(member => member.group_id === target.group_id)
  const visible = students.filter(member => `${member.full_name} ${member.username || ''}`.toLocaleLowerCase('uk').includes(query.trim().toLocaleLowerCase('uk')))
  return <fieldset className="teaching-audience-fields" disabled={disabled}>
    <TeachingField label="Студенти цієї групи" hint="Можна залишити всіх або вибрати конкретних студентів. Якщо обрано підгрупи, студент також має належати до них.">
      <select className={teachingInput} value={selected == null ? 'all' : 'selected'} onChange={event => onChange(event.target.value === 'all' ? null : [])}>
        <option value="all">Усі одержувачі вище</option><option value="selected">Вибрати студентів</option>
      </select>
    </TeachingField>
    {selected != null && <>
      <TeachingField label="Знайти студента"><input className={teachingInput} value={query} onChange={event => setQuery(event.target.value)} placeholder="Ім’я або нік" /></TeachingField>
      <p className="teaching-note">Вибрано: {selected.length} · У групі: {students.length}</p>
      <div className="teaching-audience-options" style={{ maxHeight: 260, overflowY: 'auto' }}>
        {visible.map(member => <label key={member.user_id}><input type="checkbox" checked={selected.includes(member.user_id)} onChange={event => onChange(event.target.checked ? [...selected, member.user_id] : selected.filter(id => id !== member.user_id))} /><span>{member.full_name || member.username || 'Студент'}{member.username && <small>@{member.username}</small>}</span></label>)}
      </div>
      {!visible.length && <p role="status">{students.length ? 'Нікого не знайдено.' : 'У цій групі поки немає студентів.'}</p>}
      {!selected.length && <p className="teaching-error">Оберіть хоча б одного студента.</p>}
      {selected.some(id => !students.some(member => member.user_id === id)) && <p className="teaching-error">Деякі вибрані студенти вже не входять до групи. <button type="button" onClick={() => onChange(selected.filter(id => students.some(member => member.user_id === id)))}>Прибрати їх зі списку</button></p>}
    </>}
  </fieldset>
}
