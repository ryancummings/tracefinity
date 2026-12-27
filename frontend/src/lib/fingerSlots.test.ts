import { readFileSync } from 'fs'
import path from 'path'
import { describe, expect, it } from 'vitest'
import type { FingerHole, FingerSlot, PlacedTool } from '@/types'
import { lineUp, planSlot, resolveSlot, slotDepth, slotDepthNote, spaceOut, slotWarnings, spaceOutWithin, withoutBinGrips } from '@/lib/fingerSlots'
import type { Space } from '@/lib/grips'
import { boxOf } from '@/lib/toolPlacement'

const tool = (id: string, x: number, y: number, w: number, h: number, holes: Partial<FingerHole>[] = []): PlacedTool => ({
  id, tool_id: id, name: id, rotation: 0, interior_rings: [], finger_holes: holes as FingerHole[],
  points: [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }],
}) as unknown as PlacedTool

// 140 mm long, standing side by side with the usual gap
const row = () => [tool('a', 10, 10, 20, 140), tool('b', 36, 10, 20, 140), tool('c', 62, 10, 20, 140)]
const slot = (more: Partial<FingerSlot> = {}): FingerSlot => ({ id: 's', tool_ids: ['a', 'b', 'c'], axis: 'x', at: 80, ...more })
const spread = (tools: PlacedTool[]) => spaceOut(slot(), [slot()], tools).tools
const why = (tools: PlacedTool[], space: Space | null = null, more: Partial<FingerSlot> = {}) => slotWarnings([slot(more)], tools, space).get('s')?.text ?? null
const plan = (tools: PlacedTool[], slots: FingerSlot[] = []) => planSlot(tools, slots, 'new', {})
const lefts = (tools: PlacedTool[]) => tools.map(t => boxOf(t.points).minX)
const name = (id: string) => id

interface Case {
  name: string; slot: Omit<FingerSlot, 'id'>; tools: { id: string; points: [number, number][] }[]
  box: number[] | null; crossings: [string, number, number, boolean][]
}
const cases: Case[] = JSON.parse(readFileSync(path.join(__dirname, '../../../backend/tests/fixtures/finger_slots.json'), 'utf8'))

describe('slots are drawn where they are cut', () => {
  it.each(cases)('$name', c => {
    const area = resolveSlot({ id: 's', ...c.slot }, c.tools.map(t => ({ id: t.id, points: t.points.map(([x, y]) => ({ x, y })) })))
    const round = (v: number) => Math.round(v * 1e6) / 1e6
    expect(area && [area.box.minX, area.box.minY, area.box.maxX, area.box.maxY].map(round)).toEqual(c.box)
    expect((area?.crossings ?? []).map(x => [x.toolId, round(x.start), round(x.end), x.rests])).toEqual(c.crossings)
  })
})

describe('finding a place for a slot', () => {
  it('runs across every tool in a row, at their middles', () => {
    expect(plan(row())).toMatchObject({ tool_ids: ['a', 'b', 'c'], axis: 'x', at: 80 })
  })

  it('turns with a row that lies the other way', () => {
    expect(plan([tool('a', 10, 10, 140, 20), tool('b', 10, 36, 140, 20)])).toMatchObject({ axis: 'y', at: 80, tool_ids: ['a', 'b'] })
  })

  it('needs two tools side by side', () => {
    expect(plan([tool('a', 10, 10, 20, 140)])).toBeNull()
    expect(plan([tool('a', 10, 10, 140, 20), tool('b', 170, 10, 140, 20)])).toBeNull()
  })

  it('serves the other row the second time', () => {
    const second = row().map(t => ({ ...t, id: `${t.id}2`, points: t.points.map(p => ({ x: p.x, y: p.y + 160 })) }))
    const tools = [...row(), ...second]
    const first = plan(tools)!
    const next = plan(tools, [first])!
    expect([first, next].flatMap(s => s.tool_ids).sort()).toEqual(['a', 'a2', 'b', 'b2', 'c', 'c2'])
    expect(plan(tools, [first, next])).toBeNull()
  })

  it('does not run lengthwise through a tool in between', () => {
    const found = plan([tool('a', 10, 10, 20, 140), tool('lying', 36, 70, 100, 20), tool('c', 142, 10, 20, 140)])
    expect(found && resolveSlot(found, [tool('lying', 36, 70, 100, 20)])).toBeFalsy()
  })
})

it('lines tools up in one row that a slot can serve', () => {
  // end to end, one of them standing
  const tools = lineUp([tool('a', 0, 0, 140, 20), tool('b', 150, 0, 20, 100), tool('c', 180, 0, 120, 30)])
  expect(tools.map(t => t.rotation)).toEqual([0, 90, 0])
  const found = plan(tools)!
  expect(found).toMatchObject({ axis: 'y', tool_ids: ['a', 'b', 'c'] })
  expect(found.at).toBeCloseTo(0)
  expect(spaceOut(found, [found], tools).tools).toBe(tools)
})

describe('room for fingers', () => {
  it('says which tools are too close', () => {
    expect(why(row())).toBe('No room for a finger between a and b.')
  })

  it('spaces the tools out, and what lies beside the row keeps its distance', () => {
    const tools = [...row(), tool('beside', 88, 100, 20, 20), tool('apart', 88, 200, 20, 20)]
    const spaced = spread(tools)
    expect(lefts(spaced)).toEqual([10, 45, 80, 106, 88])
    expect(why(spaced)).toBeNull()
    expect(spread(spaced)).toBe(spaced)
  })

  it('keeps nested tools in the order the slot meets them', () => {
    // two hex keys, one inside the other
    const key = (id: string, x: number, y: number, arm: number): PlacedTool => ({
      ...tool(id, 0, 0, 1, 1),
      points: [{ x, y }, { x: arm, y }, { x: arm, y: y + 8 }, { x: x + 8, y: y + 8 }, { x: x + 8, y: 150 }, { x, y: 150 }],
    })
    for (const arm of [50, 56]) {
      const spaced = spaceOut(slot({ at: 100, tool_ids: ['a', 'b'] }), [], [key('a', 10, 10, 70), key('b', 24, 26, arm)]).tools
      expect(lefts(spaced)).toEqual([10, 33])
    }
  })

  it('leaves a row alone that lies elsewhere, with its slot', () => {
    const across: FingerSlot = { id: 'other', tool_ids: ['p', 'q'], axis: 'y', at: 80 }
    const tools = [...row(), tool('p', 50, 170, 60, 15), tool('q', 50, 200, 60, 15)]
    const spaced = spaceOut(slot(), [slot(), across], tools)
    expect(lefts(spaced.tools)).toEqual([10, 45, 80, 50, 50])
    expect(spaced.slots[1]).toBe(across)
  })

  it('moves the row of a slot that runs the other way as one, slot and all', () => {
    // only p lies beside the first row
    const across: FingerSlot = { id: 'other', tool_ids: ['p', 'q'], axis: 'y', at: 130 }
    const tools = [...row(), tool('p', 100, 120, 60, 15), tool('q', 100, 160, 60, 15)]
    const spaced = spaceOut(slot(), [slot(), across], tools)
    expect(lefts(spaced.tools)).toEqual([10, 45, 80, 118, 118])
    expect(spaced.slots.map(s => s.at)).toEqual([80, 148])
  })

  it('parts two tools even when one of them shares another slot', () => {
    const q = { ...tool('q', 0, 0, 1, 1), points: [[10, 10], [20, 10], [20, 140], [120, 140], [120, 150], [10, 150]].map(([x, y]) => ({ x, y })) }
    const tools = [q, tool('c', 26, 10, 20, 120), tool('p', 80, 110, 40, 20)]
    const mine = slot({ at: 70, tool_ids: ['q', 'c'] })
    const across: FingerSlot = { id: 'other', tool_ids: ['p', 'q'], axis: 'y', at: 100 }
    const spaced = spaceOut(mine, [mine, across], tools)
    expect(lefts(spaced.tools)).toEqual([10, 35, 89])
    expect(slotWarnings([mine], spaced.tools, null).size).toBe(0)
    expect(resolveSlot(spaced.slots[1], spaced.tools)?.crossings).toHaveLength(2)
  })

  it('moves interlocking tools as one', () => {
    // hooked: its leg lies left of the block, its arm reaches over it
    const hook = { ...tool('hook', 0, 0, 1, 1), points: [[88, 100], [200, 100], [200, 108], [96, 108], [96, 150], [88, 150]].map(([x, y]) => ({ x, y })) }
    const spaced = spread([...row(), hook, tool('block', 100, 120, 12, 20)])
    expect(lefts(spaced)).toEqual([10, 45, 80, 106, 118])
  })

  it('leaves the pockets clear of the wall', () => {
    const space = { minX: 2.85, minY: 2.85, maxX: 207.15, maxY: 207.15 }
    const flat = lineUp([tool('a', 0, 0, 140, 20), tool('b', 150, 0, 140, 20)])
    const found = plan(flat)!
    const { tools } = spaceOutWithin(found, [found], flat, space, 1)!
    expect(Math.min(...lefts(tools))).toBeGreaterThanOrEqual(3.85)
  })

  it('does not blame the wall for a tool in the slot\'s end room', () => {
    const tools = [tool('a', 10, 70, 15, 60), tool('b', 40, 10, 20, 140), tool('c', 80, 10, 20, 140)]
    expect(why(tools, { minX: 3, minY: 3, maxX: 165, maxY: 165 }, { tool_ids: ['b', 'c'] })).toBeNull()
  })

  it('keeps a fixed-size bin whole, or says it cannot', () => {
    const space = { minX: 3, minY: 3, maxX: 165, maxY: 165 }
    const fitted = spaceOutWithin(slot(), [slot()], row(), space, 1)!
    expect(lefts(fitted.tools)[0]).toBeCloseTo(21)
    expect(fitted.slots[0].at).toBe(80)
    expect(slotWarnings(fitted.slots, fitted.tools, space).size).toBe(0)
    expect(spaceOutWithin(slot(), [slot()], row(), { ...space, maxX: 100 }, 1)).toBeNull()
  })

  it('says when a wall is in the way, or cuts the slot too narrow', () => {
    const space = { minX: 3, minY: 3, maxX: 200, maxY: 165 }
    expect(why(spread(row()), space)).toBe('No room for a finger between a and the bin wall.')
    expect(why(spread(row()), { ...space, minX: -20 }, { at: 5 })).toMatch(/too narrow for a finger/)
    expect(why(spread(row()), { ...space, minX: -20 }, { at: 16 })).toBeNull()
  })
})

describe('slot depth', () => {
  const depthOf = (tools: PlacedTool[], max: number, more: Partial<FingerSlot> = {}) => slotDepth(slot(more), resolveSlot(slot(), tools)!, id => (id === 'b' ? 20 : 15), max)

  it('goes under tools that rest on both sides, as far as the bin allows', () => {
    expect(depthOf(row(), 40)).toEqual({ depth: 28, under: 8 })
    expect(depthOf(row(), 21)).toEqual({ depth: 21, under: 1 })
  })

  it('stops at the floor when a short tool would tip in', () => {
    const tools = [...row().slice(0, 2), tool('c', 62, 60, 20, 40)]
    const area = resolveSlot(slot(), tools)!
    expect(depthOf(tools, 40)).toEqual({ depth: 20, under: 0 })
    // a shallow pocket is no reason to go deeper than the tool rests
    expect(slotDepth(slot(), area, () => 6, 40)).toEqual({ depth: 6, under: 0 })
    expect(slotDepthNote(slot(), area, () => 6, 40, name)).toMatchObject({ warning: false })
    const tips = { warning: true, text: expect.stringContaining('c could tip') }
    expect(slotDepthNote(slot({ depth_override: 14 }), area, () => 6, 40, name)).toMatchObject(tips)
    // level with the deepest pocket, and still a drop under the short tool
    expect(slotDepthNote(slot(), area, id => (id === 'c' ? 10 : 25), 40, name)).toMatchObject(tips)
  })
})

it('replaces the grips the bin added, and keeps the ones a tool brings', () => {
  const holes = [{ id: 'bin-fh-1', shape: 'pinch' }, { id: 'own', shape: 'pinch' }, { id: 'bin-fh-2', shape: 'circle' }] as Partial<FingerHole>[]
  const [a, z] = withoutBinGrips([tool('a', 0, 0, 1, 1, holes), tool('z', 0, 0, 1, 1, holes)], slot())
  expect(a.finger_holes.map(h => h.id)).toEqual(['own', 'bin-fh-2'])
  expect(z.finger_holes).toHaveLength(3)
})
