import { mount } from '@vue/test-utils'
import jsQR from 'jsqr'
import { afterEach, expect, it, vi } from 'vitest'
import MeasurementQrDiagnostics from '@/components/MeasurementQrDiagnostics.vue'
import { createTestI18nGlobal } from './testI18n'
import { diagnoseMeasurementQr } from '@/presentation/measurementQrDiagnostics'

vi.mock('jsqr', () => ({ default: vi.fn<typeof jsQR>() }))
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.mocked(jsQR).mockReset()
})

function camera(width: number, height: number) {
  const track = {
    readyState: 'live',
    label: 'camera2 0, facing back',
    getSettings: () => ({
      width,
      height,
      facingMode: 'environment',
      deviceId: 'private-device-id',
    }),
  }
  const video = document.createElement('video')
  Object.defineProperties(video, {
    videoWidth: { value: width },
    videoHeight: { value: height },
    readyState: { value: 2 },
    srcObject: { value: { getVideoTracks: () => [track] } },
  })
  video.currentTime = 4.25
  const draw = vi.fn<CanvasRenderingContext2D['drawImage']>()
  const read = vi
    .fn<CanvasRenderingContext2D['getImageData']>()
    .mockImplementation(
      (_x, _y, w, h) => ({ width: w, height: h, data: new Uint8ClampedArray() }) as ImageData,
    )
  const contexts = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation((() => ({
    drawImage: draw,
    getImageData: read,
  })) as unknown as typeof HTMLCanvasElement.prototype.getContext)
  return { video, track, draw, read, contexts }
}

it('captures once and decodes the frozen frame at three sizes with normal scanner options', async () => {
  const { video, draw, contexts } = camera(1920, 1080)
  const valid = 'PFC1:' + '0'.repeat(64) + ':0001:0001:00'
  const malformed = 'PFC1:private-not-a-valid-frame'
  vi.mocked(jsQR)
    .mockReturnValueOnce(null)
    .mockReturnValueOnce({ data: malformed } as ReturnType<typeof jsQR>)
    .mockReturnValueOnce({ data: valid } as ReturnType<typeof jsQR>)
  const pending = diagnoseMeasurementQr(video, new AbortController().signal)
  expect(draw).toHaveBeenCalledExactlyOnceWith(video, 0, 0, 1920, 1080)
  video.currentTime = 99
  const report = await pending
  const snapshot = contexts.mock.contexts[0]!
  expect(draw.mock.calls).toEqual([
    [video, 0, 0, 1920, 1080],
    [snapshot, 0, 0, 800, 450],
    [snapshot, 0, 0, 1280, 720],
  ])
  expect(report).toMatchObject({
    cameraLabel: 'camera2 0, facing back',
    settingsWidth: 1920,
    settingsHeight: 1080,
    facingMode: 'environment',
    videoWidth: 1920,
    videoHeight: 1080,
    currentTime: 4.25,
    analyses: [
      { target: 800, width: 800, height: 450, outcome: 'unreadable' },
      { target: 1280, width: 1280, height: 720, outcome: 'invalid' },
      { target: 'source', width: 1920, height: 1080, outcome: 'valid' },
    ],
  })
  for (const [i, row] of report.analyses.entries()) {
    expect(jsQR).toHaveBeenNthCalledWith(
      i + 1,
      expect.any(Uint8ClampedArray),
      row.width,
      row.height,
      { inversionAttempts: 'dontInvert' },
    )
    expect(row.elapsedMs).toBeGreaterThanOrEqual(0)
  }
  for (const secret of [valid, malformed, 'private-device-id'])
    expect(JSON.stringify(report)).not.toContain(secret)
  for (const canvas of contexts.mock.contexts) expect(canvas).toMatchObject({ width: 0, height: 0 })
})

it.each([
  [4096, 4096, 1440, 1440],
  [2160, 3840, 1080, 1920],
  [8192, 2048, 1920, 480],
])('caps the initial snapshot and all reads for a %i × %i video', async (w, h, sw, sh) => {
  const { video, draw, read } = camera(w, h)
  const report = await diagnoseMeasurementQr(video, new AbortController().signal)
  expect(draw.mock.calls[0]).toEqual([video, 0, 0, sw, sh])
  expect(report.analyses[2]).toMatchObject({ width: sw, height: sh })
  for (const [, , width, height] of read.mock.calls) {
    expect(Math.max(width, height)).toBeLessThanOrEqual(1920)
    expect(width * height).toBeLessThanOrEqual(1920 * 1080)
  }
})

it('does not upscale or repeat identical analyses, including when settings are unavailable', async () => {
  const { video, draw } = camera(360, 640)
  vi.spyOn(video.srcObject as MediaStream, 'getVideoTracks').mockReturnValue([
    { readyState: 'live', label: '' } as MediaStreamTrack,
  ])
  const report = await diagnoseMeasurementQr(video, new AbortController().signal)
  expect(report.cameraLabel).toBeUndefined()
  expect(report.settingsWidth).toBeUndefined()
  expect(draw).toHaveBeenCalledOnce()
  expect(jsQR).toHaveBeenCalledOnce()
  expect(report.analyses.map((row) => [row.width, row.height, row.reused, row.elapsedMs])).toEqual(
    [false, true, true].map((reused) => [360, 640, reused, report.analyses[0]!.elapsedMs]),
  )
})

it('refuses to use the last frame of a stopped camera', async () => {
  const { video, track, draw } = camera(1920, 1080)
  track.readyState = 'ended'
  await expect(diagnoseMeasurementQr(video, new AbortController().signal)).rejects.toThrow(
    'QR diagnostic frame unavailable',
  )
  expect(draw).not.toHaveBeenCalled()
  expect(jsQR).not.toHaveBeenCalled()
})

it('releases its canvases and skips remaining sizes if the camera stops between analyses', async () => {
  const { video, contexts } = camera(1920, 1080)
  const controller = new AbortController()
  vi.mocked(jsQR).mockImplementationOnce(() => {
    controller.abort()
    return null
  })
  await expect(diagnoseMeasurementQr(video, controller.signal)).rejects.toMatchObject({
    name: 'AbortError',
  })
  expect(jsQR).toHaveBeenCalledOnce()
  for (const canvas of contexts.mock.contexts) expect(canvas).toMatchObject({ width: 0, height: 0 })
})

it('runs once per explicit request, ignores overlapping clicks and displays only diagnostic fields', async () => {
  vi.useFakeTimers()
  const { video, track, draw } = camera(1920, 1080)
  track.label = "Morgan's iPhone Camera"
  const raw = 'PFC1:private-diagnostic-test'
  vi.mocked(jsQR).mockReturnValue({ data: raw } as ReturnType<typeof jsQR>)
  const wrapper = mount(MeasurementQrDiagnostics, {
    props: { video, signal: new AbortController().signal },
    global: createTestI18nGlobal('en'),
  })
  try {
    await vi.advanceTimersByTimeAsync(5000)
    expect(draw).not.toHaveBeenCalled()
    const button = wrapper.get('button').element
    button.click()
    button.click()
    await vi.advanceTimersByTimeAsync(5000)
    expect(jsQR).toHaveBeenCalledTimes(3)
    expect(wrapper.findAll('li')).toHaveLength(3)
    expect(wrapper.text()).toContain('jsQR · Decoded / PFC1 · Invalid')
    expect(wrapper.text()).not.toContain(raw)
    expect(wrapper.text()).not.toContain(track.label)
    expect(wrapper.text()).toContain('Label unavailable or withheld')
    expect(wrapper.find('canvas, img').exists()).toBe(false)
    button.click()
    await vi.advanceTimersByTimeAsync(5000)
    expect(jsQR).toHaveBeenCalledTimes(6)
  } finally {
    wrapper.unmount()
  }
})
