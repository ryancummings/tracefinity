import { describe, expect, it } from 'vitest'
import { FACTORY_BIN_CONFIG } from '@/lib/binDefaults'
import { lacksGrip, waysToMakeRoom, withStartingGrip } from '@/lib/startingGrip'
import type { BinConfig, PlacedTool } from '@/types'

const tool = (id: string, x: number, y: number, w: number, h: number): PlacedTool => ({
  id, tool_id: id, name: id, rotation: 0, finger_holes: [], interior_rings: [],
  points: [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }],
})
const config: BinConfig = { ...FACTORY_BIN_CONFIG, text_labels: [], height_units: 5, cutout_depth: 20, grid_x: 5, grid_y: 1 }
const rule = tool('rule', 23, 8, 164, 26)
const start = (t: PlacedTool, more: { placed?: PlacedTool[]; autoSize?: boolean; thickness?: number; config?: BinConfig } = {}) =>
  withStartingGrip(t, more.placed ?? [], more.config ?? config, more.autoSize ?? true, more.thickness ?? 2, false)

describe('withStartingGrip', () => {
  it('gives a tool a grip that belongs to this bin', () => {
    const [grip, ...rest] = start(rule).finger_holes
    expect(rest).toEqual([])
    expect(grip).toMatchObject({ shape: 'lift', bin_override: true })
    expect(grip.id).toMatch(/^bin-fh-/)
  })

  it('leaves a tool alone when it brings its own cutouts', () => {
    const own = { ...rule, finger_holes: [{ id: 'mine', x: 25, y: 20, radius: 10 }] }
    expect(start(own)).toBe(own)
  })

  it('leaves a tool alone when every spot makes the bin bigger', () => {
    // fills a 2x1 bin to its walls
    const block = tool('block', 0, 0, 74, 32)
    expect(start(block, { thickness: 20 }).finger_holes).toEqual([])
  })

  it('leaves a tool alone when it stands high enough to grab', () => {
    expect(start(rule, { thickness: 40 }).finger_holes).toEqual([])
  })

  it('counts the tools that are already in the bin', () => {
    // the rows fill a 5x2 bin, so room beside the new tool is not free but room at its end is
    const other = tool('other', 23, 5, 164, 33)
    const grip = start(tool('new', 23, 40, 164, 30), { placed: [other], thickness: 20 }).finger_holes[0]
    expect(grip?.shape).toBe('lift')
  })

  it('keeps a finger inside the walls of a fixed-size bin', () => {
    expect(start(rule, { autoSize: false }).finger_holes[0]?.shape).toBe('lift')
    const tight = tool('tight', 5, 5, 198, 30)
    expect(start(tight, { autoSize: false }).finger_holes).toEqual([])
  })
})

describe('a tool that got no grip', () => {
  const block = tool('block', 0, 0, 74, 32)

  it('is reported unless it stands high enough or has a cutout', () => {
    expect(lacksGrip(block, config, 20, false)).toBe(true)
    expect(lacksGrip(block, config, null, false)).toBe(true)
    expect(lacksGrip(block, config, 40, false)).toBe(false)
    expect(lacksGrip({ ...block, finger_holes: [{ id: 'a', x: 0, y: 0, radius: 10 }] }, config, 20, false)).toBe(false)
  })

  it('can have a wider bin or, when only depth is missing, a taller one', () => {
    const shallow = { ...config, height_units: 4 }
    const facts = () => ({ thickness: 2, hasShape: false })
    expect(start(rule, { config: shallow }).finger_holes).toEqual([])
    const { wider, taller } = waysToMakeRoom(new Set(['rule']), [rule], shallow, true, facts)
    expect(wider?.size).toEqual({ x: 5, y: 2 })
    expect(wider?.tools[0].finger_holes[0].shape).toBe('pinch')
    expect(taller?.size).toEqual({ x: 5, y: 1 })
    expect(taller?.tools[0].finger_holes[0].shape).toBe('lift')
  })

  it('has no way when the size is fixed and the walls leave no room', () => {
    const tight = tool('tight', 5, 5, 198, 30)
    expect(waysToMakeRoom(new Set(['tight']), [tight], config, false, () => ({ thickness: 20, hasShape: false }))).toEqual({ here: null, wider: null, taller: null })
  })

  it('adds a grip as the bin is once one fits, and asks for nothing bigger', () => {
    const { here, wider, taller } = waysToMakeRoom(new Set(['rule']), [rule], config, true, () => ({ thickness: 2, hasShape: false }))
    expect(here?.size).toEqual({ x: 5, y: 1 })
    expect(here?.tools[0].finger_holes[0].shape).toBe('lift')
    expect([wider, taller]).toEqual([null, null])
  })

  it('counts the room that finger slots take', () => {
    const slot = { minX: 90, minY: 0, maxX: 116, maxY: 60 }
    expect(waysToMakeRoom(new Set(['rule']), [rule], config, true, () => ({ thickness: 2, hasShape: false }), [slot]).here?.size).toEqual({ x: 5, y: 2 })
  })

  it('never offers a grid past the limit', () => {
    const long = tool('long', 5, 5, 25 * 42 - 10, 30)
    const { here, wider } = waysToMakeRoom(new Set(['long']), [long], { ...config, height_units: 4 }, true, () => ({ thickness: 2, hasShape: false }))
    expect(here).toBeNull()
    expect(wider === null || (wider.size!.x <= 25 && wider.size!.y <= 25)).toBe(true)
    const square = tool('square', 5, 5, 410, 410)
    expect(waysToMakeRoom(new Set(['square']), [square], { ...config, height_units: 4 }, true, () => ({ thickness: 2, hasShape: false })).wider).toBeNull()
  })
})
