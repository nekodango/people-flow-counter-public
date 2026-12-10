import type { MeasurementQrTransferV1 } from './measurementQr'

export interface QrImportHeader extends Omit<MeasurementQrTransferV1, 'intervals'> {
  readonly recordSchemaVersion: 1
  readonly originKind: 'qr-import'
  readonly receivedAt: number
  readonly savedAt: number
  readonly entryId: string
  readonly intervalCount: number
}
export interface QrImportDetails extends Pick<MeasurementQrTransferV1, 'sessionId' | 'intervals'> {
  readonly recordSchemaVersion: 1
  readonly entryId: string
}
export interface SavedQrImport {
  header: QrImportHeader
  transfer: MeasurementQrTransferV1
}
export type QrImportComparison =
  'already-saved' | 'different-granularity' | 'different-revision' | 'content-conflict'
export type QrImportSaveResult =
  { status: 'saved' | QrImportComparison; header: QrImportHeader } | { status: 'local-session' }
