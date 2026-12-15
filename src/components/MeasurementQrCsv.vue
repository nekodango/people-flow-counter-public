<script setup lang="ts">
import MeasurementHistorySummary from './MeasurementHistorySummary.vue'
import { useI18n } from 'vue-i18n'
import { qrCsvBusy, useQrCsv } from '@/presentation/measurementQrCsv'
import { qrWriteBusy, useQrImportText } from '@/presentation/measurementQrImportUi'
import type { QrImportHeader } from '@/types/measurementQrImport'

const props = defineProps<{
  header?: QrImportHeader
  selection?: readonly QrImportHeader[]
  blocked: boolean
  blockedMessage?: string
}>()
const qr = useQrImportText()
const { locale, t: globalText } = useI18n({ useScope: 'global' })
const messages = {
  ja: {
    batch: '選んだ計測をCSVに出力',
    measurements: '対象計測数',
    record: '計測番号',
    emptyRecords: '区間がない計測',
    consent: '表示された計測番号に区間行がないことを確認しました',
    oneInput: '単件の入力区間数が上限を超えています。選び直してください。',
    totalInput: '選択全体の入力区間数が上限を超えています。選び直してください。',
    recordsLimit: '選択件数が上限を超えています。選び直してください。',
    rowsLimit: '出力行数が上限を超えています。選び直してください。',
    bytesLimit: '出力バイト数が上限を超えています。選び直してください。',

    open: 'この計測をCSVに出力',
    key: '照合キー',
    keyError: '照合キーを計算できません。HTTPS対応ブラウザで詳細を再読み込みしてください。',
    count: '区間数',
    format: '出力形式',
    sessions: '計測別（合計）',
    intervals: '区間別（時間帯）',
    prepare: 'CSVを準備',
    busy: '保存済みの計測を確認しています…',
    discard: '破棄',
    save: 'CSVを保存',
    privacy:
      'CSVは端末内で作成します。時刻・人数・照合キーを含み、別の出力と照合できます。履歴を削除しても保存先のコピーは残り、クラウド等に同期されることがあります。',
    snapshot:
      '準備時点のコピーです。最新の内容が必要なら、詳細を再読み込みして準備し直してください。',
    rows: 'データ行数',
    bytes: 'バイト数',
    name: 'ファイル名',
    time: '準備日時（UTC）',
    excel:
      'Excelでは大きな数が丸められる場合があります。元のCSVを保持し、数値列を文字列として取り込んでください。',
    zero: '区間がありません。計測別（合計）を選ぶと各計測を1行ずつ出力できます。',
    empty: '区間がない計測の合計1行です。',
    changed: '保存済みの計測を照合できません。履歴を更新し、選択を解除して選び直してください。',
    failed: 'CSVを作成できません。端末の空き容量とブラウザの対応状況を確認し、再準備してください。',
    downloadError:
      'ダウンロードを要求できません。ブラウザのダウンロード設定を確認して再準備してください。',
    requested: 'ダウンロードを要求しました。保存先とファイルを確認してください。',
    blocked: '計測・カメラ・復元・履歴操作が終わると出力できます。',
  },
  en: {
    batch: 'Export selected measurements to CSV',
    measurements: 'Measurements',
    record: 'Record no.',
    emptyRecords: 'Measurements without intervals',
    consent: 'I understand that the listed records have no interval rows',
    oneInput: 'One input exceeds the interval limit. Change your selection.',
    totalInput: 'Selected inputs exceed the total interval limit. Change your selection.',
    recordsLimit: 'Too many measurements. Change your selection.',
    rowsLimit: 'Output row limit exceeded. Change your selection.',
    bytesLimit: 'File size limit exceeded. Change your selection.',

    open: 'Export this measurement to CSV',
    key: 'Matching key',
    keyError:
      'Could not calculate the matching key. Refresh the details in an HTTPS-enabled browser.',
    count: 'Intervals',
    format: 'Export format',
    sessions: 'By measurement (totals)',
    intervals: 'By interval (time periods)',
    prepare: 'Prepare CSV',
    busy: 'Checking the saved measurement…',
    discard: 'Discard',
    save: 'Save CSV',
    privacy:
      'CSV files are created on this device. Times, counts and the matching key can be linked to other exports. Deleting history leaves the saved copy, which may sync to cloud storage.',
    snapshot:
      'This is a copy as of preparation. Refresh the details and prepare again for the latest data.',
    rows: 'Data rows',
    bytes: 'Bytes',
    name: 'File name',
    time: 'Prepared at (UTC)',
    excel:
      'Excel may round large numbers. Keep the original CSV and import numeric columns as text.',
    zero: 'There are no intervals. Select By measurement (totals) to export one row per measurement.',
    empty: 'One totals row for a measurement with no intervals.',
    changed:
      'Could not match the saved measurement. Refresh history, clear the selection and select again.',
    failed: 'Could not create the CSV. Check device space and browser support, then prepare again.',
    downloadError:
      'Could not request a download. Check browser download settings and prepare again.',
    requested: 'Download requested. Check the destination and file.',
    blocked: 'Finish the measurement, camera, restore or history operation before exporting.',
  },
}
function t(key: keyof typeof messages.en) {
  return messages[locale.value === 'ja' ? 'ja' : 'en'][key]
}

const {
  done,
  consent,
  key,
  keyFailed,
  open,
  format,
  ready,
  notice,
  readError,
  toggle,
  prepare,
  save,
  close,
} = useQrCsv(props)
</script>
<template>
  <section class="csv" :aria-label="t(header ? 'open' : 'batch')">
    <p v-if="header">{{ t('count') }} · {{ header.intervalCount }}</p>
    <details v-if="key">
      <summary>{{ t('key') }} · {{ key.slice(0, 16) }}…</summary>
      <code>{{ key }}</code>
    </details>
    <p v-if="keyFailed" role="status">{{ t('keyError') }}</p>
    <button
      :aria-expanded="open"
      :disabled="props.blocked || qrWriteBusy || !(key || selection?.length)"
      @click="toggle"
    >
      {{ t(header ? 'open' : 'batch') }}
    </button>
    <p v-if="props.blocked || qrWriteBusy" role="status">{{ blockedMessage || t('blocked') }}</p>
    <div v-if="open">
      <p>{{ t('privacy') }}</p>
      <label
        >{{ t('format') }}
        <select v-model="format">
          <option value="sessions">{{ t('sessions') }}</option>
          <option value="intervals">{{ t('intervals') }}</option>
        </select></label
      >
      <div v-if="ready" role="status">
        <p>{{ t('snapshot') }}</p>
        <p>
          {{ t(ready.format) }} · {{ t('rows') }} {{ ready.rows }} · {{ t('bytes') }}
          {{ ready.bytes }}
        </p>
        <p>{{ t('name') }} · {{ ready.name }}<br />{{ t('time') }} · {{ ready.preparedAt }}</p>
        <template v-if="selection">
          <p>{{ t('measurements') }} · {{ ready.records.length }}</p>
          <ol>
            <li v-for="{ header: h, sessionKey, recordNo } in ready.records" :key="sessionKey">
              <strong>{{ t('record') }} {{ recordNo }}</strong>
              <details>
                <summary>{{ t('key') }} · {{ sessionKey.slice(0, 16) }}…</summary>
                <code>{{ sessionKey }}</code>
              </details>
              <p>
                {{ h.timeZone }} · {{ qr('revision') }} {{ h.revision }} ·
                {{ globalText('history.intervalOption', h.intervalMinutes) }} · {{ t('count') }}
                {{ h.intervalCount }}
              </p>
              <MeasurementHistorySummary :session="h" show-total />
            </li>
          </ol>
          <p v-if="ready.zeroIntervalRecords.length">
            {{ t('emptyRecords') }} ({{ ready.zeroIntervalRecords.length }}) · {{ t('record') }}
            {{ ready.zeroIntervalRecords.join(', ') }}
          </p>
          <label v-if="ready.format === 'intervals' && ready.zeroIntervalRecords.length">
            <input type="checkbox" v-model="consent" />{{ t('consent') }}
          </label>
        </template>
        <p v-else-if="ready.zeroIntervalRecords.length">{{ t('empty') }}</p>
        <strong v-if="ready.hasLongIntegers">{{ t('excel') }}</strong>
      </div>
      <p v-if="qrCsvBusy" role="status">
        {{ t('busy') }} <span v-if="selection">{{ done }} / {{ selection.length }}</span>
      </p>
      <button
        v-if="ready"
        :disabled="ready.format === 'intervals' && !!ready.zeroIntervalRecords.length && !consent"
        @click="save"
      >
        {{ t('save') }}
      </button>
      <button v-else :disabled="qrCsvBusy" @click="prepare">{{ t('prepare') }}</button>
      <button @click="close">{{ t('discard') }}</button>
    </div>
    <p v-if="notice || readError" role="status">{{ notice ? t(notice) : qr(readError) }}</p>
  </section>
</template>
<style scoped>
.csv {
  overflow-wrap: anywhere;
  margin-block: 1rem;
}
label {
  display: inline-flex;
  align-items: center;
  min-height: 44px;
}
button,
select,
summary {
  min-height: 44px;
  margin-inline-end: 0.5rem;
}
</style>
