import { decodeBase45, encodeBase45 } from '@/domain/base45'
import { aggregateMeasurementIntervals } from '@/domain/measurementIntervalAggregation'
import {
  maxQrJsonBytes,
  packMeasurementQr,
  unpackMeasurementQr,
} from '@/domain/measurementQrPayload'
import type { MeasurementHistoryDetail } from '@/types/measurementHistory'
import type { MeasurementIntervalMinutes } from '@/types/measurementIntervalAggregation'
import type { MeasurementQrTransferV1 } from '@/types/measurementQr'

// QR Model 2, Version 20-M, one alphanumeric segment, no ECI or Structured Append.
const maxFrameChars = 970
const headerChars = 80
const chunkBytes = Math.floor(((maxFrameChars - headerChars) * 2) / 3)
const maxFrames = 9999
// A batch can contain two complete passes over the largest transfer.
export const maxQrScans = 2 * maxFrames
const inflateInputBytes = 1024
const frameHeader = /^PFC1:([0-9A-F]{64}):(\d{4}):(\d{4}):/

async function digestHex(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase()
}

export async function encodeMeasurementQr(
  detail: MeasurementHistoryDetail,
  intervalMinutes: MeasurementIntervalMinutes,
): Promise<readonly string[]> {
  const json = packMeasurementQr(aggregateMeasurementIntervals(detail, intervalMinutes))
  const blob = new Blob([json])
  if (blob.size > maxQrJsonBytes) throw new RangeError('QR payload exceeds JSON size limit')
  const gzip = blob.stream().pipeThrough(new CompressionStream('gzip'))
  const bytes = new Uint8Array(await new Response(gzip).arrayBuffer())
  const count = Math.ceil(bytes.length / chunkBytes)
  if (count > maxFrames) throw new RangeError('Too many QR frames')
  const hash = await digestHex(bytes)
  return Object.freeze(
    Array.from({ length: count }, (_, i) => {
      const body = encodeBase45(bytes.subarray(i * chunkBytes, (i + 1) * chunkBytes))
      return `PFC1:${hash}:${String(i + 1).padStart(4, '0')}:${String(count).padStart(4, '0')}:${body}`
    }),
  )
}

export function parseMeasurementQrFrame(frame: string) {
  if (typeof frame !== 'string' || frame.length <= headerChars || frame.length > maxFrameChars)
    throw new Error('Invalid QR frame length')
  const match = frameHeader.exec(frame)
  if (!match) throw new Error('Invalid QR frame header or unsupported version')
  const index = Number(match[2])
  const total = Number(match[3])
  if (index < 1 || index > total || (index < total && frame.length !== maxFrameChars))
    throw new Error('Invalid QR frame index or chunk length')
  return { digest: match[1]!, index, total, chunk: decodeBase45(frame.slice(headerChars)) }
}

function collectFrames(frames: Iterable<string>) {
  const chunks = new Map<number, Uint8Array<ArrayBuffer>>()
  let digest: string | undefined
  let count = 0
  let byteLength = 0
  let scans = 0
  for (const frame of frames) {
    if (++scans > maxQrScans) throw new RangeError('Too many QR frame scans')
    const parsed = parseMeasurementQrFrame(frame)
    const { index, total, chunk } = parsed
    if (digest !== undefined && (digest !== parsed.digest || count !== total))
      throw new Error('Mismatched QR transfer')
    digest = parsed.digest
    count = total
    const previous = chunks.get(index)
    if (previous) {
      if (chunk.length !== previous.length || chunk.some((b, i) => b !== previous[i]))
        throw new Error('Conflicting duplicate QR frame')
    } else {
      chunks.set(index, chunk)
      byteLength += chunk.length
    }
  }
  if (!digest || chunks.size !== count)
    throw new Error(`Missing QR frames (received ${chunks.size} of ${count})`)
  const bytes = new Uint8Array(byteLength)
  for (const [index, chunk] of chunks) bytes.set(chunk, (index - 1) * chunkBytes)
  return { digest, bytes }
}

async function decompressJson(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  // A native inflater may enqueue all output of one write before a read can
  // check its size. Bound each write and let downstream backpressure drive input.
  let offset = 0
  const compressed = new ReadableStream<Uint8Array<ArrayBuffer>>(
    {
      pull(controller) {
        const chunk = bytes.subarray(offset, offset + inflateInputBytes)
        offset += chunk.length
        controller.enqueue(chunk)
        if (offset === bytes.length) controller.close()
      },
    },
    { highWaterMark: 0 },
  )
  const reader = compressed.pipeThrough(new DecompressionStream('gzip')).getReader()
  const decoder = new TextDecoder('utf-8', { fatal: true })
  const text: string[] = []
  let size = 0
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > maxQrJsonBytes) throw new RangeError('QR payload exceeds JSON size limit')
      text.push(decoder.decode(value, { stream: true }))
    }
    text.push(decoder.decode())
    return text.join('')
  } catch (error) {
    await reader.cancel().catch(() => {})
    throw error
  } finally {
    reader.releaseLock()
  }
}

/** Decode one complete transfer from raw scanner strings, preserving Base45 spaces. */
export async function decodeMeasurementQr(
  frames: Iterable<string>,
): Promise<MeasurementQrTransferV1> {
  const { digest, bytes } = collectFrames(frames)
  if ((await digestHex(bytes)) !== digest) throw new Error('QR transfer SHA-256 mismatch')
  return unpackMeasurementQr(await decompressJson(bytes))
}
