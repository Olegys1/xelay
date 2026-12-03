import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'
import * as vision from '../../src/lib/teachingIntegrityVision.ts'

function harness({ noGpu = false, lostGpu = false, brokenCpu = false, phoneScore = 0.8, brokenFace = false } = {}) {
  const messages = [], delegates = [], closed = [], inputs = [], faceOptions = []
  let elapsed = 0
  const context = { drawImage() {}, getImageData: () => ({ data: new Uint8ClampedArray(1024).fill(100) }) }
  class OffscreenCanvas { constructor(width, height) { this.width = width; this.height = height } getContext() { return context } }
  const self = { location: { origin: 'http://127.0.0.1:3201' }, postMessage: message => messages.push(message) }
  const sdk = {
    FaceLandmarker: { async createFromOptions(_files, options) {
      faceOptions.push(options)
      if (brokenFace) throw Error('Face task failed')
      return { close() {}, detect() { return { facialTransformationMatrixes: [{ rows: 4, columns: 4, data: [0.7,0,-0.7,0,0,1,0,0,0.7,0,0.7,0,0,0,0,1] }] } } }
    } },
    FilesetResolver: { forVisionTasks: async () => ({}) },
    ObjectDetector: { async createFromOptions(_files, options) {
      const mode = options.baseOptions.delegate
      delegates.push(mode)
      if ((mode === 'GPU' && noGpu) || (mode === 'CPU' && brokenCpu)) throw Error('Unavailable')
      return { close() { closed.push(mode) }, detect(input) {
        inputs.push(input)
        if (mode === 'GPU' && lostGpu) throw Error('Context lost')
        return { detections: [{ categories: [{ categoryName: 'cell phone', score: phoneScore }], boundingBox: { originX: 10, originY: 10, width: 40, height: 40 } }] }
      } }
    } },
  }
  const source = readFileSync(new URL('../../src/lib/teachingIntegrity.worker.ts', import.meta.url), 'utf8')
  runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, {
    exports: {}, require: name => name === '@mediapipe/tasks-vision' ? sdk : vision, self, OffscreenCanvas, URL, performance: { now: () => ++elapsed },
  })
  const frame = { width: 640, height: 480, close() { closed.push('frame') } }
  return { messages, delegates, closed, inputs, faceOptions, init: (head_pose = false) => self.onmessage({ data: { type: 'init', head_pose } }), frame: (capture = false) => self.onmessage({ data: { type: 'frame', image: frame, capture } }) }
}

test('weak candidates keep their exact frame and get a fresh enlarged view without two object inferences', async () => {
  const h = harness({ phoneScore: 0.28 }); await h.init()
  for (let i = 0; i < 6; i++) await h.frame(true)
  assert.equal(h.inputs.length, 6)
  assert.equal(h.messages[1].evidenceFrame.width, 640)
  assert.equal(h.messages[2].view, 'detail')
  assert.equal(h.messages[2].people, undefined)
  assert.equal(h.messages[3].view, 'full')
  assert.equal(h.messages[2].phone, 0.28)
})

test('head task is explicit, disables expression output and never transfers landmarks or matrices', async () => {
  const h = harness(); await h.init(true); await h.frame(true)
  assert.equal(h.faceOptions[0].outputFaceBlendshapes, false)
  assert.equal(h.messages[0].headStatus, 'ready')
  assert.equal(h.messages[1].pose.turned, true)
  assert.equal(h.messages[1].pose.yaw, 45)
  assert.equal('faceLandmarks' in h.messages[1], false)
  assert.equal('facialTransformationMatrixes' in h.messages[1], false)
  const failure = harness({ brokenFace: true }); await failure.init(true); await failure.frame()
  assert.equal(failure.messages[0].headStatus, 'failed')
  assert.equal(failure.messages[1].phone, 0.8, 'head-task failure must not stop phone detection')
})

test('GPU acceleration uses the same model observations without changing thresholds', async () => {
  const h = harness(); await h.init(); await h.frame()
  assert.deepEqual(h.delegates, ['GPU'])
  assert.equal(h.messages[0].backend, 'GPU')
  assert.equal(h.messages[1].phone, 0.8)
  assert.equal(h.messages[1].evidenceFrame, undefined, 'no evidence frame without opt-in')
  assert.deepEqual(h.closed, ['frame'])
})

test('snapshot-enabled observation returns the inspected bitmap rather than taking a later webcam frame', async () => {
  const h = harness(); await h.init(); await h.frame(true)
  assert.equal(h.messages[1].evidenceFrame.width, 640)
  assert.equal(h.messages[1].evidenceFrame.height, 480)
})

test('unsupported GPU falls back to CPU before the camera is marked ready', async () => {
  const h = harness({ noGpu: true }); await h.init(); await h.frame()
  assert.deepEqual(h.delegates, ['GPU', 'CPU'])
  assert.equal(h.messages[0].backend, 'CPU')
  assert.equal(h.messages[1].type, 'observation')
})

test('lost GPU context closes the frame and recovers once; unavailable CPU reports a failure', async () => {
  const h = harness({ lostGpu: true }); await h.init(); await h.frame(); await h.frame()
  assert.deepEqual(h.delegates, ['GPU', 'CPU'])
  assert.equal(h.messages[1].backend, 'CPU')
  assert.equal(h.messages[2].type, 'observation')
  assert.deepEqual(h.closed, ['frame', 'GPU', 'frame'])
  const failed = harness({ noGpu: true, brokenCpu: true }); await failed.init()
  assert.equal(failed.messages[0].type, 'error')
  assert.equal(failed.messages.some(message => message.type === 'ready'), false)
})
