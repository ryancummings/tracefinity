"""Starting positions for several tools placed in a new bin at once."""

import math

from app.constants import GF_GRID, MAX_BIN_GRID_CELLS, MAX_BIN_GRID_UNITS
from app.models.schemas import BinConfig, FingerHole, PlacedTool, Point
from app.services.grips import is_grip, tool_grips
from app.services.stl_generator_manifold import bin_interior_inset

Box = tuple[float, float, float, float]


def _hole_box(hole: FingerHole) -> Box:
    w = h = hole.radius * 2
    angle = 0.0
    if hole.shape in ("rectangle", "filleted_rectangle"):
        w, h = hole.width or w, hole.height or h
    if hole.shape in ("square", "rectangle", "filleted_rectangle"):
        angle = math.radians(hole.rotation)
    cos, sin = abs(math.cos(angle)), abs(math.sin(angle))
    half_w, half_h = (w * cos + h * sin) / 2, (w * sin + h * cos) / 2
    return hole.x - half_w, hole.y - half_h, hole.x + half_w, hole.y + half_h


def bounds(boxes: list[Box]) -> Box:
    return (
        min(b[0] for b in boxes), min(b[1] for b in boxes),
        max(b[2] for b in boxes), max(b[3] for b in boxes),
    )


def outline_box(points: list[Point]) -> Box:
    return bounds([(p.x, p.y, p.x, p.y) for p in points])


def space_box(points: list[Point], finger_holes: list[FingerHole]) -> Box:
    """what an auto-sized bin makes room for: the outline and its grips. Plain
    cutouts are left out, or bins made before grips would change size.
    matches toolSpace in frontend/src/lib/toolPlacement.ts"""
    pads = [xy for g in tool_grips(points, finger_holes) for pad in g.pads for xy in pad]
    return bounds([outline_box(points), *((x, y, x, y) for x, y in pads)])


def footprint(points: list[Point], finger_holes: list[FingerHole]) -> Box:
    """everything a tool cuts, including finger cutouts reaching past its outline"""
    holes = [_hole_box(h) for h in finger_holes if not h.disabled and not is_grip(h.shape)]
    return bounds([space_box(points, finger_holes), *holes])


def pocket_spacing(config: BinConfig) -> float:
    """outline spacing that leaves one wall between two finished pockets.
    matches pocketSpacing in frontend/src/lib/toolPlacement.ts"""
    return 2 * (config.cutout_clearance + config.cutout_chamfer) + config.wall_thickness


def grid_units(span: float, margin: float, half_grid: bool) -> float:
    """grid units needed for a span: halves when half-grid is on, else whole"""
    step = 0.5 if half_grid else 1.0
    return max(1.0, math.ceil((span + margin) / (GF_GRID * step)) * step)


def _rows(boxes: list[Box], order: list[int], width: float, spacing: float) -> list[tuple[float, float]]:
    """fill rows left to right, starting a new one when a tool passes width"""
    offsets = [(0.0, 0.0)] * len(boxes)
    x = y = row_height = 0.0
    for i in order:
        x0, y0, x1, y1 = boxes[i]
        if x > 0 and x + x1 - x0 > width + 1e-6:
            x, y = 0.0, y + row_height + spacing
            row_height = 0.0
        offsets[i] = (x - x0, y - y0)
        x += x1 - x0 + spacing
        row_height = max(row_height, y1 - y0)
    return offsets


def spread_tools(
    outlines: list[Box], footprints: list[Box], spacing: float, margin: float, half_grid: bool,
) -> list[tuple[float, float]]:
    """offset for each tool so no two pockets overlap, picking the row width
    that needs the fewest grid cells. tools are not turned."""
    if len(outlines) < 2:
        return [(0.0, 0.0)] * len(outlines)
    order = sorted(range(len(footprints)), key=lambda i: footprints[i][1] - footprints[i][3])
    step = 0.5 if half_grid else 1.0

    def cost(offsets: list[tuple[float, float]]) -> tuple[bool, float, float, float]:
        x0, y0, x1, y1 = bounds([
            (b[0] + dx, b[1] + dy, b[2] + dx, b[3] + dy)
            for b, (dx, dy) in zip(outlines, offsets, strict=True)
        ])
        gx, gy = grid_units(x1 - x0, margin, half_grid), grid_units(y1 - y0, margin, half_grid)
        cells = math.ceil(gx) * math.ceil(gy)
        too_big = max(gx, gy) > MAX_BIN_GRID_UNITS or cells > MAX_BIN_GRID_CELLS
        return too_big, cells, gx * gy, x1 - x0 + y1 - y0

    widths = [GF_GRID * step * n - margin for n in range(1, int(MAX_BIN_GRID_UNITS / step) + 1)]
    return min((_rows(footprints, order, w, spacing) for w in widths), key=cost)


def fit_margin(config: BinConfig) -> float:
    """what a bin needs beyond its tools' outlines, both sides together.
    matches binFitMargin in the frontend"""
    return 2 * config.cutout_clearance + 2 * bin_interior_inset(config.wall_thickness, config.stacking_lip) + 0.5


def spread_placed(tools: list[PlacedTool], config: BinConfig) -> list[tuple[float, float]]:
    return spread_tools(
        [space_box(pt.points, pt.finger_holes) for pt in tools],
        [footprint(pt.points, pt.finger_holes) for pt in tools],
        pocket_spacing(config), fit_margin(config), config.half_grid_base,
    )


def grid_size(box: Box, config: BinConfig) -> tuple[float, float]:
    margin = fit_margin(config)
    return (
        grid_units(box[2] - box[0], margin, config.half_grid_base),
        grid_units(box[3] - box[1], margin, config.half_grid_base),
    )
