import { afterEach, expect, it, vi } from 'vitest'
import jsQR from 'jsqr'
import { scanMeasurementQr } from '@/presentation/measurementQrCamera'

vi.mock('jsqr', () => ({ default: vi.fn<typeof jsQR>() }))
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function camera() {
  const track = Object.assign(new EventTarget(), { stop: vi.fn<() => void>() })
  const stream = { getTracks: () => [track] }
  const getUserMedia = vi.fn<() => Promise<typeof stream>>(async () => stream)
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } })
  const video = Object.assign(document.createElement('video'), {
    play: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
  })
  Object.defineProperties(video, {
    videoWidth: { value: 1920 },
    videoHeight: { value: 1080 },
    readyState: { value: 4 },
  })
  return { track, stream, video, getUserMedia }
}

const normalVideo = { facingMode: { ideal: 'environment' } }
const highVideo = { ...normalVideo, width: { ideal: 1280 }, height: { ideal: 720 } }

it('uses the original constraints by default and releases media arriving after cancellation', async () => {
  const { track, video, getUserMedia } = camera()
  const controller = new AbortController()
  const request = scanMeasurementQr(
    video,
    controller.signal,
    vi.fn<() => void>(),
    vi.fn<() => void>(),
  )
  controller.abort()
  await request
  expect(getUserMedia).toHaveBeenCalledExactlyOnceWith({ audio: false, video: normalVideo })
  expect(track.stop).toHaveBeenCalledOnce()
  expect(video.play).not.toHaveBeenCalled()
})

it('requests the normal constraints once after high-resolution acquisition fails', async () => {
  const { track, video, getUserMedia } = camera()
  getUserMedia.mockRejectedValueOnce(new DOMException('unsupported', 'OverconstrainedError'))
  const controller = new AbortController()
  video.play.mockImplementationOnce(async () => {
    controller.abort()
  })
  const onFallback = vi.fn<() => void>()
  await scanMeasurementQr(video, controller.signal, vi.fn(), vi.fn(), {
    mode: 'high-resolution',
    onFallback,
  })
  expect(getUserMedia.mock.calls).toEqual([
    [{ audio: false, video: highVideo }],
    [{ audio: false, video: normalVideo }],
  ])
  expect(onFallback).toHaveBeenCalledOnce()
  expect(video.play).toHaveBeenCalledOnce()
  expect(video.srcObject).toBeNull()
  expect(track.stop).toHaveBeenCalledOnce()
})

it.each(['NotAllowedError', 'SecurityError', 'AbortError', 'InvalidStateError'])(
  'does not retry after %s',
  async (name) => {
    const { video, getUserMedia } = camera()
    const error = new DOMException('camera request stopped', name)
    getUserMedia.mockRejectedValueOnce(error)
    const onFallback = vi.fn<() => void>()
    await expect(
      scanMeasurementQr(video, new AbortController().signal, vi.fn(), vi.fn(), {
        mode: 'high-resolution',
        onFallback,
      }),
    ).rejects.toBe(error)
    expect(onFallback).not.toHaveBeenCalled()
    expect(getUserMedia).toHaveBeenCalledExactlyOnceWith({ audio: false, video: highVideo })
  },
)

it('does not fall back if the high-resolution request fails after stopping', async () => {
  const { video, getUserMedia } = camera()
  const error = new DOMException('unsupported', 'OverconstrainedError')
  getUserMedia.mockRejectedValueOnce(error)
  const controller = new AbortController()
  const request = scanMeasurementQr(video, controller.signal, vi.fn(), vi.fn(), {
    mode: 'high-resolution',
  })
  controller.abort()
  await expect(request).rejects.toBe(error)
  expect(getUserMedia).toHaveBeenCalledOnce()
})

it('releases a late fallback stream before starting another capture', async () => {
  const { track, stream, video, getUserMedia } = camera()
  let resolveFallback!: (value: typeof stream) => void
  const fallback = new Promise<typeof stream>((resolve) => {
    resolveFallback = resolve
  })
  getUserMedia
    .mockRejectedValueOnce(new DOMException('unsupported', 'OverconstrainedError'))
    .mockReturnValueOnce(fallback)
  const first = new AbortController()
  const previous = scanMeasurementQr(video, first.signal, vi.fn(), vi.fn(), {
    mode: 'high-resolution',
  })
  await vi.waitFor(() => expect(getUserMedia).toHaveBeenCalledTimes(2))
  first.abort()
  const next = new AbortController()
  const nextTrack = Object.assign(new EventTarget(), { stop: vi.fn<() => void>() })
  getUserMedia.mockImplementationOnce(async () => {
    expect(track.stop).toHaveBeenCalledOnce()
    next.abort()
    return { getTracks: () => [nextTrack] }
  })
  const restarted = scanMeasurementQr(video, next.signal, vi.fn(), vi.fn())
  expect(getUserMedia).toHaveBeenCalledTimes(2)
  resolveFallback(stream)
  await Promise.all([previous, restarted])
  expect(getUserMedia).toHaveBeenCalledTimes(3)
  expect(track.stop).toHaveBeenCalledOnce()
  expect(nextTrack.stop).toHaveBeenCalledOnce()
  expect(video.play).not.toHaveBeenCalled()
})

it.each(['normal', 'high-resolution'] as const)(
  'bounds pixel work and scan rate in %s mode, skips stale video and suppresses repeated symbols',
  async (mode) => {
    vi.useFakeTimers()
    const { video, track, getUserMedia } = camera()
    const read = vi
      .fn<CanvasRenderingContext2D['getImageData']>()
      .mockReturnValue({ data: new Uint8ClampedArray() } as ImageData)
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation((() => ({
      drawImage: vi.fn<() => void>(),
      getImageData: read,
    })) as unknown as typeof HTMLCanvasElement.prototype.getContext)
    vi.mocked(jsQR).mockReturnValue({ data: 'raw frame ' } as ReturnType<typeof jsQR>)
    const controller = new AbortController()
    const received = vi.fn<(raw: string) => void>()
    await scanMeasurementQr(video, controller.signal, received, vi.fn<() => void>(), { mode })
    expect(getUserMedia).toHaveBeenCalledExactlyOnceWith({
      audio: false,
      video: mode === 'normal' ? normalVideo : highVideo,
    })
    for (let i = 0; i < 60; i++) {
      video.currentTime += 1 / 60
      await vi.advanceTimersByTimeAsync(16)
    }
    expect(read).toHaveBeenCalledTimes(4)
    expect(read).toHaveBeenCalledWith(0, 0, 800, 450)
    await vi.advanceTimersByTimeAsync(5000)
    expect(read).toHaveBeenCalledTimes(5)
    expect(received).toHaveBeenCalledExactlyOnceWith('raw frame ')
    controller.abort()
    await vi.advanceTimersByTimeAsync(5000)
    expect(read).toHaveBeenCalledTimes(5)
    expect(track.stop).toHaveBeenCalledOnce()
    expect(video.srcObject).toBeNull()
  },
)
