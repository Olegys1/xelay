import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { TelegramNewsManager } from '../../src/components/TelegramNewsManager'
import { TelegramNewsBody } from '../../src/components/TelegramNewsBody'
import { setPreviewRole } from './preview-client'
function Preview() {
  const [role, setRole] = useState('student')
  const [posts, setPosts] = useState<any[]>([])
  const [error, setError] = useState('')
  const load = async () => { try { const response = await fetch('/news'); if (!response.ok) throw Error(); setPosts(await response.json()); setError('') } catch { setError('Не вдалося прочитати локальну базу') } }
  useEffect(() => { void load(); const timer = setInterval(load, 5000); return () => clearInterval(timer) }, [])
  return <main><header><span className="brand">Xelay</span><span className="tag">Локальна база</span></header>
    <p className="eyebrow">НОВИНИ ПЛАТФОРМИ</p><h1>Оновлення Xelay</h1>
    <aside>Це окрема локальна база PostgreSQL з тестовими ролями. Нижче працюють ті самі компоненти публікації та управління, що підключені до сторінки новин платформи. Робочий сайт не змінено.</aside>
    <label className="role-picker">Перегляд<select value={role} onChange={e => { setPreviewRole(e.target.value); setRole(e.target.value) }}>
      <option value="student">Студент</option><option value="admin">Адміністратор Xelay з 2FA</option><option value="admin-no-mfa">Адміністратор без 2FA</option><option value="head">Глава СПУ</option>
    </select></label>
    <TelegramNewsManager key={role} localPreview onPublished={() => void load()} />
    {error && <p role="alert">{error}</p>}
    <p>{posts.length} публікацій у базі</p>
    {posts.map(post => <article key={post.id}><small>Команда Xelay · {new Date(post.published_at).toLocaleDateString('uk-UA')}</small><h2>{post.title}</h2><TelegramNewsBody blocks={post.telegram_blocks} body={post.body} sourceUrl={post.link_url} /><a href={post.link_url} target="_blank" rel="noopener noreferrer">Оригінал у Telegram ↗</a></article>)}
  </main>
}
createRoot(document.getElementById('root')!).render(<Preview />)
