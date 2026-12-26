import type { BinConfig, CutoutShape, FingerHole, PlacedTool, Point } from '@/types'
import { GRID_UNIT } from '@/lib/constants'
import { isRectangularCutout } from '@/lib/cutouts'
import { pointInRing } from '@/lib/outlineEdit'

/**
 * Finger grips: cutouts that sit on a tool's edge and size themselves. A grip's
 * x and y only say which part of the edge it belongs to. It is moved to the
 * nearest point of the outline whenever it is used, so it stays on the edge when
 * the outline changes. `width` runs along the edge; `height` is the room outward.
 *
 * Mirrors backend/app/services/grips.py; backend/tests/fixtures/grips.json checks both.
 */
export type GripShape = Extract<CutoutShape, 'pinch' | 'lift'>
export type GripBlocked = 'size' | 'wall' | 'tool'

export interface Grip {
  shape: GripShape
  edge: Point
  normal: Point // out of the tool
  span: number // across the tool from the edge
  width: number
  room: number
  pads: Point[][]
}

export interface Space { minX: number; minY: number; maxX: number; maxY: number }

export const FINGER_ROOM = {
  snug: { label: 'Snug', width: 22, height: 15 },
  normal: { label: 'Normal', width: 26, height: 18 },
  gloves: { label: 'Gloves', width: 34, height: 24 },
} as const
export type FingerRoom = keyof typeof FINGER_ROOM

export const GRIP_KINDS: { shape: GripShape; label: string; hint: string }[] = [
  { shape: 'pinch', label: 'Pinch', hint: 'Room on both sides, to grab the tool between finger and thumb.' },
  { shape: 'lift', label: 'Lift an end', hint: 'Room at one spot, deeper than the tool, to get a finger under it.' },
]

export const MAX_PINCH_MM = 90
const LIFT_REACH_MM = 8
export const LIFT_GAP_MM = 8
export const MIN_PINCH_DEPTH_MM = 10
// less than this under a tool and a finger cannot hook it
export const MIN_LIFT_GAP_MM = 5
// a tool standing this far out of the bin can be grabbed without a grip
export const EASY_GRAB_MM = 10
const CORNER_MM = 6
const CORNER_STEPS = 6
export const FINGER_WIDTH_MM = 18
export const FINGER_THICKNESS_MM = 14
const FINGER_GAP_MM = 0.5

export function isGrip(shape?: CutoutShape): shape is GripShape {
  return shape === 'pinch' || shape === 'lift'
}

/** Turn a cutout into a grip, a grip into the other kind, or either back into a plain shape. */
export function changeShape(hole: FingerHole, shape: CutoutShape): Partial<FingerHole> {
  if (isGrip(shape)) {
    // a plain cutout's size means something else, so a new grip starts at the usual one
    const size = isGrip(hole.shape) ? {} : { width: FINGER_ROOM.normal.width, height: FINGER_ROOM.normal.height }
    return { shape, ...size, depth_override: null }
  }
  if (isGrip(hole.shape)) {
    return { shape, width: hole.radius * 2, height: hole.radius * 2, rotation: 0, depth_override: null }
  }
  const wasRect = isRectangularCutout(hole.shape), isRect = isRectangularCutout(shape)
  if (isRect && !wasRect) return { shape, width: hole.radius * 2, height: hole.radius * 2 }
  if (!isRect && wasRect) return { shape, radius: Math.max(hole.width ?? 0, hole.height ?? 0) / 2 || hole.radius }
  return { shape }
}

/** Which named size a grip has, or null for one typed by hand. */
export function fingerRoomOf(hole: Pick<FingerHole, 'width' | 'height'>): FingerRoom | null {
  const width = hole.width || FINGER_ROOM.normal.width, height = hole.height || FINGER_ROOM.normal.height
  const names = Object.keys(FINGER_ROOM) as FingerRoom[]
  return names.find(name => FINGER_ROOM[name].width === width && FINGER_ROOM[name].height === height) ?? null
}

function place(edge: Point, normal: Point, along: number, outward: number): Point {
  return {
    x: edge.x - normal.y * along + normal.x * outward,
    y: edge.y + normal.x * along + normal.y * outward,
  }
}

/** The closest point of an outline, how far along the outline it is, and how far away. */
export function nearestEdge(points: Point[], x: number, y: number): { edge: Point; at: number; distance: number } {
  let best = { edge: { x, y }, at: 0, distance: Infinity }
  let travelled = 0
  points.forEach((a, i) => {
    const b = points[(i + 1) % points.length]
    const dx = b.x - a.x, dy = b.y - a.y
    const length = Math.hypot(dx, dy)
    const t = length === 0 ? 0 : Math.min(1, Math.max(0, ((x - a.x) * dx + (y - a.y) * dy) / (length * length)))
    const edge = { x: a.x + dx * t, y: a.y + dy * t }
    const distance = Math.hypot(edge.x - x, edge.y - y)
    if (distance < best.distance - 1e-9) best = { edge, at: travelled + length * t, distance }
    travelled += length
  })
  return best
}

function pointAlong(points: Point[], at: number, perimeter: number): Point {
  let left = ((at % perimeter) + perimeter) % perimeter
  for (let i = 0; i < points.length; i++) {
    const a = points[i], b = points[(i + 1) % points.length]
    const length = Math.hypot(b.x - a.x, b.y - a.y)
    if (length > 0 && left <= length) return { x: a.x + (b.x - a.x) * left / length, y: a.y + (b.y - a.y) * left / length }
    left -= length
  }
  return points[0]
}

// outward, square to the stretch of edge the grip covers rather than to one
// traced segment, which can point anywhere
function edgeNormal(points: Point[], edge: Point, at: number, width: number): Point {
  let perimeter = 0, area = 0
  points.forEach((a, i) => {
    const b = points[(i + 1) % points.length]
    perimeter += Math.hypot(b.x - a.x, b.y - a.y)
    area += a.x * b.y - b.x * a.y
  })
  const half = Math.min(width / 2, perimeter / 4)
  const a = pointAlong(points, at - half, perimeter), b = pointAlong(points, at + half, perimeter)
  let nx = b.y - a.y, ny = a.x - b.x
  if (area < 0) { nx = -nx; ny = -ny }
  let length = Math.hypot(nx, ny)
  if (length < 1e-6) {
    nx = edge.x - points.reduce((sum, p) => sum + p.x, 0) / points.length
    ny = edge.y - points.reduce((sum, p) => sum + p.y, 0) / points.length
    length = Math.hypot(nx, ny)
  }
  return length > 1e-6 ? { x: nx / length, y: ny / length } : { x: 0, y: -1 }
}

/** Out of the tool at the point of its edge nearest to `near`. */
export function edgeNormalAt(points: Point[], near: Point, width: number): Point {
  const { edge, at } = nearestEdge(points, near.x, near.y)
  return edgeNormal(points, edge, at, width)
}

// to the far side of the tool if a hand can close on that, so both handles of a
// pair of pliers count, or else to the first edge met. also how thick the part at
// each end is, one handle for example
function spanFrom(points: Point[], edge: Point, normal: Point): { span: number; thickness: number; farThickness: number } {
  const dx = -normal.x, dy = -normal.y
  const hits: number[] = []
  points.forEach((a, i) => {
    const b = points[(i + 1) % points.length]
    const sa = (a.x - edge.x) * dy - (a.y - edge.y) * dx
    const sb = (b.x - edge.x) * dy - (b.y - edge.y) * dx
    if ((sa > 0) === (sb > 0)) return
    const t = sa / (sa - sb)
    const reach = (a.x + (b.x - a.x) * t - edge.x) * dx + (a.y + (b.y - a.y) * t - edge.y) * dy
    if (reach > 0.5) hits.push(reach)
  })
  if (hits.length === 0) hits.push(1)
  hits.sort((a, b) => a - b)
  const within = hits.filter(h => h <= MAX_PINCH_MM)
  const near = within.length > 0 ? within : hits.slice(0, 1)
  // the last one within reach can be the near side of a part that ends out of reach
  if (near.length > 1 && (hits.length - near.length) % 2 === 1) near.pop()
  const span = near[near.length - 1]
  return { span, thickness: near[0], farThickness: near.length > 1 ? span - near[near.length - 2] : span }
}

function pad(edge: Point, normal: Point, width: number, inner: number, room: number): Point[] {
  const half = width / 2
  const r = Math.min(CORNER_MM, half, room)
  const ring = [place(edge, normal, half, -inner)]
  for (const [centre, start] of [[half - r, 0], [r - half, Math.PI / 2]]) {
    for (let i = 0; i <= CORNER_STEPS; i++) {
      const t = start + i * Math.PI / 2 / CORNER_STEPS
      ring.push(place(edge, normal, centre + r * Math.cos(t), room - r + r * Math.sin(t)))
    }
  }
  ring.push(place(edge, normal, -half, -inner))
  return ring
}

const opposite = (grip: Pick<Grip, 'edge' | 'normal' | 'span'>) => ({
  edge: farEdge(grip),
  normal: { x: -grip.normal.x, y: -grip.normal.y },
})

/** The tool whose edge is closest to a point, and that point of its edge. */
export function nearestToolEdge(tools: PlacedTool[], x: number, y: number): { toolId: string; edge: Point } | null {
  let best: { toolId: string; edge: Point; distance: number } | null = null
  for (const tool of tools) {
    if (tool.points.length < 3) continue
    const { edge, distance } = nearestEdge(tool.points, x, y)
    if (!best || distance < best.distance) best = { toolId: tool.id, edge, distance }
  }
  return best
}

/** The far edge a pinch reaches to. */
export function farEdge(grip: Pick<Grip, 'edge' | 'normal' | 'span'>): Point {
  return { x: grip.edge.x - grip.normal.x * grip.span, y: grip.edge.y - grip.normal.y * grip.span }
}

/** Where a grip is cut on an outline, or null for any other cutout. */
export function resolveGrip(hole: Pick<FingerHole, 'shape' | 'x' | 'y' | 'width' | 'height'>, points: Point[]): Grip | null {
  if (!isGrip(hole.shape) || points.length < 3) return null
  const width = hole.width || FINGER_ROOM.normal.width
  const room = hole.height || FINGER_ROOM.normal.height
  const { edge, at } = nearestEdge(points, hole.x, hole.y)
  const normal = edgeNormal(points, edge, at, width)
  const { span, thickness, farThickness } = spanFrom(points, edge, normal)
  // a pad reaches into its own handle only, or it would cut the wall between two
  const pads = [pad(edge, normal, width, hole.shape === 'lift' ? Math.min(LIFT_REACH_MM, thickness / 2) : Math.min(thickness, width) / 2, room)]
  if (hole.shape === 'pinch') {
    const far = opposite({ edge, normal, span })
    pads.push(pad(far.edge, far.normal, width, Math.min(farThickness, width) / 2, room))
  }
  return { shape: hole.shape, edge, normal, span, width, room, pads }
}

function fingertip(edge: Point, normal: Point): Point[] {
  const a = FINGER_WIDTH_MM / 2, b = FINGER_THICKNESS_MM / 2
  return Array.from({ length: 24 }, (_, i) => {
    const t = i * Math.PI / 12
    return place(edge, normal, a * Math.cos(t), FINGER_GAP_MM + b + b * Math.sin(t))
  })
}

/** Why a finger does not fit, or null if it does. `space` is what the bin's walls leave. */
export function gripBlocked(grip: Grip, space: Space | null, outlines: Point[][]): GripBlocked | null {
  if (grip.width < FINGER_WIDTH_MM || grip.room < FINGER_THICKNESS_MM + FINGER_GAP_MM) return 'size'
  const tips = fingertip(grip.edge, grip.normal)
  if (grip.shape === 'pinch') {
    const far = opposite(grip)
    tips.push(...fingertip(far.edge, far.normal))
  }
  if (space && tips.some(p => p.x < space.minX || p.x > space.maxX || p.y < space.minY || p.y > space.maxY)) return 'wall'
  if (outlines.some(ring => tips.some(p => pointInRing(p, ring)))) return 'tool'
  return null
}

const BLOCKED_TEXT: Record<GripBlocked, string> = {
  size: 'Too small for a finger. Choose more finger room.',
  wall: 'The bin wall leaves no room for a finger here.',
  tool: 'A tool is in the way of a finger here.',
}

export function gripBlockedText(reason: GripBlocked): string {
  return BLOCKED_TEXT[reason]
}

type WallConfig = Pick<BinConfig, 'grid_x' | 'grid_y' | 'wall_thickness' | 'stacking_lip'>

/** The space within a bin's walls and stacking lip, where grips are cut. */
export function binSpace(config: WallConfig): Space {
  // _interior_clip_rect in stl_generator_manifold.py
  const inset = 0.25 + Math.max(config.wall_thickness, config.stacking_lip ? 2.6 : 0)
  return { minX: inset, minY: inset, maxX: config.grid_x * GRID_UNIT - inset, maxY: config.grid_y * GRID_UNIT - inset }
}

/** Why each grip in a bin does not fit a finger, by tool id then grip id. */
export function gripWarnings(tools: PlacedTool[], config: WallConfig): Map<string, Map<string, string>> {
  const space = binSpace(config)
  const outlines = tools.map(tool => tool.points)
  const warnings = new Map<string, Map<string, string>>()
  for (const tool of tools) {
    const reasons = new Map<string, string>()
    for (const hole of tool.finger_holes) {
      const grip = hole.disabled ? null : resolveGrip(hole, tool.points)
      const reason = grip && gripBlocked(grip, space, outlines)
      if (reason) reasons.set(hole.id, gripBlockedText(reason))
    }
    if (reasons.size > 0) warnings.set(tool.id, reasons)
  }
  return warnings
}

/** What the depths mean for a grip: too little room under the tool, or no need for a grip at all. */
export function gripDepthNote(
  hole: Pick<FingerHole, 'shape' | 'depth_override'>, pocketDepth: number, maxDepth: number, thickness: number | null,
): { text: string; warning: boolean } | null {
  if (hole.shape === 'lift') {
    const gap = Math.min(maxDepth, hole.depth_override ?? pocketDepth + LIFT_GAP_MM) - pocketDepth
    if (gap < MIN_LIFT_GAP_MM) {
      return { text: `Only ${Math.max(0, gap).toFixed(1)} mm under the tool. A taller bin or a shallower pocket lets a finger under it.`, warning: true }
    }
  }
  const above = thickness === null ? 0 : thickness - pocketDepth
  if (above >= EASY_GRAB_MM) {
    return { text: `The tool stands ${above.toFixed(0)} mm out of the bin, so you may not need a grip.`, warning: false }
  }
  return null
}
