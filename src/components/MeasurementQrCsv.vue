<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { qrCsvBusy, useSingleQrCsv } from '@/presentation/measurementQrCsv'
import { qrWriteBusy, useQrImportText } from '@/presentation/measurementQrImportUi'
import type { QrImportHeader } from '@/types/measurementQrImport'

const props = defineProps<{ header: QrImportHeader; blocked: boolean }>()
const qr = useQrImportText()
const { locale } = useI18n({ useScope: 'global' })
const messages = {
  ja: {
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
    zero: '区間がありません。計測別（合計）を選ぶと1行を出力できます。',
    empty: '区間がない計測の合計1行です。',
    limit: '試験版の区間数または出力サイズの上限を超えています。別の計測を選んでください。',
    changed: '保存済みの計測を照合できません。詳細を開き直して選び直してください。',
    failed: 'CSVを作成できません。端末の空き容量とブラウザの対応状況を確認し、再準備してください。',
    downloadError:
      'ダウンロードを要求できません。ブラウザのダウンロード設定を確認して再準備してください。',
    requested: 'ダウンロードを要求しました。保存先とファイルを確認してください。',
    blocked: '計測・カメラ・復元・履歴操作が終わると出力できます。',
  },
  en: {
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
    zero: 'There are no intervals. Select By measurement (totals) to export one row.',
    empty: 'One totals row for a measurement with no intervals.',
    limit:
      'This measurement exceeds the test interval or file size limit. Select another measurement.',
    changed: 'Could not match the saved measurement. Reopen the details and select again.',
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

const { key, keyFailed, open, format, ready, notice, readError, toggle, prepare, save, close } =
  useSingleQrCsv(props)
</script>
<template>
  <section class="csv" :aria-label="t('open')">
    <p>{{ t('count') }} · {{ header.intervalCount }}</p>
    <details v-if="key">
      <summary>{{ t('key') }} · {{ key.slice(0, 16) }}…</summary>
      <code>{{ key }}</code>
    </details>
    <p v-if="keyFailed" role="status">{{ t('keyError') }}</p>
    <button :aria-expanded="open" :disabled="props.blocked || qrWriteBusy || !key" @click="toggle">
      {{ t('open') }}
    </button>
    <p v-if="props.blocked || qrWriteBusy">{{ t('blocked') }}</p>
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
        <p v-if="ready.empty">{{ t('empty') }}</p>
        <strong v-if="ready.hasLongIntegers">{{ t('excel') }}</strong>
      </div>
      <p v-if="qrCsvBusy" role="status">{{ t('busy') }}</p>
      <button v-if="ready" @click="save">{{ t('save') }}</button>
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
button,
select,
summary {
  min-height: 44px;
  margin-inline-end: 0.5rem;
}
</style>
