import { useRef } from 'react'
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react'
import type { TeachingTestOption, TeachingTestQuestion, TeachingTestQuestionKind } from '../../lib/teachingTests'
import { TeachingButton, TeachingField, teachingInput } from './TeachingUI'
import { TeachingRubricEditor } from './TeachingRubrics'
import { TeachingTestQuestionImageEditor } from './TeachingTestQuestionImages'
import { TeachingTestRichField } from './TeachingTestRichField'

export const TEST_QUESTION_LABELS: Record<TeachingTestQuestionKind, string> = {
  choice: 'Одна правильна відповідь', boolean: 'Твердження: так або ні', sorting: 'Сортування за категоріями', sequence: 'Правильна послідовність', sequence_select: 'Послідовність з ускладненням',
  multiple: 'Кілька правильних відповідей', short_text: 'Коротка відповідь', numerical: 'Числова відповідь', calculated: 'Розрахунок зі змінними', cloze: 'Заповнення пропусків', essay: 'Розгорнута відповідь',
}
export function newTeachingQuestion(kind: TeachingTestQuestionKind = 'choice'): TeachingTestQuestion {
  const options = ['choice', 'boolean', 'multiple', 'sequence', 'sequence_select', 'sorting'].includes(kind) ? Array.from({ length: kind === 'boolean' ? 2 : kind === 'sequence_select' ? 5 : 4 }, (_, index) => ({ id: kind === 'boolean' ? index === 0 ? 'true' : 'false' : crypto.randomUUID(), text: kind === 'boolean' ? index === 0 ? 'Так' : 'Ні' : '' })) : []
  return { id: crypto.randomUUID(), kind, text: '', points: 1, time_limit_seconds: kind === 'essay' ? null : 30, partial_credit: false, options, buckets: kind === 'sorting' ? [{ id: crypto.randomUUID(), text: '' }, { id: crypto.randomUUID(), text: '' }] : [],
    tolerance: undefined, case_sensitive: undefined, gaps: undefined, calculation: undefined, rubric: null, source_bank_id: undefined, source_bank_version: undefined,
    answer: kind === 'essay' ? undefined : kind === 'sequence' ? options.map(option => option.id) : kind === 'sequence_select' ? options.slice(0, 3).map(option => option.id) : kind === 'sorting' || kind === 'cloze' ? {} : kind === 'short_text' ? [''] : kind === 'multiple' ? [options[0].id] : kind === 'boolean' ? 'true' : options[0]?.id || '',
    selection_count: kind === 'sequence_select' ? 3 : undefined,
    ...(['numerical', 'calculated'].includes(kind) ? { tolerance: 0 } : {}),
    ...(kind === 'calculated' ? { calculation: { formula: 'a + b', variables: [{ name: 'a', min: 1, max: 10, step: 1 }, { name: 'b', min: 1, max: 10, step: 1 }] } } : {}),
    ...(kind === 'cloze' ? { gaps: [{ id: 'answer1', answers: [''] }] } : {}),
  }
}

export function questionValidationMessage(question: TeachingTestQuestion): string | null {
  if (question.time_limit_seconds != null && (!Number.isInteger(question.time_limit_seconds) || question.time_limit_seconds < 30 || question.time_limit_seconds > 86400)) return 'На запитання можна встановити від 30 до 86400 секунд або залишити поле порожнім.'
  if (!question.text.trim()) return 'Заповніть текст кожного запитання.'
  const supportsOptionPhotos = question.kind === 'choice' || question.kind === 'multiple'
  if (question.options.some(option => !option.text.trim() && !(supportsOptionPhotos && option.images?.length)) || question.buckets.some(bucket => !bucket.text.trim())) return 'Заповніть варіанти відповідей та категорії.'
  if (supportsOptionPhotos && question.options.filter(option => option.images?.length).length > 12) return 'До варіантів одного запитання можна додати до 12 фото.'
  if (!supportsOptionPhotos && question.options.some(option => option.images?.length)) return 'Фото у варіантах доступні для однієї або кількох правильних відповідей. Змініть тип запитання або приберіть фото з елементів.'
  if ((question.kind === 'choice' || question.kind === 'boolean') && !question.options.some(option => option.id === question.answer)) return 'Позначте правильну відповідь.'
  if (question.kind === 'sorting' && question.options.some(option => !(question.answer as Record<string, string>)?.[option.id])) return 'Вкажіть правильну категорію для кожного елемента.'
  if (question.kind === 'multiple' && (!Array.isArray(question.answer) || !question.answer.length)) return 'Оберіть хоча б одну правильну відповідь.'
  if (question.kind === 'sequence' || question.kind === 'sequence_select') {
    const expected = question.kind === 'sequence' ? question.options.length : question.selection_count
    if (!Number.isInteger(expected) || expected! < 1 || (question.kind === 'sequence_select' && expected! >= question.options.length)) return 'Вкажіть, скільки потрібних елементів студент має обрати. Має залишитися хоча б один зайвий.'
    if (!Array.isArray(question.answer) || question.answer.length !== expected || new Set(question.answer).size !== expected || question.answer.some(id => !question.options.some(option => option.id === id))) return 'Оберіть потрібні елементи та задайте правильний порядок.'
  }
  if (question.kind === 'short_text' && (!Array.isArray(question.answer) || !question.answer.length || question.answer.some(answer => !answer.trim()))) return 'Заповніть допустимі короткі відповіді.'
  if (question.kind === 'numerical' && (typeof question.answer !== 'string' || !/^[-+]?[0-9]+([.][0-9]+)?$/.test(question.answer.trim()) || !Number.isFinite(Number(question.answer)) || Math.abs(Number(question.answer)) > 1e12)) return 'Вкажіть число від −1 000 000 000 000 до 1 000 000 000 000. Для дробової частини використайте крапку.'
  if (question.kind === 'cloze' && (!question.gaps?.length || new Set(question.gaps.map(gap => gap.id)).size !== question.gaps.length || question.gaps.some(gap => !/^[A-Za-z0-9_-]{1,32}$/.test(gap.id) || !question.text.includes(`{{${gap.id}}}`) || !gap.answers.length || gap.answers.some(answer => !answer.trim())))) return 'Для кожного пропуску додайте унікальну позначку в тексті та допустимі відповіді.'
  if (question.kind === 'calculated' && (!question.calculation?.formula.trim() || !question.calculation.variables.length || question.calculation.variables.some(variable => !/^[a-zA-Z][a-zA-Z0-9_]{0,15}$/.test(variable.name) || variable.max < variable.min || variable.step <= 0))) return 'Перевірте формулу, назви змінних і діапазони чисел.'
  return null
}

export function TeachingQuestionEditor({ question, index = 0, count = 1, onChange, onMove, onDelete, compact = false, imageUpload, onImageBusyChange }: {
  question: TeachingTestQuestion; index?: number; count?: number; onChange: (fields: Partial<TeachingTestQuestion>) => void; onMove?: (direction: number) => void; onDelete?: () => void; compact?: boolean
  imageUpload?: { courseId: string; userId: string }
  onImageBusyChange?: (busy: boolean) => void
}) {
  const latest = useRef(question)
  const uploading = useRef(false)
  latest.current = question
  const updateOption = (id: string, fields: Partial<TeachingTestOption>) => {
    onChange({ options: latest.current.options.map(option => option.id === id ? { ...option, ...fields } : option) })
  }
  const imageBusy = (busy: boolean) => {
    uploading.current = busy
    onImageBusyChange?.(busy)
  }
  const canStartImageUpload = () => !uploading.current
  const order = Array.isArray(question.answer) ? question.answer : []
  const moveAnswer = (index: number, direction: number) => { const next = [...order]; [next[index], next[index + direction]] = [next[index + direction], next[index]]; onChange({ answer: next }) }
  const optionKind = ['choice', 'multiple', 'sorting', 'sequence', 'sequence_select'].includes(question.kind)
  const removeOption = (id: string) => {
    const options = question.options.filter(option => option.id !== id)
    const answer = question.kind === 'choice' ? question.answer === id ? undefined : question.answer
      : ['sequence', 'sequence_select', 'multiple'].includes(question.kind) ? Array.isArray(question.answer) ? order.filter(item => item !== id) : undefined
      : Object.fromEntries(Object.entries(question.answer || {}).filter(([key]) => key !== id))
    onChange({ options, answer })
  }
  const changeKind = (kind: TeachingTestQuestionKind) => {
    if (kind === question.kind) return
    const next = newTeachingQuestion(kind)
    const optionKinds = ['choice', 'multiple', 'sorting', 'sequence', 'sequence_select']
    if (optionKinds.includes(kind) && optionKinds.includes(question.kind)) {
      next.options = question.options.map(option => !['choice', 'multiple'].includes(kind) && !option.images?.length ? { id: option.id, text: option.text } : option)
      if (kind === 'sequence_select') next.selection_count = Math.min(3, Math.max(1, question.options.length - 1))
      // Keep the imported wording and images, but never invent a key for the new type.
      next.answer = kind === 'multiple' && question.kind === 'choice' && typeof question.answer === 'string' ? [question.answer]
        : kind === 'choice' && question.kind === 'multiple' && Array.isArray(question.answer) && question.answer.length === 1 ? question.answer[0] : undefined
    } else if (kind !== 'essay') next.answer = undefined
    onChange({ ...next, id: question.id, text: question.text, points: question.points, time_limit_seconds: question.time_limit_seconds, rubric: null })
  }
  const optionPhotos = question.kind === 'choice' || question.kind === 'multiple'
  const optionPhotoCount = question.options.filter(option => option.images?.length).length
  const answerLines = Array.isArray(question.answer) ? question.answer : []
  return <section className="teaching-test-question-editor">
    <div className="teaching-test-question-top"><h3>{compact ? 'Запитання банку' : `Запитання ${index + 1}`}</h3><div className="teaching-test-question-tools">{onMove && <><button type="button" className="teaching-icon-button" aria-label={`Перемістити запитання ${index + 1} вище`} disabled={!index} onClick={() => onMove(-1)}><ArrowUp size={16} /></button><button type="button" className="teaching-icon-button" aria-label={`Перемістити запитання ${index + 1} нижче`} disabled={index === count - 1} onClick={() => onMove(1)}><ArrowDown size={16} /></button></>}{onDelete && <button type="button" className="teaching-icon-button" aria-label={`Видалити запитання ${index + 1}`} disabled={count === 1} onClick={onDelete}><Trash2 size={16} /></button>}</div></div>
    <TeachingField label="Тип запитання"><select className={teachingInput} value={question.kind} onChange={event => changeKind(event.target.value as TeachingTestQuestionKind)}>{Object.entries(TEST_QUESTION_LABELS).map(([kind, label]) => <option key={kind} value={kind}>{label}</option>)}</select></TeachingField>
    <TeachingTestQuestionImageEditor key={question.id} images={question.images} imageUpload={imageUpload}
      onChange={images => onChange({ images })} onBusyChange={imageBusy} canStartUpload={canStartImageUpload}>
      {onImagePaste => <TeachingTestRichField label="Текст завдання" hint={question.kind === 'calculated' ? 'Позначайте змінні як {{a}} та {{b}}. Під час проходження студент побачить свої числа.' : question.kind === 'cloze' ? 'Позначте місця для відповідей як {{answer1}}, {{answer2}}. Кожен пропуск налаштуйте нижче.' : undefined}
        required multiline maxLength={10000} value={question.text} onChange={text => onChange({ text })} onImagePaste={onImagePaste} />}
    </TeachingTestQuestionImageEditor>
    <div className="teaching-test-grid"><TeachingField label="Вага запитання, балів"><input required type="number" min="0.01" max="10000" step="0.01" className={teachingInput} value={question.points} onChange={event => onChange({ points: Number(event.target.value) })} /></TeachingField><TeachingField label="На це запитання, секунд" hint="Мінімум 30 секунд. Порожнє поле означає лише загальний таймер тесту."><input type="number" min="30" max="86400" step="1" className={teachingInput} value={question.time_limit_seconds ?? ''} onChange={event => onChange({ time_limit_seconds: event.target.value ? Number(event.target.value) : null })} /></TeachingField></div>
    {question.kind === 'boolean' && <TeachingField label="Правильна відповідь"><select required className={teachingInput} value={typeof question.answer === 'string' ? question.answer : ''} onChange={event => onChange({ answer: event.target.value || undefined })}><option value="">Оберіть правильну відповідь</option><option value="true">Так</option><option value="false">Ні</option></select></TeachingField>}
    {question.kind === 'sequence_select' && <TeachingField label="Скільки елементів обрати" hint="Наприклад, 3 потрібні елементи з 5. Позначте їх нижче та впорядкуйте."><input required type="number" min="1" max={Math.max(1, question.options.length - 1)} step="1" className={teachingInput} value={question.selection_count || ''} onChange={event => onChange({ selection_count: event.target.value ? Number(event.target.value) : undefined })} /></TeachingField>}
    {optionKind && <><p className="text-xs text-muted-foreground">{question.kind === 'choice' ? 'Позначте одну правильну відповідь.' : question.kind === 'multiple' ? 'Позначте всі правильні відповіді. За вибір зайвих варіантів частковий бал зменшується.' : question.kind === 'sequence_select' ? 'Позначте лише потрібні елементи. Непозначені будуть зайвими.' : question.kind === 'sequence' ? 'Додайте елементи, потім задайте правильний порядок.' : 'Додайте елементи та вкажіть правильну категорію кожного.'}{optionPhotos && ' Для варіанта можна використати текст, одне фото або обидва.'}</p>{question.options.map((option, optionIndex) => <div className="teaching-test-option-edit teaching-test-option-rich" key={option.id}>
      {question.kind === 'choice' ? <input type="radio" aria-label={`Варіант ${optionIndex + 1} правильний`} name={`correct-${question.id}`} checked={question.answer === option.id} onChange={() => onChange({ answer: option.id })} /> : question.kind === 'multiple' || question.kind === 'sequence_select' ? <input type="checkbox" aria-label={`Варіант ${optionIndex + 1} правильний`} checked={answerLines.includes(option.id)} onChange={event => onChange({ answer: event.target.checked ? [...answerLines, option.id] : answerLines.filter(id => id !== option.id) })} /> : <span>{optionIndex + 1}</span>}
      {optionPhotos
        ? <TeachingTestQuestionImageEditor option={optionIndex + 1} images={option.images} imageUpload={imageUpload}
          capacityReached={optionPhotoCount >= 12 && !option.images?.length} onBusyChange={imageBusy} canStartUpload={canStartImageUpload}
          onChange={images => updateOption(option.id, { images })}>
          {onImagePaste => <TeachingTestRichField label={`Елемент ${optionIndex + 1}`} maxLength={2000} required={!option.images?.length}
            value={option.text} onChange={text => updateOption(option.id, { text })} onImagePaste={onImagePaste} />}
        </TeachingTestQuestionImageEditor>
        : <TeachingTestRichField label={`Елемент ${optionIndex + 1}`} maxLength={2000} required
          value={option.text} onChange={text => updateOption(option.id, { text })} />}
      {!optionPhotos && Boolean(option.images?.length) && <div className="teaching-note">Фото збережено після зміни типу. Для цього типу приберіть його або поверніться до вибору відповіді.<TeachingButton onClick={() => updateOption(option.id, { images: undefined })}>Прибрати фото з елемента</TeachingButton></div>}
      <button type="button" disabled={question.options.length <= 2} className="teaching-icon-button" aria-label={`Видалити елемент ${optionIndex + 1}`} onClick={() => removeOption(option.id)}><Trash2 size={15} /></button>
    </div>)}<TeachingButton disabled={question.options.length >= 30} onClick={() => { const option = { id: crypto.randomUUID(), text: '' }; onChange({ options: [...question.options, option], ...(question.kind === 'sequence' && Array.isArray(question.answer) ? { answer: [...order, option.id] } : {}) }) }}><Plus size={14} />Додати елемент</TeachingButton></>}
    {question.kind === 'sorting' && <div className="teaching-test-section"><h3>Категорії та правильне розміщення</h3>{question.buckets.map((bucket, bucketIndex) => <div key={bucket.id} className="teaching-test-option-edit"><input required aria-label={`Категорія ${bucketIndex + 1}`} className={teachingInput} maxLength={300} value={bucket.text} onChange={event => onChange({ buckets: question.buckets.map(item => item.id === bucket.id ? { ...item, text: event.target.value } : item) })} /><button type="button" className="teaching-icon-button" disabled={question.buckets.length <= 2} aria-label={`Видалити категорію ${bucketIndex + 1}`} onClick={() => onChange({ buckets: question.buckets.filter(item => item.id !== bucket.id), answer: Object.fromEntries(Object.entries(question.answer || {}).filter(([, id]) => id !== bucket.id)) })}><Trash2 size={15} /></button></div>)}<TeachingButton disabled={question.buckets.length >= 10} onClick={() => onChange({ buckets: [...question.buckets, { id: crypto.randomUUID(), text: '' }] })}><Plus size={14} />Додати категорію</TeachingButton>{question.options.map((option, index) => <TeachingField key={option.id} label={option.text || `Елемент ${index + 1}`}><select required className={teachingInput} value={(question.answer as Record<string, string>)?.[option.id] || ''} onChange={event => onChange({ answer: { ...(question.answer as Record<string, string>), [option.id]: event.target.value } })}><option value="">Оберіть правильну категорію</option>{question.buckets.map((bucket, index) => <option key={bucket.id} value={bucket.id}>{bucket.text || `Категорія ${index + 1}`}</option>)}</select></TeachingField>)}</div>}
    {(question.kind === 'sequence' || question.kind === 'sequence_select') && <div className="teaching-test-section"><h3>Правильний порядок</h3>
      {question.kind === 'sequence_select' && <p>Обрано {order.length} із {question.selection_count || '…'} потрібних елементів.</p>}
      {question.kind === 'sequence' && !order.length && <TeachingButton onClick={() => onChange({ answer: question.options.map(option => option.id) })}>Задати порядок з усіх елементів</TeachingButton>}
      <div className="teaching-test-sequence">{order.map((id, index) => <div className="teaching-test-sequence-row" key={id}><span>{index + 1}</span><p>{question.options.find(option => option.id === id)?.text || 'Заповніть елемент'}</p><div><button type="button" className="teaching-icon-button" aria-label={`Правильний елемент ${index + 1} вище`} disabled={!index} onClick={() => moveAnswer(index, -1)}><ArrowUp size={16} /></button><button type="button" className="teaching-icon-button" aria-label={`Правильний елемент ${index + 1} нижче`} disabled={index === order.length - 1} onClick={() => moveAnswer(index, 1)}><ArrowDown size={16} /></button></div></div>)}</div></div>}
    {question.kind === 'short_text' && <><TeachingField label="Допустимі відповіді" hint="Кожна відповідь з нового рядка. Пробіли на початку й у кінці не враховуються."><textarea required rows={3} className={teachingInput} value={answerLines.join('\n')} onChange={event => onChange({ answer: event.target.value.split('\n') })} /></TeachingField><label className="teaching-check"><input type="checkbox" checked={Boolean(question.case_sensitive)} onChange={event => onChange({ case_sensitive: event.target.checked })} />Враховувати великі й малі літери</label></>}
    {question.kind === 'numerical' && <TeachingField label="Правильне число"><input required type="text" inputMode="decimal" className={teachingInput} value={typeof question.answer === 'string' ? question.answer : ''} onChange={event => onChange({ answer: event.target.value.replace(',', '.') })} /></TeachingField>}
    {['numerical', 'calculated'].includes(question.kind) && <TeachingField label="Допустима абсолютна похибка" hint="Наприклад, 0,01. Нуль означає точний результат."><input required type="number" min="0" max="1000000000" step="any" className={teachingInput} value={question.tolerance ?? 0} onChange={event => onChange({ tolerance: Number(event.target.value) })} /></TeachingField>}
    {question.kind === 'calculated' && question.calculation && <div className="teaching-test-section"><TeachingField label="Формула правильної відповіді" hint="Доступні +, −, *, / та дужки. Назви змінних пишіть без фігурних дужок, наприклад a * b."><input required className={teachingInput} maxLength={500} value={question.calculation.formula} onChange={event => onChange({ calculation: { ...question.calculation!, formula: event.target.value } })} /></TeachingField><p>Для кожного студента числа обираються один раз. Після оновлення сторінки вони не зміняться.</p>{question.calculation.variables.map((variable, index) => <div key={index} className="teaching-calculation-variable">{(['name', 'min', 'max', 'step'] as const).map(field => <TeachingField key={field} label={field === 'name' ? 'Змінна' : field === 'min' ? 'Від' : field === 'max' ? 'До' : 'Крок'}><input required type={field === 'name' ? 'text' : 'number'} step="any" min={field === 'step' ? 0.000001 : undefined} className={teachingInput} value={variable[field]} onChange={event => onChange({ calculation: { ...question.calculation!, variables: question.calculation!.variables.map((item, at) => at === index ? { ...item, [field]: field === 'name' ? event.target.value : Number(event.target.value) } : item) } })} /></TeachingField>)}<button type="button" className="teaching-icon-button" disabled={question.calculation!.variables.length <= 1} aria-label={`Видалити змінну ${variable.name}`} onClick={() => onChange({ calculation: { ...question.calculation!, variables: question.calculation!.variables.filter((_, at) => at !== index) } })}><Trash2 size={15} /></button></div>)}<TeachingButton disabled={question.calculation.variables.length >= 8} onClick={() => onChange({ calculation: { ...question.calculation!, variables: [...question.calculation!.variables, { name: `x${question.calculation!.variables.length + 1}`, min: 1, max: 10, step: 1 }] } })}><Plus size={14} />Додати змінну</TeachingButton></div>}
    {question.kind === 'cloze' && <div className="teaching-test-section"><h3>Пропуски та допустимі відповіді</h3>{question.gaps?.map((gap, index) => <div className="teaching-gap-editor" key={index}><TeachingField label="Позначка пропуску"><input required className={teachingInput} value={gap.id} maxLength={32} onChange={event => onChange({ gaps: question.gaps!.map((item, at) => at === index ? { ...item, id: event.target.value } : item) })} /></TeachingField><TeachingField label="Допустимі відповіді, кожна з нового рядка"><textarea required rows={2} className={teachingInput} value={gap.answers.join('\n')} onChange={event => onChange({ gaps: question.gaps!.map((item, at) => at === index ? { ...item, answers: event.target.value.split('\n') } : item) })} /></TeachingField><TeachingButton disabled={question.gaps!.length <= 1} onClick={() => onChange({ gaps: question.gaps!.filter((_, at) => at !== index) })}><Trash2 size={14} />Видалити пропуск</TeachingButton></div>)}<TeachingButton disabled={(question.gaps?.length || 0) >= 20} onClick={() => onChange({ gaps: [...question.gaps || [], { id: `answer${(question.gaps?.length || 0) + 1}`, answers: [''] }] })}><Plus size={14} />Додати пропуск</TeachingButton></div>}
    {question.kind === 'essay' && <div className="teaching-test-section"><p className="teaching-note">Розгорнуту відповідь перевіряє викладач. Автоматичний результат не буде зараховано як остаточну оцінку.</p><TeachingRubricEditor value={question.rubric || null} onChange={rubric => onChange({ rubric })} /></div>}
    {['sorting', 'sequence', 'sequence_select', 'multiple', 'cloze'].includes(question.kind) && <label className="teaching-check"><input type="checkbox" checked={question.partial_credit} onChange={event => onChange({ partial_credit: event.target.checked })} />Нараховувати частину балів за правильні елементи</label>}
  </section>
}
