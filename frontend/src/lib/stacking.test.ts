import { describe, expect, it } from 'vitest'
import type { BinSummary, PlacedTool, ProjectBinPlacement, TextLabel } from '@/types'
import { FACTORY_BIN_CONFIG } from '@/lib/binDefaults'
import {
  binContents, binsForTop, buildStacks, copyStack, linkStack, measureStack, outerHeight, removePlacements,
  replaceStacks, rimUnitsToClear, roomAboveFace, stackedHeight, turnStack, unitsLeftOnTop,
} from '@/lib/stacking'

function bin(id: string, extra: Partial<BinSummary> = {}): BinSummary {
  return {
    id, name: id, project_id: null, created_at: null, tool_ids: [], tool_count: 0, has_stl: false,
    grid_x: 2, grid_y: 1, height_units: 4, stacking_lip: true, rim_units: 0, half_grid_base: false,
    stick_out: null, tools_without_height: [], preview_tools: [], ...extra,
  }
}
const sticks = (mm: number) => ({ stick_out: { name: 'Pliers', mm, is_label: false } })

function plan(bins: BinSummary[], limit: number | null = null, base = 0) {
  const placements = linkStack(bins.map((b, i): ProjectBinPlacement => (
    { id: `p${i}`, bin_id: b.id, x: 1, y: 2, rotation: 0, color: null, on: null }
  )))
  const [stack] = buildStacks(placements)
  return { stack, placements, measure: measureStack(stack, new Map(bins.map(b => [b.id, b])), limit, base) }
}

describe('heights', () => {
  it('counts one lip for the whole stack', () => {
    expect(outerHeight(bin('a'))).toBe(32.4)
    expect(outerHeight(bin('a', { stacking_lip: false, rim_units: 2 }))).toBe(28)
    expect(stackedHeight(bin('a'))).toBe(28)
    // three 4u bins: 28 + 28 + 32.4
    expect(plan([bin('a'), bin('b'), bin('c')]).measure.height).toBe(88.4)
  })

  it('settles a bin into a raised lip', () => {
    const raised = bin('a', { rim_units: 2 })
    expect(outerHeight(raised)).toBe(46.4)
    expect(roomAboveFace(raised)).toBe(13.65)
    expect(plan([raised, bin('b')], null, 5).measure.levels[1].z).toBe(46.65)
  })

  it.each([[-3, 0], [0, 0], [0.5, 1], [5.65, 1], [5.7, 2], [10, 2], [68.65, 10], [69, null]])(
    'something %s mm out needs %s units of raised lip', (mm, units) => expect(rimUnitsToClear(mm)).toBe(units),
  )
})

describe('measureStack', () => {
  it('fits exactly at the limit, and reports what is over', () => {
    const bins = [bin('a'), bin('b')]
    expect(plan(bins, 60.4).measure.problems).toEqual([])
    expect(plan(bins, 60).measure.problems).toEqual([{ kind: 'too-tall', overMm: 0.4, byTool: null }])
    expect(plan(bins, 60.4, 3).measure.problems).toEqual([{ kind: 'too-tall', overMm: 3, byTool: null }])
  })

  it('warns when a tool hits the bin above, and names the lip that clears it', () => {
    const { measure } = plan([bin('a', { rim_units: 1, ...sticks(10) }), bin('b')])
    expect(measure.problems).toEqual([expect.objectContaining({
      kind: 'hits-above', placementId: 'p0', name: 'Pliers', stickOutMm: 10, roomMm: 6.65, raiseTo: 2,
    })])
    expect(plan([bin('a', { rim_units: 2, ...sticks(10) }), bin('b')]).measure.problems).toEqual([])
    // nothing above it to hit
    expect(plan([bin('a', sticks(10))]).measure.problems).toEqual([])
  })

  it('keeps a tool in the top bin clear of the drawer', () => {
    // face at 28, tool to 48, and 1 mm to spare
    expect(plan([bin('a', sticks(20))], 49).measure.problems).toEqual([])
    const { measure } = plan([bin('a', sticks(20))], 48)
    expect(measure.height).toBe(48)
    expect(measure.problems).toEqual([{ kind: 'too-tall', overMm: 1, byTool: 'Pliers' }])
  })

  it('warns about a missing lip and about sizes that stopped matching', () => {
    const { measure } = plan([bin('a', { stacking_lip: false }), bin('b', { grid_x: 3, tools_without_height: ['Saw'] })])
    expect(measure.problems.map(p => p.kind)).toEqual(['no-lip', 'size'])
    expect(measure.toolsWithoutHeight).toEqual(['Saw'])
  })

  it('says how tall a bin still fits on top', () => {
    const { measure } = plan([bin('a')], 75)
    expect(unitsLeftOnTop(measure, 75)).toBe(6) // 28 + 42 + 4.4 = 74.4
    expect(unitsLeftOnTop(measure, 74)).toBe(5)
    expect(unitsLeftOnTop(measure, 30)).toBe(0)
  })
})

describe('arranging stacks', () => {
  const bins = [bin('a'), bin('b'), bin('c')]
  const byId = new Map(bins.map(b => [b.id, b]))

  it('brings bins down when one is taken out', () => {
    const { placements } = plan(bins)
    expect(removePlacements(placements, new Set(['p1'])).map(p => [p.id, p.on])).toEqual([['p0', null], ['p2', 'p0']])
    expect(removePlacements(placements, new Set(['p0'])).map(p => [p.id, p.on])).toEqual([['p1', null], ['p2', 'p1']])
  })

  it('offers only bins with the same footprint, turned to match', () => {
    const all = [...bins, bin('turned', { grid_x: 1, grid_y: 2 }), bin('wide', { grid_x: 3 }), bin('tall', { height_units: 9 })]
    const offers = binsForTop(plan([bins[0]]).stack, all, 75, 0)
    expect(offers.map(o => [o.bin.id, o.rotation, o.fits])).toEqual([
      ['a', 0, true], ['b', 0, true], ['c', 0, true], ['turned', 90, true], ['tall', 0, false],
    ])
  })

  it('copies and turns a whole stack', () => {
    const { placements, stack } = plan(bins)
    let n = 0
    const copy = copyStack(stack, [stack], byId, 6, 4, () => `n${n++}`)
    expect(copy.map(p => [p.id, p.on, p.x, p.y])).toEqual([['n0', null, 0, 0], ['n1', 'n0', 0, 0], ['n2', 'n1', 0, 0]])
    expect(turnStack([placements[0], { ...placements[1], rotation: 270 }], 90).map(p => p.rotation)).toEqual([90, 0])
  })

  it('keeps other placements when a stack is reordered', () => {
    const { placements } = plan(bins)
    const other: ProjectBinPlacement = { id: 'x', bin_id: 'a', x: 4, y: 0, rotation: 0, color: null, on: null }
    const swapped = replaceStacks([other, ...placements], [linkStack([placements[1], placements[0], placements[2]])])
    expect(buildStacks(swapped).map(s => s.placements.map(p => p.id))).toEqual([['x'], ['p1', 'p0', 'p2']])
  })
})

describe('binContents', () => {
  const square = [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 20 }, { x: 0, y: 20 }]
  const tool = (extra: Partial<PlacedTool> = {}): PlacedTool => ({
    id: 'p', tool_id: 't', name: 'Pliers', points: square, finger_holes: [], interior_rings: [],
    rotation: 0, depth_override: null, depth_split: null, ...extra,
  })
  const over = (mm: number, extra: Partial<PlacedTool> = {}, config = {}) => (
    binContents([tool(extra)], [], { ...FACTORY_BIN_CONFIG, ...config }, new Map([['t', mm]])).stickOut?.mm
  )

  // the same cases as backend/tests/test_stacking.py
  it('uses the depth that is cut', () => {
    expect(over(30)).toBe(10)
    expect(over(15)).toBe(-5)
    expect(over(30, { depth_override: 12 })).toBe(18)
    expect(over(30, {}, { height_units: 2 })).toBe(22.75)
    expect(over(30, { depth_split: { angle: 0, position: 0.5, depth: 21 } }, { cutout_depth: 10 })).toBe(9)
    expect(over(30, {}, { insert_enabled: true, insert_height: 1 })).toBe(10)
    expect(over(30, {}, { cutout_depth: 21.25, insert_enabled: true, insert_height: 2 })).toBe(10.75)
  })

  it('has no insert to lift a tool with a shaped floor', () => {
    const config = { ...FACTORY_BIN_CONFIG, cutout_depth: 21.25, insert_enabled: true, insert_height: 2 }
    const shaped = (extra: Partial<PlacedTool> = {}) =>
      binContents([tool(extra)], [], config, new Map([['t', 30]]), new Set(['t'])).stickOut?.mm
    expect(shaped()).toBe(8.75)
    expect(shaped({ shaped_floor: false })).toBe(10.75)
  })

  it('counts raised labels on the top face and lists tools without a thickness', () => {
    const label: TextLabel = { id: 'l', text: 'M4', x: 40, y: 10, font_size: 5, rotation: 0, emboss: true, depth: 0.5 }
    const contents = (x: number) => binContents([tool()], [{ ...label, x }], FACTORY_BIN_CONFIG, new Map())
    expect(contents(40)).toEqual({ stickOut: { name: 'M4', mm: 0.5, is_label: true }, toolsWithoutHeight: ['Pliers'] })
    expect(contents(10).stickOut).toBeNull()
    // the island inside a closed handle is as high as the top face
    const hole = [{ x: 8, y: 8 }, { x: 12, y: 8 }, { x: 12, y: 12 }, { x: 8, y: 12 }]
    const onIsland = binContents([tool({ interior_rings: [hole] })], [{ ...label, x: 10 }], FACTORY_BIN_CONFIG, new Map())
    expect(onIsland.stickOut?.name).toBe('M4')
  })
})
