import { effectScope } from 'vue'
import { pendingResult } from './testPendingResult'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useCameraZoom, zoomTargets } from '@/composables/useCameraZoom'

function fixture(initial = 1, deviceId = 'fake') {
  const settings = { zoom: initial as number | undefined, deviceId, width: 480, height: 640 }
  const apply = vi.fn<(request: MediaTrackConstraints) => Promise<void>>(
    async (request: MediaTrackConstraints) => {
      settings.zoom = (request.advanced![0] as { zoom: number }).zoom
    },
  )
  const track = {
    readyState: 'live',
    muted: false,
    getSettings: () => ({ ...settings }),
    getCapabilities: () => ({ zoom: { min: 1, max: 8, step: 0.1 } }),
    getConstraints: () => ({ deviceId: { exact: deviceId }, advanced: [{ zoom: 1 }] }),
    applyConstraints: apply,
  }
  const stream = { getVideoTracks: () => [track] } as unknown as MediaStream
  const video = document.createElement('video')
  video.srcObject = stream
  const callbacks = new Map<number, VideoFrameRequestCallback>()
  let frame = 0
  let id = 0
  Object.defineProperties(video, {
    readyState: { value: 4, configurable: true },
    videoWidth: { value: 640, configurable: true },
    videoHeight: { value: 480, configurable: true },
    requestVideoFrameCallback: {
      configurable: true,
      value: (cb: VideoFrameRequestCallback) => {
        callbacks.set(++id, cb)
        return id
      },
    },
    cancelVideoFrameCallback: { value: (key: number) => callbacks.delete(key) },
  })
  function tick(ms = 150, repeat = false) {
    vi.advanceTimersByTime(ms)
    if (!repeat) frame++
    const current = [...callbacks.values()]
    callbacks.clear()
    for (const cb of current)
      cb(performance.now(), { presentedFrames: frame } as VideoFrameCallbackMetadata)
  }
  function settle() {
    tick(100)
    tick(300)
    tick(300)
    tick(300)
  }
  return { stream, video, track, settings, callbacks, tick, settle, apply }
}

const scopes: ReturnType<typeof effectScope>[] = []
function setup(input = fixture()) {
  const scope = effectScope()
  scopes.push(scope)
  const actions = {
    invalidate: vi.fn<() => void>(),
    resume: vi.fn<(video: HTMLVideoElement) => void>(),
    locked: vi.fn<() => boolean>(() => false),
  }
  const zoom = scope.run(() => useCameraZoom(actions))!
  zoom.attach(input.stream, input.video)
  return { zoom, actions, scope, ...input }
}
beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  for (const scope of scopes.splice(0)) scope.stop()
  if (vi.getTimerCount()) throw new Error('monitor tasks left after disposal')
  vi.useRealTimers()
  vi.restoreAllMocks()
})

it('does not round a coarse step or a missing capability into a supported option', () => {
  expect(zoomTargets(2, { min: 1, max: 6 })).toEqual({ 1: 2, 2: 4, 3: 6 })
  expect(zoomTargets(1, { min: 0.5, max: 10 })).toEqual({ 1: 1, 2: 2, 3: 3, 4: 4 })
  expect(zoomTargets(1, { min: 1, max: 4, step: 0.30000000001 })).toEqual({ 1: 1, 4: 4 })
  expect(zoomTargets(1, { min: 1, max: 8, step: 0 })).toEqual({})
  expect(zoomTargets(undefined, { min: 1, max: 8 })).toEqual({})
  expect(zoomTargets(1, { min: 2, max: 8 })).toEqual({})
  expect(zoomTargets(1)).toEqual({})
})

it('waits out transposed settings, multiplies the stable baseline and keeps the input constraints', async () => {
  const { zoom, settings, tick, apply, actions } = setup()
  tick(100)
  tick(300)
  Object.assign(settings, { zoom: 2, width: 640, height: 480 })
  tick(300)
  tick(200)
  expect(zoom.display.value.selected).toBeNull()
  tick(100)
  expect(zoom.display.value.selected).toBe(1)
  expect(apply).not.toHaveBeenCalled()
  for (const n of [2, 3, 4, 1] as const) {
    zoom.change(n)
    zoom.change(3)
    await Promise.resolve()
    expect(zoom.display.value.selected).toBeNull()
    expect(apply).toHaveBeenLastCalledWith({
      deviceId: { exact: 'fake' },
      advanced: [{ zoom: 2 * n }],
    })
    tick()
    tick()
    expect(zoom.usable.value).toBe(false)
    tick()
    expect(zoom.display.value.selected).toBe(n)
  }
  zoom.change(1)
  expect(actions.invalidate).toHaveBeenCalledTimes(4)
  expect(apply).toHaveBeenCalledTimes(4)
})

it.each(['getCapabilities', 'getSettings', 'applyConstraints'] as const)(
  'keeps default view without %s',
  (key) => {
    const input = fixture()
    Reflect.deleteProperty(input.track, key)
    const { zoom, actions } = setup(input)
    zoom.change(2)
    expect(zoom.display.value).toMatchObject({ state: 'unavailable', selected: 1, available: [1] })
    expect(actions.resume).toHaveBeenCalledWith(input.video)
    expect(input.apply).not.toHaveBeenCalled()
  },
)

it.each([2999, 3000, 3001])(
  'includes request time in the deadline, final stable frame at %i ms',
  async (end) => {
    const { zoom, apply, tick, settle, settings } = setup()
    settle()
    let resolve!: () => void
    apply.mockImplementationOnce(
      () =>
        new Promise<void>((done) => {
          resolve = done
        }),
    )
    zoom.change(2)
    tick(2400)
    settings.zoom = 2
    resolve()
    await Promise.resolve()
    tick(200)
    tick(150)
    tick(end - 2750)
    expect(zoom.display.value.state).toBe(end < 3000 ? 'ready' : 'blocked')
    expect(zoom.display.value.selected).toBe(end < 3000 ? 2 : null)
  },
)

it.each(['ignored', 'wrong', 'unreadable', 'duplicate', 'missing', 'rejected', 'muted'] as const)(
  'blocks %s and releases callbacks',
  async (failure) => {
    const { zoom, actions, apply, tick, settle, track, settings, callbacks } = setup()
    settle()
    if (failure === 'rejected') apply.mockRejectedValueOnce(new Error('private'))
    zoom.change(2)
    await Promise.resolve()
    if (failure === 'ignored') settings.zoom = 1
    if (failure === 'wrong') settings.zoom = 1.97
    if (failure === 'unreadable') settings.zoom = undefined
    if (failure === 'muted') track.muted = true
    if (failure !== 'missing') for (let i = 0; i < 12; i++) tick(200, failure === 'duplicate')
    tick(3000)
    expect(zoom.usable.value).toBe(false)
    expect(zoom.display.value).toMatchObject({ state: 'blocked', selected: null })
    expect(callbacks.size).toBe(0)
    expect(actions.resume).toHaveBeenCalledTimes(1)
    zoom.change(1)
    expect(apply).toHaveBeenCalledOnce()
  },
)

it.each([true, false])(
  'isolates late settlement (resolve=%s) after stop and replacement',
  async (success) => {
    const { zoom, actions, apply, tick, settle, callbacks } = setup()
    settle()
    const deferred = pendingResult<void>()
    apply.mockReturnValueOnce(deferred.promise)
    zoom.change(4)
    tick(3000)
    expect(zoom.display.value.problem).toBe('timeout')
    zoom.detach()
    const next = fixture()
    zoom.attach(next.stream, next.video)
    next.settle()
    if (success) deferred.resolve()
    else deferred.reject(new Error('late'))
    await Promise.resolve()
    expect(callbacks.size).toBe(0)
    expect(zoom.display.value.selected).toBe(1)
    expect(actions.resume).toHaveBeenLastCalledWith(next.video)
    expect(next.apply).not.toHaveBeenCalled()
  },
)

it.each(['same', 'unknown', 'different'] as const)(
  'does not label retained 4x as normal on reopening %s input',
  async (kind) => {
    const { zoom, settle } = setup()
    settle()
    zoom.change(4)
    await Promise.resolve()
    settle()
    expect(zoom.display.value.selected).toBe(4)
    zoom.detach()
    const next = fixture(4, kind === 'same' ? 'fake' : kind === 'unknown' ? '' : 'other')
    zoom.attach(next.stream, next.video)
    next.settle()
    expect(zoom.display.value.selected).toBeNull()
    expect(next.apply).not.toHaveBeenCalled()
    zoom.verifyNormal()
    expect(zoom.usable.value).toBe(kind !== 'same')
    expect(zoom.display.value.problem).toBe(kind === 'same' ? 'baseline' : null)
  },
)

it('rejects UI bypass, repeated attempts, hidden changes and late callbacks', async () => {
  const { zoom, actions, apply, settle, callbacks } = setup()
  settle()
  actions.locked.mockReturnValue(true)
  zoom.change(2)
  expect(apply).not.toHaveBeenCalled()
  actions.locked.mockReturnValue(false)
  zoom.change(2)
  await Promise.resolve()
  const old = [...callbacks.values()][0]!
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
  zoom.handleVisibilityChange()
  old(3200, { presentedFrames: 25 } as VideoFrameCallbackMetadata)
  expect(zoom.display.value.state).toBe('blocked')
  expect(callbacks.size).toBe(0)
  expect(vi.getTimerCount()).toBe(0)
})

it('uses increasing displayed-frame counts when frame callbacks are unavailable', async () => {
  const input = fixture()
  Object.defineProperty(input.video, 'requestVideoFrameCallback', { value: undefined })
  let freeze = false
  input.video.getVideoPlaybackQuality = () =>
    ({
      totalVideoFrames: Math.floor(performance.now() / 30),
      droppedVideoFrames: freeze ? Math.floor(performance.now() / 30) : 0,
    }) as VideoPlaybackQuality
  const { zoom } = setup(input)
  vi.advanceTimersByTime(1100)
  expect(zoom.display.value.state).toBe('ready')
  freeze = true
  zoom.change(3)
  await Promise.resolve()
  vi.advanceTimersByTime(3000)
  expect(zoom.display.value.state).toBe('blocked')
})

it('drops scheduled callbacks even if the browser delivers one after disposal', async () => {
  const { zoom, actions, settle, callbacks, scope } = setup()
  settle()
  zoom.change(2)
  await Promise.resolve()
  const stale = [...callbacks.values()][0]!
  scope.stop()
  stale(3400, { presentedFrames: 100 } as VideoFrameCallbackMetadata)
  expect(callbacks.size).toBe(0)
  expect(actions.resume).toHaveBeenCalledOnce()
  expect(vi.getTimerCount()).toBe(0)
})

it('monitors a late readable zoom even if the input cannot be adjusted', () => {
  const input = fixture()
  Reflect.deleteProperty(input.track, 'getCapabilities')
  input.settings.zoom = undefined
  const { zoom } = setup(input)
  input.settings.zoom = 1
  expect(zoom.check()).toBe(true)
  input.settings.zoom = 1.5
  expect(zoom.check()).toBe(false)
  expect(zoom.display.value.problem).toBe('changed')
})

async function reopenWithoutSettings() {
  const { zoom, settle } = setup(fixture(2))
  settle()
  zoom.change(2)
  await Promise.resolve()
  settle()
  zoom.detach()
  const next = fixture(4, '')
  next.settings.zoom = undefined
  zoom.attach(next.stream, next.video)
  next.tick(3000)
  expect(zoom.display.value.state).toBe('verify')
  return { zoom, ...next }
}

it.each(['identity', 'zoom'])('rechecks the known normal when %s arrives first', async (first) => {
  const { zoom, settings } = await reopenWithoutSettings()
  zoom.verifyNormal()
  if (first === 'identity') settings.deviceId = 'fake'
  else settings.zoom = 4
  vi.advanceTimersByTime(250)
  expect(zoom.display.value.selected).toBe(1)
  Object.assign(settings, { deviceId: 'fake', zoom: 4 })
  vi.advanceTimersByTime(250)
  expect(zoom.display.value).toMatchObject({
    state: 'blocked',
    selected: null,
    problem: 'baseline',
  })
  expect(vi.getTimerCount()).toBe(0)
})

it('detects a conflict while still awaiting visual approval and never overwrites the normal', async () => {
  const { zoom, settings } = await reopenWithoutSettings()
  Object.assign(settings, { deviceId: 'fake', zoom: 4 })
  vi.advanceTimersByTime(250)
  expect(zoom.display.value.problem).toBe('baseline')
  zoom.verifyNormal()
  expect(zoom.usable.value).toBe(false)
  for (const value of [4, 2]) {
    zoom.detach()
    const next = fixture(value)
    zoom.attach(next.stream, next.video)
    next.settle()
    expect(zoom.display.value.selected).toBe(value === 2 ? 1 : null)
  }
})

it('pauses verification on hide and rechecks before approval on return', async () => {
  const { zoom, settings } = await reopenWithoutSettings()
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
  zoom.handleVisibilityChange()
  expect(vi.getTimerCount()).toBe(0)
  Object.assign(settings, { deviceId: 'fake', zoom: 4 })
  hidden.mockReturnValue(false)
  zoom.handleVisibilityChange()
  expect(zoom.display.value.state).toBe('blocked')
  expect(vi.getTimerCount()).toBe(0)
})

it('keeps only one monitor after approval and accepts a late matching normal of two', async () => {
  const { zoom, settings } = await reopenWithoutSettings()
  settings.zoom = 2
  vi.advanceTimersByTime(250)
  expect(zoom.usable.value).toBe(false)
  zoom.verifyNormal()
  settings.deviceId = 'fake'
  vi.advanceTimersByTime(250)
  expect(zoom.display.value.selected).toBe(1)
  expect(vi.getTimerCount()).toBe(1)
  zoom.detach()
  expect(vi.getTimerCount()).toBe(0)
})

it('binds a late identity once, without teaching the same value to another input', () => {
  const { zoom, settings, settle } = setup(fixture(2, ''))
  settle()
  settings.deviceId = 'first'
  expect(zoom.check()).toBe(true)
  settings.deviceId = 'second'
  expect(zoom.check()).toBe(false)
  zoom.detach()
  const other = fixture(3, 'second')
  zoom.attach(other.stream, other.video)
  other.settle()
  if (zoom.display.value.state === 'verify') zoom.verifyNormal()
  expect(zoom.display.value.selected).toBe(1)
  zoom.detach()
  const first = fixture(3, 'first')
  zoom.attach(first.stream, first.video)
  first.settle()
  expect(zoom.display.value.problem).toBe('baseline')
})

it.each([1, 4])(
  'checks the original base %i when the identity arrives after another zoom',
  async (base) => {
    const { zoom, settle } = setup()
    settle()
    zoom.change(4)
    await Promise.resolve()
    settle()
    zoom.detach()
    const next = fixture(base, '')
    zoom.attach(next.stream, next.video)
    next.settle()
    zoom.verifyNormal()
    zoom.change(2)
    await Promise.resolve()
    next.settle()
    expect(zoom.display.value.selected).toBe(2)
    next.settings.deviceId = 'fake'
    vi.advanceTimersByTime(250)
    expect(zoom.display.value.selected).toBe(base === 1 ? 2 : null)
    expect(zoom.display.value.problem).toBe(base === 1 ? null : 'baseline')
  },
)

it('does not learn a normal from a single late value after the initial timeout', () => {
  const { zoom, settings, tick } = setup()
  settings.zoom = undefined
  tick(3000)
  settings.zoom = 4
  expect(zoom.check()).toBe(true)
  zoom.detach()
  const stable = fixture(2)
  zoom.attach(stable.stream, stable.video)
  stable.settle()
  expect(zoom.display.value.selected).toBe(1)
  zoom.detach()
  const wrong = fixture(4)
  zoom.attach(wrong.stream, wrong.video)
  wrong.settle()
  expect(zoom.display.value.problem).toBe('baseline')
})

it('keeps the remembered normal inside the page scope', () => {
  const first = setup(fixture(2))
  first.settle()
  first.scope.stop()
  const second = setup(fixture(4))
  second.settle()
  expect(second.zoom.display.value.selected).toBe(1)
})

it('requires a visual check after an unrequested change when reopening with no readable zoom', () => {
  const { zoom, settings, settle } = setup()
  settle()
  settings.zoom = 4
  expect(zoom.check()).toBe(false)
  zoom.detach()
  const next = fixture()
  next.settings.zoom = undefined
  zoom.attach(next.stream, next.video)
  next.tick(3000)
  expect(zoom.display.value.state).toBe('verify')
  expect(zoom.display.value.selected).toBeNull()
  next.settings.zoom = 4
  zoom.verifyNormal()
  expect(zoom.display.value.problem).toBe('baseline')
  expect(zoom.usable.value).toBe(false)
})
