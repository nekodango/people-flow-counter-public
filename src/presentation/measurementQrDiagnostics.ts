import jsQR from 'jsqr'
import { parseMeasurementQrFrame } from '@/domain/measurementQrCodec'

const maxSnapshotSide = 1920
const maxSnapshotPixels = 1920 * 1080

type Outcome = 'valid' | 'invalid' | 'unreadable' | 'error'
interface Analysis {
  target: 800 | 1280 | 'source'
  width: number
  height: number
  outcome: Outcome
  elapsedMs: number
  reused: boolean
}

function fitLongEdge(width: number, height: number, target: 800 | 1280) {
  const scale = Math.min(1, target / Math.max(width, height))
  return {
    target,
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  }
}

// Custom and paired camera names can contain an owner's name or a serial number.
function diagnosticCameraLabel(label: string) {
  const standardLabels = [
    /^camera2? [0-9]{1,2}(, facing (back|front|external))?$/i,
    /^(back|front|rear)( (dual |triple |ultra wide |wide |telephoto )?camera)?$/i,
    /^(前面|背面|フロント|バック)カメラ$/,
  ]
  return standardLabels.some((pattern) => pattern.test(label)) ? label : undefined
}

function classify(pixels: ImageData): Outcome {
  const symbol = jsQR(pixels.data, pixels.width, pixels.height, { inversionAttempts: 'dontInvert' })
  if (!symbol) return 'unreadable'
  try {
    parseMeasurementQrFrame(symbol.data)
    return 'valid'
  } catch {
    return 'invalid'
  }
}

export async function diagnoseMeasurementQr(video: HTMLVideoElement, signal: AbortSignal) {
  signal.throwIfAborted()
  const { videoWidth, videoHeight, currentTime } = video
  const stream = video.srcObject as MediaStream | null
  const track = stream?.getVideoTracks()[0]
  if (
    !videoWidth ||
    !videoHeight ||
    video.readyState < 2 ||
    document.hidden ||
    track?.readyState !== 'live'
  )
    throw new Error('QR diagnostic frame unavailable')

  const settings = track.getSettings?.()
  const longSide = Math.max(videoWidth, videoHeight)
  const scale = Math.min(
    1,
    maxSnapshotSide / longSide,
    Math.sqrt(maxSnapshotPixels / (videoWidth * videoHeight)),
  )
  const snapshot = document.createElement('canvas')
  const resized = document.createElement('canvas')
  try {
    snapshot.width = Math.max(1, Math.floor(videoWidth * scale))
    snapshot.height = Math.max(1, Math.floor(videoHeight * scale))
    const source = snapshot.getContext('2d', { willReadFrequently: true })
    if (!source) throw new Error('Canvas unavailable')
    // Read the live video exactly once, before yielding, including for oversized camera frames.
    source.drawImage(video, 0, 0, snapshot.width, snapshot.height)

    const analyses: Analysis[] = []
    const sizes = [
      fitLongEdge(videoWidth, videoHeight, 800),
      fitLongEdge(videoWidth, videoHeight, 1280),
      { target: 'source' as const, width: snapshot.width, height: snapshot.height },
    ]
    for (const { target, width, height } of sizes) {
      const previous = analyses.find((item) => item.width === width && item.height === height)
      if (previous) {
        analyses.push({ ...previous, target, reused: true })
        continue
      }

      // Let the UI paint and the camera owner cancel between synchronous jsQR calls.
      await new Promise<void>((resolve) => setTimeout(resolve, 0))
      signal.throwIfAborted()
      const start = performance.now()
      let outcome: Outcome
      try {
        let ctx = source
        if (width !== snapshot.width || height !== snapshot.height) {
          resized.width = width
          resized.height = height
          const dest = resized.getContext('2d', { willReadFrequently: true })
          if (!dest) throw new Error('Canvas unavailable')
          dest.drawImage(snapshot, 0, 0, width, height)
          ctx = dest
        }
        outcome = classify(ctx.getImageData(0, 0, width, height))
      } catch {
        outcome = 'error'
      }
      analyses.push({
        target,
        width,
        height,
        outcome,
        elapsedMs: performance.now() - start,
        reused: false,
      })
    }
    return {
      cameraLabel: diagnosticCameraLabel(track.label),
      settingsWidth: settings?.width,
      settingsHeight: settings?.height,
      facingMode: settings?.facingMode,
      videoWidth,
      videoHeight,
      currentTime,
      snapshotWidth: snapshot.width,
      snapshotHeight: snapshot.height,
      analyses,
    }
  } finally {
    snapshot.width = snapshot.height = resized.width = resized.height = 0
  }
}
