import { useEffect, useRef, useState } from 'react'
import { Sparkles } from 'lucide-react'
import type { Opportunity } from '../../lib/opportunities/types'
import type { WeeklyLesson } from '../../lib/opportunities/studentDiscovery'
import { opportunitiesFeature } from '../../lib/opportunities/featureApi'
import { formatPlusRecommendation, OPPORTUNITIES_PLUS_LIMIT, type PlusPreferences, type PlusRecommendation, type PlusState } from '../../lib/opportunities/plus'
import { LEGAL_TERMS_VERSION } from '../../lib/legal'
import { openHostedCheckout } from '../../lib/billing'
import { useOpportunities } from './OpportunitiesContext'
import './OpportunitiesFeatures.css'

export function OpportunitiesPlus({ items, weeklyLessons, preview }: { items: Opportunity[]; weeklyLessons?: readonly WeeklyLesson[]; preview: boolean }) {
  const { data } = useOpportunities()
  const demoOnly = preview && !['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname)
  const [state, setState] = useState<PlusState | null>(null), [error, setError] = useState(''), [busy, setBusy] = useState('')
  const [preferences, setPreferences] = useState<PlusPreferences>({ priority: 'classes', unknownTerms: true, wishes: '' })
  const [consent, setConsent] = useState(false), [terms, setTerms] = useState(false), [result, setResult] = useState<PlusRecommendation | null>(null)
  const requestRef = useRef<{ signature: string; id: string } | null>(null)
  const mounted = useRef(true)
  const displayResult = result ? formatPlusRecommendation(result, data.opportunities) : null
  const history = state?.history.map(entry => ({ ...entry, result: formatPlusRecommendation(entry.result, data.opportunities) })) ?? []
  const call = (body: Record<string, unknown>) => preview
    ? fetch('/__opportunities_plus_local', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(45_000) }).then(async response => {
      const value = await response.json().catch(() => ({})); if (!response.ok) throw new Error(value.error || 'Для цієї демоверсії сервер підбору ще не запущено.'); return value
    })
    : opportunitiesFeature('plus', body)
  const refresh = async () => { const next = await call({ action: 'state' }); if (mounted.current) setState(next) }
  useEffect(() => {
    mounted.current = true
    if (demoOnly) return () => { mounted.current = false }
    void refresh().catch(e => { if (mounted.current) setError(e.message) })
    return () => { mounted.current = false }
  }, [data.actor.id, preview, demoOnly])
  async function run(action: 'compare' | 'checkout' | 'reconcile', reference?: string) {
    if (busy || demoOnly) return
    setBusy(action); setError('')
    try {
      if (action === 'compare') {
        const input = { ids: items.map(i => i.id), preferences, lessons: weeklyLessons, consent }
        const signature = JSON.stringify(input)
        if (requestRef.current?.signature !== signature) requestRef.current = { signature, id: crypto.randomUUID() }
        const response = await call({ action, ...input, requestId: requestRef.current.id, ...(preview ? { items, skills: [] } : {}) })
        if (mounted.current) setResult(response.result)
        await refresh()
      } else if (action === 'checkout') {
        const response = await call({ action, termsVersion: LEGAL_TERMS_VERSION, termsAccepted: terms })
        if (response.localOnly) await refresh()
        else openHostedCheckout(response.checkout)
      } else { await call({ action, reference }); await refresh() }
    } catch (e) { if (mounted.current) setError(e instanceof Error ? e.message : 'Спробуйте ще раз.') }
    finally { if (mounted.current) setBusy('') }
  }
  return <section className="op-plus" aria-label="Можливості плюс">
    <h3><Sparkles size={21} aria-hidden="true" /> Можливості+</h3>
    {state?.qaTest && <p role="status">Службова перевірка: тестовий платіж WayForPay без списання коштів. Вводьте лише тестові реквізити. Помічник використовує справжню модель.</p>}
    <p>Порівняємо пропозиції з вашими побажаннями. Помічник пояснить переваги, компроміси та що варто запитати в організації.</p>
    {preview && <p className="op-plus-status">{demoOnly ? 'Перегляд адміністратора. Оплата та запити до ШІ тут вимкнені. Студент користується ними зі свого акаунта.' : 'Локальна перевірка. Оплати та доступи на платформі не змінюються.'}</p>}
    {preview && state?.model === 'synthetic' && <p className="op-plus-status">Відповідь моделі тестова. Для живої перевірки потрібен ключ OpenAI на локальному сервері.</p>}
    {state?.active ? <p className="op-plus-status">Доступ до {state.endsAt ? new Date(state.endsAt).toLocaleDateString('uk-UA') : 'кінця перевірки'} · залишилося {Math.floor(100 * state.remainingMicros / OPPORTUNITIES_PLUS_LIMIT)}% ліміту</p>
      : <><strong>99 грн на місяць</strong><p>Окрема підписка на підбір із ШІ. Звичайне порівняння умов безкоштовне. Без автоматичного продовження.</p>
        <label><input type="checkbox" checked={terms} onChange={e => setTerms(e.target.checked)} /><span>Погоджуюся з <a href="/terms" target="_blank" rel="noreferrer">умовами</a> оплати одного місяця за 99 грн. Помічник має місячний ліміт використання.</span></label>
        <button type="button" className="op-button" disabled={!state || busy !== '' || !terms} onClick={() => void run('checkout')}>{busy === 'checkout' ? 'Готуємо оплату…' : preview ? 'Перевірити тестову активацію' : 'Підключити за 99 грн'}</button></>}
    {state?.active && <>
      {items.length < 2 && <p>Додайте щонайменше дві пропозиції до порівняння, щоб отримати пораду.</p>}
      <fieldset><legend>Що зараз важливіше?</legend><div className="op-plus-options">{([['classes', 'Встигати на пари'], ['remote', 'Працювати дистанційно'], ['pay', 'Умови оплати']] as const).map(([value, label]) => <button key={value} type="button" aria-pressed={preferences.priority === value} onClick={() => { setPreferences(p => ({ ...p, priority: value })); setResult(null) }}>{label}</button>)}</div></fieldset>
      <label><input type="checkbox" checked={preferences.unknownTerms} onChange={e => setPreferences(p => ({ ...p, unknownTerms: e.target.checked }))} /><span>Розглядати пропозиції, де треба уточнити оплату або години</span></label>
      <label htmlFor="op-plus-wishes">Що ще врахувати?</label><textarea id="op-plus-wishes" maxLength={1200} placeholder="Наприклад: можу працювати після 16:00, хочу практику в аналітиці." value={preferences.wishes} onChange={e => setPreferences(p => ({ ...p, wishes: e.target.value }))} />
      <label><input type="checkbox" checked={consent} onChange={e => setConsent(e.target.checked)} /><span>Дозволяю передати OpenAI обрані пропозиції, навички з резюме, мої побажання та підсумок зіставлення з парами. Контакти, фото й документи не передаються.</span></label>
      <button type="button" className="op-button" disabled={items.length < 2 || !consent || busy !== '' || state.remainingMicros <= 0} onClick={() => void run('compare')}>{busy === 'compare' ? 'Порівнюємо умови…' : 'Отримати пораду'}</button>
    </>}
    {error && <p role="alert" className="op-plus-error">{error}</p>}
    {busy && <p role="status">{busy === 'compare' ? 'Перевіряємо обрані пропозиції та готуємо пояснення.' : 'Перевіряємо стан покупки.'}</p>}
    {displayResult && <div className="op-plus-result" aria-live="polite"><p>{displayResult.summary}</p>{displayResult.choices.map(choice => <article key={choice.id}><strong>{items.find(i => i.id === choice.id)?.title || 'Пропозиція'}</strong><p>{choice.reason}</p><p>{choice.tradeoff}</p>{choice.questions.length > 0 && <><b>Що уточнити</b><ul>{choice.questions.map(question => <li key={question}>{question}</li>)}</ul></>}</article>)}</div>}
    {!!history.length && <details><summary>Попередні поради</summary>{history.map(entry => <article key={entry.id}><p>{new Date(entry.createdAt).toLocaleDateString('uk-UA')}</p><p>{entry.result.summary}</p>{entry.result.choices.map(c => <p key={c.id}>{c.reason} {c.tradeoff}</p>)}</article>)}</details>}
    {state?.orders.filter(order => order.status === 'pending').map(order => <p key={order.reference}><button type="button" className="op-button op-button-secondary" disabled={busy !== ''} onClick={() => void run('reconcile', order.reference)}>Перевірити оплату</button></p>)}
  </section>
}
