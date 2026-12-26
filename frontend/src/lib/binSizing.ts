import type { BinConfig, FingerHole, PlacedTool } from '@/types'
import { GRID_UNIT } from '@/lib/constants'
import { cutoutFootprint, isRectangularCutout } from '@/lib/cutouts'
import { isGrip } from '@/lib/grips'

// Match the stacking-lip inset used by the backend's interior clipping rect.
const STACKING_LIP_INSET_MM = 2.6

export function toolsOutsidePrintableArea(
  tools: PlacedTool[],
  config: Pick<BinConfig, 'grid_x' | 'grid_y' | 'wall_thickness' | 'cutout_clearance' | 'stacking_lip'>,
): Set<string> {
  const inset = 0.25 + Math.max(config.wall_thickness, config.stacking_lip ? STACKING_LIP_INSET_MM : 0) + config.cutout_clearance
  const maxX = config.grid_x * GRID_UNIT - inset
  const maxY = config.grid_y * GRID_UNIT - inset
  return new Set(tools.filter(tool =>
    tool.points.some(point => point.x < inset || point.x > maxX || point.y < inset || point.y > maxY)
  ).map(tool => tool.id))
}

// Outer shell in stl_generator_manifold.py: 0.25mm inside the grid on each side,
// with corners of radius GF_CORNER_R.
const SHELL_INSET_MM = 0.25
const SHELL_CORNER_RADIUS_MM = 3.75

/**
 * Material left between a cutout's opening and the outside of the bin, in mm.
 * Zero or less means the cutout breaks through. Unlike tool pockets, cutouts
 * are not clipped to the bin interior.
 */
export function wallLeftByCutout(
  hole: FingerHole,
  config: Pick<BinConfig, 'grid_x' | 'grid_y' | 'cutout_chamfer'>,
): number {
  const halfW = config.grid_x * GRID_UNIT / 2
  const halfH = config.grid_y * GRID_UNIT / 2
  const inside = (x: number, y: number) => {
    const qx = Math.abs(x - halfW) - (halfW - SHELL_INSET_MM - SHELL_CORNER_RADIUS_MM)
    const qy = Math.abs(y - halfH) - (halfH - SHELL_INSET_MM - SHELL_CORNER_RADIUS_MM)
    return SHELL_CORNER_RADIUS_MM - Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) - Math.min(Math.max(qx, qy), 0)
  }
  // the shell is convex, so a rectangle comes closest to it at a corner
  const gap = hole.shape === 'square' || isRectangularCutout(hole.shape)
    ? Math.min(...cutoutFootprint(hole, 1).map(p => inside(p.x, p.y)))
    : inside(hole.x, hole.y) - hole.radius
  return gap - config.cutout_chamfer
}

/** Why each cutout that cuts into the bin wall needs attention, by tool id then cutout id. */
export function cutoutWallWarnings(
  tools: PlacedTool[],
  config: Pick<BinConfig, 'grid_x' | 'grid_y' | 'cutout_chamfer' | 'wall_thickness'>,
): Map<string, Map<string, string>> {
  const warnings = new Map<string, Map<string, string>>()
  for (const tool of tools) {
    const reasons = new Map<string, string>()
    for (const hole of tool.finger_holes) {
      // grips stop at the wall; lib/grips.ts says whether a finger still fits
      if (hole.disabled || isGrip(hole.shape)) continue
      const left = wallLeftByCutout(hole, config)
      if (left >= config.wall_thickness - 0.005) continue
      reasons.set(hole.id, left < 0.05
        ? 'This cutout breaks through the bin wall.'
        : `This cutout leaves ${left.toFixed(1)} mm of the ${config.wall_thickness.toFixed(1)} mm bin wall.`)
    }
    if (reasons.size > 0) warnings.set(tool.id, reasons)
  }
  return warnings
}
