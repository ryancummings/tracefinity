import { describe, expect, it } from 'vitest'
import { defaultDepthSplit, depthDivider, dividerEnds, normaliseAngle, positionAt, swapSplitSides } from './depthSplit'

const rect = [{ x: 20, y: 20 }, { x: 140, y: 20 }, { x: 140, y: 40 }, { x: 20, y: 40 }]
const turned = (degrees: number) => {
  const a = degrees * Math.PI / 180
  return {
    rotation: degrees,
    points: rect.map(p => ({
      x: 80 + (p.x - 80) * Math.cos(a) - (p.y - 30) * Math.sin(a),
      y: 30 + (p.x - 80) * Math.sin(a) + (p.y - 30) * Math.cos(a),
    })),
  }
}

describe('depth divider', () => {
  // the same case as test_each_side_has_its_own_depth in backend/tests/test_two_depth_pockets.py
  it('sits at the given share of the outline, with the second depth beyond it', () => {
    const divider = depthDivider({ angle: 0, position: 0.25, depth: 20 }, { points: rect, rotation: 0 })
    expect(divider).toMatchObject({ nx: 1, ny: 0, offset: 50 })
  })

  it('turns with the tool', () => {
    const { nx, ny, offset } = depthDivider({ angle: 0, position: 0.25, depth: 20 }, turned(90))
    // the long side now runs down the page from y = -30
    expect(nx).toBeCloseTo(0)
    expect(ny).toBeCloseTo(1)
    expect(offset).toBeCloseTo(0)
  })

  it('defaults to halfway along the long side, whatever the rotation', () => {
    for (const degrees of [0, 30, 90, 215]) {
      const tool = turned(degrees)
      const split = defaultDepthSplit(tool, 8)
      expect(split).toMatchObject({ position: 0.5, depth: 8 })
      expect(Math.abs(Math.sin(split.angle * Math.PI / 180))).toBeCloseTo(0)
      const { low, high } = depthDivider(split, tool)
      expect(high - low).toBeCloseTo(120)
    }
  })

  it('swaps sides without moving the line', () => {
    const split = { angle: 20, position: 0.3, depth: 8 }
    const before = depthDivider(split, turned(10))
    const after = depthDivider(swapSplitSides(split), turned(10))
    expect(after.nx).toBeCloseTo(-before.nx)
    expect(after.offset).toBeCloseTo(-before.offset)
  })

  it('follows the pointer but never reaches the ends', () => {
    const divider = depthDivider({ angle: 0, position: 0.5, depth: 8 }, { points: rect, rotation: 0 })
    expect(positionAt(divider, 50, 999)).toBeCloseTo(0.25)
    expect(positionAt(divider, 500, 30)).toBe(0.98)
    expect(positionAt(divider, -500, 30)).toBe(0.02)
  })

  it('draws across the whole outline', () => {
    const divider = depthDivider({ angle: 0, position: 0.5, depth: 8 }, { points: rect, rotation: 0 })
    expect(dividerEnds(divider, rect, 3)).toEqual([{ x: 80, y: 17 }, { x: 80, y: 43 }])
  })

  it('keeps angles in a half-open turn', () => {
    expect([190, -190, 360, 180, -0.001].map(normaliseAngle)).toEqual([-170, 170, 0, 180, 0])
  })
})
