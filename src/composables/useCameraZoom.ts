import { computed, onScopeDispose, ref, shallowRef } from 'vue'

export const zoomLevels = [1, 2, 3, 4] as const
export type ZoomLevel = (typeof zoomLevels)[number]
type Targets = Partial<Record<ZoomLevel, number>>
type ZoomRange = { min: number; max: number; step?: number }
type Settings = MediaTrackSettings & { zoom?: number }
type State = 'unavailable' | 'checking' | 'ready' | 'changing' | 'verify' | 'blocked'
type Problem = 'timeout' | 'rejected' | 'changed' | 'baseline' | 'unreadable'
type Source = { stream: MediaStream; track: MediaStreamTrack; video: HTMLVideoElement }
type View = {
  width: number
  height: number
  settings: Settings
}
export interface ZoomDisplay {
  state: State
  problem: Problem | null
  selected: ZoomLevel | null
  pending: ZoomLevel | null
  available: ZoomLevel[]
}

const deadlineMs = 3000
const stableMs = 300
const positive = (n: number | undefined): n is number => Number.isFinite(n) && Number(n) > 0
// Floating-point tolerance only. Never use the visual scale's ±5% reference here.
function matches(value: number | undefined, expected: number): boolean {
  return positive(value) && Math.abs(value - expected) <= 1e-6 * expected
}

function readSettings(track: MediaStreamTrack): Settings {
  try {
    return track.getSettings?.() ?? {}
  } catch {
    return {}
  }
}

function rangeOf(track: MediaStreamTrack): ZoomRange | undefined {
  try {
    const supported = navigator.mediaDevices?.getSupportedConstraints?.() as
      { zoom?: boolean } | undefined
    if (
      supported?.zoom === false ||
      typeof track.applyConstraints !== 'function' ||
      typeof track.getSettings !== 'function'
    )
      return
    return (track.getCapabilities?.() as { zoom?: ZoomRange } | undefined)?.zoom
  } catch {
    return
  }
}

export function zoomTargets(initial: number | undefined, range?: ZoomRange): Targets {
  if (!positive(initial) || !range) return {}
  const { min, max, step } = range
  if (!Number.isFinite(min) || min < 0 || !positive(max) || initial < min || initial > max)
    return {}
  if (step !== undefined && !positive(step)) return {}
  const result: Targets = { 1: initial }
  for (const level of zoomLevels.slice(1)) {
    const goal = initial * level
    if (!Number.isFinite(goal) || goal > max + 1e-9) continue
    const aligned = step ? min + Math.round((goal - min) / step) * step : goal
    if (matches(aligned, goal)) result[level] = Math.min(max, Number(aligned.toPrecision(13)))
  }
  return result
}

function constraints(track: MediaStreamTrack, zoom: number): MediaTrackConstraints {
  // applyConstraints replaces constraints. Preserve the original input selection.
  const previous = { ...track.getConstraints?.() } as MediaTrackConstraints & { zoom?: unknown }
  delete previous.zoom
  const advanced = (previous.advanced ?? []).map((entry) => {
    const copy = { ...entry } as MediaTrackConstraintSet & { zoom?: unknown }
    delete copy.zoom
    return copy
  })
  return {
    ...previous,
    advanced: [...advanced.filter((item) => Object.keys(item).length), { zoom }],
  } as MediaTrackConstraints
}

function snapshot({ video, track }: Source): View {
  return { width: video.videoWidth, height: video.videoHeight, settings: readSettings(track) }
}

function live({ video, stream, track }: Source): boolean {
  return (
    video.srcObject === stream &&
    stream.getVideoTracks()[0] === track &&
    track.readyState === 'live' &&
    track.enabled !== false &&
    !track.muted
  )
}

function sameInput(a: Settings, b: Settings): boolean {
  return (
    (!a.deviceId || a.deviceId === b.deviceId) && (!a.facingMode || a.facingMode === b.facingMode)
  )
}

function sameView(a: View, b: View): boolean {
  return (
    a.width === b.width &&
    a.height === b.height &&
    sameInput(a.settings, b.settings) &&
    (!positive(a.settings.zoom) || matches(b.settings.zoom, a.settings.zoom))
  )
}

// Each attempt owns its deadline, frame callback and poller, including the await of applyConstraints.
function observe(
  source: Source,
  target: number | undefined,
  done: (view: View | null, problem?: Problem) => void,
): () => void {
  const { video, track } = source
  const useFrames = typeof video.requestVideoFrameCallback === 'function'
  const started = performance.now()
  let closed = false
  let callback: number | undefined
  let poll: ReturnType<typeof setTimeout> | undefined
  let previous: View | undefined
  let previousFrame = -Infinity
  let lastAt = -Infinity
  let stableSince = 0
  let count = 0
  const timer = setTimeout(() => finish(null, 'timeout'), deadlineMs)

  function cancel() {
    closed = true
    clearTimeout(timer)
    clearTimeout(poll)
    if (callback !== undefined) video.cancelVideoFrameCallback?.(callback)
  }
  function finish(view: View | null, problem?: Problem) {
    if (closed) return
    cancel()
    done(view, problem)
  }
  function schedule() {
    if (closed) return
    try {
      if (useFrames) callback = video.requestVideoFrameCallback(frame)
      else poll = setTimeout(() => frame(), 75)
    } catch {
      finish(null, 'unreadable')
    }
  }
  function frame(_time?: number, metadata?: VideoFrameCallbackMetadata) {
    if (closed) return
    const now = performance.now()
    if (now - started >= deadlineMs) return finish(null, 'timeout')
    if (!live(source) || document.hidden) return finish(null, 'unreadable')
    let key: number
    try {
      if (metadata) key = metadata.presentedFrames ?? metadata.mediaTime
      else {
        const quality = video.getVideoPlaybackQuality()
        key = quality.totalVideoFrames - (quality.droppedVideoFrames ?? 0)
      }
    } catch {
      return finish(null, 'unreadable')
    }
    if (!Number.isFinite(key) || key <= previousFrame) return schedule()
    previousFrame = key
    const view = snapshot(source)
    const { zoom, width, height } = view.settings
    if (
      video.readyState < 2 ||
      !view.width ||
      !view.height ||
      !positive(zoom) ||
      (target !== undefined && !matches(zoom, target))
    ) {
      previous = undefined
      return schedule()
    }
    if (
      !previous ||
      !sameView(previous, view) ||
      now - lastAt > 550 ||
      previous.settings.width !== width ||
      previous.settings.height !== height
    ) {
      count = 0
      stableSince = now
    }
    count++
    previous = view
    lastAt = now
    if (
      count >= 3 &&
      now - stableSince >= stableMs &&
      (target !== undefined || now - started >= 1000)
    ) {
      return finish(view)
    }
    schedule()
  }

  if (target === undefined) schedule()
  else {
    try {
      void track
        .applyConstraints(constraints(track, target))
        .then(schedule, () => finish(null, 'rejected'))
    } catch {
      // Do not notify synchronously before the owner has received the cancellation handle.
      queueMicrotask(() => finish(null, 'rejected'))
    }
  }
  return cancel
}

export function useCameraZoom(options: {
  invalidate: () => void
  resume: (video: HTMLVideoElement) => void
  locked: () => boolean
}) {
  const state = ref<State>('unavailable')
  const problem = ref<Problem | null>(null)
  const pending = ref<ZoomLevel | null>(null)
  const selected = ref<ZoomLevel | null>(null)
  const targets = shallowRef<Targets>({})
  const epoch = ref(0)
  // Page-local comparison only. Never persist or display input identifiers.
  const normalZoom = new Map<string, number>()
  let source: Source | null = null
  let confirmed: View | null = null
  let cancel: (() => void) | undefined
  let monitor: ReturnType<typeof setInterval> | undefined
  const usable = computed(() => state.value === 'ready' || state.value === 'unavailable')
  const display = computed<ZoomDisplay>(() => ({
    state: state.value === 'unavailable' && selected.value === null ? 'checking' : state.value,
    problem: problem.value,
    pending: pending.value,
    selected: selected.value,
    available: zoomLevels.filter((n) => n === 1 || targets.value[n] !== undefined),
  }))

  function clearWork() {
    cancel?.()
    cancel = undefined
    clearInterval(monitor)
    monitor = undefined
  }
  function detach() {
    clearWork()
    if (source && epoch.value > 0) epoch.value++
    source = confirmed = null
    pending.value = problem.value = null
    selected.value = null
    targets.value = {}
    state.value = 'unavailable'
  }
  function block(reason: Problem) {
    if (!source || state.value === 'blocked') return
    clearWork()
    state.value = 'blocked'
    pending.value = selected.value = null
    problem.value = reason
    epoch.value++
    options.invalidate()
  }
  function check() {
    const verifying = state.value === 'verify'
    if ((!usable.value && !verifying) || document.hidden) return false
    if (!source || !confirmed) return !verifying
    const current = snapshot(source)
    if (!live(source) || source.video.readyState < 2 || !sameView(confirmed, current)) {
      block('changed')
      return false
    }
    // The input identity can arrive even after another zoom request. At 2–4×
    // compare the base used for that request, not the enlarged setting.
    const { deviceId, zoom } = current.settings
    const known = deviceId ? normalZoom.get(deviceId) : undefined
    const base = targets.value[1]
    const normal = verifying || selected.value === 1 ? zoom : base
    if (known !== undefined && positive(normal) && !matches(normal, known)) {
      block('baseline')
      return false
    }
    // Retain late observations for continuity, even if identity and zoom arrive
    // separately. A single fallback read never establishes a normal value.
    if (
      (!confirmed.settings.deviceId && deviceId) ||
      (!positive(confirmed.settings.zoom) && positive(zoom))
    )
      confirmed = current
    if (verifying) return false
    if (
      selected.value === 1 &&
      deviceId &&
      known === undefined &&
      positive(base) &&
      matches(zoom, base)
    ) {
      normalZoom.set(deviceId, base)
    }
    return true
  }
  function monitorView() {
    if (!document.hidden && monitor === undefined) monitor = setInterval(check, 250)
  }
  function resume(level: ZoomLevel) {
    if (!source || !confirmed) return
    selected.value = level
    pending.value = null
    state.value = Object.keys(targets.value).length > 1 ? 'ready' : 'unavailable'
    if (!check()) return
    monitorView()
    options.resume(source.video)
  }
  function verifyNormal() {
    if (!source || state.value !== 'verify' || !confirmed || document.hidden) return
    resume(1)
  }
  function attach(stream: MediaStream, video: HTMLVideoElement) {
    if (source?.stream === stream && source.video === video) {
      check()
      return
    }
    detach()
    const track = stream.getVideoTracks?.()[0]
    if (!track) return options.resume(video)
    const current = { stream, track, video }
    source = current
    const first = readSettings(track)
    function baseline(stable: View | null) {
      if (source !== current) return
      const view = stable ?? snapshot(current)
      const { deviceId, zoom } = view.settings
      const known = deviceId ? normalZoom.get(deviceId) : undefined
      if (
        !sameInput(first, view.settings) ||
        (known !== undefined && positive(zoom) && !matches(zoom, known))
      ) {
        block('baseline')
        return
      }
      confirmed = view
      targets.value = stable ? zoomTargets(zoom, rangeOf(current.track)) : {}
      // A loss of continuity also requires rechecking, even without a button press.
      if (epoch.value > 0 && (!stable || known === undefined)) {
        state.value = 'verify'
        selected.value = null
        monitorView()
        return
      }
      resume(1)
    }
    if (
      (!rangeOf(track) && epoch.value === 0) ||
      (!video.requestVideoFrameCallback && !video.getVideoPlaybackQuality)
    ) {
      baseline(null)
      return
    }
    selected.value = null
    state.value = 'checking'
    cancel = observe(current, undefined, baseline)
  }
  function change(level: ZoomLevel) {
    const current = source
    const before = confirmed
    const target = targets.value[level]
    if (
      !current ||
      !before ||
      !target ||
      state.value !== 'ready' ||
      level === selected.value ||
      options.locked() ||
      !check()
    )
      return
    clearWork()
    state.value = 'changing'
    pending.value = level
    selected.value = null
    epoch.value++
    options.invalidate()
    cancel = observe(current, target, (view, reason) => {
      if (source !== current) return
      if (!view || !sameInput(before.settings, view.settings)) {
        block(reason ?? 'changed')
        return
      }
      confirmed = view
      resume(level)
    })
  }
  function hide() {
    if (source && state.value !== 'blocked') {
      clearWork()
      if (!usable.value && state.value !== 'verify') block('unreadable')
    }
  }
  function handleVisibilityChange() {
    if (document.hidden) hide()
    else if (source && (check() || state.value === 'verify')) monitorView()
  }
  onScopeDispose(detach)
  return {
    display,
    epoch,
    usable,
    attach,
    detach,
    change,
    check,
    verifyNormal,
    handleVisibilityChange,
  }
}
