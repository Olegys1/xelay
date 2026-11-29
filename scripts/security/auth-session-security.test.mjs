// Executes the real helpers/components with isolated Auth mocks. No network or browser accounts.
import assert from 'node:assert/strict'
import test from 'node:test'
import * as profileNames from '../../src/lib/profileNames.ts'
import * as teachingTestDevice from '../../src/lib/teachingTestDevice.ts'
import { normalizeGroupReferralCode } from '../../src/lib/groupReferralInvitation.ts'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'
import vm from 'node:vm'
import ts from 'typescript'
import * as authBootstrap from '../../src/lib/authBootstrap.ts'
import * as authAccountBootstrap from '../../src/lib/authAccountBootstrap.ts'

const root = fileURLToPath(new URL('../../', import.meta.url))
const source = (path) => readFile(resolve(root, path), 'utf8')
const memoryStorage = () => {
  const values = new Map()
  return { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, String(value)), removeItem: (key) => values.delete(key), values }
}
function execute(sourceText, dependencies = {}, globals = {}) {
  const module = { exports: {} }
  const code = ts.transpileModule(sourceText, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText
  vm.runInNewContext(code, { module, exports: module.exports, require: (name) => {
    if (!(name in dependencies)) throw new Error(`Unexpected import: ${name}`)
    return dependencies[name]
  }, URL, URLSearchParams, console, setTimeout, clearTimeout, atob, ...globals })
  return module.exports
}
const parser = execute(await source('src/lib/authEmailLinks.ts')).parseEmailLink
const authEmailSource = await source('src/lib/authEmail.ts')
const googleAuthSource = await source('src/lib/authGoogle.ts')
const makeUser = (id) => ({ id, email: `${id}@example.test`, email_confirmed_at: '2026-10-03T00:00:00Z' })
const accessUser = makeUser('link-account')
const existingUser = makeUser('existing-account')
const linkUrl = (type = 'signup', path = '/auth/callback') => `https://example.test${path}#access_token=link-access&refresh_token=link-refresh&type=${type}`
function emailFixture(url = linkUrl(), { identity = accessUser, refreshUser = accessUser, identityError = null, refreshError = null, googleBootstrap = false } = {}) {
  const calls = []
  let current = existingUser
  const storage = memoryStorage()
  const window = { location: new URL(url), sessionStorage: storage, history: { state: null, replaceState: (_state, _title, path) => { calls.push(['scrub', path]); window.location = new URL(path, window.location.origin) } } }
  const supabase = { auth: {
    getUser: async (token) => { calls.push(['identity', token]); return { data: { user: identity }, error: identityError } },
    setSession: async (tokens) => { calls.push(['main-session', tokens]); current = refreshUser; return { data: { user: refreshUser, session: { ...tokens, user: refreshUser } }, error: null } },
  } }
  const emailLinkVerifier = () => ({ auth: { refreshSession: async (tokens) => {
    calls.push(['isolated-refresh', tokens])
    return { data: { user: refreshUser, session: refreshError ? null : { access_token: 'verified-access', refresh_token: 'verified-refresh', user: refreshUser } }, error: refreshError }
  } } })
  const google = googleBootstrap ? execute(googleAuthSource.replaceAll('import.meta.env.', 'buildEnv.'), {
    './supabase': { supabase }, './supabaseTransport': { createSupabaseTransport: () => { throw Error('Unexpected referral transport') } },
    '@supabase/supabase-js': { createClient: () => { throw Error('Unexpected referral auth client') } },
  }, { window, sessionStorage: storage, buildEnv: { VITE_GOOGLE_AUTH_ENABLED: 'true', DEV: false } }) : {}
  const exports = execute(authEmailSource, { './supabase': { supabase, emailLinkVerifier }, './authEmailLinks': { parseEmailLink: parser }, './authGoogle': google }, { window })
  return { exports, calls, storage, window, currentUser: () => current }
}
const native = (value) => JSON.parse(JSON.stringify(value))

test('legacy implicit signup/email/recovery links are route bound and cross-device compatible', () => {
  for (const [type, path, kind] of [['email_change', '/auth/callback', 'confirmation'], ['signup', '/auth/callback', 'confirmation'], ['email', '/auth/callback', 'confirmation'], ['recovery', '/reset-password', 'recovery']]) {
    const parsed = parser(new URL(linkUrl(type, path)))
    assert.equal(parsed.kind, kind)
    assert.deepEqual(native(parsed.tokens), { access_token: 'link-access', refresh_token: 'link-refresh' })
  }
  for (const url of [linkUrl('recovery'), linkUrl('signup', '/reset-password'), linkUrl('signup', '/profile'), 'https://example.test/auth/callback?type=signup&code=old-pkce-code', 'https://example.test/reset-password#type=recovery&access_token=only-access', `${linkUrl()}&error_description=expired`]) {
    assert.equal(parser(new URL(url)).tokens, null, url)
  }
})

test('only one unambiguous legacy referral code is migrated out of the authentication query namespace', () => {
  const code = '0123456789abcdef'.repeat(2)
  const original = new URL(`https://www.xelay.ink/referrals?code=${code}&utm_source=telegram#rules`)
  const before = original.href, parsed = parser(original)
  assert.equal(parsed.hasCredentials, false)
  assert.equal(parsed.tokens, null)
  assert.equal(parsed.kind, null)
  assert.equal(original.href, before, 'the pure parser must not mutate its input URL')
  const rewritten = new URL(parsed.referralHref, original.origin)
  assert.equal(rewritten.searchParams.get('ref'), code.toUpperCase())
  assert.equal(rewritten.searchParams.has('code'), false)
  assert.equal(rewritten.searchParams.get('utm_source'), 'telegram')
  assert.equal(rewritten.hash, '#rules')
  assert.deepEqual(native(parser(new URL(`https://www.xelay.ink/referrals?ref=${code}`))), { kind: null, hasError: false, hasCredentials: false, tokens: null, emailChangeHint: false, isEmailChange: false })

  const ordinary = [
    `https://www.xelay.ink/profile?code=${code}`, `https://www.xelay.ink/referrals/?code=${code}`,
    `https://www.xelay.ink/auth/callback?code=${code}&type=email`, `https://www.xelay.ink/reset-password?code=${code}&type=recovery`,
    `https://www.xelay.ink/referrals?code=${code}&code=${code}`, `https://www.xelay.ink/referrals?code=not-a-legacy-referral`,
    `https://www.xelay.ink/referrals?code=${code}&ref=${code}`,
    ...['access_token', 'refresh_token', 'token_hash', 'type', 'expires_in', 'expires_at', 'token_type', 'error', 'error_code', 'error_description', 'xelay_oauth', 'attempt', 'state', 'nonce', 'scope', 'id_token', 'provider_token', 'provider_refresh_token', 'code_verifier', 'code_challenge', 'session_state', 'response_type', 'client_id', 'redirect_uri', 'redirect_to']
      .flatMap(key => [`https://www.xelay.ink/referrals?code=${code}&${key}=`, `https://www.xelay.ink/referrals?code=${code}#${key}=synthetic`]),
    `https://www.xelay.ink/referrals?code=${code}#code=${code}`,
  ]
  for (const href of ordinary) {
    const candidate = parser(new URL(href))
    assert.equal(candidate.hasCredentials, true, href)
    assert.equal(Object.hasOwn(candidate, 'referralHref'), false, href)
    const boot = emailFixture(href)
    assert.equal(boot.window.location.searchParams.has('code'), false, 'ambiguous/auth-looking codes still get scrubbed: ' + href)
  }
})

test('the real Google and email bootstrap leaves canonical and legacy referral codes available to the router without touching a session', async () => {
  const code = '0123456789abcdef'.repeat(2)
  for (const parameter of ['ref', 'code']) {
    const fixture = emailFixture(`https://www.xelay.ink/referrals?${parameter}=${code}`, { googleBootstrap: true })
    const routerSearch = new URL(fixture.window.location.href).searchParams
    assert.equal(normalizeGroupReferralCode(routerSearch.get('ref')), code.toUpperCase())
    assert.equal(routerSearch.has('code'), false)
    assert.deepEqual(fixture.calls, parameter === 'code' ? [['scrub', `/referrals?ref=${code.toUpperCase()}`]] : [])
    assert.deepEqual(native(fixture.exports.initialAuthEmailLink), { hasError: false, isConfirmation: false, isRecovery: false, emailChangeHint: false, isEmailChange: false })
    assert.equal(fixture.storage.values.size, 0)
    assert.equal(fixture.currentUser().id, existingUser.id)
    await assert.rejects(fixture.exports.acceptEmailLink, /Invalid email link/)
    assert.equal(fixture.calls.some(([name]) => name === 'identity' || name === 'main-session' || name === 'isolated-refresh'), false)
  }
})

test('loading a link only scrubs credentials; identity inspection never switches the account', async () => {
  const fixture = emailFixture(`${linkUrl()}&expires_in=3600`)
  assert.deepEqual(fixture.calls, [['scrub', '/auth/callback']])
  assert.equal(fixture.currentUser().id, existingUser.id)
  assert.equal(fixture.storage.values.size, 0)
  assert.equal((await fixture.exports.emailLinkIdentity()).id, accessUser.id)
  assert.equal((await fixture.exports.emailLinkIdentity()).id, accessUser.id)
  assert.equal(fixture.calls.filter(([name]) => name === 'identity').length, 1)
  assert.equal(fixture.calls.filter(([name]) => name.includes('refresh') || name === 'main-session').length, 0)
  assert.equal(fixture.currentUser().id, existingUser.id)
})

test('a different refresh-token identity is rejected before touching the persisted session', async () => {
  const fixture = emailFixture(linkUrl(), { refreshUser: existingUser })
  await assert.rejects(fixture.exports.acceptEmailLink, /Invalid email session/)
  assert.equal(fixture.currentUser().id, existingUser.id)
  assert.equal(fixture.calls.filter(([name]) => name === 'main-session').length, 0)
  assert.deepEqual(fixture.calls.map(([name]) => name), ['scrub', 'identity', 'isolated-refresh'])
})

test('explicit consent verifies refresh first, applies only verified credentials, and consumes the link', async () => {
  const fixture = emailFixture(linkUrl('recovery', '/reset-password'))
  const session = await fixture.exports.acceptEmailLink()
  assert.equal(session.user.id, accessUser.id)
  assert.deepEqual(fixture.calls.map(([name]) => name), ['scrub', 'identity', 'isolated-refresh', 'main-session'])
  assert.deepEqual(native(fixture.calls.at(-1)[1]), { access_token: 'verified-access', refresh_token: 'verified-refresh' })
  await assert.rejects(fixture.exports.acceptEmailLink, /Invalid email link|already used/)
  assert.equal(fixture.calls.filter(([name]) => name === 'main-session').length, 1)
})

test('invalid, unconfirmed, errored and expired links fail without session writes', async () => {
  const cases = [
    emailFixture(linkUrl('invite')),
    emailFixture(`${linkUrl()}&error=access_denied`),
    emailFixture('https://example.test/auth/callback?type=signup&token_hash=legacy'),
    emailFixture(linkUrl(), { identity: { ...accessUser, email_confirmed_at: null } }),
    emailFixture(linkUrl(), { identityError: new Error('invalid JWT') }),
    emailFixture(linkUrl(), { refreshError: new Error('expired refresh') }),
  ]
  for (const fixture of cases) {
    await assert.rejects(fixture.exports.acceptEmailLink)
    assert.equal(fixture.calls.filter(([name]) => name === 'main-session').length, 0)
    assert.equal(fixture.currentUser().id, existingUser.id)
  }
})

test('both Auth clients disable URL session detection; verifier cannot persist or refresh in background', async () => {
  const options = []
  const code = (await source('src/lib/supabase.ts')).replace('import.meta.env.VITE_SUPABASE_URL', "'https://synthetic.supabase.test'").replace('import.meta.env.VITE_SUPABASE_ANON_KEY', "'synthetic-public-key'")
  const { emailLinkVerifier } = execute(code, {
    '@supabase/supabase-js': { createClient: (_url, _key, config) => { options.push(native(config)); return {} } },
    './supabaseTransport': { createSupabaseTransport: () => async () => {} },
    './teachingTestDevice': teachingTestDevice,
  })
  emailLinkVerifier()
  assert.deepEqual(options.map((config) => config.auth), [
    { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
    { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  ])
})

// Minimal hook runner exercises real component callbacks, cleanup and delayed requests.
// It intentionally does not claim browser rendering or React integration coverage.
function hookRunner() {
  const slots = []
  let cursor = 0
  let alive = true
  let writesAfterUnmount = 0
  const pending = []
  const changed = (a, b) => !a || a.length !== b.length || a.some((v, i) => v !== b[i])
  const react = {
    useState(initial) {
      const index = cursor++
      slots[index] ??= { value: typeof initial === 'function' ? initial() : initial }
      return [slots[index].value, (value) => { if (!alive) writesAfterUnmount++; slots[index].value = typeof value === 'function' ? value(slots[index].value) : value }]
    },
    useRef(value) { const index = cursor++; slots[index] ??= { current: value }; return slots[index] },
    useCallback(fn, deps) { const index = cursor++; if (changed(slots[index]?.deps, deps)) slots[index] = { value: fn, deps }; return slots[index].value },
    useEffect(fn, deps) { const index = cursor++; if (changed(slots[index]?.deps, deps)) { const previous = slots[index]; slots[index] = { deps, cleanup: previous?.cleanup }; pending.push(() => { previous?.cleanup?.(); slots[index].cleanup = fn() }) } },
  }
  const jsx = (type, props) => ({ type, props })
  return { react, runtime: { jsx, jsxs: jsx, Fragment: 'fragment' }, render: (fn, props) => { cursor = 0; const tree = fn(props); pending.splice(0).forEach((effect) => effect()); return tree }, unmount: () => { slots.forEach((slot) => slot?.cleanup?.()); alive = false }, writesAfterUnmount: () => writesAfterUnmount }
}
const flush = async () => { for (let i = 0; i < 12; i++) await Promise.resolve() }
const deferred = () => { let resolve; const promise = new Promise((accept) => { resolve = accept }); return { promise, resolve } }
function nodes(tree) {
  if (tree == null || typeof tree === 'boolean') return []
  if (Array.isArray(tree)) return tree.flatMap(nodes)
  if (typeof tree !== 'object') return [tree]
  return [tree, ...nodes(tree.props?.children)]
}

test('confirmation component inspects identity on mount and accepts only after clicking, with duplicate-click lock', async () => {
  const runner = hookRunner()
  const result = deferred()
  let accepted = 0
  let applied = 0
  const component = execute(await source('src/components/EmailLinkConfirmation.tsx'), {
    react: runner.react, 'react/jsx-runtime': runner.runtime,
    '../lib/authEmail': { emailLinkIdentity: async () => accessUser, acceptEmailLink: async () => { accepted++; return result.promise } },
  }).EmailLinkConfirmation
  const props = { onAccepted: async () => { applied++ } }
  runner.render(component, props)
  await flush()
  const button = nodes(runner.render(component, props)).find((node) => node.type === 'button')
  assert.equal(accepted, 0)
  button.props.onClick()
  button.props.onClick()
  await flush()
  assert.equal(accepted, 1)
  assert.equal(applied, 0)
  result.resolve({ user: accessUser })
  await flush()
  assert.equal(applied, 1)
  runner.unmount()
})

test('email callback shows pending server state, completed address, and read failures without false success', async () => {
  for (const mode of ['pending', 'complete', 'offline', 'switched']) {
    const runner = hookRunner()
    let account = accessUser
    const Confirmation = () => null
    const { AuthCallbackPage } = execute(await source('src/pages/AuthCallbackPage.tsx'), {
      react: runner.react, 'react/jsx-runtime': runner.runtime,
      '@tanstack/react-router': { Link: 'a' },
      'lucide-react': { CheckCircle2: 'ok', Loader2: 'loader', MailWarning: 'warning' },
      '../context/AuthContext': { useAuth: () => ({ authUser: account, xelayUser: null, businessAccount: null, refreshUser: async () => { if (mode === 'switched') account = existingUser } }) },
      '../lib/authEmail': { initialAuthEmailLink: { isConfirmation: true, isEmailChange: true, hasError: false } },
      '../lib/authRegistration': { registrationUsernameNotice: () => null },
      '../components/EmailLinkConfirmation': { EmailLinkConfirmation: Confirmation },
      '../components/AuthModal': { AuthModal: 'auth-modal' },
      '../lib/authGoogle': { initialGoogleCallback: { active: false } },
      '../components/GoogleRegistrationGate': { GoogleRegistrationGate: 'gate' },
      '../lib/supabase': { supabase: {} },
      '../lib/academicEmailChange': { readAcademicEmailState: async () => {
        if (mode === 'offline') throw Error('offline')
        return mode === 'pending' ? { email: accessUser.email, pendingEmail: 'new@knu.ua' } : { email: 'new@knu.ua', pendingEmail: '' }
      } },
    })
    const Component = AuthCallbackPage().type
    const tree = runner.render(Component)
    await nodes(tree).find(node => node.type === Confirmation).props.onAccepted({ user: accessUser })
    const text = nodes(runner.render(Component)).filter(node => typeof node === 'string').join(' ')
    if (mode === 'pending') {
      assert.match(text, /Зміну пошти ще не завершено/)
      assert.match(text, /new@knu.ua/)
      assert.doesNotMatch(text, /Пошту підтверджено|Реєстрацію завершено/)
    } else if (mode === 'complete') {
      assert.match(text, /Поточна адреса для входу/)
      assert.match(text, /new@knu.ua/)
      assert.doesNotMatch(text, /Очікує підтвердження/)
    } else {
      assert.match(text, /Перевірте стан пошти у профілі/)
      assert.doesNotMatch(text, /Пошту підтверджено|Посилання недійсне|new@knu.ua/)
    }
    runner.unmount()
  }
})

test('recovery marker requires matching user/session, expires in 20 minutes and rejects future markers', async () => {
  const storage = memoryStorage()
  const code = await source('src/context/AuthContext.tsx')
  const end = code.indexOf('const AuthContext =')
  const helpers = execute(code.slice(code.indexOf('const RECOVERY_KEY'), end) + '\nexport { sessionIdentity, recoveryDeadlineFor }', {}, { sessionStorage: storage })
  const token = `header.${Buffer.from(JSON.stringify({ session_id: 'session-a' })).toString('base64url')}.signature`
  assert.equal(helpers.sessionIdentity(token), 'session-a')
  assert.equal(helpers.sessionIdentity('broken'), null)
  const startedAt = Date.now() - 1000
  const marker = (change = {}) => storage.setItem('xelay_password_recovery', JSON.stringify({ userId: 'account-a', sessionId: 'session-a', startedAt, ...change }))
  marker()
  assert.equal(helpers.recoveryDeadlineFor('account-a', 'session-a'), startedAt + 20 * 60 * 1000)
  assert.equal(helpers.recoveryDeadlineFor('account-b', 'session-a'), 0)
  assert.equal(helpers.recoveryDeadlineFor('account-a', 'session-b'), 0)
  assert.equal(helpers.recoveryDeadlineFor('account-a', null), 0)
  marker({ startedAt: Date.now() - 20 * 60 * 1000 - 1 })
  assert.equal(helpers.recoveryDeadlineFor('account-a', 'session-a'), 0)
  marker({ startedAt: Date.now() + 60_000 })
  assert.equal(helpers.recoveryDeadlineFor('account-a', 'session-a'), 0)
  storage.setItem('xelay_password_recovery', 'malformed')
  assert.equal(helpers.recoveryDeadlineFor('account-a', 'session-a'), 0)
})

const recoveryMfaSource = await source('src/components/PasswordRecoveryMfa.tsx')
function recoveryMfaFixture({ level = 'aal1', verified = true, required = false, checkError = null, verifyError = null, waitForVerification = null, waitForCheck = null } = {}) {
  const runner = hookRunner()
  let currentLevel = level
  let verificationCalls = 0
  const enrolled = verified ? [{ id: 'existing-factor', status: 'verified', factor_type: 'totp', friendly_name: 'Xelay' }] : []
  const component = execute(recoveryMfaSource, {
    react: { ...runner.react, useId: () => 'synthetic-code-id' },
    'react/jsx-runtime': runner.runtime, 'lucide-react': { Loader2: 'loader', ShieldCheck: 'shield' },
    '../lib/supabase': { supabase: { auth: {
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
      mfa: {
        getAuthenticatorAssuranceLevel: async () => {
          if (waitForCheck) await waitForCheck.promise
          return { data: { currentLevel, nextLevel: verified ? 'aal2' : 'aal1' }, error: checkError }
        },
        listFactors: async () => ({ data: { all: enrolled, totp: enrolled }, error: null }),
        challengeAndVerify: async (params) => {
          verificationCalls++
          assert.deepEqual(native(params), { factorId: 'existing-factor', code: '123456' })
          if (waitForVerification) await waitForVerification.promise
          if (!verifyError) currentLevel = 'aal2'
          return { data: { user: accessUser }, error: verifyError }
        },
      },
    } } },
  }).PasswordRecoveryMfa
  const props = { userId: accessUser.id, required, children: 'PASSWORD-FORM' }
  const render = () => runner.render(component, props)
  render()
  return { runner, render, verificationCalls: () => verificationCalls }
}

test('password recovery allows accounts without MFA and requires AAL2 for verified factors', async () => {
  for (const [level, verified, required, allowed] of [['aal1', false, false, true], ['aal1', true, false, false], ['aal2', true, false, true], ['aal1', false, true, false]]) {
    const fixture = recoveryMfaFixture({ level, verified, required })
    await flush()
    assert.equal(nodes(fixture.render()).includes('PASSWORD-FORM'), allowed, `${level}/${verified}/${required}`)
    assert.equal(fixture.verificationCalls(), 0)
    fixture.runner.unmount()
  }
})

test('recovery MFA opens password form only after valid explicit confirmation and blocks duplicate submission', async () => {
  const waiting = deferred()
  const fixture = recoveryMfaFixture({ waitForVerification: waiting })
  await flush()
  nodes(fixture.render()).find((node) => node.type === 'input').props.onChange({ target: { value: '123456' } })
  const form = nodes(fixture.render()).find((node) => node.type === 'form')
  const first = form.props.onSubmit({ preventDefault() {} })
  const second = form.props.onSubmit({ preventDefault() {} })
  await flush()
  assert.equal(fixture.verificationCalls(), 1)
  assert.equal(nodes(fixture.render()).includes('PASSWORD-FORM'), false)
  waiting.resolve()
  await Promise.all([first, second])
  await flush()
  assert.equal(nodes(fixture.render()).includes('PASSWORD-FORM'), true)
  fixture.runner.unmount()
})

test('failed MFA verification or unavailable checks never expose the password form', async () => {
  const failedCheck = recoveryMfaFixture({ checkError: new Error('Unavailable') })
  await flush()
  assert.equal(nodes(failedCheck.render()).includes('PASSWORD-FORM'), false)
  failedCheck.runner.unmount()
  const fixture = recoveryMfaFixture({ verifyError: { code: 'mfa_verification_failed' } })
  await flush()
  nodes(fixture.render()).find((node) => node.type === 'input').props.onChange({ target: { value: '123456' } })
  await nodes(fixture.render()).find((node) => node.type === 'form').props.onSubmit({ preventDefault() {} })
  assert.equal(nodes(fixture.render()).includes('PASSWORD-FORM'), false)
  assert.ok(nodes(fixture.render()).some((node) => typeof node === 'string' && node.includes('Код недійсний')))
  fixture.runner.unmount()
})

test('recovery MFA ignores checks finishing after unmount and uses only existing factors', async () => {
  const waiting = deferred()
  const fixture = recoveryMfaFixture({ waitForCheck: waiting })
  fixture.runner.unmount()
  waiting.resolve()
  await flush()
  assert.equal(fixture.runner.writesAfterUnmount(), 0)
  assert.doesNotMatch(recoveryMfaSource, /mfa\.(enroll|unenroll)\(/)
  assert.match(await source('src/pages/ResetPasswordPage.tsx'), /code === 'insufficient_aal'/)
})

test('MFA gate unmounts on account change and ignores delayed check/enrollment from the previous account', async () => {
  assert.match(await source('src/App.tsx'), /<AdminSecurityGate\s+key=\{authUser\?\.id\s*\|\|\s*'guest'\}/)
  const gateSource = await source('src/components/AdminSecurityGate.tsx')
  for (const action of ['check', 'enroll']) {
    const runner = hookRunner()
    const waiting = deferred()
    let factorReads = 0
    const auth = { authUser: { id: 'admin-a' }, xelayUser: { isPlatformAdmin: true }, isLoading: false, signOut: async () => {}, refreshUser: async () => {} }
    const component = execute(gateSource, {
      react: runner.react, 'react/jsx-runtime': runner.runtime, 'lucide-react': { ShieldCheck: 'shield' }, '../context/AuthContext': { useAuth: () => auth },
      '../lib/supabase': { supabase: { auth: { onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }), mfa: {
        getAuthenticatorAssuranceLevel: () => action === 'check' ? waiting.promise : Promise.resolve({ data: { currentLevel: 'aal1' } }),
        listFactors: async () => { factorReads++; return { data: { all: [], totp: [] } } },
        enroll: () => waiting.promise,
      } } } },
    }).AdminSecurityGate
    const props = { children: 'PROTECTED-ADMIN-CONTENT' }
    runner.render(component, props)
    await flush()
    if (action === 'enroll') {
      const button = nodes(runner.render(component, props)).find((node) => node.type === 'button' && node.props.children === 'Налаштувати захист')
      button.props.onClick()
      await flush()
      assert.equal(factorReads, 2)
    }
    runner.unmount()
    waiting.resolve(action === 'check' ? { data: { currentLevel: 'aal2' } } : { data: { id: 'factor-old', totp: { qr_code: 'old-qr', secret: 'SYNTHETIC-OLD-SECRET' } } })
    await flush()
    assert.equal(runner.writesAfterUnmount(), 0, action)
  }
})

test('MFA gate reveals protected content only at AAL2 with a verified factor and leaves ordinary users unaffected', async () => {
  const gateSource = await source('src/components/AdminSecurityGate.tsx')
  for (const [isAdmin, level, status, allowed] of [[true,'aal1','verified',false],[true,'aal2','unverified',false],[true,'aal2','verified',true],[false,'aal1','unverified',true]]) {
    const runner = hookRunner()
    const component = execute(gateSource, {
      react: runner.react, 'react/jsx-runtime': runner.runtime, 'lucide-react': { ShieldCheck: 'shield' },
      '../context/AuthContext': { useAuth: () => ({ authUser: { id: 'synthetic-user' }, xelayUser: { isPlatformAdmin: isAdmin }, isLoading: false }) },
      '../lib/supabase': { supabase: { auth: { onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }), mfa: {
        getAuthenticatorAssuranceLevel: async () => ({ data: { currentLevel: level } }),
        listFactors: async () => ({ data: { totp: [{ id: 'synthetic-factor', status }], all: [] } }),
      } } } },
    }).AdminSecurityGate
    const props = { children: 'PROTECTED-ADMIN-CONTENT' }
    runner.render(component, props)
    await flush()
    assert.equal(nodes(runner.render(component, props)).includes('PROTECTED-ADMIN-CONTENT'), allowed, `${isAdmin}/${level}/${status}`)
    runner.unmount()
  }
})

test('Auth provider rejects stale session refresh after account switch or unmount and defers profile requests outside Auth callbacks', async () => {
  const contextSource = await source('src/context/AuthContext.tsx')
  for (const scenario of ['switch', 'unmount']) {
    const runner = hookRunner()
    const refresh = deferred()
    const timers = new Map()
    let timerId = 0
    let authEvent
    let profileCalls = 0
    const react = { ...runner.react, createContext: () => ({ Provider: 'AuthProvider' }), useContext: () => { throw new Error('No consumer required') } }
    const component = execute(contextSource, {
      react, 'react/jsx-runtime': runner.runtime,
      '../lib/studyYearProgression': { currentAcademicYear: () => 2026, isActiveStudentStatus: () => true },
      '../lib/teacherVerification': { loadTeacherVerification: async () => null },
      '../lib/authGoogle': { googleAuthEnabled: false, googleRegistrationRequired: async () => false },
      '../lib/offlineStudy': { establishOfflineOwner: async () => {}, clearOfflineStudy: async () => {} },
      '../lib/teacherAcademicProfile': { clearPendingTeacherAcademicProfile() {}, consumePendingTeacherAcademicProfile: async () => {} },
      '../lib/studyGroupRepresentativeTransfer': {},
      '../lib/profileNames': profileNames,
      '../lib/teachingTestPractice': { clearAllTeachingTestPractice() {}, purgeLegacyTeachingTestPractice() {} },
      '../lib/teachingTestAnswerOutbox': { clearTeachingTestAnswerOutbox() {} },
      '../lib/authBootstrap': authBootstrap, '../lib/authAccountBootstrap': authAccountBootstrap,
      '../lib/supabase': { supabase: {
        auth: { getSession: () => refresh.promise, onAuthStateChange: (callback) => { authEvent = callback; return { data: { subscription: { unsubscribe() {} } } } } },
        from: () => { profileCalls++; throw new Error('Profile must be deferred') },
      } },
    }, {
      sessionStorage: memoryStorage(),
      setTimeout: (callback) => { timers.set(++timerId, callback); return timerId }, clearTimeout: (id) => timers.delete(id),
      window: { setInterval: () => 1, clearInterval() {} },
      document: { visibilityState: 'visible', addEventListener() {}, removeEventListener() {} },
    }).AuthProvider
    const props = { children: 'ordinary-content' }
    runner.render(component, props)
    authEvent('SIGNED_IN', { user: accessUser, access_token: 'synthetic' })
    let tree = runner.render(component, props)
    assert.equal(tree.props.value.authUser.id, accessUser.id)
    assert.equal(profileCalls, 0)
    const pendingRefresh = tree.props.value.refreshUser()
    if (scenario === 'switch') {
      authEvent('SIGNED_IN', { user: existingUser, access_token: 'synthetic' })
      tree = runner.render(component, props)
      assert.equal(tree.props.value.authUser.id, existingUser.id)
    } else runner.unmount()
    refresh.resolve({ data: { session: { user: accessUser } }, error: null })
    await pendingRefresh
    await flush()
    if (scenario === 'switch') {
      assert.equal(runner.render(component, props).props.value.authUser.id, existingUser.id)
      runner.unmount()
    }
    assert.equal(runner.writesAfterUnmount(), 0)
    assert.equal(profileCalls, 0)
    assert.equal(timers.size, 0)
  }
})

function googleCallbackFixture({ currentId = null, identityId = accessUser.id, emailVerified = true, googleEmail = accessUser.email, attemptValid = true } = {}) {
  const storage = memoryStorage(), calls = []
  const nonce = '11111111-1111-4111-8111-111111111111'
  const location = new URL(`https://www.xelay.ink/auth/callback?xelay_oauth=google&attempt=${nonce}&code=synthetic-code`)
  const window = { location, sessionStorage: storage, history: { state: null, replaceState: (_state, _title, path) => calls.push(['scrub', path]) } }
  if (attemptValid) storage.setItem('xelay:google-attempt:v1', JSON.stringify({ nonce, startedAt: Date.now(), origin: location.origin }))
  storage.setItem('xelay-google-pkce-v1-code-verifier', 'synthetic-verifier')
  const session = { user: accessUser, access_token: 'synthetic-access', refresh_token: 'synthetic-refresh' }
  const supabase = { auth: {
    getUser: async () => { calls.push(['identity']); return { data: { user: { ...accessUser, id: identityId, identities: [{ provider: 'google', identity_data: { email_verified: emailVerified, email: googleEmail } }] } }, error: null } },
    getSession: async () => { calls.push(['current']); return { data: { session: currentId ? { user: { id: currentId } } : null }, error: null } },
    setSession: async () => { calls.push(['apply']); return { data: { user: accessUser, session }, error: null } },
  } }
  const exports = execute(googleAuthSource.replaceAll('import.meta.env.', 'buildEnv.'), {
    './supabase': { supabase }, './supabaseTransport': { createSupabaseTransport: () => async () => { throw Error('Unexpected network') } },
    '@supabase/supabase-js': { createClient: (_url, _key, config) => {
      calls.push(['verifier', config.auth])
      return { auth: { exchangeCodeForSession: async () => { calls.push(['exchange']); return { data: { session }, error: null } } } }
    } },
  }, { window, sessionStorage: storage, buildEnv: { VITE_GOOGLE_AUTH_ENABLED: 'true', DEV: false, VITE_SUPABASE_URL: 'https://synthetic.supabase.test', VITE_SUPABASE_ANON_KEY: 'synthetic-public' } })
  return { exports, calls, storage }
}
test('Google callback scrubs on capture, verifies identity and exchanges/applies only once on explicit acceptance', async () => {
  const fx = googleCallbackFixture()
  assert.deepEqual(fx.calls, [['scrub', '/auth/callback']])
  const [first, second] = await Promise.all([fx.exports.acceptGoogleCallback(), fx.exports.acceptGoogleCallback()])
  assert.equal(first, accessUser.id); assert.equal(second, accessUser.id)
  assert.equal(fx.calls.filter(([name]) => name === 'exchange').length, 1)
  assert.equal(fx.calls.filter(([name]) => name === 'apply').length, 1)
  assert.ok(fx.calls.findIndex(([name]) => name === 'identity') < fx.calls.findIndex(([name]) => name === 'apply'))
  const config = fx.calls.find(([name]) => name === 'verifier')[1]
  assert.equal(config.flowType, 'pkce'); assert.equal(config.detectSessionInUrl, false); assert.equal(config.autoRefreshToken, false)
  assert.equal(fx.storage.values.size, 0)
})

test('Google callback keeps an already linked verified identity after a profile email change', async () => {
  const fx = googleCallbackFixture({ googleEmail: 'previous-google@example.test' })
  assert.equal(await fx.exports.acceptGoogleCallback(), accessUser.id)
  assert.equal(fx.calls.filter(([name]) => name === 'apply').length, 1)
})

test('Google callback rejects expired attempts, unverified/mismatched identities and different active accounts before session writes', async () => {
  for (const options of [{ attemptValid: false }, { emailVerified: false }, { emailVerified: false, googleEmail: 'previous-google@example.test' }, { googleEmail: '' }, { identityId: 'another-identity' }, { currentId: existingUser.id }]) {
    const fx = googleCallbackFixture(options)
    await assert.rejects(fx.exports.acceptGoogleCallback)
    assert.equal(fx.calls.filter(([name]) => name === 'apply').length, 0)
    assert.equal(fx.storage.values.size, 0)
  }
})

test('Google registration status preserves transport/denial evidence and rejects malformed replies instead of treating them as consent', async () => {
  let reply
  const google = execute(googleAuthSource.replaceAll('import.meta.env.', 'buildEnv.'), {
    './supabase': { supabase: { rpc(name) {
      assert.equal(name, 'xelay_google_registration_status')
      return { abortSignal: async signal => { assert.equal(signal.aborted, false); return reply } }
    } } },
    './supabaseTransport': { createSupabaseTransport() { throw Error('Unexpected transport creation') } },
    '@supabase/supabase-js': { createClient() { throw Error('Unexpected OAuth client') } },
  }, {
    AbortController, window: { location: new URL('https://www.xelay.ink/groups'), setTimeout, clearTimeout },
    buildEnv: { VITE_GOOGLE_AUTH_ENABLED: 'true', DEV: false },
  })
  for (const [status, code] of [[0, ''], [503, ''], [401, 'PGRST301'], [403, '42501']]) {
    const originalError = { message: status === 0 ? 'TypeError: Load failed' : 'Synthetic server rejection', code }
    reply = { data: null, error: originalError, status }
    await assert.rejects(google.googleRegistrationRequired(), error => {
      assert.equal(error.name, 'GoogleRegistrationStatusError')
      assert.equal(error.message, 'GOOGLE_REGISTRATION_UNAVAILABLE')
      assert.equal(error.status, status)
      assert.equal(error.code, code)
      assert.equal(error.originalError, originalError)
      return true
    })
  }
  for (const data of [null, {}, { required: 'false' }, { required: 0 }]) {
    reply = { data, error: null, status: 200 }
    await assert.rejects(google.googleRegistrationRequired(), /GOOGLE_REGISTRATION_INVALID/)
  }
  for (const required of [false, true]) {
    reply = { data: { required }, error: null, status: 200 }
    assert.equal(await google.googleRegistrationRequired(), required)
  }
})
