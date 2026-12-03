import {useEffect,useState} from 'react'
import type {TutoringState,TutorProfile} from '../../lib/business/tutoring'
import {combinedTutorAnalytics} from '../../lib/business/tutorCombinedAnalytics'
import type {RegularView} from './RegularLessons'

const money=(minor:number)=>new Intl.NumberFormat('uk-UA',{style:'currency',currency:'UAH'}).format(minor/100)
const statuses:Record<string,string>={settled:'Враховано',pending:'Очікує підтвердження',scheduled:'Очікує нарахування',disputed:'Спір',cancelled:'Скасовано'}
export function TutorCombinedAnalytics({data,profile,loadRegular,compact=false,serverMode=false}:{data:TutoringState;profile:TutorProfile;loadRegular?:()=>Promise<RegularView>;compact?:boolean;serverMode?:boolean}){
 const [period,setPeriod]=useState('30'),[regular,setRegular]=useState<RegularView|null>(null),[loaded,setLoaded]=useState(false),[error,setError]=useState(''),[reload,setReload]=useState(0)
 useEffect(()=>{let active=true;setLoaded(false);setError('');setRegular(null)
  if(!loadRegular){setLoaded(true);return}
  void loadRegular().then(value=>{if(active){setRegular(value);setLoaded(true)}}).catch(()=>{if(active)setError('Не вдалося завантажити регулярні заняття. Загальні суми поки не показуємо.')})
  return()=>{active=false}
 },[loadRegular,profile.ownerId,reload])
 if(error)return <section className="tw-panel" role="alert"><p>{error}</p><button onClick={()=>setReload(n=>n+1)}>Спробувати ще раз</button></section>
 if(!loaded)return <p role="status">Завантажуємо загальну статистику…</p>
 const stats=combinedTutorAnalytics(data,profile,regular,Number.isFinite(Number(period))?Number(period):null,regular?.now||Date.now())
 return <section aria-label="Загальна аналітика репетитора">
  <header className="tw-section-heading"><div><h2>{compact?'Ваші заняття':'Дохід та статистика'}</h2><p>Разові та регулярні заняття разом. Період визначається датою завершення уроку.</p></div><label>Період<select value={period} onChange={e=>setPeriod(e.target.value)}><option value="7">Останні 7 днів</option><option value="30">Останні 30 днів</option><option value="90">Останні 90 днів</option><option value="all">За весь час</option></select></label><button onClick={()=>setReload(n=>n+1)}>Оновити</button></header>
  <div className="tw-stat-grid"><article><span>Враховані заняття</span><strong>{stats.completed.length}</strong><small>{stats.oneOff} разових · {stats.regular} регулярних</small></article><article><span>Вартість занять</span><strong>{money(stats.gross)}</strong></article><article><span>Після комісії Xelay</span><strong>{money(stats.net)}</strong><small>Комісія: {money(stats.fee)}</small></article><article><span>Студенти</span><strong>{stats.students}</strong><small>Без повторів між форматами</small></article></div>
  <p className="tw-small">Очікують підтвердження або завершення строку спору: {stats.pending.length}. На розгляді: {stats.disputed.length}. Вони та скасовані уроки не входять у дохід. Оплату отримуєте напряму; ці суми не підтверджують банківський переказ.</p>
  {!compact&&<div className="tw-panel tw-finance-ledger"><h3>Усі заняття за період</h3>{stats.rows.length?<div className="tw-ledger-wrap"><table><thead><tr><th>Заняття</th><th>Формат</th><th>Стан</th><th>Вартість</th><th>Комісія</th><th>Після комісії</th></tr></thead><tbody>{stats.rows.map(l=><tr key={l.id}><td><strong>{l.title}</strong><small>{new Date(l.start).toLocaleString('uk-UA',{timeZone:'Europe/Kyiv'})}</small></td><td>{l.kind}</td><td>{statuses[l.state]||l.state}</td><td>{money(l.gross)}</td><td>{l.state==='settled'?money(l.fee):'Не враховано'}</td><td>{l.state==='settled'?money(l.gross-l.fee):'Не враховано'}</td></tr>)}</tbody></table></div>:<p>За цей період немає занять.</p>}</div>}
  {!serverMode&&<p className="tw-small">Демонстраційні дані. Реальних оплат немає.</p>}
 </section>
}
