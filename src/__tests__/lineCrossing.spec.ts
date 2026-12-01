import { describe, expect, it } from 'vitest'

import { FIXED_PHASE_3_LINE, LineCrossingEngine } from '@/domain/lineCrossing'
import type {
  LineCrossingEvent,
  LineCrossingObservation,
  NormalizedLineSegment,
} from '@/types/lineCrossing'

const WIDTH = 640
const HEIGHT = 480

function observation(
  trackingId: number,
  x: number,
  y: number,
  timestamp: number,
  sourceWidth = WIDTH,
  sourceHeight = HEIGHT,
): LineCrossingObservation {
  return {
    trackingId,
    representativePoint: { x: x * sourceWidth, y: y * sourceHeight },
    timestamp,
  }
}

function frame(
  engine: LineCrossingEngine,
  observations: readonly LineCrossingObservation[],
  timestamp: number,
  options: {
    line?: NormalizedLineSegment
    sourceWidth?: number
    sourceHeight?: number
  } = {},
): LineCrossingEvent[] {
  return engine.processFrame({
    line: options.line ?? FIXED_PHASE_3_LINE,
    observations,
    sourceWidth: options.sourceWidth ?? WIDTH,
    sourceHeight: options.sourceHeight ?? HEIGHT,
    timestamp,
  }).events
}

function sample(
  engine: LineCrossingEngine,
  y: number,
  timestamp: number,
  options: {
    trackingId?: number
    x?: number
    line?: NormalizedLineSegment
    sourceWidth?: number
    sourceHeight?: number
  } = {},
): LineCrossingEvent[] {
  const sourceWidth = options.sourceWidth ?? WIDTH
  const sourceHeight = options.sourceHeight ?? HEIGHT
  return frame(
    engine,
    [
      observation(
        options.trackingId ?? 1,
        options.x ?? 0.5,
        y,
        timestamp,
        sourceWidth,
        sourceHeight,
      ),
    ],
    timestamp,
    { line: options.line, sourceWidth, sourceHeight },
  )
}

function establishSide(engine: LineCrossingEngine, y: number, trackingId = 1, startAt = 0): void {
  sample(engine, y, startAt, { trackingId })
  sample(engine, y, startAt + 250, { trackingId })
}

function crossHorizontal(
  engine: LineCrossingEngine,
  fromY: number,
  toY: number,
  trackingId = 1,
  startAt = 0,
): LineCrossingEvent[] {
  establishSide(engine, fromY, trackingId, startAt)
  sample(engine, toY, startAt + 400, { trackingId })
  return sample(engine, toY, startAt + 650, { trackingId })
}

describe('LineCrossingEngine normal crossings', () => {
  it('detects A to B and interpolates crossedAt separately from confirmation time', () => {
    const events = crossHorizontal(new LineCrossingEngine(), 0.7, 0.3)

    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({
      lineId: 'phase-3-line',
      trackingId: 1,
      direction: 'A_TO_B',
      timestamp: 650,
      crossingPoint: { x: 0.5, y: 0.5 },
    })
    expect(events[0]?.crossedAt).toBeCloseTo(325)
  })

  it('detects B to A', () => {
    expect(crossHorizontal(new LineCrossingEngine(), 0.3, 0.7)[0]?.direction).toBe('B_TO_A')
  })

  it('can emit the reverse crossing after a completed crossing', () => {
    const engine = new LineCrossingEngine()
    crossHorizontal(engine, 0.7, 0.3)
    sample(engine, 0.7, 800)
    const events = sample(engine, 0.7, 1050)

    expect(events.map((event) => event.direction)).toEqual(['B_TO_A'])
  })

  it('handles a vertical line', () => {
    const line = { id: 'vertical', p1: { x: 0.5, y: 0.2 }, p2: { x: 0.5, y: 0.8 } }
    const engine = new LineCrossingEngine()
    const point = (x: number, timestamp: number) =>
      frame(engine, [observation(1, x, 0.5, timestamp)], timestamp, { line })

    point(0.3, 0)
    point(0.3, 250)
    point(0.7, 400)
    expect(point(0.7, 650)[0]?.direction).toBe('A_TO_B')
  })

  it('handles a diagonal line', () => {
    const line = { id: 'diagonal', p1: { x: 0.2, y: 0.2 }, p2: { x: 0.8, y: 0.8 } }
    const engine = new LineCrossingEngine()
    const point = (x: number, y: number, timestamp: number) =>
      frame(engine, [observation(1, x, y, timestamp)], timestamp, { line })

    point(0.4, 0.6, 0)
    point(0.4, 0.6, 250)
    point(0.6, 0.4, 400)
    expect(point(0.6, 0.4, 650)).toHaveLength(1)
  })

  it('reversing P1 and P2 reverses the side and direction', () => {
    const line = {
      id: 'reversed',
      p1: FIXED_PHASE_3_LINE.p2,
      p2: FIXED_PHASE_3_LINE.p1,
    }
    const engine = new LineCrossingEngine()

    sample(engine, 0.7, 0, { line })
    sample(engine, 0.7, 250, { line })
    sample(engine, 0.3, 400, { line })
    expect(sample(engine, 0.3, 650, { line })[0]?.direction).toBe('B_TO_A')
  })
})

describe('dead band and temporal confirmation', () => {
  it.each([
    ['SIDE_A', 0.7],
    ['SIDE_B', 0.3],
  ])('does not emit while stopped on %s', (_label, y) => {
    const engine = new LineCrossingEngine()
    establishSide(engine, y)
    expect(sample(engine, y, 600)).toEqual([])
  })

  it('does not acquire a stable side while stopped in the dead band', () => {
    const engine = new LineCrossingEngine()
    sample(engine, 0.5, 0)
    sample(engine, 0.5, 500)
    expect(engine.getDebugSnapshot().tracks[0]?.stableSide).toBeNull()
  })

  it('does not emit for dead-band jitter or an approach followed by a retreat', () => {
    const engine = new LineCrossingEngine()
    establishSide(engine, 0.7)
    for (const [timestamp, y] of [
      [350, 0.51],
      [450, 0.49],
      [550, 0.505],
      [650, 0.7],
    ] as const) {
      expect(sample(engine, y, timestamp)).toEqual([])
    }
  })

  it('rejects a one-frame excursion to the opposite side', () => {
    const engine = new LineCrossingEngine()
    establishSide(engine, 0.7)
    sample(engine, 0.3, 400)
    expect(sample(engine, 0.7, 500)).toEqual([])
  })

  it('requires the configured confirmation duration', () => {
    const engine = new LineCrossingEngine()
    establishSide(engine, 0.7)
    sample(engine, 0.3, 400)
    expect(sample(engine, 0.3, 649)).toEqual([])
    expect(sample(engine, 0.3, 650)).toHaveLength(1)
  })

  it('resets confirmation after a long interval between opposite-side samples', () => {
    const engine = new LineCrossingEngine()
    establishSide(engine, 0.7)
    sample(engine, 0.3, 400)
    sample(engine, 0.3, 850)
    expect(sample(engine, 0.3, 1000)).toEqual([])
    expect(sample(engine, 0.3, 1100)).toHaveLength(1)
  })
})

describe('finite line evidence', () => {
  it.each([
    ['middle', 0.5],
    ['P1 endpoint', 0.2],
    ['P2 endpoint', 0.8],
    ['inside endpoint tolerance', 0.198],
  ])('accepts a crossing at the %s', (_label, x) => {
    const engine = new LineCrossingEngine()
    establishSide(engine, 0.7)
    sample(engine, 0.3, 400, { x })
    expect(sample(engine, 0.3, 650, { x })).toHaveLength(1)
  })

  it.each([
    ['outside endpoint tolerance', 0.19],
    ['extension line', 0.95],
  ])('rejects a crossing on the %s', (_label, x) => {
    expect(crossHorizontalAtX(x)).toEqual([])
  })

  function crossHorizontalAtX(x: number): LineCrossingEvent[] {
    const engine = new LineCrossingEngine()
    sample(engine, 0.7, 0, { x })
    sample(engine, 0.7, 250, { x })
    sample(engine, 0.3, 400, { x })
    return sample(engine, 0.3, 650, { x })
  }
})

describe('exact center-line samples', () => {
  it.each([
    ['positive to zero to negative', 0.7, 0.3, 'A_TO_B'],
    ['negative to zero to positive', 0.3, 0.7, 'B_TO_A'],
  ] as const)('handles %s without duplicate events', (_label, fromY, toY, direction) => {
    const engine = new LineCrossingEngine()
    establishSide(engine, fromY)
    sample(engine, 0.5, 400)
    sample(engine, toY, 500)
    const events = sample(engine, toY, 750)

    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({ direction, crossedAt: 400 })
    expect(sample(engine, toY, 900)).toEqual([])
  })

  it.each([
    ['positive to zero to positive', 0.7],
    ['negative to zero to negative', 0.3],
  ])('does not emit for %s', (_label, y) => {
    const engine = new LineCrossingEngine()
    establishSide(engine, y)
    sample(engine, 0.5, 400)
    sample(engine, y, 500)
    expect(sample(engine, y, 800)).toEqual([])
  })

  it('does not acquire or emit for zero to zero', () => {
    const engine = new LineCrossingEngine()
    sample(engine, 0.5, 0)
    expect(sample(engine, 0.5, 500)).toEqual([])
    expect(engine.getDebugSnapshot().tracks[0]?.stableSide).toBeNull()
  })
})

describe('initial side acquisition', () => {
  it.each([
    ['SIDE_A', 0.7],
    ['SIDE_B', 0.3],
  ])('does not establish %s from the first sample', (_label, y) => {
    const engine = new LineCrossingEngine()
    sample(engine, y, 0)
    expect(engine.getDebugSnapshot().tracks[0]?.stableSide).toBeNull()
    sample(engine, y, 250)
    expect(engine.getDebugSnapshot().tracks[0]?.stableSide).toBe(_label)
  })

  it('does not count a side change before initial stability', () => {
    const engine = new LineCrossingEngine()
    sample(engine, 0.7, 0)
    sample(engine, 0.3, 125)
    sample(engine, 0.3, 375)
    expect(sample(engine, 0.3, 700)).toEqual([])
  })

  it('counts the same movement after initial stability', () => {
    expect(crossHorizontal(new LineCrossingEngine(), 0.7, 0.3)).toHaveLength(1)
  })
})

describe('tracking isolation and gaps', () => {
  it('returns two events for two people crossing in the same frame', () => {
    const engine = new LineCrossingEngine()
    for (const timestamp of [0, 250]) {
      frame(
        engine,
        [observation(12, 0.4, 0.7, timestamp), observation(14, 0.6, 0.3, timestamp)],
        timestamp,
      )
    }
    frame(engine, [observation(12, 0.4, 0.3, 400), observation(14, 0.6, 0.7, 400)], 400)
    const events = frame(
      engine,
      [observation(12, 0.4, 0.3, 650), observation(14, 0.6, 0.7, 650)],
      650,
    )

    expect(events.map((event) => [event.trackingId, event.direction])).toEqual([
      [12, 'A_TO_B'],
      [14, 'B_TO_A'],
    ])
  })

  it('keeps people independent with time-separated crossings and no global cooldown', () => {
    const engine = new LineCrossingEngine()
    establishSide(engine, 0.7, 1, 0)
    establishSide(engine, 0.7, 2, 300)
    sample(engine, 0.3, 600, { trackingId: 1 })
    expect(sample(engine, 0.3, 850, { trackingId: 1 })).toHaveLength(1)
    sample(engine, 0.3, 900, { trackingId: 2 })
    expect(sample(engine, 0.3, 1150, { trackingId: 2 })).toHaveLength(1)
  })

  it('can bridge a gap of exactly 500ms', () => {
    const engine = new LineCrossingEngine()
    establishSide(engine, 0.7)
    sample(engine, 0.3, 750)
    expect(sample(engine, 0.3, 1000)).toHaveLength(1)
  })

  it('does not connect a trajectory across a gap greater than 500ms', () => {
    const engine = new LineCrossingEngine()
    establishSide(engine, 0.7)
    sample(engine, 0.3, 751)
    sample(engine, 0.3, 1001)
    expect(sample(engine, 0.3, 1300)).toEqual([])
  })

  it('removes state after the 1500ms TTL', () => {
    const engine = new LineCrossingEngine()
    sample(engine, 0.7, 0)
    frame(engine, [], 1501)
    expect(engine.getStateCount()).toBe(0)
  })

  it('treats a reappearance under a different ID as a new person', () => {
    const engine = new LineCrossingEngine()
    establishSide(engine, 0.7, 1)
    sample(engine, 0.3, 400, { trackingId: 2 })
    sample(engine, 0.3, 650, { trackingId: 2 })
    expect(sample(engine, 0.3, 900, { trackingId: 2 })).toEqual([])
  })
})

describe('timestamps, resolution changes, and invalid input', () => {
  it('supports uneven timestamp intervals and interpolates crossedAt', () => {
    const engine = new LineCrossingEngine()
    sample(engine, 0.7, 0)
    sample(engine, 0.7, 270)
    sample(engine, 0.3, 421)
    const events = sample(engine, 0.3, 700)

    expect(events[0]?.crossedAt).toBeCloseTo(345.5)
  })

  it('ignores duplicate and older frame timestamps', () => {
    const engine = new LineCrossingEngine()
    sample(engine, 0.7, 100)
    expect(sample(engine, 0.3, 100)).toEqual([])
    expect(sample(engine, 0.3, 99)).toEqual([])
    expect(engine.getDebugSnapshot().tracks[0]?.currentSide).toBe('SIDE_A')
  })

  it.each([
    ['640x480', 640, 480],
    ['1920x1080', 1920, 1080],
    ['portrait', 1080, 1920],
  ])('uses resolution-independent ratios at %s', (_label, sourceWidth, sourceHeight) => {
    const engine = new LineCrossingEngine()
    const run = (y: number, timestamp: number) =>
      sample(engine, y, timestamp, { sourceWidth, sourceHeight })

    run(0.7, 0)
    run(0.7, 250)
    run(0.3, 400)
    expect(run(0.3, 650)).toHaveLength(1)
  })

  it('resets all tracking state when source resolution changes', () => {
    const engine = new LineCrossingEngine()
    establishSide(engine, 0.7)
    sample(engine, 0.3, 400, { sourceWidth: 1920, sourceHeight: 1080 })
    expect(sample(engine, 0.3, 650, { sourceWidth: 1920, sourceHeight: 1080 })).toEqual([])
  })

  it.each([
    [
      'coincident line points',
      { id: 'bad', p1: { x: 0.5, y: 0.5 }, p2: { x: 0.5, y: 0.5 } },
      WIDTH,
      HEIGHT,
    ],
    ['zero width', FIXED_PHASE_3_LINE, 0, HEIGHT],
    ['negative height', FIXED_PHASE_3_LINE, WIDTH, -1],
    [
      'NaN line coordinate',
      { id: 'bad', p1: { x: Number.NaN, y: 0 }, p2: { x: 1, y: 1 } },
      WIDTH,
      HEIGHT,
    ],
  ] as const)('rejects %s safely', (_label, line, sourceWidth, sourceHeight) => {
    const engine = new LineCrossingEngine()
    expect(frame(engine, [], 0, { line, sourceWidth, sourceHeight })).toEqual([])
  })

  it('ignores NaN and Infinity representative points', () => {
    const engine = new LineCrossingEngine()
    const events = frame(
      engine,
      [
        { trackingId: 1, representativePoint: { x: Number.NaN, y: 1 }, timestamp: 0 },
        { trackingId: 2, representativePoint: { x: 1, y: Number.POSITIVE_INFINITY }, timestamp: 0 },
      ],
      0,
    )
    expect(events).toEqual([])
    expect(engine.getStateCount()).toBe(0)
  })
})
