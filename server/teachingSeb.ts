import { createHash, randomBytes } from 'node:crypto'
import { gzipSync } from 'node:zlib'

export const sebHash = (value: string) => createHash('sha256').update(value).digest('hex')
export const sebSecret = () => randomBytes(32).toString('hex')
export const SEB_COOKIE = 'xelay_exam'
type Setting = string | number | boolean | Setting[] | { [key: string]: Setting }

// SEB-JSON deliberately differs from JSON: no string escaping and invariant,
// case-insensitive dictionary ordering. Only platform-controlled settings enter it.
export function sebCanonical(value: Setting): string {
  if (typeof value === 'string') return `"${value}"`
  if (Array.isArray(value)) return '[' + value.map(sebCanonical).join(',') + ']'
  if (typeof value === 'object') return '{' + Object.keys(value)
    .filter(key => key !== 'originatorVersion' && !(typeof value[key] === 'object' && !Array.isArray(value[key]) && !Object.keys(value[key]).length))
    .sort((a, b) => a.toLowerCase() < b.toLowerCase() ? -1 : a.toLowerCase() > b.toLowerCase() ? 1 : 0)
    .map(key => `"${key}":${sebCanonical(value[key])}`).join(',') + '}'
  return String(value)
}
const xmlEscape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
function plist(value: Setting): string {
  if (Array.isArray(value)) return '<array>' + value.map(plist).join('') + '</array>'
  if (typeof value === 'object') return '<dict>' + Object.entries(value).map(([key, item]) => '<key>' + xmlEscape(key) + '</key>' + plist(item)).join('') + '</dict>'
  if (typeof value === 'boolean') return value ? '<true/>' : '<false/>'
  if (typeof value === 'number') return `<integer>${value}</integer>`
  return '<string>' + xmlEscape(value) + '</string>'
}
export function sebConfiguration(origin: string, ticket: string, quitCode: string, exitPolicy: string, quitToken: string, camera = false) {
  const base = new URL(origin)
  if (base.origin !== origin || (base.protocol !== 'https:' && !['127.0.0.1', 'localhost'].includes(base.hostname)) || !/^[a-f0-9]{64}$/.test(ticket)) throw Error('TEST_INVALID_INPUT')
  const settings: Record<string, Setting> = {
    sebConfigPurpose: 0, startURL: `${origin}/exam#launch=${ticket}`,
    hashedAdminPassword: sebHash(sebSecret()), hashedQuitPassword: sebHash(quitCode),
    quitURL: exitPolicy === 'after_submit' ? `${origin}/exam/quit/${quitToken}` : '',
    quitURLConfirm: false, allowQuit: true, ignoreQuitPassword: false,
    allowPreferencesWindow: false, sendBrowserExamKey: true,
    createNewDesktop: true, sebServicePolicy: 2, allowVirtualMachine: false,
    allowScreenSharing: false, allowScreenCapture: false, enablePrintScreen: false,
    allowVideoCapture: camera, allowAudioCapture: false, allowDisplayMirroring: false,
    allowedDisplaysMaxNumber: 1, allowSwitchToApplications: false, allowUserSwitching: false,
    enableAltTab: false, enableAltEsc: false, enableAltF4: false, enableCtrlEsc: false,
    enableEsc: false, enableF12: false, enableRightMouse: false, enablePrivateClipboard: true,
    enableJavaScript: true, enableBrowserWindowToolbar: false, browserWindowShowURL: 0,
    browserViewMode: 1, browserWindowAllowReload: true, showReloadButton: true,
    showTaskBar: true, showTime: true, showQuitButton: true,
    allowDownUploads: false, allowPDFPlugIn: false, downloadAndOpenSebConfig: false,
    newBrowserWindowByLinkPolicy: 0, newBrowserWindowByScriptPolicy: 0,
    URLFilterEnable: true, URLFilterEnableContentFilter: true,
    URLFilterRules: [{ action: 1, active: true, expression: origin + '/*', regex: false }],
    removeLocalStorage: false, removeBrowserProfile: false,
  }
  return { settings, configKey: sebHash(sebCanonical(settings)) }
}
export function sebFile(settings: Record<string, Setting>) {
  const xml = '<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd"><plist version="1.0">' + plist(settings) + '</plist>'
  return gzipSync(Buffer.concat([Buffer.from('plnd'), gzipSync(Buffer.from(xml))]))
}
export function sebEnvelope(req: { url?: string; body?: unknown; headers: Record<string, unknown> }, origin: string, now = Date.now()) {
  if (req.headers.origin !== origin) throw Error('TEST_FORBIDDEN')
  const raw = typeof req.body === 'string' ? req.body : JSON.stringify(req.body)
  if (!raw || Buffer.byteLength(raw) > 250000) throw Error('TEST_INVALID_INPUT')
  const body = JSON.parse(raw)
  if (!body || typeof body !== 'object' || Array.isArray(body) || !/^[a-f0-9]{64}$/.test(body.device || '')) throw Error('TEST_INVALID_INPUT')
  const url = new URL(req.url || '', origin)
  if (url.origin !== origin || url.pathname !== '/api/teaching-seb' || !/^\d{13}$/.test(url.searchParams.get('t') || '')
    || Math.abs(now - Number(url.searchParams.get('t'))) > 120000 || !/^[a-f0-9-]{36}$/.test(url.searchParams.get('n') || '')
    || url.searchParams.get('h') !== sebHash(raw)) throw Error('TEST_EXAM_REQUEST_EXPIRED')
  const proof = req.headers['x-safeexambrowser-configkeyhash']
  if (typeof proof !== 'string' || !/^[a-f0-9]{64}$/.test(proof)) throw Error('TEST_EXAM_BROWSER_REQUIRED')
  return { body, url: url.href, proof }
}
