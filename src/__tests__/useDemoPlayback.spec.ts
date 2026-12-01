import { effectScope } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { useDemoPlayback } from '@/composables/useDemoPlayback'

function createVideo(ready = true, currentTime = 0): HTMLVideoElement {
  const video = document.createElement('video')
  Object.defineProperties(video, {
    readyState: {
      configurable: true,
      value: ready ? HTMLMediaElement.HAVE_METADATA : HTMLMediaElement.HAVE_NOTHING,
    },
    videoWidth: { configurable: true, value: ready ? 1280 : 0 },
    videoHeight: { configurable: true, value: ready ? 720 : 0 },
    currentTime: { configurable: true, writable: true, value: currentTime },
    play: { configurable: true, value: vi.fn<() => Promise<void>>().mockResolvedValue(undefined) },
    pause: { configurable: true, value: vi.fn<() => void>() },
  })
  return video
}

function createPlayback(onEnded?: () => void) {
  const scope = effectScope()
  let playback!: ReturnType<typeof useDemoPlayback>
  scope.run(() => {
    playback = useDemoPlayback(onEnded ? { onEnded } : {})
  })
  return { playback, scope }
}

describe('useDemoPlayback', () => {
  afterEach(() => vi.restoreAllMocks())

  it('moves from idle through media loading to metadata readiness', () => {
    const { playback, scope } = createPlayback()
    const video = createVideo(false)

    expect(playback.status.value).toBe('idle')
    expect(playback.error.value).toBeNull()

    playback.bindVideoElement(video)
    expect(playback.status.value).toBe('loading')

    Object.defineProperties(video, {
      readyState: { configurable: true, value: HTMLMediaElement.HAVE_METADATA },
      videoWidth: { configurable: true, value: 1280 },
      videoHeight: { configurable: true, value: 720 },
    })
    playback.markMediaReady(video)

    expect(playback.status.value).toBe('ready')
    expect(playback.error.value).toBeNull()
    scope.stop()
  })

  it('plays and pauses only the bound Demo media element', async () => {
    const { playback, scope } = createPlayback()
    const video = createVideo()
    playback.bindVideoElement(video)

    await expect(playback.play()).resolves.toBe(true)
    expect(video.play).toHaveBeenCalledOnce()
    expect(playback.status.value).toBe('playing')

    playback.pause()
    expect(video.pause).toHaveBeenCalledOnce()
    expect(playback.status.value).toBe('ready')
    scope.stop()
  })

  it('stores a stable code when playback is rejected', async () => {
    const { playback, scope } = createPlayback()
    const video = createVideo()
    vi.mocked(video.play).mockRejectedValueOnce(new DOMException('blocked', 'NotAllowedError'))
    playback.bindVideoElement(video)

    await expect(playback.play()).resolves.toBe(false)

    expect(playback.status.value).toBe('error')
    expect(playback.error.value).toEqual({ code: 'playback-failed' })
    expect(playback.error.value).not.toHaveProperty('message')
    scope.stop()
  })

  it.each([
    [3, 'decode-failed'],
    [2, 'load-failed'],
    [4, 'load-failed'],
    [null, 'load-failed'],
  ] as const)('maps media error code %s to %s', (mediaCode, expectedCode) => {
    const { playback, scope } = createPlayback()
    const video = createVideo()
    playback.bindVideoElement(video)

    playback.handleMediaError(mediaCode === null ? null : ({ code: mediaCode } as MediaError))

    expect(playback.status.value).toBe('error')
    expect(playback.error.value).toEqual({ code: expectedCode })
    scope.stop()
  })

  it('pauses and rewinds to zero before reporting ready', async () => {
    const { playback, scope } = createPlayback()
    const video = createVideo(true, 12)
    playback.bindVideoElement(video)

    const rewound = playback.rewind()

    expect(video.pause).toHaveBeenCalledOnce()
    expect(video.currentTime).toBe(0)
    expect(playback.status.value).toBe('loading')
    video.dispatchEvent(new Event('seeked'))

    await expect(rewound).resolves.toBe(true)
    expect(playback.status.value).toBe('ready')
    scope.stop()
  })

  it('reports ended through a media-only callback without creating domain state', async () => {
    const onEnded = vi.fn<() => void>()
    const { playback, scope } = createPlayback(onEnded)
    const video = createVideo()
    playback.bindVideoElement(video)
    await playback.play()

    playback.handleEnded(video)
    playback.handleEnded(video)

    expect(onEnded).toHaveBeenCalledOnce()
    expect(playback.status.value).toBe('ready')
    scope.stop()
  })

  it('ignores stale events and cleans up active playback when its scope ends', async () => {
    const onEnded = vi.fn<() => void>()
    const { playback, scope } = createPlayback(onEnded)
    const firstVideo = createVideo()
    const secondVideo = createVideo()
    playback.bindVideoElement(firstVideo)
    await playback.play()
    playback.bindVideoElement(secondVideo)

    playback.handleEnded(firstVideo)
    expect(onEnded).not.toHaveBeenCalled()

    await playback.play()
    scope.stop()

    expect(secondVideo.pause).toHaveBeenCalledOnce()
    expect(playback.status.value).toBe('idle')
    expect(playback.error.value).toBeNull()
  })
})
