import type { MeasurementIntervalAggregation } from '@/types/measurementIntervalAggregation'

/** sessionId identifies the session across revisions, granularities and repeated scans. */
export interface MeasurementQrTransferV1 extends MeasurementIntervalAggregation {
  readonly formatVersion: 1
}
