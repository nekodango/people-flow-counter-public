// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { MeasurementQrCollection } from '@/domain/measurementQrCollection'
import { decodeMeasurementQr, encodeMeasurementQr, maxQrScans } from '@/domain/measurementQrCodec'
import { aggregateMeasurementIntervals } from '@/domain/measurementIntervalAggregation'
import { qrHistory } from '@/presentation/measurementQrFixture'

describe('incremental QR reception', () => {
  it.each([
    [1, 1],
    [4, 3],
  ])('restores %i hours in reverse order with duplicates', async (hours, count) => {
    const detail = qrHistory(hours!)
    const frames = await encodeMeasurementQr(detail, 1)
    expect(frames).toHaveLength(count!)
    const batch = new MeasurementQrCollection()
    for (const frame of [...frames].reverse()) {
      expect(batch.add(frame)).toBe('added')
      expect(batch.add(frame)).toBe('duplicate')
    }
    expect(batch.count).toBe(count)
    expect(batch.missing).toEqual([])
    expect(await decodeMeasurementQr(batch.values())).toStrictEqual({
      ...aggregateMeasurementIntervals(detail, 1),
      formatVersion: 1,
    })
  })
  it('keeps the current transfer through invalid, conflicting and unrelated scans', async () => {
    const [first] = await encodeMeasurementQr(qrHistory(4), 1)
    const [other] = await encodeMeasurementQr(qrHistory(4), 5)
    const batch = new MeasurementQrCollection()
    batch.add(first!)
    expect(batch.add(other!)).toBe('mixed')
    expect(batch.add(first!.slice(0, 80) + '0'.repeat(890))).toBe('conflict')
    expect(() => batch.add('https://example.org')).toThrow(/Invalid QR frame/)
    expect(() => batch.add(first! + ' ')).toThrow(/Invalid QR frame/)
    expect(batch.missing).toEqual([2, 3])
    expect([...batch.values()]).toEqual([first])
    await expect(decodeMeasurementQr(batch.values())).rejects.toThrow(/Missing/)
  })
  it('bounds changed scan attempts per collection without clearing progress', () => {
    const batch = new MeasurementQrCollection()
    const raw = 'PFC1:' + '0'.repeat(64) + ':0002:0002:00'
    batch.add(raw)
    for (let i = 1; i < maxQrScans; i++) batch.add(raw)
    expect(batch.add(raw)).toBe('limit')
    expect(batch.missing).toEqual([1])
  })
  it('rejects a changed digest even when collection is complete', async () => {
    const [frame] = await encodeMeasurementQr(qrHistory(1), 1)
    const batch = new MeasurementQrCollection()
    batch.add('PFC1:' + '0'.repeat(64) + frame!.slice(69))
    await expect(decodeMeasurementQr(batch.values())).rejects.toThrow(/SHA-256/)
  })
})
