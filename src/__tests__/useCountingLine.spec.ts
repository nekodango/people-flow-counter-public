import { describe, expect, it } from 'vitest'

import { getLineLengthRatio, useCountingLine } from '@/composables/useCountingLine'
import { FIXED_PHASE_3_LINE } from '@/domain/lineCrossing'

describe('useCountingLine', () => {
  it('starts with the Phase 3 normalized line', () => {
    const countingLine = useCountingLine()

    expect(countingLine.line.value).toEqual(FIXED_PHASE_3_LINE)
    expect(countingLine.editingMode.value).toBe('inactive')
    expect(countingLine.draftLine.value).toBeNull()
    expect(countingLine.messageCode.value).toBeNull()
  })

  it('moves from awaiting-start through drawing to preview', () => {
    const countingLine = useCountingLine()

    countingLine.beginEditing()
    expect(countingLine.editingMode.value).toBe('awaiting-start')
    expect(countingLine.originalLine.value).toEqual(FIXED_PHASE_3_LINE)

    expect(countingLine.beginDraft({ x: 0.1, y: 0.2 })).toBe(true)
    expect(countingLine.editingMode.value).toBe('drawing')
    expect(countingLine.updateDraft({ x: 0.8, y: 0.7 })).toBe(true)
    expect(countingLine.finishDraft({ x: 0.9, y: 0.8 }, 640, 480)).toBe(true)
    expect(countingLine.editingMode.value).toBe('preview')
    expect(countingLine.draftLine.value?.p2).toEqual({ x: 0.9, y: 0.8 })
  })

  it('confirms a valid draft as the current line', () => {
    const countingLine = useCountingLine()
    countingLine.beginEditing()
    countingLine.beginDraft({ x: 0.1, y: 0.2 })
    countingLine.finishDraft({ x: 0.9, y: 0.8 }, 640, 480)

    const confirmed = countingLine.confirmDraft(640, 480)

    expect(confirmed).toEqual({
      id: FIXED_PHASE_3_LINE.id,
      p1: { x: 0.1, y: 0.2 },
      p2: { x: 0.9, y: 0.8 },
    })
    expect(countingLine.line.value).toEqual(confirmed)
    expect(countingLine.editingMode.value).toBe('inactive')
    expect(countingLine.draftLine.value).toBeNull()
  })

  it('cancels editing and preserves the original line', () => {
    const countingLine = useCountingLine()
    countingLine.beginEditing()
    countingLine.beginDraft({ x: 0.1, y: 0.2 })
    countingLine.finishDraft({ x: 0.9, y: 0.8 }, 640, 480)

    const restored = countingLine.cancelEditing()

    expect(restored).toEqual(FIXED_PHASE_3_LINE)
    expect(countingLine.line.value).toEqual(FIXED_PHASE_3_LINE)
    expect(countingLine.editingMode.value).toBe('inactive')
  })

  it('rejects a short line, shows an error, and keeps the original line', () => {
    const countingLine = useCountingLine()
    countingLine.beginEditing()
    countingLine.beginDraft({ x: 0.5, y: 0.5 })

    expect(countingLine.finishDraft({ x: 0.51, y: 0.51 }, 1920, 1080)).toBe(false)
    expect(countingLine.editingMode.value).toBe('awaiting-start')
    expect(countingLine.draftLine.value).toBeNull()
    expect(countingLine.messageCode.value).toBe('line-too-short')
    expect(countingLine.line.value).toEqual(FIXED_PHASE_3_LINE)
  })

  it('calculates minimum length from source pixels divided by the source short edge', () => {
    expect(
      getLineLengthRatio(
        { id: 'line', p1: { x: 0.1, y: 0.5 }, p2: { x: 0.2, y: 0.5 } },
        1920,
        1080,
      ),
    ).toBeCloseTo(192 / 1080)

    expect(
      getLineLengthRatio(
        { id: 'line', p1: { x: 0.5, y: 0.1 }, p2: { x: 0.5, y: 0.2 } },
        1080,
        1920,
      ),
    ).toBeCloseTo(192 / 1080)
  })

  it('discards only the current stroke and remains in setting mode', () => {
    const countingLine = useCountingLine()
    countingLine.beginEditing()
    countingLine.beginDraft({ x: 0.1, y: 0.2 })

    countingLine.cancelDraft('display-size-changed')

    expect(countingLine.editingMode.value).toBe('awaiting-start')
    expect(countingLine.draftLine.value).toBeNull()
    expect(countingLine.messageCode.value).toBe('display-size-changed')
    expect(countingLine.line.value).toEqual(FIXED_PHASE_3_LINE)
  })

  it('rejects invalid normalized points and dimensions', () => {
    const countingLine = useCountingLine()
    countingLine.beginEditing()

    expect(countingLine.beginDraft({ x: -0.1, y: 0.5 })).toBe(false)
    expect(getLineLengthRatio(FIXED_PHASE_3_LINE, 0, 480)).toBeNull()
  })
})
