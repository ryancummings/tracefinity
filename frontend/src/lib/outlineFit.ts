import type { Point } from '@/types'
import { distanceToOutline, simplifyPolygon } from '@/lib/svg'

// Reduces an outline to the points that describe it: two for a straight edge, one
// for a corner, a few evenly spaced ones along a curve. The outline is split into
// straight lines and arcs that each stay within a tolerance of it, using the
// fewest pieces, and the points are read off the fitted pieces. Traced points sit
// on the extremes of the trace's noise, so picking some of them, as
// simplifyPolygon does, keeps that noise.

/** Tidying up stays within this. Finer than most prints show, coarser than the wobble of a trace. */
export const TIDY_MM = 0.4

// the search is quadratic in memory; longer outlines are thinned first
const MAX_VERTICES = 240
const MAX_SAMPLES = 1500
const SAMPLE_MM = 0.4
// what a split costs, in straight pieces. an arc costs more than one, so noise on a
// straight edge does not bend it. the average distance counts too, because a line cut
// across a curve stays to one side of it while a line through noise does not
const ARC_COST = 1.5
const ARC_STEP_COST = .1
const ERROR_COST = 4
// in tolerances. a tighter curve is a corner
const MIN_ARC_RADIUS = 5
const MAX_ARC_STEP = Math.PI / 4

type Piece =
  | { kind: 'line'; error: number; mean: number; x: number; y: number; dx: number; dy: number }
  | { kind: 'arc'; error: number; mean: number; x: number; y: number; r: number; sweep: number }

type Arc = Extract<Piece, { kind: 'arc' }>

export interface OutlineFitter {
  outline: Point[]
  // the outline, thinned if it is long
  vertices: Point[]
  // best line and arc over `length` edges from vertex `start`
  pieces: (start: number, length: number) => Piece[]
}

function withoutRepeats(points: Point[]): Point[] {
  const kept = points.filter((p, i) => {
    const next = points[(i + 1) % points.length]
    return Math.hypot(next.x - p.x, next.y - p.y) > 1e-6
  })
  return kept.length < 3 ? points : kept
}

function limitVertices(outline: Point[]): Point[] {
  let kept = outline
  for (let epsilon = 0.05; kept.length > MAX_VERTICES; epsilon *= 1.5) {
    const next = simplifyPolygon(outline, epsilon)
    // handed back as it was: a strip this thin would collapse to a line
    if (next === outline) {
      const every = kept.length / MAX_VERTICES
      return Array.from({ length: MAX_VERTICES }, (_, i) => kept[Math.floor(i * every)])
    }
    kept = next
  }
  return kept
}

function fitLine(samples: Point[], from: number, to: number): Piece {
  const n = to - from + 1
  let mx = 0, my = 0
  for (let i = from; i <= to; i++) { mx += samples[i].x; my += samples[i].y }
  mx /= n; my /= n
  let xx = 0, xy = 0, yy = 0
  for (let i = from; i <= to; i++) {
    const x = samples[i].x - mx, y = samples[i].y - my
    xx += x * x; xy += x * y; yy += y * y
  }
  const angle = Math.atan2(2 * xy, xx - yy) / 2
  const dx = Math.cos(angle), dy = Math.sin(angle)
  let error = 0, sum = 0
  for (let i = from; i <= to; i++) {
    const off = Math.abs((samples[i].x - mx) * dy - (samples[i].y - my) * dx)
    error = Math.max(error, off)
    sum += off
  }
  return { kind: 'line', error, mean: sum / n, x: mx, y: my, dx, dy }
}

/** Least-squares circle (Kasa), or null where the samples do not turn steadily one way. */
function fitArc(samples: Point[], from: number, to: number): Piece | null {
  const n = to - from + 1
  let mx = 0, my = 0
  for (let i = from; i <= to; i++) { mx += samples[i].x; my += samples[i].y }
  mx /= n; my /= n
  let xx = 0, xy = 0, yy = 0, xz = 0, yz = 0, zz = 0
  for (let i = from; i <= to; i++) {
    const x = samples[i].x - mx, y = samples[i].y - my, z = x * x + y * y
    xx += x * x; xy += x * y; yy += y * y; xz += x * z; yz += y * z; zz += z
  }
  const det = xx * yy - xy * xy
  if (det <= 1e-9 * zz * zz) return null
  const cx = (xz * yy - yz * xy) / det / 2, cy = (yz * xx - xz * xy) / det / 2
  const r = Math.sqrt(cx * cx + cy * cy + zz / n)
  let error = 0, sum = 0, sweep = 0, turned = 0
  for (let i = from; i <= to; i++) {
    const x = samples[i].x - mx - cx, y = samples[i].y - my - cy
    const off = Math.abs(Math.hypot(x, y) - r)
    error = Math.max(error, off)
    sum += off
    if (i === from) continue
    const px = samples[i - 1].x - mx - cx, py = samples[i - 1].y - my - cy
    const step = Math.atan2(px * y - py * x, px * x + py * y)
    sweep += step
    turned += Math.abs(step)
  }
  if (Math.abs(sweep) < turned * 0.9 || Math.abs(sweep) > 2 * Math.PI + 0.1) return null
  return { kind: 'arc', error, mean: sum / n, x: mx + cx, y: my + cy, r, sweep }
}

/** Measures every stretch of an outline once, so that trying another tolerance is quick. */
export function outlineFitter(points: Point[]): OutlineFitter {
  const outline = withoutRepeats(points)
  const vertices = limitVertices(outline)
  const n = vertices.length
  const lengths = vertices.map((p, i) => Math.hypot(vertices[(i + 1) % n].x - p.x, vertices[(i + 1) % n].y - p.y))
  const step = Math.max(SAMPLE_MM, lengths.reduce((a, b) => a + b, 0) / MAX_SAMPLES)
  // twice round, so that a stretch can run past the last vertex
  const samples: Point[] = []
  const at: number[] = []
  for (let k = 0; k < 2 * n; k++) {
    const a = vertices[k % n], b = vertices[(k + 1) % n]
    const parts = Math.max(1, Math.ceil(lengths[k % n] / step))
    at.push(samples.length)
    for (let i = 0; i < parts; i++) samples.push({ x: a.x + (b.x - a.x) * i / parts, y: a.y + (b.y - a.y) * i / parts })
  }
  at.push(samples.length)
  samples.push(vertices[0])

  const cache = new Map<number, Piece[]>()
  const pieces = (start: number, length: number) => {
    const key = start * (n + 1) + length
    let found = cache.get(key)
    if (!found) {
      const from = at[start], to = at[start + length]
      found = [fitLine(samples, from, to)]
      // a line crossed twice is not an arc: three edges is the least that shows a curve
      const arc = length >= 3 ? fitArc(samples, from, to) : null
      if (arc) found.push(arc)
      cache.set(key, found)
    }
    return found
  }
  return { outline, vertices, pieces }
}

interface Split { cost: number; ends: number[]; pieces: Piece[] }

/** Straight lines that draw an arc to well within the tolerance. */
function arcSteps(arc: Pick<Arc, 'r' | 'sweep'>, tolerance: number): number {
  const sagitta = Math.min(Math.max(tolerance / 2, 0.05), 0.4)
  const step = Math.min(MAX_ARC_STEP, 2 * Math.acos(Math.max(0, 1 - sagitta / arc.r)))
  return Math.max(2, Math.ceil(Math.abs(arc.sweep) / step))
}

// a long piece that fits well may have one bump past the tolerance, or a single
// speck on a traced edge would put a point in the middle of it
const isClose = (piece: Piece, tolerance: number) =>
  (piece.kind === 'line' || piece.r >= MIN_ARC_RADIUS * tolerance)
  && (piece.error <= tolerance || (piece.error <= 1.6 * tolerance && piece.mean <= 0.35 * tolerance))

/** The cheapest run of pieces once round the outline from one vertex. */
function splitFrom({ vertices, pieces }: OutlineFitter, start: number, tolerance: number): Split {
  const n = vertices.length
  const cost = new Array<number>(n + 1).fill(Infinity)
  const from = new Array<number>(n + 1).fill(0)
  const chosen = new Array<Piece | null>(n + 1).fill(null)
  cost[0] = 0
  for (let i = 0; i < n; i++) {
    // past a run of misfits, a longer stretch from here will not fit either
    let misses = 0
    for (let length = 1; i + length <= n && misses < 12; length++) {
      let fits = false
      for (const piece of pieces((start + i) % n, length)) {
        if (!isClose(piece, tolerance)) continue
        fits = true
        const total = cost[i] + (piece.kind === 'line' ? 1 : ARC_COST + arcSteps(piece, tolerance) * ARC_STEP_COST) + ERROR_COST * piece.mean / tolerance
        if (total < cost[i + length]) { cost[i + length] = total; from[i + length] = i; chosen[i + length] = piece }
      }
      misses = fits ? 0 : misses + 1
    }
  }
  const split: Split = { cost: cost[n], ends: [], pieces: [] }
  for (let i = n; i > 0; i = from[i]) {
    split.ends.unshift((start + i) % n)
    split.pieces.unshift(chosen[i]!)
  }
  return split
}

function project(piece: Piece, p: Point): Point {
  if (piece.kind === 'line') {
    const t = (p.x - piece.x) * piece.dx + (p.y - piece.y) * piece.dy
    return { x: piece.x + piece.dx * t, y: piece.y + piece.dy * t }
  }
  const x = p.x - piece.x, y = p.y - piece.y, d = Math.hypot(x, y)
  return d > 0 ? { x: piece.x + x * piece.r / d, y: piece.y + y * piece.r / d } : p
}

/** Where two pieces meet, near the traced vertex between them. */
function joint(before: Piece, after: Piece, vertex: Point): Point {
  let p = vertex
  for (let i = 0; i < 30; i++) p = project(after, project(before, p))
  const other = project(before, p)
  return { x: (p.x + other.x) / 2, y: (p.y + other.y) / 2 }
}

/** Points along an arc between its two joints, or all the way round where it is the whole outline. */
function arcPoints(arc: Arc, start: Point, end: Point | null, tolerance: number): Point[] {
  const first = Math.atan2(start.y - arc.y, start.x - arc.x)
  const way = Math.sign(arc.sweep), round = 2 * Math.PI
  let sweep = way * round
  if (end) {
    // the joints can lie well short of or past the traced points the arc was fitted to
    const between = Math.atan2(end.y - arc.y, end.x - arc.x) - first
    sweep = between + round * Math.round((arc.sweep - between) / round)
    if (sweep * way <= 0) return []
  }
  const count = arcSteps({ r: arc.r, sweep }, tolerance)
  const turn = sweep / count
  // straight lines between points on the circle would lie inside it on average
  const r = arc.r + arc.r * (1 - Math.cos(turn / 2)) * 2 / 3
  return Array.from({ length: count - 1 }, (_, i) => {
    const angle = first + turn * (i + 1)
    return { x: arc.x + r * Math.cos(angle), y: arc.y + r * Math.sin(angle) }
  })
}

function crossesItself(points: Point[]): boolean {
  const side = (a: Point, b: Point, c: Point) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)
  const n = points.length
  for (let i = 0; i < n; i++) {
    const a = points[i], b = points[(i + 1) % n]
    for (let j = i + 2; j < n; j++) {
      if ((j + 1) % n === i) continue
      const c = points[j], d = points[(j + 1) % n]
      if (side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0) return true
    }
  }
  return false
}

const strays = (points: Point[], outline: Point[], limit: number) =>
  points.some(p => distanceToOutline(p, outline) > limit)

function fitAt(fitter: OutlineFitter, tolerance: number): Point[] {
  const { outline, vertices } = fitter

  // starting halfway along a side would split it, so start again from each joint found
  let best = splitFrom(fitter, 0, tolerance)
  for (const start of best.ends) {
    const split = splitFrom(fitter, start, tolerance)
    if (split.cost < best.cost - 1e-9) best = split
  }

  const { pieces, ends } = best
  const joints = pieces.map((piece, i) => joint(piece, pieces[(i + 1) % pieces.length], vertices[ends[i]]))
  const fitted = pieces.flatMap((piece, i) => {
    const start = joints[(i + pieces.length - 1) % pieces.length]
    return piece.kind === 'arc' ? [start, ...arcPoints(piece, start, pieces.length > 1 ? joints[i] : null, tolerance)] : [start]
  })

  // checked against the whole outline: thinning a long one can flatten fine teeth
  const limit = 2 * tolerance
  const usable = fitted.length >= 3 && fitted.length <= outline.length
    && !strays(outline, fitted, limit) && !strays(fitted, outline, limit) && !crossesItself(fitted)
  return usable ? fitted : simplifyPolygon(outline, tolerance)
}

/** Few points that keep an outline within about `tolerance` mm: straight edges, corners and even curves. */
export function fitOutline(fitter: OutlineFitter, tolerance: number): Point[] {
  if (fitter.outline.length <= 3 || tolerance <= 0) return fitter.outline
  // now and then a closer fit needs no more points. taking it also stops the count
  // from rising as the tolerance does
  return [0.5, 0.7, 1]
    .map(share => fitAt(fitter, tolerance * share))
    .reduce((fewest, points) => (points.length < fewest.length ? points : fewest))
}
