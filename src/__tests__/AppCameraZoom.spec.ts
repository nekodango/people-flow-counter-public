import { flushPromises, mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { pendingResult } from './testPendingResult'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Pose } from '@tensorflow-models/pose-detection'
import App from '@/App.vue'
import CameraControls from '@/components/CameraControls.vue'
import CountingLineOverlay from '@/components/CountingLineOverlay.vue'
import CounterPanel from '@/components/CounterPanel.vue'
import PoseOverlay from '@/components/PoseOverlay.vue'
import { createMoveNetDetector, type PoseDetectorLike } from '@/ml/createMoveNetDetector'
import { createTestI18nGlobal } from './testI18n'

vi.mock('@/ml/createMoveNetDetector', () => ({
  createMoveNetDetector: vi.fn<typeof createMoveNetDetector>(),
}))
const cleanup: (() => void)[] = []
beforeEach(() => {
  vi.useFakeTimers({
    toFake: ['performance', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'],
  })
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
  vi.stubGlobal('isSecureContext', true)
})
afterEach(() => {
  for (const dispose of cleanup.splice(0)) dispose()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})
function person(y: number): Pose[] {
  return [
    {
      id: 1,
      keypoints: [],
      score: 0.9,
      box: { xMin: 290, xMax: 350, yMin: y - 100, yMax: y, width: 60, height: 100 },
    },
  ]
}

async function app(supported = true) {
  const settings = { zoom: 1, deviceId: 'test-only', facingMode: 'environment' }
  const apply = vi.fn<(c: MediaTrackConstraints) => Promise<void>>(
    async (c: MediaTrackConstraints) => {
      settings.zoom = (c.advanced![0] as { zoom: number }).zoom
    },
  )
  const tracks: Array<EventTarget & { readyState: string }> = []
  const getUserMedia = vi.fn<MediaDevices['getUserMedia']>(async () => {
    const track = Object.assign(new EventTarget(), {
      readyState: 'live',
      muted: false,
      getSettings: () => ({ ...settings, zoom: supported ? settings.zoom : undefined }),
      getCapabilities: () => (supported ? { zoom: { min: 1, max: 8, step: 0.1 } } : {}),
      applyConstraints: apply,
      stop() {
        this.readyState = 'ended'
      },
    })
    tracks.push(track)
    return { getVideoTracks: () => [track], getTracks: () => [track] } as unknown as MediaStream
  })
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } })
  const estimate = vi.fn<PoseDetectorLike['estimatePoses']>().mockResolvedValue([])
  const reset = vi.fn<() => void>()
  const detector: PoseDetectorLike = {
    currentDimension: 256,
    estimatePoses: estimate,
    reset,
    dispose: vi.fn<() => void>(),
    reconfigureDimension: vi.fn<PoseDetectorLike['reconfigureDimension']>((dimension) => {
      Object.assign(detector, { currentDimension: dimension })
    }),
  }
  vi.mocked(createMoveNetDetector).mockResolvedValue(detector)
  const w = mount(App, { global: createTestI18nGlobal('ja') })
  cleanup.push(() => w.unmount())
  const video = w.get<HTMLVideoElement>('video').element
  const callbacks = new Map<number, VideoFrameRequestCallback>()
  let id = 0
  let number = 0
  const dimensions = { width: 640, height: 480 }
  Object.defineProperties(video, {
    readyState: { value: 4 },
    videoWidth: { get: () => dimensions.width },
    videoHeight: { get: () => dimensions.height },
    requestVideoFrameCallback: {
      value: (callback: VideoFrameRequestCallback) => {
        callbacks.set(++id, callback)
        return id
      },
    },
    cancelVideoFrameCallback: { value: (key: number) => callbacks.delete(key) },
  })
  async function frame(ms = 150) {
    vi.advanceTimersByTime(ms)
    const pending = [...callbacks.values()]
    callbacks.clear()
    number++
    for (const callback of pending)
      callback(performance.now(), { presentedFrames: number } as VideoFrameCallbackMetadata)
    await flushPromises()
  }
  const controls = () => w.getComponent(CameraControls)
  const overlay = () => w.getComponent(CountingLineOverlay)
  const panel = () => w.getComponent(CounterPanel)
  const session = () => w.get<HTMLButtonElement>('.measurement-session-button')
  async function open() {
    await w.get('.camera-start-button').trigger('click')
    await flushPromises()
    await w.get('video').trigger('canplay')
    await flushPromises()
    if (supported) for (let i = 0; i < 5; i++) await frame(200)
  }
  async function warm() {
    for (const dt of [150, 250, 250, 250, 250, 140, 140, 140, 140]) await frame(dt)
    expect(w.get<HTMLButtonElement>('.line-setting-button').element.disabled).toBe(false)
  }
  async function select(n: number) {
    await w.findAll('.zoom-levels button')[n - 1]!.trigger('click')
    await flushPromises()
  }
  async function settle() {
    await frame()
    await frame()
    await frame()
  }
  async function draw(short = false) {
    overlay().vm.$emit('draft-start', { x: 0.2, y: 0.5 })
    await nextTick()
    overlay().vm.$emit('draft-finish', { x: short ? 0.21 : 0.8, y: 0.5 })
    await nextTick()
  }
  async function crossing(reverse = false) {
    for (const [ms, y] of [
      [150, 320],
      [250, 320],
      [150, 160],
      [250, 160],
    ] as const) {
      estimate.mockResolvedValueOnce(person(reverse ? 480 - y : y))
      await frame(ms)
    }
  }
  await open()
  await warm()
  return {
    w,
    controls,
    panel,
    overlay,
    frame,
    open,
    session,
    select,
    settle,
    warm,
    draw,
    crossing,
    dimensions,
    detector,
    settings,
    getUserMedia,
    apply,
    estimate,
    reset,
    tracks,
    video,
    callbacks,
  }
}

it.each([true, false])(
  'preserves 1x IN/OUT events and unmodified acquisition (zoom supported=%s)',
  async (supported) => {
    const { getUserMedia, apply, session, crossing, w, panel, estimate, video } =
      await app(supported)
    expect(getUserMedia.mock.calls).toEqual([
      [{ audio: false, video: { facingMode: { ideal: 'environment' } } }],
    ])
    expect(session().element.disabled).toBe(false)
    const details = w.get<HTMLDetailsElement>('.debug-details')
    details.element.open = true
    await details.trigger('toggle')
    const startAt = performance.now()
    await session().trigger('click')
    await crossing()
    await crossing(true)
    const events = w.findAll('.crossing-event-log li').map((item) => item.text().split(' / '))
    expect(events).toEqual([
      ['A_TO_B', 'ID 1', String(startAt + 800) + ' ms'],
      ['B_TO_A', 'ID 1', String(startAt + 1600) + ' ms'],
    ])
    await session().trigger('click')
    expect(panel().props('latestResult')).toMatchObject({
      derivedCounts: { in: 1, out: 1, total: 2 },
    })
    expect(JSON.stringify(panel().props('latestResult'))).not.toContain('zoom')
    expect(estimate.mock.calls.every((args) => args[0] === video)).toBe(true)
    expect(apply).not.toHaveBeenCalled()
  },
)

it.each(['resolve', 'reject'] as const)(
  'discards old pending inference %s after same-track zoom, then accepts empty frames',
  async (outcome) => {
    const { w, frame, estimate, reset, session, select, controls, settle, warm, video } =
      await app()
    const deferred = pendingResult<Pose[]>()
    estimate.mockResolvedValueOnce(person(320))
    await frame()
    expect(w.getComponent(PoseOverlay).props('poses')).toHaveLength(1)
    estimate.mockReturnValueOnce(deferred.promise)
    await frame()
    const previous = estimate.mock.calls.length
    reset.mockClear()
    await select(2)
    expect(w.getComponent(PoseOverlay).props('poses')).toEqual([])
    expect(w.getComponent(PoseOverlay).props('lineCrossingDebug')?.tracks).toEqual([])
    expect(reset).not.toHaveBeenCalled()
    expect(session().element.disabled).toBe(true)
    await settle()
    expect(controls().props('zoom')?.selected).toBe(2)
    expect(w.get('video').element).toBe(video)
    await frame()
    expect(estimate).toHaveBeenCalledTimes(previous)
    if (outcome === 'resolve') deferred.resolve(person(160))
    else deferred.reject(new Error('old inference'))
    await flushPromises()
    expect(reset).toHaveBeenCalledOnce()
    expect(w.find('.pose-error').exists()).toBe(false)
    expect(w.getComponent(PoseOverlay).props('poses')).toEqual([])
    expect(w.get<HTMLButtonElement>('.line-setting-button').element.disabled).toBe(true)
    await warm()
    expect(w.getComponent(PoseOverlay).props('poses')).toEqual([])
    expect(session().element.disabled).toBe(true)
  },
)

it('requires a valid new line and IN direction even at 4x → 1x, and locks both control placements', async () => {
  const { w, controls, panel, session, select, settle, warm, draw, apply } = await app()
  for (const n of [4, 1]) {
    await select(n)
    controls().vm.$emit('zoom-change', 3)
    controls().vm.$emit('device-change', 'unwanted')
    panel().vm.$emit('start-session')
    expect(panel().props('sessionRunning')).toBe(false)
    expect(controls().props('zoom')?.state).toBe('changing')
    expect(w.get<HTMLButtonElement>('.camera-stop-button').element.disabled).toBe(false)
    await settle()
    await warm()
    expect(w.find('.counting-line').exists()).toBe(false)
    expect(session().element.disabled).toBe(true)
    await w.get('.line-setting-button').trigger('click')
    expect(controls().props('zoomDisabled')).toBe(true)
    controls().vm.$emit('zoom-change', 2)
    await draw(true)
    expect(w.find('.confirm-line-button').exists()).toBe(false)
    await w.get('.cancel-line-button').trigger('click')
    expect(session().element.disabled).toBe(true)
    await w.get('.line-setting-button').trigger('click')
    await draw()
    await w.get('.confirm-line-button').trigger('click')
    expect(session().element.disabled).toBe(true)
    await w.get('.zoom-feedback button').trigger('click')
    expect(session().element.disabled).toBe(false)
    await select(n)
    expect(session().element.disabled).toBe(false)
    await session().trigger('click')
    expect(controls().props('zoomDisabled')).toBe(true)
    controls().vm.$emit('zoom-change', 2)
    await session().trigger('click')
  }
  expect(apply.mock.calls).toEqual([[{ advanced: [{ zoom: 4 }] }], [{ advanced: [{ zoom: 1 }] }]])
})

it.each(['size', 'zoom', 'disconnect'] as const)(
  'finishes on %s with only committed counts and ignores layout changes',
  async (issue) => {
    const { w, session, panel, crossing, settings, dimensions, frame, tracks } = await app()
    await session().trigger('click')
    await crossing()
    window.dispatchEvent(new Event('resize'))
    await frame(250)
    expect(panel().props('sessionRunning')).toBe(true)
    if (issue === 'size') {
      Object.assign(dimensions, { width: 480, height: 640 })
      await w.get('video').trigger('resize')
    } else if (issue === 'zoom') settings.zoom = 3
    else tracks[0]!.dispatchEvent(new Event('ended'))
    await frame(250)
    expect(panel().props('latestResult')).toMatchObject({
      endReason: 'source-lost',
      derivedCounts: { in: 1, out: 0, total: 1 },
    })
    expect(session().element.disabled).toBe(true)
  },
)

it('preserves Reduced across zoom, without treating the wait as slow inference', async () => {
  const { session, detector, estimate, controls, frame, apply, select, settle, w } = await app()
  await session().trigger('click')
  estimate.mockImplementation(async () => {
    vi.advanceTimersByTime(160)
    return []
  })
  for (let i = 0; i < 22 && detector.currentDimension !== 192; i++) await frame(140)
  expect(detector.currentDimension).toBe(192)
  expect(session().text()).not.toBe('計測を開始')
  await session().trigger('click')
  controls().vm.$emit('zoom-change', 2)
  expect(apply).not.toHaveBeenCalled()
  estimate.mockResolvedValue([])
  await frame(150)
  await select(2)
  await frame(1700)
  await settle()
  expect(controls().props('zoom')?.selected).toBe(2)
  await frame()
  expect(w.get<HTMLButtonElement>('.line-setting-button').element.disabled).toBe(false)
  expect(detector.currentDimension).toBe(192)
  expect(detector.reconfigureDimension).toHaveBeenCalledOnce()
})

it('stops a pending request and rejects a retained enlarged setting on direct reacquisition', async () => {
  const { w, apply, open, settings, session, select, controls, tracks, callbacks } = await app()
  const pending = pendingResult<void>()
  apply.mockReturnValueOnce(pending.promise)
  await select(4)
  await w.get('.camera-stop-button').trigger('click')
  expect(tracks[0]!.readyState).toBe('ended')
  expect(callbacks.size).toBe(0)
  settings.zoom = 4
  await open()
  pending.resolve()
  await flushPromises()
  expect(controls().props('zoom')).toMatchObject({ selected: null, problem: 'baseline' })
  expect(session().element.disabled).toBe(true)
  expect(apply).toHaveBeenCalledOnce()
})

it('uses App visibility handling to block a pending switch even after a late success', async () => {
  const { controls, apply, select, session, callbacks } = await app()
  const pending = pendingResult<void>()
  apply.mockReturnValueOnce(pending.promise)
  await select(2)
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
  document.dispatchEvent(new Event('visibilitychange'))
  hidden.mockReturnValue(false)
  document.dispatchEvent(new Event('visibilitychange'))
  pending.resolve()
  await flushPromises()
  expect(controls().props('zoom')).toMatchObject({ selected: null, state: 'blocked' })
  expect(session().element.disabled).toBe(true)
  expect(callbacks.size).toBe(0)
})

it('cancels pending work on pagehide, including late rejection', async () => {
  const { w, controls, apply, tracks, select, callbacks } = await app()
  const pending = pendingResult<void>()
  apply.mockReturnValueOnce(pending.promise)
  await select(3)
  expect(controls().props('zoom')?.pending).toBe(3)
  window.dispatchEvent(new Event('pagehide'))
  pending.reject(new Error('after pagehide'))
  await flushPromises()
  expect(w.find('.camera-start-button').exists()).toBe(true)
  expect(tracks[0]!.readyState).toBe('ended')
  expect(callbacks.size).toBe(0)
  expect(w.find('.pose-error').exists()).toBe(false)
})

it('blocks direct zoom commands too while the QR reader owns the camera', async () => {
  vi.stubEnv('MODE', 'autosave-test')
  vi.stubEnv('VITE_MEASUREMENT_AUTOSAVE', 'true')
  try {
    const { w, controls, apply, getUserMedia } = await app()
    const tools = await import('@/components/MeasurementQrTools.vue')
    await flushPromises()
    const qr = w.getComponent(tools.default)
    expect(qr.props('blocked')).toBe(true)
    qr.vm.$emit('cameraUse', true)
    controls().vm.$emit('zoom-change', 2)
    await nextTick()
    expect(controls().props('zoomDisabled')).toBe(true)
    expect(apply).not.toHaveBeenCalled()
    expect(getUserMedia).toHaveBeenCalledOnce()
  } finally {
    vi.unstubAllEnvs()
  }
})

it('keeps an inference started before measurement out of the new session after zoom', async () => {
  const { w, select, settle, warm, draw, estimate, frame, session } = await app()
  await select(3)
  await settle()
  await warm()
  await w.get('.line-setting-button').trigger('click')
  await draw()
  await w.get('.confirm-line-button').trigger('click')
  await w.get('.zoom-feedback button').trigger('click')
  const pending = pendingResult<Pose[]>()
  estimate.mockReturnValueOnce(pending.promise)
  await frame()
  await session().trigger('click')
  pending.resolve(person(320))
  await flushPromises()
  const tracks = () => w.getComponent(PoseOverlay).props('lineCrossingDebug')?.tracks
  expect(tracks()).toEqual([])
  estimate.mockResolvedValueOnce(person(160))
  await frame()
  expect(tracks()).toHaveLength(1)
})

it('rechecks the front input after a zoom without replaying the old setting or losing mirroring', async () => {
  const { w, select, settle, warm, settings, getUserMedia, apply, controls, frame } = await app()
  await select(2)
  await settle()
  await warm()
  Object.assign(settings, { deviceId: 'front', facingMode: 'user', zoom: 1 })
  // The next source reports its own normal setting and must be checked visually.
  controls().vm.$emit('facing-mode-change', 'user')
  await flushPromises()
  await w.get('video').trigger('canplay')
  for (let i = 0; i < 5; i++) await frame(200)
  expect(getUserMedia).toHaveBeenLastCalledWith({
    audio: false,
    video: { facingMode: { ideal: 'user' } },
  })
  expect(apply).toHaveBeenCalledOnce()
  expect(w.get('video').classes()).toContain('camera-video--mirrored')
  expect(controls().props('zoom')).toMatchObject({ state: 'verify', selected: null })
  await w.get('.zoom-feedback button').trigger('click')
  await warm()
  expect(controls().props('zoom')?.selected).toBe(1)
  expect(controls().props('needsLine')).toBe(true)
})
