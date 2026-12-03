/** Local-only detector settings. Scores are model outputs, not probabilities of misconduct. */
export const INTEGRITY_MODEL = 'efficientdet-lite2-f16-v1'
export const PHONE_CANDIDATE_SCORE = 0.4
export const PHONE_UNCERTAIN_SCORE = 0.25
export const PHONE_STRONG_SCORE = 0.65
export const HEAD_MODEL = 'face-landmarker-f16-v1'
export type VisionBox = { x: number; y: number; width: number; height: number }

/** Target five fresh frames/second. CPU fallback keeps a larger UI/answer-saving budget. */
export function visionFramePause(elapsedMs: number, backend: 'GPU' | 'CPU' = 'CPU') {
  const elapsed = Number.isFinite(elapsedMs) && elapsedMs >= 0 ? elapsedMs : 1000
  return Math.max(20, 200 - elapsed, elapsed * (backend === 'GPU' ? 0.1 : 0.5))
}

/** A fresh crop replaces a full-frame inference; it never waits for a spare <100 ms budget. */
export function nextPhoneView(pass: number, recentCandidate: boolean, lastWasDetail: boolean) {
  return !lastWasDetail && (recentCandidate || pass % 3 === 2)
}

/** Save a first weak sighting as uncertain, without promoting it to a strong detection. */
export class UncertainPhoneFilter {
  private last = -Infinity
  observe(score: number, now: number, relaxed = false) {
    if (!Number.isFinite(score) || score < (relaxed ? PHONE_CANDIDATE_SCORE : PHONE_UNCERTAIN_SCORE)
      || score >= (relaxed ? 0.8 : PHONE_STRONG_SCORE) || !Number.isFinite(now) || now - this.last < 30000) return false
    this.last = now
    return true
  }
}

export type HeadPose = { yaw: number; pitch: number; turned: boolean }
/** MediaPipe canonical-to-observed column-major rotation. No identity, emotions or eye-gaze inference. */
export function headPose(matrix?: { rows: number; columns: number; data: number[] }): HeadPose | null {
  if (!matrix || matrix.rows !== 4 || matrix.columns !== 4 || matrix.data.length !== 16 || !matrix.data.every(Number.isFinite)) return null
  const m = matrix.data, norm = Math.hypot(m[8], m[9], m[10])
  if (norm < 0.01) return null
  const yaw = Math.atan2(m[8], m[10]) * 180 / Math.PI
  const pitch = Math.atan2(-m[9], Math.hypot(m[8], m[10])) * 180 / Math.PI
  return { yaw: Math.round(yaw), pitch: Math.round(pitch), turned: Math.abs(yaw) >= 35 || Math.abs(pitch) >= 30 }
}

/** Missing/old observations break the duration; a single glance is never recorded. */
export class HeadTurnFilter {
  private first: number | null = null
  private previous = -Infinity
  private emitted = -Infinity
  observe(pose: HeadPose | null, now: number, relaxed = false) {
    const duration = relaxed ? 6000 : 2500
    if (!Number.isFinite(now) || now <= this.previous) return false
    if (now - this.previous > 1500 || !pose?.turned) this.first = null
    this.previous = now
    if (!pose?.turned || (relaxed && Math.abs(pose.yaw) < 50 && Math.abs(pose.pitch) < 45)) { this.first = null; return false }
    this.first ??= now
    if (now - this.first < duration || now - this.emitted < 60000) return false
    this.emitted = now
    return true
  }
}

/** Measured capture cadence, not the webcam's advertised frame rate. Stays on this device. */
export class VisionCadence {
  private samples: number[] = []
  record(capturedAt: number, receivedAt: number) {
    if (!Number.isFinite(capturedAt) || !Number.isFinite(receivedAt) || receivedAt < capturedAt
      || (this.samples.length && capturedAt <= this.samples[this.samples.length - 1])) return null
    this.samples.push(capturedAt)
    this.samples = this.samples.slice(-9)
    const gaps = this.samples.slice(1).map((value, index) => value - this.samples[index])
    return {
      fps: gaps.length ? Math.round(10000 * gaps.length / (capturedAt - this.samples[0])) / 10 : null,
      gapMs: gaps.length ? Math.round(Math.max(...gaps)) : null,
      latencyMs: Math.round(receivedAt - capturedAt),
    }
  }
}

/** Enlarge a recently detected object, otherwise inspect alternating overlapping desk areas. */
export function phoneDetailRegion(pass: number, previous?: VisionBox): VisionBox {
  if (previous && [previous.x, previous.y, previous.width, previous.height].every(Number.isFinite) && previous.width > 0 && previous.height > 0) {
    const width = Math.min(1, Math.max(0.4, previous.width * 3)), height = Math.min(1, Math.max(0.5, previous.height * 3))
    return { x: Math.max(0, Math.min(1 - width, previous.x + previous.width / 2 - width / 2)), y: Math.max(0, Math.min(1 - height, previous.y + previous.height / 2 - height / 2)), width, height }
  }
  return { x: pass % 2 ? 0.35 : 0, y: 0.2, width: 0.65, height: 0.8 }
}

/** Brief misses must not erase repeated sightings; isolated weak detections stay unrecorded. */
export class PhoneObservationFilter {
  private samples: { at: number; score: number }[] = []
  private lastEvent = -Infinity
  private lastTime = -Infinity
  observe(score: number, now: number, relaxed = false) {
    const empty = { record: false, confidence: 0, duration_seconds: 0, observations: 0 }
    if (!Number.isFinite(now) || now <= this.lastTime) return empty
    this.lastTime = now
    this.samples = this.samples.filter(sample => now - sample.at <= (relaxed ? 18000 : 12000))
    if (!Number.isFinite(score) || score < PHONE_CANDIDATE_SCORE || score > 1) return empty
    this.samples.push({ at: now, score })
    this.samples = this.samples.slice(-24)
    const duration = now - this.samples[0].at
    const repeated = this.samples.length >= (relaxed ? 4 : 3) && duration >= (relaxed ? 3000 : 1500)
    const credible = score >= (relaxed ? 0.8 : PHONE_STRONG_SCORE) || repeated
    const record = credible && now - this.lastEvent >= 60000
    if (record) this.lastEvent = now
    return { record, confidence: Math.round(Math.max(...this.samples.map(sample => sample.score)) * 100) / 100, duration_seconds: Math.round(duration / 1000), observations: this.samples.length }
  }
}
