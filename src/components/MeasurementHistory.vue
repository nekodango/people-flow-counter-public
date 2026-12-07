<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'
import MeasurementHistorySummary from '@/components/MeasurementHistorySummary.vue'
import { getSession, listSessions, openMeasurementHistory } from '@/storage/measurementHistory'
import type { MeasurementHistoryDetail, StoredSessionV1 } from '@/types/measurementHistory'

type View =
  | { kind: 'closed' | 'loading' | 'error' | 'missing' }
  | { kind: 'list'; sessions: StoredSessionV1[] }
  | { kind: 'detail'; detail: MeasurementHistoryDetail }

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
const minutes = computed(() => (view.value.kind === 'detail' ? view.value.detail.minutes : []))
const shownMinutes = computed(() =>
  minutes.value.slice(page.value * pageSize, (page.value + 1) * pageSize),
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

async function load(id: string | null) {
  const current = ++request
  selectedId.value = id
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
    if (current === request) view.value = result
  } catch {
    if (current === request) view.value = { kind: 'error' }
  } finally {
    db?.close()
  }
}

function toggleHistory() {
  if (view.value.kind === 'closed') {
    void load(null)
  } else {
    ++request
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

onBeforeUnmount(() => {
  ++request
})
</script>

<template>
  <section class="measurement-history" aria-labelledby="history-heading">
    <h2 id="history-heading">
      <button
        ref="toggle"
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
        <button v-if="selectedId !== null" ref="back" type="button" @click="showList">
          {{ t('history.back') }}
        </button>
        <button type="button" @click="load(selectedId)">{{ t('history.refresh') }}</button>
      </div>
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
      <template v-else-if="view.kind === 'detail'">
        <h3>{{ t('history.details') }}</h3>
        <MeasurementHistorySummary :session="view.detail.session" detailed />
        <h3 id="history-minutes">{{ t('history.minutes') }}</h3>
        <div v-if="minutes.length > pageSize" class="history-actions minute-pages">
          <button type="button" :disabled="page === 0" @click="page--">
            {{ t('history.previous') }}
          </button>
          <span role="status">{{ page + 1 }} / {{ Math.ceil(minutes.length / pageSize) }}</span>
          <button type="button" :disabled="(page + 1) * pageSize >= minutes.length" @click="page++">
            {{ t('history.next') }}
          </button>
        </div>
        <p v-if="!minutes.length">{{ t('history.noMinutes') }}</p>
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
                <th scope="col">{{ t('history.minute') }}</th>
                <th scope="col">{{ t('counter.in') }}</th>
                <th scope="col">{{ t('counter.out') }}</th>
                <th scope="col">{{ t('history.measured') }}</th>
                <th scope="col">{{ t('history.observed') }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="row in shownMinutes" :key="row.minuteStart">
                <th scope="row">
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
              </tr>
            </tbody>
          </table>
        </div>
      </template>
    </div>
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
  width: 100%;
  border: 0;
  padding: 0;
  font-weight: inherit;
  text-align: start;
}
h2 button span {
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
</style>
