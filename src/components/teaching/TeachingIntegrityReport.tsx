import { useEffect, useRef, useState } from 'react'
import { INTEGRITY_LABELS, INTEGRITY_STATUS, type IntegrityReport } from '../../lib/teachingIntegrity'
import { teachingTestError, type TeachingTestRepository } from '../../lib/teachingTests'
import './teaching-integrity.css'
import { TeachingIntegritySnapshot } from './TeachingIntegritySnapshot'

export function TeachingIntegrityReport(props: { testId: string; attemptId: string; userId: string; repository: Pick<TeachingTestRepository, 'mutate'> }) {
  return <IntegrityReportPanel key={`${props.testId}:${props.attemptId}:${props.userId}`} {...props}/>
}
function IntegrityReportPanel({ testId, attemptId, userId, repository }: Parameters<typeof TeachingIntegrityReport>[0]) {
  const [report, setReport] = useState<IntegrityReport | null>(null), [error, setError] = useState(''), [busy, setBusy] = useState(false), [note, setNote] = useState('')
  const scope = `${testId}:${attemptId}:${userId}`, current = useRef(scope), lock = useRef(false)
  current.current = scope
  useEffect(() => () => { current.current = '' }, [])
  async function act(action: 'integrity_report' | 'integrity_review' | 'integrity_appeal', decision?: string) {
    if (lock.current) return
    lock.current = true; setBusy(true); setError('')
    const requested = scope
    try {
      const data = await repository.mutate(action, { id: testId, attempt_id: attemptId, expected_user_id: userId, ...(action !== 'integrity_report' ? { note, decision, review_version: report?.review_version } : {}) })
      if (current.current === requested) { setReport(data.integrity_report || null); if (action !== 'integrity_report') setNote('') }
    } catch (e) { if (current.current === requested) setError(teachingTestError(e)) }
    finally { if (current.current === requested) { lock.current = false; setBusy(false) } }
  }
  function download() {
    if (!report || current.current !== scope) return
    const blob = new Blob([JSON.stringify({ format: 'xelay-integrity-report-v1', exported_at: new Date().toISOString(), ...report }, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob), a = document.createElement('a'); a.href = url; a.download = `xelay-integrity-${attemptId}.json`; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  return <section className="teaching-integrity-report" aria-label="Контроль умов тестування"><h4>Контроль умов тестування</h4><p>Сигнали браузера та моделі можуть бути помилковими. Вони не змінюють оцінку. Відсутність подій не доводить відсутності списування.</p>
    <button type="button" className="teaching-button" disabled={busy} onClick={() => void act('integrity_report')}>{busy ? 'Завантажуємо…' : report ? 'Оновити журнал' : 'Відкрити журнал'}</button>
    {error && <p role="alert">{error}</p>}
    {report && <><p><strong>{INTEGRITY_STATUS[report.status]}</strong></p><p>Позначка спроби: <code>{report.watermark}</code>. Подій: {report.events.length}. Журнал доступний до {new Date(report.expires_at).toLocaleString('uk-UA')}.</p>
      {report.server_completion_reason === 'tab_switch' && <p>Сервер зафіксував здачу після виходу з тесту. Це правило проходження, а не висновок ШІ.</p>}
      <ol className="teaching-integrity-timeline">{report.events.map(event => <li key={event.id}><strong>{INTEGRITY_LABELS[event.kind]}</strong><small>Час пристрою: {new Date(event.observed_at).toLocaleString('uk-UA')}. Отримано сервером: {new Date(event.received_at).toLocaleString('uk-UA')}.</small><small>Джерело: повідомлення клієнта{event.details.confidence != null ? `, оцінка схожості з об’єктом ${Math.round(event.details.confidence * 100)}%` : ''}.{event.details.observations != null && ` Кадрів зі спостереженням: ${event.details.observations}; інтервал ${event.details.duration_seconds || 0} с.`} Не підтверджено незалежним спостереженням.</small>{event.kind === 'phone_uncertain' && <small>Низька оцінка схожості. Кадр збережено для ручного перегляду; це може бути інший предмет.</small>}{event.kind === 'head_turned' && <small>Тривалий поворот голови. Це не вимірювання погляду й не доказ списування: можливі нотатки, розташування екрана або індивідуальні особливості.</small>}{event.kind === 'phone_visible' && <small>Модель помітила предмет, схожий на телефон. Це не встановлює використання ІІ чи списування.</small>}{report.can_review && event.snapshot === 'available' && <TeachingIntegritySnapshot testId={testId} attemptId={attemptId} eventId={event.id} userId={userId} repository={repository}/>}</li>)}</ol>
      {report.review_history?.length > 0 && <details><summary>Рішення та пояснення</summary><ol className="teaching-integrity-timeline">{report.review_history.map((entry, index) => <li key={index}><strong>{entry.action === 'appeal' ? 'Пояснення студента' : entry.decision === 'confirmed' ? 'Викладач підтвердив порушення' : 'Викладач відхилив підозри'}</strong><small>{new Date(entry.at).toLocaleString('uk-UA')}</small><p>{entry.note}</p></li>)}</ol><p>Нові сигнали після відхилення підозр потребують окремого перегляду. Повідомлення клієнта не скасовують підтверджене викладачем порушення.</p></details>}
      {(report.can_review || report.can_appeal) && <label className="block mt-3">{report.can_review ? 'Пояснення рішення' : 'Пояснити або оскаржити події'}<textarea className="teaching-input" maxLength={2000} value={note} onChange={e => setNote(e.target.value)}/></label>}
      <div className="teaching-test-actions">{report.can_review && <><button type="button" className="teaching-button" disabled={busy || note.trim().length < 5} onClick={() => void act('integrity_review', 'dismissed')}>Відхилити підозри</button><button type="button" className="teaching-button" disabled={busy || note.trim().length < 5} onClick={() => void act('integrity_review', 'confirmed')}>Підтвердити після перевірки</button></>}{!report.can_review && report.can_appeal && <button type="button" className="teaching-button" disabled={busy || note.trim().length < 5} onClick={() => void act('integrity_appeal')}>Надіслати пояснення</button>}<button type="button" className="teaching-button" onClick={download}>Завантажити звіт</button></div>
    </>}
  </section>
}
