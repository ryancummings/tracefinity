import type { DepthSplit, PlacedTool, Point } from '@/types'

/** Line across a pocket. The second depth applies where x*nx + y*ny > offset, in mm. */
export interface DepthDivider {
  nx: number
  ny: number
  offset: number
  // the outline's extent along the normal, for turning a dragged offset into a position
  low: number
  high: number
}

type SplitTool = Pick<PlacedTool, 'points' | 'rotation'>

function extent(points: Point[], nx: number, ny: number): [number, number] {
  const along = points.map(p => p.x * nx + p.y * ny)
  return [Math.min(...along), Math.max(...along)]
}

// mirrors DepthDivider.from_split in backend polygon_scaler.py; keep in lockstep
export function depthDivider(split: DepthSplit, tool: SplitTool): DepthDivider {
  const angle = (split.angle + tool.rotation) * Math.PI / 180
  const nx = Math.cos(angle), ny = Math.sin(angle)
  const [low, high] = extent(tool.points, nx, ny)
  return { nx, ny, offset: low + split.position * (high - low), low, high }
}

/** Divider position for a point in the bin, kept off the very ends so both parts stay visible. */
export function positionAt(divider: DepthDivider, x: number, y: number): number {
  const span = divider.high - divider.low
  if (span <= 0) return 0.5
  return Math.min(0.98, Math.max(0.02, (x * divider.nx + y * divider.ny - divider.low) / span))
}

/** Corners of the second-depth side, large enough to cover any bin. */
export function secondDepthRegion({ nx, ny, offset }: DepthDivider, reach = 2000): Point[] {
  return [[offset, -reach], [offset, reach], [offset + reach, reach], [offset + reach, -reach]]
    .map(([along, across]) => ({ x: nx * along - ny * across, y: ny * along + nx * across }))
}

/** Ends of the divider, reaching `margin` mm past the outline's widest points. */
export function dividerEnds({ nx, ny, offset }: DepthDivider, points: Point[], margin: number): [Point, Point] {
  const [low, high] = extent(points, -ny, nx)
  const at = (across: number) => ({ x: nx * offset - ny * across, y: ny * offset + nx * across })
  return [at(low - margin), at(high + margin)]
}

/** A divider halfway along the tool's long direction, square to it. */
export function defaultDepthSplit(tool: SplitTool, depth: number): DepthSplit {
  let narrowest = Infinity
  let across = 0
  for (let degrees = 0; degrees < 180; degrees++) {
    const angle = degrees * Math.PI / 180
    const [low, high] = extent(tool.points, Math.cos(angle), Math.sin(angle))
    // the margin keeps rounding from picking a neighbouring angle on a tie
    if (high - low < narrowest - 1e-6) { narrowest = high - low; across = degrees }
  }
  return { angle: normaliseAngle(across - 90 - tool.rotation), position: 0.5, depth }
}

/** Move the second depth to the other side, leaving the divider where it is. */
export function swapSplitSides(split: DepthSplit): DepthSplit {
  return { ...split, angle: normaliseAngle(split.angle + 180), position: 1 - split.position }
}

/** An angle in (-180, 180], rounded to hide floating-point noise in the input field. */
export function normaliseAngle(degrees: number): number {
  const wrapped = ((degrees % 360) + 360) % 360
  const rounded = Math.round((wrapped > 180 ? wrapped - 360 : wrapped) * 100) / 100
  return rounded === 0 ? 0 : rounded
}
