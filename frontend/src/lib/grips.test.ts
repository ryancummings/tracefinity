import { readFileSync } from 'fs'
import path from 'path'
import { describe, expect, it } from 'vitest'
import type { FingerHole, PlacedTool, Point } from '@/types'
import { fingerRoomOf, gripBlocked, gripDepthNote, gripWarnings, resolveGrip, type GripShape } from './grips'

interface Case {
  name: string; points: [number, number][]; shape: GripShape; at: [number, number]; width?: number; room?: number
  inside?: [number, number, number, number]; others?: [number, number][][]
  edge: [number, number]; normal: [number, number]; span: number; pads: [number, number][][]; blocked: string | null
}

const cases: Case[] = JSON.parse(readFileSync(path.join(__dirname, '../../../backend/tests/fixtures/grips.json'), 'utf8'))
const ring = (points: [number, number][]): Point[] => points.map(([x, y]) => ({ x, y }))

describe('grips match the generator', () => {
  it.each(cases)('$name', c => {
    const points = ring(c.points)
    const grip = resolveGrip({ shape: c.shape, x: c.at[0], y: c.at[1], width: c.width, height: c.room }, points)!
    expect(grip.edge.x).toBeCloseTo(c.edge[0], 3)
    expect(grip.edge.y).toBeCloseTo(c.edge[1], 3)
    expect(grip.normal.x).toBeCloseTo(c.normal[0], 3)
    expect(grip.normal.y).toBeCloseTo(c.normal[1], 3)
    expect(grip.span).toBeCloseTo(c.span, 3)
    expect(grip.pads.map(p => p.length)).toEqual(c.pads.map(p => p.length))
    grip.pads.flat().forEach((p, i) => {
      expect(p.x).toBeCloseTo(c.pads.flat()[i][0], 3)
      expect(p.y).toBeCloseTo(c.pads.flat()[i][1], 3)
    })
    const space = c.inside ? { minX: c.inside[0], minY: c.inside[1], maxX: c.inside[2], maxY: c.inside[3] } : null
    expect(gripBlocked(grip, space, [points, ...(c.others ?? []).map(ring)])).toBe(c.blocked)
  })
})

const tool = (cy: number, holes: FingerHole[] = []): PlacedTool => ({
  id: `t${cy}`, tool_id: 't', name: 'T', rotation: 0, interior_rings: [], finger_holes: holes,
  points: ring([[13, cy - 9], [113, cy - 9], [113, cy + 9], [13, cy + 9]]),
})

describe('gripWarnings', () => {
  const pinch: FingerHole = { id: 'g', x: 63, y: 50, radius: 15, shape: 'pinch' }
  const config = { grid_x: 3, grid_y: 2, wall_thickness: 1.6, stacking_lip: true }

  it('is quiet when both fingers fit', () => {
    expect(gripWarnings([tool(42, [pinch])], config).size).toBe(0)
  })

  it('names the wall when the bin is too small', () => {
    expect(gripWarnings([tool(21, [{ ...pinch, y: 30 }])], { ...config, grid_y: 1 }).get('t21')?.get('g')).toMatch(/bin wall/)
  })

  it('names a neighbour, and ignores removed grips', () => {
    expect(gripWarnings([tool(30, [pinch]), tool(52)], config).get('t30')?.get('g')).toMatch(/tool is in the way/)
    expect(gripWarnings([tool(30, [{ ...pinch, disabled: true }]), tool(52)], config).size).toBe(0)
  })
})

describe('gripDepthNote', () => {
  it('warns when a bin is too shallow to get under the tool', () => {
    expect(gripDepthNote({ shape: 'lift' }, 7, 7.25, null)).toMatchObject({ warning: true })
    expect(gripDepthNote({ shape: 'lift' }, 7, 21.25, null)).toBeNull()
  })

  it('says when a tool already stands high enough', () => {
    expect(gripDepthNote({ shape: 'pinch' }, 20, 21.25, 35)?.text).toMatch(/stands 15 mm/)
    expect(gripDepthNote({ shape: 'pinch' }, 20, 21.25, 24)).toBeNull()
  })
})

it('recognises the named finger sizes', () => {
  expect(fingerRoomOf({})).toBe('normal')
  expect(fingerRoomOf({ width: 34, height: 24 })).toBe('gloves')
  expect(fingerRoomOf({ width: 30, height: 20 })).toBeNull()
})
