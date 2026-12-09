// @vitest-environment node
import jsQR from 'jsqr'
import { describe, expect, it } from 'vitest'
import { encodeMeasurementQr } from '@/domain/measurementQrCodec'
import { drawMeasurementQr } from '@/presentation/measurementQrImage'
import { qrHistory } from '@/presentation/measurementQrFixture'

// Capture the renderer's actual fillRect operations in a scaled RGBA bitmap for jsQR.
function render(frame: string) {
  const scale = 3
  let pixels: Uint8ClampedArray
  const canvas = {
    width: 0,
    height: 0,
    getContext() {
      const width = canvas.width * scale
      pixels = new Uint8ClampedArray(width * width * 4)
      return {
        fillStyle: '',
        fillRect(x: number, y: number, w: number, h: number) {
          const color = this.fillStyle === '#000' ? 0 : 255
          for (let row = y * scale; row < (y + h) * scale; row++) {
            for (let col = x * scale; col < (x + w) * scale; col++) {
              const offset = (row * width + col) * 4
              pixels.fill(color, offset, offset + 3)
              pixels[offset + 3] = 255
            }
          }
        },
      }
    },
  }
  const side = drawMeasurementQr(canvas as unknown as HTMLCanvasElement, frame)
  const width = side * scale
  const symbol = jsQR(pixels!, width, width)
  const dark = (x: number, y: number) => pixels[(y * width + x) * scale * 4] === 0
  const modules = side - 8
  // Two EC-level bits in the vertical copy of the masked format word (ISO 18004).
  const ecLevel = (Number(dark(12, 4 + modules - 1)) * 2 + Number(dark(12, 4 + modules - 2))) ^ 2
  expect(ecLevel).toBe(0) // M
  for (let i = 0; i < side; i++) {
    for (let j = 0; j < 4; j++) {
      expect(dark(i, j) || dark(j, i) || dark(i, side - j - 1) || dark(side - j - 1, i)).toBe(false)
    }
  }
  expect(symbol?.chunks).toEqual([{ type: 'alphanumeric', text: frame }])
  expect(symbol?.data).toBe(frame)
  return symbol!.version
}

describe('measurement QR image', () => {
  it.each([1, 5, 15, 60] as const)('round-trips D-3 frames at %i minutes', async (size) => {
    const frames = await encodeMeasurementQr(qrHistory(1), size)
    for (const frame of frames) expect(render(frame)).toBeLessThanOrEqual(20)
  })

  it('uses the smallest version and preserves internal and trailing spaces', () => {
    expect(render('A  B ')).toBe(1)
    expect(render('A'.repeat(969) + ' ')).toBe(20)
    expect(() => render('A'.repeat(971))).toThrow('version 20')
  })
})
