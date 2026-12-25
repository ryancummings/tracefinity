import { describe, expect, it } from 'vitest'
import type { FingerHole, PlacedTool } from '@/types'
import { FACTORY_BIN_CONFIG } from './binDefaults'
import { cutoutWallWarnings, toolsOutsidePrintableArea, wallLeftByCutout } from './binSizing'

function tool(id: string, x1: number, y1: number, x2: number, y2: number): PlacedTool {
  return {
    id, tool_id: id, name: id, rotation: 0,
    points: [{ x: x1, y: y1 }, { x: x2, y: y1 }, { x: x2, y: y2 }, { x: x1, y: y2 }],
    finger_holes: [], interior_rings: [],
  }
}

describe('toolsOutsidePrintableArea', () => {
  it('marks only the tool that crosses the printable boundary', () => {
    const config = { ...FACTORY_BIN_CONFIG, grid_x: 4, grid_y: 3 }
    const result = toolsOutsidePrintableArea([
      tool('fits', 10, 10, 100, 80),
      tool('overhangs', -16, 10, 184, 80),
    ], config)

    expect([...result]).toEqual(['overhangs'])
  })

  it('includes clearance and the stacking lip in the printable margin', () => {
    const config = { ...FACTORY_BIN_CONFIG, grid_x: 2, grid_y: 2, wall_thickness: 1.6, cutout_clearance: 1 }
    const nearEdge = tool('near-edge', 3, 10, 40, 40)

    expect(toolsOutsidePrintableArea([nearEdge], config).has('near-edge')).toBe(true)
    expect(toolsOutsidePrintableArea([nearEdge], { ...config, stacking_lip: false }).has('near-edge')).toBe(false)
  })
})

describe('cutouts near the bin wall', () => {
  const config = { ...FACTORY_BIN_CONFIG, grid_x: 2, grid_y: 2, wall_thickness: 1.6 }
  const hole = (values: Partial<FingerHole>): FingerHole => ({ id: 'h', x: 42, y: 42, radius: 10, shape: 'scoop', ...values })
  const warning = (values: Partial<FingerHole>, overrides = {}) =>
    cutoutWallWarnings([{ ...tool('t', 30, 30, 50, 50), finger_holes: [hole(values)] }], { ...config, ...overrides }).get('t')?.get('h')

  it('measures the wall from the outside of the shell, 0.25 mm inside the grid', () => {
    expect(wallLeftByCutout(hole({ x: 12 }), config)).toBeCloseTo(1.75)
    expect(wallLeftByCutout(hole({ y: 72 }), config)).toBeCloseTo(1.75)
  })

  it('warns only once a cutout reaches into the wall', () => {
    expect(warning({ x: 12 })).toBeUndefined()
    expect(warning({ x: 11.25 })).toBe('This cutout leaves 1.0 mm of the 1.6 mm bin wall.')
    expect(warning({ x: 5 })).toBe('This cutout breaks through the bin wall.')
    expect(warning({ x: 5, disabled: true })).toBeUndefined()
  })

  it('uses the rotated corners of a rectangle', () => {
    const slot = { shape: 'rectangle' as const, width: 78, height: 4 }
    expect(warning(slot)).toBeUndefined()
    expect(warning({ ...slot, width: 60, height: 60 })).toBeUndefined()
    expect(warning({ ...slot, width: 60, height: 60, rotation: 45 })).toMatch(/breaks through/)
  })

  it('allows for the rounded bin corner and the bevel', () => {
    // 1.75 mm from both sides, but the corner of the shell is rounded off
    expect(warning({ shape: 'square', radius: 5, x: 7, y: 7 })).toMatch(/leaves 0\.9 mm/)
    expect(warning({ x: 12 }, { cutout_chamfer: 1 })).toMatch(/leaves 0\.\d mm/)
  })
})
