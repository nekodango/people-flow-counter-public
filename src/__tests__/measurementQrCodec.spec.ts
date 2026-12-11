// @vitest-environment node
import { createHash } from 'node:crypto'
import { gzipSync } from 'node:zlib'
import { describe, expect, it, vi } from 'vitest'
import { decodeBase45, encodeBase45 } from '@/domain/base45'
import { aggregateMeasurementIntervals } from '@/domain/measurementIntervalAggregation'
import { decodeMeasurementQr, encodeMeasurementQr } from '@/domain/measurementQrCodec'
import { packMeasurementQr, unpackMeasurementQr } from '@/domain/measurementQrPayload'
import type { MeasurementIntervalMinutes } from '@/types/measurementIntervalAggregation'
import { deviceFixtureHours, deviceQrHistory, qrHistory } from '@/presentation/measurementQrFixture'

// Construct v1 wire data independently of the production packer, including a
// matching digest so negative cases reach the gzip, UTF-8 and payload validators.
function framesFor(bytes: Uint8Array) {
  const digest = createHash('sha256').update(bytes).digest('hex').toUpperCase()
  const count = Math.ceil(bytes.length / 593)
  return Array.from({ length: count }, (_, i) => {
    const header = `PFC1:${digest}:${String(i + 1).padStart(4, '0')}:${String(count).padStart(4, '0')}:`
    return header + encodeBase45(bytes.subarray(i * 593, (i + 1) * 593))
  })
}

describe('measurement QR v1', () => {
  it('retains the original four-hour fixture and gives each duration its own session', () => {
    expect(deviceQrHistory(4)).toStrictEqual(qrHistory(4))
    const ids = deviceFixtureHours.map((hours) => {
      const { session, minutes } = deviceQrHistory(hours)
      expect(minutes.every((row) => row.sessionId === session.sessionId)).toBe(true)
      return session.sessionId
    })
    expect(new Set(ids).size).toBe(4)
  })

  describe.each([
    [1, 638, 543, 2_060_352],
    [4, 2_405, 1_968, 7_514_550],
    [8, 4_919, 3_908, 14_881_838],
    [24, 14_359, 11_531, 43_283_687],
  ] as const)('%i hours', (hours, totalIn, totalOut, observedMs) => {
    it.each([1, 5, 15, 60] as const)('recovers all fields and totals at %i minutes', async (n) => {
      const detail = deviceQrHistory(hours)
      const saved = structuredClone(detail)
      Object.freeze(detail.session)
      detail.minutes.forEach(Object.freeze)
      Object.freeze(detail.minutes)
      Object.freeze(detail)
      const expected = aggregateMeasurementIntervals(detail, n)
      const aggregateSnapshot = structuredClone(expected)
      packMeasurementQr(expected)
      const frames = await encodeMeasurementQr(detail, n)
      const received = await decodeMeasurementQr(frames)
      expect(received).toStrictEqual({ ...aggregateSnapshot, formatVersion: 1 })
      expect(received).toMatchObject({ revision: 3, intervalMinutes: n, totalIn, totalOut })
      expect(received.intervals).toHaveLength((hours * 60) / n + 1)
      expect(received.intervals.reduce((ms, row) => ms + row.observedMs, 0)).toBe(observedMs)
      expect(received.intervals.reduce((ms, row) => ms + row.measuredMs, 0)).toBe(hours * 3_600_000)
      for (const field of ['in', 'out', 'measuredMs', 'observedMs'] as const) {
        expect(received.intervals.reduce((sum, row) => sum + row[field], 0)).toBe(
          saved.minutes.reduce((sum, row) => sum + row[field], 0),
        )
      }
      expect(expected).toStrictEqual(aggregateSnapshot)
      expect(detail).toStrictEqual(saved)
      for (const frame of frames) {
        expect(frame).toMatch(/^[0-9A-Z $%*+./:-]+$/)
        expect(frame.length).toBeLessThanOrEqual(970)
      }
      expect(frames.slice(0, -1).every((frame) => frame.length === 970)).toBe(true)
    })
  })

  it.each([
    [
      'Asia/Tokyo',
      '2026-06-01T14:59:30.123Z',
      ['2026-06-01T23:00', '+09:00'],
      ['2026-06-02T00:00', '+09:00'],
    ],
    [
      'America/New_York',
      '2024-03-10T06:59:30.123Z',
      ['2024-03-10T01:00', '-05:00'],
      ['2024-03-10T03:00', '-04:00'],
    ],
    [
      'America/New_York',
      '2024-11-03T05:59:30.123Z',
      ['2024-11-03T01:00', '-04:00'],
      ['2024-11-03T01:00', '-05:00'],
    ],
    [
      'Australia/Lord_Howe',
      '2024-04-06T14:59:30.123Z',
      ['2024-04-07T01:00', '+11:00'],
      ['2024-04-07T01:00', '+10:30'],
    ],
    [
      'Australia/Adelaide',
      '2026-06-01T12:29:30.123Z',
      ['2026-06-01T21:00', '+09:30'],
      ['2026-06-01T22:00', '+09:30'],
    ],
    [
      'Asia/Kathmandu',
      '2026-06-01T12:14:30.123Z',
      ['2026-06-01T17:00', '+05:45'],
      ['2026-06-01T18:00', '+05:45'],
    ],
    [
      'Africa/Monrovia',
      '1972-01-07T00:44:45.123Z',
      ['1972-01-06T23:00', '-00:44:30'],
      ['1972-01-07T00:00', '+00:00'],
    ],
  ] as const)(
    'retains source labels, offsets and partial UTC ranges in %s at %s',
    async (zone, start, before, after) => {
      const detail = qrHistory(2 / 60, start, zone)
      const decoded = await decodeMeasurementQr(await encodeMeasurementQr(detail, 60))
      expect(decoded).toStrictEqual({
        ...aggregateMeasurementIntervals(detail, 60),
        formatVersion: 1,
      })
      expect(decoded.intervals.map((r) => [r.localStart, r.utcOffset])).toEqual([before, after])
    },
  )

  it.each([
    'source-ended',
    'user-finish',
    'unexpected-close',
    'page-hidden',
    'source-lost',
    'inference-failed',
  ] as const)(
    'retains %s, checkpoint, and a nullable end even with no intervals',
    async (endReason) => {
      const detail = qrHistory(0)
      const status =
        endReason === 'source-ended' || endReason === 'user-finish' ? 'completed' : 'interrupted'
      const endedAt = endReason === 'unexpected-close' ? null : detail.session.checkpointAt
      const session = { ...detail.session, endReason, status, endedAt } as const
      const frames = await encodeMeasurementQr({ ...detail, session }, 15)
      expect(frames).toHaveLength(1)
      expect(await decodeMeasurementQr(frames)).toStrictEqual({
        ...aggregateMeasurementIntervals({ ...detail, session }, 15),
        formatVersion: 1,
      })
    },
  )

  it('restores the largest safe count and revision without rounding', async () => {
    const detail = qrHistory(1 / 3600)
    const session = {
      ...detail.session,
      totalIn: Number.MAX_SAFE_INTEGER,
      revision: Number.MAX_SAFE_INTEGER,
    }
    const minutes = [{ ...detail.minutes[0]!, in: session.totalIn, observedMs: 0 }]
    const data = { session, minutes }
    expect(await decodeMeasurementQr(await encodeMeasurementQr(data, 1))).toStrictEqual({
      ...aggregateMeasurementIntervals(data, 1),
      formatVersion: 1,
    })
  })

  it('keeps one session identity across granularities, revisions and re-scans', async () => {
    const detail = qrHistory(1)
    const changed = {
      ...detail,
      session: { ...detail.session, revision: detail.session.revision + 1 },
    }
    const results = await Promise.all(
      [
        encodeMeasurementQr(detail, 1),
        encodeMeasurementQr(detail, 60),
        encodeMeasurementQr(changed, 1),
      ].map(async (frames) => decodeMeasurementQr(await frames)),
    )
    expect(new Set(results.map((r) => r.sessionId))).toEqual(new Set([detail.session.sessionId]))
    expect(results.map((r) => [r.revision, r.intervalMinutes])).toEqual([
      [3, 1],
      [3, 60],
      [4, 1],
    ])
  })

  it('collects reordered frames, ignores exact repeats, and detects missing, mixed or modified frames', async () => {
    const detail = qrHistory(8)
    const frames = await encodeMeasurementQr(detail, 1)
    expect(frames.length).toBeGreaterThan(2)
    const reversed = [...frames].reverse()
    expect(await decodeMeasurementQr([...reversed, ...frames])).toStrictEqual({
      ...aggregateMeasurementIntervals(detail, 1),
      formatVersion: 1,
    })
    const first = frames[0]!
    const changedBytes = decodeBase45(first.slice(80))
    changedBytes[0] = changedBytes[0]! ^ 1
    const changed = first.slice(0, 80) + encodeBase45(changedBytes)
    await expect(decodeMeasurementQr([changed, ...frames.slice(1)])).rejects.toThrow(/SHA-256/)
    await expect(decodeMeasurementQr([first, changed, ...frames.slice(1)])).rejects.toThrow(
      /duplicate/,
    )
    for (const omitted of [0, 1, frames.length - 1]) {
      await expect(decodeMeasurementQr(frames.filter((_, i) => i !== omitted))).rejects.toThrow(
        /Missing/,
      )
    }
    await expect(
      decodeMeasurementQr([...frames, (await encodeMeasurementQr(detail, 5))[0]!]),
    ).rejects.toThrow(/Mismatched/)
    await expect(
      decodeMeasurementQr([first, first.slice(0, 75) + '9999' + first.slice(79)]),
    ).rejects.toThrow(/Mismatched/)
    // Relabel the first two chunks while retaining a complete sequence.
    await expect(
      decodeMeasurementQr([
        frames[1]!.slice(0, 80) + first.slice(80),
        first.slice(0, 80) + frames[1]!.slice(80),
        ...frames.slice(2),
      ]),
    ).rejects.toThrow(/SHA-256/)
  })

  it('rejects bad envelopes and lengths before decompression', async () => {
    const [frame] = await encodeMeasurementQr(qrHistory(0), 1)
    const header = frame!.slice(0, 80)
    for (const input of [
      [],
      [''],
      [frame!.replace('PFC1', 'PFC2')],
      [frame!.replace(':0001:', ':0000:')],
      [frame!.replace(':0001:', ':0002:')],
      [frame!.replace(':0001:0001:', ':0001:0002:')],
      [header],
      [header + '0'],
      [header + '%%%'],
      [header + 'a0'],
      [header + '0'.repeat(891)],
    ]) {
      await expect(decodeMeasurementQr(input)).rejects.toThrow(/QR|Base45/)
    }
  })

  it('rejects invalid gzip, UTF-8, JSON and oversized expanded data with a matching hash', async () => {
    for (const [bytes, name] of [
      [new Uint8Array([0, 1]), 'TypeError'],
      [gzipSync(Uint8Array.of(0xff)), 'TypeError'],
      [gzipSync('['), 'SyntaxError'],
    ] as const) {
      await expect(decodeMeasurementQr(framesFor(bytes))).rejects.toMatchObject({ name })
    }
    const large = gzipSync(' '.repeat(4 * 1024 * 1024) + '[]')
    await expect(decodeMeasurementQr(framesFor(large))).rejects.toThrow(/size limit/)
  })

  it('rejects unsupported export inputs before emitting frames', async () => {
    const detail = qrHistory(1)
    await expect(encodeMeasurementQr(detail, 30 as MeasurementIntervalMinutes)).rejects.toThrow(
      /intervalMinutes/,
    )
    await expect(encodeMeasurementQr({ ...detail, minutes: [] }, 5)).rejects.toThrow(/coverage/)
    const session = {
      ...detail.session,
      status: 'running',
      endReason: null,
      endedAt: null,
    } as const
    await expect(encodeMeasurementQr({ ...detail, session }, 5)).rejects.toThrow(/running/)
  })
})

// A known wire tuple for one full UTC minute at the Unix epoch.
const row = [60_000, 45_678, 2, 3, '+00:00']
const payload = [
  1,
  'session',
  3,
  1,
  'UTC',
  0,
  60_000,
  60_000,
  'completed',
  'user-finish',
  2,
  3,
  [row],
]

describe('QR receive limits', () => {
  it('accepts exactly 4 MiB of UTF-8 and rejects one additional output byte', async () => {
    const wire = JSON.stringify(payload).replace('session', '計測')
    const padding = 4 * 1024 * 1024 - new TextEncoder().encode(wire).length
    const json = wire + ' '.repeat(padding)
    expect((await decodeMeasurementQr(framesFor(gzipSync(json)))).sessionId).toBe('計測')
    await expect(decodeMeasurementQr(framesFor(gzipSync(json + ' ')))).rejects.toThrow(/size limit/)
  })

  it('rejects an inconsistent gzip ISIZE even with a matching transfer digest', async () => {
    const gzip = gzipSync(JSON.stringify(payload))
    gzip.writeUInt32LE(1, gzip.length - 4)
    await expect(decodeMeasurementQr(framesFor(gzip))).rejects.toMatchObject({ name: 'TypeError' })
  })

  it('feeds bounded writes and stops on actual output before the inflater finishes', async () => {
    // A controlled transform lets us observe backpressure/cancellation without a large gzip.
    const writes: number[] = []
    let flushed = false
    const block = new Uint8Array(1024 * 1024)
    class TestInflater extends TransformStream<Uint8Array, Uint8Array> {
      constructor() {
        super({
          transform(chunk, controller) {
            writes.push(chunk.byteLength)
            controller.enqueue(block)
          },
          flush() {
            flushed = true
          },
        })
      }
    }
    vi.stubGlobal('DecompressionStream', TestInflater)
    try {
      const length = 32 * 1024
      await expect(decodeMeasurementQr(framesFor(new Uint8Array(length)))).rejects.toThrow(
        /size limit/,
      )
      expect(writes.length).toBeGreaterThanOrEqual(5)
      expect(Math.max(...writes)).toBeLessThanOrEqual(1024)
      expect(writes.reduce((a, b) => a + b, 0)).toBeLessThan(length)
      expect(flushed).toBe(false)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('bounds a batch of repeated scans', async () => {
    const [frame] = framesFor(gzipSync(JSON.stringify(payload)))
    await expect(decodeMeasurementQr(Array<string>(19999).fill(frame!))).rejects.toThrow(
      /Too many QR frame scans/,
    )
  })

  it.each([
    ['header width', JSON.stringify([...payload, 0])],
    ['row width', JSON.stringify([...payload.slice(0, 12), [[...row, 0]]])],
    ['array depth', JSON.stringify([...payload.slice(0, 12), [[[0]]]])],
    [
      'row count',
      JSON.stringify([
        ...payload.slice(0, 12),
        Array<number>(Math.floor((4 * 1024 * 1024) / 19) + 1).fill(0),
      ]),
    ],
  ])('checks %s before JSON.parse constructs the arrays', (_label, json) => {
    const parse = vi.spyOn(JSON, 'parse')
    try {
      expect(() => unpackMeasurementQr(json)).toThrow(/array length|array depth/)
      expect(parse).not.toHaveBeenCalled()
    } finally {
      parse.mockRestore()
    }
  })

  it('preserves JSON punctuation, backslashes and quotes inside session IDs', async () => {
    const sessionId = '測定}[[[,"\\"],{'
    const input = [...payload]
    input[1] = sessionId
    expect((await decodeMeasurementQr(framesFor(gzipSync(JSON.stringify(input))))).sessionId).toBe(
      sessionId,
    )
  })
})

describe('QR wire validation', () => {
  it('accepts a payload constructed without the production encoder', async () => {
    expect(await decodeMeasurementQr(framesFor(gzipSync(JSON.stringify(payload))))).toStrictEqual({
      formatVersion: 1,
      sessionId: 'session',
      revision: 3,
      intervalMinutes: 1,
      timeZone: 'UTC',
      startedAt: 0,
      endedAt: 60_000,
      checkpointAt: 60_000,
      status: 'completed',
      endReason: 'user-finish',
      totalIn: 2,
      totalOut: 3,
      intervals: [
        {
          startUtcMs: 0,
          endUtcMs: 60_000,
          localStart: '1970-01-01T00:00',
          utcOffset: '+00:00',
          in: 2,
          out: 3,
          measuredMs: 60_000,
          observedMs: 45_678,
        },
      ],
    })
  })

  it.each([
    [0, 2],
    [1, ' '],
    [2, -1],
    [3, 10],
    [4, 'Mars/Olympus'],
    [5, 0.25],
    [5, Number.MAX_SAFE_INTEGER],
    [6, null],
    [6, '60000'],
    [7, -1],
    [8, 'running'],
    [9, 'unexpected-close'],
    [10, 3],
    [11, 2],
    [12, {}],
    [12, []],
    [12, [[0, 0, 0, 0, '+00:00']]],
    [12, [[60000, 60001, 2, 3, '+00:00']]],
    [12, [[60000, 0, -1, 3, '+00:00']]],
    [12, [[60000, 0, 2, 3, '+24:00']]],
    [12, [[60000, 0, 2, 3, '+05:60']]],
    [12, [[60000, 0, 2, 3, 0]]],
    [12, [[...row, 'extra']]],
    [
      12,
      [
        [30000, 0, 2, 3, '+00:00'],
        [30000, 0, 0, 0, '+00:00'],
      ],
    ],
  ] as const)('rejects invalid tuple field %i (%j)', async (i, value) => {
    const invalid: unknown[] = [...payload]
    invalid[i] = value
    await expect(decodeMeasurementQr(framesFor(gzipSync(JSON.stringify(invalid))))).rejects.toThrow(
      /Invalid|sessionId/,
    )
  })

  it('rejects intervals outside their nominal slot and duplicated slots', async () => {
    const twoMinutes = [...payload]
    twoMinutes[6] = twoMinutes[7] = 120_000
    twoMinutes[12] = [[120000, 0, 2, 3, '+00:00']]
    await expect(
      decodeMeasurementQr(framesFor(gzipSync(JSON.stringify(twoMinutes)))),
    ).rejects.toThrow(/crosses/)
    twoMinutes[3] = 5
    twoMinutes[12] = [
      [60000, 0, 2, 3, '+00:00'],
      [60000, 0, 0, 0, '+00:00'],
    ]
    await expect(
      decodeMeasurementQr(framesFor(gzipSync(JSON.stringify(twoMinutes)))),
    ).rejects.toThrow(/duplicate/)
  })
})

describe('RFC 9285 Base45', () => {
  it.each([
    ['AB', 'BB8'],
    ['Hello!!', '%69 VD92EX0'],
    ['base-45', 'UJCLQE7W581'],
    ['ietf!', 'QED8WEX0'],
  ])('matches the published %s vector', (plain, encoded) => {
    expect(encodeBase45(new TextEncoder().encode(plain))).toBe(encoded)
    expect(new TextDecoder().decode(decodeBase45(encoded))).toBe(plain)
  })

  it('preserves spaces and delimiters and rejects out-of-range groups', () => {
    for (const encoded of [' 0', ':0', '::0'])
      expect(encodeBase45(decodeBase45(encoded))).toBe(encoded)
    for (const invalid of ['0', '0000', '::', ':::', 'abc'])
      expect(() => decodeBase45(invalid)).toThrow(/Invalid Base45/)
  })
})
