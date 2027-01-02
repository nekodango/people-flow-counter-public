// F-2-2 管理者試験。app() と周辺の模擬環境は提出版 AppCameraZoom.spec.ts を利用。
// 未使用の import のみ除去。実カメラ・実モデル・通信なし。
import { flushPromises, mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Pose } from '@tensorflow-models/pose-detection'
import App from '@/App.vue'
import CameraControls from '@/components/CameraControls.vue'
import CountingLineOverlay from '@/components/CountingLineOverlay.vue'
import CounterPanel from '@/components/CounterPanel.vue'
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

type MockApp = Awaited<ReturnType<typeof app>>

async function confirmLine(a: MockApp) {
  await a.w.get('.line-setting-button').trigger('click')
  await a.draw()
  await a.w.get('.confirm-line-button').trigger('click')
  await a.w.get('.zoom-feedback button').trigger('click')
}

async function useLevel(a: MockApp, n: number) {
  await a.select(n)
  await a.settle()
  await a.warm()
  expect(a.controls().props('zoom')?.selected).toBe(n)
  expect(a.session().element.disabled).toBe(true)
  await confirmLine(a)
  expect(a.session().element.disabled).toBe(false)
}

async function stop(a: MockApp) {
  await a.w.get('.camera-stop-button').trigger('click')
  await flushPromises()
}

function report(a: MockApp, tag: string) {
  const z = a.controls().props('zoom')
  console.log(
    JSON.stringify({
      tag,
      actualZoom: a.settings.zoom ?? null,
      state: z?.state,
      selected: z?.selected,
      problem: z?.problem,
      measuring: a.panel().props('sessionRunning'),
      startDisabled: a.session().element.disabled,
    }),
  )
}

it.each([2, 3, 4])(
  'C1: both directions after selecting %i x and confirming the line',
  async (n) => {
    const a = await app()
    await useLevel(a, n)
    await a.session().trigger('click')
    await a.crossing()
    await a.crossing(true)
    await a.session().trigger('click')
    expect(a.panel().props('latestResult')).toMatchObject({
      derivedCounts: { in: 1, out: 1, total: 2 },
    })
  },
)

it('C2: reverse after confirmation requires a fresh confirmation', async () => {
  const a = await app()
  await useLevel(a, 2)
  await a.w.get('.reverse-direction-button').trigger('click')
  expect(a.session().element.disabled).toBe(true)
  await a.w.get('.zoom-feedback button').trigger('click')
  await a.session().trigger('click')
  await a.crossing()
  await a.session().trigger('click')
  expect(a.panel().props('latestResult')).toMatchObject({
    derivedCounts: { in: 0, out: 1, total: 1 },
  })
})

it.each([true, false])(
  'C3: reopen at actual normal after 4x (return first = %s)',
  async (returnFirst) => {
    const a = await app()
    await useLevel(a, 4)
    if (returnFirst) await useLevel(a, 1)
    await stop(a)
    a.settings.zoom = 1
    await a.open()
    await a.warm()
    expect(a.controls().props('zoom')?.selected).toBe(1)
    expect(a.session().element.disabled).toBe(true)
    await confirmLine(a)
    expect(a.session().element.disabled).toBe(false)
  },
)

it('C4: 4x present from the start of reacquisition is blocked', async () => {
  const a = await app()
  await useLevel(a, 4)
  await stop(a)
  await a.open()
  report(a, 'known-at-attach')
  expect(a.controls().props('zoom')?.selected).toBeNull()
  expect(a.session().element.disabled).toBe(true)
})

// 同じ入力。1倍の基準を記録したカメラで、再取得後に一時的に zoom だけが読めない。
// 目視確認ボタンを押す前または押した後に、設定4が判明する。基準値との矛盾があれば
// 過去の目視確認で「選択中 1倍」を維持できてはならない。
it.each(['before', 'after'])(
  'R1: recovered 4x %s manual confirmation must not be accepted as 1x',
  async (timing) => {
    const a = await app()
    await useLevel(a, 4)
    await stop(a)
    Reflect.deleteProperty(a.settings, 'zoom')
    await a.open()
    await a.frame(2050)
    report(a, 'unreadable')
    if (timing === 'before') a.settings.zoom = 4
    if (a.controls().props('zoom')?.state === 'verify') {
      await a.w.get('.zoom-feedback button').trigger('click')
    }
    if (timing === 'after') a.settings.zoom = 4
    await a.frame(300)
    report(a, 'recovered-' + timing)
    expect(a.controls().props('zoom')?.selected).not.toBe(1)
    expect(a.session().element.disabled).toBe(true)
  },
)

it('R1b: when known 4x reappears after approval even a fresh line must not allow measurement as 1x', async () => {
  const a = await app()
  await useLevel(a, 4)
  await stop(a)
  Reflect.deleteProperty(a.settings, 'zoom')
  await a.open()
  await a.frame(2050)
  if (a.controls().props('zoom')?.state === 'verify') {
    await a.w.get('.zoom-feedback button').trigger('click')
  }
  a.settings.zoom = 4
  for (let i = 0; i < 16; i++) await a.frame(150)
  if (!a.w.get<HTMLButtonElement>('.line-setting-button').element.disabled) {
    await confirmLine(a)
  }
  if (!a.session().element.disabled) await a.session().trigger('click')
  report(a, 'after-redraw')
  expect(a.panel().props('sessionRunning') && a.controls().props('zoom')?.selected === 1).toBe(
    false,
  )
})

// 一度も倍率ボタンを押さず、計測中に値が 1 → 4 と変化。
// 異常を検知して中断した後に、同じカメラの 4 を通常倍率と再登録しないこと。
it('R2: an unexpected change at 1x must not silently rebase the same camera on restart', async () => {
  const a = await app()
  await a.session().trigger('click')
  await a.crossing()
  a.settings.zoom = 4
  await a.frame(250)
  expect(a.panel().props('latestResult')).toMatchObject({
    endReason: 'source-lost',
    derivedCounts: { in: 1, out: 0, total: 1 },
  })
  report(a, 'external-change')
  await stop(a)
  await a.open()
  report(a, 'same-device-after-change')
  expect(a.controls().props('zoom')?.selected).not.toBe(1)
  expect(a.session().element.disabled).toBe(true)
})

// 正常系の対照。未知のズーム値から元の1倍が判明したときは復帰可能にする。
it('C5: recovered initial value really is 1x', async () => {
  const a = await app()
  await useLevel(a, 4)
  await stop(a)
  Reflect.deleteProperty(a.settings, 'zoom')
  await a.open()
  await a.frame(2050)
  a.settings.zoom = 1
  if (a.controls().props('zoom')?.state === 'verify') {
    await a.w.get('.zoom-feedback button').trigger('click')
  }
  for (let i = 0; i < 16; i++) await a.frame(150)
  expect(a.controls().props('zoom')?.selected).toBe(1)
  expect(a.session().element.disabled).toBe(true)
})

// 確認時には実際に通常画角に見えても、計測中に初めて判明した値が
// 同じ入力の既知の基準と矛盾する場合は、新しい通過を受け付けない。
it('R1c: late conflict during measurement must stop and preserve the first crossing only', async () => {
  const a = await app()
  await useLevel(a, 4)
  await stop(a)
  Reflect.deleteProperty(a.settings, 'zoom')
  await a.open()
  await a.frame(2050)
  if (a.controls().props('zoom')?.state === 'verify') {
    await a.w.get('.zoom-feedback button').trigger('click')
  }
  await a.warm()
  await confirmLine(a)
  await a.session().trigger('click')
  expect(a.panel().props('sessionRunning')).toBe(true)
  await a.crossing()
  expect(a.panel().props('inCount')).toBe(1)
  a.settings.zoom = 4
  await a.frame(250)
  await a.crossing(true)
  report(a, 'conflict-during-measurement')
  console.log(
    JSON.stringify({
      tag: 'counts-after-conflict',
      in: a.panel().props('inCount'),
      out: a.panel().props('outCount'),
      endReason: a.panel().props('latestResult')?.endReason ?? null,
    }),
  )
  expect(a.panel().props('sessionRunning')).toBe(false)
  expect(a.panel().props('latestResult')).toMatchObject({
    endReason: 'source-lost',
    derivedCounts: { in: 1, out: 0, total: 1 },
  })
})

it('C6: another camera may have a normal zoom of 2, making a 2x request equal to 4', async () => {
  const a = await app()
  await useLevel(a, 4)
  await stop(a)
  Object.assign(a.settings, { zoom: 2, deviceId: 'different-test-input' })
  await a.open()
  if (a.controls().props('zoom')?.state === 'verify') {
    await a.w.get('.zoom-feedback button').trigger('click')
  }
  await a.warm()
  expect(a.controls().props('zoom')?.selected).toBe(1)
  await useLevel(a, 2)
  expect(a.settings.zoom).toBe(4)
  await useLevel(a, 1)
  expect(a.settings.zoom).toBe(2)
})

// zoom を読めない別入力とみなして目視確認した後、deviceId と zoom が
// 同時に復帰した時点で、実は同じカメラだったと特定できる場合。
it('R1d: late device identity and zoom must be compared to the normal value of that camera', async () => {
  const a = await app()
  await useLevel(a, 4)
  await stop(a)
  Reflect.deleteProperty(a.settings, 'zoom')
  Reflect.deleteProperty(a.settings, 'deviceId')
  await a.open()
  await a.frame(2050)
  if (a.controls().props('zoom')?.state === 'verify') {
    await a.w.get('.zoom-feedback button').trigger('click')
  }
  Object.assign(a.settings, { deviceId: 'test-only', zoom: 4 })
  await a.frame(300)
  report(a, 'identity-and-zoom')
  expect(a.controls().props('zoom')?.selected).not.toBe(1)
})

it('A11Y: do not announce an established direction when the line is hidden and needs redrawing', async () => {
  const a = await app()
  await a.select(3)
  await a.settle()
  await a.warm()
  expect(a.w.find('.counting-line').exists()).toBe(false)
  const label = a.w.find('.counting-line-overlay').attributes('aria-label') ?? ''
  console.log(JSON.stringify({ tag: 'hidden-line', label }))
  expect(label).not.toMatch(/AからBがIN|BからAがIN/)
})
