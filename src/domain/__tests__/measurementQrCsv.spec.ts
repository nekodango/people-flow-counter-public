// @vitest-environment node
import { createHash } from 'node:crypto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { aggregateMeasurementIntervals } from '@/domain/measurementIntervalAggregation'
import {
  prepareQrCsv,
  qrSessionKey,
  type QrCsvFormat,
  type QrCsvLimits,
} from '@/domain/measurementQrCsv'
import { restoreQrImport } from '@/domain/measurementQrImport'
import {
  deviceQrHistory,
  qrHistory,
  type DeviceFixtureHours,
} from '@/presentation/measurementQrFixture'
import type { MeasurementIntervalMinutes } from '@/types/measurementIntervalAggregation'
import type { MeasurementQrTransferV1 as Transfer } from '@/types/measurementQr'
import type { QrImportHeader } from '@/types/measurementQrImport'

const headerLines = {
  sessions:
    'csv_version,record_no,session_key,revision,interval_minutes,time_zone,status,end_reason,started_at_utc,ended_at_utc,checkpoint_at_utc,qr_version,interval_count,session_in,session_out,session_total,measured_ms,observed_ms',
  intervals:
    'csv_version,record_no,session_key,revision,interval_minutes,time_zone,status,end_reason,started_at_utc,ended_at_utc,checkpoint_at_utc,qr_version,interval_no,local_date,local_hour,local_start,utc_offset,start_utc,end_utc,in_count,out_count,total_count,measured_ms,observed_ms',
}
const fixtureKey = 'sid_b08ff2b51248a914c7e2b43d2bcfa2ff2e9219f114d4dd5af556ea4d45a76994'

function fixture(hours: DeviceFixtureHours, width: MeasurementIntervalMinutes): Transfer {
  return { ...aggregateMeasurementIntervals(deviceQrHistory(hours), width), formatVersion: 1 }
}

function sample(seconds = 1, start = '2026-12-08T14:00:00Z', zone = 'UTC'): Transfer {
  return {
    ...aggregateMeasurementIntervals(qrHistory(seconds / 3600, start, zone), 60),
    formatVersion: 1,
  }
}

function header({ intervals, ...fields }: Transfer, index = 0): QrImportHeader {
  return {
    ...fields,
    intervalCount: intervals.length,
    originKind: 'qr-import',
    recordSchemaVersion: 1,
    receivedAt: 100,
    savedAt: 200,
    entryId: '12345678-1234-4000-8000-' + String(index).padStart(12, '0'),
  }
}

async function readBack(format: QrCsvFormat, transfers: Transfer[], limits?: QrCsvLimits) {
  const writer = await prepareQrCsv(format, transfers.map(header), limits)
  for (const { header: h } of writer.records) {
    const { intervals } = transfers.find((t) => t.sessionId === h.sessionId)!
    const saved = restoreQrImport(h.sessionId, h, {
      entryId: h.entryId,
      sessionId: h.sessionId,
      recordSchemaVersion: 1,
      intervals,
    })!
    writer.append(saved.transfer)
  }
  const result = writer.finish()
  const bytes = Buffer.concat(result.chunks)
  const text = bytes.toString('utf8')
  expect(bytes.length).toBe(result.bytes)
  expect(text.startsWith('\uFEFF' + headerLines[format] + '\r\n')).toBe(true)
  expect(text.endsWith('\r\n')).toBe(true)
  // The v1 column allowlist cannot produce quotes, delimiters or newlines inside cells.
  expect(text.slice(1).replace(/\r\n/g, '')).not.toMatch(/[\uFEFF"\r\n]/)
  const lines = text.slice(1, -2).split('\r\n')
  const names = lines.shift()!.split(',')
  const data = lines.map((line) => {
    const cells = line.split(',')
    expect(cells.length).toBe(names.length)
    return Object.fromEntries(names.map((name, i) => [name, cells[i]!]))
  })
  expect(data.length).toBe(result.rows)
  return { ...result, data, text, sha: createHash('sha256').update(bytes).digest('hex') }
}

function totals(rows: Record<string, string>[]) {
  return ['in_count', 'out_count', 'total_count', 'measured_ms', 'observed_ms'].map((name) =>
    rows.reduce((sum, row) => sum + Number(row[name]), 0),
  )
}

// Fixed independently of the formatter in docs/testing/phase-d-6-real-device-validation-2026-12.md.
const expected = [
  { hours: 1, counts: [61, 13, 5, 2], sums: [638, 543, 1181, 3600000, 2060352] },
  { hours: 4, counts: [241, 49, 17, 5], sums: [2405, 1968, 4373, 14400000, 7514550] },
  { hours: 8, counts: [481, 97, 33, 9], sums: [4919, 3908, 8827, 28800000, 14881838] },
  { hours: 24, counts: [1441, 289, 97, 25], sums: [14359, 11531, 25890, 86400000, 43283687] },
] as const

describe.each(expected)('$hours hours', ({ hours, counts, sums }) => {
  const widths = [1, 5, 15, 60] as const
  it.each(widths)('reads back both formats at %i min', async (width) => {
    const input = fixture(hours, width)
    const original = structuredClone(input)
    const count = counts[widths.indexOf(width)]
    const summary = await readBack('sessions', [input])
    expect(summary.rows).toBe(1)
    expect(summary.data[0]).toMatchObject({
      csv_version: 'pfc-qr-sessions-v1',
      interval_count: String(count),
      session_in: String(sums[0]),
      session_out: String(sums[1]),
      session_total: String(sums[2]),
      measured_ms: String(sums[3]),
      observed_ms: String(sums[4]),
    })
    const { data } = await readBack('intervals', [input])
    expect(data.length).toBe(count)
    expect(totals(data)).toEqual(sums)
    let cursor = input.startedAt
    for (const [i, row] of data.entries()) {
      expect(row.csv_version).toBe('pfc-qr-intervals-v1')
      expect(row.record_no).toBe('1')
      expect(row.interval_no).toBe(String(i + 1))
      expect(row.interval_minutes).toBe(String(width))
      expect(row.session_key).toBe(summary.data[0]!.session_key)
      expect(row.start_utc).toBe(new Date(cursor).toISOString())
      cursor += Number(row.measured_ms)
      expect(row.end_utc).toBe(new Date(cursor).toISOString())
      expect(Number(row.total_count)).toBe(Number(row.in_count) + Number(row.out_count))
      expect(Number(row.observed_ms)).toBeLessThanOrEqual(Number(row.measured_ms))
    }
    expect(cursor).toBe(input.checkpointAt)
    expect(input).toStrictEqual(original)
  })
})

it('matches both D-7-1 files, including partial minutes, local midnight and selection order', async () => {
  const a = fixture(4, 1)
  const b = fixture(24, 15)
  const s = await readBack('sessions', [b, a])
  const i = await readBack('intervals', [b, a])
  expect([s.rows, s.bytes, s.sha]).toEqual([
    2,
    711,
    'b6230087cc2bb459b3620c4e5fd87936f96adb32298a6aed5a655433698b0fe9',
  ])
  expect([i.rows, i.bytes, i.sha]).toEqual([
    338,
    108877,
    'afc1b7b2df704ab6e62d7c9688e8a690b90e0fb02b2dba2c2f19639f9227e36d',
  ])
  expect((await readBack('sessions', [a, b])).text).toBe(s.text)
  expect((await readBack('intervals', [a, b])).text).toBe(i.text)
  expect(s.data.map((r) => [r.record_no, r.interval_count, r.session_total])).toEqual([
    ['1', '241', '4373'],
    ['2', '97', '25890'],
  ])
  expect(totals(i.data.filter((r) => r.record_no === '1'))).toEqual(expected[1].sums)
  expect(totals(i.data.filter((r) => r.record_no === '2'))).toEqual(expected[3].sums)
  expect(i.data[0]).toMatchObject({
    session_key: fixtureKey,
    local_date: '2026-12-08',
    local_hour: '23',
    measured_ms: '47655',
  })
  expect(i.data[23]).toMatchObject({ local_date: '2026-12-09', local_hour: '0' })
  expect(i.data[240]!.measured_ms).toBe('12345')
  expect((await readBack('sessions', [b])).data[0]).toMatchObject({
    record_no: '1',
    session_key: s.data[1]!.session_key,
  })
})

it('keeps two distinct IDs with identical times and counts, breaking ties by the full key', async () => {
  const a = { ...sample(), sessionId: 'a' }
  const b = { ...a, sessionId: 'b' }
  const first = { ...sample(1, '2026-12-08T13:59:59Z'), sessionId: 'first' }
  const keys = [await qrSessionKey('a'), await qrSessionKey('b')].sort()
  const { data } = await readBack('sessions', [b, first, a])
  expect(data.map((r) => r.session_key)).toEqual([await qrSessionKey('first'), ...keys])
  expect(data[1]!.session_total).toBe(data[2]!.session_total)
})

it('rejects a repeated ID even across different revisions and resolutions', async () => {
  const a = fixture(4, 1)
  for (const b of [a, { ...a, revision: 4 }, fixture(4, 15)]) {
    await expect(prepareQrCsv('sessions', [header(a), header(b)])).rejects.toMatchObject({
      code: 'duplicate-session',
    })
  }
})

it('reserves numbers for empty results and distinguishes two kinds of empty output', async () => {
  const zero = sample(0)
  const second = { ...sample(), sessionId: 'second' }
  const s = await readBack('sessions', [second, zero])
  expect(s.data[0]).toMatchObject({
    record_no: '1',
    interval_count: '0',
    session_total: '0',
    measured_ms: '0',
    observed_ms: '0',
  })
  const i = await readBack('intervals', [second, zero])
  expect(i.zeroIntervalRecords).toEqual([1])
  expect(i.data.map((r) => r.record_no)).toEqual(['2'])
  await expect(readBack('intervals', [zero])).rejects.toMatchObject({ code: 'no-intervals' })
  await expect(readBack('intervals', [])).rejects.toMatchObject({ code: 'empty-selection' })
})

it.each([
  ['completed', 'user-finish'],
  ['completed', 'source-ended'],
  ['interrupted', 'page-hidden'],
  ['interrupted', 'source-lost'],
  ['interrupted', 'inference-failed'],
  ['interrupted', 'unexpected-close'],
] as const)('preserves %s / %s', async (status, endReason) => {
  const a = sample()
  const endedAt = endReason === 'unexpected-close' ? null : a.checkpointAt
  const input = { ...a, status, endReason, endedAt }
  for (const format of ['sessions', 'intervals'] as const) {
    const { data } = await readBack(format, [input])
    expect(data[0]).toMatchObject({
      status,
      end_reason: endReason,
      checkpoint_at_utc: '2026-12-08T14:00:01.000Z',
      ended_at_utc: endedAt === null ? '' : '2026-12-08T14:00:01.000Z',
    })
  }
})

it.each([
  ['America/New_York', '2024-03-10T06:59:00Z', ['01:00 UTC-05:00', '03:00 UTC-04:00']],
  ['America/New_York', '2024-11-03T05:59:00Z', ['01:00 UTC-04:00', '01:00 UTC-05:00']],
  ['Asia/Kathmandu', '2026-06-01T12:14:00Z', ['17:00 UTC+05:45', '18:00 UTC+05:45']],
  ['Australia/Lord_Howe', '2024-04-06T14:59:00Z', ['01:00 UTC+11:00', '01:00 UTC+10:30']],
  ['Africa/Monrovia', '1972-01-07T00:44:00Z', ['23:00 UTC-00:44:30', '00:00 UTC+00:00']],
] as const)('retains original local slots in %s from %s', async (zone, start, labels) => {
  const { data } = await readBack('intervals', [sample(120, start, zone)])
  expect(data.map((r) => r.local_start!.slice(-5) + ' ' + r.utc_offset)).toEqual(labels)
  expect(data[0]!.end_utc).toBe(data[1]!.start_utc)
})

it('uses exact JSON strings for keys and never emits raw IDs or storage metadata', async () => {
  const ids = [
    ' a ',
    'a',
    'A',
    'é',
    'e\u0301',
    '\ud800',
    '\ufffd',
    '=1,",\r\n日本語',
    '\t@x\u0000',
    '＋2',
    '－4',
    '＠test',
    '＝1',
    '+2',
    '-3',
    '@x',
  ]
  const reference = (await readBack('sessions', [sample()])).text.replace(fixtureKey, '')
  const keys = new Set<string>()
  for (const sessionId of ids) {
    const key = 'sid_' + createHash('sha256').update(JSON.stringify(sessionId)).digest('hex')
    expect(await qrSessionKey(sessionId)).toBe(key)
    keys.add(key)
    const a = { ...sample(), sessionId }
    const { data, text } = await readBack('sessions', [a])
    expect(data[0]!.session_key).toBe(key)
    expect(text.replace(key, '')).toBe(reference)
    expect(text).not.toContain(header(a).entryId)
  }
  expect(keys.size).toBe(ids.length)
})

afterEach(() => vi.unstubAllGlobals())

it('fails closed for missing or rejecting crypto and for a full-key collision', async () => {
  vi.stubGlobal('crypto', undefined)
  await expect(qrSessionKey('private-id')).rejects.toMatchObject({ code: 'hash-unavailable' })
  vi.stubGlobal('crypto', {
    subtle: {
      digest: async () => {
        throw new Error('private-id')
      },
    },
  })
  await expect(qrSessionKey('private-id')).rejects.toThrow(/^hash-unavailable$/)
  vi.stubGlobal('crypto', { subtle: { digest: async () => new ArrayBuffer(32) } })
  await expect(
    prepareQrCsv('sessions', [header(sample()), { ...header(sample()), sessionId: 'second' }]),
  ).rejects.toMatchObject({ code: 'key-collision' })
})

it('captures every selected header and limit before hashing, and freezes the sorted bindings', async () => {
  const a = sample()
  const b = { ...a, sessionId: 'second' }
  const headers = [{ ...header(a) }, { ...header(b) }]
  const limits = { maxRows: 2 }
  const pending = prepareQrCsv('sessions', headers, limits)
  headers[0]!.revision++
  headers[1]!.sessionId = 'replaced'
  headers.reverse()
  limits.maxRows = 0
  const writer = await pending
  expect(Object.isFrozen(writer.records)).toBe(true)
  for (const record of writer.records) {
    expect(Object.isFrozen(record)).toBe(true)
    expect(Object.isFrozen(record.header)).toBe(true)
    const input = record.header.sessionId === a.sessionId ? a : b
    expect(record.sessionKey).toBe(await qrSessionKey(input.sessionId))
    writer.append(input)
  }
  expect(writer.finish().rows).toBe(2)
})

it('refuses mismatches, extra or missing input and cannot publish partial output', async () => {
  const first = sample()
  const second = { ...sample(2), sessionId: 'second' }
  const headers = [header(first), header(second)]
  for (const mismatch of [
    first,
    { ...second, revision: 0 },
    { ...second, intervalMinutes: 1 as const },
  ]) {
    const writer = await prepareQrCsv('sessions', headers)
    writer.append(first)
    expect(() => writer.append(mismatch)).toThrow('selection-changed')
    expect(() => writer.append(second)).toThrow('closed')
    expect(() => writer.finish()).toThrow('closed')
  }
  const missing = await prepareQrCsv('sessions', headers)
  missing.append(first)
  expect(() => missing.finish()).toThrow('incomplete')
  const extra = await prepareQrCsv('intervals', [header(first)])
  extra.append(first)
  expect(() => extra.append(first)).toThrow('selection-changed')
  expect(() => extra.finish()).toThrow('closed')
})

it('revalidates both saved headers and details for either format', async () => {
  const a = sample()
  const row = a.intervals[0]!
  const h = header(a)
  for (const patch of [
    { formatVersion: 2 },
    { recordSchemaVersion: 2 },
    { intervalCount: 0 },
    { status: 'running' },
    { endReason: 'unexpected-close' },
    { revision: -1 },
    { totalOut: 2 ** 53 },
  ]) {
    await expect(prepareQrCsv('sessions', [{ ...h, ...patch } as QrImportHeader])).rejects.toThrow(
      DOMException,
    )
  }
  for (const timeZone of [
    'UTC\n',
    'Asia/Tokyo,',
    '\tUTC',
    ' UTC',
    '@UTC',
    'UTC"',
    '=UTC',
    '＋UTC',
    '＝UTC',
    '-01:00',
    'Not/AZone',
  ]) {
    await expect(prepareQrCsv('sessions', [{ ...h, timeZone }])).rejects.toThrow(DOMException)
  }
  for (const format of ['sessions', 'intervals'] as const) {
    for (const patch of [
      { intervals: undefined },
      { intervals: [] },
      { intervals: [row, row] },
      { formatVersion: 2 },
      { status: 'running' },
      { checkpointAt: a.checkpointAt + 1 },
      { totalOut: a.totalOut + 1 },
      ...[
        { observedMs: 1001 },
        { measuredMs: 0 },
        { in: -1 },
        { out: 1.5 },
        { localStart: '=now()' },
        { utcOffset: '+00:00\n' },
        { startUtcMs: row.startUtcMs - 1 },
        { endUtcMs: row.endUtcMs + 1 },
      ].map((change) => ({ intervals: [{ ...row, ...change }] })),
    ]) {
      const writer = await prepareQrCsv(format, [h])
      expect(() => writer.append({ ...a, ...patch } as Transfer)).toThrow(DOMException)
      expect(() => writer.finish()).toThrow('closed')
    }
    const count = await prepareQrCsv(format, [{ ...h, intervalCount: 2 }])
    expect(() => count.append(a)).toThrow('selection-changed')
  }
})

it('refuses extended years in UTC or local labels', async () => {
  const a = sample()
  const start = Date.parse('+010000-01-01T00:00:00.000Z')
  for (const [startedAt, localStart, utcOffset] of [
    [start, '10000-01-01T00:00', '+00:00'],
    [start - 3600000, '10000-01-01T00:00', '+01:00'],
  ] as const) {
    const end = startedAt + 1000
    const t = {
      ...a,
      startedAt,
      endedAt: end,
      checkpointAt: end,
      intervals: [
        { ...a.intervals[0]!, startUtcMs: startedAt, endUtcMs: end, localStart, utcOffset },
      ],
    }
    await expect(readBack('sessions', [t])).rejects.toThrow('invalid-data')
    await expect(readBack('intervals', [t])).rejects.toThrow('invalid-data')
  }
})

it.each([Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER - 1, 500000000000000, 499999999999999])(
  'sums before rounding at %i and flags long numeric cells',
  async (n) => {
    const a = sample()
    const out = n === Number.MAX_SAFE_INTEGER ? n - 1 : n
    const t = {
      ...a,
      totalIn: n,
      totalOut: out,
      intervals: [
        {
          ...a.intervals[0]!,
          in: n,
          out,
          observedMs: 0,
        },
      ],
    }
    const sum = n === Number.MAX_SAFE_INTEGER ? '18014398509481981' : String(BigInt(n) * 2n)
    for (const format of ['sessions', 'intervals'] as const) {
      const { data, hasLongIntegers } = await readBack(format, [t])
      expect(data[0]![format === 'sessions' ? 'session_total' : 'total_count']).toBe(sum)
      expect(data[0]!.observed_ms).toBe('0')
      expect(hasLongIntegers).toBe(sum.length >= 16)
    }
  },
)

it('counts BOM, header, CRLF and data during preparation and enforces inclusive caller limits', async () => {
  const a = fixture(4, 1)
  const b = fixture(24, 15)
  const headers = [header(a), header(b)]
  for (const delta of [0, 1]) {
    const writer = await prepareQrCsv('intervals', headers, {
      maxRecords: 2 + delta,
      maxRows: 338 + delta,
      maxBytes: 108877 + delta,
    })
    expect(writer.progress()).toMatchObject({
      rows: 0,
      bytes: Buffer.byteLength('\uFEFF' + headerLines.intervals + '\r\n'),
    })
    writer.append(a)
    expect(writer.progress()).toMatchObject({ rows: 241, bytes: 77229 })
    writer.append(b)
    expect(writer.finish()).toMatchObject({ rows: 338, bytes: 108877 })
    expect(() => writer.finish()).toThrow('closed')
  }
  await expect(prepareQrCsv('sessions', headers, { maxRecords: 1 })).rejects.toThrow('record-limit')
  await expect(prepareQrCsv('sessions', headers, { maxBytes: 0 })).rejects.toThrow('byte-limit')
  for (const options of [{ maxRows: -1 }, { maxBytes: 1.5 }, { maxRecords: NaN }]) {
    await expect(prepareQrCsv('intervals', headers, options)).rejects.toThrow('invalid-option')
  }
  for (const [limits, code] of [
    [{ maxRows: 337 }, 'row-limit'],
    [{ maxBytes: 108876 }, 'byte-limit'],
  ] as const) {
    const writer = await prepareQrCsv('intervals', headers, limits)
    writer.append(a)
    expect(() => writer.append(b)).toThrow(code)
    expect(() => writer.finish()).toThrow('closed')
  }
  await expect(readBack('intervals', [a], { maxRows: 240 })).rejects.toThrow('row-limit')
  expect((await readBack('sessions', [a], { maxRows: 1 })).rows).toBe(1)
})

it('retains the key across independent exports of new revisions and resolutions', async () => {
  const original = fixture(4, 1)
  const revised = { ...fixture(4, 15), revision: Number.MAX_SAFE_INTEGER }
  const summary = await readBack('sessions', [revised])
  expect(summary.hasLongIntegers).toBe(true)
  expect(summary.data[0]).toMatchObject({
    session_key: fixtureKey,
    revision: '9007199254740991',
    interval_minutes: '15',
  })
  expect((await readBack('intervals', [original])).data[0]!.session_key).toBe(fixtureKey)
})

it('uses the received offset even if the zone would give a different label locally', async () => {
  const received = { ...sample(), timeZone: 'Asia/Tokyo' }
  const { data } = await readBack('intervals', [received])
  expect(data[0]).toMatchObject({
    time_zone: 'Asia/Tokyo',
    local_start: '2026-12-08T14:00',
    utc_offset: 'UTC+00:00',
  })
})

it('does not retain a mutable transfer between append and finish', async () => {
  const input = structuredClone(sample())
  const before = structuredClone(input)
  const writer = await prepareQrCsv('intervals', [header(input)])
  writer.append(input)
  expect(input).toEqual(before)
  Object.assign(input.intervals[0]!, { in: 100, localStart: '=edited' })
  const text = Buffer.concat(writer.finish().chunks).toString('utf8')
  expect(text).toBe((await readBack('intervals', [before])).text)
})

// Aligned one-minute intervals starting at 09:00 in Tokyo on December 9.
function minuteTransfer(sessionId: string, counts: [number, number][]): Transfer {
  const startedAt = Date.parse('2026-12-09T00:00:00Z')
  const endedAt = startedAt + counts.length * 60_000
  return {
    sessionId,
    startedAt,
    endedAt,
    checkpointAt: endedAt,
    timeZone: 'Asia/Tokyo',
    formatVersion: 1,
    revision: 3,
    status: 'completed',
    endReason: 'user-finish',
    intervalMinutes: 1,
    totalIn: counts.reduce((sum, [incoming]) => sum + incoming, 0),
    totalOut: counts.reduce((sum, [, outgoing]) => sum + outgoing, 0),
    intervals: counts.map(([incoming, outgoing], i) => ({
      startUtcMs: startedAt + i * 60_000,
      endUtcMs: startedAt + (i + 1) * 60_000,
      localStart: '2026-12-09T09:' + String(i).padStart(2, '0'),
      utcOffset: '+09:00',
      measuredMs: 60_000,
      observedMs: 60_000,
      in: incoming,
      out: outgoing,
    })),
  }
}

it('keeps the right minute counts per gate even with identical measurement totals', async () => {
  const a = minuteTransfer('test-gate-a', [
    [3, 0],
    [0, 2],
  ])
  const b = minuteTransfer('test-gate-b', [
    [0, 2],
    [3, 0],
  ])
  // SHA-256 of the quoted IDs, calculated independently with Python hashlib.
  const keyA = 'sid_9433ac78689412dbe92d992a91206dbf1c4e9f4b5f8d866b277f5a40994df124'
  const keyB = 'sid_7edaa41c7534a4b0b801987ab09c56317e5b32eb6f8e9ff8dc21df6ccd69a964'
  const summary = await readBack('sessions', [a, b])
  const detail = await readBack('intervals', [a, b])
  const reversedSummary = await readBack('sessions', [b, a])
  const reversedDetail = await readBack('intervals', [b, a])
  expect(Buffer.concat(reversedSummary.chunks)).toEqual(Buffer.concat(summary.chunks))
  expect(Buffer.concat(reversedDetail.chunks)).toEqual(Buffer.concat(detail.chunks))
  const totals = { session_in: '3', session_out: '2', session_total: '5' }
  expect(summary.data).toMatchObject([
    { record_no: '1', session_key: keyB, ...totals },
    { record_no: '2', session_key: keyA, ...totals },
  ])
  const first = '2026-12-09T00:00:00.000Z'
  const second = '2026-12-09T00:01:00.000Z'
  const aRows = [
    { session_key: keyA, start_utc: first, in_count: '3', out_count: '0' },
    { session_key: keyA, start_utc: second, in_count: '0', out_count: '2' },
  ]
  expect(detail.data).toMatchObject([
    { record_no: '1', session_key: keyB, start_utc: first, in_count: '0', out_count: '2' },
    { record_no: '1', session_key: keyB, start_utc: second, in_count: '3', out_count: '0' },
    ...aRows.map((row) => ({ ...row, record_no: '2' })),
  ])
  expect((await readBack('sessions', [a])).data).toMatchObject([
    { record_no: '1', session_key: keyA, ...totals },
  ])
  expect((await readBack('intervals', [a])).data).toMatchObject(
    aRows.map((row) => ({ ...row, record_no: '1' })),
  )
})

describe.each([
  ['sessions', 2],
  ['intervals', 1],
  ['intervals', 2],
] as const)('%s across %i measurement(s)', (format, records) => {
  it.each([
    [499_999_999_999_999, false],
    [500_000_000_000_000, true],
    [500_000_000_000_001, true],
  ] as const)('checks cumulative precision when the second row contributes %i', async (n, warn) => {
    const first: [number, number] = [500_000_000_000_000, 0]
    for (const second of [
      [n, 0],
      [0, n],
    ] as [number, number][]) {
      const inputs =
        records === 1
          ? [minuteTransfer('both', [first, second])]
          : [minuteTransfer('one', [first]), minuteTransfer('two', [second])]
      const writer = await prepareQrCsv(format, inputs.map(header))
      expect(writer.progress().hasLongIntegers).toBe(false)
      for (const { header: h, recordNo } of writer.records) {
        writer.append(inputs.find((t) => t.sessionId === h.sessionId)!)
        expect(writer.progress().hasLongIntegers).toBe(recordNo === records && warn)
      }
      expect(writer.progress()).toMatchObject({ rows: 2, hasLongIntegers: warn })
      expect(writer.finish().hasLongIntegers).toBe(warn)
    }
  })
})

it('ignores cumulative revisions and keeps a warning after later small rows', async () => {
  for (const format of ['sessions', 'intervals'] as const) {
    const inputs = [1, 2, 3, 4].map((seconds) => {
      const t = sample(seconds)
      const incoming = seconds === 4 ? 1 : 400_000_000_000_000
      return {
        ...t,
        sessionId: String(seconds),
        revision: 600_000_000_000_000,
        totalIn: incoming,
        totalOut: 0,
        intervals: [{ ...t.intervals[0]!, in: incoming, out: 0 }],
      }
    })
    const writer = await prepareQrCsv(format, inputs.map(header))
    for (const { header: h, recordNo } of writer.records) {
      const t = inputs.find((input) => input.sessionId === h.sessionId)!
      writer.append(t)
      expect(writer.progress().hasLongIntegers).toBe(recordNo >= 3)
    }
    expect(writer.finish().hasLongIntegers).toBe(true)
  }
})

it('rejects extra stored fields before restoring QR data', () => {
  const t = sample()
  const h = header(t)
  const details = {
    recordSchemaVersion: 1 as const,
    sessionId: t.sessionId,
    entryId: h.entryId,
    intervals: t.intervals,
  }
  const extraHeader = { ...h, extra: 'unexpected' }
  const extraDetails = { ...details, extra: 'unexpected' }
  const extraRow = { ...t.intervals[0]!, extra: 'unexpected' }
  expect(() => restoreQrImport(t.sessionId, extraHeader, details)).toThrow(
    'Unexpected header fields',
  )
  expect(() => restoreQrImport(t.sessionId, h, extraDetails)).toThrow('Inconsistent QR details')
  expect(() => restoreQrImport(t.sessionId, h, { ...details, intervals: [extraRow] })).toThrow(
    'Unexpected interval fields',
  )
})

it.each(['sessions', 'intervals'] as const)(
  'projects only allowed fields on direct %s append',
  async (format) => {
    const t = sample()
    const input = {
      ...t,
      note: '=extra,"\r\n',
      intervals: [{ ...t.intervals[0]!, location: '＋extra' }],
    }
    const writer = await prepareQrCsv(format, [header(t)])
    writer.append(input)
    const clean = await readBack(format, [t])
    expect(Buffer.concat(writer.finish().chunks)).toEqual(Buffer.concat(clean.chunks))
  },
)
