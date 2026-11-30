import { supabase } from '../supabase'
export async function opportunitiesFeature(action: 'plus' | 'cover', body: Record<string, unknown>, blob = false): Promise<any> {
  const { data: { session } } = await supabase.auth.getSession()
  if (!session) throw new Error('Увійдіть до облікового запису.')
  const response = await fetch('/api/security/media-cleanup?xelay_media_route=opportunities-' + action, {
    method: 'POST', headers: { Authorization: 'Bearer ' + session.access_token, 'Content-Type': 'application/json' },
    body: JSON.stringify(body), signal: AbortSignal.timeout(45_000), cache: 'no-store',
  })
  if (!response.ok) {
    const error = await response.json().catch(() => ({}))
    throw new Error(typeof error.error === 'string' ? error.error : 'Не вдалося виконати дію. Спробуйте ще раз.')
  }
  const { data: { session: current } } = await supabase.auth.getSession()
  if (current?.user.id !== session.user.id) throw new Error('Акаунт змінився. Оновіть сторінку.')
  return blob ? response.blob() : response.json()
}
export function checkCoverFile(file: File) {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size < 12 || file.size > 2 * 1024 * 1024) throw new Error('Додайте JPG, PNG або WebP до 2 МБ.')
}
export function coverBase64(file: File): Promise<string> {
  checkCoverFile(file)
  return new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result).split(',')[1]); reader.onerror = () => reject(new Error('Не вдалося прочитати зображення.')); reader.readAsDataURL(file) })
}
