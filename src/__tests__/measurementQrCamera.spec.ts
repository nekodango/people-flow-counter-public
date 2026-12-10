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

it('releases media arriving after cancellation', async () => {
  const { track, video } = camera()
  const controller = new AbortController()
  const request = scanMeasurementQr(
    video,
    controller.signal,
    vi.fn<() => void>(),
    vi.fn<() => void>(),
  )
  controller.abort()
  await request
  expect(track.stop).toHaveBeenCalledOnce()
  expect(video.play).not.toHaveBeenCalled()
})

it('bounds pixel work and scan rate, skips stale video and suppresses repeated symbols', async () => {
  vi.useFakeTimers()
  const { video, track } = camera()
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
  await scanMeasurementQr(video, controller.signal, received, vi.fn<() => void>())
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
})
