import qrcode from 'qrcode-generator'

/** Draw one Model 2 symbol at one pixel per module, including its quiet zone. */
export function drawMeasurementQr(canvas: HTMLCanvasElement, frame: string) {
  const qr = qrcode(0, 'M')
  qr.addData(frame, 'Alphanumeric')
  qr.make()
  const modules = qr.getModuleCount()
  const version = (modules - 17) / 4
  if (version > 20) throw new RangeError('QR frame exceeds version 20')

  const margin = 4
  const side = modules + margin * 2
  canvas.width = canvas.height = side
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvas unavailable')
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, side, side)
  ctx.fillStyle = '#000'
  for (let row = 0; row < modules; row++) {
    for (let col = 0; col < modules; col++) {
      if (qr.isDark(row, col)) ctx.fillRect(col + margin, row + margin, 1, 1)
    }
  }
  return side
}
