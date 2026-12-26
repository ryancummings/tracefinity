import { readFileSync } from 'fs'
import path from 'path'
import { describe, expect, it } from 'vitest'
import { FINGER_ROOM, gripBlocked, resolveGrip } from '@/lib/grips'
import { type SuggestionContext, needsNoGrip, nextSuggestion, suggestGrips } from '@/lib/gripSuggestions'
import { type Box, boxOf } from '@/lib/toolPlacement'

const outline = (...pairs: [number, number][]) => pairs.map(([x, y]) => ({ x, y }))
const rect = (x: number, y: number, w: number, h: number) => outline([x, y], [x + w, y], [x + w, y + h], [x, y + h])

const ruler = rect(-100, -14, 200, 28)
// 100 mm handle, 70 mm blade
const screwdriver = outline([-85, -12], [15, -12], [15, -2], [85, -2], [85, 2], [15, 2], [15, 12], [-85, 12])

const suggest = (points = ruler, more: Partial<SuggestionContext> = {}) => suggestGrips({
  points, existing: [], outlines: [points], sizes: { pinch: FINGER_ROOM.normal, lift: FINGER_ROOM.normal }, ...more,
})
const deepBin = { pocketDepth: 20, maxDepth: 31 }

interface Case {
  name: string; points: [number, number][]; thickness?: number; size?: [number, number]
  room?: { pocket: number; max: number; rest: number; grid?: [number, number] }
  inside?: [number, number, number, number]; others?: [number, number][][]; spots: [string, number, number][]
}
const cases: Case[] = JSON.parse(readFileSync(path.join(__dirname, '../../../backend/tests/fixtures/grip_suggestions.json'), 'utf8'))

describe('spots match the ones a new bin starts with', () => {
  it.each(cases)('$name', c => {
    const points = outline(...c.points)
    const size = { width: c.size?.[0], height: c.size?.[1] }
    const space = c.inside && { minX: c.inside[0], minY: c.inside[1], maxX: c.inside[2], maxY: c.inside[3] }
    const grid = c.room?.grid
    const found = suggestGrips({
      points, existing: [], outlines: [points, ...(c.others ?? []).map(o => outline(...o))],
      sizes: { pinch: size, lift: size }, thickness: c.thickness,
      bin: c.room || space ? {
        pocketDepth: c.room?.pocket ?? 0, maxDepth: c.room?.max ?? 100, restDepth: c.room?.rest, space,
        contents: boxOf(points),
        cellsFor: grid && (b => Math.ceil((b.maxX - b.minX + grid[1]) / grid[0]) * Math.ceil((b.maxY - b.minY + grid[1]) / grid[0])),
      } : undefined,
    })
    expect(found.map(s => s.shape)).toEqual(c.spots.map(([shape]) => shape))
    found.forEach((s, i) => {
      expect(s.x).toBeCloseTo(c.spots[i][1], 3)
      expect(s.y).toBeCloseTo(c.spots[i][2], 3)
    })
  })
})

describe('suggestGrips', () => {
  it('lifts a flat tool by an end', () => {
    const [best] = suggest(ruler, { thickness: 1 })
    expect(best.shape).toBe('lift')
    expect(Math.abs(best.x)).toBeCloseTo(100)
    expect(Math.abs(best.y)).toBeLessThan(8)
  })

  it('pinches a thick tool on the part that balances', () => {
    const [best] = suggest(screwdriver, { thickness: 24, bin: deepBin })
    expect(best.shape).toBe('pinch')
    expect(Math.abs(best.y)).toBeCloseTo(12)
    // the heavy handle, not the middle of the length
    expect(best.x).toBeLessThan(0)
  })

  it('never pinches across more than a hand spans', () => {
    const plate = suggest(rect(0, 0, 120, 110), { thickness: 20 })
    expect(plate.length).toBeGreaterThan(0)
    expect(plate.every(s => s.shape === 'lift')).toBe(true)
  })

  it('suggests nothing for a tool that stands well out of the bin', () => {
    const context = { thickness: 35, bin: deepBin }
    expect(needsNoGrip(context)).toBe(true)
    expect(suggest(rect(0, 0, 70, 60), context)).toEqual([])
    expect(suggest(rect(0, 0, 70, 60), { ...context, thickness: 25 })).not.toEqual([])
    // an insert under the tool lifts it
    expect(needsNoGrip({ thickness: 28.5, bin: deepBin })).toBe(false)
    expect(needsNoGrip({ thickness: 28.5, bin: { ...deepBin, restDepth: 18 } })).toBe(true)
  })

  it('does not lift where the bin has no depth left to get under the tool', () => {
    const spots = suggest(ruler, { thickness: 1, bin: { pocketDepth: 20, maxDepth: 22 } })
    expect(spots.length).toBeGreaterThan(0)
    expect(spots.every(s => s.shape === 'pinch')).toBe(true)
  })

  it('only offers spots that clear the walls and the other tools', () => {
    // room at the right end only, with a neighbour along the top
    const space = { minX: -104, maxX: 125, minY: -60, maxY: 17 }
    const outlines = [ruler, rect(-100, -40, 200, 20)]
    const spots = suggest(ruler, { thickness: 1, outlines, bin: { ...deepBin, space } })
    expect(spots.length).toBeGreaterThan(0)
    for (const spot of spots) expect(gripBlocked(resolveGrip({ ...spot, ...FINGER_ROOM.normal }, ruler)!, space, outlines)).toBeNull()
    expect(spots[0].x).toBeCloseTo(100)
    expect(suggest(ruler, { bin: { ...deepBin, space: { minX: -104, maxX: 104, minY: -17, maxY: 17 } } })).toEqual([])
  })

  it('takes a spot that keeps the bin small over a slightly better one', () => {
    const contents = { minX: -85, maxX: 85, minY: -12, maxY: 12 }
    // one row holds 35 mm, so room on both sides of the handle takes another
    const cellsFor = (box: Box) => Math.ceil((box.maxX - box.minX) / 42) * (box.maxY - box.minY > 35 ? 2 : 1)
    const [best] = suggest(screwdriver, { thickness: 24, bin: { ...deepBin, contents, cellsFor } })
    const pads = resolveGrip({ ...best, ...FINGER_ROOM.normal }, screwdriver)!.pads.flat()
    expect(Math.max(...pads.map(p => p.y)) - Math.min(...pads.map(p => p.y))).toBeLessThan(35)
  })

  it('leaves room around the grips a tool already has', () => {
    const [first] = suggest(ruler, { thickness: 1 })
    const [second] = suggest(ruler, { thickness: 1, existing: [{ id: 'a', radius: 15, ...first }] })
    expect(Math.hypot(first.x - second.x, first.y - second.y)).toBeGreaterThanOrEqual(FINGER_ROOM.normal.width)
  })

  it('moves with the tool when it is turned', () => {
    const turned = ruler.map(({ x, y }) => ({ x: 300 - y, y: 50 + x }))
    const [best] = suggest(turned, { thickness: 1 })
    expect(best.shape).toBe('lift')
    expect(Math.abs(best.y - 50)).toBeCloseTo(100)
  })

  it('returns nothing for an outline without area', () => {
    expect(suggest(outline([0, 0], [10, 0]))).toEqual([])
    expect(() => suggest(outline([0, 0], [10, 0], [20, 0]))).not.toThrow()
  })
})

describe('nextSuggestion', () => {
  const spots = [{ shape: 'lift' as const, x: -100, y: 0 }, { shape: 'pinch' as const, x: 50, y: 14 }]

  it('goes through every spot and back to the first', () => {
    expect(nextSuggestion(spots, spots[0], ruler)).toBe(spots[1])
    expect(nextSuggestion(spots, spots[1], ruler)).toBe(spots[0])
  })

  it('knows a pinch from the other side of the tool', () => {
    expect(nextSuggestion(spots, { shape: 'pinch', x: 50, y: -14 }, ruler)).toBe(spots[0])
    expect(nextSuggestion(spots.slice(1), { shape: 'pinch', x: 50, y: -14 }, ruler)).toBeNull()
  })

  it('starts at the best for a grip placed by hand', () => {
    expect(nextSuggestion(spots, { shape: 'pinch', x: 20, y: 14 }, ruler)).toBe(spots[0])
  })

  it('has nothing when the grip is on the only spot', () => {
    expect(nextSuggestion(spots.slice(0, 1), spots[0], ruler)).toBeNull()
    expect(nextSuggestion([], spots[0], ruler)).toBeNull()
  })
})
