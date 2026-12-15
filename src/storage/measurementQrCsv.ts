import { prepareQrCsv, QrCsvError, type QrCsvFormat } from '@/domain/measurementQrCsv'
import { checkQrHeader } from '@/domain/measurementQrImport'
import type { QrImportHeader } from '@/types/measurementQrImport'
import { openExistingQrDatabase, transact } from './measurementDatabase'
import { getQrImport } from './measurementQrImport'

export const singleCsvLimits = { maxIntervals: 50_000, maxBytes: 16_777_216 }

export const batchCsvLimits = {
  ...singleCsvLimits,
  maxRecords: 50,
  maxInputIntervals: 50_000,
  maxSessionRows: 50,
  maxIntervalRows: 50_000,
}

export class CsvInputLimit extends QrCsvError {
  constructor(readonly reason: 'oneInput' | 'totalInput') {
    super('row-limit')
  }
}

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
  return readBatchQrCsv(format, [selected], signal, {
    ...batchCsvLimits,
    ...limits,
    maxRecords: 1,
  })
}

export async function readBatchQrCsv(
  format: QrCsvFormat,
  selection: readonly QrImportHeader[],
  signal: AbortSignal,
  limits = batchCsvLimits,
  progress?: (done: number) => void,
) {
  const maxRows = format === 'sessions' ? limits.maxSessionRows : limits.maxIntervalRows
  if (selection.length > limits.maxRecords) throw new QrCsvError('record-limit')
  let intervals = 0
  for (const h of selection) {
    checkQrHeader(h, h.sessionId)
    if (h.intervalCount > limits.maxIntervals) throw new CsvInputLimit('oneInput')
    intervals += h.intervalCount
  }
  if (intervals > limits.maxInputIntervals) throw new CsvInputLimit('totalInput')
  const expectedRows = format === 'sessions' ? selection.length : intervals
  if (expectedRows > maxRows) throw new QrCsvError('row-limit')
  const writer = await prepareQrCsv(format, selection, {
    maxRecords: limits.maxRecords,
    maxRows,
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
    for (const { header, recordNo } of writer.records) {
      await yieldToView(signal)
      if (changing) throw new QrCsvError('selection-changed')
      const saved = await getQrImport(db, header.sessionId)
      signal.throwIfAborted()
      if (!saved) throw new QrCsvError('selection-changed')
      compare(header, saved.header)
      writer.append(saved.transfer)
      progress?.(recordNo)
    }
    const output = writer.finish()
    if (output.rows !== expectedRows) throw new QrCsvError('invalid-data')
    await yieldToView(signal)
    await transact(db, ['qrImports'], 'readonly', (tx, receive) => {
      for (const { header } of writer.records)
        receive(tx.objectStore('qrImports').get(header.sessionId), (value) =>
          compare(header, value),
        )
    })
    signal.throwIfAborted()
    if (changing) throw new QrCsvError('selection-changed')
    return { ...output, records: writer.records }
  } finally {
    db?.removeEventListener('versionchange', versionChange)
    db?.close()
  }
}
