import type { BinConfig, FingerHole, PlacedTool } from '@/types'
import { MAX_HEIGHT_UNITS, MIN_CUTOUT_DEPTH, calcMaxCutoutDepth } from '@/lib/binDefaults'
import { binFitMargin, getGridSizeError, requiredGridUnits } from '@/lib/constants'
import { type Suggestion, needsNoGrip, suggestGrips } from '@/lib/gripSuggestions'
import { binSpace, gripBlocked, resolveGrip } from '@/lib/grips'
import { getCutoutDefaults } from '@/lib/settings'
import { pocketFloorDepth } from '@/lib/stacking'
import { type Box, type Outline, findToolSpot, toolSpace, union } from '@/lib/toolPlacement'

/** The id of a grip or cutout that belongs to one bin only. */
export function newBinCutoutId(): string {
  return `bin-fh-${uniqueId()}`
}

export function newSlotId(): string {
  return `slot-${uniqueId()}`
}

function uniqueId(): string {
  // crypto.randomUUID exists only in secure contexts; the LAN deployment is plain HTTP.
  return typeof crypto !== 'undefined' && crypto.randomUUID
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
}

const shifted = (box: Box, { dx, dy }: { dx: number; dy: number }): Box => (
  { minX: box.minX + dx, minY: box.minY + dy, maxX: box.maxX + dx, maxY: box.maxY + dy }
)

const newGripSizes = () => ({ pinch: getCutoutDefaults('pinch'), lift: getCutoutDefaults('lift') })

const gripAt = (spot: Suggestion): FingerHole => (
  { id: newBinCutoutId(), rotation: 0, ...getCutoutDefaults(spot.shape), ...spot, bin_override: true }
)

function gridSize(box: Box, config: BinConfig): { x: number; y: number } {
  const units = (span: number) => requiredGridUnits(span, binFitMargin(config), config.half_grid_base)
  return { x: units(box.maxX - box.minX), y: units(box.maxY - box.minY) }
}

const gridArea = (config: BinConfig) => (box: Box): number => {
  const size = gridSize(box, config)
  return size.x * size.y
}

function depthsFor(tool: PlacedTool, config: BinConfig, hasShape: boolean) {
  const maxDepth = calcMaxCutoutDepth(config.height_units)
  return {
    maxDepth,
    pocketDepth: Math.min(maxDepth, Math.max(MIN_CUTOUT_DEPTH, tool.depth_override ?? config.cutout_depth)),
    restDepth: pocketFloorDepth(tool, config, hasShape),
  }
}

/** Whether a tool has nothing to grab it by: no cutouts, and not known to stand high enough. */
export function lacksGrip(tool: PlacedTool, config: BinConfig, thickness: number | null, hasShape: boolean): boolean {
  return !tool.finger_holes.some(h => !h.disabled) && !needsNoGrip({ thickness, bin: depthsFor(tool, config, hasShape) })
}

export interface ToolFacts { thickness: number | null; hasShape: boolean }

interface GripRoom {
  tools: PlacedTool[]
  // the grid the tools then need, for a bin that sizes itself
  size: { x: number; y: number } | null
}

// gives each named tool a grip where it lies, or null if one of them has no spot
function gripsInPlace(
  ids: Set<string>, placed: PlacedTool[], config: BinConfig, autoSize: boolean, factsOf: (tool: PlacedTool) => ToolFacts, mayGrow: boolean, slots: Box[],
): GripRoom | null {
  const spaceOf = (tools: PlacedTool[]) => [...tools.map(toolSpace), ...slots].reduce(union)
  const sizeOf = (tools: PlacedTool[]) => gridSize(spaceOf(tools), config)
  let tools = placed
  for (const tool of placed.filter(t => ids.has(t.id))) {
    const { thickness, hasShape } = factsOf(tool)
    const now = sizeOf(tools)
    const next = suggestGrips({
      points: tool.points, existing: [], outlines: tools.map(t => t.points), thickness, sizes: newGripSizes(),
      bin: {
        ...depthsFor(tool, config, hasShape),
        ...(autoSize ? { contents: spaceOf(tools), cellsFor: gridArea(config) } : { space: binSpace(config) }),
      },
    })
      .map(spot => tools.map(t => (t.id === tool.id ? { ...t, finger_holes: [...t.finger_holes, gripAt(spot)] } : t)))
      .find(option => {
        if (!autoSize) return true
        const size = sizeOf(option)
        return mayGrow ? getGridSizeError(size.x, size.y) === null : size.x <= now.x && size.y <= now.y
      })
    if (!next) return null
    tools = next
  }
  return { tools, size: autoSize ? sizeOf(tools) : null }
}

/**
 * How these tools could get grips: as the bin is, or else with more grid or one
 * more unit of height. A bin can come to have room after a tool went in.
 */
export function waysToMakeRoom(
  ids: Set<string>, placed: PlacedTool[], config: BinConfig, autoSize: boolean, factsOf: (tool: PlacedTool) => ToolFacts,
  // the boxes of the bin's finger slots, which take up room as well
  slots: Box[] = [],
): { here: GripRoom | null; wider: GripRoom | null; taller: GripRoom | null } {
  const here = gripsInPlace(ids, placed, config, autoSize, factsOf, false, slots)
  if (here) return { here, wider: null, taller: null }
  return {
    here,
    wider: autoSize ? gripsInPlace(ids, placed, config, true, factsOf, true, slots) : null,
    taller: config.height_units < MAX_HEIGHT_UNITS
      ? gripsInPlace(ids, placed, { ...config, height_units: config.height_units + 1 }, autoSize, factsOf, false, slots) : null,
  }
}

/**
 * A tool about to go in a bin, with a grip if it brings no cutouts of its own and
 * one fits without a bigger bin. Matches add_starting_grips in
 * backend/app/services/grip_suggestions.py, which does this for a bin made at once.
 */
export function withStartingGrip(
  tool: PlacedTool, placed: Outline[], config: BinConfig, autoSize: boolean, thickness: number | null, hasShape: boolean,
): PlacedTool {
  if (tool.finger_holes.length > 0) return tool
  const sizeWith = (candidate: PlacedTool) => {
    const spot = findToolSpot(candidate, placed, config, true)!
    return gridSize(placed.map(toolSpace).reduce(union, shifted(toolSpace(candidate), spot)), config)
  }
  const fits = (candidate: PlacedTool): boolean => {
    if (autoSize) {
      // not just as many cells: an 8x1 bin is no swap for a 4x2
      const now = sizeWith(candidate), before = sizeWith(tool)
      return now.x <= before.x && now.y <= before.y
    }
    const spot = findToolSpot(candidate, placed, config, false)
    if (!spot) return false
    const move = <T extends { x: number; y: number }>(p: T) => ({ ...p, x: p.x + spot.dx, y: p.y + spot.dy })
    const points = tool.points.map(move)
    const grip = resolveGrip(move(candidate.finger_holes[0]), points)!
    return !gripBlocked(grip, binSpace(config), [points, ...placed.map(t => t.points)])
  }

  const spots = suggestGrips({
    points: tool.points, existing: [], outlines: [tool.points], thickness, sizes: newGripSizes(),
    bin: { ...depthsFor(tool, config, hasShape), contents: toolSpace(tool), cellsFor: gridArea(config) },
  })
  for (const spot of spots) {
    const candidate = { ...tool, finger_holes: [gripAt(spot)] }
    if (fits(candidate)) return candidate
  }
  return tool
}
