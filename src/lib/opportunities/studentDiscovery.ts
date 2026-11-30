import type { CareerResume, Opportunity } from './types'

export const discoveryFormats = { office: 'На місці', remote: 'Дистанційно', hybrid: 'Гібридно' }
export type WeeklyLesson = { day: number; start: string; end: string; date?: string; from?: string; until?: string }
export type WeekMatch = { clear: boolean; label: string }
const weekdays = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Нд']
const clockPattern = '(?:[01]?\\d|2[0-3]):[0-5]\\d'
const dayPattern = '(?:Пн|Вт|Ср|Чт|Пт|Сб|Нд)'
const clockValue = new RegExp('^' + clockPattern + '$')
const weeklyRange = new RegExp(
  '^(' + dayPattern + '(?:\\s*[-–—]\\s*' + dayPattern + '|(?:\\s*(?:,|і|та)\\s*' + dayPattern + ')*)?)[, ]+(' + clockPattern + ')\\s*[-–—]\\s*(' + clockPattern + ')$', 'iu'
)

function minutes(clock: string) {
  const [h, m] = clock.split(':').map(Number)
  return h * 60 + m
}

export function offeredPay(item: Opportunity) {
  return item.compensation.trim() || (item.paid === 'no' ? 'Без оплати' : 'Оплату не вказано')
}

export function workingHours(item: Opportunity) {
  return item.schedule?.trim() || (/зайнятість|год|зміни|графік|тижд|змін[аи]/iu.test(item.employment) ? item.employment : 'Години не вказані')
}

/** Only compare an explicit, recurring time range in Kyiv time with known weekly lessons. */
export function compareWeek(schedule: string | undefined, lessons?: readonly WeeklyLesson[]): WeekMatch | null {
  if (!schedule || !lessons?.length) return null
  const match = weeklyRange.exec(schedule.trim())
  if (!match) return null
  if (lessons.some(it => !Number.isInteger(it.day) || it.day < 1 || it.day > 7 || !clockValue.test(it.start) || !clockValue.test(it.end) || minutes(it.start) >= minutes(it.end))) return null
  const start = minutes(match[2]), end = minutes(match[3])
  if (end <= start) return null
  const dayNumbers = (match[1].match(/Пн|Вт|Ср|Чт|Пт|Сб|Нд/giu) || []).map(value => weekdays.findIndex(name => name.toLowerCase() === value.toLowerCase()) + 1)
  const range = /[-–—]/u.test(match[1])
  if (range && dayNumbers[1] < dayNumbers[0]) return null
  for (const lesson of lessons) {
    const onDay = range ? lesson.day >= dayNumbers[0] && lesson.day <= dayNumbers[1] : dayNumbers.includes(lesson.day)
    if (onDay && start < minutes(lesson.end) && minutes(lesson.start) < end)
      return { clear: false, label: `${lesson.date ? lesson.date.split('-').reverse().join('.') : weekdays[lesson.day - 1]} · збіг із парою ${lesson.start}–${lesson.end}` }
  }
  return { clear: true, label: lessons[0]?.until ? `Без збігів до ${lessons[0].until.split('-').reverse().join('.')}` : 'Без збігів із парами' }
}

export function interestRank(item: Opportunity, resume: CareerResume | null, directions: string[]) {
  const interest = item.direction.toLocaleLowerCase('uk').trim()
  const exact = interest && directions.some(value => value.trim().toLocaleLowerCase('uk') === interest)
  return (exact ? 4 : 0) + (resume?.seeking.includes(item.kind) ? 2 : 0)
}
