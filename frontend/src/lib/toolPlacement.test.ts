import { describe, expect, it } from 'vitest'
import type { FingerHole, PlacedTool } from '@/types'
import { FACTORY_BIN_CONFIG } from '@/lib/binDefaults'
import { binFitMargin, GRID_UNIT } from '@/lib/constants'
import { findToolSpot, pocketSpacing, toolFootprint, toolSpace } from './toolPlacement'

const config = { ...FACTORY_BIN_CONFIG, grid_x: 4, grid_y: 3 }
const spacing = pocketSpacing(config)

type Outline = Pick<PlacedTool, 'points' | 'finger_holes'>

function rect(w: number, h: number, finger_holes: FingerHole[] = []): Outline {
  return { points: [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: h }, { x: 0, y: h }], finger_holes }
}

function moved(tool: Outline, { dx, dy }: { dx: number; dy: number }): Outline {
  return {
    points: tool.points.map(p => ({ x: p.x + dx, y: p.y + dy })),
    finger_holes: tool.finger_holes.map(h => ({ ...h, x: h.x + dx, y: h.y + dy })),
  }
}

function add(placed: Outline[], tool: Outline, autoSize: boolean): Outline[] {
  const spot = findToolSpot(tool, placed, config, autoSize)
  if (!spot) throw new Error('no spot')
  return [...placed, moved(tool, spot)]
}

function gapBetween(a: Outline, b: Outline): number {
  const p = toolFootprint(a), q = toolFootprint(b)
  return Math.max(q.minX - p.maxX, p.minX - q.maxX, q.minY - p.maxY, p.minY - q.maxY)
}

function expectSpread(tools: Outline[]) {
  tools.forEach((a, i) => tools.slice(i + 1).forEach(b => {
    expect(gapBetween(a, b)).toBeGreaterThanOrEqual(spacing - 1e-6)
  }))
}

describe('findToolSpot', () => {
  it('centres the first tool', () => {
    const [tool] = add([], rect(40, 20), false)
    expect(toolFootprint(tool)).toEqual({ minX: 64, minY: 53, maxX: 104, maxY: 73 })
  })

  it.each([true, false])('keeps a wall between tools added one after another (auto-size %s)', autoSize => {
    let placed: Outline[] = []
    for (const [w, h] of [[90, 20], [90, 20], [30, 30], [20, 15]]) placed = add(placed, rect(w, h), autoSize)
    expectSpread(placed)
  })

  it('puts a second long tool alongside the first rather than end to end', () => {
    const [a, b] = add(add([], rect(100, 20), true), rect(100, 20), true).map(toolFootprint)
    expect(b.minX).toBeCloseTo(a.minX)
    expect(Math.abs(b.minY - a.minY)).toBeCloseTo(20 + spacing)
  })

  it('keeps tools inside a fixed-size bin, and says when there is no room', () => {
    const inset = binFitMargin(config) / 2
    let placed: Outline[] = []
    let spot = findToolSpot(rect(40, 25), placed, config, false)
    while (spot) {
      placed = [...placed, moved(rect(40, 25), spot)]
      expect(placed.length).toBeLessThan(10)
      spot = findToolSpot(rect(40, 25), placed, config, false)
    }
    expect(placed.length).toBeGreaterThan(1)
    expectSpread(placed)
    for (const box of placed.map(toolFootprint)) {
      expect(Math.min(box.minX, box.minY)).toBeGreaterThanOrEqual(inset - 1e-6)
      expect(box.maxX).toBeLessThanOrEqual(config.grid_x * GRID_UNIT - inset + 1e-6)
      expect(box.maxY).toBeLessThanOrEqual(config.grid_y * GRID_UNIT - inset + 1e-6)
    }
  })

  it('leaves room for finger cutouts reaching past an outline, unless they are off', () => {
    const hole: FingerHole = { id: 'h', x: 50, y: 20, radius: 12 }
    const withHole = add(add([], rect(100, 20, [hole]), true), rect(100, 20), true)
    expectSpread(withHole)
    expect(toolFootprint(rect(100, 20, [hole])).maxY).toBe(32)
    expect(toolFootprint(rect(100, 20, [{ ...hole, disabled: true }])).maxY).toBe(20)
  })
})

describe('grips', () => {
  const pinch: FingerHole = { id: 'g', x: 20, y: 0, radius: 15, shape: 'pinch' }
  const plain: FingerHole = { id: 'c', x: 20, y: -10, radius: 15, shape: 'cylinder' }

  it('makes room for grips but not for plain cutouts', () => {
    expect(toolSpace(rect(40, 20, [pinch]))).toEqual({ minX: 0, minY: -18, maxX: 40, maxY: 38 })
    expect(toolSpace(rect(40, 20, [plain]))).toEqual({ minX: 0, minY: 0, maxX: 40, maxY: 20 })
    expect(toolSpace(rect(40, 20, [{ ...pinch, disabled: true }]))).toEqual({ minX: 0, minY: 0, maxX: 40, maxY: 20 })
  })

  it('keeps grips inside a fixed-size bin when they fit', () => {
    const lift: FingerHole = { ...pinch, y: 20, shape: 'lift' }
    let placed = add([], rect(100, 20), false)
    placed = add(placed, rect(40, 20, [lift]), false)
    const inset = binFitMargin(config) / 2
    expect(toolSpace(placed[1]).maxY).toBeLessThanOrEqual(3 * GRID_UNIT - inset + 1e-6)
    expectSpread(placed)
  })

  it('still adds a tool whose grips are too big for the bin', () => {
    const small = { ...config, grid_x: 2, grid_y: 1 }
    const tool = rect(60, 25, [{ ...pinch, y: 25, shape: 'lift' }])
    const placed = moved(tool, findToolSpot(tool, [], small, false)!)
    expect(placed.points[0].y).toBeCloseTo((GRID_UNIT - 25) / 2)
  })
})
