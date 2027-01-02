import { computed, onScopeDispose, readonly, ref, shallowReadonly, shallowRef } from 'vue'

import type {
  CameraDevice,
  CameraError,
  CameraErrorCode,
  CameraFacingMode,
  CameraStatus,
} from '@/types/camera'

function createCameraError(code: CameraErrorCode): CameraError {
  return { code }
}

function mapCameraError(cause: unknown): CameraError {
  if (!(cause instanceof DOMException)) {
    return createCameraError('unknown')
  }

  const codeByName: Partial<Record<string, CameraErrorCode>> = {
    NotAllowedError: 'permission-denied',
    NotFoundError: 'device-not-found',
    NotReadableError: 'device-busy',
    OverconstrainedError: 'constraint-failed',
    SecurityError: 'insecure-context',
  }

  return createCameraError(codeByName[cause.name] ?? 'unknown')
}

function isFacingMode(value: string | undefined): value is CameraFacingMode {
  return value === 'user' || value === 'environment'
}

function resolveFacingMode(
  videoTrack: MediaStreamTrack,
  settings: MediaTrackSettings,
  preferredFacingMode: CameraFacingMode | null,
): CameraFacingMode | null {
  if (isFacingMode(settings.facingMode)) return settings.facingMode

  if (typeof videoTrack.getCapabilities === 'function') {
    try {
      const supportedFacingModes = [
        ...new Set((videoTrack.getCapabilities().facingMode ?? []).filter(isFacingMode)),
      ]
      if (supportedFacingModes.length === 1) return supportedFacingModes[0] ?? null
    } catch {
      // Capabilitiesを取得できない場合はrequest時の希望値をfallbackとして使う。
    }
  }

  return preferredFacingMode
}

export function useCamera() {
  const stream = shallowRef<MediaStream | null>(null)
  const devices = ref<CameraDevice[]>([])
  const selectedDeviceId = ref('')
  const facingMode = ref<CameraFacingMode | null>(null)
  const status = ref<CameraStatus>('idle')
  const error = ref<CameraError | null>(null)

  let disposed = false
  let requestVersion = 0
  let deviceRefreshVersion = 0

  const isActive = computed(() => stream.value !== null && status.value === 'active')
  const isBusy = computed(() => status.value === 'requesting' || status.value === 'switching')
  const isMirrored = computed(() => facingMode.value === 'user')

  function stopStreamTracks(target: MediaStream): void {
    for (const track of target.getTracks()) {
      track.stop()
    }
  }

  function releaseCurrentStream(): void {
    const currentStream = stream.value
    stream.value = null

    if (currentStream) {
      stopStreamTracks(currentStream)
    }
  }

  function setError(code: CameraErrorCode): void {
    error.value = createCameraError(code)
    status.value = 'error'
  }

  function getMediaDevices(): MediaDevices | null {
    return typeof navigator === 'undefined' ? null : (navigator.mediaDevices ?? null)
  }

  function validateCameraSupport(): MediaDevices | null {
    if (typeof window === 'undefined' || !window.isSecureContext) {
      setError('insecure-context')
      return null
    }

    const mediaDevices = getMediaDevices()
    if (!mediaDevices || typeof mediaDevices.getUserMedia !== 'function') {
      setError('unsupported')
      return null
    }

    return mediaDevices
  }

  async function refreshDevices(): Promise<void> {
    const currentRefresh = ++deviceRefreshVersion
    const mediaDevices = getMediaDevices()
    if (!mediaDevices || typeof mediaDevices.enumerateDevices !== 'function') {
      devices.value = []
      return
    }

    try {
      const availableDevices = await mediaDevices.enumerateDevices()
      if (disposed || currentRefresh !== deviceRefreshVersion) return

      devices.value = availableDevices
        .filter((device) => device.kind === 'videoinput')
        .map((device, index) => ({
          deviceId: device.deviceId,
          label: device.label || `Camera ${index + 1}`,
        }))
    } catch {
      if (disposed || currentRefresh !== deviceRefreshVersion) return

      // Cameraの利用自体は継続し、一覧だけを空にする。
      devices.value = []
    }
  }

  function monitorStream(target: MediaStream): void {
    for (const track of target.getVideoTracks()) {
      track.addEventListener(
        'ended',
        () => {
          if (stream.value !== target) return

          releaseCurrentStream()
          setError('device-disconnected')
        },
        { once: true },
      )
    }
  }

  async function openCamera(
    videoConstraints: boolean | MediaTrackConstraints,
    pendingStatus: Extract<CameraStatus, 'requesting' | 'switching'>,
    preferredFacingMode: CameraFacingMode | null = null,
    requestedDeviceId = '',
  ): Promise<void> {
    const mediaDevices = validateCameraSupport()
    if (!mediaDevices) return

    const currentRequest = ++requestVersion
    error.value = null
    status.value = pendingStatus
    releaseCurrentStream()

    try {
      const nextStream = await mediaDevices.getUserMedia({
        audio: false,
        video: videoConstraints,
      })

      if (disposed || currentRequest !== requestVersion) {
        stopStreamTracks(nextStream)
        return
      }

      const videoTrack = nextStream.getVideoTracks()[0]
      if (!videoTrack) {
        stopStreamTracks(nextStream)
        setError('device-not-found')
        return
      }

      let settings: MediaTrackSettings = {}
      try {
        settings = videoTrack.getSettings?.() ?? {}
      } catch {
        // Settings are optional for an ordinary 1× preview.
      }
      selectedDeviceId.value = settings.deviceId ?? requestedDeviceId
      facingMode.value = resolveFacingMode(videoTrack, settings, preferredFacingMode)

      stream.value = nextStream
      monitorStream(nextStream)
      status.value = 'active'

      // 権限取得後はCamera名が取得できる可能性があるため、成功時に必ず更新する。
      await refreshDevices()
    } catch (cause) {
      if (disposed || currentRequest !== requestVersion) return

      error.value = mapCameraError(cause)
      status.value = 'error'
    }
  }

  async function startCamera(): Promise<void> {
    await openCamera({ facingMode: { ideal: 'environment' } }, 'requesting', 'environment')
  }

  async function switchDevice(deviceId: string): Promise<void> {
    if (!deviceId) return

    await openCamera({ deviceId: { exact: deviceId } }, 'switching', null, deviceId)
  }

  async function switchFacingMode(nextFacingMode: CameraFacingMode): Promise<void> {
    await openCamera({ facingMode: { ideal: nextFacingMode } }, 'switching', nextFacingMode)
  }

  function stopCamera(): void {
    requestVersion += 1
    error.value = null
    releaseCurrentStream()
    selectedDeviceId.value = ''
    facingMode.value = null
    status.value = 'stopped'
  }

  const mediaDevices = getMediaDevices()
  const handleDeviceChange = (): void => {
    void refreshDevices()
  }

  if (mediaDevices && typeof mediaDevices.addEventListener === 'function') {
    mediaDevices.addEventListener('devicechange', handleDeviceChange)
  }

  // 権限を要求せずに取得できる範囲で、初期一覧を用意する。
  void refreshDevices()

  onScopeDispose(() => {
    disposed = true
    requestVersion += 1
    deviceRefreshVersion += 1
    releaseCurrentStream()

    if (mediaDevices && typeof mediaDevices.removeEventListener === 'function') {
      mediaDevices.removeEventListener('devicechange', handleDeviceChange)
    }
  })

  return {
    stream: shallowReadonly(stream),
    devices: readonly(devices),
    selectedDeviceId: readonly(selectedDeviceId),
    facingMode: readonly(facingMode),
    status: readonly(status),
    error: readonly(error),
    isActive,
    isBusy,
    isMirrored,
    startCamera,
    stopCamera,
    switchDevice,
    switchFacingMode,
    refreshDevices,
  }
}
