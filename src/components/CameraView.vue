<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import type { VideoSource } from '@/types/videoSource'

const { t } = useI18n({ useScope: 'global' })

const props = defineProps<{
  source: VideoSource
  mirrored: boolean
}>()

const emit = defineEmits<{
  'video-change': [video: HTMLVideoElement | null]
  'demo-ended': []
  'demo-error': [error: MediaError | null]
}>()

const videoElement = ref<HTMLVideoElement | null>(null)
const videoAspectRatio = ref('16 / 9')
let sourceChangeVersion = 0
let disposed = false

interface VideoSourceIdentity {
  readonly kind: VideoSource['kind']
  readonly stream: MediaStream | null
  readonly src: string
}

let requestedSourceIdentity: VideoSourceIdentity | null = null
let boundSourceIdentity: VideoSourceIdentity | null = null

const hasSource = computed(() =>
  props.source.kind === 'camera' ? props.source.stream !== null : props.source.src.length > 0,
)
const displayMirrored = computed(() => props.source.kind === 'camera' && props.mirrored)

function getSourceIdentity(): VideoSourceIdentity {
  return props.source.kind === 'camera'
    ? { kind: 'camera', stream: props.source.stream, src: '' }
    : { kind: 'demo', stream: null, src: props.source.src }
}

function isSameSource(
  first: VideoSourceIdentity | null,
  second: VideoSourceIdentity | null,
): boolean {
  return (
    first?.kind === second?.kind && first?.stream === second?.stream && first?.src === second?.src
  )
}

function detachSource(video: HTMLVideoElement): void {
  video.srcObject = null
  if (!video.hasAttribute('src')) return

  video.pause()
  video.removeAttribute('src')
  video.load()
}

function notifyVideoReady(): void {
  const video = videoElement.value
  if (video && video.videoWidth > 0 && video.videoHeight > 0) {
    videoAspectRatio.value = `${video.videoWidth} / ${video.videoHeight}`
  }

  if (
    boundSourceIdentity &&
    isSameSource(boundSourceIdentity, getSourceIdentity()) &&
    hasSource.value &&
    video &&
    video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA &&
    video.videoWidth > 0 &&
    video.videoHeight > 0
  ) {
    emit('video-change', video)
  }
}

watch(
  [
    () => props.source.kind,
    () => (props.source.kind === 'camera' ? props.source.stream : null),
    () => (props.source.kind === 'demo' ? props.source.src : ''),
  ],
  async () => {
    const nextIdentity = getSourceIdentity()
    if (isSameSource(requestedSourceIdentity, nextIdentity)) return

    requestedSourceIdentity = nextIdentity
    const currentVersion = ++sourceChangeVersion
    videoAspectRatio.value = '16 / 9'
    boundSourceIdentity = null
    emit('video-change', null)
    await nextTick()

    if (disposed || currentVersion !== sourceChangeVersion) return

    const video = videoElement.value
    if (video) {
      detachSource(video)
      if (nextIdentity.kind === 'camera') {
        video.srcObject = nextIdentity.stream
      } else if (nextIdentity.src) {
        video.src = nextIdentity.src
      }
      boundSourceIdentity = nextIdentity
      notifyVideoReady()
    }
  },
  { immediate: true, flush: 'post' },
)

function handleDemoEnded(): void {
  if (
    props.source.kind === 'demo' &&
    boundSourceIdentity?.kind === 'demo' &&
    isSameSource(boundSourceIdentity, getSourceIdentity())
  ) {
    emit('demo-ended')
  }
}

function handleDemoError(): void {
  if (
    props.source.kind === 'demo' &&
    boundSourceIdentity?.kind === 'demo' &&
    isSameSource(boundSourceIdentity, getSourceIdentity())
  ) {
    emit('demo-error', videoElement.value?.error ?? null)
  }
}

onBeforeUnmount(() => {
  disposed = true
  sourceChangeVersion += 1
  requestedSourceIdentity = null
  boundSourceIdentity = null
  emit('video-change', null)
  if (videoElement.value) {
    // Trackの停止はMediaStreamを所有するuseCameraだけが行う。
    detachSource(videoElement.value)
  }
})
</script>

<template>
  <div
    class="camera-stage"
    :class="{ 'camera-stage--empty': !hasSource }"
    :style="{ aspectRatio: hasSource ? videoAspectRatio : 'auto' }"
  >
    <video
      ref="videoElement"
      class="camera-video"
      :class="{ 'camera-video--mirrored': displayMirrored }"
      :autoplay="source.kind === 'camera'"
      muted
      playsinline
      preload="metadata"
      @canplay="notifyVideoReady"
      @loadedmetadata="notifyVideoReady"
      @resize="notifyVideoReady"
      @ended="handleDemoEnded"
      @error="handleDemoError"
    ></video>

    <slot v-if="!hasSource" name="empty">
      <p class="camera-placeholder">{{ t('camera.status.notInitialized') }}</p>
    </slot>

    <slot name="overlay"></slot>
  </div>
</template>

<style scoped>
.camera-stage {
  position: relative;
  overflow: hidden;
  width: 100%;
  max-height: min(70vh, 48rem);
  max-height: min(70dvh, 48rem);
  aspect-ratio: 16 / 9;
  border-radius: 0.75rem;
  background: #111827;
}

.camera-stage--empty {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  place-items: center;
  min-height: max-content;
}

/* Keep the usual capped 16:9 placeholder, but let its controls require more height. */
.camera-stage--empty::before {
  content: '';
  grid-area: 1 / 1;
  width: 100%;
  aspect-ratio: 16 / 9;
  max-height: inherit;
}

.camera-stage--empty .camera-video {
  position: absolute;
}

.camera-video {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: contain;
}

.camera-video--mirrored {
  transform: scaleX(-1);
}

.camera-placeholder {
  position: absolute;
  margin: 0;
  padding: 1rem;
  color: #d1d5db;
  text-align: center;
}
</style>
