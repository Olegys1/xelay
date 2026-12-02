import { FilesetResolver, ObjectDetector, FaceLandmarker } from '@mediapipe/tasks-vision'
import { INTEGRITY_MODEL, HEAD_MODEL, PHONE_UNCERTAIN_SCORE, PHONE_STRONG_SCORE, nextPhoneView, phoneDetailRegion, headPose, type HeadPose, type VisionBox } from './teachingIntegrityVision'

let detector: ObjectDetector | undefined, face: FaceLandmarker | undefined
let backend: 'GPU' | 'CPU' = 'GPU'
let headStatus: 'off' | 'ready' | 'failed' = 'off'
let busy = false, lastWasDetail = false
let pass = 0, detailPass = 0, previousPhone: VisionBox | undefined, previousAt = -Infinity, previousScore = 0, lastHead = -Infinity
const lightCanvas = new OffscreenCanvas(16, 16), lightContext = lightCanvas.getContext('2d')!
const detailCanvas = new OffscreenCanvas(448, 448), detailContext = detailCanvas.getContext('2d')!
const assets = new URL('/exam-vision', self.location.origin).href
async function createDetector(delegate: 'GPU' | 'CPU') {
  return ObjectDetector.createFromOptions(await FilesetResolver.forVisionTasks(assets), {
    canvas: delegate === 'GPU' ? new OffscreenCanvas(448, 448) : undefined,
    baseOptions: { modelAssetPath: assets + '/' + INTEGRITY_MODEL + '.tflite', delegate },
    runningMode: 'IMAGE', scoreThreshold: PHONE_UNCERTAIN_SCORE, maxResults: 16, categoryAllowlist: ['person', 'cell phone'],
  })
}
async function createFace(delegate: 'GPU' | 'CPU') {
  return FaceLandmarker.createFromOptions(await FilesetResolver.forVisionTasks(assets), {
    canvas: delegate === 'GPU' ? new OffscreenCanvas(256, 256) : undefined,
    baseOptions: { modelAssetPath: assets + '/' + HEAD_MODEL + '.task', delegate },
    runningMode: 'IMAGE', numFaces: 1, minFaceDetectionConfidence: 0.6, minFacePresenceConfidence: 0.6,
    outputFaceBlendshapes: false, outputFacialTransformationMatrixes: true,
  })
}
self.onmessage = async ({ data }) => {
  try {
    if (data.type === 'init') {
      if (detector || busy) return
      busy = true
      try { detector = await createDetector(backend) }
      catch (error) { if (backend === 'CPU') throw error; backend = 'CPU'; detector = await createDetector(backend) }
      if (data.head_pose === true) {
        try {
          try { face = await createFace(backend) }
          catch (error) { if (backend === 'CPU') throw error; face = await createFace('CPU') }
          headStatus = 'ready'
        } catch { headStatus = 'failed' }
      }
      busy = false; self.postMessage({ type: 'ready', backend, headStatus }); return
    }
    if (data.type !== 'frame' || !data.image) return
    const frame: ImageBitmap = data.image
    if (!detector || busy) { frame.close(); return }
    busy = true
    try {
      const started = performance.now()
      lightContext.drawImage(frame, 0, 0, 16, 16)
      const pixels = lightContext.getImageData(0, 0, 16, 16).data
      let light = 0
      for (let i = 0; i < pixels.length; i += 4) light += (pixels[i] + pixels[i + 1] + pixels[i + 2]) / 3
      const blocked = light / 256 < 3
      const recent = started - previousAt <= 3000
      // Exactly one object inference per fresh frame, alternating full and enlarged views.
      // Partial views never supply person-count signals.
      const detail = !blocked && nextPhoneView(pass++, recent && previousScore < PHONE_STRONG_SCORE, lastWasDetail)
      lastWasDetail = detail
      let region: VisionBox | undefined
      if (detail) {
        region = phoneDetailRegion(detailPass++, recent ? previousPhone : undefined)
        detailCanvas.width = 448
        detailCanvas.height = Math.max(1, Math.round(448 * region.height * frame.height / (region.width * frame.width)))
        detailContext.drawImage(frame, region.x * frame.width, region.y * frame.height, region.width * frame.width, region.height * frame.height, 0, 0, detailCanvas.width, detailCanvas.height)
      }
      const result = blocked ? { detections: [] } : detector.detect(detail ? detailCanvas : frame)
      const phone = result.detections.filter(d => d.categories[0]?.categoryName === 'cell phone').sort((a, b) => b.categories[0].score - a.categories[0].score)[0]
      const phoneScore = phone?.categories[0].score || 0
      let phoneBox: VisionBox | undefined
      if (phone?.boundingBox) {
        const box = phone.boundingBox, r = region || { x: 0, y: 0, width: 1, height: 1 }
        const w = detail ? detailCanvas.width : frame.width, h = detail ? detailCanvas.height : frame.height
        phoneBox = { x: r.x + box.originX / w * r.width, y: r.y + box.originY / h * r.height, width: box.width / w * r.width, height: box.height / h * r.height }
        previousPhone = phoneBox; previousAt = started; previousScore = phoneScore
      }
      let pose: HeadPose | null = null
      const headChecked = headStatus === 'ready' && (blocked || started - lastHead >= 500)
      if (headChecked) {
        lastHead = started
        if (!blocked) {
          try { pose = headPose(face!.detect(frame).facialTransformationMatrixes[0]) }
          catch { headStatus = 'failed'; try { face?.close() } catch { /* Release failed task. */ }; face = undefined }
        }
      }
      // Landmarks/matrices stay in this worker. Only coarse pose reaches the local UI.
      const evidenceFrame = data.capture === true && !blocked && (phoneScore >= PHONE_UNCERTAIN_SCORE || pose?.turned) ? frame : undefined
      ;(self as unknown as { postMessage(message: unknown, transfer: Transferable[]): void }).postMessage({
        type: 'observation', backend, model: INTEGRITY_MODEL, view: detail ? 'detail' : 'full',
        people: !detail && !blocked ? result.detections.filter(d => d.categories[0]?.categoryName === 'person' && d.categories[0].score >= 0.65).length : undefined,
        phone: phoneScore, phoneBox, blocked, headChecked, headStatus, pose, elapsed: performance.now() - started, evidenceFrame,
      }, evidenceFrame ? [evidenceFrame] : [])
    } finally { frame.close(); busy = false }
  } catch (error) {
    if (data.type === 'frame' && backend === 'GPU') {
      busy = true; backend = 'CPU'
      try {
        try { detector?.close() } catch { /* Failed GPU contexts can reject cleanup. */ }
        detector = undefined; detector = await createDetector(backend)
        busy = false; self.postMessage({ type: 'ready', backend, headStatus }); return
      } catch (fallbackError) { error = fallbackError }
    }
    busy = false; self.postMessage({ type: 'error', message: error instanceof Error ? error.message.slice(0, 300) : 'Detector initialization failed' })
  }
}
