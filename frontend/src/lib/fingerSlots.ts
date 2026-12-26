import type { FingerSlot, PlacedTool, Point } from '@/types'
import { FINGER_ROOM, FINGER_THICKNESS_MM, LIFT_GAP_MM, MIN_LIFT_GAP_MM, MIN_PINCH_DEPTH_MM, type Space, isGrip } from '@/lib/grips'
import { type Box, boxOf, toolSpace, union } from '@/lib/toolPlacement'

/**
 * Shared finger slots: one slot across a row of tools. A slot is saved as the
 * tools it serves, the way it runs and where it lies across them, so it stays
 * right when they are moved.
 *
 * resolveSlot and slotDepth mirror backend/app/services/finger_slots.py and
 * _slot_depth in stl_generator_manifold.py; backend/tests/fixtures/finger_slots.json
 * checks the first.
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
  const automatic = area.crossings.every(c => c.rests) ? floor + LIFT_GAP_MM : Math.max(floor, MIN_PINCH_DEPTH_MM)
  const depth = Math.min(maxDepth, slot.depth_override ?? automatic)
  return { depth, under: depth - floor }
}

/** What a slot's depth means for the fingers in it. */
export function slotDepthNote(area: SlotArea, under: number, nameOf: (toolId: string) => string): { text: string; warning: boolean } {
  const loose = area.crossings.filter(c => !c.rests)
  if (loose.length > 0 && under > 0.5) {
    return { text: `${nameOf(loose[0].toolId)} could tip into the slot. It needs to rest on its pocket at both sides.`, warning: true }
  }
  if (loose.length > 0) return { text: `The slot stops at the pocket floor, because ${nameOf(loose[0].toolId)} would tip into a deeper one.`, warning: false }
  if (under < MIN_LIFT_GAP_MM) {
    return { text: `Fingers can grab the sides of the tools, but not get under them (${Math.max(0, under).toFixed(1)} mm). A taller bin gives more depth.`, warning: false }
  }
  return { text: `Fingers can get under the tools (${under.toFixed(0)} mm).`, warning: false }
}

/** The first place along a slot where a finger does not fit, or null. `space` is what the bin's walls leave. */
export function slotBlocked(slot: FingerSlot, area: SlotArea, space: Space | null, nameOf: (toolId: string) => string): string | null {
  let last = area.crossings[0]
  for (const next of area.crossings.slice(1)) {
    if (next.start - last.end < FINGER_THICKNESS_MM) return `No room for a finger between ${nameOf(last.toolId)} and ${nameOf(next.toolId)}.`
    if (next.end > last.end) last = next
  }
  if (space) {
    const [min, max] = slot.axis === 'x' ? [space.minX, space.maxX] : [space.minY, space.maxY]
    const first = area.crossings[0]
    const tight = first.start - min < FINGER_THICKNESS_MM ? first : max - last.end < FINGER_THICKNESS_MM ? last : null
    if (tight) return `No room for a finger between ${nameOf(tight.toolId)} and the bin wall.`
  }
  return null
}

const mid = (points: Point[], axis: FingerSlot['axis']) => {
  const box = boxOf(points)
  return axis === 'x' ? (box.minX + box.maxX) / 2 : (box.minY + box.maxY) / 2
}

export function moveTool(tool: PlacedTool, dx: number, dy: number): PlacedTool {
  const move = <T extends Point>(p: T): T => ({ ...p, x: p.x + dx, y: p.y + dy })
  return { ...tool, points: tool.points.map(move), finger_holes: tool.finger_holes.map(move), interior_rings: (tool.interior_rings ?? []).map(ring => ring.map(move)) }
}

export function moveSlot(slot: FingerSlot, dx: number, dy: number): FingerSlot {
  return { ...slot, at: slot.at + (slot.axis === 'x' ? dy : dx) }
}

/**
 * Moves tools apart along a slot until a finger fits between them. Everything
 * further along moves too, so no two tools in the bin end up closer.
 */
export function spaceOut(slot: FingerSlot, tools: PlacedTool[]): PlacedTool[] {
  const { axis } = slot
  const middle = new Map(tools.map(t => [t.id, mid(t.points, axis)]))
  const crossings = (resolveSlot(slot, tools)?.crossings ?? []).sort((a, b) => middle.get(a.toolId)! - middle.get(b.toolId)!)
  const shifts: { from: number; by: number }[] = []
  let by = 0
  crossings.slice(1).forEach((next, i) => {
    by += Math.max(0, SLOT_GAP_MM - (next.start - crossings[i].end))
    shifts.push({ from: middle.get(next.toolId)!, by })
  })
  if (by === 0) return tools
  return tools.map(t => {
    const shift = shifts.filter(s => s.from <= middle.get(t.id)!).at(-1)?.by ?? 0
    if (shift === 0) return t
    return axis === 'x' ? moveTool(t, shift, 0) : moveTool(t, 0, shift)
  })
}

/** Spaces the tools out in a bin of fixed size, or null when they then no longer fit. */
export function spaceOutWithin(slot: FingerSlot, slots: FingerSlot[], tools: PlacedTool[], space: Space): { tools: PlacedTool[]; slots: FingerSlot[] } | null {
  const spaced = spaceOut(slot, tools)
  const all = [...spaced.map(toolSpace), ...slotBoxes(slots, spaced)].reduce(union)
  const width = space.maxX - space.minX, height = space.maxY - space.minY
  if (all.maxX - all.minX > width || all.maxY - all.minY > height) return null
  // only as far as it takes to get everything within the walls
  const into = (min: number, max: number, low: number, high: number) => Math.max(0, low - min) + Math.min(0, high - max)
  const dx = into(all.minX, all.maxX, space.minX, space.maxX), dy = into(all.minY, all.maxY, space.minY, space.maxY)
  return { tools: spaced.map(t => moveTool(t, dx, dy)), slots: slots.map(s => moveSlot(s, dx, dy)) }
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
