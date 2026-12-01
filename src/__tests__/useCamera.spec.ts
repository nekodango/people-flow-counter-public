import { effectScope, markRaw } from 'vue'
import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest'

import { useCamera } from '@/composables/useCamera'

interface MockStream {
  stream: MediaStream
  tracks: Array<MediaStreamTrack & { stop: Mock<() => void>; fireEnded: () => void }>
}

type GetUserMedia = (constraints?: MediaStreamConstraints) => Promise<MediaStream>
type EnumerateDevices = () => Promise<MediaDeviceInfo[]>

function createStream(
  settings: MediaTrackSettings = { deviceId: 'camera-1', facingMode: 'user' },
  trackCount = 1,
  capabilities: MediaTrackCapabilities = {},
): MockStream {
  const tracks = Array.from({ length: trackCount }, () => {
    let endedListener: EventListenerOrEventListenerObject | null = null
    const track = {
      stop: vi.fn<() => void>(),
      getSettings: vi.fn<() => MediaTrackSettings>(() => settings),
      getCapabilities: vi.fn<() => MediaTrackCapabilities>(() => capabilities),
      addEventListener: vi.fn<(type: string, listener: EventListenerOrEventListenerObject) => void>(
        (type: string, listener: EventListenerOrEventListenerObject): void => {
          if (type === 'ended') endedListener = listener
        },
      ),
      removeEventListener: vi.fn<() => void>(),
      fireEnded(): void {
        if (typeof endedListener === 'function') endedListener(new Event('ended'))
        else endedListener?.handleEvent(new Event('ended'))
      },
    }

    return track as unknown as MediaStreamTrack & {
      stop: Mock<() => void>
      fireEnded: () => void
    }
  })

  return {
    stream: markRaw({
      getTracks: () => tracks,
      getVideoTracks: () => tracks,
    } as unknown as MediaStream),
    tracks,
  }
}

function createDevice(kind: MediaDeviceKind, deviceId: string, label: string): MediaDeviceInfo {
  return {
    kind,
    deviceId,
    label,
    groupId: '',
    toJSON: () => ({}),
  }
}

function installMediaDevices(
  getUserMedia: Mock<GetUserMedia>,
  enumerateDevices: Mock<EnumerateDevices> = vi.fn<EnumerateDevices>().mockResolvedValue([]),
) {
  const mediaDevices = {
    getUserMedia,
    enumerateDevices,
    addEventListener: vi.fn<() => void>(),
    removeEventListener: vi.fn<() => void>(),
  } as unknown as MediaDevices

  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: mediaDevices,
  })

  return mediaDevices
}

function createCameraScope() {
  const scope = effectScope()
  let camera!: ReturnType<typeof useCamera>
  scope.run(() => {
    camera = useCamera()
  })

  return { camera, scope }
}

describe('useCamera', () => {
  beforeEach(() => {
    Object.defineProperty(window, 'isSecureContext', {
      configurable: true,
      value: true,
    })
  })

  it('prefers Rear on initial start while accepting an actual Front Camera fallback', async () => {
    const nextStream = createStream()
    const getUserMedia = vi.fn<GetUserMedia>().mockResolvedValue(nextStream.stream)
    const enumerateDevices = vi
      .fn<EnumerateDevices>()
      .mockResolvedValue([
        createDevice('audioinput', 'microphone-1', 'Microphone'),
        createDevice('videoinput', 'camera-1', 'Front Camera'),
      ])
    installMediaDevices(getUserMedia, enumerateDevices)
    const { camera, scope } = createCameraScope()

    await camera.startCamera()

    expect(getUserMedia).toHaveBeenCalledWith({
      audio: false,
      video: { facingMode: { ideal: 'environment' } },
    })
    expect(camera.devices.value).toEqual([{ deviceId: 'camera-1', label: 'Front Camera' }])
    expect(camera.selectedDeviceId.value).toBe('camera-1')
    expect(camera.facingMode.value).toBe('user')
    expect(camera.isMirrored.value).toBe(true)
    expect(enumerateDevices).toHaveBeenCalledTimes(2)
    scope.stop()
  })

  it('keeps an actual Rear Camera non-mirrored on initial start', async () => {
    const rearStream = createStream({ deviceId: 'camera-rear', facingMode: 'environment' })
    const getUserMedia = vi.fn<GetUserMedia>().mockResolvedValue(rearStream.stream)
    installMediaDevices(getUserMedia)
    const { camera, scope } = createCameraScope()

    await camera.startCamera()

    expect(camera.facingMode.value).toBe('environment')
    expect(camera.isMirrored.value).toBe(false)
    scope.stop()
  })

  it('uses a unique facingMode capability when settings omit the actual direction', async () => {
    const frontStream = createStream({ deviceId: 'camera-front' }, 1, {
      facingMode: ['user'],
    } as MediaTrackCapabilities)
    installMediaDevices(vi.fn<GetUserMedia>().mockResolvedValue(frontStream.stream))
    const { camera, scope } = createCameraScope()

    await camera.startCamera()

    expect(camera.facingMode.value).toBe('user')
    expect(camera.isMirrored.value).toBe(true)
    scope.stop()
  })

  it('falls back to the preferred direction when settings and capabilities are inconclusive', async () => {
    const stream = createStream({ deviceId: 'camera-unknown' }, 1, {
      facingMode: ['user', 'environment'],
    } as MediaTrackCapabilities)
    installMediaDevices(vi.fn<GetUserMedia>().mockResolvedValue(stream.stream))
    const { camera, scope } = createCameraScope()

    await camera.startCamera()

    expect(camera.facingMode.value).toBe('environment')
    expect(camera.isMirrored.value).toBe(false)
    scope.stop()
  })

  it('does not infer a direction from ambiguous capabilities for an explicit device', async () => {
    const stream = createStream({ deviceId: 'camera-selected' }, 1, {
      facingMode: ['user', 'environment'],
    } as MediaTrackCapabilities)
    installMediaDevices(vi.fn<GetUserMedia>().mockResolvedValue(stream.stream))
    const { camera, scope } = createCameraScope()

    await camera.switchDevice('camera-selected')

    expect(camera.selectedDeviceId.value).toBe('camera-selected')
    expect(camera.facingMode.value).toBeNull()
    expect(camera.isMirrored.value).toBe(false)
    scope.stop()
  })

  it('stops every Track when stopCamera is called', async () => {
    const currentStream = createStream({}, 2)
    installMediaDevices(vi.fn<GetUserMedia>().mockResolvedValue(currentStream.stream))
    const { camera, scope } = createCameraScope()
    await camera.startCamera()

    camera.stopCamera()

    expect(currentStream.tracks[0]?.stop).toHaveBeenCalledOnce()
    expect(currentStream.tracks[1]?.stop).toHaveBeenCalledOnce()
    expect(camera.stream.value).toBeNull()
    expect(camera.status.value).toBe('stopped')
    scope.stop()
  })

  it('stops the previous Stream before switching devices', async () => {
    const previousStream = createStream({ deviceId: 'camera-1' })
    const nextStream = createStream({ deviceId: 'camera-2' })
    const getUserMedia = vi
      .fn<GetUserMedia>()
      .mockResolvedValueOnce(previousStream.stream)
      .mockResolvedValueOnce(nextStream.stream)
    installMediaDevices(getUserMedia)
    const { camera, scope } = createCameraScope()
    await camera.startCamera()

    await camera.switchDevice('camera-2')

    expect(previousStream.tracks[0]?.stop).toHaveBeenCalledOnce()
    expect(getUserMedia).toHaveBeenNthCalledWith(2, {
      audio: false,
      video: { deviceId: { exact: 'camera-2' } },
    })
    expect(camera.selectedDeviceId.value).toBe('camera-2')
    scope.stop()
  })

  it('uses facingMode constraints for Front and Rear Cameras', async () => {
    const frontStream = createStream({ facingMode: 'user' })
    const rearStream = createStream({ facingMode: 'environment' })
    const getUserMedia = vi
      .fn<GetUserMedia>()
      .mockResolvedValueOnce(frontStream.stream)
      .mockResolvedValueOnce(rearStream.stream)
    installMediaDevices(getUserMedia)
    const { camera, scope } = createCameraScope()

    await camera.switchFacingMode('user')
    await camera.switchFacingMode('environment')

    expect(getUserMedia).toHaveBeenNthCalledWith(1, {
      audio: false,
      video: { facingMode: { ideal: 'user' } },
    })
    expect(getUserMedia).toHaveBeenNthCalledWith(2, {
      audio: false,
      video: { facingMode: { ideal: 'environment' } },
    })
    expect(camera.facingMode.value).toBe('environment')
    scope.stop()
  })

  it('keeps explicit Front and device selections after the initial Rear preference', async () => {
    const initialRear = createStream({ deviceId: 'camera-rear', facingMode: 'environment' })
    const selectedFront = createStream({ deviceId: 'camera-front', facingMode: 'user' })
    const selectedDevice = createStream({ deviceId: 'camera-external' })
    const getUserMedia = vi
      .fn<GetUserMedia>()
      .mockResolvedValueOnce(initialRear.stream)
      .mockResolvedValueOnce(selectedFront.stream)
      .mockResolvedValueOnce(selectedDevice.stream)
    installMediaDevices(getUserMedia)
    const { camera, scope } = createCameraScope()

    await camera.startCamera()
    await camera.switchFacingMode('user')
    await camera.switchDevice('camera-external')

    expect(getUserMedia).toHaveBeenNthCalledWith(1, {
      audio: false,
      video: { facingMode: { ideal: 'environment' } },
    })
    expect(getUserMedia).toHaveBeenNthCalledWith(2, {
      audio: false,
      video: { facingMode: { ideal: 'user' } },
    })
    expect(getUserMedia).toHaveBeenNthCalledWith(3, {
      audio: false,
      video: { deviceId: { exact: 'camera-external' } },
    })
    expect(camera.selectedDeviceId.value).toBe('camera-external')
    expect(camera.facingMode.value).toBeNull()
    scope.stop()
  })

  it.each([
    ['NotAllowedError', 'permission-denied'],
    ['NotFoundError', 'device-not-found'],
    ['NotReadableError', 'device-busy'],
    ['OverconstrainedError', 'constraint-failed'],
    ['SecurityError', 'insecure-context'],
    ['UnexpectedError', 'unknown'],
  ] as const)('converts %s to %s', async (errorName, expectedCode) => {
    const getUserMedia = vi
      .fn<GetUserMedia>()
      .mockRejectedValue(new DOMException('Browser detail', errorName))
    installMediaDevices(getUserMedia)
    const { camera, scope } = createCameraScope()

    await camera.startCamera()

    expect(camera.error.value).toEqual({ code: expectedCode })
    expect(camera.error.value).not.toHaveProperty('message')
    expect(camera.status.value).toBe('error')
    scope.stop()
  })

  it('represents a definitive device disconnection with a stable code', async () => {
    const currentStream = createStream()
    installMediaDevices(vi.fn<GetUserMedia>().mockResolvedValue(currentStream.stream))
    const { camera, scope } = createCameraScope()

    await camera.startCamera()
    currentStream.tracks[0]?.fireEnded()

    expect(camera.stream.value).toBeNull()
    expect(camera.error.value).toEqual({ code: 'device-disconnected' })
    expect(camera.error.value).not.toHaveProperty('message')
    expect(camera.status.value).toBe('error')
    scope.stop()
  })

  it('stops a Stream returned by an obsolete getUserMedia request', async () => {
    const obsoleteStream = createStream({ deviceId: 'camera-old' })
    const currentStream = createStream({ deviceId: 'camera-new' })
    let resolveObsoleteRequest!: (stream: MediaStream) => void
    const obsoleteRequest = new Promise<MediaStream>((resolve) => {
      resolveObsoleteRequest = resolve
    })
    const getUserMedia = vi
      .fn<GetUserMedia>()
      .mockReturnValueOnce(obsoleteRequest)
      .mockResolvedValueOnce(currentStream.stream)
    installMediaDevices(getUserMedia)
    const { camera, scope } = createCameraScope()

    const firstStart = camera.startCamera()
    const secondStart = camera.startCamera()
    await secondStart
    resolveObsoleteRequest(obsoleteStream.stream)
    await firstStart

    expect(obsoleteStream.tracks[0]?.stop).toHaveBeenCalledOnce()
    expect(currentStream.tracks[0]?.stop).not.toHaveBeenCalled()
    expect(camera.stream.value).toBe(currentStream.stream)
    scope.stop()
  })

  it('stops the active Stream when its scope is disposed', async () => {
    const currentStream = createStream()
    installMediaDevices(vi.fn<GetUserMedia>().mockResolvedValue(currentStream.stream))
    const { camera, scope } = createCameraScope()
    await camera.startCamera()

    scope.stop()

    expect(currentStream.tracks[0]?.stop).toHaveBeenCalledOnce()
  })
})
