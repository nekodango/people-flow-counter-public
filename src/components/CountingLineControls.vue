<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import type { LineEditingMode } from '@/composables/useCountingLine'

const { t } = useI18n({ useScope: 'global' })

const props = withDefaults(
  defineProps<{
    editingMode: LineEditingMode
    canEditLine: boolean
    lineEditingGateReason?: 'preparing' | 'optimizing' | null
    configurationLocked?: boolean
    countPaused: boolean
    validationError: string | null
  }>(),
  {
    lineEditingGateReason: null,
    configurationLocked: false,
  },
)

const emit = defineEmits<{
  begin: []
  reverse: []
  confirm: []
  cancel: []
}>()

const settingButton = ref<HTMLButtonElement | null>(null)
const controlsElement = ref<HTMLElement | null>(null)
const isEditing = computed(() => props.editingMode !== 'inactive')
const isPreview = computed(() => props.editingMode === 'preview')
const editorDescription = computed(() =>
  props.validationError ? 'line-editing-status line-validation-error' : 'line-editing-status',
)

function focusSettingButton(): HTMLButtonElement | null {
  settingButton.value?.focus({ preventScroll: true })
  return settingButton.value
}

function focusEditor(): HTMLElement | null {
  controlsElement.value?.focus({ preventScroll: true })
  return controlsElement.value
}

defineExpose({ focusEditor, focusSettingButton })
</script>

<template>
  <section
    ref="controlsElement"
    class="counting-line-controls"
    :class="{ 'counting-line-controls--editing': isEditing }"
    :tabindex="isEditing ? -1 : undefined"
    :aria-describedby="isEditing ? editorDescription : undefined"
    aria-labelledby="line-setting-heading"
  >
    <h3 id="line-setting-heading">{{ t('line.heading') }}</h3>

    <template v-if="!isEditing">
      <p class="line-counting-hint">{{ t('line.description') }}</p>
      <button
        ref="settingButton"
        type="button"
        class="line-setting-button"
        :disabled="!canEditLine || configurationLocked"
        :aria-describedby="lineEditingGateReason ? 'line-setting-gate-description' : undefined"
        @click="emit('begin')"
      >
        {{ t('line.edit') }}
      </button>
      <p
        v-if="lineEditingGateReason"
        id="line-setting-gate-description"
        class="line-setting-gate-description"
      >
        <template v-if="lineEditingGateReason === 'preparing'">
          {{ t('line.gate.preparing') }}
        </template>
        <template v-else>{{ t('line.gate.optimizing') }}</template>
      </p>
      <button
        type="button"
        class="reverse-direction-button"
        :disabled="configurationLocked"
        @click="emit('reverse')"
      >
        {{ t('line.reverseDirection') }}
      </button>
    </template>

    <template v-else>
      <div
        id="line-editing-status"
        class="line-setting-status"
        role="status"
        aria-live="polite"
        aria-atomic="true"
      >
        <strong>{{ t('line.editing') }}</strong>
        <span>{{ countPaused ? t('line.pauseCounting') : t('line.preparingToPause') }}</span>
        <p class="line-setting-guide">
          <template v-if="isPreview">{{ t('line.guide.preview') }}</template>
          <template v-else>{{ t('line.guide.draw') }}</template>
        </p>
      </div>

      <p
        v-if="validationError"
        id="line-validation-error"
        class="line-validation-error"
        role="alert"
      >
        {{ validationError }}
      </p>

      <div class="button-row">
        <button v-if="isPreview" type="button" class="confirm-line-button" @click="emit('confirm')">
          {{ t('line.confirm') }}
        </button>
        <button type="button" class="cancel-line-button" @click="emit('cancel')">
          {{ t('line.cancel') }}
        </button>
      </div>
    </template>
  </section>
</template>

<style scoped>
.counting-line-controls {
  /* Allow room for “counting” plus button padding and borders. The 34% floor
     caps the grid at two tracks even when the heading spans the entire row.
     Keep the absolute preparation hint anchored to the workspace grid. */
  --line-button-width: 6.375rem;
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(clamp(34%, var(--line-button-width), 100%), 1fr));
  gap: 0.75rem;
  padding: 1rem;
  border: 1px solid #cbd5e1;
  border-radius: 0.75rem;
  background: #f8fafc;
}

.counting-line-controls h3,
.line-counting-hint,
.line-setting-gate-description,
.line-setting-guide,
.line-validation-error {
  margin: 0;
}

.counting-line-controls h3 {
  grid-column: 1 / -1;
}

.line-counting-hint {
  grid-column: 1 / -1;
  color: #64748b;
  font-size: 0.8rem;
  line-height: 1.4;
}

.line-setting-gate-description {
  grid-column: 1 / -1;
  color: #475569;
  font-size: 0.8rem;
  line-height: 1.4;
}

.counting-line-controls--editing {
  grid-template-columns: 1fr;
}

.counting-line-controls--editing:focus-visible {
  outline: 3px solid #2563eb;
  outline-offset: 3px;
}

.line-setting-button,
.reverse-direction-button {
  width: 100%;
  min-width: 0;
}

.counting-line-controls button {
  overflow-wrap: anywhere;
}

.line-setting-status {
  display: grid;
  gap: 0.25rem;
  color: #334155;
}

.counting-line-controls--editing .line-setting-status,
.counting-line-controls--editing .line-validation-error,
.counting-line-controls--editing .button-row {
  grid-column: 1;
}

.line-setting-status span,
.line-setting-guide {
  font-size: 0.9rem;
}

.line-validation-error {
  color: #b91c1c;
  font-size: 0.9rem;
  font-weight: 600;
}

.confirm-line-button {
  border-color: #2563eb;
  background: #2563eb;
  color: #ffffff;
}

.button-row {
  display: flex;
  flex-wrap: wrap;
  gap: 0.75rem;
}

.button-row button {
  flex: 1 1 var(--line-button-width);
}

@media (max-width: 959px) {
  .counting-line-controls {
    padding: 0.875rem;
  }

  .button-row button {
    min-width: 0;
  }
}

@media (max-width: 640px) {
  .counting-line-controls {
    gap: 0.625rem;
    padding: 0.75rem;
  }
}

@media (orientation: landscape) and (max-height: 600px) and (max-width: 959px) {
  .counting-line-controls {
    gap: 0.5rem;
    padding: 0.625rem;
  }

  .line-setting-status span,
  .line-setting-guide {
    font-size: 0.825rem;
  }
}
</style>
