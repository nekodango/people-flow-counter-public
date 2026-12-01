import { readonly, shallowRef } from 'vue'

import { FIXED_PHASE_3_LINE } from '@/domain/lineCrossing'
import type { NormalizedLineSegment } from '@/types/lineCrossing'
import type { PosePoint } from '@/types/pose'

export type LineEditingMode = 'inactive' | 'awaiting-start' | 'drawing' | 'preview'
export type CountingLineMessageCode = 'line-too-short' | 'display-size-changed'

export interface UseCountingLineOptions {
  initialLine?: NormalizedLineSegment
  minimumLineLengthRatio?: number
}

export const DEFAULT_MINIMUM_LINE_LENGTH_RATIO = 0.1

function cloneLine(line: Readonly<NormalizedLineSegment>): NormalizedLineSegment {
  return {
    id: line.id,
    p1: { ...line.p1 },
    p2: { ...line.p2 },
  }
}

function isNormalizedPoint(point: PosePoint): boolean {
  return (
    Number.isFinite(point.x) &&
    Number.isFinite(point.y) &&
    point.x >= 0 &&
    point.x <= 1 &&
    point.y >= 0 &&
    point.y <= 1
  )
}

export function getLineLengthRatio(
  line: Readonly<NormalizedLineSegment>,
  sourceWidth: number,
  sourceHeight: number,
): number | null {
  if (
    !Number.isFinite(sourceWidth) ||
    !Number.isFinite(sourceHeight) ||
    sourceWidth <= 0 ||
    sourceHeight <= 0 ||
    !isNormalizedPoint(line.p1) ||
    !isNormalizedPoint(line.p2)
  ) {
    return null
  }

  const pixelLength = Math.hypot(
    (line.p2.x - line.p1.x) * sourceWidth,
    (line.p2.y - line.p1.y) * sourceHeight,
  )

  return pixelLength / Math.min(sourceWidth, sourceHeight)
}

export function useCountingLine(options: UseCountingLineOptions = {}) {
  const minimumLineLengthRatio = options.minimumLineLengthRatio ?? DEFAULT_MINIMUM_LINE_LENGTH_RATIO
  const line = shallowRef<NormalizedLineSegment>(
    cloneLine(options.initialLine ?? FIXED_PHASE_3_LINE),
  )
  const originalLine = shallowRef<NormalizedLineSegment | null>(null)
  const draftLine = shallowRef<NormalizedLineSegment | null>(null)
  const editingMode = shallowRef<LineEditingMode>('inactive')
  const messageCode = shallowRef<CountingLineMessageCode | null>(null)

  function beginEditing(): void {
    if (editingMode.value !== 'inactive') return
    originalLine.value = cloneLine(line.value)
    draftLine.value = null
    messageCode.value = null
    editingMode.value = 'awaiting-start'
  }

  function beginDraft(point: PosePoint): boolean {
    if (editingMode.value !== 'awaiting-start' || !isNormalizedPoint(point)) return false

    draftLine.value = {
      id: line.value.id,
      p1: { ...point },
      p2: { ...point },
    }
    messageCode.value = null
    editingMode.value = 'drawing'
    return true
  }

  function updateDraft(point: PosePoint): boolean {
    if (editingMode.value !== 'drawing' || !draftLine.value || !isNormalizedPoint(point)) {
      return false
    }

    draftLine.value = { ...draftLine.value, p2: { ...point } }
    return true
  }

  function cancelDraft(code: CountingLineMessageCode | null = null): void {
    if (editingMode.value === 'inactive') return
    draftLine.value = null
    messageCode.value = code
    editingMode.value = 'awaiting-start'
  }

  function finishDraft(point: PosePoint, sourceWidth: number, sourceHeight: number): boolean {
    if (!updateDraft(point) || !draftLine.value) return false

    const lengthRatio = getLineLengthRatio(draftLine.value, sourceWidth, sourceHeight)
    if (lengthRatio === null || lengthRatio < minimumLineLengthRatio) {
      cancelDraft('line-too-short')
      return false
    }

    editingMode.value = 'preview'
    messageCode.value = null
    return true
  }

  function confirmDraft(sourceWidth: number, sourceHeight: number): NormalizedLineSegment | null {
    if (editingMode.value !== 'preview' || !draftLine.value) return null

    const lengthRatio = getLineLengthRatio(draftLine.value, sourceWidth, sourceHeight)
    if (lengthRatio === null || lengthRatio < minimumLineLengthRatio) {
      cancelDraft('line-too-short')
      return null
    }

    line.value = cloneLine(draftLine.value)
    const confirmedLine = cloneLine(line.value)
    originalLine.value = null
    draftLine.value = null
    messageCode.value = null
    editingMode.value = 'inactive'
    return confirmedLine
  }

  function cancelEditing(): NormalizedLineSegment {
    if (originalLine.value) line.value = cloneLine(originalLine.value)
    const restoredLine = cloneLine(line.value)
    originalLine.value = null
    draftLine.value = null
    messageCode.value = null
    editingMode.value = 'inactive'
    return restoredLine
  }

  return {
    line: readonly(line),
    originalLine: readonly(originalLine),
    draftLine: readonly(draftLine),
    editingMode: readonly(editingMode),
    messageCode: readonly(messageCode),
    beginEditing,
    beginDraft,
    updateDraft,
    finishDraft,
    confirmDraft,
    cancelDraft,
    cancelEditing,
  }
}
