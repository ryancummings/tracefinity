import type { BinConfig, FingerHole, PlacedTool, Point } from '@/types'
import { GRID_UNIT, binFitMargin, gridCellCount, requiredGridUnits } from '@/lib/constants'
import { isGrip, resolveGrip } from '@/lib/grips'

export type Outline = Pick<PlacedTool, 'points' | 'finger_holes'>
type PlacementConfig = Pick<
  BinConfig,
  'grid_x' | 'grid_y' | 'half_grid_base' | 'wall_thickness' | 'stacking_lip' | 'cutout_clearance' | 'cutout_chamfer'
>

export interface Box { minX: number; minY: number; maxX: number; maxY: number }

const EPSILON = 1e-6

export function boxOf(points: Point[]): Box {
  const box = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity }
  for (const p of points) {
    box.minX = Math.min(box.minX, p.x)
    box.minY = Math.min(box.minY, p.y)
    box.maxX = Math.max(box.maxX, p.x)
    box.maxY = Math.max(box.maxY, p.y)
  }
  return box
}

/** A box as something other tools keep clear of. */
export function boxOutline({ minX, minY, maxX, maxY }: Box): Outline {
  return { points: [{ x: minX, y: minY }, { x: maxX, y: minY }, { x: maxX, y: maxY }, { x: minX, y: maxY }], finger_holes: [] }
}

export function union(a: Box, b: Box): Box {
  return {
    minX: Math.min(a.minX, b.minX),
    minY: Math.min(a.minY, b.minY),
    maxX: Math.max(a.maxX, b.maxX),
    maxY: Math.max(a.maxY, b.maxY),
  }
}

function holeBox(hole: FingerHole): Box {
  const rectangular = hole.shape === 'rectangle' || hole.shape === 'filleted_rectangle'
  const w = rectangular ? hole.width ?? hole.radius * 2 : hole.radius * 2
  const h = rectangular ? hole.height ?? hole.radius * 2 : hole.radius * 2
  const turned = rectangular || hole.shape === 'square'
  const angle = turned ? ((hole.rotation ?? 0) * Math.PI) / 180 : 0
  const cos = Math.abs(Math.cos(angle)), sin = Math.abs(Math.sin(angle))
  const halfW = (w * cos + h * sin) / 2
  const halfH = (w * sin + h * cos) / 2
  return { minX: hole.x - halfW, minY: hole.y - halfH, maxX: hole.x + halfW, maxY: hole.y + halfH }
}

/**
 * What an auto-sized bin makes room for: the outline and its grips. Plain cutouts
 * are left out, or bins made before grips would change size.
 * Matches space_box in backend/app/services/tool_layout.py.
 */
export function toolSpace(tool: Outline): Box {
  return tool.finger_holes
    .flatMap(h => (h.disabled ? [] : resolveGrip(h, tool.points)?.pads ?? []))
    .map(boxOf)
    .reduce(union, boxOf(tool.points))
}

/** Everything a tool cuts: its outline and any finger cutouts reaching past it. */
export function toolFootprint(tool: Outline): Box {
  return tool.finger_holes.filter(h => !h.disabled && !isGrip(h.shape)).map(holeBox).reduce(union, toolSpace(tool))
}

/** Outline spacing that leaves one wall between two finished pockets. */
export function pocketSpacing(config: Pick<BinConfig, 'wall_thickness' | 'cutout_clearance' | 'cutout_chamfer'>): number {
  return 2 * (config.cutout_clearance + config.cutout_chamfer) + config.wall_thickness
}

/**
 * How far to move a new tool so its pocket clears the ones already in the bin,
 * or null when a fixed-size bin has no room. Tools are treated as their
 * bounding boxes and are not turned.
 *
 * An auto-sized bin takes the spot that needs the fewest grid cells. A
 * fixed-size one takes the spot that keeps the tools closest together.
 */
export function findToolSpot(
  tool: Outline,
  placed: Outline[],
  config: PlacementConfig,
  autoSize: boolean,
): { dx: number; dy: number } | null {
  const spot = spotFor(toolSpace(tool), tool, placed, config, autoSize)
  if (autoSize || !tool.finger_holes.some(h => isGrip(h.shape))) return spot
  // in a fixed-size bin a tool still goes in when only its grips are short of room
  const inset = binFitMargin(config) / 2
  const space = toolSpace(tool)
  const fits = spot && space.minX + spot.dx >= inset - EPSILON && space.minY + spot.dy >= inset - EPSILON
    && space.maxX + spot.dx <= config.grid_x * GRID_UNIT - inset + EPSILON
    && space.maxY + spot.dy <= config.grid_y * GRID_UNIT - inset + EPSILON
  return fits ? spot : spotFor(boxOf(tool.points), tool, placed, config, false)
}

// `outline` is the part of the tool that has to stay within the walls
function spotFor(
  outline: Box,
  tool: Outline,
  placed: Outline[],
  config: PlacementConfig,
  autoSize: boolean,
): { dx: number; dy: number } | null {
  const binW = config.grid_x * GRID_UNIT, binH = config.grid_y * GRID_UNIT
  const centred = {
    dx: binW / 2 - (outline.minX + outline.maxX) / 2,
    dy: binH / 2 - (outline.minY + outline.maxY) / 2,
  }
  if (placed.length === 0) return centred

  const foot = toolFootprint(tool)
  const others = placed.map(toolFootprint)
  const placedOutlines = placed.map(toolSpace).reduce(union)
  const spacing = pocketSpacing(config)
  const margin = binFitMargin(config)
  const inset = margin / 2

  // a best spot always touches a neighbour, lines up with one, or sits centred
  const dxs = [centred.dx], dys = [centred.dy]
  for (const o of others) {
    dxs.push(
      o.minX - foot.minX, o.maxX - foot.maxX, (o.minX + o.maxX - foot.minX - foot.maxX) / 2,
      o.maxX + spacing - foot.minX, o.minX - spacing - foot.maxX,
    )
    dys.push(
      o.minY - foot.minY, o.maxY - foot.maxY, (o.minY + o.maxY - foot.minY - foot.maxY) / 2,
      o.maxY + spacing - foot.minY, o.minY - spacing - foot.maxY,
    )
  }
  if (!autoSize) {
    dxs.push(inset - outline.minX, binW - inset - outline.maxX)
    dys.push(inset - outline.minY, binH - inset - outline.maxY)
  }

  let best: { dx: number; dy: number } | null = null
  let bestCost: number[] = []
  for (const dx of dxs) {
    for (const dy of dys) {
      if (!autoSize && (
        outline.minX + dx < inset - EPSILON || outline.maxX + dx > binW - inset + EPSILON
        || outline.minY + dy < inset - EPSILON || outline.maxY + dy > binH - inset + EPSILON
      )) continue
      const clash = others.some(o =>
        foot.minX + dx < o.maxX + spacing - EPSILON && foot.maxX + dx > o.minX - spacing + EPSILON
        && foot.minY + dy < o.maxY + spacing - EPSILON && foot.maxY + dy > o.minY - spacing + EPSILON
      )
      if (clash) continue

      const all = union(placedOutlines, {
        minX: outline.minX + dx, minY: outline.minY + dy, maxX: outline.maxX + dx, maxY: outline.maxY + dy,
      })
      const w = all.maxX - all.minX, h = all.maxY - all.minY
      const cost = [
        w + h,
        Math.hypot((all.minX + all.maxX - binW) / 2, (all.minY + all.maxY - binH) / 2),
        Math.hypot(dx - centred.dx, dy - centred.dy),
      ]
      if (autoSize) {
        const unitsX = requiredGridUnits(w, margin, config.half_grid_base)
        const unitsY = requiredGridUnits(h, margin, config.half_grid_base)
        cost.unshift(gridCellCount(unitsX, unitsY), unitsX * unitsY)
      }
      if (!best || isLower(cost, bestCost)) {
        best = { dx, dy }
        bestCost = cost
      }
    }
  }
  return best
}

function isLower(a: number[], b: number[]): boolean {
  for (let i = 0; i < a.length; i++) {
    if (Math.abs(a[i] - b[i]) > EPSILON) return a[i] < b[i]
  }
  return false
}
