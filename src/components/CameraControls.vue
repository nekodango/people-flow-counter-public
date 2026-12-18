<script setup lang="ts">
import { useI18n } from 'vue-i18n'

import type { CameraDevice, CameraFacingMode } from '@/types/camera'

const { t } = useI18n({ useScope: 'global' })

defineProps<{
  detectionError?: boolean
  devices: readonly CameraDevice[]
  selectedDeviceId: string
  facingMode: CameraFacingMode | null
  showDetectionOverlay: boolean
  cameraSettingsOpen: boolean
  controlsDisabled: boolean
  stopDisabled: boolean
}>()

const emit = defineEmits<{
  'device-change': [deviceId: string]
  'facing-mode-change': [facingMode: CameraFacingMode]
  'detection-overlay-change': [show: boolean]
  'settings-open-change': [open: boolean]
  stop: []
}>()

function handleDeviceChange(event: Event): void {
  const target = event.target
  if (target instanceof HTMLSelectElement && target.value) {
    emit('device-change', target.value)
  }
}

function handleDetectionOverlayChange(event: Event): void {
  const target = event.target
  if (target instanceof HTMLInputElement) {
    emit('detection-overlay-change', target.checked)
  }
}
</script>

<template>
  <section class="camera-controls" aria-labelledby="camera-controls-heading">
    <span v-if="detectionError" class="detection-error-hint" aria-hidden="true">
      ⚠ <span>{{ t('detection.status.unavailable') }}</span> ↓
    </span>
    <div class="camera-controls-heading">
      <h3 id="camera-controls-heading">{{ t('camera.controls.heading') }}</h3>
      <div class="camera-quick-controls">
        <label class="detection-overlay-toggle">
          <input
            type="checkbox"
            :checked="showDetectionOverlay"
            @change="handleDetectionOverlayChange"
          />
          <span>{{ t('camera.controls.detectionOverlay') }}</span>
        </label>
        <button
          type="button"
          class="camera-settings-toggle"
          :aria-expanded="cameraSettingsOpen"
          aria-controls="camera-settings-panel"
          @click="emit('settings-open-change', !cameraSettingsOpen)"
        >
          {{ t('camera.settings') }}
          <span aria-hidden="true">{{ cameraSettingsOpen ? '▲' : '▼' }}</span>
        </button>
      </div>
    </div>

    <div v-if="cameraSettingsOpen" id="camera-settings-panel" class="camera-settings-panel">
      <label class="field">
        <span>{{ t('camera.select.label') }}</span>
        <select
          :value="selectedDeviceId"
          :disabled="controlsDisabled || devices.length === 0"
          @change="handleDeviceChange"
        >
          <option value="" disabled>{{ t('camera.select.placeholder') }}</option>
          <option v-for="device in devices" :key="device.deviceId" :value="device.deviceId">
            {{ device.label }}
          </option>
        </select>
      </label>

      <fieldset class="facing-controls" :disabled="controlsDisabled">
        <legend>{{ t('camera.facing.label') }}</legend>
        <div class="button-row">
          <button
            type="button"
            :class="{ selected: facingMode === 'user' }"
            :aria-pressed="facingMode === 'user'"
            :aria-label="t('camera.action.switchFront')"
            @click="emit('facing-mode-change', 'user')"
          >
            {{ t('camera.facing.front') }}
          </button>
          <button
            type="button"
            :class="{ selected: facingMode === 'environment' }"
            :aria-pressed="facingMode === 'environment'"
            :aria-label="t('camera.action.switchRear')"
            @click="emit('facing-mode-change', 'environment')"
          >
            {{ t('camera.facing.rear') }}
          </button>
        </div>
      </fieldset>

      <button
        type="button"
        class="camera-stop-button"
        :disabled="stopDisabled"
        @click="emit('stop')"
      >
        {{ t('camera.stop') }}
      </button>
    </div>
  </section>
</template>

<style scoped>
.camera-controls {
  position: relative;
  container: camera-controls / inline-size;
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 0.75rem;
  padding: 1rem;
  border: 1px solid #cbd5e1;
  border-radius: 0.75rem;
  background: #f8fafc;
}

/* Point to the alert below the controls without covering a target or the video. */
.detection-error-hint {
  position: absolute;
  top: 0;
  left: 50%;
  transform: translate(-50%, -50%);
  width: max-content;
  padding-inline: 0.5rem;
  border-radius: 0.375rem;
  background: #991b1b;
  color: white;
  line-height: 1.2;
}

@container camera-controls (width < 20rem) {
  .detection-error-hint span {
    display: none;
  }
}

.camera-controls-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  grid-column: 1 / -1;
  flex-wrap: wrap;
}

.camera-quick-controls {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.5rem;
}

.camera-quick-controls,
.camera-settings-toggle,
.detection-overlay-toggle {
  min-width: 0;
  max-width: 100%;
  overflow-wrap: anywhere;
}

.camera-settings-panel {
  display: grid;
  grid-column: 1 / -1;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 0.75rem;
}

.camera-controls h3 {
  margin: 0;
}

.detection-overlay-toggle {
  display: inline-flex;
  align-items: center;
  min-height: 44px;
  gap: 0.5rem;
  font-weight: 600;
  cursor: pointer;
}

.detection-overlay-toggle input {
  flex-shrink: 0;
  width: 1.25rem;
  height: 1.25rem;
  margin: 0;
}

.field {
  display: grid;
  grid-column: 1 / -1;
  gap: 0.5rem;
  font-weight: 600;
}

.field select {
  width: 100%;
  padding: 0.5rem 0.75rem;
  border: 1px solid #94a3b8;
  border-radius: 0.5rem;
  background: #ffffff;
  color: #1f2937;
}

.facing-controls {
  padding: 0;
  border: 0;
}

.facing-controls legend {
  margin-bottom: 0.5rem;
  font-weight: 600;
}

.button-row {
  display: flex;
  flex-wrap: wrap;
  gap: 0.75rem;
}

.button-row button {
  flex: 1;
  min-width: 0;
}

.camera-stop-button {
  align-self: end;
  min-width: 6.5rem;
}

@container camera-controls (width < 18rem) {
  .camera-settings-panel {
    grid-template-columns: minmax(0, 1fr);
  }

  .button-row button {
    flex-basis: 6rem;
  }
}

@media (max-width: 959px) {
  .camera-controls {
    padding: 0.875rem;
  }
}

@media (max-width: 640px) {
  .camera-controls {
    gap: 0.625rem;
    padding: 0.75rem;
  }
}

@media (orientation: landscape) and (max-height: 600px) and (max-width: 959px) {
  .camera-controls {
    gap: 0.5rem;
    padding: 0.625rem;
  }

  .camera-controls-heading,
  .camera-quick-controls,
  .detection-overlay-toggle {
    gap: 0.375rem;
  }

  .field,
  .facing-controls legend {
    font-size: 0.875rem;
  }

  .button-row {
    gap: 0.375rem;
  }

  .camera-settings-panel {
    gap: 0.5rem;
  }
}
</style>
