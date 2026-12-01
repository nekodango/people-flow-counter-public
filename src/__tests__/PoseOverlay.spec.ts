import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import PoseOverlay from '@/components/PoseOverlay.vue'
import type { DetectedPose } from '@/types/pose'

function createCanvasContext(): CanvasRenderingContext2D {
  return {
    arc: vi.fn<
      (x: number, y: number, radius: number, startAngle: number, endAngle: number) => void
    >(),
    beginPath: vi.fn<() => void>(),
    clearRect: vi.fn<(x: number, y: number, width: number, height: number) => void>(),
    fill: vi.fn<() => void>(),
    fillText: vi.fn<(text: string, x: number, y: number, maxWidth?: number) => void>(),
    lineTo: vi.fn<(x: number, y: number) => void>(),
    moveTo: vi.fn<(x: number, y: number) => void>(),
    setLineDash: vi.fn<(segments: number[]) => void>(),
    setTransform:
      vi.fn<(a: number, b: number, c: number, d: number, e: number, f: number) => void>(),
    stroke: vi.fn<() => void>(),
    strokeRect: vi.fn<(x: number, y: number, width: number, height: number) => void>(),
  } as unknown as CanvasRenderingContext2D
}

describe('PoseOverlay', () => {
  let context: CanvasRenderingContext2D

  beforeEach(() => {
    context = createCanvasContext()
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as never)
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1280)
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(720)
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  const pose: DetectedPose = {
    trackingId: 42,
    score: 0.9,
    keypoints: [
      { name: 'left_shoulder', x: 200, y: 150, score: 0.9 },
      { name: 'right_shoulder', x: 400, y: 150, score: 0.9 },
    ],
    boundingBox: {
      xMin: 100,
      yMin: 100,
      xMax: 300,
      yMax: 400,
      width: 200,
      height: 300,
    },
    bottomCenter: { x: 200, y: 400 },
    sourceWidth: 640,
    sourceHeight: 480,
    inferenceTimestamp: 1000,
  }

  const lineCrossingDebug = {
    line: { p1: { x: 128, y: 240 }, p2: { x: 512, y: 240 } },
    deadBandPx: 7.2,
    tracks: [
      {
        trackingId: 7,
        point: { x: 320, y: 300 },
        currentSide: 'SIDE_A' as const,
        stableSide: 'SIDE_A' as const,
      },
    ],
    latestCrossingPoint: { x: 320, y: 240 },
  }

  it('starts with detection rendering on, Skeleton off, and detailed Debug off', () => {
    const wrapper = mount(PoseOverlay, {
      props: {
        poses: [],
        sourceWidth: 640,
        sourceHeight: 480,
        mirrored: false,
      },
    })

    expect(wrapper.props('showDetectionOverlay')).toBe(true)
    expect(wrapper.props('showSkeleton')).toBe(false)
    expect(wrapper.props('showDebugOverlay')).toBe(false)
  })

  it('draws Bounding Box, Tracking ID, Dead Band, and representative point by default', () => {
    mount(PoseOverlay, {
      props: {
        poses: [pose],
        sourceWidth: 640,
        sourceHeight: 480,
        mirrored: false,
        lineCrossingDebug,
      },
    })

    const fillText = vi.mocked(context.fillText)
    expect(context.strokeRect).toHaveBeenCalledOnce()
    expect(fillText).toHaveBeenCalledWith('ID 42', expect.any(Number), expect.any(Number))
    expect(context.stroke).toHaveBeenCalledTimes(2)
    expect(context.arc).toHaveBeenCalledExactlyOnceWith(
      expect.any(Number),
      expect.any(Number),
      5,
      0,
      Math.PI * 2,
    )
    expect(fillText).not.toHaveBeenCalledWith(
      expect.stringContaining('current:'),
      expect.any(Number),
      expect.any(Number),
    )
  })

  it('hides Bounding Box, Tracking ID, and Dead Band when detection rendering is off', () => {
    mount(PoseOverlay, {
      props: {
        poses: [pose],
        sourceWidth: 640,
        sourceHeight: 480,
        mirrored: false,
        showDetectionOverlay: false,
        lineCrossingDebug,
      },
    })

    expect(context.strokeRect).not.toHaveBeenCalled()
    expect(context.fillText).not.toHaveBeenCalled()
    expect(context.stroke).not.toHaveBeenCalled()
    expect(context.arc).not.toHaveBeenCalled()
  })

  it('draws Side state and crossing point without the detection point when only Debug is on', () => {
    mount(PoseOverlay, {
      props: {
        poses: [pose],
        sourceWidth: 640,
        sourceHeight: 480,
        mirrored: false,
        showDetectionOverlay: false,
        showDebugOverlay: true,
        lineCrossingDebug,
      },
    })

    expect(context.strokeRect).not.toHaveBeenCalled()
    expect(context.stroke).not.toHaveBeenCalled()
    expect(context.arc).toHaveBeenCalledExactlyOnceWith(
      expect.any(Number),
      expect.any(Number),
      7,
      0,
      Math.PI * 2,
    )
    expect(context.fillText).toHaveBeenCalledWith(
      'current: SIDE_A / stable: SIDE_A',
      expect.any(Number),
      expect.any(Number),
    )
    expect(context.fillText).not.toHaveBeenCalledWith(
      'ID 42',
      expect.any(Number),
      expect.any(Number),
    )
  })

  it('combines detection rendering with detailed Debug rendering independently', () => {
    mount(PoseOverlay, {
      props: {
        poses: [pose],
        sourceWidth: 640,
        sourceHeight: 480,
        mirrored: false,
        showDebugOverlay: true,
        lineCrossingDebug,
      },
    })

    expect(context.strokeRect).toHaveBeenCalledOnce()
    expect(context.arc).toHaveBeenCalledWith(
      expect.any(Number),
      expect.any(Number),
      5,
      0,
      Math.PI * 2,
    )
    expect(context.arc).toHaveBeenCalledWith(
      expect.any(Number),
      expect.any(Number),
      7,
      0,
      Math.PI * 2,
    )
    expect(context.fillText).toHaveBeenCalledWith(
      'current: SIDE_A / stable: SIDE_A',
      expect.any(Number),
      expect.any(Number),
    )
  })

  it('can draw Skeleton alone while detection rendering and detailed Debug are off', () => {
    mount(PoseOverlay, {
      props: {
        poses: [pose],
        sourceWidth: 640,
        sourceHeight: 480,
        mirrored: false,
        showDetectionOverlay: false,
        showDebugOverlay: false,
        showSkeleton: true,
        lineCrossingDebug,
      },
    })

    expect(context.stroke).toHaveBeenCalledOnce()
    expect(context.strokeRect).not.toHaveBeenCalled()
    expect(context.fillText).not.toHaveBeenCalled()
  })

  it('removes detailed Debug while leaving detection rendering visible', async () => {
    const wrapper = mount(PoseOverlay, {
      props: {
        poses: [pose],
        sourceWidth: 640,
        sourceHeight: 480,
        mirrored: false,
        showDebugOverlay: true,
        lineCrossingDebug,
      },
    })
    vi.clearAllMocks()

    await wrapper.setProps({ showDebugOverlay: false })
    await nextTick()

    expect(context.strokeRect).toHaveBeenCalledOnce()
    expect(context.fillText).toHaveBeenCalledWith('ID 42', expect.any(Number), expect.any(Number))
    expect(context.stroke).toHaveBeenCalledTimes(2)
    expect(context.arc).toHaveBeenCalledExactlyOnceWith(
      expect.any(Number),
      expect.any(Number),
      5,
      0,
      Math.PI * 2,
    )
    expect(context.fillText).not.toHaveBeenCalledWith(
      expect.stringContaining('current:'),
      expect.any(Number),
      expect.any(Number),
    )
  })

  it('removes Skeleton alone while leaving detection rendering visible', async () => {
    const wrapper = mount(PoseOverlay, {
      props: {
        poses: [pose],
        sourceWidth: 640,
        sourceHeight: 480,
        mirrored: false,
        showSkeleton: true,
        lineCrossingDebug,
      },
    })
    vi.clearAllMocks()

    await wrapper.setProps({ showSkeleton: false })
    await nextTick()

    expect(context.strokeRect).toHaveBeenCalledOnce()
    expect(context.fillText).toHaveBeenCalledWith('ID 42', expect.any(Number), expect.any(Number))
    expect(context.stroke).toHaveBeenCalledTimes(2)
    expect(context.arc).toHaveBeenCalledExactlyOnceWith(
      expect.any(Number),
      expect.any(Number),
      5,
      0,
      Math.PI * 2,
    )
  })
})
