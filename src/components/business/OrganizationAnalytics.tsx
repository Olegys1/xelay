import { useEffect, useMemo, useState } from 'react'
import { ArrowDownToLine, ArrowUpRight, BarChart3, Clock3, MessageCircle, Users } from 'lucide-react'
import type { CareerApplication, Opportunity, ListingAnalytics, OpportunitiesRepository } from '../../lib/opportunities/types'
import { APPLICATION_LABELS } from '../../lib/opportunities/types'
import { organizationAnalytics, organizationReportCsv, type AnalyticsPeriod } from '../../lib/business/organizationAnalytics'
import { LISTING_METRICS_CHANGED, readListingMetrics } from '../../lib/business/listingMetrics'
import './OrganizationAnalytics.css'

const shortDate = (time: number) => new Date(time).toLocaleDateString('uk-UA', { day: 'numeric', month: 'short', timeZone: 'Europe/Kyiv' })
function duration(minutes: number | null) { if (minutes === null) return 'Немає відповідей'; if (minutes < 1) return 'До хвилини'; if (minutes < 60) return `${Math.round(minutes)} хв`; if (minutes < 1440) return `${(minutes / 60).toFixed(1).replace('.', ',')} год`; return `${(minutes / 1440).toFixed(1).replace('.', ',')} дн` }
export function OrganizationAnalytics({ companyId, applications, offers, school = false, onOpenOffer, onOpenInbox, metricsEnabled = false, loadListingMetrics }: {
  companyId: string; applications: CareerApplication[]; offers: Opportunity[]; school?: boolean; onOpenOffer?: (id: string) => void; onOpenInbox?: () => void; metricsEnabled?: boolean; loadListingMetrics?: OpportunitiesRepository['listingMetrics']
}) {
  const [period, setPeriod] = useState<AnalyticsPeriod>(30)
  const [remote, setRemote] = useState<ListingAnalytics | null>(null), [metricError,setMetricError] = useState(''), [refresh,setRefresh] = useState(0)
  useEffect(()=>{
    if(!loadListingMetrics)return
    const controller=new AbortController();setRemote(null);setMetricError('')
    void loadListingMetrics(companyId,period === 'all' ? 90 : period,controller.signal).then(value=>{if(!controller.signal.aborted)setRemote(value)}).catch(e=>{if(!controller.signal.aborted)setMetricError(e instanceof Error?e.message:'Не вдалося прочитати статистику.')})
    return ()=>controller.abort()
  },[loadListingMetrics,companyId,period,refresh])
  const metricsReady=loadListingMetrics ? !!remote : metricsEnabled
  const [listingEvents, setListingEvents] = useState(() => metricsEnabled ? readListingMetrics() : [])
  useEffect(() => {
    const reload = () => setListingEvents(metricsEnabled ? readListingMetrics() : [])
    reload(); window.addEventListener(LISTING_METRICS_CHANGED, reload); window.addEventListener('storage', reload)
    return () => { window.removeEventListener(LISTING_METRICS_CHANGED, reload); window.removeEventListener('storage', reload) }
  }, [metricsEnabled])
  const report = useMemo(() => {
    const local=organizationAnalytics({companyId,applications,offers,period,listingEvents})
    if(!remote)return local
    const byId=new Map(remote.offers.map(item=>[item.opportunityId,item]))
    return {...local,listingTotals:remote.totals,distribution:local.distribution.map(row=>{const entry=byId.get(row.id);return entry ? {...row,impressions:entry.impressions,opens:entry.opens,visitors:entry.visitors,...(period==='all'?{}:{applications:entry.applications})} : row})}
  },[companyId,applications,offers,period,listingEvents,remote])
  const maximum = Math.max(1, ...report.timeline.map(point => point.count))
  const top = report.distribution.find(row => row.applications > 0)
  function download() {
    const rows = [['Публікація', 'Покази картки', 'Відкриття', 'Окремі відвідувачі', 'Заявок за період', 'Зараз запрошено', 'Зараз завершено'], ...report.distribution.map(row => [row.title, metricsReady ? row.impressions : loadListingMetrics ? 'Немає даних' : 'Не збираються', metricsReady ? row.opens : loadListingMetrics ? 'Немає даних' : 'Не збираються', metricsReady ? row.visitors : loadListingMetrics ? 'Немає даних' : 'Не збираються', row.applications, row.invited, row.completed])]
    const url = URL.createObjectURL(new Blob([organizationReportCsv(rows)], { type: 'text/csv;charset=utf-8' }))
    const link = document.createElement('a'); link.href = url; link.download = `xelay-analytics-${period}.csv`; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  return <section className="xb-analytics" aria-labelledby="org-analytics-title">
    <header className="xba-heading"><div><span className="xba-eyebrow">РЕЗУЛЬТАТИ РОБОТИ</span><h1 id="org-analytics-title">Аналітика</h1><p>Покази, відкриття, заявки та відповіді для кожної публікації.</p></div><button className="org-button org-button-outline" onClick={download}><ArrowDownToLine size={17} />Завантажити звіт</button></header>
    <div className="xba-period" aria-label="Період аналітики">{([7, 30, 90, 'all'] as const).map(value => <button key={value} aria-pressed={period === value} onClick={() => setPeriod(value)}>{value === 'all' ? 'За весь час' : `${value} днів`}</button>)}<span>{shortDate(report.timeline[0].start)} → {shortDate(report.timeline.slice(-1)[0]!.end)}</span></div>
    <div className="xba-stats">
      <article><span><Users size={17} />Заявки</span><strong>{report.total}</strong><small>{report.previous === null ? 'За весь час' : report.previous === 0 ? report.total ? 'У попередньому періоді заявок не було' : 'У попередньому періоді також 0' : `${report.total - report.previous >= 0 ? '+' : ''}${report.total - report.previous} проти попередніх ${period} днів`}</small></article>
      <article><span><BarChart3 size={17} />Окремі студенти</span><strong>{report.uniqueStudents}</strong><small>Без повторів між публікаціями</small></article>
      <article><span><MessageCircle size={17} />Потребують відповіді</span><strong>{report.awaitingReply}</strong><small>Серед заявок за обраний період</small></article>
      <article><span><Clock3 size={17} />Перша відповідь</span><strong className={report.medianResponseMinutes === null ? 'xba-no-value' : ''}>{duration(report.medianResponseMinutes)}</strong><small>{report.responseCount ? `За ${report.responseCount} розмовами` : 'З’явиться після вашої першої відповіді'}</small></article>
    </div>
    {metricError && <p role="alert">{metricError} <button onClick={()=>setRefresh(value=>value+1)}>Спробувати ще раз</button></p>}
    <div className="xba-reach-stats"><article><span>Покази карток</span><strong>{metricsReady ? report.listingTotals.impressions : '—'}</strong></article><article><span>Відкриття публікацій</span><strong>{metricsReady ? report.listingTotals.opens : '—'}</strong></article><article><span>Окремі відвідувачі</span><strong>{metricsReady ? report.listingTotals.visitors : '—'}</strong></article><p>{metricsReady ? 'Картку враховуємо, коли її видно щонайменше наполовину протягом секунди. Один показ і одне відкриття від студента за день. Власні перегляди не рахуються. Дані доступні за останні 90 днів.' : loadListingMetrics ? metricError ? 'Покази тимчасово недоступні. Спробуйте оновити статистику.' : 'Завантажуємо покази з сервера. Заявки та листування вже враховані.' : 'Збір показів ще не підключено. Заявки та листування вже враховані.'}</p></div>
    <div className="xba-main-grid">
      <section className="xba-panel"><header><div><h2>Як надходили заявки</h2><p>Кількість нових заявок за датою подання.</p></div><span className="xba-panel-total">{report.total}<small>за період</small></span></header>
        <div className="xba-chart" role="img" aria-label={`Нові заявки: ${report.timeline.map(point => `${shortDate(point.start)}: ${point.count}`).join('; ')}`}>
          {[0, 1, 2].map(line => <div key={line} className="xba-gridline" style={{ bottom: `${line * 50}%` }} aria-hidden="true" />)}
          {report.timeline.map((point, index) => <div className="xba-chart-column" key={point.start}><span className="xba-chart-count">{point.count || ''}</span><div className={`xba-chart-bar ${point.count ? '' : 'is-zero'}`} style={{ height: `${point.count / maximum * 100}%`, animationDelay: `${index * 25}ms` }} title={`${shortDate(point.start)}: ${point.count}`} /></div>)}
        </div><div className="xba-chart-axis"><span>{shortDate(report.timeline[0].start)}</span><span>{shortDate(report.timeline.slice(-1)[0]!.end)}</span></div>
        {!report.total && <p className="xba-zero-note">У цей період заявок ще немає. Оберіть інший період або дочекайтеся першого відгуку.</p>}
      </section>
      <section className="xba-panel"><header><div><h2>Стан заявок</h2><p>Поточний етап заявок, отриманих у цей період.</p></div></header><div className="xba-status-list">{Object.entries(report.statusCounts).map(([status, count]) => <div key={status}><span><i className={`xba-status-dot is-${status}`} />{APPLICATION_LABELS[status as keyof typeof APPLICATION_LABELS]}</span><strong>{count}</strong><div className="xba-status-track"><i style={{ width: `${report.total ? count / report.total * 100 : 0}%` }} /></div></div>)}</div></section>
    </div>
    <section className="xba-panel xba-publications"><header><div><h2>{school ? 'Результати курсів' : 'Результати публікацій'}</h2><p>Усі заявки рахуються окремо, навіть якщо їх подав один студент.</p></div></header>{report.distribution.length ? <div className="xba-table-wrap"><table><thead><tr><th>{school ? 'Курс або програма' : 'Публікація'}</th><th>Покази</th><th>Відкриття</th><th>Заявки</th><th>Запрошено</th><th>Завершено</th></tr></thead><tbody>{report.distribution.map(row => <tr key={row.id}><td>{onOpenOffer && report.offerMap.has(row.id) ? <button onClick={() => onOpenOffer(row.id)}>{row.title}<ArrowUpRight size={15} /></button> : row.title}</td><td>{metricsReady ? row.impressions : "—"}</td><td>{metricsReady ? row.opens : "—"}</td><td><strong>{row.applications}</strong></td><td>{row.invited}</td><td>{row.completed}</td></tr>)}</tbody></table></div> : <p className="xba-zero-note">Створіть першу публікацію. Тут з’являться її заявки та поточні результати.</p>}</section>
    <div className="xba-insights"><article><MessageCircle size={20} /><div><h3>{report.awaitingReplyAll ? `Розмов без відповіді: ${report.awaitingReplyAll}` : 'Усі розмови опрацьовано'}</h3><p>{report.awaitingReplyAll ? 'Це відкриті заявки за весь час, де останнє слово за студентом або ви ще не відповідали.' : 'Нові звернення з’являтимуться у повідомленнях.'}</p>{onOpenInbox && <button className="org-link" onClick={onOpenInbox}>До повідомлень<ArrowUpRight size={15} /></button>}</div></article><article><BarChart3 size={20} /><div><h3>{top ? 'Найбільше заявок' : 'Які дані тут враховані'}</h3><p>{top ? `${top.title}: ${top.applications}. Порівнюйте умови та кількість заявок перед наступним набором.` : 'Дані беруться зі збережених публікацій, заявок і повідомлень.'}</p><small>Завершена заявка сама по собі не підтверджує найм або продаж. Оплати тут не рахуються.</small></div></article></div>
  </section>
}
