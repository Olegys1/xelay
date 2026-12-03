import { useEffect, useState } from 'react'
import { useOpportunities } from '../opportunities/OpportunitiesContext'
import { Field } from '../opportunities/shared'
import type { AudienceOptions, ListingAudience } from '../../lib/opportunities/recruiting'

export function AudienceFields({ companyId, value, onChange, options: supplied }: { companyId: string; value: ListingAudience; onChange: (value: ListingAudience) => void; options?: AudienceOptions }) {
  const { repository } = useOpportunities()
  const [options, setOptions] = useState<AudienceOptions | null>(supplied || null)
  const [interestsText, setInterestsText] = useState(value.interests?.join(', ') || '')
  useEffect(() => { setInterestsText(value.interests?.join(', ') || '') }, [value.facultyId, value.programmeId])
  const [error, setError] = useState('')
  const [university,setUniversity]=useState('')
  useEffect(() => {
    if (supplied) { setOptions(supplied); return }
    let active = true; setOptions(null); setError('')
    const refresh=()=>{if(document.visibilityState==='visible'&&repository.capabilities?.recruiting&&repository.audienceOptions)void repository.audienceOptions(companyId).then(v=>{if(active)setOptions(v)}).catch(e=>{if(active)setError(e.message)})}
    refresh();const timer=setInterval(refresh,30000);window.addEventListener('focus',refresh)
    return () => { active = false;clearInterval(timer);window.removeEventListener('focus',refresh) }
  }, [companyId, repository, supplied])
  if (!repository.capabilities?.recruiting) return null
  if (!options) return <p role={error ? 'alert' : 'status'}>{error || 'Завантажуємо аудиторію…'}</p>
  const programmes = options.programmes.filter(p => p.facultyId === value.facultyId)
  const advanced = options.targetingLevel === 'advanced'
  const programme = ['programme', 'advanced'].includes(options.targetingLevel)
  const selectedUniversity=options.faculties.find(f=>f.id===value.facultyId)?.universityId||university
  return <section className="org-audience-fields"><h3>Кому підійде пропозиція</h3><p>Ці налаштування допомагають показувати пропозицію відповідним студентам. Картка залишається відкритою в каталозі.</p><div className="org-form-grid">
    <Field label="Університет"><select value={selectedUniversity} onChange={e=>{setUniversity(e.target.value);onChange({})}}><option value="">Усі університети</option>{options.universities?.map(u=><option key={u.id} value={u.id}>{u.name}</option>)}</select></Field>
    <Field label="Факультет"><select value={value.facultyId || ''} disabled={options.targetingLevel === 'none'} onChange={e => onChange(e.target.value ? { facultyId: e.target.value } : {})}><option value="">Оберіть факультет для відбору аудиторії</option>{options.faculties.filter(f=>!selectedUniversity||f.universityId===selectedUniversity).map(f => <option value={f.id} key={f.id}>{f.name}</option>)}</select></Field>
    <Field label="Освітня програма"><select value={value.programmeId || ''} disabled={!programme || !value.facultyId} onChange={e => onChange({ facultyId: value.facultyId, ...(e.target.value ? { programmeId: e.target.value } : {}) })}><option value="">Усі програми факультету</option>{programmes.map(p => <option value={p.id} key={p.id}>{p.name}</option>)}</select></Field>
    <Field label="Курси" hint="Можна обрати кілька"><div className="org-audience-checks">{[1, 2, 3, 4, 5, 6].map(year => <label key={year}><input type="checkbox" disabled={!advanced || !value.programmeId} checked={value.years?.includes(year) || false} onChange={e => onChange({ ...value, years: e.target.checked ? [...value.years || [], year] : value.years?.filter(y => y !== year) })} />{year}</label>)}</div></Field>
    <Field label="Рівень освіти"><div className="org-audience-checks">{[['bachelor', 'Бакалавр'], ['master', 'Магістр'], ['postgraduate', 'Аспірант']].map(([id, name]) => <label key={id}><input type="checkbox" disabled={!advanced || !value.programmeId} checked={value.studyLevels?.includes(id) || false} onChange={e => onChange({ ...value, studyLevels: e.target.checked ? [...value.studyLevels || [], id] : value.studyLevels?.filter(v => v !== id) })} />{name}</label>)}</div></Field>
    <Field label="Інтереси" hint="Через кому, як у налаштуваннях інтересів студента"><input disabled={!advanced || !value.programmeId} maxLength={500} value={interestsText} onChange={e => { setInterestsText(e.target.value); onChange({ ...value, interests: e.target.value.split(',').map(v => v.trim()).filter(Boolean).slice(0, 20) }) }} /></Field>
    {!!options.interests.length && <Field label="Додати інтерес із профілів студентів"><select value="" disabled={!advanced || !value.programmeId || (value.interests?.length || 0)>=20} onChange={e=>{if(!e.target.value)return;const interests=[...new Set([...(value.interests||[]),e.target.value])];setInterestsText(interests.join(', '));onChange({...value,interests})}}><option value="">Оберіть інтерес</option>{options.interests.filter(i=>!value.interests?.includes(i)).map(i=><option key={i} value={i}>{i}</option>)}</select></Field>}
  </div><small>{options.targetingLevel === 'advanced' ? 'Ваш тариф дозволяє всі налаштування аудиторії.' : programme ? 'Курси, рівень освіти та інтереси доступні в тарифі «Кілька напрямів».' : 'Вибір освітньої програми та детальніші умови залежать від тарифу.'}</small></section>
}
