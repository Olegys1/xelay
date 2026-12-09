// Execute the real editor handlers and pure draft/target helpers. Synthetic
// repositories and session storage only; no browser account or network calls.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import vm from 'node:vm'
import ts from 'typescript'

const read = name => readFile(new URL('../../' + name, import.meta.url), 'utf8')
const source = await read('src/components/teaching/TeachingPublications.tsx')
const targetSource = await read('src/components/teaching/TeachingMultiAssignmentTargets.tsx')
function load(source, imports = {}, globals = {}) {
  const module = { exports: {} }
  const output = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText
  vm.runInNewContext(output, { module, exports: module.exports, Intl, Date, URL, Error, DOMException, AbortController, TextEncoder,
    crypto: { randomUUID }, ...globals, require(name) { assert.ok(name in imports, 'Known dependency ' + name); return imports[name] } })
  return module.exports
}
const audience = load(await read('src/lib/teachingAudience.ts'), { './supabase': { supabase: {} } })
const labels = load(await read('src/lib/resourceLinkLabels.ts'))
const grading = load(await read('src/lib/teachingGrading.ts'))
const journalPreferences = load(await read('src/lib/teachingJournalPreferences.ts'))
const lessonRoles = load(await read('src/lib/teachingLessonRoles.ts'))
const semesterJournal = load(await read('src/lib/teachingSemesterJournal.ts'), { './teachingGrading': grading })
const legal = load(await read('src/lib/legal.ts'))
const directory = load(await read('src/lib/teachingGroupDirectory.ts'))
const groupVisibility = load(await read('src/lib/studyGroupVisibility.ts'))
const multi = load(await read('src/lib/teachingMultiAssignments.ts'))
const deadline = load(await read('src/lib/teachingAssignmentDeadline.ts'))
const colleagues = load(await read('src/lib/teachingColleagues.ts'), { './supabase': { supabase: {} } })
const times = load(await read('src/lib/scheduleCopyTimes.ts'))
const timetable = load(await read('src/lib/studyGroupTimetable.ts'), { './supabase': { supabase: {} }, './teachingAudience': audience, './scheduleCopyTimes': times })
const seminars = load(await read('src/lib/seminars.ts'), { './supabase': { supabase: {} }, './profiles': {}, './seminarResources': {}, './studyGroupTimetable': timetable, './scheduleSubjects': {} })
const teachingSupabase = {}
const fileLimits = load(await read('src/lib/teachingFileLimits.ts'))
const fileLimitHookSource = await read('src/components/teaching/useTeachingFileLimit.ts')
const teaching = load(await read('src/lib/teaching.ts'), {
  './teachingFileLimits': fileLimits,
  './teachingJournalPreferences': journalPreferences,
  './teachingLessonRoles': lessonRoles,
  './supabase': { supabase: teachingSupabase }, './teachingAudience': audience, './resourceLinkLabels': labels, './teachingGrading': grading,
  './uploadContentVerification': { validateAcademicUploadFile() {}, verifyUploadedContent() {} }, './teachingFileUpload': { uploadTeachingStorageFile() {} }, './teachingMaterialPreview': {},
  './teachingColleagues': colleagues,
  './teachingSemesterJournal': semesterJournal, './teachingGradeVoice': {},
  './seminars': seminars,
})
const timingSource = await read('src/components/teaching/TeachingPublicationTimingFields.tsx')
const draftSource = await read('src/lib/teachingPublicationDraft.ts')
const plain = value => JSON.parse(JSON.stringify(value))
const nodes = tree => !tree || typeof tree !== 'object' ? [] : Array.isArray(tree) ? tree.flatMap(nodes) : [tree, ...nodes(tree.props?.children)]
const text = tree => tree == null || typeof tree === 'boolean' ? '' : Array.isArray(tree) ? tree.map(text).join('') : typeof tree === 'object' ? text(tree.props?.children) : String(tree)
const snapshot = () => ({ course: { id: 'course-a', owner_id: 'teacher-a', title: 'Synthetic subject', version: 1,
  starts_on: '2026-09-01', ends_on: '2026-12-31', archived_at: null, permissions: ['assignments', 'grades', 'materials'], grading_rules: { categories: [] } },
  groups: ['group-a', 'group-b', 'group-c'].map((id, index) => ({ group_id: id, status: 'accepted', group_name: 'Synthetic ' + index, permissions: ['assignments', 'grades', 'materials'] })), assignments: [], materials: [] })
const target = (groupId = 'group-b', patch = {}) => ({ ...multi.emptyMultiAssignmentTarget(groupId), placementMode: 'unplaced', lessonDate: '2026-11-03', deadline: '2026-11-03T18:00', closesAt: '2026-11-04T18:00', ...patch })

function fixture(overrides = {}, component = 'PublicationEditor') {
  const cells = [], effects = [], calls = [], listeners = new Map(), storage = overrides.storage || new Map()
  let index = 0, tree, closes = 0
  const window = { sessionStorage: { getItem: key => storage.get(key) || null, setItem: (key, value) => storage.set(key, value), removeItem: key => storage.delete(key) }, addEventListener: (name, fn) => listeners.set(name, fn), removeEventListener: name => listeners.delete(name) }
  const depsEqual = (a, b) => a?.length === b?.length && a?.every((value, i) => Object.is(value, b[i]))
  const react = {
    lazy: () => 'LazyMaterial', Suspense: 'Suspense',
    useState(initial) { const i = index++; if (!cells[i]) cells[i] = { value: typeof initial === 'function' ? initial() : initial }; return [cells[i].value, next => { cells[i].value = typeof next === 'function' ? next(cells[i].value) : next }] },
    useRef(initial) { const i = index++; if (!cells[i]) cells[i] = { current: initial }; return cells[i] },
    useCallback(fn, deps) { const i = index++; if (!cells[i] || !depsEqual(cells[i].deps, deps)) cells[i] = { value: fn, deps }; return cells[i].value },
    useEffect(fn, deps) { const i = index++; if (!cells[i] || !depsEqual(cells[i].deps, deps)) { const previous = cells[i]; cells[i] = { deps }; effects.push(() => { previous?.cleanup?.(); cells[i].cleanup = fn() }) } },
  }
  const jsx = { jsx: (type, props) => ({ type, props }), jsxs: (type, props) => ({ type, props }) }
  const ui = Object.fromEntries(['TeachingButton', 'TeachingEmpty', 'TeachingField', 'TeachingModal'].map(name => [name, name])); ui.teachingInput = 'input'
  const icons = new Proxy({}, { get: (_, name) => name })
  const drafts = load(draftSource, { './teachingFileLimits': fileLimits }, { window })
  const multiDrafts = load(awaitedMultiSource, {}, { window })
  const timing = load(timingSource, { react, 'react/jsx-runtime': jsx, 'lucide-react': icons, '../../lib/teaching': teaching, './TeachingUI': ui })
  const imports = { react, 'react/jsx-runtime': jsx, 'lucide-react': icons, '../../lib/teaching': teaching, '../../lib/resourceLinkLabels': labels,
    '../OfflineMaterialSave': { OfflineMaterialSave: 'OfflineMaterialSave' }, '../../lib/offlineMaterialDownload': { offlineFileSupported: () => false },
    './useTeachingFileLimit': load(fileLimitHookSource, { react, '../../lib/teachingFileLimits': fileLimits }),
    '../../lib/teachingFileLimits': fileLimits,
    '../../lib/legal': legal, '../../lib/teachingPublicationDraft': drafts, '../../lib/teachingGroupDirectory': directory,
    '../../lib/studyGroupVisibility': groupVisibility, '../../lib/teachingAudience': audience, './TeachingAudienceFields': { TeachingAudienceFields: 'TeachingAudienceFields' }, './teaching-audiences.css': {},
    '../../lib/teachingMultiAssignments': multiDrafts, '../../lib/teachingMaterialPreview': { canPreviewTeachingMaterial: () => true },
    '../../lib/teachingAssignmentDeadline': deadline,
    './TeachingAssignmentDeadlineFields': { TeachingAssignmentDeadlineFields: 'TeachingAssignmentDeadlineFields' },
    '../../lib/teachingGrading': grading, '../../lib/studyGroupTimetable': timetable, './TeachingUI': ui,
    './TeachingSubmissionReview': { TeachingSubmissionReview: 'TeachingSubmissionReview' }, './TeachingMaterialWithdrawal': { TeachingMaterialWithdrawal: 'TeachingMaterialWithdrawal' },
    './TeacherSourceBadge': { TeacherSourceBadge: 'TeacherSourceBadge' }, './TeachingAssignmentLessonFields': { TeachingAssignmentLessonFields: 'TeachingAssignmentLessonFields' },
    './TeachingGradingRulesEditor': { TeachingWorkTypeField: 'TeachingWorkTypeField' }, './TeachingPublicationTimingFields': timing,
    './TeachingMultiAssignmentTargets': { TeachingMultiAssignmentTargets: 'TeachingMultiAssignmentTargets', TeachingMultiAssignmentPreview: 'TeachingMultiAssignmentPreview' },
  }
  const api = load(component.includes('MultiAssignment') ? targetSource + '\nexport { MultiAssignmentTargetFields };' : component === 'AssignmentCopyEditor' ? source + '\nexport { AssignmentCopyEditor };' : source, imports, { window })
  const repository = { assignmentLessons: async () => ({ lessons: [] }), classroomMutate: async (action, payload) => { calls.push({ action, payload }); return { id: payload.id, version: 1 } }, mutate: async (action, payload) => { calls.push({ action, payload }); return {} }, upload: async () => { calls.push({ action: 'upload' }); throw Error('Unexpected upload') }, ...overrides.repository }
  const props = { kind: 'assignment', initial: null, groupId: 'group-a', snapshot: snapshot(), repository, userId: 'teacher-a', onClose: () => closes++, onRefresh: async () => {}, ...overrides, repository }
  function render() { index = 0; tree = api[component](props); effects.splice(0).forEach(effect => effect()); return tree }
  render()
  return { props, cells, calls, storage, render, get tree() { return tree }, get closes() { return closes },
    find(predicate) { const node = nodes(tree).find(predicate); assert.ok(node, 'Expected rendered node'); return node },
    input(name, value) { this.find(node => node.props?.name === name).props.onChange({ target: { value } }); render() },
    additional(value) { this.find(node => node.type === 'TeachingMultiAssignmentTargets').props.onChange(value); render() },
    valid(group, valid) { this.find(node => node.type === 'TeachingMultiAssignmentTargets').props.onValidityChange(group, valid); render() },
    async submit(intent = 'draft') { this.find(node => node.type === 'form').props.onSubmit({ preventDefault() {}, nativeEvent: { submitter: { getAttribute: () => intent } } }); for (let i = 0; i < 20; i++) await Promise.resolve(); render() },
    button(label) { return this.find(node => ['TeachingButton', 'button'].includes(node.type) && text(node) === label) },
    unmount() { cells.forEach(cell => cell?.cleanup?.()) },
  }
}
const awaitedMultiSource = await read('src/lib/teachingMultiAssignments.ts')

test('lesson role transport forwards the captured teacher and version and validates types before any RPC', async t => {
  const calls = []
  teachingSupabase.rpc = async (name, payload) => { calls.push({ name, payload: plain(payload) }); return { data: { course_id: payload.p_course_id, group_id: payload.p_group_id, lesson_types: payload.p_lesson_types, version: payload.p_version + 1 }, error: null } }
  t.after(() => { delete teachingSupabase.rpc })
  const repository = teaching.supabaseTeachingRepository
  const saved = await repository.saveLessonRole('exact-course', 'exact-group', ['seminar', 'lecture'], 4, 'captured-teacher')
  assert.deepEqual(calls, [{ name: 'xelay_teaching_lesson_role_save', payload: { p_course_id: 'exact-course', p_group_id: 'exact-group', p_lesson_types: ['lecture', 'seminar'], p_version: 4, p_expected_user_id: 'captured-teacher' } }])
  assert.equal(saved.version, 5)
  for (const invalid of [['lecture', 'lecture'], ['unknown-kind'], null, 'seminar']) assert.throws(() => repository.saveLessonRole('exact-course', 'exact-group', invalid, 4, 'captured-teacher'), /TEACHING_LESSON_ROLE_INVALID/)
  for (const version of [-1, 1.5, Number.NaN, Number.MAX_SAFE_INTEGER + 1]) assert.throws(() => repository.saveLessonRole('exact-course', 'exact-group', ['lecture'], version, 'captured-teacher'), /TEACHING_CONFLICT/)
  assert.equal(calls.length, 1, 'Invalid input must not reach the server')
  await repository.saveLessonRole('exact-course', 'exact-group', [], 0, 'captured-teacher')
  assert.deepEqual(calls[1].payload.p_lesson_types, [])
  assert.equal(calls[1].payload.p_version, 0)
  assert.equal(calls[1].payload.p_expected_user_id, 'captured-teacher')
})

test('multi-group controls hide test-group labels while visible edits preserve stored hidden targets', () => {
  const hidden = '445fcadc-95e2-4f8c-bfb3-6d0998030a01', real = 'd54d0a4e-eb72-4ac4-8f5f-cc0bcc3bcab4'
  const groups = Object.freeze([
    Object.freeze({ group_id: hidden, group_name: 'Hidden test', status: 'accepted' }),
    Object.freeze({ group_id: real, group_name: 'ЕУБ-4', status: 'accepted' }),
  ])
  const targets = Object.freeze([Object.freeze(target(hidden)), Object.freeze(target(real))])
  let next
  const fx = fixture({ groups, targets, onChange(value) { next = plain(value) } }, 'TeachingMultiAssignmentTargets')
  const groupBoxes = nodes(fx.tree).filter(node => node.type === 'input' && node.props.type === 'checkbox')
  assert.equal(groupBoxes.length, 1)
  assert.equal(groupBoxes[0].props.name, `multi-assignment-group-${real}`)
  assert.ok(!text(fx.tree).includes('Hidden test'))
  groupBoxes[0].props.onChange({ target: { checked: false } })
  assert.deepEqual(next.map(row => row.groupId), [hidden])
  assert.equal(targets.length, 2)
  const preview = fixture({ targets, groups, lessonLabels: {} }, 'TeachingMultiAssignmentPreview')
  assert.ok(text(preview.tree).includes('ЕУБ-4'))
  assert.ok(!text(preview.tree).includes('Hidden test'))
})

test('target payload keeps each group placement and timestamps independent; duplicate and oversized target sets fail closed', () => {
  const first = target('group-a'), other = target('group-b', { lessonDate: '2026-11-05', deadline: '', closesAt: '' })
  const result = multi.multiAssignmentTargets(first, [other], teaching.kyivDeadline)
  assert.deepEqual(plain(result).map(row => row.group_id), ['group-a', 'group-b'])
  assert.equal(result[0].due_at, teaching.kyivDeadline(first.deadline)); assert.equal(result[1].due_at, null)
  assert.equal(result[1].lesson_date, '2026-11-05'); assert.equal(result[1].schedule_item_id, null)
  assert.throws(() => multi.multiAssignmentTargets(first, [first], teaching.kyivDeadline), /INVALID_INPUT/)
  assert.throws(() => multi.multiAssignmentTargets(first, Array.from({ length: 30 }, (_, i) => target('g' + i)), teaching.kyivDeadline), /INVALID_INPUT/)
})
test('first submit previews every target and exact condition; only explicit confirmation creates one shared assignment', async () => {
  const fx = fixture()
  fx.input('publication-title', 'Synthetic reviewed homework'); fx.additional([target()])
  await fx.submit('draft')
  assert.equal(fx.calls.length, 0)
  const preview = fx.find(node => node.type === 'TeachingMultiAssignmentPreview')
  assert.deepEqual(plain(preview.props.targets).map(row => row.groupId), ['group-a', 'group-b'])
  assert.ok(text(fx.tree).includes('Synthetic reviewed homework'))
  assert.ok(text(fx.tree).includes('Підтвердити чернетку для 2 груп'))
  await fx.submit('draft')
  assert.equal(fx.calls.length, 1); assert.equal(fx.calls[0].action, 'save_multi_group_assignment')
  assert.equal(fx.calls[0].payload.expected_user_id, 'teacher-a'); assert.equal(fx.calls[0].payload.version, 0)
  assert.equal(fx.calls[0].payload.targets.length, 2)
  assert.equal(fx.calls[0].payload.targets[1].due_at, teaching.kyivDeadline(target().deadline))
  assert.equal(fx.storage.size, 0); assert.equal(fx.closes, 1)
})
test('editing after preview invalidates the approval and needs another preview before a write', async () => {
  const fx = fixture()
  fx.input('publication-title', 'First condition'); fx.additional([target()]); await fx.submit()
  fx.button('Редагувати параметри').props.onClick(); fx.render()
  fx.input('publication-title', 'Changed condition'); await fx.submit()
  assert.equal(fx.calls.length, 0)
  assert.ok(text(fx.tree).includes('Changed condition'))
  await fx.submit()
  assert.equal(fx.calls[0].payload.title, 'Changed condition')
})
test('publication requires valid placement and timing for every group before preview or write', async () => {
  const fx = fixture()
  fx.input('publication-title', 'Synthetic publish'); fx.additional([target()])
  fx.find(node => node.type === 'TeachingAssignmentLessonFields').props.onValidityChange(true); fx.render()
  await fx.submit('published')
  assert.equal(fx.calls.length, 0); assert.ok(!nodes(fx.tree).some(node => node.type === 'TeachingMultiAssignmentPreview'))
  fx.valid('group-b', true); fx.additional([target('group-b', { closesAt: '2026-11-02T18:00' })]); await fx.submit('published')
  assert.equal(fx.calls.length, 0); assert.ok(text(fx.tree).includes('Остаточне закриття не може бути раніше'))
  fx.additional([target()]); await fx.submit('published')
  assert.ok(nodes(fx.tree).some(node => node.type === 'TeachingMultiAssignmentPreview'))
  assert.equal(fx.calls.length, 0)
  await fx.submit('published'); assert.equal(fx.calls[0].payload.status, 'published')
})
test('multi-target drafts restore only the same account/course/group/editor and discard unauthorized target snapshots', async () => {
  const storage = new Map(), first = fixture({ storage })
  first.input('publication-title', 'Synthetic recovered condition'); first.additional([target()]); first.unmount()
  const restored = fixture({ storage })
  assert.equal(restored.find(node => node.props?.name === 'publication-title').props.value, 'Synthetic recovered condition')
  assert.equal(restored.find(node => node.type === 'TeachingMultiAssignmentTargets').props.targets[0].groupId, 'group-b')
  const otherAccount = fixture({ storage, userId: 'teacher-other' })
  assert.equal(otherAccount.find(node => node.type === 'TeachingMultiAssignmentTargets').props.targets.length, 0)
  const otherGroup = fixture({ storage, groupId: 'group-c' })
  assert.equal(otherGroup.find(node => node.type === 'TeachingMultiAssignmentTargets').props.targets.length, 0)
  const differentCourse = snapshot(); differentCourse.course.id = 'course-other'
  const otherCourse = fixture({ storage, snapshot: differentCourse })
  assert.equal(otherCourse.find(node => node.type === 'TeachingMultiAssignmentTargets').props.targets.length, 0)
  const key = [...storage.keys()].find(key => key.endsWith(':multi-targets:v1'))
  assert.equal(multi.readMultiAssignmentDraft(key, 'wrong-editor', 0, ['group-b'], windowlessStorage(storage)), null)
  const record = JSON.parse(storage.get(key))
  assert.equal(multi.readMultiAssignmentDraft(key, record.editor_id, 1, ['group-b'], windowlessStorage(storage)), null)
  assert.equal(multi.readMultiAssignmentDraft(key, record.editor_id, 0, ['group-c'], windowlessStorage(storage)), null)
})
function windowlessStorage(storage) { return { getItem: key => storage.get(key) || null, setItem: (key, value) => storage.set(key, value), removeItem: key => storage.delete(key) } }
test('stale account, removed target permission and material editor cannot reuse batch flow', async () => {
  const fx = fixture()
  fx.input('publication-title', 'Synthetic homework'); fx.additional([target()]); await fx.submit()
  fx.props.userId = 'another-account'; fx.render(); await fx.submit()
  assert.equal(fx.calls.length, 0); assert.ok(text(fx.tree).includes('Акаунт змінився'))
  const scoped = fixture(); scoped.input('publication-title', 'Scoped'); scoped.additional([target()])
  scoped.props.snapshot.groups[1].permissions = []; scoped.render(); await scoped.submit()
  assert.equal(scoped.calls.length, 0)
  const material = fixture({ kind: 'material' })
  assert.ok(!nodes(material.tree).some(node => node.type === 'TeachingMultiAssignmentTargets'))
})
test('ordinary single-group save retains its existing action and target contract without requiring batch confirmation', async () => {
  const fx = fixture(); fx.input('publication-title', 'Single synthetic homework'); await fx.submit()
  assert.equal(fx.calls.length, 1); assert.equal(fx.calls[0].action, 'save_group_assignment')
  assert.deepEqual(plain(fx.calls[0].payload.targets).map(row => row.group_id), ['group-a'])
})

test('opening an existing assignment preserves due and final closure until the teacher explicitly changes the mode', async () => {
  const due = '2026-11-03T16:00:00.000Z', closes = '2026-11-08T16:00:00.000Z'
  const initial = { id: 'synthetic-existing', course_id: 'course-a', created_by: 'teacher-a', title: 'Synthetic homework', body: '', links: [], attachments: [], version: 2, status: 'draft',
    targets: [{ group_id: 'group-a', due_at: due, closes_at: closes, lesson_date: '2026-11-03', placement_mode: 'unplaced' }] }
  const unchanged = fixture({ initial })
  assert.equal(unchanged.find(node => node.type === 'TeachingAssignmentDeadlineFields').props.mode, 'fixed')
  await unchanged.submit()
  assert.equal(Date.parse(unchanged.calls[0].payload.targets[0].due_at), Date.parse(due))
  assert.equal(Date.parse(unchanged.calls[0].payload.targets[0].closes_at), Date.parse(closes))
  const edited = fixture({ initial })
  edited.find(node => node.type === 'TeachingAssignmentDeadlineFields').props.onMode('free'); edited.render()
  await edited.submit()
  assert.equal(edited.calls[0].payload.targets[0].due_at, null)
  assert.equal(Date.parse(edited.calls[0].payload.targets[0].closes_at), Date.parse(closes))
})

test('a teacher must complete the chosen fixed deadline before publishing, while a free deadline remains explicit', async () => {
  const fx = fixture(); fx.input('publication-title', 'Synthetic deadline choice')
  fx.find(node => node.type === 'TeachingAssignmentLessonFields').props.onValidityChange(true); fx.render()
  fx.find(node => node.type === 'TeachingAssignmentDeadlineFields').props.onMode('fixed'); fx.render()
  await fx.submit('published')
  assert.equal(fx.calls.length, 0)
  assert.ok(text(fx.tree).includes('Оберіть дату й час здачі'))
  fx.find(node => node.type === 'TeachingAssignmentDeadlineFields').props.onMode('free'); fx.render()
  await fx.submit('published')
  assert.equal(fx.calls.length, 1)
  assert.equal(fx.calls[0].payload.targets[0].due_at, null)
})

test('copying an assignment explicitly supports a free due date and validates a selected fixed date', async () => {
  const options = { assignment: { id: 'synthetic-source', version: 1, title: 'Synthetic source', max_points: null }, currentGroupId: 'group-a', onCopied() {} }
  const free = fixture(options, 'AssignmentCopyEditor')
  free.input('assignment-copy-group', 'group-b')
  assert.equal(free.find(node => node.type === 'TeachingAssignmentDeadlineFields').props.mode, 'free')
  await free.submit()
  assert.equal(free.calls[0].action, 'copy_assignment')
  assert.equal(free.calls[0].payload.due_at, null)
  const fixed = fixture(options, 'AssignmentCopyEditor')
  fixed.input('assignment-copy-group', 'group-b')
  fixed.find(node => node.type === 'TeachingAssignmentDeadlineFields').props.onMode('fixed'); fixed.render()
  await fixed.submit()
  assert.equal(fixed.calls.length, 0)
  fixed.find(node => node.type === 'TeachingAssignmentDeadlineFields').props.onDeadline('2026-11-03T18:00'); fixed.render()
  await fixed.submit()
  assert.equal(fixed.calls[0].payload.due_at, teaching.kyivDeadline('2026-11-03T18:00'))
})
test('account switch during a pending preview cannot install the old account’s approval', async () => {
  let release
  const fx = fixture({ repository: { assignmentLessons: async () => new Promise(resolve => { release = resolve }) } })
  fx.input('publication-title', 'Synthetic pending preview'); fx.additional([target()])
  const lessonFields = fx.find(node => node.type === 'TeachingAssignmentLessonFields')
  lessonFields.props.onDateChange('2026-11-03'); lessonFields.props.onLessonChange('slot-a'); lessonFields.props.onValidityChange(true); fx.render()
  await fx.submit()
  fx.props.userId = 'another-account'; fx.render()
  release({ lessons: [{ id: 'slot-a', group_id: 'group-a', subject: 'Synthetic subject', starts_at: '08:00', ends_at: '09:20' }] })
  for (let i = 0; i < 20; i++) await Promise.resolve()
  fx.render()
  assert.equal(fx.calls.length, 0)
  assert.ok(!nodes(fx.tree).some(node => node.type === 'TeachingMultiAssignmentPreview'))
  assert.ok(text(fx.tree).includes('Акаунт змінився'))
})
test('confirmed pending write is locked against a double click', async () => {
  let finish
  const gate = new Promise(resolve => { finish = resolve })
  const fx = fixture({ repository: { classroomMutate: async () => { fx.calls.push({ action: 'pending' }); await gate; return {} } } })
  fx.input('publication-title', 'Synthetic once'); fx.additional([target()]); await fx.submit()
  const form = fx.find(node => node.type === 'form')
  const event = { preventDefault() {}, nativeEvent: { submitter: { getAttribute: () => 'draft' } } }
  const first = form.props.onSubmit(event), second = form.props.onSubmit(event)
  assert.equal(fx.calls.length, 1); finish(); await Promise.all([first, second]); fx.render()
  assert.equal(fx.calls.length, 1)
})
test('per-group lesson picker ignores an obsolete group response and uses independent field names', async () => {
  let oldResolve
  const course = snapshot().course, group = snapshot().groups[1], chosen = target('group-b', { placementMode: 'lesson', scheduleItemId: '', lessonDate: '2026-11-03' })
  const lesson = (id, groupId) => ({ id, group_id: groupId, weekday: 2, starts_at: '10:00', ends_at: '11:20', subject: 'Synthetic subject', lesson_type: 'practice', valid_from: '2026-09-01', valid_until: '2026-12-31', week_pattern: 'every', excluded_dates: [] })
  const fx = fixture({ course, group, target: chosen, disabled: false, onChange() {}, onValidityChange() {}, repository: { assignmentLessons: async (_, groupId) => groupId === 'group-b' ? new Promise(resolve => { oldResolve = resolve }) : { lessons: [lesson('new-slot', 'group-c')] } } }, 'MultiAssignmentTargetFields')
  fx.props.target = { ...chosen, groupId: 'group-c' }; fx.props.group = snapshot().groups[2]; fx.render()
  await Promise.resolve(); await Promise.resolve(); fx.render()
  oldResolve({ lessons: [lesson('old-slot', 'group-b')] }); await Promise.resolve(); await Promise.resolve(); fx.render()
  assert.ok(nodes(fx.tree).some(node => node.type === 'option' && node.props.value === 'new-slot'))
  assert.ok(!nodes(fx.tree).some(node => node.type === 'option' && node.props.value === 'old-slot'))
  assert.ok(nodes(fx.tree).filter(node => node.type === 'select' || node.type === 'input').every(node => node.props.name.startsWith('multi-assignment-group-c-')))
})


test('scoped recipients and team submission survive save without restoring an old due date', async () => {
  const original = { id: 'item-a', course_id: 'course-a', title: 'Lab', body: '', links: [], attachments: [], status: 'draft', created_by: 'teacher-a', version: 1,
    targets: [{ group_id: 'group-a', due_at: '2026-11-03T16:00:00.000Z', closes_at: '2026-11-04T16:00:00.000Z', audience_mode: 'subgroups', subgroup_ids: ['subgroup-a'] }], submission_mode: 'team' }
  const fx = fixture({ initial: original, repository: { audiences: {} } })
  fx.find(node => node.type === 'TeachingAssignmentDeadlineFields').props.onMode('free'); fx.render()
  await fx.submit()
  assert.equal(fx.calls.length, 1)
  assert.equal(fx.calls[0].payload.targets[0].due_at, null)
  assert.equal(fx.calls[0].payload.targets[0].audience_mode, 'subgroups')
  assert.deepEqual(plain(fx.calls[0].payload.targets[0].subgroup_ids), ['subgroup-a'])
  assert.equal(fx.calls[0].payload.submission_mode, 'team')
})

test('an empty subgroup selection cannot silently publish to the whole group', async () => {
  const fx = fixture({ repository: { audiences: {} } }); fx.input('publication-title', 'Only subgroup')
  fx.find(node => node.type === 'TeachingAudienceFields').props.onChange({ group_id: 'group-a', audience_mode: 'subgroups', subgroup_ids: [] }); fx.render()
  await fx.submit()
  assert.equal(fx.calls.length, 0)
  assert.ok(text(fx.tree).includes('Оберіть одержувачів'))
})

test('changing scoped recipients after multi-group preview requires fresh confirmation', async () => {
  const fx = fixture({ repository: { audiences: {} } }); fx.input('publication-title', 'Scoped multiple groups'); fx.additional([target()])
  const audienceField = fx.find(node => node.type === 'TeachingAudienceFields' && node.props.groupId === 'group-a')
  await fx.submit(); assert.equal(fx.calls.length, 0)
  audienceField.props.onChange({ group_id: 'group-a', audience_mode: 'subgroups', subgroup_ids: ['subgroup-a'] }); fx.render()
  await fx.submit(); assert.equal(fx.calls.length, 0)
  await fx.submit(); assert.equal(fx.calls.length, 1)
  assert.deepEqual(plain(fx.calls[0].payload.targets[0].subgroup_ids), ['subgroup-a'])
})
