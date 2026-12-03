import test from 'node:test'
import assert from 'node:assert/strict'
import { visionFramePause, VisionCadence } from '../../src/lib/teachingIntegrityVision.ts'

test('fresh-frame budget keeps fast analysis responsive without saturating the CPU', () => {
  for (const elapsed of [0, 50, 100, 160, 300, 800, 2000]) {
    const pause = visionFramePause(elapsed)
    assert.ok(pause >= 20)
    assert.ok(elapsed + pause >= 200, 'cap the capture rate')
    assert.ok(elapsed / (elapsed + pause) <= 2 / 3, 'reserve processing time for the test')
  }
  assert.ok(100 + visionFramePause(100) < 100 + 500, 'remove the avoidable blind interval')
  assert.ok(Number.isFinite(visionFramePause(NaN)))
  assert.equal(140 + visionFramePause(140, 'GPU'), 200, 'five fresh frames per second when inference fits')
  assert.ok(300 + visionFramePause(300, 'GPU') > 200, 'never advertise an impossible rate on a slow device')
})

test('camera diagnostics measure capture gaps including stalls instead of advertising webcam FPS', () => {
  const cadence = new VisionCadence()
  assert.deepEqual(cadence.record(0, 100), { fps: null, gapMs: null, latencyMs: 100 })
  assert.deepEqual(cadence.record(250, 370), { fps: 4, gapMs: 250, latencyMs: 120 })
  assert.deepEqual(cadence.record(1250, 1350), { fps: 1.6, gapMs: 1000, latencyMs: 100 })
  assert.equal(cadence.record(1250, 1400), null)
  assert.equal(cadence.record(1500, 1400), null)
  assert.equal(cadence.record(NaN, 1400), null)
})
