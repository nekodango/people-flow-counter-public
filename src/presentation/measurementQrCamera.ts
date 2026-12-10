import jsQR from 'jsqr'

const scanDelayMs = 250
const maxSide = 800

export type QrCameraMode = 'normal' | 'high-resolution'

interface CaptureOptions {
  mode: QrCameraMode
  onFallback?: () => void
}

let pendingRequest: Promise<MediaStream> | undefined

async function requestCamera(signal: AbortSignal, { mode, onFallback }: CaptureOptions) {
  const video = { facingMode: { ideal: 'environment' } }
  if (mode === 'high-resolution') {
    try {
      return await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { ...video, width: { ideal: 1280 }, height: { ideal: 720 } },
      })
    } catch (error) {
      const name = error && typeof error === 'object' && 'name' in error ? error.name : undefined
      if (
        signal.aborted ||
        name === 'NotAllowedError' ||
        name === 'SecurityError' ||
        name === 'AbortError' ||
        name === 'InvalidStateError'
      ) {
        throw error
      }
      onFallback?.()
    }
  }
  return navigator.mediaDevices.getUserMedia({ audio: false, video })
}

export async function scanMeasurementQr(
  video: HTMLVideoElement,
  signal: AbortSignal,
  onFrame: (raw: string) => void,
  onFailure: () => void,
  options: CaptureOptions = { mode: 'normal' },
) {
  // A stopped receiver may still be waiting on the browser's camera permission dialog.
  // Let it release any late stream before another start (including a reopened receiver).
  while (pendingRequest) {
    try {
      await pendingRequest
    } catch {
      // The previous receiver handles its own acquisition error.
    }
  }
  if (signal.aborted) return
  pendingRequest = requestCamera(signal, options)
  let stream: MediaStream
  try {
    stream = await pendingRequest
  } finally {
    pendingRequest = undefined
  }
  const canvas = document.createElement('canvas')
  let timer: ReturnType<typeof setTimeout>
  let lastRaw: string | undefined
  let lastTime = -1
  const tracks = stream.getTracks()

  function release() {
    clearTimeout(timer)
    video.removeEventListener('error', onFailure)
    for (const track of tracks) {
      track.removeEventListener('ended', onFailure)
      track.stop()
    }
    if (video.srcObject === stream) video.srcObject = null
    canvas.width = canvas.height = 0
  }
  if (signal.aborted) {
    release()
    return
  }
  signal.addEventListener('abort', release, { once: true })
  for (const track of tracks) track.addEventListener('ended', onFailure)
  video.addEventListener('error', onFailure)
  video.srcObject = stream
  await video.play()
  if (signal.aborted) return
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw new Error('Canvas unavailable')

  function scan() {
    if (signal.aborted) return
    try {
      const { videoWidth, videoHeight, currentTime } = video
      if (videoWidth && videoHeight && video.readyState >= 2 && currentTime !== lastTime) {
        lastTime = currentTime
        const scale = Math.min(1, maxSide / Math.max(videoWidth, videoHeight))
        const w = Math.max(1, Math.round(videoWidth * scale))
        const h = Math.max(1, Math.round(videoHeight * scale))
        if (canvas.width !== w || canvas.height !== h) {
          canvas.width = w
          canvas.height = h
        }
        ctx!.drawImage(video, 0, 0, w, h)
        const pixels = ctx!.getImageData(0, 0, w, h)
        const raw = jsQR(pixels.data, w, h, { inversionAttempts: 'dontInvert' })?.data
        if (raw !== undefined && raw !== lastRaw) onFrame(raw)
        lastRaw = raw
      }
    } catch {
      onFailure()
      return
    }
    if (!signal.aborted) timer = setTimeout(scan, scanDelayMs)
  }
  scan()
}
