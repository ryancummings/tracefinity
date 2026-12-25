import type { BinConfig, BinStickOut, BinSummary, PlacedTool, Point, ProjectBinPlacement, TextLabel } from '@/types'
import { calcMaxCutoutDepth, GF_HEIGHT_UNIT, MIN_CUTOUT_DEPTH } from '@/lib/binDefaults'
import { pointInPolygon } from '@/lib/geometry'
import { binFootprint, findFreeSpot, nextRotation, normalizeRotation, placementRect, type UnitRect } from '@/lib/drawerLayout'

// checked against generated models in backend/tests/test_stacking.py
export const LIP_HEIGHT = 4.4
/** A bin settles this far into a raised lip; without Raise Lip it stands on the top face. */
const RAISED_LIP_SETTLE = 0.35
/** Room to leave above a tool, so a high spot or a thick first layer does not touch. */
export const TOOL_GAP_MM = 1
export const MAX_RIM_UNITS = 10
export const TOOL_THICKNESS_MAX = 300
export const DRAWER_HEIGHT_MIN = 10
export const DRAWER_HEIGHT_MAX = 1000
export const DEFAULT_DRAWER_HEIGHT = 75
const EPSILON = 0.005

type BinHeights = Pick<BinSummary, 'height_units' | 'stacking_lip' | 'rim_units'>

const round = (mm: number) => Math.round(mm * 100) / 100

export function formatMm(mm: number): string {
  return `${Number(mm.toFixed(1))} mm`
}

const rimOf = (bin: BinHeights) => (bin.stacking_lip ? bin.rim_units : 0)

/** From the bottom of the feet to the top of the lip. */
export function outerHeight(bin: BinHeights): number {
  return round((bin.height_units + rimOf(bin)) * GF_HEIGHT_UNIT + (bin.stacking_lip ? LIP_HEIGHT : 0))
}

/** What a bin adds under the one standing on it. */
export function stackedHeight(bin: BinHeights): number {
  const rim = rimOf(bin)
  return round((bin.height_units + rim) * GF_HEIGHT_UNIT - (rim > 0 ? RAISED_LIP_SETTLE : 0))
}

/** Free space between a bin's top face and the bin standing on it. */
export function roomAboveFace(bin: BinHeights): number {
  return round(stackedHeight(bin) - bin.height_units * GF_HEIGHT_UNIT)
}

/** Raise Lip units that let another bin stand clear of something sticking out this far, or null past the limit. */
export function rimUnitsToClear(stickOutMm: number): number | null {
  if (stickOutMm <= EPSILON) return 0
  const units = Math.ceil((stickOutMm + TOOL_GAP_MM + RAISED_LIP_SETTLE - EPSILON) / GF_HEIGHT_UNIT)
  return units <= MAX_RIM_UNITS ? units : null
}

/** What stands above the top face needs room; what sits flush or lower does not. */
export function clearsBinAbove(bin: BinHeights, stickOutMm: number): boolean {
  return stickOutMm <= EPSILON || stickOutMm + TOOL_GAP_MM <= roomAboveFace(bin) + EPSILON
}

/** Whether the pocket floor follows the tool's underside. Such a pocket gets no contrast insert. */
export function hasShapedFloor(tool: Pick<PlacedTool, 'depth_split' | 'shaped_floor'>, toolHasShape: boolean): boolean {
  return toolHasShape && (tool.shaped_floor ?? true) && !tool.depth_split
}

/** How deep a placed tool rests below the top face, on top of any insert. */
export function pocketFloorDepth(tool: Pick<PlacedTool, 'depth_override' | 'depth_split' | 'shaped_floor'>, config: BinConfig, toolHasShape = false): number {
  const insert = config.insert_enabled && !hasShapedFloor(tool, toolHasShape) ? config.insert_height : 0
  const cut = (depth: number) => Math.min(calcMaxCutoutDepth(config.height_units), Math.max(MIN_CUTOUT_DEPTH, depth + insert))
  const depth = cut(tool.depth_override ?? config.cutout_depth)
  return (tool.depth_split ? Math.max(depth, cut(tool.depth_split.depth)) : depth) - insert
}

export interface BinContents {
  stickOut: BinStickOut | null
  toolsWithoutHeight: string[]
}

/** What stands highest in a bin being edited. The server works out the same for saved bins. */
export function binContents(
  tools: PlacedTool[],
  labels: TextLabel[],
  config: BinConfig,
  thickness: Map<string, number>,
  // library tools with a 3D model or side profile
  shapedTools: Set<string> = new Set(),
): BinContents {
  const parts: BinStickOut[] = []
  const toolsWithoutHeight: string[] = []
  for (const tool of tools) {
    const height = thickness.get(tool.tool_id)
    if (height === undefined) toolsWithoutHeight.push(tool.name)
    else parts.push({ name: tool.name, mm: round(height - pocketFloorDepth(tool, config, shapedTools.has(tool.tool_id))), is_label: false })
  }
  for (const label of labels) {
    if (!label.emboss || !label.text.trim()) continue
    const inside = (outline: Point[]) => pointInPolygon({ x: label.x, y: label.y }, outline)
    // an opening in the outline is an island at the height of the top face
    if (tools.some(tool => inside(tool.points) && !tool.interior_rings.some(inside))) continue
    parts.push({ name: label.text.trim(), mm: label.depth, is_label: true })
  }
  return {
    stickOut: parts.length ? parts.reduce((a, b) => (b.mm > a.mm ? b : a)) : null,
    toolsWithoutHeight,
  }
}

export interface Stack {
  /** The placement on the drawer floor. */
  id: string
  /** From the bottom up. */
  placements: ProjectBinPlacement[]
}

/** Placements grouped into stacks. One whose support is missing stands on the floor. */
export function buildStacks(placements: ProjectBinPlacement[]): Stack[] {
  const ids = new Set(placements.map(p => p.id))
  const above = new Map(placements.filter(p => p.on).map(p => [p.on, p]))
  return placements.filter(p => !p.on || !ids.has(p.on)).map(floor => {
    const stack = [floor]
    for (let next = above.get(floor.id); next && !stack.includes(next); next = above.get(next.id)) stack.push(next)
    return { id: floor.id, placements: stack }
  })
}

export function stackOf(stacks: Stack[], placementId: string | null): Stack | null {
  return stacks.find(stack => stack.placements.some(p => p.id === placementId)) ?? null
}

/** Chain the placements in this order, all standing where the first one stands. */
export function linkStack(placements: ProjectBinPlacement[]): ProjectBinPlacement[] {
  return placements.map((p, i) => ({
    ...p, x: placements[0].x, y: placements[0].y, on: i === 0 ? null : placements[i - 1].id,
  }))
}

/** Swap in new versions of whole stacks, keeping the order of everything else. */
export function replaceStacks(placements: ProjectBinPlacement[], updated: ProjectBinPlacement[][]): ProjectBinPlacement[] {
  const changed = new Map(updated.flat().map(p => [p.id, p]))
  return placements.map(p => changed.get(p.id) ?? p)
}

/** Take placements out; the bins above them come down. */
export function removePlacements(placements: ProjectBinPlacement[], gone: Set<string>): ProjectBinPlacement[] {
  return buildStacks(placements).flatMap(stack => {
    const left = stack.placements.filter(p => !gone.has(p.id))
    return left.length === stack.placements.length ? left : linkStack(left)
  })
}

/** The turn that gives a bin the same footprint as the stack, or null when it has another size. */
export function rotationToMatch(
  bin: Pick<BinSummary, 'grid_x' | 'grid_y'>,
  footprint: { w: number; h: number },
  preferred = 0,
): number | null {
  const first = normalizeRotation(preferred)
  for (const rotation of [first, nextRotation(first)]) {
    const { w, h } = binFootprint(bin, rotation)
    if (w === footprint.w && h === footprint.h) return rotation
  }
  return null
}

export type StackProblem =
  | { kind: 'too-tall'; overMm: number; byTool: string | null }
  | { kind: 'hits-above'; placementId: string; binId: string; name: string; isLabel: boolean; stickOutMm: number; roomMm: number; raiseTo: number | null }
  | { kind: 'no-lip'; placementId: string }
  | { kind: 'size'; placementId: string }

export interface StackLevel {
  placement: ProjectBinPlacement
  bin: BinSummary
  /** Height of the bin's feet above the drawer floor. */
  z: number
  /** Top of the lip. */
  top: number
  /** Top of the tallest tool, when it stands above the top face. */
  toolTop: number | null
}

export interface StackMeasure {
  levels: StackLevel[]
  /** Highest point, bins and known tools. */
  height: number
  problems: StackProblem[]
  toolsWithoutHeight: string[]
}

/** Heights in a stack, and what stops it fitting. `limitMm` is null when the plan has no height limit. */
export function measureStack(
  stack: Stack,
  bins: Map<string, BinSummary>,
  limitMm: number | null,
  baseMm: number,
): StackMeasure {
  const levels: StackLevel[] = []
  let z = baseMm
  for (const placement of stack.placements) {
    const bin = bins.get(placement.bin_id)
    if (!bin) continue
    const stickOut = bin.stick_out && bin.stick_out.mm > 0 ? bin.stick_out.mm : null
    levels.push({
      placement, bin, z,
      top: round(z + outerHeight(bin)),
      toolTop: stickOut === null ? null : round(z + bin.height_units * GF_HEIGHT_UNIT + stickOut),
    })
    z = round(z + stackedHeight(bin))
  }

  const problems: StackProblem[] = []
  levels.slice(0, -1).forEach(({ placement, bin }, i) => {
    const upper = levels[i + 1]
    if (bin.stick_out && !clearsBinAbove(bin, bin.stick_out.mm)) {
      problems.push({
        kind: 'hits-above', placementId: placement.id, binId: bin.id,
        name: bin.stick_out.name, isLabel: bin.stick_out.is_label,
        stickOutMm: bin.stick_out.mm, roomMm: roomAboveFace(bin), raiseTo: rimUnitsToClear(bin.stick_out.mm),
      })
    }
    if (!bin.stacking_lip) problems.push({ kind: 'no-lip', placementId: placement.id })
    if (rotationToMatch(upper.bin, binFootprint(bin, placement.rotation), upper.placement.rotation) !== upper.placement.rotation) {
      problems.push({ kind: 'size', placementId: upper.placement.id })
    }
  })

  const height = Math.max(baseMm, ...levels.flatMap(level => [level.top, level.toolTop ?? 0]))
  if (limitMm !== null) {
    const last = levels.at(-1)
    const binOver = Math.max(0, ...levels.map(level => level.top - limitMm))
    const toolOver = last?.toolTop ? last.toolTop + TOOL_GAP_MM - limitMm : 0
    const over = round(Math.max(binOver, toolOver))
    if (over > EPSILON) {
      problems.unshift({ kind: 'too-tall', overMm: over, byTool: toolOver > binOver ? last!.bin.stick_out!.name : null })
    }
  }

  return { levels, height, problems, toolsWithoutHeight: [...new Set(levels.flatMap(l => l.bin.tools_without_height))] }
}

/** Tallest plain bin, in units, that still fits on top; 0 when none does. */
export function unitsLeftOnTop(measure: StackMeasure, limitMm: number): number {
  const last = measure.levels.at(-1)
  if (!last) return 0
  return Math.max(0, Math.floor((limitMm - last.z - stackedHeight(last.bin) - LIP_HEIGHT + EPSILON) / GF_HEIGHT_UNIT))
}

/** Bins with the stack's footprint, each with whether it still fits under the limit. */
export function binsForTop(
  stack: Stack,
  bins: BinSummary[],
  limitMm: number | null,
  baseMm: number,
): { bin: BinSummary; rotation: number; fits: boolean }[] {
  const byId = new Map(bins.map(bin => [bin.id, bin]))
  const floor = stack.placements[0]
  const floorBin = byId.get(floor.bin_id)
  if (!floorBin) return []
  const footprint = binFootprint(floorBin, floor.rotation)
  return bins.flatMap(bin => {
    const rotation = rotationToMatch(bin, footprint, floor.rotation)
    if (rotation === null) return []
    const added = { id: 'new', bin_id: bin.id, x: floor.x, y: floor.y, rotation, color: null, on: null }
    const { problems } = measureStack({ id: stack.id, placements: [...stack.placements, added] }, byId, limitMm, baseMm)
    return [{ bin, rotation, fits: !problems.some(p => p.kind === 'too-tall') }]
  })
}

/** Floor space taken by the stacks, for finding a free spot. */
export function floorRects(stacks: Stack[], bins: Map<string, BinSummary>, exceptId?: string): UnitRect[] {
  return stacks.flatMap(stack => {
    const bin = bins.get(stack.placements[0].bin_id)
    return bin && stack.id !== exceptId ? [placementRect(stack.placements[0], bin)] : []
  })
}

/** A copy of the whole stack with new ids, in the first free spot. */
export function copyStack(
  stack: Stack,
  stacks: Stack[],
  bins: Map<string, BinSummary>,
  drawerX: number,
  drawerY: number,
  newId: () => string,
): ProjectBinPlacement[] {
  const floor = stack.placements[0]
  const bin = bins.get(floor.bin_id)
  const spot = bin && findFreeSpot(bin, floorRects(stacks, bins), drawerX, drawerY, { rotation: floor.rotation })
  const copies = stack.placements.map(p => ({ ...p, id: newId() }))
  return linkStack(spot ? turnStack(copies, spot.rotation).map(p => ({ ...p, x: spot.x, y: spot.y })) : copies)
}

/** Turn the whole stack so its lowest bin has this rotation. */
export function turnStack(placements: ProjectBinPlacement[], rotation: number): ProjectBinPlacement[] {
  const turn = rotation - placements[0].rotation
  return placements.map(p => ({ ...p, rotation: normalizeRotation((p.rotation + turn + 360) % 360) }))
}
