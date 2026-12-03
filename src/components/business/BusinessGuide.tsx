import { useState } from 'react'
import { BookOpen, Clapperboard, ChevronDown, ChevronUp } from 'lucide-react'
import type { BusinessKind } from '../../lib/business/plans'
import './BusinessGuide.css'

const guides: Record<BusinessKind, { title: string; steps: [string, string][] }> = {
  company: { title: 'Як знайти студента у свою команду', steps: [['Додайте вакансію', 'Вкажіть оплату, графік і завдання. Після перевірки вона з’явиться у студентів.'], ['Перегляньте відгуки', 'Відкрийте резюме, змініть етап заявки та напишіть кандидату в повідомленнях.'], ['Порівняйте результати', 'Статистика покаже заявки за кожною вакансією. Просування підключається окремо.']] },
  school: { title: 'Як відкрити набір на курс', steps: [['Опишіть курс', 'Додайте програму, викладачів, результат навчання, ціну та дати набору.'], ['Приймайте заявки', 'Усі звернення зберігаються біля курсу. Уточнюйте деталі в повідомленнях.'], ['Стежте за набором', 'Порівнюйте кількість заявок і запрошень на навчання у статистиці.']] },
  organizer: { title: 'Як зібрати учасників на подію', steps: [['Підготуйте подію', 'Завантажте свою афішу, вкажіть місце, дату, ціну й кількість місць.'], ['Відкрийте реєстрацію', 'Надішліть подію на перевірку. Після схвалення студенти зможуть зареєструватися.'], ['Працюйте з учасниками', 'Переглядайте список, відповідайте на запитання й відстежуйте заповнення місць.']] },
  tutor: { title: 'Як отримати перше заняття', steps: [['Опублікуйте пропозицію', 'Напишіть, з чим допоможете, скільки триває заняття та яка його ціна.'], ['Додайте вільний час', 'Оберіть, що вам зручніше: термінові заняття на сьогодні чи запис заздалегідь.'], ['Підтвердьте заявку', 'Оплату уроку отримуєте напряму. Для термінової заявки комісія виникає при підтвердженні; для регулярного плану після уроку є 24 години на спір, далі комісія потрапляє в тижневий рахунок.']] },
}

export function BusinessGuide({ kind, videoUrl }: { kind: BusinessKind; videoUrl?: string }) {
  const [open, setOpen] = useState(false)
  const guide = guides[kind]
  return <aside className="xb-guide" aria-label="Як користуватися кабінетом">
    {videoUrl ? <video controls preload="metadata" aria-label={guide.title} src={videoUrl} /> : <div className="xb-guide-video"><Clapperboard size={28} strokeWidth={1.4} /><span>Відеоінструкція</span><small>Додамо після запису</small><div className="xb-guide-film" aria-hidden="true"><i /><i /><i /><i /><i /></div></div>}
    <div className="xb-guide-body"><h2>{guide.title}</h2><button type="button" onClick={() => setOpen(value => !value)} aria-expanded={open}><BookOpen size={16} />{open ? 'Згорнути інструкцію' : 'Прочитати коротку інструкцію'}{open ? <ChevronUp size={15} /> : <ChevronDown size={15} />}</button>
    {open && <ol>{guide.steps.map(([title, body]) => <li key={title}><strong>{title}</strong><p>{body}</p></li>)}</ol>}</div>
  </aside>
}
