import { onScopeDispose, readonly, ref, shallowRef } from 'vue'

import type { DemoPlaybackStatus, DemoVideoError, DemoVideoErrorCode } from '@/types/videoSource'

const MEDIA_ERROR_DECODE = 3

export interface UseDemoPlaybackOptions {
  readonly onEnded?: () => void
}

function createDemoVideoError(code: DemoVideoErrorCode): DemoVideoError {
  return Object.freeze({ code })
}

function classifyMediaError(error: MediaError | null): DemoVideoErrorCode {
  return error?.code === MEDIA_ERROR_DECODE ? 'decode-failed' : 'load-failed'
}

function isMediaReady(video: HTMLVideoElement): boolean {
  return (
    video.readyState >= HTMLMediaElement.HAVE_METADATA &&
    video.videoWidth > 0 &&
    video.videoHeight > 0
  )
}

export function useDemoPlayback(options: UseDemoPlaybackOptions = {}) {
  const status = ref<DemoPlaybackStatus>('idle')
  const error = ref<DemoVideoError | null>(null)
  const videoElement = shallowRef<HTMLVideoElement | null>(null)

  let bindingVersion = 0
  let cancelPendingRewind: (() => void) | null = null

  function cancelRewind(): void {
    cancelPendingRewind?.()
    cancelPendingRewind = null
  }

  function pauseElement(video: HTMLVideoElement): void {
    try {
      video.pause()
    } catch {
      // A detached media element can reject pause during cleanup; it is already unusable.
    }
  }

  function bindVideoElement(video: HTMLVideoElement | null): void {
    if (video === videoElement.value) {
      if (video && status.value !== 'playing' && status.value !== 'error') {
        status.value = isMediaReady(video) ? 'ready' : 'loading'
      }
      return
    }

    bindingVersion += 1
    cancelRewind()
    const previousVideo = videoElement.value
    if (previousVideo && status.value === 'playing') pauseElement(previousVideo)

    videoElement.value = video
    error.value = null
    status.value = video ? (isMediaReady(video) ? 'ready' : 'loading') : 'idle'
  }

  function markMediaReady(video: HTMLVideoElement | null = videoElement.value): void {
    if (!video || video !== videoElement.value || !isMediaReady(video)) return
    if (status.value !== 'playing') status.value = 'ready'
    error.value = null
  }

  async function play(): Promise<boolean> {
    const video = videoElement.value
    if (!video) {
      error.value = createDemoVideoError('load-failed')
      status.value = 'error'
      return false
    }

    const currentVersion = bindingVersion
    try {
      await video.play()
      if (video !== videoElement.value || currentVersion !== bindingVersion) return false

      error.value = null
      status.value = 'playing'
      return true
    } catch {
      if (video !== videoElement.value || currentVersion !== bindingVersion) return false

      error.value = createDemoVideoError('playback-failed')
      status.value = 'error'
      return false
    }
  }

  function pause(): void {
    const video = videoElement.value
    if (!video) return

    pauseElement(video)
    if (status.value === 'playing') status.value = isMediaReady(video) ? 'ready' : 'loading'
  }

  function rewind(): Promise<boolean> {
    const video = videoElement.value
    if (!video) {
      error.value = createDemoVideoError('load-failed')
      status.value = 'error'
      return Promise.resolve(false)
    }

    cancelRewind()
    pauseElement(video)
    if (video.currentTime === 0) {
      error.value = null
      status.value = isMediaReady(video) ? 'ready' : 'loading'
      return Promise.resolve(true)
    }

    const currentVersion = bindingVersion
    status.value = 'loading'
    return new Promise<boolean>((resolve) => {
      let settled = false

      const finish = (rewound: boolean): void => {
        if (settled) return
        settled = true
        video.removeEventListener('seeked', handleSeeked)
        video.removeEventListener('error', handleError)
        if (cancelPendingRewind === cancel) cancelPendingRewind = null
        resolve(rewound)
      }
      const handleSeeked = (): void => {
        if (video !== videoElement.value || currentVersion !== bindingVersion) {
          finish(false)
          return
        }
        error.value = null
        status.value = isMediaReady(video) ? 'ready' : 'loading'
        finish(true)
      }
      const handleError = (): void => {
        if (video === videoElement.value && currentVersion === bindingVersion) {
          error.value = createDemoVideoError(classifyMediaError(video.error))
          status.value = 'error'
        }
        finish(false)
      }
      const cancel = (): void => finish(false)

      cancelPendingRewind = cancel
      video.addEventListener('seeked', handleSeeked, { once: true })
      video.addEventListener('error', handleError, { once: true })
      try {
        video.currentTime = 0
      } catch {
        error.value = createDemoVideoError('playback-failed')
        status.value = 'error'
        finish(false)
      }
    })
  }

  function handleEnded(video: HTMLVideoElement | null = videoElement.value): void {
    if (!video || video !== videoElement.value || status.value !== 'playing') return
    status.value = isMediaReady(video) ? 'ready' : 'loading'
    options.onEnded?.()
  }

  function handleMediaError(
    mediaError: MediaError | null,
    video: HTMLVideoElement | null = videoElement.value,
  ): void {
    if (!video || video !== videoElement.value) return
    cancelRewind()
    error.value = createDemoVideoError(classifyMediaError(mediaError))
    status.value = 'error'
  }

  onScopeDispose(() => {
    bindingVersion += 1
    cancelRewind()
    if (videoElement.value && status.value === 'playing') pauseElement(videoElement.value)
    videoElement.value = null
    error.value = null
    status.value = 'idle'
  })

  return {
    status: readonly(status),
    error: readonly(error),
    bindVideoElement,
    markMediaReady,
    play,
    pause,
    rewind,
    handleEnded,
    handleMediaError,
  }
}
