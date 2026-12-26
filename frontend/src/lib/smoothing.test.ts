import { describe, expect, it } from 'vitest'
import { describeSmoothing, outlineShift, SMOOTHING_CHOICES, smoothingLabel } from './smoothing'
import { cutPathData, polygonPathData } from './svg'

describe('smoothingLabel', () => {
  it('names each choice as itself', () => {
    for (const { label, smoothed, level } of SMOOTHING_CHOICES) {
      expect(smoothingLabel({ smoothed, level: level ?? 1 })).toBe(label)
    }
  })

  it('names a level saved with the old slider after the nearest choice', () => {
    expect(smoothingLabel({ smoothed: true, level: 0.2 })).toBe('Light')
    expect(smoothingLabel({ smoothed: true, level: 0.6 })).toBe('Medium')
    expect(smoothingLabel({ smoothed: true, level: 0.8 })).toBe('Strong')
  })

  it('describes the exact saved level', () => {
    expect(describeSmoothing({ smoothed: true, level: 0.75 })).toContain('1.2 mm')
  })
})

describe('outlineShift', () => {
  it('is the farthest a dropped point lies from the outline that is left', () => {
    const square = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }]
    expect(outlineShift(square, square)).toBe(0)
    expect(outlineShift([square[0], { x: 5, y: -0.7 }, ...square.slice(1)], square)).toBeCloseTo(0.7)
  })

  it('counts a new point that sticks out past the fuller outline', () => {
    const blunt = [{ x: 0, y: -5 }, { x: 40, y: -0.1 }, { x: 40, y: 0.1 }, { x: 0, y: 5 }]
    const sharp = [{ x: 0, y: -5 }, { x: 40.8, y: 0 }, { x: 0, y: 5 }]
    expect(outlineShift(blunt, sharp)).toBeCloseTo(0.8)
  })
})

describe('cutPathData', () => {
  // the backend simplifies holes with the same tolerance as the outline
  it('evens out holes as well as the outline', () => {
    const outline = [{ x: 0, y: 0 }, { x: 60, y: 0 }, { x: 60, y: 60 }, { x: 0, y: 60 }]
    const hole = [{ x: 20, y: 20 }, { x: 30, y: 20.5 }, { x: 40, y: 20 }, { x: 40, y: 40 }, { x: 20, y: 40 }]
    const straight = hole.filter(p => p.y !== 20.5)
    expect(cutPathData(outline, [hole], true, 0.5, 1)).toBe(cutPathData(outline, [straight], true, 0.5, 1))
    expect(cutPathData(outline, [hole], false, 0.5, 1)).toBe(polygonPathData(outline, [hole], 1))
  })
})
