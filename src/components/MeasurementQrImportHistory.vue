<script setup lang="ts">
import {
  computed,
  shallowReactive,
  nextTick,
  onBeforeUnmount,
  ref,
  shallowRef,
  useTemplateRef,
  watch,
} from 'vue'
import { useI18n } from 'vue-i18n'
import { openExistingQrDatabase } from '@/storage/measurementDatabase'
import { deleteQrImport, getQrImport, listQrImports } from '@/storage/measurementQrImport'
import {
  qrError,
  qrImportListRevision,
  qrWriteBusy,
  useQrImportText,
} from '@/presentation/measurementQrImportUi'
import type { QrImportHeader, SavedQrImport } from '@/types/measurementQrImport'
import MeasurementHistorySummary from './MeasurementHistorySummary.vue'
import MeasurementQrCsv from './MeasurementQrCsv.vue'
import { qrSessionKey } from '@/domain/measurementQrCsv'
import { qrCsvBusy } from '@/presentation/measurementQrCsv'
import MeasurementQrResult from './MeasurementQrResult.vue'

const props = defineProps<{ blocked: boolean; csvBlocked?: boolean; initialId?: string }>()
const { t, d } = useI18n({ useScope: 'global' })
const qr = useQrImportText()
const list = shallowRef<QrImportHeader[]>([])
const detail = shallowRef<SavedQrImport | null>(null)
const selected = ref<string | null>(null)
const loading = ref(false)
const error = ref('')
const notice = ref('')
const page = ref(0)
const limit = 20
const chosen = shallowReactive(new Map<string, QrImportHeader>())
const matchingKeys = shallowReactive(new Map<string, string>())
const selection = computed(() => [...chosen.values()])
const visible = computed(() => list.value.slice(0, limit))
const other = computed(() =>
  selection.value.filter((h) => !visible.value.some((row) => row.sessionId === h.sessionId)),
)
const totalIntervals = computed(() => selection.value.reduce((sum, h) => sum + h.intervalCount, 0))
function deselect(id: string) {
  chosen.delete(id)
  matchingKeys.delete(id)
}
function clearSelection() {
  chosen.clear()
  matchingKeys.clear()
}
async function select(header: QrImportHeader) {
  if (loading.value || error.value || !visible.value.includes(header)) return
  if (chosen.has(header.sessionId)) return deselect(header.sessionId)
  const copy = Object.freeze({ ...header })
  chosen.set(copy.sessionId, copy)
  try {
    const key = await qrSessionKey(copy.sessionId)
    if (chosen.get(copy.sessionId) === copy) matchingKeys.set(copy.sessionId, key)
  } catch {
    // Preparation retries the digest and reports failures before offering a file.
  }
}
const dialog = useTemplateRef('dialog')
const cancel = useTemplateRef('cancel')
const confirmation = shallowRef<QrImportHeader | null>(null)
let generation = 0
onBeforeUnmount(() => ++generation)
function timestamp(ms: number) {
  return d(ms, {
    key: 'measurement',
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    timeZoneName: 'longOffset',
    second: '2-digit',
  })
}
function navigate(id: string | null) {
  notice.value = ''
  void load(id)
}
async function load(id: string | null, index = page.value) {
  const current = ++generation
  selected.value = id
  detail.value = null
  error.value = ''
  loading.value = true
  let db: IDBDatabase | null = null
  try {
    db = await openExistingQrDatabase()
    if (current !== generation) return
    if (id === null) {
      const headers = await listQrImports(db, index * limit, limit + 1)
      if (current !== generation) return
      page.value = index
      list.value = headers
    } else {
      const saved = await getQrImport(db, id)
      if (current !== generation) return
      detail.value = saved
      if (!saved) error.value = 'missing'
    }
  } catch (e) {
    if (current === generation) error.value = qrError(e, 'readError')
  } finally {
    db?.close()
    if (current === generation) loading.value = false
  }
}
watch(
  () => props.initialId,
  (id) => {
    clearSelection()
    void load(id ?? null, 0)
  },
  { immediate: true },
)

watch(qrImportListRevision, () => {
  if (selected.value === null) void load(null, 0)
})

async function ask() {
  if (props.blocked || qrCsvBusy.value || qrWriteBusy.value || !detail.value) return
  confirmation.value = detail.value.header
  await nextTick()
  dialog.value?.showModal()
  cancel.value?.focus()
}
async function remove() {
  const target = confirmation.value
  if (!target || props.blocked || qrCsvBusy.value || qrWriteBusy.value) return
  const current = generation
  qrWriteBusy.value = true
  notice.value = ''
  let db: IDBDatabase | null = null
  try {
    db = await openExistingQrDatabase()
    if (current !== generation || props.blocked) return
    const status = db ? await deleteQrImport(db, target) : 'missing'
    if (current !== generation) return
    notice.value = status
    await load(null, 0)
  } catch (e) {
    if (current === generation) {
      notice.value = qrError(e, 'deleteError')
      await load(target.sessionId)
    }
  } finally {
    db?.close()
    qrWriteBusy.value = false
    confirmation.value = null
  }
}
</script>
<template>
  <section class="qr-history" :aria-label="qr('history')">
    <button v-if="selected !== null" @click="navigate(null)">
      {{ t('history.back') }}
    </button>
    <button @click="navigate(selected)">
      {{ t('history.refresh') }}
    </button>
    <p v-if="notice" role="status">{{ qr(notice) }}</p>
    <p v-if="loading" role="status">{{ t('history.loading') }}</p>
    <p v-else-if="error" role="alert">{{ qr(error) }}</p>
    <template v-else-if="detail">
      <p>{{ qr('source') }} · {{ qr('revision') }} {{ detail.header.revision }}</p>
      <p>{{ qr('received') }} · {{ timestamp(detail.header.receivedAt) }}</p>
      <p>{{ qr('stored') }} · {{ timestamp(detail.header.savedAt) }}</p>
      <MeasurementQrResult :result="detail.transfer" saved>
        <MeasurementQrCsv
          v-if="!confirmation"
          :header="detail.header"
          :blocked="blocked || !!csvBlocked"
        />
      </MeasurementQrResult>
      <button :disabled="blocked || qrCsvBusy || qrWriteBusy" @click="ask">
        {{ qr('delete') }}
      </button>
    </template>
    <template v-else>
      <p role="status">
        {{ qr('selected') }} · {{ selection.length }} / {{ qr('intervals') }} ·
        {{ totalIntervals }} / {{ qr('other') }} · {{ other.length }}
      </p>
      <div v-for="h in other" :key="h.sessionId">
        <button @click="deselect(h.sessionId)">
          {{ qr('remove') }} · {{ timestamp(h.startedAt) }} ·
          {{ t('history.intervalOption', h.intervalMinutes) }} ·
          {{ matchingKeys.get(h.sessionId)?.slice(0, 16) }}
        </button>
      </div>
      <button :disabled="!selection.length" @click="clearSelection">{{ qr('clear') }}</button>
      <MeasurementQrCsv :selection="selection" :blocked="blocked || !!csvBlocked" />
      <button v-if="selection.length" @click="clearSelection">{{ qr('end') }}</button>
      <p v-if="!list.length">{{ qr('empty') }}</p>
      <ul v-else>
        <li v-for="h in visible" :key="h.entryId">
          <p>
            {{ qr('source') }} · {{ t('history.intervalOption', h.intervalMinutes) }} ·
            {{ qr('stored') }} {{ timestamp(h.savedAt) }}
          </p>
          <MeasurementHistorySummary :session="h" show-total />
          <label
            ><input type="checkbox" :checked="chosen.has(h.sessionId)" @change="select(h)" />{{
              qr('select')
            }}</label
          >
          <p
            v-if="chosen.has(h.sessionId) && chosen.get(h.sessionId)?.entryId !== h.entryId"
            role="alert"
          >
            {{ qr('stale') }}
          </p>
          <button @click="navigate(h.sessionId)">
            {{ t('history.details') }}
          </button>
        </li>
      </ul>
      <button v-if="page > 0" @click="load(null, page - 1)">{{ t('history.previous') }}</button>
      <button v-if="list.length > limit" @click="load(null, page + 1)">
        {{ t('history.next') }}
      </button>
    </template>
    <dialog
      v-if="confirmation"
      ref="dialog"
      :aria-label="qr('ask')"
      @cancel.prevent="!qrWriteBusy && (confirmation = null)"
    >
      <h3>{{ qr('ask') }}</h3>
      <p>
        {{ confirmation.sessionId }} · {{ timestamp(confirmation.savedAt) }} ·
        {{ t('history.intervalOption', confirmation.intervalMinutes) }}
      </p>
      <p>
        IN {{ confirmation.totalIn }} / OUT {{ confirmation.totalOut }} · {{ t('counter.total') }}
        {{ BigInt(confirmation.totalIn) + BigInt(confirmation.totalOut) }}
      </p>
      <button ref="cancel" :disabled="qrWriteBusy" @click="confirmation = null">
        {{ t('common.cancel') }}
      </button>
      <button :disabled="blocked || qrCsvBusy || qrWriteBusy" @click="remove">
        {{ t('history.deletion.confirm') }}
      </button>
    </dialog>
  </section>
</template>
<style scoped>
.qr-history {
  padding: 1rem;
  background: white;
  overflow-wrap: anywhere;
}
li {
  padding-block: 0.8rem;
}
dialog {
  max-width: min(30rem, 90vw);
}
label {
  display: inline-flex;
  align-items: center;
  min-height: 44px;
}
button {
  min-height: 44px;
}
</style>
