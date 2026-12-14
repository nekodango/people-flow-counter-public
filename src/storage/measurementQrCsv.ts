import { prepareQrCsv, QrCsvError, type QrCsvFormat } from '@/domain/measurementQrCsv'
import { checkQrHeader } from '@/domain/measurementQrImport'
import type { QrImportHeader } from '@/types/measurementQrImport'
import { openExistingQrDatabase, transact } from './measurementDatabase'
import { getQrImport } from './measurementQrImport'

export const singleCsvLimits = { maxIntervals: 50_000, maxBytes: 16_777_216 } as const

function compare(expected: QrImportHeader, actual?: QrImportHeader) {
  if (!actual) throw new QrCsvError('selection-changed')
  checkQrHeader(actual, expected.sessionId)
  for (const key of Object.keys(expected) as (keyof QrImportHeader)[]) {
    if (actual[key] !== expected[key]) throw new QrCsvError('selection-changed')
  }
}

async function yieldToView(signal: AbortSignal) {
  await new Promise<void>((resolve) => setTimeout(resolve, 0))
  signal.throwIfAborted()
}

export async function readSingleQrCsv(
  format: QrCsvFormat,
  selected: QrImportHeader,
  signal: AbortSignal,
  limits: { maxIntervals: number; maxBytes: number } = singleCsvLimits,
) {
  const header = { ...selected }
  checkQrHeader(header, header.sessionId)
  if (header.intervalCount > limits.maxIntervals) throw new QrCsvError('row-limit')
  await yieldToView(signal)
  const writer = await prepareQrCsv(format, [header], {
    maxRecords: 1,
    maxRows: format === 'sessions' ? 1 : limits.maxIntervals,
    maxBytes: limits.maxBytes,
  })
  signal.throwIfAborted()
  const db = await openExistingQrDatabase()
  let changing = false
  function versionChange() {
    changing = true
  }
  db?.addEventListener('versionchange', versionChange)
  try {
    signal.throwIfAborted()
    if (db?.version !== 2) throw new QrCsvError('selection-changed')
    const saved = await getQrImport(db, header.sessionId)
    signal.throwIfAborted()
    if (!saved) throw new QrCsvError('selection-changed')
    compare(header, saved.header)
    await yieldToView(signal)
    writer.append(saved.transfer)
    const output = writer.finish()
    if (output.rows !== (format === 'sessions' ? 1 : header.intervalCount))
      throw new QrCsvError('invalid-data')
    await yieldToView(signal)
    await transact(db, ['qrImports'], 'readonly', (tx, receive) => {
      receive(tx.objectStore('qrImports').get(header.sessionId), (value) => compare(header, value))
    })
    signal.throwIfAborted()
    if (changing) throw new QrCsvError('selection-changed')
    return output
  } finally {
    db?.removeEventListener('versionchange', versionChange)
    db?.close()
  }
}
