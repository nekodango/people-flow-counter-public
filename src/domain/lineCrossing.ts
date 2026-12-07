import type { PosePoint } from '@/types/pose'
import type {
  LineCrossingConfig,
  LineCrossingDebugSnapshot,
  LineCrossingEvent,
  LineCrossingFrame,
  LineCrossingFrameResult,
  LineSide,
  NormalizedLineSegment,
  PixelLineSegment,
  StableLineSide,
} from '@/types/lineCrossing'

export const FIXED_PHASE_3_LINE: Readonly<NormalizedLineSegment> = Object.freeze({
  id: 'phase-3-line',
  p1: Object.freeze({ x: 0.2, y: 0.5 }),
  p2: Object.freeze({ x: 0.8, y: 0.5 }),
})

export const DEFAULT_LINE_CROSSING_CONFIG: Readonly<LineCrossingConfig> = Object.freeze({
  deadBandRatio: 0.015,
  endpointToleranceRatio: 0.005,
  confirmationMs: 250,
  minimumConfirmationSamples: 2,
  maximumConfirmationGapMs: 400,
  initialStabilityMs: 250,
  minimumInitialSamples: 2,
  maximumSegmentGapMs: 500,
  trackStateTtlMs: 1500,
})

const ZERO_DISTANCE_EPSILON = 1e-9

interface PointSample {
  point: PosePoint
  timestamp: number
  signedDistance: number
}

interface SideCandidate {
  side: StableLineSide
  since: number
  lastAt: number
  samples: number
}

interface CrossingEvidence {
  point: PosePoint
  crossedAt: number
}

interface TransitionState {
  fromSide: StableLineSide
  evidence: CrossingEvidence | null
  oppositeSideSince: number | null
  oppositeSideLastAt: number | null
  oppositeSideSamples: number
}

interface TrackState {
  trackingId: number
  lastSeenAt: number
  point: PosePoint
  currentSide: LineSide
  stableSide: StableLineSide | null
  stableAnchor: PointSample | null
  initialCandidate: SideCandidate | null
  transition: TransitionState | null
  lastNonZeroSample: PointSample | null
  centerSample: PointSample | null
}

interface GeometryContext {
  lineId: string
  normalizedLine: NormalizedLineSegment
  pixelLine: PixelLineSegment
  sourceWidth: number
  sourceHeight: number
  lineLength: number
  deadBandPx: number
  endpointTolerancePx: number
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function isFinitePoint(point: PosePoint): boolean {
  return isFiniteNumber(point.x) && isFiniteNumber(point.y)
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(Math.max(value, minimum), maximum)
}

function oppositeSide(side: StableLineSide): StableLineSide {
  return side === 'SIDE_A' ? 'SIDE_B' : 'SIDE_A'
}

function toPixelLine(
  line: NormalizedLineSegment,
  sourceWidth: number,
  sourceHeight: number,
): PixelLineSegment | null {
  if (
    !line.id ||
    !isFiniteNumber(sourceWidth) ||
    !isFiniteNumber(sourceHeight) ||
    sourceWidth <= 0 ||
    sourceHeight <= 0 ||
    !isFinitePoint(line.p1) ||
    !isFinitePoint(line.p2)
  ) {
    return null
  }

  const pixelLine = {
    p1: { x: line.p1.x * sourceWidth, y: line.p1.y * sourceHeight },
    p2: { x: line.p2.x * sourceWidth, y: line.p2.y * sourceHeight },
  }
  const dx = pixelLine.p2.x - pixelLine.p1.x
  const dy = pixelLine.p2.y - pixelLine.p1.y

  return Math.hypot(dx, dy) > ZERO_DISTANCE_EPSILON ? pixelLine : null
}

function createGeometryContext(frame: LineCrossingFrame): GeometryContext | null {
  const pixelLine = toPixelLine(frame.line, frame.sourceWidth, frame.sourceHeight)
  if (!pixelLine) return null

  const lineLength = Math.hypot(pixelLine.p2.x - pixelLine.p1.x, pixelLine.p2.y - pixelLine.p1.y)
  const shortSide = Math.min(frame.sourceWidth, frame.sourceHeight)

  return {
    lineId: frame.line.id,
    normalizedLine: frame.line,
    pixelLine,
    sourceWidth: frame.sourceWidth,
    sourceHeight: frame.sourceHeight,
    lineLength,
    deadBandPx: shortSide * DEFAULT_LINE_CROSSING_CONFIG.deadBandRatio,
    endpointTolerancePx: shortSide * DEFAULT_LINE_CROSSING_CONFIG.endpointToleranceRatio,
  }
}

function sameContext(previous: GeometryContext, next: GeometryContext): boolean {
  return (
    previous.lineId === next.lineId &&
    previous.sourceWidth === next.sourceWidth &&
    previous.sourceHeight === next.sourceHeight &&
    previous.normalizedLine.p1.x === next.normalizedLine.p1.x &&
    previous.normalizedLine.p1.y === next.normalizedLine.p1.y &&
    previous.normalizedLine.p2.x === next.normalizedLine.p2.x &&
    previous.normalizedLine.p2.y === next.normalizedLine.p2.y
  )
}

export function calculateSignedDistance(point: PosePoint, line: PixelLineSegment): number {
  const dx = line.p2.x - line.p1.x
  const dy = line.p2.y - line.p1.y
  const length = Math.hypot(dx, dy)
  if (length <= ZERO_DISTANCE_EPSILON || !isFinitePoint(point)) return Number.NaN

  return (dx * (point.y - line.p1.y) - dy * (point.x - line.p1.x)) / length
}

export function classifyLineSide(signedDistance: number, deadBandPx: number): LineSide {
  if (!isFiniteNumber(signedDistance) || !isFiniteNumber(deadBandPx) || deadBandPx < 0) {
    return 'DEAD_BAND'
  }
  if (signedDistance >= deadBandPx) return 'SIDE_A'
  if (signedDistance <= -deadBandPx) return 'SIDE_B'
  return 'DEAD_BAND'
}

function projectionParameter(point: PosePoint, line: PixelLineSegment): number {
  const dx = line.p2.x - line.p1.x
  const dy = line.p2.y - line.p1.y
  const squaredLength = dx * dx + dy * dy
  if (squaredLength <= ZERO_DISTANCE_EPSILON) return Number.NaN

  return ((point.x - line.p1.x) * dx + (point.y - line.p1.y) * dy) / squaredLength
}

function createCrossingEvidence(
  previous: PointSample,
  current: PointSample,
  centerSample: PointSample | null,
  geometry: GeometryContext,
): CrossingEvidence | null {
  if (Math.sign(previous.signedDistance) === Math.sign(current.signedDistance)) return null

  let point: PosePoint
  let crossedAt: number

  if (
    centerSample &&
    centerSample.timestamp >= previous.timestamp &&
    centerSample.timestamp <= current.timestamp
  ) {
    point = centerSample.point
    crossedAt = centerSample.timestamp
  } else {
    const denominator = previous.signedDistance - current.signedDistance
    if (Math.abs(denominator) <= ZERO_DISTANCE_EPSILON) return null

    const t = previous.signedDistance / denominator
    if (!isFiniteNumber(t) || t < 0 || t > 1) return null

    point = {
      x: previous.point.x + t * (current.point.x - previous.point.x),
      y: previous.point.y + t * (current.point.y - previous.point.y),
    }
    crossedAt = previous.timestamp + t * (current.timestamp - previous.timestamp)
  }

  const u = projectionParameter(point, geometry.pixelLine)
  const uTolerance = geometry.endpointTolerancePx / geometry.lineLength
  if (!isFiniteNumber(u) || u < -uTolerance || u > 1 + uTolerance) return null
  if (!isFinitePoint(point) || !isFiniteNumber(crossedAt)) return null

  return { point, crossedAt }
}

function normalizeCrossingPoint(point: PosePoint, geometry: GeometryContext): PosePoint {
  return {
    x: clamp(point.x / geometry.sourceWidth, 0, 1),
    y: clamp(point.y / geometry.sourceHeight, 0, 1),
  }
}

function createEmptyDebug(): LineCrossingDebugSnapshot {
  return { line: null, deadBandPx: 0, tracks: [], latestCrossingPoint: null }
}

export class LineCrossingEngine {
  private readonly config: Readonly<LineCrossingConfig>
  private readonly tracks = new Map<number, TrackState>()
  private geometry: GeometryContext | null = null
  private lastFrameTimestamp: number | null = null
  private latestCrossingPoint: PosePoint | null = null
  private debug: LineCrossingDebugSnapshot = createEmptyDebug()

  constructor(config: Partial<LineCrossingConfig> = {}) {
    this.config = Object.freeze({ ...DEFAULT_LINE_CROSSING_CONFIG, ...config })
  }

  reset(): void {
    this.tracks.clear()
    this.geometry = null
    this.lastFrameTimestamp = null
    this.latestCrossingPoint = null
    this.debug = createEmptyDebug()
  }

  getStateCount(): number {
    return this.tracks.size
  }

  getDebugSnapshot(): LineCrossingDebugSnapshot {
    return this.debug
  }

  processFrame(frame: LineCrossingFrame): LineCrossingFrameResult {
    const geometry = this.createConfiguredGeometry(frame)
    if (!geometry || !isFiniteNumber(frame.timestamp)) {
      this.reset()
      return { accepted: false, events: [], debug: this.debug }
    }

    if (this.geometry && !sameContext(this.geometry, geometry)) this.reset()
    this.geometry = geometry

    if (this.lastFrameTimestamp !== null && frame.timestamp <= this.lastFrameTimestamp) {
      return { accepted: false, events: [], debug: this.debug }
    }
    this.lastFrameTimestamp = frame.timestamp
    this.pruneExpiredTracks(frame.timestamp)

    const events: LineCrossingEvent[] = []
    const visibleTrackingIds = new Set<number>()

    for (const observation of frame.observations) {
      if (
        !Number.isInteger(observation.trackingId) ||
        !isFiniteNumber(observation.timestamp) ||
        observation.timestamp > frame.timestamp ||
        !isFinitePoint(observation.representativePoint)
      ) {
        continue
      }

      const event = this.processObservation(observation, geometry)
      visibleTrackingIds.add(observation.trackingId)
      if (event) {
        events.push(event)
        this.latestCrossingPoint = {
          x: event.crossingPoint.x * geometry.sourceWidth,
          y: event.crossingPoint.y * geometry.sourceHeight,
        }
      }
    }

    this.debug = {
      line: geometry.pixelLine,
      deadBandPx: geometry.deadBandPx,
      tracks: [...visibleTrackingIds].flatMap((trackingId) => {
        const track = this.tracks.get(trackingId)
        return track
          ? [
              {
                trackingId,
                point: track.point,
                currentSide: track.currentSide,
                stableSide: track.stableSide,
              },
            ]
          : []
      }),
      latestCrossingPoint: this.latestCrossingPoint,
    }

    return { accepted: true, events, debug: this.debug }
  }

  private createConfiguredGeometry(frame: LineCrossingFrame): GeometryContext | null {
    const base = createGeometryContext(frame)
    if (!base || !this.isValidConfig()) return null

    const shortSide = Math.min(frame.sourceWidth, frame.sourceHeight)
    return {
      ...base,
      deadBandPx: shortSide * this.config.deadBandRatio,
      endpointTolerancePx: shortSide * this.config.endpointToleranceRatio,
    }
  }

  private isValidConfig(): boolean {
    const config = this.config
    return (
      config.deadBandRatio >= 0 &&
      config.endpointToleranceRatio >= 0 &&
      config.confirmationMs >= 0 &&
      config.minimumConfirmationSamples >= 1 &&
      config.maximumConfirmationGapMs >= 0 &&
      config.initialStabilityMs >= 0 &&
      config.minimumInitialSamples >= 1 &&
      config.maximumSegmentGapMs >= 0 &&
      config.trackStateTtlMs >= config.maximumSegmentGapMs &&
      Object.values(config).every(isFiniteNumber)
    )
  }

  private pruneExpiredTracks(timestamp: number): void {
    for (const [trackingId, track] of this.tracks) {
      if (timestamp - track.lastSeenAt > this.config.trackStateTtlMs) {
        this.tracks.delete(trackingId)
      }
    }
  }

  private processObservation(
    observation: LineCrossingFrame['observations'][number],
    geometry: GeometryContext,
  ): LineCrossingEvent | null {
    const signedDistance = calculateSignedDistance(
      observation.representativePoint,
      geometry.pixelLine,
    )
    if (!isFiniteNumber(signedDistance)) return null

    const sample: PointSample = {
      point: observation.representativePoint,
      timestamp: observation.timestamp,
      signedDistance,
    }
    const side = classifyLineSide(signedDistance, geometry.deadBandPx)
    let track = this.tracks.get(observation.trackingId)

    if (!track) {
      track = {
        trackingId: observation.trackingId,
        lastSeenAt: observation.timestamp,
        point: observation.representativePoint,
        currentSide: side,
        stableSide: null,
        stableAnchor: null,
        initialCandidate: null,
        transition: null,
        lastNonZeroSample: null,
        centerSample: null,
      }
      this.tracks.set(observation.trackingId, track)
    } else {
      if (observation.timestamp <= track.lastSeenAt) return null

      const gap = observation.timestamp - track.lastSeenAt
      if (gap > this.config.maximumSegmentGapMs) this.resetTrackProgress(track)
      track.lastSeenAt = observation.timestamp
      track.point = observation.representativePoint
      track.currentSide = side
    }

    const evidence = this.updatePath(track, sample, geometry)

    if (!track.stableSide) {
      this.updateInitialStability(track, sample, side)
      return null
    }

    const stableSide = track.stableSide
    if (side === stableSide) {
      track.stableAnchor = sample
      track.transition = null
      return null
    }

    const transition = this.ensureTransition(track, stableSide)
    if (evidence && this.evidenceMatchesTransition(evidence, stableSide, sample)) {
      transition.evidence ??= evidence
    }

    if (side === 'DEAD_BAND') {
      this.resetOppositeConfirmation(transition)
      return null
    }

    const targetSide = oppositeSide(stableSide)
    if (side !== targetSide) return null

    if (
      transition.oppositeSideLastAt === null ||
      sample.timestamp - transition.oppositeSideLastAt > this.config.maximumConfirmationGapMs
    ) {
      transition.oppositeSideSince = sample.timestamp
      transition.oppositeSideSamples = 1
    } else {
      transition.oppositeSideSamples += 1
    }
    transition.oppositeSideLastAt = sample.timestamp

    const confirmed =
      transition.oppositeSideSince !== null &&
      sample.timestamp - transition.oppositeSideSince >= this.config.confirmationMs &&
      transition.oppositeSideSamples >= this.config.minimumConfirmationSamples

    if (!confirmed) return null

    const crossingEvidence = transition.evidence
    track.stableSide = targetSide
    track.stableAnchor = sample
    track.transition = null

    if (!crossingEvidence) return null

    return {
      lineId: geometry.lineId,
      trackingId: track.trackingId,
      direction: stableSide === 'SIDE_A' ? 'A_TO_B' : 'B_TO_A',
      timestamp: sample.timestamp,
      crossedAt: crossingEvidence.crossedAt,
      crossingPoint: normalizeCrossingPoint(crossingEvidence.point, geometry),
    }
  }

  private resetTrackProgress(track: TrackState): void {
    track.stableSide = null
    track.stableAnchor = null
    track.initialCandidate = null
    track.transition = null
    track.lastNonZeroSample = null
    track.centerSample = null
  }

  private updatePath(
    track: TrackState,
    sample: PointSample,
    geometry: GeometryContext,
  ): CrossingEvidence | null {
    if (Math.abs(sample.signedDistance) <= ZERO_DISTANCE_EPSILON) {
      if (track.lastNonZeroSample && !track.centerSample) track.centerSample = sample
      return null
    }

    const previous = track.lastNonZeroSample
    let evidence: CrossingEvidence | null = null
    if (previous && Math.sign(previous.signedDistance) !== Math.sign(sample.signedDistance)) {
      evidence = createCrossingEvidence(previous, sample, track.centerSample, geometry)
    }

    track.lastNonZeroSample = sample
    track.centerSample = null
    return evidence
  }

  private updateInitialStability(track: TrackState, sample: PointSample, side: LineSide): void {
    if (side === 'DEAD_BAND') {
      track.initialCandidate = null
      return
    }

    const candidate = track.initialCandidate
    if (
      !candidate ||
      candidate.side !== side ||
      sample.timestamp - candidate.lastAt > this.config.maximumConfirmationGapMs
    ) {
      track.initialCandidate = {
        side,
        since: sample.timestamp,
        lastAt: sample.timestamp,
        samples: 1,
      }
      return
    }

    candidate.lastAt = sample.timestamp
    candidate.samples += 1
    if (
      sample.timestamp - candidate.since >= this.config.initialStabilityMs &&
      candidate.samples >= this.config.minimumInitialSamples
    ) {
      track.stableSide = side
      track.stableAnchor = sample
      track.initialCandidate = null
      track.transition = null
      track.lastNonZeroSample = sample
      track.centerSample = null
    }
  }

  private ensureTransition(track: TrackState, stableSide: StableLineSide): TransitionState {
    if (!track.transition || track.transition.fromSide !== stableSide) {
      track.transition = {
        fromSide: stableSide,
        evidence: null,
        oppositeSideSince: null,
        oppositeSideLastAt: null,
        oppositeSideSamples: 0,
      }
    }
    return track.transition
  }

  private evidenceMatchesTransition(
    evidence: CrossingEvidence,
    stableSide: StableLineSide,
    current: PointSample,
  ): boolean {
    if (!isFiniteNumber(evidence.crossedAt)) return false
    return stableSide === 'SIDE_A' ? current.signedDistance < 0 : current.signedDistance > 0
  }

  private resetOppositeConfirmation(transition: TransitionState): void {
    transition.oppositeSideSince = null
    transition.oppositeSideLastAt = null
    transition.oppositeSideSamples = 0
  }
}
