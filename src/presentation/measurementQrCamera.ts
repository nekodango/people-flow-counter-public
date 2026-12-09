import jsQR from 'jsqr'

const scanDelayMs = 250
const maxSide = 800

/** One camera request and one serial scan loop per explicit start. */
export async function scanMeasurementQr(
  video: HTMLVideoElement,
  signal: AbortSignal,
  onFrame: (raw: string) => void,
  onFailure: () => void,
) {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: { facingMode: { ideal: 'environment' } },
  })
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
