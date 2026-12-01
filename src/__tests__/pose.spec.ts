import { describe, expect, it } from 'vitest'

import type { Pose as TensorFlowPose } from '@tensorflow-models/pose-detection'

import { normalizePoses } from '@/types/pose'
import { cameraPixelToDisplay, createContainTransform } from '@/utils/cameraCoordinates'

function createPose(overrides: Partial<TensorFlowPose> = {}): TensorFlowPose {
  return {
    keypoints: [{ x: 10, y: 20, name: 'nose', score: 0.9 }],
    score: 0.8,
    id: 7,
    box: {
      xMin: 10,
      yMin: 20,
      xMax: 110,
      yMax: 220,
      width: 100,
      height: 200,
    },
    ...overrides,
  }
}

describe('Pose normalization', () => {
  it('handles a Pose without a tracking ID', () => {
    const [pose] = normalizePoses([createPose({ id: undefined })], 640, 480, 1000)

    expect(pose?.trackingId).toBeNull()
  })

  it('does not create a representative point without a Bounding Box', () => {
    const [pose] = normalizePoses([createPose({ box: undefined })], 640, 480, 1000)

    expect(pose?.boundingBox).toBeNull()
    expect(pose?.bottomCenter).toBeNull()
  })

  it.each([
    { width: 0, height: 200 },
    { width: -1, height: 200 },
    { width: Number.NaN, height: 200 },
    { width: 100, height: Number.POSITIVE_INFINITY },
  ])('rejects an invalid Bounding Box: %o', ({ width, height }) => {
    const [pose] = normalizePoses(
      [
        createPose({
          box: { xMin: 10, yMin: 20, xMax: 110, yMax: 220, width, height },
        }),
      ],
      640,
      480,
      1000,
    )

    expect(pose?.boundingBox).toBeNull()
    expect(pose?.bottomCenter).toBeNull()
  })

  it('clamps a Bounding Box to the source video and calculates its bottom center', () => {
    const [pose] = normalizePoses(
      [
        createPose({
          box: {
            xMin: -20,
            yMin: -10,
            xMax: 700,
            yMax: 500,
            width: 720,
            height: 510,
          },
        }),
      ],
      640,
      480,
      1234,
    )

    expect(pose).toMatchObject({
      boundingBox: {
        xMin: 0,
        yMin: 0,
        xMax: 640,
        yMax: 480,
        width: 640,
        height: 480,
      },
      bottomCenter: { x: 320, y: 480 },
      sourceWidth: 640,
      sourceHeight: 480,
      inferenceTimestamp: 1234,
    })
  })
})

describe('Pose overlay coordinates', () => {
  it('maps non-mirrored coordinates with object-fit contain letterboxing', () => {
    const transform = createContainTransform(640, 480, 1280, 720)

    expect(transform).not.toBeNull()
    expect(cameraPixelToDisplay({ x: 0, y: 0 }, transform!, false)).toEqual({
      x: 160,
      y: 0,
    })
    expect(cameraPixelToDisplay({ x: 640, y: 480 }, transform!, false)).toEqual({
      x: 1120,
      y: 720,
    })
  })

  it('mirrors only the display X coordinate and preserves letterboxing', () => {
    const transform = createContainTransform(640, 480, 1280, 720)

    expect(transform).not.toBeNull()
    expect(cameraPixelToDisplay({ x: 0, y: 100 }, transform!, true)).toEqual({
      x: 1120,
      y: 150,
    })
    expect(cameraPixelToDisplay({ x: 640, y: 100 }, transform!, true)).toEqual({
      x: 160,
      y: 150,
    })
  })
})
