<script setup lang="ts">
import {
  computed,
  defineAsyncComponent,
  nextTick,
  onBeforeUnmount,
  ref,
  shallowRef,
  useTemplateRef,
} from 'vue'
import { useI18n } from 'vue-i18n'
import MeasurementHistorySummary from '@/components/MeasurementHistorySummary.vue'
import { aggregateMeasurementIntervals } from '@/domain/measurementIntervalAggregation'
import type { MeasurementIntervalMinutes } from '@/types/measurementIntervalAggregation'
import {
  deleteSession,
  HistoryDeletionError,
  getSession,
  listSessions,
  openMeasurementHistory,
} from '@/storage/measurementHistory'
import type { MeasurementHistoryDetail, StoredSessionV1 } from '@/types/measurementHistory'

const MeasurementQrExport =
  import.meta.env.MODE === 'autosave-test' && import.meta.env.VITE_MEASUREMENT_AUTOSAVE === 'true'
    ? defineAsyncComponent(() => import('@/components/MeasurementQrExport.vue'))
    : null

type View =
  | { kind: 'closed' | 'loading' | 'error' | 'missing' }
  | { kind: 'list'; sessions: StoredSessionV1[] }
  | { kind: 'detail'; detail: MeasurementHistoryDetail }

const props = defineProps<{ deletionBlocked?: boolean; readBlocked?: boolean }>()
const emit = defineEmits<{ deleting: [busy: boolean]; reading: [busy: boolean] }>()
const target = shallowRef<StoredSessionV1 | null>(null)
const deleting = ref(false)
const notice = ref<HistoryDeletionError['reason'] | 'failed' | 'deleted' | null>(null)
const dialog = useTemplateRef('dialog')
const cancel = useTemplateRef('cancel')
const deleteButton = useTemplateRef('deleteButton')
const refresh = useTemplateRef('refresh')
const { t, d, locale } = useI18n({ useScope: 'global' })
const view = shallowRef<View>({ kind: 'closed' })
const selectedId = ref<string | null>(null)
const toggle = useTemplateRef('toggle')
const back = useTemplateRef('back')
const listButtons = useTemplateRef<HTMLButtonElement[]>('listButtons')
let request = 0

// Limit the number of table rows rendered at once, even for a full day of measurements.
const pageSize = 60
const page = ref(0)
const intervalOptions = [1, 5, 15, 60] as const
const intervalMinutes = ref<MeasurementIntervalMinutes>(1)
const rows = computed(() => {
  if (view.value.kind !== 'detail') return []
  const { detail } = view.value
  if (detail.session.status === 'running') return detail.minutes
  try {
    return aggregateMeasurementIntervals(detail, intervalMinutes.value).intervals
  } catch {
    return null
  }
})
const shownRows = computed(() =>
  rows.value?.slice(page.value * pageSize, (page.value + 1) * pageSize),
)
const seconds = computed(
  () =>
    new Intl.NumberFormat(locale.value, {
      style: 'unit',
      unit: 'second',
      unitDisplay: 'long',
      maximumFractionDigits: 3,
    }),
)

function measuredTime(utcMs: number, timeZone: string) {
  return d(utcMs, {
    key: 'measurement',
    timeZone,
    timeZoneName: 'longOffset',
    second: '2-digit',
    fractionalSecondDigits: 3,
  })
}

async function load(id: string | null) {
  if (target.value || deleting.value || props.readBlocked) return
  notice.value = null
  const current = ++request
  if (id !== selectedId.value) intervalMinutes.value = 1
  selectedId.value = id
  emit('reading', true)
  view.value = { kind: 'loading' }
  page.value = 0
  let db: IDBDatabase | null = null
  try {
    db = await openMeasurementHistory('existing')
    if (current !== request) return
    let result: View
    if (id === null) {
      result = { kind: 'list', sessions: db ? await listSessions(db) : [] }
    } else {
      const detail = db ? await getSession(db, id) : null
      result = detail ? { kind: 'detail', detail } : { kind: 'missing' }
    }
    if (current !== request) return
    if (result.kind === 'detail' && result.detail.session.status === 'running')
      intervalMinutes.value = 1
    view.value = result
  } catch {
    if (current === request) view.value = { kind: 'error' }
  } finally {
    db?.close()
    if (current === request) emit('reading', false)
  }
}

function toggleHistory() {
  if (target.value || deleting.value || props.readBlocked) return
  if (view.value.kind === 'closed') {
    void load(null)
  } else {
    ++request
    emit('reading', false)
    selectedId.value = null
    view.value = { kind: 'closed' }
  }
}

function showDetail(id: string) {
  void load(id)
  void nextTick(() => back.value?.focus())
}

async function showList() {
  const previous = selectedId.value
  toggle.value?.focus()
  await load(null)
  await nextTick()
  if (document.activeElement === toggle.value) {
    listButtons.value?.find((button) => button.dataset.session === previous)?.focus()
  }
}

async function askDelete(session: StoredSessionV1) {
  if (target.value || deleting.value || props.deletionBlocked || session.status === 'running')
    return
  notice.value = null
  target.value = session
  await nextTick()
  try {
    dialog.value?.showModal()
    cancel.value?.focus()
  } catch {
    target.value = null
    notice.value = 'failed'
  }
}

async function cancelDelete() {
  if (deleting.value) return
  target.value = null
  await nextTick()
  deleteButton.value?.focus()
}

async function confirmDelete() {
  const session = target.value
  if (!session || deleting.value) return
  const current = ++request
  deleting.value = true
  emit('deleting', true)
  try {
    if (props.deletionBlocked) throw new HistoryDeletionError('busy')
    await deleteSession(session)
  } catch (error) {
    if (current === request)
      notice.value = error instanceof HistoryDeletionError ? error.reason : 'failed'
  } finally {
    deleting.value = false
    emit('deleting', false)
    target.value = null
  }
  if (current !== request) return
  if (notice.value) {
    await nextTick()
    refresh.value?.focus()
    return
  }
  const loading = load(null)
  notice.value = 'deleted'
  await nextTick()
  refresh.value?.focus()
  await loading
}

onBeforeUnmount(() => {
  emit('reading', false)
  ++request
})
</script>

<template>
  <section class="measurement-history" aria-labelledby="history-heading">
    <h2 id="history-heading">
      <button
        ref="toggle"
        :disabled="readBlocked"
        type="button"
        :aria-expanded="view.kind !== 'closed'"
        aria-controls="history-content"
        @click="toggleHistory"
      >
        {{ t('history.heading') }}
        <span aria-hidden="true">{{ view.kind === 'closed' ? '+' : '−' }}</span>
      </button>
    </h2>
    <div id="history-content" v-show="view.kind !== 'closed'">
      <div class="history-actions">
        <button
          v-if="selectedId !== null"
          ref="back"
          :disabled="readBlocked"
          type="button"
          @click="showList"
        >
          {{ t('history.back') }}
        </button>
        <button ref="refresh" :disabled="readBlocked" type="button" @click="load(selectedId)">
          {{ t('history.refresh') }}
        </button>
      </div>
      <p v-if="notice" :role="notice === 'deleted' ? 'status' : 'alert'">
        {{ t(`history.deletion.${notice}`) }}
      </p>
      <p v-if="view.kind === 'loading'" role="status">{{ t('history.loading') }}</p>
      <p v-else-if="view.kind === 'error'" role="alert">
        {{ selectedId === null ? t('history.listError') : t('history.detailError') }}
      </p>
      <p v-else-if="view.kind === 'missing'" role="status">{{ t('history.missing') }}</p>
      <template v-else-if="view.kind === 'list'">
        <p v-if="!view.sessions.length" role="status">{{ t('history.empty') }}</p>
        <ul v-else class="history-list" :aria-label="t('history.heading')">
          <li v-for="session in view.sessions" :key="session.sessionId">
            <MeasurementHistorySummary :session="session" />
            <button
              ref="listButtons"
              :disabled="readBlocked"
              type="button"
              :data-session="session.sessionId"
              :aria-label="
                t('history.detailFor', {
                  start: d(session.startedAt, {
                    key: 'measurement',
                    timeZone: session.timeZone,
                    timeZoneName: 'longOffset',
                    second: '2-digit',
                  }),
                })
              "
              @click="showDetail(session.sessionId)"
            >
              {{ t('history.details') }}
            </button>
          </li>
        </ul>
      </template>
      <p v-else-if="view.kind === 'detail' && rows === null" role="alert">
        {{ t('history.aggregationError') }}
      </p>
      <template v-else-if="view.kind === 'detail' && rows">
        <h3>{{ t('history.details') }}</h3>
        <MeasurementHistorySummary :session="view.detail.session" detailed />
        <p v-if="view.detail.session.status === 'running'">{{ t('history.deletion.running') }}</p>
        <template v-else>
          <button
            ref="deleteButton"
            type="button"
            class="delete-button"
            :disabled="deletionBlocked || deleting"
            @click="askDelete(view.detail.session)"
          >
            {{ t('history.deletion.action') }}
          </button>
          <p v-if="deletionBlocked">{{ t('history.deletion.busy') }}</p>
        </template>
        <h3 id="history-minutes">{{ t('history.intervalCounts') }}</h3>
        <p v-if="view.detail.session.status === 'running'">{{ t('history.intervalPending') }}</p>
        <label v-else class="interval-selector">
          {{ t('history.interval') }}
          <select v-model="intervalMinutes" @change="page = 0">
            <option v-for="size in intervalOptions" :key="size" :value="size">
              {{ t('history.intervalOption', size) }}
            </option>
          </select>
        </label>
        <MeasurementQrExport
          v-if="MeasurementQrExport && view.detail.session.status !== 'running'"
          :key="intervalMinutes"
          :detail="view.detail"
          :interval-minutes="intervalMinutes"
        />
        <div v-if="rows.length > pageSize" class="history-actions minute-pages">
          <button type="button" :disabled="page === 0" @click="page--">
            {{ t('history.previous') }}
          </button>
          <span role="status">{{ page + 1 }} / {{ Math.ceil(rows.length / pageSize) }}</span>
          <button type="button" :disabled="(page + 1) * pageSize >= rows.length" @click="page++">
            {{ t('history.next') }}
          </button>
        </div>
        <p v-if="!rows.length">{{ t('history.noMinutes') }}</p>
        <div
          v-else
          class="minute-table"
          tabindex="0"
          role="region"
          aria-labelledby="history-minutes"
        >
          <table aria-labelledby="history-minutes">
            <thead>
              <tr>
                <th scope="col">{{ t('history.intervalStart') }}</th>
                <th scope="col">{{ t('counter.in') }}</th>
                <th scope="col">{{ t('counter.out') }}</th>
                <th scope="col">{{ t('history.measured') }}</th>
                <th scope="col">{{ t('history.observed') }}</th>
                <template v-if="view.detail.session.status !== 'running'">
                  <th scope="col">{{ t('history.measuredStart') }}</th>
                  <th scope="col">{{ t('history.measuredEnd') }}</th>
                </template>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="row in shownRows"
                :key="'startUtcMs' in row ? row.startUtcMs : row.minuteStart"
              >
                <th v-if="'localStart' in row" scope="row">
                  {{ row.localStart.replace('T', ' ') }} UTC{{ row.utcOffset }}
                </th>
                <th v-else scope="row">
                  {{
                    d(row.minuteStart, {
                      key: 'measurement',
                      timeZone: view.detail.session.timeZone,
                      timeZoneName: 'longOffset',
                    })
                  }}
                </th>
                <td>{{ row.in }}</td>
                <td>{{ row.out }}</td>
                <td>{{ seconds.format(row.measuredMs / 1000) }}</td>
                <td>{{ seconds.format(row.observedMs / 1000) }}</td>
                <template v-if="'startUtcMs' in row">
                  <td>{{ measuredTime(row.startUtcMs, view.detail.session.timeZone) }}</td>
                  <td>{{ measuredTime(row.endUtcMs, view.detail.session.timeZone) }}</td>
                </template>
              </tr>
            </tbody>
          </table>
        </div>
      </template>
    </div>
    <dialog
      v-if="target"
      ref="dialog"
      aria-labelledby="delete-title"
      aria-describedby="delete-description"
      @cancel.prevent="cancelDelete"
      @keydown.esc.stop.prevent="cancelDelete"
    >
      <h3 id="delete-title">{{ t('history.deletion.title') }}</h3>
      <p>
        {{ t('measurement.result.startedAt') }} ·
        {{
          d(target.startedAt, {
            key: 'measurement',
            timeZone: target.timeZone,
            timeZoneName: 'longOffset',
            second: '2-digit',
          })
        }}
      </p>
      <p>
        {{ t('counter.in') }} {{ target.totalIn }} / {{ t('counter.out') }} {{ target.totalOut }}
      </p>
      <p id="delete-description">{{ t('history.deletion.warning') }}</p>
      <div class="history-actions">
        <button ref="cancel" type="button" :disabled="deleting" @click="cancelDelete">
          {{ t('common.cancel') }}
        </button>
        <button type="button" class="confirm-delete" :disabled="deleting" @click="confirmDelete">
          {{ t('history.deletion.confirm') }}
        </button>
      </div>
    </dialog>
  </section>
</template>

<style scoped>
.measurement-history {
  margin-top: 1rem;
  padding: 1rem;
  border: 1px solid #cbd5e1;
  border-radius: 0.875rem;
  background: white;
}
h2 {
  margin: 0;
}
h2 button {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  width: 100%;
  min-width: 0;
  scroll-margin-block: 0.5rem;
  overflow-wrap: anywhere;
  border: 0;
  padding: 0;
  font-weight: inherit;
  text-align: start;
}
h2 button span {
  flex: none;
  color: #475569;
}
.history-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.5rem;
  margin: 1rem 0;
}
.history-list {
  list-style: none;
  padding: 0;
  margin: 0;
}
.history-list li {
  border-top: 1px solid #cbd5e1;
  padding: 1rem 0;
}
.history-list li > button,
#history-minutes {
  margin-top: 1rem;
}
.interval-selector {
  display: inline-flex;
  flex-wrap: wrap;
  max-width: 100%;
  align-items: center;
  gap: 0.5rem;
  margin-bottom: 0.75rem;
}
.interval-selector select {
  max-width: 100%;
  padding-inline: 0.5rem;
  scroll-margin-block: 0.5rem;
}
.minute-table {
  overflow-x: auto;
}
table {
  width: 100%;
  border-collapse: collapse;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
th,
td {
  text-align: end;
  padding: 0.6rem;
  border-bottom: 1px solid #cbd5e1;
}
th:first-child {
  text-align: start;
}
tbody th {
  font-weight: normal;
}
dialog {
  box-sizing: border-box;
  width: min(28rem, calc(100% - 2rem));
  padding: 1.25rem;
  border: 1px solid #94a3b8;
  border-radius: 0.875rem;
}
dialog::backdrop {
  background: rgb(15 23 42 / 55%);
}
dialog h3 {
  margin-top: 0;
}
dialog .history-actions {
  justify-content: flex-end;
  margin-bottom: 0;
}
dialog button,
.delete-button {
  min-height: 44px;
}
.delete-button {
  margin-top: 1rem;
  color: #991b1b;
}
.confirm-delete {
  color: white;
  background: #991b1b;
}
</style>
