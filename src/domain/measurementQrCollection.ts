import { maxQrScans, parseMeasurementQrFrame } from './measurementQrCodec'

/** One volatile transfer. A rejected scan never changes the accepted frames. */
export class MeasurementQrCollection {
  private frames = new Map<number, string>()
  private digest = ''
  private scans = 0
  total = 0

  add(raw: string) {
    if (this.scans >= maxQrScans) return 'limit'
    this.scans++
    const { digest, index, total } = parseMeasurementQrFrame(raw)
    if (this.total && (digest !== this.digest || total !== this.total)) return 'mixed'
    const previous = this.frames.get(index)
    if (previous !== undefined) return previous === raw ? 'duplicate' : 'conflict'
    this.digest = digest
    this.total = total
    this.frames.set(index, raw)
    return 'added'
  }

  get count() {
    return this.frames.size
  }

  get missing() {
    return Array.from({ length: this.total }, (_, i) => i + 1).filter((i) => !this.frames.has(i))
  }

  values() {
    return this.frames.values()
  }
}
