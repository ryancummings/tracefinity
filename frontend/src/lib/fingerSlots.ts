import type { FingerSlot, PlacedTool, Point } from '@/types'
import { FINGER_ROOM, FINGER_THICKNESS_MM, FINGER_WIDTH_MM, LIFT_GAP_MM, MIN_LIFT_GAP_MM, type Space, isGrip } from '@/lib/grips'
import { type Box, boxOf, toolSpace, union } from '@/lib/toolPlacement'

/**
 * Shared finger slots: one slot across a row of tools. A slot is saved as the
 * tools it serves, the way it runs and where it lies across them, so it stays
 * right when they are moved.
 *
 * resolveSlot, slotBlocked and slotDepth mirror backend/app/services/finger_slots.py and
 * _slot_depth in stl_generator_manifold.py; backend/tests/fixtures/finger_slots.json
 * checks the first two.
 */
export interface Crossing {
  toolId: string
  start: number // along the slot
  end: number
  rests: boolean // held up on both sides, so the slot can go under it
}

export interface SlotArea { crossings: Crossing[]; box: Box }

const MIN_REST_MM = 8
// a 14 mm finger, with a little air
export const SLOT_GAP_MM = 15
// tools further apart than this are not one row
const MAX_ROW_GAP_MM = 60
const STEP_MM = 1

const other = (axis: FingerSlot['axis']) => (axis === 'x' ? 'y' : 'x')

function crossingOf(id: string, points: Point[], axis: FingerSlot['axis'], low: number, high: number): Crossing | null {
  const across = other(axis)
  let start = Infinity, end = -Infinity, min = Infinity, max = -Infinity
  const reach = (v: number) => { start = Math.min(start, v); end = Math.max(end, v) }
  points.forEach((a, i) => {
    const b = points[(i + 1) % points.length]
    min = Math.min(min, a[across])
    max = Math.max(max, a[across])
    if (a[across] >= low && a[across] <= high) reach(a[axis])
    for (const edge of [low, high]) {
      if ((a[across] < edge) !== (b[across] < edge)) {
        reach(a[axis] + (b[axis] - a[axis]) * (edge - a[across]) / (b[across] - a[across]))
      }
    }
  })
  if (start > end) return null
  return { toolId: id, start, end, rests: min <= low - MIN_REST_MM && max >= high + MIN_REST_MM }
}

type Tools = Pick<PlacedTool, 'id' | 'points'>[]

function crossingsAt(tools: Tools, axis: FingerSlot['axis'], at: number, width: number): Crossing[] {
  return tools
    .flatMap(t => (t.points.length < 3 ? [] : crossingOf(t.id, t.points, axis, at - width / 2, at + width / 2) ?? []))
    .sort((a, b) => a.start - b.start || a.end - b.end)
}

/** Where a slot is cut, or null when it meets none of its tools. */
export function resolveSlot(slot: FingerSlot, tools: Tools): SlotArea | null {
  const width = slot.width || FINGER_ROOM.normal.width
  const room = slot.room || FINGER_ROOM.normal.height
  const met = crossingsAt(tools, slot.axis, slot.at, width)
  const own = met.filter(c => slot.tool_ids.includes(c.toolId))
  if (own.length === 0) return null
  const start = Math.min(...own.map(c => c.start)) - room, end = Math.max(...own.map(c => c.end)) + room
  const low = slot.at - width / 2, high = slot.at + width / 2
  return {
    // a tool put in the way later is cut into as well, so it counts for the depth
    crossings: met.filter(c => c.end > start && c.start < end),
    box: slot.axis === 'x' ? { minX: start, minY: low, maxX: end, maxY: high } : { minX: low, minY: start, maxX: high, maxY: end },
  }
}

/** The boxes of every slot that is cut, for sizing the bin around them. */
export function slotBoxes(slots: FingerSlot[], tools: Tools): Box[] {
  return slots.flatMap(s => resolveSlot(s, tools)?.box ?? [])
}

/** How deep a slot is cut, and how far that is below the tools it goes under. */
export function slotDepth(slot: FingerSlot, area: SlotArea, pocketDepthOf: (toolId: string) => number, maxDepth: number): { depth: number; under: number } {
  const floor = Math.max(...area.crossings.map(c => pocketDepthOf(c.toolId)))
  const automatic = area.crossings.every(c => c.rests) ? floor + LIFT_GAP_MM : floor
  const depth = Math.min(maxDepth, slot.depth_override ?? automatic)
  return { depth, under: depth - floor }
}

/** What a slot's depth means for the fingers in it. */
export function slotDepthNote(
  slot: FingerSlot, area: SlotArea, pocketDepthOf: (toolId: string) => number, maxDepth: number, nameOf: (toolId: string) => string,
): { text: string; warning: boolean } {
  const { depth, under } = slotDepth(slot, area, pocketDepthOf, maxDepth)
  const loose = area.crossings.filter(c => !c.rests)
  // a slot is as deep as the deepest pocket, which can be deeper than this tool's own
  const tips = loose.find(c => depth - pocketDepthOf(c.toolId) > 0.5)
  if (tips) {
    return { text: `${nameOf(tips.toolId)} could tip into the slot. It needs to rest on its pocket at both sides.`, warning: true }
  }
  if (loose.length > 0) return { text: `The slot stops at the pocket floor, because ${nameOf(loose[0].toolId)} would tip into a deeper one.`, warning: false }
  if (under < MIN_LIFT_GAP_MM) {
    return { text: `Fingers can grab the sides of the tools, but not get under them (${Math.max(0, under).toFixed(1)} mm). A taller bin gives more depth.`, warning: false }
  }
  return { text: `Fingers can get under the tools (${under.toFixed(0)} mm).`, warning: false }
}

export interface SlotBlocked { at: 'tools' | 'wall' | 'edge'; text: string }

/** The first place where a finger does not fit in a slot, or null. `space` is what the bin's walls leave. */
export function slotBlocked(slot: FingerSlot, area: SlotArea, space: Space | null, nameOf: (toolId: string) => string): SlotBlocked | null {
  let last = area.crossings[0]
  for (const next of area.crossings.slice(1)) {
    if (next.start - last.end < FINGER_THICKNESS_MM) return { at: 'tools', text: `No room for a finger between ${nameOf(last.toolId)} and ${nameOf(next.toolId)}.` }
    if (next.end > last.end) last = next
  }
  if (space) {
    const { box } = area
    const [min, max] = slot.axis === 'x' ? [space.minX, space.maxX] : [space.minY, space.maxY]
    // another tool can lie in the slot's end room, but the slot does not run on past it
    const own = area.crossings.filter(c => slot.tool_ids.includes(c.toolId))
    const first = own[0], end = own.reduce((a, b) => (b.end > a.end ? b : a))
    const tight = first.start - min < FINGER_THICKNESS_MM ? first : max - end.end < FINGER_THICKNESS_MM ? end : null
    if (tight) return { at: 'wall', text: `No room for a finger between ${nameOf(tight.toolId)} and the bin wall.` }
    const width = slot.axis === 'x'
      ? Math.min(box.maxY, space.maxY) - Math.max(box.minY, space.minY)
      : Math.min(box.maxX, space.maxX) - Math.max(box.minX, space.minX)
    if (width < FINGER_WIDTH_MM) return { at: 'edge', text: 'The bin wall makes the slot too narrow for a finger. Move it further in.' }
  }
  return null
}

/** Why a finger does not fit in each slot of a bin, by slot id. */
export function slotWarnings(slots: FingerSlot[], tools: Pick<PlacedTool, 'id' | 'name' | 'points'>[], space: Space | null): Map<string, SlotBlocked> {
  const nameOf = (id: string) => tools.find(t => t.id === id)?.name || 'this tool'
  return new Map(slots.flatMap(slot => {
    const area = resolveSlot(slot, tools)
    const blocked = area && slotBlocked(slot, area, space, nameOf)
    return blocked ? [[slot.id, blocked] as const] : []
  }))
}

const grow = (box: Box, by: number): Box => ({ minX: box.minX - by, minY: box.minY - by, maxX: box.maxX + by, maxY: box.maxY + by })

export function moveTool(tool: PlacedTool, dx: number, dy: number): PlacedTool {
  const move = <T extends Point>(p: T): T => ({ ...p, x: p.x + dx, y: p.y + dy })
  return { ...tool, points: tool.points.map(move), finger_holes: tool.finger_holes.map(move), interior_rings: (tool.interior_rings ?? []).map(ring => ring.map(move)) }
}

export function moveSlot(slot: FingerSlot, dx: number, dy: number): FingerSlot {
  return { ...slot, at: slot.at + (slot.axis === 'x' ? dy : dx) }
}

/**
 * Moves tools apart along a slot until a finger fits between them. Tools beside
 * the row keep at least the distance they had, and the tools of a slot that runs
 * the other way move together and take it along.
 */
export function spaceOut(slot: FingerSlot, slots: FingerSlot[], tools: PlacedTool[]): { tools: PlacedTool[]; slots: FingerSlot[] } {
  const across = other(slot.axis)
  const crossed = new Map((resolveSlot(slot, tools)?.crossings ?? []).map(c => [c.toolId, c]))
  const inOrder = [...crossed.values()].sort((a, b) => a.start + a.end - b.start - b.end)
  // each tool's stretch along the slot, at lines across the bin
  const lines = tools.map(t => {
    const stretches = new Map<number, Crossing>()
    if (t.points.length < 3) return { id: t.id, stretches }
    const box = boxOf(t.points)
    const [low, high] = across === 'y' ? [box.minY, box.maxY] : [box.minX, box.maxX]
    for (let n = Math.ceil(low / STEP_MM); n * STEP_MM <= high; n++) {
      const c = crossingOf(t.id, t.points, slot.axis, n * STEP_MM, n * STEP_MM)
      if (c) stretches.set(n, c)
    }
    return { id: t.id, stretches }
  })
  // `after` has to move at least `gap` further than `before`
  const apart: { before: string; after: string; gap: number }[] = []
  inOrder.forEach((after, i) => inOrder.slice(0, i).forEach(before => {
    apart.push({ before: before.toolId, after: after.toolId, gap: Math.max(0, SLOT_GAP_MM - (after.start - before.end)) })
  }))
  for (const before of lines) {
    for (const after of lines) {
      if (before === after) continue
      // interlocking tools are each in the other's way, so they move as one
      const inTheWay = [...before.stretches].some(([n, a]) => {
        const b = after.stretches.get(n)
        return b && a.start + a.end < b.start + b.end
      })
      if (inTheWay) apart.push({ before: before.id, after: after.id, gap: 0 })
    }
  }
  const together = slots.filter(s => s.axis === across)
    .map(s => ({ id: s.id, tools: resolveSlot(s, tools)?.crossings.map(c => c.toolId) ?? [] }))
    .filter(group => group.tools.length > 0)
  type Groups = typeof together

  // null when some of these groups would have to be pulled apart
  const solve = (groups: Groups): Map<string, number> | null => {
    const shift = new Map(tools.map(t => [t.id, 0]))
    for (let pass = 0, moved = true; moved; pass++) {
      if (pass > 2 * tools.length) return null
      moved = false
      const atLeast = (id: string, by: number) => {
        if (by > shift.get(id)! + 1e-9) { shift.set(id, by); moved = true }
      }
      for (const { before, after, gap } of apart) atLeast(after, shift.get(before)! + gap)
      for (const group of groups) {
        const by = Math.max(...group.tools.map(id => shift.get(id)!))
        group.tools.forEach(id => atLeast(id, by))
      }
    }
    return shift
  }
  const shift = solve(together) ?? solve(together.filter(g => !g.tools.some(id => crossed.has(id)))) ?? solve([])
  if (!shift) return { tools, slots }
  if ([...shift.values()].every(by => by === 0)) return { tools, slots }
  const [x, y] = slot.axis === 'x' ? [1, 0] : [0, 1]
  return {
    tools: tools.map(t => { const by = shift.get(t.id)!; return by === 0 ? t : moveTool(t, by * x, by * y) }),
    slots: slots.map(s => {
      const group = together.find(g => g.id === s.id)
      const by = group ? Math.min(...group.tools.map(id => shift.get(id)!)) : 0
      return by === 0 ? s : moveSlot(s, by * x, by * y)
    }),
  }
}

// so that rounding cannot put a pocket back into the wall
const WALL_MARGIN_MM = 0.25

/**
 * Spaces the tools out in a bin of fixed size, or null when they then no longer
 * fit. Pockets are wider than their tools by the clearance; grips are not.
 */
export function spaceOutWithin(
  slot: FingerSlot, slots: FingerSlot[], tools: PlacedTool[], space: Space, clearance: number,
): { tools: PlacedTool[]; slots: FingerSlot[] } | null {
  const spaced = spaceOut(slot, slots, tools)
  const all = [
    ...spaced.tools.flatMap(t => [toolSpace(t), grow(boxOf(t.points), clearance + WALL_MARGIN_MM)]),
    ...slotBoxes(spaced.slots, spaced.tools),
  ].reduce(union)
  const width = space.maxX - space.minX, height = space.maxY - space.minY
  if (all.maxX - all.minX > width || all.maxY - all.minY > height) return null
  // only as far as it takes to get everything within the walls
  const into = (min: number, max: number, low: number, high: number) => Math.max(0, low - min) + Math.min(0, high - max)
  const dx = into(all.minX, all.maxX, space.minX, space.maxX), dy = into(all.minY, all.maxY, space.minY, space.maxY)
  return { tools: spaced.tools.map(t => moveTool(t, dx, dy)), slots: spaced.slots.map(s => moveSlot(s, dx, dy)) }
}

/**
 * The slot that serves the most tools lying side by side, near their middles,
 * or null when no two do. Tools that already share a slot are left out.
 */
export function planSlot(tools: PlacedTool[], slots: FingerSlot[], id: string, size: { width?: number | null; height?: number | null }): FingerSlot | null {
  const served = new Set(slots.flatMap(s => resolveSlot(s, tools)?.crossings.map(c => c.toolId) ?? []))
  const free = tools.filter(t => !served.has(t.id) && t.points.length >= 3)
  if (free.length < 2) return null
  const width = size.width || FINGER_ROOM.normal.width
  let best: { slot: FingerSlot; score: number[] } | null = null
  for (const axis of ['x', 'y'] as const) {
    const boxes = new Map(tools.map(t => [t.id, boxOf(t.points)]))
    const span = (toolId: string) => {
      const b = boxes.get(toolId)!
      return axis === 'x' ? [b.minY, b.maxY] : [b.minX, b.maxX]
    }
    const spans = free.map(t => span(t.id))
    const from = Math.min(...spans.map(s => s[0])), to = Math.max(...spans.map(s => s[1]))
    for (let at = Math.ceil(from); at <= to; at += STEP_MM) {
      const rows: Crossing[][] = [[]]
      for (const c of crossingsAt(tools, axis, at, width)) {
        const row = rows.at(-1)!
        const [low, high] = span(c.toolId)
        // it is grabbed across its length, and by more than its tip
        const grabbed = !served.has(c.toolId) && at > low && at < high && c.end - c.start <= high - low
        if (!grabbed) rows.push([])
        else if (row.length > 0 && c.start - row.at(-1)!.end > MAX_ROW_GAP_MM) rows.push([c])
        else row.push(c)
      }
      for (const row of rows) {
        if (row.length < 2) continue
        const off = row.reduce((sum, c) => { const [low, high] = span(c.toolId); return sum + Math.abs(at - (low + high) / 2) }, 0)
        const score = [row.length, row.filter(c => c.rests).length, -off]
        const better = !best || score.some((v, i) => v > best!.score[i] && score.slice(0, i).every((w, j) => w === best!.score[j]))
        if (better) best = { slot: { id, tool_ids: row.map(c => c.toolId), axis, at, width: size.width, room: size.height }, score }
      }
    }
  }
  return best?.slot ?? null
}

function quarterTurn(tool: PlacedTool): PlacedTool {
  const turn = <T extends Point>(p: T): T => ({ ...p, x: -p.y, y: p.x })
  return {
    ...tool,
    rotation: ((tool.rotation || 0) + 90) % 360,
    points: tool.points.map(turn),
    finger_holes: tool.finger_holes.map(h => ({ ...turn(h), rotation: ((h.rotation ?? 0) + 90) % 360 })),
    interior_rings: (tool.interior_rings ?? []).map(ring => ring.map(turn)),
  }
}

/** Lays tools side by side, middle to middle, with room for a finger between them. */
export function lineUp(tools: PlacedTool[]): PlacedTool[] {
  const lies = (t: PlacedTool) => { const b = boxOf(t.points); return b.maxX - b.minX >= b.maxY - b.minY }
  const flat = tools.filter(lies).length * 2 >= tools.length
  let next = 0
  return tools.map(t => {
    const turned = lies(t) === flat ? t : quarterTurn(t)
    const b = boxOf(turned.points)
    const at = next
    next += (flat ? b.maxY - b.minY : b.maxX - b.minX) + SLOT_GAP_MM
    return flat ? moveTool(turned, -(b.minX + b.maxX) / 2, at - b.minY) : moveTool(turned, at - b.minX, -(b.minY + b.maxY) / 2)
  })
}

/** Takes away the grips this bin added to the tools of a new slot. A tool's own grips stay. */
export function withoutBinGrips(tools: PlacedTool[], slot: FingerSlot): PlacedTool[] {
  return tools.map(t => (slot.tool_ids.includes(t.id)
    ? { ...t, finger_holes: t.finger_holes.filter(h => !(isGrip(h.shape) && h.id.startsWith('bin-fh-'))) } : t))
}
