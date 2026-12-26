/**
 * The best places for a grip on a tool.
 *
 * Mirrors backend/app/services/grip_suggestions.py, which picks the grips a new bin
 * starts with; backend/tests/fixtures/grip_suggestions.json checks both.
 */
import type { FingerHole, Point } from '@/types'
import {
  EASY_GRAB_MM, LIFT_GAP_MM, MAX_PINCH_MM, MIN_LIFT_GAP_MM, type Grip, type GripShape, type Space,
  edgeNormalAt, farEdge, gripBlocked, isGrip, resolveGrip,
} from '@/lib/grips'
import { type Box, toolSpace, union } from '@/lib/toolPlacement'

// thinner than this, a tool is hard to pinch and easier to lift by an end
const FLAT_MM = 10
const COMFORTABLE_SPAN_MM = 60
const STEP_MM = 3
const MAX_STEPS = 200
const MAX_SUGGESTIONS = 4
// a tool this much longer than wide has ends to lift and a middle to pinch
const LONG = 1.5

export interface SuggestionContext {
  points: Point[]
  // grips that are already on the tool, without the one being moved
  existing: FingerHole[]
  // every outline in the bin, this tool's included
  outlines: Point[][]
  sizes: Record<GripShape, Pick<FingerHole, 'width' | 'height'>>
  thickness?: number | null
  // left out in the tool editor, where there is no bin
  bin?: {
    pocketDepth: number
    // how far down the tool sits, where a contrast insert lifts it off the floor
    restDepth?: number
    maxDepth: number
    // what the walls leave, for a bin that does not grow
    space?: Space
    // for a bin that does: the box it holds now, and the grid cells a box needs
    contents?: Box
    cellsFor?: (box: Box) => number
  }
}

export interface Suggestion { shape: GripShape; x: number; y: number }

/** Whether a tool stands so far out of its pocket that it needs no grip. */
export function needsNoGrip({ thickness, bin }: Pick<SuggestionContext, 'thickness' | 'bin'>): boolean {
  return !!bin && thickness != null && thickness - (bin.restDepth ?? bin.pocketDepth) >= EASY_GRAB_MM
}

// the balance point, the direction the tool is longest in, and how much longer
function poseOf(points: Point[]): { centre: Point; axis: Point; ratio: number } {
  const o = points[0]
  let area = 0, x = 0, y = 0, xx = 0, yy = 0, xy = 0
  points.forEach((p, i) => {
    const q = points[(i + 1) % points.length]
    const ax = p.x - o.x, ay = p.y - o.y, bx = q.x - o.x, by = q.y - o.y
    const cross = ax * by - bx * ay
    area += cross / 2
    x += (ax + bx) * cross / 6
    y += (ay + by) * cross / 6
    xx += (ax * ax + ax * bx + bx * bx) * cross / 12
    yy += (ay * ay + ay * by + by * by) * cross / 12
    xy += (ax * by + 2 * ax * ay + 2 * bx * by + bx * ay) * cross / 24
  })
  if (Math.abs(area) < 1e-6) return { centre: o, axis: { x: 1, y: 0 }, ratio: 1 }
  const cx = x / area, cy = y / area
  const sxx = xx / area - cx * cx, syy = yy / area - cy * cy, sxy = xy / area - cx * cy
  const angle = Math.atan2(2 * sxy, sxx - syy) / 2
  const spread = Math.hypot((sxx - syy) / 2, sxy), mean = (sxx + syy) / 2
  return {
    centre: { x: cx + o.x, y: cy + o.y },
    axis: { x: Math.cos(angle), y: Math.sin(angle) },
    ratio: Math.sqrt((mean + spread) / Math.max(1e-9, mean - spread)),
  }
}

function alongOutline(points: Point[]): Point[] {
  const lengths = points.map((a, i) => Math.hypot(points[(i + 1) % points.length].x - a.x, points[(i + 1) % points.length].y - a.y))
  const perimeter = lengths.reduce((sum, l) => sum + l, 0)
  const step = Math.max(STEP_MM, perimeter / MAX_STEPS)
  const spots: Point[] = []
  let travelled = 0
  points.forEach((a, i) => {
    const b = points[(i + 1) % points.length]
    while (spots.length * step < travelled + lengths[i]) {
      const t = (spots.length * step - travelled) / lengths[i]
      spots.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t })
    }
    travelled += lengths[i]
  })
  return spots
}

const dot = (a: Point, b: Point) => a.x * b.x + a.y * b.y
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)
const edgesOf = (grip: Grip): Point[] => (grip.shape === 'pinch' ? [grip.edge, farEdge(grip)] : [grip.edge])

/** The best places for a grip, best first. Every one has room for a finger. */
export function suggestGrips(context: SuggestionContext): Suggestion[] {
  const { points, existing, outlines, sizes, thickness = null, bin } = context
  if (points.length < 3 || needsNoGrip(context)) return []
  const { centre, axis, ratio } = poseOf(points)
  const along = (p: Point) => dot({ x: p.x - centre.x, y: p.y - centre.y }, axis)
  const reach = Math.max(...points.map(p => Math.abs(along(p))))
  const long = ratio >= LONG
  const cellsNow = bin?.contents && bin.cellsFor?.(bin.contents)
  const canLift = !bin || Math.min(bin.maxDepth - bin.pocketDepth, LIFT_GAP_MM) >= MIN_LIFT_GAP_MM
  const taken = existing.filter(h => !h.disabled && isGrip(h.shape)).flatMap(h => edgesOf(resolveGrip(h, points)!))

  // lower is better. 1 is about as bad as holding the tool by the wrong part
  const scoreOf = (grip: Grip): number | null => {
    const offCentre = reach ? Math.min(1, Math.abs(along(grip.edge)) / reach) : 0
    let score: number
    if (grip.shape === 'pinch') {
      const facing = -dot(grip.normal, edgeNormalAt(points, farEdge(grip), grip.width))
      if (grip.span > MAX_PINCH_MM || facing < 0.8) return null
      // near the balance point, across the tool, between two parallel edges
      score = offCentre + 3 * (1 - facing) + Math.max(0, grip.span - COMFORTABLE_SPAN_MM) / 30
      if (long) score += Math.abs(dot(grip.normal, axis))
      if (thickness !== null && thickness < FLAT_MM) score += 1.5
    } else {
      if (!canLift || (long && offCentre < 0.7)) return null
      // the further out, the less it takes to tip the tool up
      score = (long ? 1.5 * (1 - offCentre) + 0.3 * (1 - Math.abs(dot(grip.normal, axis))) : 0.2)
      score += thickness === null ? 0.5 : thickness < FLAT_MM ? 0 : 1
    }
    if (cellsNow !== undefined && bin?.contents && bin.cellsFor) {
      const box = toolSpace({ points: grip.pads.flat(), finger_holes: [] })
      score += Math.min(2, 0.7 * Math.max(0, bin.cellsFor(union(bin.contents, box)) - cellsNow))
    }
    // equal spots keep their order along the outline
    return Math.round(score * 1e6) / 1e6
  }

  const candidates = alongOutline(points)
    .flatMap(spot => (['pinch', 'lift'] as const).map(shape => resolveGrip({ shape, ...spot, width: sizes[shape].width, height: sizes[shape].height }, points)!))
    .map(grip => ({ grip, score: scoreOf(grip) }))
    .filter((c): c is { grip: Grip; score: number } => c.score !== null)
    .sort((a, b) => a.score - b.score)

  const chosen: Grip[] = []
  for (const { grip } of candidates) {
    if (chosen.length === MAX_SUGGESTIONS) break
    const edges = edgesOf(grip)
    const near = (others: Point[]) => edges.some(e => others.some(o => distance(e, o) < grip.width))
    if (near(taken) || chosen.some(c => c.shape === grip.shape && near(edgesOf(c)))) continue
    if (gripBlocked(grip, bin?.space ?? null, outlines)) continue
    chosen.push(grip)
  }
  return chosen.map(({ shape, edge }) => ({ shape, ...edge }))
}

/** The suggestion after the one a grip is on, or the best if it is on none. */
export function nextSuggestion(suggestions: Suggestion[], hole: Omit<FingerHole, 'id' | 'radius'>, points: Point[]): Suggestion | null {
  // a pinch is the same one from either side of the tool
  const grip = resolveGrip(hole, points)
  const edges = grip ? edgesOf(grip) : []
  const at = suggestions.findIndex(s => s.shape === hole.shape && edges.some(edge => distance(s, edge) < STEP_MM))
  if (suggestions.length === 0 || (at === 0 && suggestions.length === 1)) return null
  return suggestions[(at + 1) % suggestions.length]
}
