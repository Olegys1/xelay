import assert from 'node:assert/strict'
import test from 'node:test'
import { compareWeek, offeredPay, workingHours } from '../src/lib/opportunities/studentDiscovery.ts'

const classes = [{ day: 4, start: '14:30', end: '15:50' }]

test('posted weekday ranges and day lists are compared by actual time, including adjacent sessions', () => {
  assert.deepEqual(compareWeek('Вт і Чт, 14:00–18:00', classes), { clear: false, label: 'Чт · збіг із парою 14:30–15:50' })
  assert.equal(compareWeek('Пн–Пт, 15:50–20:00', classes)?.clear, true)
  assert.equal(compareWeek('Вт, 14:00–18:00', classes)?.clear, true)
})

test('an incomplete timetable or free-form shift never results in a false availability claim', () => {
  for (const schedule of ['', 'Гнучкий графік', 'Пн–Пт, 20:00–08:00', 'Пн, 25:00–26:00', 'Пн 14:00–18:00 за Лондоном']) {
    assert.equal(compareWeek(schedule, classes), null)
  }
  for (const unknown of [undefined, [], [{ day: 4, start: '', end: '15:50' }]]) {
    assert.equal(compareWeek('Пн–Пт, 10:00–16:00', unknown), null)
  }
})

test('employer wording survives, and missing pay is distinct from unpaid work', () => {
  assert.equal(offeredPay({ compensation: 'Ставку узгодимо на співбесіді', paid: 'yes' }), 'Ставку узгодимо на співбесіді')
  assert.equal(offeredPay({ compensation: '', paid: 'unspecified' }), 'Оплату не вказано')
  assert.equal(offeredPay({ compensation: '', paid: 'no' }), 'Без оплати')
  assert.equal(workingHours({ schedule: '', employment: '20 годин на тиждень' }), '20 годин на тиждень')
  assert.equal(workingHours({ schedule: '', employment: 'Оплачуване стажування' }), 'Години не вказані')
})
