import type { TeachingTest } from '../../lib/teachingTests'

export function TeachingTestIntegritySettings({ test, onChange, disabled }: {
  test: TeachingTest
  onChange: (patch: Partial<TeachingTest>) => void
  disabled?: boolean
}) {
  const exam = test.testing_mode === 'exam'
  const strictRules = {
    restrict_tab_switch: true, discourage_capture: true,
    restrict_copy: true, shuffle_questions: true, shuffle_answers: true,
    allow_skip: false, allow_return: false, allow_external_links: false,
  }
  return <fieldset className="mt-4 grid gap-3" disabled={disabled}>
    <legend className="mb-2 text-sm font-semibold">Доступ і правила проходження</legend>
    <label className="grid gap-1 text-sm">Режим проходження
      <select className="teaching-input" value={test.testing_mode || 'standard'} onChange={event => onChange({
        testing_mode: event.target.value as 'standard' | 'exam',
        exam_launch: test.exam_launch || 'managed',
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
      <p className="text-xs text-muted-foreground">Код виходу створюється автоматично. Після збереження тесту відкрийте «Коди тесту». Він також дозволить допомогти студенту в разі збою інтернету.</p></>}
      {test.exam_launch === 'manual' && <details><summary>Попередні налаштування SEB</summary><label className="grid gap-1">Browser Exam Key<textarea className="teaching-input" value={test.exam_browser_keys?.join('\n') || ''} placeholder="Збережений ключ не показується" onChange={event => onChange({ exam_browser_keys: event.target.value.trim() ? event.target.value.trim().split(/\s+/) : undefined })} /></label><button type="button" className="teaching-button" onClick={() => onChange({ exam_launch: 'managed' })}>Перейти на автоматичний запуск</button></details>}
    </div>}
    {!exam && <button type="button" className="teaching-button" onClick={() => onChange(strictRules)}>Увімкнути суворі правила</button>}
    {exam && <p>В екзаменаційному режимі суворі правила обов’язкові. Для гнучких налаштувань виберіть звичайний режим.</p>}
    <p className="text-xs text-muted-foreground">Код входу, здача при виході, перемішування запитань і відповідей, водяна позначка та послідовне проходження без повернення. Перевірте умови перед публікацією.</p>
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
  </fieldset>
}
