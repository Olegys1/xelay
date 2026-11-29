import { useState, type CSSProperties } from 'react'
import { Gift, Send, Sparkles } from 'lucide-react'
import './winterTelegramPrize.css'

export type TelegramPrizeState = 'waiting' | 'entered' | 'won' | 'finished'
export function WinterTelegramPrize({ status = 'waiting' }: { status?: TelegramPrizeState }) {
  const [revealed, setRevealed] = useState(false)
  const won = status === 'won'
  return <section className={'wtp' + (won ? ' wtp-winner' : '') + (revealed ? ' wtp-revealed' : '')} aria-label="Святковий розіграш">
    <div className="wtp-art" aria-hidden="true"><div className="wtp-halo"/>{Array.from({length:12},(_,i)=><i className="wtp-spark" key={i} style={{'--i':i} as CSSProperties}/>)}<div className="wtp-box"><span className="wtp-lid"/><span className="wtp-ribbon"/><Gift size={38}/></div><div className="wtp-star"><Sparkles size={42}/></div></div>
    <div className="wtp-copy"><span className="wtp-label">ОДИН ОСОБЛИВИЙ ПОДАРУНОК</span><h2>{won && revealed ? 'Цього разу пощастило тобі!' : 'Telegram Premium'}</h2><p className="wtp-duration">3 місяці у подарунок</p>
    <p>{won ? revealed ? 'Приз збережено у твоєму акаунті. Напиши Олегу, щоб отримати підписку. Пароль і коди входу передавати не потрібно.' : 'У твоєму календарі є особливий подарунок. Відкриємо?' : status === 'finished' ? 'Переможця вже обрано. Твої інші подарунки залишаються в календарі.' : 'Відкрий хоча б одну клітинку адвенту. У випадково обраний день грудня розіграємо підписку серед учасників. Купувати підписку не потрібно.'}</p>
    {won ? revealed ? <a className="wtp-action" href="https://t.me/Ehout" target="_blank" rel="noopener noreferrer"><Send size={18}/>Забрати подарунок<span>@Ehout ↗</span></a> : <button type="button" className="wtp-action" onClick={()=>setRevealed(true)}><Gift size={18}/>Відкрити мій приз</button> : <span className="wtp-status">{status === 'entered' ? 'Ти береш участь · один шанс на акаунт' : status === 'finished' ? 'Розіграш завершено' : 'Участь після першого подарунка'}</span>}
    <details className="wtp-rules"><summary>Як це працює</summary><p>Один приз на весь адвент. Серед підтверджених акаунтів, які відкрили подарунок до моменту розіграшу, сервер обирає одного переможця. Кількість відкритих клітинок та оновлення сторінки не збільшують шанс. Результат зберігається. Підписку вручну дарує організатор через @Ehout. Вибір відбувається під час першого відкриття календаря після визначеного сервером часу. Якщо учасників ще немає, розіграш переноситься на наступний день, але не пізніше завершення адвенту.</p></details></div>
  </section>
}
