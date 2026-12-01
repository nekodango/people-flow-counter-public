import { describe, expect, it } from 'vitest'

import {
  cameraNormalizedToDisplay,
  cameraPixelToDisplay,
  clampToCameraContent,
  createContainTransform,
  displayToCameraNormalized,
  isInsideCameraContent,
} from '@/utils/cameraCoordinates'

describe('cameraCoordinates', () => {
  it('creates the same transform as object-fit contain with horizontal letterboxing', () => {
    const transform = createContainTransform(640, 480, 1280, 720)

    expect(transform).toMatchObject({
      scale: 1.5,
      offsetX: 160,
      offsetY: 0,
      contentWidth: 960,
      contentHeight: 720,
    })
  })

  it('creates a contain transform with vertical letterboxing', () => {
    const transform = createContainTransform(1920, 1080, 800, 800)

    expect(transform?.scale).toBeCloseTo(5 / 12)
    expect(transform?.offsetX).toBeCloseTo(0)
    expect(transform?.offsetY).toBeCloseTo(175)
    expect(transform?.contentWidth).toBeCloseTo(800)
    expect(transform?.contentHeight).toBeCloseTo(450)
  })

  it('supports a portrait Camera source', () => {
    const transform = createContainTransform(1080, 1920, 1000, 600)

    expect(transform?.offsetX).toBeCloseTo(331.25)
    expect(transform?.offsetY).toBeCloseTo(0)
    expect(transform?.contentWidth).toBeCloseTo(337.5)
    expect(transform?.contentHeight).toBeCloseTo(600)
  })

  it('rejects invalid source or display dimensions', () => {
    expect(createContainTransform(0, 480, 1280, 720)).toBeNull()
    expect(createContainTransform(640, -1, 1280, 720)).toBeNull()
    expect(createContainTransform(640, 480, Number.NaN, 720)).toBeNull()
  })

  it('maps Camera pixels and normalized endpoints into display coordinates', () => {
    const transform = createContainTransform(640, 480, 1280, 720)!

    expect(cameraPixelToDisplay({ x: 320, y: 240 }, transform, false)).toEqual({
      x: 640,
      y: 360,
    })
    expect(cameraNormalizedToDisplay({ x: 0, y: 0 }, transform, false)).toEqual({
      x: 160,
      y: 0,
    })
    expect(cameraNormalizedToDisplay({ x: 1, y: 1 }, transform, false)).toEqual({
      x: 1120,
      y: 720,
    })
  })

  it('round-trips non-mirrored display coordinates through Camera normalized coordinates', () => {
    const transform = createContainTransform(1920, 1080, 800, 800)!
    const cameraPoint = { x: 0.23, y: 0.78 }
    const displayPoint = cameraNormalizedToDisplay(cameraPoint, transform, false)

    expect(displayToCameraNormalized(displayPoint, transform, false).x).toBeCloseTo(cameraPoint.x)
    expect(displayToCameraNormalized(displayPoint, transform, false).y).toBeCloseTo(cameraPoint.y)
  })

  it('round-trips mirrored coordinates inside the Camera content letterbox', () => {
    const transform = createContainTransform(640, 480, 1280, 720)!
    const cameraPoint = { x: 0.2, y: 0.7 }
    const displayPoint = cameraNormalizedToDisplay(cameraPoint, transform, true)

    expect(displayPoint.x).toBeCloseTo(928)
    expect(displayToCameraNormalized(displayPoint, transform, true).x).toBeCloseTo(0.2)
    expect(displayToCameraNormalized(displayPoint, transform, true).y).toBeCloseTo(0.7)
  })

  it('detects Camera content boundaries and rejects letterbox space', () => {
    const transform = createContainTransform(640, 480, 1280, 720)!

    expect(isInsideCameraContent({ x: 160, y: 0 }, transform)).toBe(true)
    expect(isInsideCameraContent({ x: 1120, y: 720 }, transform)).toBe(true)
    expect(isInsideCameraContent({ x: 159.9, y: 360 }, transform)).toBe(false)
    expect(isInsideCameraContent({ x: 1120.1, y: 360 }, transform)).toBe(false)
  })

  it('clamps an outside drag to the nearest Camera content boundary', () => {
    const transform = createContainTransform(640, 480, 1280, 720)!

    expect(clampToCameraContent({ x: -100, y: 900 }, transform)).toEqual({
      x: 160,
      y: 720,
    })
    expect(displayToCameraNormalized({ x: -100, y: 900 }, transform, false)).toEqual({
      x: 0,
      y: 1,
    })
    expect(displayToCameraNormalized({ x: -100, y: 900 }, transform, true)).toEqual({
      x: 1,
      y: 1,
    })
  })
})
