import { readFileSync } from 'fs'
import path from 'path'
import { describe, expect, it } from 'vitest'
import type { FingerHole, FingerSlot, PlacedTool } from '@/types'
import { lineUp, planSlot, resolveSlot, slotBlocked, slotDepth, slotDepthNote, spaceOut, spaceOutWithin, withoutBinGrips } from '@/lib/fingerSlots'
import { boxOf } from '@/lib/toolPlacement'

const tool = (id: string, x: number, y: number, w: number, h: number, holes: Partial<FingerHole>[] = []): PlacedTool => ({
  id, tool_id: id, name: id, rotation: 0, interior_rings: [], finger_holes: holes as FingerHole[],
  points: [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }],
}) as unknown as PlacedTool

// 140 mm long, standing side by side with the usual gap
const row = () => [tool('a', 10, 10, 20, 140), tool('b', 36, 10, 20, 140), tool('c', 62, 10, 20, 140)]
const slot = (more: Partial<FingerSlot> = {}): FingerSlot => ({ id: 's', tool_ids: ['a', 'b', 'c'], axis: 'x', at: 80, ...more })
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
  expect(spaceOut(found, tools)).toBe(tools)
})

describe('room for fingers', () => {
  it('says which tools are too close', () => {
    const area = resolveSlot(slot(), row())!
    expect(slotBlocked(slot(), area, null, name)).toBe('No room for a finger between a and b.')
  })

  it('spaces the tools out, and nothing beyond them ends up closer', () => {
    const tools = [...row(), tool('beyond', 88, 200, 20, 20)]
    const spaced = spaceOut(slot(), tools)
    expect(lefts(spaced)).toEqual([10, 45, 80, 106])
    expect(slotBlocked(slot(), resolveSlot(slot(), spaced)!, null, name)).toBeNull()
    expect(spaceOut(slot(), spaced)).toBe(spaced)
  })

  it('keeps a fixed-size bin whole, or says it cannot', () => {
    const space = { minX: 3, minY: 3, maxX: 165, maxY: 165 }
    const fitted = spaceOutWithin(slot(), [slot()], row(), space)!
    expect(lefts(fitted.tools)[0]).toBeCloseTo(21)
    expect(fitted.slots[0].at).toBe(80)
    expect(slotBlocked(fitted.slots[0], resolveSlot(fitted.slots[0], fitted.tools)!, space, name)).toBeNull()
    expect(spaceOutWithin(slot(), [slot()], row(), { ...space, maxX: 100 })).toBeNull()
  })

  it('says when a wall is in the way', () => {
    const spaced = spaceOut(slot(), row())
    expect(slotBlocked(slot(), resolveSlot(slot(), spaced)!, { minX: 3, minY: 3, maxX: 200, maxY: 165 }, name)).toBe('No room for a finger between a and the bin wall.')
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
    expect(slotDepthNote(area, 0, name)).toMatchObject({ warning: false })
    expect(slotDepthNote(area, 8, name)).toMatchObject({ warning: true, text: expect.stringContaining('c could tip') })
  })
})

it('replaces the grips the bin added, and keeps the ones a tool brings', () => {
  const holes = [{ id: 'bin-fh-1', shape: 'pinch' }, { id: 'own', shape: 'pinch' }, { id: 'bin-fh-2', shape: 'circle' }] as Partial<FingerHole>[]
  const [a, z] = withoutBinGrips([tool('a', 0, 0, 1, 1, holes), tool('z', 0, 0, 1, 1, holes)], slot())
  expect(a.finger_holes.map(h => h.id)).toEqual(['own', 'bin-fh-2'])
  expect(z.finger_holes).toHaveLength(3)
})
