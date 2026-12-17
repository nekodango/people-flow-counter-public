<script setup lang="ts">
import { computed, nextTick, useTemplateRef, watch } from 'vue'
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
const { locale, d, t: globalText } = useI18n({ useScope: 'global' })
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
    locationHelp: '保存先の確認方法',
    beforePreparing:
      'CSVの準備前にブラウザの保存先を確認してください。変更はほかのサイトからのダウンロードにも適用されます。項目は端末やバージョンにより異なります。',
    restoreSettings: '変更前の設定を控えておくと、保存先でCSVを確認してから元に戻せます。',
    safari: 'iPhone・iPad（Safari）',
    safariSteps:
      '「設定」→「アプリ」→「Safari」→「ダウンロード」で「このiPhone内」または「このiPad内」を選びます。保存後は「ファイル」→「ブラウズ」で同じ場所を選び、「ダウンロード」を開きます。',
    android: 'Android（Chrome）',
    androidSteps:
      'Chromeの「設定」→「ダウンロード」に保存先の項目があれば確認します。保存後はChromeの「ダウンロード」か端末のファイル管理アプリで探せます。',
    computer: 'パソコン（Chrome）',
    computerSteps:
      '「設定」→「ダウンロード」で保存先を確認します。毎回選ぶには「ダウンロード前に各ファイルの保存場所を確認する」をオンにします。',
    resume:
      '設定アプリに移ると準備済みのCSVが失効することがあります。戻ったら必要に応じて出力欄を開き直し、出力形式を確認して再準備してください。',
    backup:
      '端末内を選んでも、端末バックアップなどによるクラウド保存の有無はアプリでは確認できません。',
    sessions: '計測別（合計）',
    intervals: '区間別（時間帯）',
    prepare: 'CSVを準備',
    busy: '保存済みの計測を確認しています…',
    discard: '破棄',
    save: 'CSVを保存',
    ready: 'CSVの準備ができました',
    snapshot: '準備時点のコピー',
    privacy:
      '端末で作成するCSVには時刻・人数・照合キーが含まれ、別の出力と照合できます。アプリの履歴を削除しても保存先のコピーは残ります。',
    destination: '保存先を事前に確認してください。',
    sync: '保存先によっては通信復旧後にクラウドと同期されます。',
    refresh: '最新の内容が必要な場合は、詳細を再読み込みして再準備してください。',
    refreshList:
      '最新の内容が必要な場合は、一覧を更新し、必要に応じて選択を解除して選び直し、再準備してください。',
    batchKeyError:
      '照合キーを計算できません。HTTPS対応ブラウザで一覧を更新し、必要に応じて選び直して再準備してください。',
    order: 'CSVの出力順で確認',
    numbering: '計測番号は今回の出力内だけで有効です。保存順や選択順とは異なる場合があります。',
    rows: 'データ行数',
    name: 'ファイル名',
    time: '準備日時（UTC）',
    excel:
      '個々の値または合計が16桁以上です。Excelでの取り込みや数値から文字列への変換で桁が変わる場合があります。CSV原本を保管し、長い整数は最初から文字列として取り込んでください。厳密な集計には整数演算を使ってください。',
    zero: '区間がありません。計測別（合計）を選ぶと各計測を1行ずつ出力できます。',
    empty: '区間がない計測の合計1行です。',
    changed:
      '保存済みの計測を照合できません。一覧を更新し、選択を解除して選び直し、再準備してください。',
    singleChanged: '保存済みの計測を照合できません。詳細を再読み込みして再準備してください。',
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
    locationHelp: 'How to check where files are saved',
    beforePreparing:
      'Check your browser’s download location before preparing the CSV. Changes also apply to downloads from other sites. Options vary by device and version.',
    restoreSettings:
      'If you plan to switch back, note your current settings. Restore them after you find the CSV.',
    safari: 'iPhone and iPad (Safari)',
    safariSteps:
      'Go to Settings → Apps → Safari → Downloads. Choose On My iPhone or On My iPad. To find the CSV, open Files → Browse, choose the same location, then open Downloads.',
    android: 'Android (Chrome)',
    androidSteps:
      'In Chrome, go to Settings → Downloads and check the download location if shown. Look for the CSV in Chrome’s Downloads or your device’s file manager.',
    computer: 'Computer (Chrome)',
    computerSteps:
      'Go to Settings → Downloads. To choose a location each time, turn on “Ask where to save each file before downloading”.',
    resume:
      'Switching to Settings may clear the prepared CSV. When you return, reopen the export panel if needed, check the format and prepare the CSV again.',
    backup:
      'Even for local files, the app can’t tell if device backups or other services store a copy in the cloud.',
    sessions: 'By measurement (totals)',
    intervals: 'By interval (time periods)',
    prepare: 'Prepare CSV',
    busy: 'Checking the saved measurement…',
    discard: 'Discard',
    save: 'Save CSV',
    ready: 'CSV ready',
    snapshot: 'Copy as of preparation',
    privacy:
      'Created on this device. Times, counts and matching keys can be linked to other exports. Deleting app history leaves the saved copy.',
    destination: 'Check the destination before saving.',
    sync: 'Depending on the destination, the file may sync to the cloud when you reconnect.',
    refresh: 'For current data, refresh the details and prepare again.',
    refreshList:
      'For current data, refresh the list, clear and reselect if needed, then prepare again.',
    batchKeyError:
      'Could not calculate the matching key. Refresh the list in an HTTPS-enabled browser, reselect if needed and prepare again.',
    order: 'Review in CSV order',
    numbering:
      'Record numbers apply only to this export. The order may differ from the save or selection order.',
    rows: 'Data rows',
    name: 'File name',
    time: 'Prepared at (UTC)',
    excel:
      'An individual value or total has 16 or more digits. Excel may round numbers on import or when converting them to text. Keep the original CSV and import long integers as text from the start. Use integer arithmetic for exact totals.',
    zero: 'There are no intervals. Select By measurement (totals) to export one row per measurement.',
    empty: 'One totals row for a measurement with no intervals.',
    changed:
      'Could not match the saved measurement. Refresh the list, clear the selection, reselect and prepare again.',
    singleChanged: 'Could not match the saved measurement. Refresh the details and prepare again.',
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
  canSave,
  save,
  close,
} = useQrCsv(props)

function noticeText(message: NonNullable<typeof notice.value>) {
  if (message === 'keyError' && props.selection) return t('batchKeyError')
  if (message === 'changed' && props.header) return t('singleChanged')
  return t(message)
}

const single = computed(() =>
  ready.value?.records.length === 1 ? ready.value.records[0] : undefined,
)
const opener = useTemplateRef('opener')
const prepareButton = useTemplateRef('prepareButton')
const review = useTemplateRef('review')
let startY = 0
let keyboard = false
let lastTap: { x: number; y: number; until: number } | undefined

function prepareAndReview(event: MouseEvent) {
  startY = window.scrollY
  keyboard = event.detail === 0
  lastTap = keyboard ? undefined : { x: event.clientX, y: event.clientY, until: 0 }
  void prepare()
}

// Check the user's position before rendering the copy can trigger scroll anchoring.
watch(ready, async (copy) => {
  if (!copy) return
  if (lastTap) lastTap.until = performance.now() + 600
  if (
    window.scrollY !== startY ||
    (document.activeElement !== document.body && document.activeElement !== prepareButton.value)
  )
    return
  await nextTick()
  if (ready.value !== copy || !review.value) return
  if (keyboard) review.value.focus({ preventScroll: true })
  const { top, bottom } = review.value.getBoundingClientRect()
  if (top < 0 || bottom > window.innerHeight - 12) review.value.scrollIntoView({ block: 'start' })
})

// The review can scroll a different control under the original Prepare tap.
function isPrepareRetap(event: MouseEvent) {
  return (
    !!ready.value &&
    event.detail > 0 &&
    !!lastTap &&
    performance.now() < lastTap.until &&
    Math.hypot(event.clientX - lastTap.x, event.clientY - lastTap.y) < 24
  )
}

defineExpose({ isPrepareRetap })

function guardPrepareRetap(event: MouseEvent) {
  // Prevent a second tap from toggling the help, label or checkbox.
  if (isPrepareRetap(event)) event.preventDefault()
}

function discard() {
  close()
  opener.value?.focus()
}
</script>
<template>
  <section class="csv" :aria-label="t(header ? 'open' : 'batch')">
    <p v-if="header">{{ t('count') }} · {{ header.intervalCount }}</p>
    <details v-if="key" class="matching-key">
      <summary>{{ t('key') }} · {{ key.slice(0, 16) }}…</summary>
      <code>{{ key }}</code>
    </details>
    <p v-if="keyFailed" role="status">{{ t('keyError') }}</p>
    <button
      ref="opener"
      :aria-expanded="open"
      :disabled="props.blocked || qrWriteBusy || !(key || selection?.length)"
      @click="toggle"
    >
      {{ t(header ? 'open' : 'batch') }}
    </button>
    <p v-if="props.blocked || qrWriteBusy" role="status">{{ blockedMessage || t('blocked') }}</p>
    <div v-if="open">
      <label class="format">
        {{ t('format') }}
        <select v-model="format">
          <option value="sessions">{{ t('sessions') }}</option>
          <option value="intervals">{{ t('intervals') }}</option>
        </select>
      </label>
      <details class="destination-help">
        <summary @click="guardPrepareRetap">{{ t('locationHelp') }}</summary>
        <p>{{ t('beforePreparing') }}</p>
        <p>{{ t('restoreSettings') }}</p>
        <p>
          <strong>{{ t('safari') }}</strong>
          {{ t('safariSteps') }}
        </p>
        <p>
          <strong>{{ t('android') }}</strong>
          {{ t('androidSteps') }}
        </p>
        <p>
          <strong>{{ t('computer') }}</strong>
          {{ t('computerSteps') }}
        </p>
        <p>{{ t('resume') }}</p>
        <p>{{ t('backup') }}</p>
      </details>
      <div ref="review" class="review" tabindex="-1">
        <div role="status">
          <strong v-if="ready">{{ t('ready') }}</strong>
        </div>
        <div v-if="ready" class="snapshot">
          <strong>
            {{ t(ready.format) }} · {{ t('measurements') }} {{ ready.records.length }}
          </strong>
          <div>{{ t('rows') }} {{ ready.rows }} · {{ ready.bytes.toLocaleString(locale) }} B</div>
          <template v-if="single">
            <div>
              {{
                d(single.header.startedAt, {
                  key: 'measurement',
                  timeZone: single.header.timeZone,
                  timeZoneName: 'longOffset',
                  second: '2-digit',
                })
              }}
              ·
              {{ globalText('history.intervalOption', single.header.intervalMinutes) }}
            </div>
            <div>{{ t('key') }} · {{ single.sessionKey.slice(0, 16) }}…</div>
          </template>
          {{ t('snapshot') }}
        </div>
        <div class="privacy">
          <p>{{ t('privacy') }}</p>
          <p>
            <strong>{{ t('destination') }}</strong> {{ t('sync') }}
          </p>
        </div>
        <template v-if="ready">
          <strong v-if="ready.hasLongIntegers" class="warning">{{ t('excel') }}</strong>
          <template v-if="selection">
            <p v-if="ready.zeroIntervalRecords.length">
              {{ t('emptyRecords') }} ({{ ready.zeroIntervalRecords.length }}) · {{ t('record') }}
              {{ ready.zeroIntervalRecords.join(', ') }}
            </p>
            <label
              v-if="ready.format === 'intervals' && ready.zeroIntervalRecords.length"
              @click="guardPrepareRetap"
            >
              <input type="checkbox" v-model="consent" />{{ t('consent') }}
            </label>
          </template>
          <p v-else-if="ready.zeroIntervalRecords.length">{{ t('empty') }}</p>
        </template>
        <div class="actions">
          <button
            v-if="ready"
            class="save"
            :disabled="!canSave"
            @click="!isPrepareRetap($event) && save()"
          >
            {{ t('save') }}
          </button>
          <button v-else ref="prepareButton" :disabled="qrCsvBusy" @click="prepareAndReview">
            {{ t('prepare') }}
          </button>
          <button @click="discard">{{ t('discard') }}</button>
        </div>
      </div>
      <p v-if="qrCsvBusy" role="status">
        {{ t('busy') }} <span v-if="selection">{{ done }} / {{ selection.length }}</span>
      </p>
      <template v-if="ready">
        <details v-if="selection" class="records">
          <summary>{{ t('order') }} ({{ ready.records.length }})</summary>
          <p>{{ t('numbering') }}</p>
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
        </details>
        <p>{{ t('name') }} · {{ ready.name }}<br />{{ t('time') }} · {{ ready.preparedAt }}</p>
        <p>{{ t(selection ? 'refreshList' : 'refresh') }}</p>
      </template>
    </div>
    <p v-if="notice || readError" role="status">
      {{ notice ? noticeText(notice) : qr(readError) }}
    </p>
  </section>
</template>
<style scoped>
.csv {
  overflow-wrap: anywhere;
  margin-block: 1rem;
  line-height: 1.5;
}
.review {
  scroll-margin-top: 1rem;
  margin-block: 0.75rem;
}
.snapshot {
  background: #eff6ff;
  padding: 0.5rem 0.75rem;
  border-radius: 0.5rem;
  margin-top: 0.25rem;
  font-variant-numeric: tabular-nums;
}
.privacy p,
.destination-help p {
  margin-block: 0.5rem;
}
.destination-help strong {
  display: block;
}
.warning {
  display: block;
  color: #92400e;
}
.actions,
label {
  display: flex;
  align-items: center;
  gap: 0.5rem;
}
.actions {
  flex-wrap: wrap;
  margin-top: 0.75rem;
}
.save {
  background: #1d4ed8;
  border-color: #1d4ed8;
  color: white;
}
label {
  min-height: 44px;
  margin-top: 0.5rem;
}
.format {
  flex-wrap: wrap;
}
button,
select {
  min-width: min(8rem, 100%);
  max-width: 100%;
}
summary {
  min-height: 44px;
  cursor: pointer;
  padding-block: 0.6rem;
  color: #1d4ed8;
}
ol {
  list-style: none;
  padding: 0;
}
li {
  border-top: 1px solid #cbd5e1;
  padding-block: 0.75rem;
}
</style>
