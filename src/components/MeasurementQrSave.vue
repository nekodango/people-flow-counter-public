<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { migrateQrImportStorage, openExistingQrDatabase } from '@/storage/measurementDatabase'
import { lookupQrImport, saveQrImport } from '@/storage/measurementQrImport'
import {
  qrError,
  qrImportListRevision,
  qrWriteBusy,
  useQrImportText,
} from '@/presentation/measurementQrImportUi'
import type { MeasurementQrTransferV1 } from '@/types/measurementQr'
import type { QrImportHeader } from '@/types/measurementQrImport'

const props = defineProps<{
  result: MeasurementQrTransferV1
  receivedAt: number
  blocked: boolean
}>()
defineEmits<{ detail: [id: string] }>()
const { t, d } = useI18n({ useScope: 'global' })
const qr = useQrImportText()
const message = ref('ready')
const header = shallowRef<QrImportHeader>()
const confirm = ref(false)
const committed = ref(false)
let generation = 0
onBeforeUnmount(() => ++generation)
onMounted(async () => {
  const current = generation
  let db: IDBDatabase | null = null
  try {
    db = await openExistingQrDatabase()
    if (current !== generation) return
    const found = await lookupQrImport(db, props.result.sessionId)
    if (current !== generation) return
    if (found.status === 'qr-import') {
      header.value = found.header
      message.value = 'existing'
    } else if (found.status === 'local-session') message.value = found.status
  } catch (error) {
    if (current === generation) message.value = qrError(error, 'readError')
  } finally {
    db?.close()
  }
})

async function save(confirmed: boolean) {
  if (props.blocked || qrWriteBusy.value || committed.value || confirmed !== confirm.value) return
  const current = ++generation
  qrWriteBusy.value = true
  message.value = 'saving'
  confirm.value = false
  let db: IDBDatabase | null = null
  try {
    db = await openExistingQrDatabase()
    if (current !== generation || props.blocked) return
    if (db?.version !== 2) {
      db?.close()
      if (!confirmed) {
        confirm.value = true
        return
      }
      await migrateQrImportStorage()
      if (current !== generation || props.blocked) return
      db = await openExistingQrDatabase()
    }
    if (current !== generation || props.blocked) return
    if (!db) throw new Error('Database unavailable after migration')
    const outcome = await saveQrImport(db, props.result, props.receivedAt)
    if (outcome.status === 'saved') qrImportListRevision.value++
    if (current !== generation) return
    message.value = outcome.status
    header.value = 'header' in outcome ? outcome.header : undefined
    committed.value = outcome.status === 'saved'
  } catch (error) {
    if (current === generation) message.value = qrError(error, 'saveError')
  } finally {
    db?.close()
    qrWriteBusy.value = false
    if (current === generation && message.value === 'saving') message.value = 'ready'
  }
}
</script>
<template>
  <section class="qr-save">
    <p>
      {{ qr('received') }} ·
      {{ d(receivedAt, { key: 'measurement', timeZoneName: 'longOffset', second: '2-digit' }) }}
    </p>
    <p role="status">{{ qr(message) }}</p>
    <template v-if="header">
      <p>
        {{ qr('storedVersion', { revision: header.revision, minutes: header.intervalMinutes }) }} /
        {{ qr('incomingVersion', { revision: result.revision, minutes: result.intervalMinutes }) }}
      </p>
      <button @click="$emit('detail', result.sessionId)">{{ qr('savedDetail') }}</button>
    </template>
    <template v-if="confirm">
      <p>{{ qr('migrate') }}</p>
      <button @click="confirm = false">{{ t('common.cancel') }}</button>
      <button :disabled="blocked || qrWriteBusy" @click="save(true)">{{ qr('confirm') }}</button>
    </template>
    <button v-else :disabled="blocked || qrWriteBusy || committed" @click="save(false)">
      {{ qr('save') }}
    </button>
  </section>
</template>
