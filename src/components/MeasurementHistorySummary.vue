<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import {
  MEASUREMENT_END_REASON_TRANSLATION_KEYS,
  MEASUREMENT_SOURCE_KIND_TRANSLATION_KEYS,
} from '@/presentation/measurementResultPresentation'
import type { StoredSessionV1 } from '@/types/measurementHistory'

const props = defineProps<{
  session: Pick<
    StoredSessionV1,
    | 'sessionId'
    | 'timeZone'
    | 'startedAt'
    | 'endedAt'
    | 'checkpointAt'
    | 'status'
    | 'endReason'
    | 'totalIn'
    | 'totalOut'
  > &
    Partial<Pick<StoredSessionV1, 'sourceKind'>>
  showTotal?: boolean
  detailed?: boolean
}>()
const { t, d } = useI18n({ useScope: 'global' })

// Each persisted direction is a safe integer, but their sum may exceed that range.
const total = computed(() => BigInt(props.session.totalIn) + BigInt(props.session.totalOut))

function timestamp(value: number) {
  return d(value, {
    key: 'measurement',
    timeZone: props.session.timeZone,
    timeZoneName: 'longOffset',
    second: '2-digit',
  })
}

function reason(value: StoredSessionV1['endReason']) {
  if (value === null) return t('history.unconfirmed')
  if (value === 'unexpected-close') return t('history.unexpectedClose')
  return t(MEASUREMENT_END_REASON_TRANSLATION_KEYS[value])
}
</script>

<template>
  <dl class="history-summary">
    <div v-if="detailed">
      <dt>{{ t('history.sessionId') }}</dt>
      <dd>{{ session.sessionId }}</dd>
    </div>
    <div>
      <dt>{{ t('measurement.result.startedAt') }}</dt>
      <dd>{{ timestamp(session.startedAt) }}</dd>
    </div>
    <div>
      <dt>{{ t('measurement.result.endedAt') }}</dt>
      <dd>{{ session.endedAt === null ? t('history.unknown') : timestamp(session.endedAt) }}</dd>
    </div>
    <div>
      <dt>{{ t('history.checkpoint') }}</dt>
      <dd>{{ timestamp(session.checkpointAt) }}</dd>
    </div>
    <div>
      <dt>{{ t('history.state') }}</dt>
      <dd>{{ t(`history.status.${session.status}`) }}</dd>
    </div>
    <div>
      <dt>{{ t('measurement.result.endReason') }}</dt>
      <dd>{{ reason(session.endReason) }}</dd>
    </div>
    <div v-if="session.sourceKind">
      <dt>{{ t('measurement.result.source') }}</dt>
      <dd>{{ t(MEASUREMENT_SOURCE_KIND_TRANSLATION_KEYS[session.sourceKind]) }}</dd>
    </div>
    <div v-if="detailed">
      <dt>{{ t('history.zone') }}</dt>
      <dd>{{ session.timeZone }}</dd>
    </div>
    <div>
      <dt>{{ t('counter.in') }}</dt>
      <dd>{{ session.totalIn }}</dd>
    </div>
    <div>
      <dt>{{ t('counter.out') }}</dt>
      <dd>{{ session.totalOut }}</dd>
    </div>
    <div v-if="detailed || showTotal">
      <dt>{{ t('counter.total') }}</dt>
      <dd>{{ total }}</dd>
    </div>
  </dl>
</template>

<style scoped>
.history-summary {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 13rem), 1fr));
  gap: 0.75rem 1.25rem;
  margin: 0;
  overflow-wrap: anywhere;
}
dt {
  color: #475569;
  font-size: 0.9rem;
}
dd {
  margin: 0.2rem 0 0;
  font-variant-numeric: tabular-nums;
}
</style>
