import { localTeachingProctoring } from '../../lib/teachingProctoringAvailability'
import { useState } from 'react'
import { MAXIMUM_INTEGRITY } from '../../lib/teachingIntegrity'
import './teaching-integrity.css'
import type { TeachingTest } from '../../lib/teachingTests'

export function TeachingTestIntegritySettings({ test, onChange, disabled }: {
  test: TeachingTest
  onChange: (patch: Partial<TeachingTest>) => void
  disabled?: boolean
}) {
  const proctoring = localTeachingProctoring()
  const exam = proctoring && test.testing_mode === 'exam'
  const [showExitCode, setShowExitCode] = useState(false)
  const strictRules = {
    restrict_tab_switch: true, discourage_capture: true,
    restrict_copy: true,
    allow_skip: false, allow_return: false, allow_external_links: false,
  }
  return <fieldset className="mt-4 grid gap-3" disabled={disabled}>
    <legend className="mb-2 text-sm font-semibold">Умови проходження</legend>
    {proctoring && <><label className="grid gap-1 text-sm">Режим проходження
      <select className="teaching-input" value={test.testing_mode || 'standard'} onChange={event => onChange({
        testing_mode: event.target.value as 'standard' | 'exam',
        exam_launch: test.exam_launch || 'managed',
        ...(event.target.value !== 'exam' ? { integrity: {} } : {}),
        ...(event.target.value === 'exam' ? strictRules : {}),
      })}>
        <option value="standard">Звичайний · комп’ютер або телефон</option>
        <option value="exam">Екзамен · Safe Exam Browser для Windows</option>
      </select>
    </label>
    {test.testing_mode === 'exam' && <div className="grid gap-2 text-sm">
      {test.exam_launch !== 'manual' && <><p>Студент натискає «Відкрити у Safe Exam Browser». Xelay готує налаштування та переносить підтверджений вхід до цього тесту.</p>
      <label className="grid gap-1">Вихід із SEB<select className="teaching-input" value={test.exam_exit_policy || 'after_submit'} onChange={event => onChange({ exam_exit_policy: event.target.value as 'after_submit' | 'teacher_code' })}>
        <option value="after_submit">Самостійно після здачі роботи</option><option value="teacher_code">Тільки за кодом викладача</option></select></label>
      <label className="grid gap-1">{test.exam_exit_policy === 'teacher_code' ? 'Ваш код виходу із SEB' : 'Ваш код аварійного виходу'}
        <input className="teaching-input" type={showExitCode ? 'text' : 'password'} autoComplete="new-password" minLength={6} maxLength={32} pattern="[A-Za-z0-9]{6,32}" value={test.exam_exit_code || ''} placeholder="Задайте свій або залиште порожнім" onChange={e => onChange({ exam_exit_code: e.target.value })}/>
      </label>
      <button type="button" className="teaching-button" onClick={() => setShowExitCode(value => !value)}>{showExitCode ? 'Приховати введений код' : 'Показати введений код'}</button>
      <p className="text-xs text-muted-foreground">6–32 латинські літери або цифри. Порожнє поле зберігає чинний код; у нового тесту код створиться автоматично. Після збереження його можна переглянути в «Кодах тесту». Код виходу задайте до першого запуску SEB. Код початку тесту налаштовується окремо.</p></>}
      {test.exam_launch === 'manual' && <details><summary>Попередні налаштування SEB</summary><label className="grid gap-1">Browser Exam Key<textarea className="teaching-input" value={test.exam_browser_keys?.join('\n') || ''} placeholder="Збережений ключ не показується" onChange={event => onChange({ exam_browser_keys: event.target.value.trim() ? event.target.value.trim().split(/\s+/) : undefined })} /></label><button type="button" className="teaching-button" onClick={() => onChange({ exam_launch: 'managed' })}>Перейти на автоматичний запуск</button></details>}
    </div>}
    <div className="teaching-card"><label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={test.integrity?.level === 'maximum'} onChange={event => onChange(event.target.checked ? { testing_mode: 'exam', exam_launch: 'managed', ...strictRules, integrity: { ...MAXIMUM_INTEGRITY } } : { integrity: {} })}/><span><strong>Максимальний захист</strong><span className="block text-xs text-muted-foreground">SEB, особиста позначка спроби та журнал подій. Контроль камери працює на пристрої студента. Оцінки не змінюються автоматично.</span></span></label>
    {test.integrity?.level === 'maximum' && <div className="grid gap-3 mt-3"><label><input type="checkbox" checked={test.integrity.camera} onChange={e => onChange({ integrity: { ...test.integrity, camera: e.target.checked, snapshots: e.target.checked && test.integrity?.snapshots, head_pose: e.target.checked && test.integrity?.head_pose } })}/> Контроль камери</label><p className="text-xs text-muted-foreground">Вимкніть для адаптованих умов. До іспиту узгодьте з групою доступність камери та альтернативний нагляд.</p><label>Чутливість<select className="teaching-input" value={test.integrity.sensitivity} onChange={e => onChange({ integrity: { ...test.integrity, sensitivity: e.target.value as 'normal' | 'relaxed' } })}><option value="normal">Звичайна</option><option value="relaxed">Менша чутливість до коротких перерв</option></select></label><label>Зберігати журнал<select className="teaching-input" value={test.integrity.retention_days} onChange={e => onChange({ integrity: { ...test.integrity, retention_days: Number(e.target.value) as 7 | 14 | 30 } })}><option value={7}>7 днів</option><option value={14}>14 днів</option><option value={30}>30 днів</option></select></label><details className="teaching-integrity-experiment"><summary>Експеримент: візерунок поверх завдання</summary><p>Повільно рухає тонкі лінії поверх запитання. Це лише візуальний ефект: здатність завадити читанню фото штучним інтелектом не підтверджена. За замовчуванням вимкнений.</p><label><input type="checkbox" checked={test.integrity.experimental_render} onChange={e => onChange({ integrity: { ...test.integrity, experimental_render: e.target.checked } })}/> Увімкнути для цього тесту</label><div className="teaching-test-question teaching-integrity-texture-sample" data-integrity-texture={test.integrity.experimental_render || undefined}><strong>Приклад вигляду завдання</strong><p>Яка з величин впливає на попит?</p><p>А. Ціна товару · Б. Дата створення файлу</p></div></details></div>}</div>
    </>}
    {!exam && <button type="button" className="teaching-button" onClick={() => onChange(strictRules)}>Увімкнути суворі правила</button>}
    {exam && <p>В екзаменаційному режимі суворі правила обов’язкові. Для гнучких налаштувань виберіть звичайний режим.</p>}
    <p className="text-xs text-muted-foreground">Порядок запитань і варіантів відповідей задаєте ви. Перевірте умови перед публікацією.</p>
    <label className="flex items-start gap-2 text-sm">
      <input className="mt-1" type="checkbox" checked={Boolean(test.require_access_code)} onChange={event => onChange({ require_access_code: event.target.checked })} />
      <span><strong>Вхід за кодом викладача</strong><span className="block text-xs text-muted-foreground">Необов’язково. Після збереження відкрийте коди у списку тестів. Цей код потрібен лише для початку спроби.</span></span>
    </label>
    <label className="flex items-start gap-2 text-sm">
      <input className="mt-1" type="checkbox" disabled={exam} checked={Boolean(test.restrict_tab_switch)} onChange={event => onChange({ restrict_tab_switch: event.target.checked })} />
      <span><strong>Контролювати вихід із вкладки</strong><span className="block text-xs text-muted-foreground">Студент побачить правило до початку. Перший фактичний вихід в іншу вкладку чи застосунок або з повного екрана через Escape здає роботу. Перед виходом через кнопку Xelay буде підтвердження. Закриття браузера або втрата мережі може затримати отримання здачі сервером.</span></span>
    </label>
    <label className="flex items-start gap-2 text-sm">
      <input className="mt-1" type="checkbox" disabled={exam} checked={Boolean(test.discourage_capture)} onChange={event => onChange({ discourage_capture: event.target.checked })} />
      <span><strong>Ускладнити знімки екрана</strong><span className="block text-xs text-muted-foreground">Показує позначку спроби поверх запитань і приховує їх під час друку. Системні знімки екрана браузер заблокувати не може.</span></span>
    </label>
    <label className="flex items-start gap-2 text-sm">
      <input className="mt-1" type="checkbox" disabled={exam} checked={Boolean(test.allow_external_links)} onChange={event => onChange({ allow_external_links: event.target.checked })} />
      <span><strong>Дозволити зовнішні посилання в тесті</strong><span className="block text-xs text-muted-foreground">Студент зможе відкрити посилання, які ви вставили. За ввімкненого контролю вкладок цей перехід також враховується. Таймер продовжує відлік.</span></span>
    </label>
    {proctoring && test.integrity?.level === 'maximum' && test.integrity.camera && <label className="teaching-card text-sm"><input type="checkbox" checked={test.integrity.snapshots === true} onChange={e => onChange({ integrity: { ...test.integrity, snapshots: e.target.checked } })}/> Зберігати кадри для перевірки, зокрема непевні сигнали<small className="block mt-2">До 24 кадрів за спробу, з них до 12 для непевних сигналів і поворотів голови. Телефон: до одного кадру кожного типу за 30 секунд; поворот голови: за хвилину. Зберігаються 7 днів після тесту. Для перегляду викладачеві й адміністратору потрібна 2FA. Студент бачить ці умови до початку.</small></label>}
    {proctoring && test.integrity?.level === 'maximum' && test.integrity.camera && <label className="teaching-card text-sm"><input type="checkbox" checked={test.integrity.head_pose === true} onChange={e => onChange({ integrity: { ...test.integrity, head_pose: e.target.checked } })}/> Помічати тривалі повороти голови<small className="block mt-2">Окрема локальна модель оцінює положення голови. Вона не визначає, на що дивиться студент, не розпізнає особу чи емоції. Подія потребує перевірки викладача; оцінку не змінює.</small></label>}
  </fieldset>
}
