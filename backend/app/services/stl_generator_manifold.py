"""manifold3d STL generator - full replacement for build123d/OCCT.

10-100x faster on boolean operations. Uses PIL+cv2 for text labels.
"""
import logging
import math
import os
import time

import numpy as np

from app.models.schemas import GenerateRequest
from app.services.finger_slots import SlotArea, resolve_slot
from app.services.grips import CORNER_MM, LIFT_GAP_MM, MIN_PINCH_DEPTH_MM, Grip
from app.services.polygon_scaler import ScaledPolygon

logger = logging.getLogger(__name__)

from app.constants import GF_GRID

# Bump when geometry changes so saved previews and exports regenerate.
STL_GEOMETRY_VERSION = 7

GF_HALF_GRID = GF_GRID / 2  # 21mm
GF_HEIGHT_UNIT = 7.0
GF_BASE_HEIGHT = 4.75
GF_CORNER_R = 3.75     # 4.0 - 0.25 inset

# base layer heights (bottom to top)
BASE_H_BOT = 0.8
BASE_H_MID = 1.8
BASE_H_TOP = 2.15      # = GF_BASE_HEIGHT - BASE_H_BOT - BASE_H_MID

# stacking lip dimensions (d0..d4 from gridfinity spec)
LIP_D0 = 1.9
LIP_D1 = 1.8
LIP_D2 = 0.7
LIP_D3 = 1.2
LIP_D4 = LIP_D0 + LIP_D2  # 2.6

MAGNET_DIAMETER = 6.0
MAGNET_DEPTH = 2.4
MAGNET_INSET = 4.8     # from cell corner to magnet centre

CIRCLE_SEGS = 48        # profile corner resolution (2D)
ROUND_SEGS = 128        # sphere/cylinder resolution (3D cutters)
# fit-test frame: stiff enough to handle, quick to print
FIT_TEST_BORDER_MM = 4.0
FIT_TEST_HEIGHT_MM = 2.0

BEVEL_SEGS = 32         # corner resolution of pocket bevels, at most 5mm in radius
BEVEL_STEP_MM = 0.25    # height between the outlines a pocket bevel passes through
# places the floor of a shaped pocket is measured at, and the closest they get
FLOOR_PLACES = 20_000
FLOOR_STEP_MM = 0.5
FLOOR_TOLERANCE_MM = 0.01  # detail dropped from a shaped floor
TEXT_DPI = 200          # pixels per inch for text rendering


# ── geometry helpers ─────────────────────────────────────────────────────────

def _rounded_rect_pts(w: float, h: float, r: float, segs: int = CIRCLE_SEGS) -> np.ndarray:
    """CCW polygon for a w×h rectangle with corner radius r, centred at origin."""
    n = max(3, segs // 4)
    cx, cy = w / 2 - r, h / 2 - r
    pts = []
    for i, (ox, oy) in enumerate([(-cx, -cy), (cx, -cy), (cx, cy), (-cx, cy)]):
        base = i * math.pi / 2 + math.pi
        for j in range(n):
            a = base + j * (math.pi / 2) / n
            pts.append((ox + r * math.cos(a), oy + r * math.sin(a)))
    return np.array(pts, dtype=np.float64)


def _sharp_rect_pts(w: float, h: float) -> np.ndarray:
    """CCW axis-aligned rectangle centred at origin (no corner radius)."""
    hw, hh = w / 2.0, h / 2.0
    return np.array([(-hw, -hh), (hw, -hh), (hw, hh), (-hw, hh)], dtype=np.float64)


def _cs(pts: np.ndarray):
    import manifold3d as mf
    return mf.CrossSection([np.asarray(pts, dtype=np.float64)])


def _signed_area(pts: np.ndarray) -> float:
    """Signed 2D polygon area; positive means CCW."""
    arr = np.asarray(pts, dtype=np.float64)
    if len(arr) < 3:
        return 0.0
    x = arr[:, 0]
    y = arr[:, 1]
    return 0.5 * float(np.dot(x, np.roll(y, -1)) - np.dot(y, np.roll(x, -1)))


def _ensure_ccw(pts: np.ndarray) -> np.ndarray:
    """Return points in CCW order for manifold3d CrossSection input."""
    arr = np.asarray(pts, dtype=np.float64)
    return arr if _signed_area(arr) >= 0 else arr[::-1].copy()


def _build_base_unit(outer_w: float, outer_h: float):
    """Solid gridfinity base unit for one grid cell, centred at (0,0), z=0..GF_BASE_HEIGHT."""
    import manifold3d as mf

    mid_w = outer_w - 2 * BASE_H_TOP
    mid_h = outer_h - 2 * BASE_H_TOP
    bot_w = mid_w - 2 * BASE_H_BOT
    bot_h = mid_h - 2 * BASE_H_BOT
    r = GF_CORNER_R

    cs_bot = _cs(_rounded_rect_pts(bot_w, bot_h, r))
    cs_mid = _cs(_rounded_rect_pts(mid_w, mid_h, r))

    # bottom taper z=0→BASE_H_BOT: bot_w→mid_w
    l0 = mf.Manifold.extrude(cs_bot, BASE_H_BOT, scale_top=(mid_w / bot_w, mid_h / bot_h))
    # straight z=BASE_H_BOT→BASE_H_BOT+BASE_H_MID
    l1 = mf.Manifold.extrude(cs_mid, BASE_H_MID).translate((0.0, 0.0, BASE_H_BOT))
    # top taper z=BASE_H_BOT+BASE_H_MID→GF_BASE_HEIGHT: mid_w→outer_w
    l2 = mf.Manifold.extrude(
        cs_mid, BASE_H_TOP, scale_top=(outer_w / mid_w, outer_h / mid_h)
    ).translate((0.0, 0.0, BASE_H_BOT + BASE_H_MID))

    return mf.Manifold.batch_boolean([l0, l1, l2], mf.OpType.Add)


def _build_stacking_lip_notch(outer_w: float, outer_h: float):
    """
    Inner notch solid to subtract from the stacking lip.
    Built in notch-local coords where z=0 is the bottom of the notch
    (= wall_top - LIP_D3 - LIP_D4 in global coords) and z=8.2 is the top of the lip.

    Width profile from bottom (z=0) to top (z=8.2):
      z=0:              outer_w  (full outer, notch base)
      z=LIP_D4:         outer_w - 2*LIP_D4  (36.3mm for 1x1)
      z=LIP_D4+LIP_D3:  same  (straight)
      z=+LIP_D2:        outer_w - 2*LIP_D0  (37.7mm, widened)
      z=+LIP_D1:        same  (straight)
      z=+LIP_D0:        outer_w  (full outer, lip top opening)
    """
    import manifold3d as mf

    r = GF_CORNER_R
    nw_inner = outer_w - 2 * (LIP_D0 + LIP_D2)   # 36.3mm
    nh_inner = outer_h - 2 * (LIP_D0 + LIP_D2)
    nw_mid = outer_w - 2 * LIP_D0                 # 37.7mm
    nh_mid = outer_h - 2 * LIP_D0

    cs_outer = _cs(_rounded_rect_pts(outer_w, outer_h, r))
    cs_inner = _cs(_rounded_rect_pts(nw_inner, nh_inner, r))
    cs_mid = _cs(_rounded_rect_pts(nw_mid, nh_mid, r))

    z = 0.0
    # l0: outer→inner (taper inward going up), height=LIP_D4
    l0 = mf.Manifold.extrude(cs_outer, LIP_D4, scale_top=(nw_inner / outer_w, nh_inner / outer_h))
    z += LIP_D4
    # l1: straight at inner, height=LIP_D3
    l1 = mf.Manifold.extrude(cs_inner, LIP_D3).translate((0.0, 0.0, z))
    z += LIP_D3
    # l2: inner→mid (taper outward), height=LIP_D2
    l2 = mf.Manifold.extrude(
        cs_inner, LIP_D2, scale_top=(nw_mid / nw_inner, nh_mid / nh_inner)
    ).translate((0.0, 0.0, z))
    z += LIP_D2
    # l3: straight at mid, height=LIP_D1
    l3 = mf.Manifold.extrude(cs_mid, LIP_D1).translate((0.0, 0.0, z))
    z += LIP_D1
    # l4: mid→outer (taper outward), height=LIP_D0
    l4 = mf.Manifold.extrude(
        cs_mid, LIP_D0, scale_top=(outer_w / nw_mid, outer_h / nh_mid)
    ).translate((0.0, 0.0, z))

    return mf.Manifold.batch_boolean([l0, l1, l2, l3, l4], mf.OpType.Add)


def _base_cell_layout(grid_units: float, cell_size: float) -> list[tuple[float, float]]:
    """cell centres and widths along one axis for the baseplate.

    for integer grid sizes every cell is cell_size wide. for fractional
    sizes (e.g. 3.5) the last cell is a half-width partial cell.
    returns list of (centre_offset, cell_width) tuples.
    """
    total = grid_units * GF_GRID
    n_cells = math.ceil(total / cell_size - 1e-9)
    cells: list[tuple[float, float]] = []
    for i in range(n_cells):
        w = min(cell_size, total - i * cell_size)
        if w < 1.0:
            break
        cx = i * cell_size + w / 2.0 - total / 2.0
        cells.append((cx, w))
    return cells


def _cell_center(ix: int, iy: int, grid_x: int, grid_y: int) -> tuple[float, float]:
    return (
        (ix - (grid_x - 1) / 2.0) * GF_GRID,
        (iy - (grid_y - 1) / 2.0) * GF_GRID,
    )


def _partial_cell_index(config: GenerateRequest, ix: int, iy: int) -> int:
    """Map backend grid coords to UI row-major partial_bins_values (row 0 = top)."""
    ui_row = math.ceil(config.grid_y) - 1 - iy
    return ui_row * math.ceil(config.grid_x) + ix


def _cell_enabled(config: GenerateRequest, ix: int, iy: int) -> bool:
    if not getattr(config, "partial_bins", False):
        return True
    values = getattr(config, "partial_bins_values", None) or []
    idx = _partial_cell_index(config, ix, iy)
    if idx >= len(values):
        return True
    return bool(values[idx])


def _all_cells_enabled(config: GenerateRequest) -> bool:
    if not getattr(config, "partial_bins", False):
        return True
    values = config.partial_bins_values or []
    expected = math.ceil(config.grid_x) * math.ceil(config.grid_y)
    if len(values) != expected:
        return True
    return all(values)


def _uses_partial_shell(config: GenerateRequest) -> bool:
    return getattr(config, "partial_bins", False) and not _all_cells_enabled(config)


def _partial_bins_connect_bases(config: GenerateRequest) -> bool:
    return getattr(config, "partial_bins_connect", False) and _uses_partial_shell(config)


def _partial_bins_retain_wall(config: GenerateRequest) -> bool:
    return getattr(config, "partial_bins_retain_wall", False) and _partial_bins_connect_bases(config)


def _cell_retains_base(config: GenerateRequest, ix: int, iy: int) -> bool:
    """Whether a grid cell still has base geometry (enabled, or connect-base disabled)."""
    return _cell_enabled(config, ix, iy) or _partial_bins_connect_bases(config)


def _exports_separated_partial_parts(config: GenerateRequest) -> bool:
    return _uses_partial_shell(config) and not _partial_bins_connect_bases(config)


def _partial_bounds(config: GenerateRequest) -> tuple[int, int, int, int]:
    grid_x = math.ceil(config.grid_x)
    grid_y = math.ceil(config.grid_y)
    enabled = [
        (ix, iy)
        for iy in range(grid_y)
        for ix in range(grid_x)
        if _cell_enabled(config, ix, iy)
    ]
    if not enabled:
        return 0, grid_x - 1, 0, grid_y - 1
    ixs = [p[0] for p in enabled]
    iys = [p[1] for p in enabled]
    return min(ixs), max(ixs), min(iys), max(iys)


def _effective_grid_span(config: GenerateRequest) -> tuple[int, int]:
    if not _uses_partial_shell(config):
        return math.ceil(config.grid_x), math.ceil(config.grid_y)
    min_ix, max_ix, min_iy, max_iy = _partial_bounds(config)
    return max_ix - min_ix + 1, max_iy - min_iy + 1


def _build_shell(config: GenerateRequest):
    """Solid bin shell: base units + wall body to wall_top_z.

    Wall body terminates at wall_top_z only. The stacking lip is built
    separately in generate_bin and added on top, matching the original
    gf.Bin + StackingLip structure so the groove is only visible above
    wall_top_z and the large top-floor face is preserved.

    When half_grid_base is enabled, uses 21mm cells for the baseplate
    instead of 42mm cells, giving finer positioning on the baseplate.
    """
    import manifold3d as mf

    grid_x, grid_y = config.grid_x, config.grid_y
    height = config.height_units * GF_HEIGHT_UNIT
    outer_w = grid_x * GF_GRID - 0.5
    outer_h = grid_y * GF_GRID - 0.5
    r = GF_CORNER_R

    half_grid = getattr(config, "half_grid_base", False)
    cell_size = GF_HALF_GRID if half_grid else GF_GRID

    x_cells = _base_cell_layout(grid_x, cell_size)
    y_cells = _base_cell_layout(grid_y, cell_size)

    base_units = []
    for cy, ch in y_cells:
        for cx, cw in x_cells:
            unit = _build_base_unit(cw - 0.5, ch - 0.5)
            base_units.append(unit.translate((cx, cy, 0.0)))

    cs_wall = _cs(_rounded_rect_pts(outer_w, outer_h, r))
    wall_body = mf.Manifold.extrude(cs_wall, height - GF_BASE_HEIGHT).translate(
        (0.0, 0.0, GF_BASE_HEIGHT)
    )

    parts = base_units + [wall_body]
    return mf.Manifold.batch_boolean(parts, mf.OpType.Add)


def _bin_top_z(config: GenerateRequest, wall_top_z: float) -> float:
    rim_units = (getattr(config, "rim_units", 0) or 0) if config.stacking_lip else 0
    rim_height = rim_units * GF_HEIGHT_UNIT
    lip_total = (LIP_D0 + LIP_D1 + LIP_D2) if config.stacking_lip else 0
    return wall_top_z + rim_height + lip_total


PARTIAL_BIN_CONNECT_PLATE_Z_INSET = 0.2
PARTIAL_BIN_CONNECT_PLATE_MM = 6.0 - PARTIAL_BIN_CONNECT_PLATE_Z_INSET
PARTIAL_BIN_RETAIN_WALL_PRESERVE_MM = LIP_D0 + LIP_D2


def _grid_cell_counts(config: GenerateRequest) -> tuple[int, int]:
    return math.ceil(config.grid_x), math.ceil(config.grid_y)


def _label_layout_cell(config: GenerateRequest, x_mm: float, y_mm: float) -> tuple[int, int]:
    """Map a text label position (bin layout mm, origin top-left) to grid cell indices."""
    grid_x, grid_y = _grid_cell_counts(config)
    ix = min(max(int(x_mm // GF_GRID), 0), grid_x - 1)
    # rows pitch from the bottom; fractional remainder band is the top row
    iy = min(max(int((config.grid_y * GF_GRID - y_mm) // GF_GRID), 0), grid_y - 1)
    return ix, iy


def _label_in_enabled_cell(config: GenerateRequest, x_mm: float, y_mm: float) -> bool:
    if not _uses_partial_shell(config):
        return True
    ix, iy = _label_layout_cell(config, x_mm, y_mm)
    return _cell_enabled(config, ix, iy)


def _find_disabled_components(config: GenerateRequest) -> list[list[tuple[int, int]]]:
    components: list[list[tuple[int, int]]] = []
    visited: set[tuple[int, int]] = set()
    grid_x, grid_y = _grid_cell_counts(config)

    for iy in range(grid_y):
        for ix in range(grid_x):
            if _cell_enabled(config, ix, iy) or (ix, iy) in visited:
                continue
            cells: list[tuple[int, int]] = []
            stack = [(ix, iy)]
            while stack:
                x, y = stack.pop()
                if (x, y) in visited or _cell_enabled(config, x, y):
                    continue
                visited.add((x, y))
                cells.append((x, y))
                for dx, dy in ((0, 1), (0, -1), (1, 0), (-1, 0)):
                    nx, ny = x + dx, y + dy
                    if 0 <= nx < grid_x and 0 <= ny < grid_y:
                        stack.append((nx, ny))
            components.append(cells)

    return components


def _component_world_bbox(config: GenerateRequest, cells: list[tuple[int, int]]):
    half = GF_GRID / 2.0
    min_x = min_y = float("inf")
    max_x = max_y = float("-inf")
    for ix, iy in cells:
        cx, cy = _cell_center(ix, iy, config.grid_x, config.grid_y)
        min_x = min(min_x, cx - half)
        max_x = max(max_x, cx + half)
        min_y = min(min_y, cy - half)
        max_y = max(max_y, cy + half)
    return min_x, min_y, max_x, max_y


def _make_connect_mode_cell_cutters(config: GenerateRequest, top_z: float):
    """Remove walls/lip above the base in disabled cells."""
    import manifold3d as mf

    cutters = []
    cut_height = top_z - GF_BASE_HEIGHT + 0.2
    retain_wall = _partial_bins_retain_wall(config)
    bin_hw = (config.grid_x * GF_GRID - 0.5) / 2.0
    bin_hh = (config.grid_y * GF_GRID - 0.5) / 2.0
    half = GF_GRID / 2.0
    preserve = PARTIAL_BIN_RETAIN_WALL_PRESERVE_MM
    grid_x, grid_y = _grid_cell_counts(config)

    for iy in range(grid_y):
        for ix in range(grid_x):
            if _cell_enabled(config, ix, iy):
                continue
            cx, cy = _cell_center(ix, iy, config.grid_x, config.grid_y)
            if retain_wall:
                x0, x1 = cx - half, cx + half
                y0, y1 = cy - half, cy + half
                if ix == 0:
                    x0 = max(x0, -bin_hw + preserve)
                if ix == grid_x - 1:
                    x1 = min(x1, bin_hw - preserve)
                if iy == 0:
                    y0 = max(y0, -bin_hh + preserve)
                if iy == grid_y - 1:
                    y1 = min(y1, bin_hh - preserve)
                w, h = x1 - x0, y1 - y0
                if w <= 0.1 or h <= 0.1:
                    continue
                ccx, ccy = (x0 + x1) / 2.0, (y0 + y1) / 2.0
                cs = _cs(_sharp_rect_pts(w, h))
                cutters.append(
                    mf.Manifold.extrude(cs, cut_height).translate((ccx, ccy, GF_BASE_HEIGHT - 0.1))
                )
            else:
                cs = _cs(_sharp_rect_pts(GF_GRID, GF_GRID))
                cutters.append(
                    mf.Manifold.extrude(cs, cut_height).translate((cx, cy, GF_BASE_HEIGHT - 0.1))
                )

    if not cutters:
        return None
    return mf.Manifold.batch_boolean(cutters, mf.OpType.Add)


def _make_connect_mode_stability_plates(config: GenerateRequest):
    """Floor plates across disabled regions, overlapping into enabled neighbors."""
    import manifold3d as mf

    plates = []
    overlap = GF_GRID / 2.0
    outer_w = config.grid_x * GF_GRID - 0.5
    outer_h = config.grid_y * GF_GRID - 0.5
    bin_hw = outer_w / 2.0
    bin_hh = outer_h / 2.0
    grid_x, grid_y = _grid_cell_counts(config)

    for cells in _find_disabled_components(config):
        min_x, min_y, max_x, max_y = _component_world_bbox(config, cells)

        for ix, iy in cells:
            for dx, dy in ((0, 1), (0, -1), (1, 0), (-1, 0)):
                nx, ny = ix + dx, iy + dy
                if not (0 <= nx < grid_x and 0 <= ny < grid_y):
                    continue
                if not _cell_enabled(config, nx, ny):
                    continue
                ncx, ncy = _cell_center(nx, ny, config.grid_x, config.grid_y)
                if dx == 1:
                    max_x = max(max_x, ncx + overlap)
                elif dx == -1:
                    min_x = min(min_x, ncx - overlap)
                if dy == 1:
                    max_y = max(max_y, ncy + overlap)
                elif dy == -1:
                    min_y = min(min_y, ncy - overlap)

        min_x = max(min_x, -bin_hw)
        max_x = min(max_x, bin_hw)
        min_y = max(min_y, -bin_hh)
        max_y = min(max_y, bin_hh)

        w, h = max_x - min_x, max_y - min_y
        ccx, ccy = (min_x + max_x) / 2.0, (min_y + max_y) / 2.0
        corner_r = min(GF_CORNER_R, w / 2.0, h / 2.0)
        plates.append(
            mf.Manifold.extrude(
                _cs(_rounded_rect_pts(w, h, corner_r)), PARTIAL_BIN_CONNECT_PLATE_MM
            ).translate((ccx, ccy, GF_BASE_HEIGHT))
        )

    if not plates:
        return None
    return mf.Manifold.batch_boolean(plates, mf.OpType.Add)


def _make_disabled_cell_cutters(config: GenerateRequest, top_z: float):
    """Cutters that remove geometry for each disabled grid cell."""
    import manifold3d as mf

    cutters = []
    grid_x, grid_y = _grid_cell_counts(config)

    for iy in range(grid_y):
        for ix in range(grid_x):
            if _cell_enabled(config, ix, iy):
                continue
            cx, cy = _cell_center(ix, iy, config.grid_x, config.grid_y)
            cs = _cs(_sharp_rect_pts(GF_GRID, GF_GRID))
            cutters.append(
                mf.Manifold.extrude(cs, top_z + 0.2).translate((cx, cy, -0.1))
            )

    if not cutters:
        return None
    return mf.Manifold.batch_boolean(cutters, mf.OpType.Add)


def _add_lip_features(
    body,
    config: GenerateRequest,
    outer_w: float,
    outer_h: float,
    wall_top_z: float,
    origin: tuple[float, float] = (0.0, 0.0),
):
    """Add raised rim collar and stacking lip, optionally offset to a grid cell centre."""
    import manifold3d as mf

    ox, oy = origin
    rim_units = (getattr(config, "rim_units", 0) or 0) if config.stacking_lip else 0
    rim_height = rim_units * GF_HEIGHT_UNIT
    lip_base_z = wall_top_z + rim_height
    rim_inner_w = outer_w - 2 * (LIP_D0 + LIP_D2)
    rim_inner_h = outer_h - 2 * (LIP_D0 + LIP_D2)
    additions = []

    if rim_height > 0:
        outer_solid = mf.Manifold.extrude(
            _cs(_rounded_rect_pts(outer_w, outer_h, GF_CORNER_R)), rim_height
        )
        inner_solid = mf.Manifold.extrude(
            _cs(_rounded_rect_pts(rim_inner_w, rim_inner_h, GF_CORNER_R)), rim_height
        )
        additions.append((outer_solid - inner_solid).translate((ox, oy, wall_top_z)))

    if config.stacking_lip:
        lip_total = LIP_D0 + LIP_D1 + LIP_D2
        notch_depth_below = LIP_D3 + LIP_D4
        cs_wall_lip = _cs(_rounded_rect_pts(outer_w, outer_h, GF_CORNER_R))
        lip_solid = mf.Manifold.extrude(cs_wall_lip, lip_total).translate((ox, oy, lip_base_z))
        notch = _build_stacking_lip_notch(outer_w, outer_h).translate(
            (ox, oy, lip_base_z - notch_depth_below)
        )
        additions.append(lip_solid - notch)

    if not additions:
        return body

    lip_geom = (
        mf.Manifold.batch_boolean(additions, mf.OpType.Add)
        if len(additions) > 1
        else additions[0]
    )
    return body + lip_geom


# ── cutter builders ───────────────────────────────────────────────────────────

def _resolve_pocket_depth(override: float | None, config, max_depth: float, insert: bool = True) -> float:
    """Per-feature pocket depth: override → config.cutout_depth fallback,
    plus insert_height when enabled. The physical maximum takes precedence
    over the usual 5mm minimum for shallow bins."""
    base = override if override is not None else config.cutout_depth
    if insert and getattr(config, 'insert_enabled', False):
        base += getattr(config, 'insert_height', 1.0)
    return min(max_depth, max(5, base))


def _max_pocket_depth(config) -> float:
    """Pockets start at the wall top; the lip and raised rim sit above it.
    Retain the base and 2mm of material beneath every pocket."""
    return config.height_units * GF_HEIGHT_UNIT - GF_BASE_HEIGHT - 2


def _pocket_depths(poly: ScaledPolygon, config, max_depth: float) -> tuple[float, float]:
    """(shallowest, deepest) depth of a tool pocket; equal without a second depth.

    For a shaped pocket this is where the tool's lowest point rests. A contrast
    insert is flat and cannot lie on its floor, so it takes no room for one."""
    if poly.relief is not None:
        depth = _resolve_pocket_depth(poly.depth_override, config, max_depth, insert=False)
        return depth, depth
    main = _resolve_pocket_depth(poly.depth_override, config, max_depth)
    if poly.depth_divider is None:
        return main, main
    second = _resolve_pocket_depth(poly.depth_divider.depth, config, max_depth)
    return min(main, second), max(main, second)


def _deep_side(poly: ScaledPolygon, config, max_depth: float) -> tuple[float, float, float]:
    """(nx, ny, offset): the deeper part of a divided pocket is x*nx + y*ny > offset.

    The step is a pocket wall like any other, so it moves out by the clearance."""
    nx, ny, offset, depth = poly.depth_divider
    if _resolve_pocket_depth(depth, config, max_depth) < _resolve_pocket_depth(poly.depth_override, config, max_depth):
        nx, ny, offset = -nx, -ny, -offset
    return nx, ny, offset - config.cutout_clearance


def _shallow_half_plane(poly: ScaledPolygon, config, max_depth: float, offset_x: float, offset_y: float):
    """Shapely half-plane covering the shallower part, in manifold coordinates."""
    from shapely.geometry import Polygon as _SPoly

    nx, ny, offset = _deep_side(poly, config, max_depth)
    reach = 1e4  # far beyond the largest bin
    corners = [
        (nx * along - ny * across, ny * along + nx * across)
        for along, across in [
            (offset, -reach), (offset, reach), (offset - reach, reach), (offset - reach, -reach),
        ]
    ]
    return _SPoly([(x + offset_x, -(y + offset_y)) for x, y in corners])


def _shaped_floor_block(poly: ScaledPolygon, config, depth: float, wall_top_z: float, offset_x: float, offset_y: float):
    """What stays under a shaped pocket: a block whose top is the pocket floor.

    Taken out of the straight-sided cutter, so the walls stay exactly on the
    outline. The floor lies under the lowest part of the tool within the
    clearance, so it leaves the same room at a step or slope as the walls do,
    and whatever is above it is open: the tool lifts straight out.
    """
    import manifold3d as mf

    # past the outline, for the bevel
    margin = getattr(config, "cutout_chamfer", 0.0) + 1.0
    points = np.asarray(poly.points_mm, dtype=np.float64)
    low, high = points.min(axis=0) - margin, points.max(axis=0) + margin
    # no floor is cut outside the bin
    low = np.maximum(low, -margin)
    high = np.minimum(high, np.array([config.grid_x, config.grid_y]) * GF_GRID + margin)
    size = np.maximum(high - low, 1.0)
    step = max(FLOOR_STEP_MM, math.sqrt(size[0] * size[1] / FLOOR_PLACES))
    cols, rows = (np.ceil(size / step).astype(int) + 1).tolist()
    xs = np.linspace(low[0], low[0] + size[0], cols)
    # layout y runs down; start at the bottom so the solid's y runs up
    ys = np.linspace(low[1] + size[1], low[1], rows)
    grid_x, grid_y = np.meshgrid(xs, ys)
    # the floor slopes from one place to the next, so a step needs half a place more room
    left = depth - poly.relief.underside(grid_x, grid_y, config.cutout_clearance + step / 2)
    # keep clear of the plain floor and the surface: faces that almost meet leave slivers
    left = np.where(left > depth - 0.02, depth + 0.1, left)
    left = np.where(np.abs(left) < 0.02, -0.1, left)
    left = np.maximum(left, -margin - 1.0)

    top = np.column_stack([
        (grid_x + offset_x).ravel(), -(grid_y + offset_y).ravel(), wall_top_z - left.ravel(),
    ])
    index = np.arange(rows * cols).reshape(rows, cols)
    a, b, c, d = index[:-1, :-1], index[:-1, 1:], index[1:, 1:], index[1:, :-1]
    # split each square along its flatter diagonal, so ridges and grooves stay straight
    along = np.abs(left[:-1, :-1] - left[1:, 1:]) <= np.abs(left[:-1, 1:] - left[1:, :-1])
    faces = [np.concatenate([
        np.stack([a, b, np.where(along, c, d)], axis=-1).reshape(-1, 3),
        np.stack([np.where(along, a, b), c, d], axis=-1).reshape(-1, 3),
    ])]
    rim = np.concatenate([index[0, :-1], index[:-1, -1], index[-1, :0:-1], index[:0:-1, 0]])
    foot = np.arange(len(rim)) + len(top)
    under = top[rim].copy()
    under[:, 2] = wall_top_z - depth - 2.0
    centre = len(top) + len(rim)
    middle = np.array([[under[:, 0].mean(), under[:, 1].mean(), under[0, 2]]])
    after, foot_after = np.roll(rim, -1), np.roll(foot, -1)
    faces += [
        np.stack([foot, foot_after, after], axis=-1),
        np.stack([foot, after, rim], axis=-1),
        np.stack([foot_after, foot, np.full(len(rim), centre)], axis=-1),
    ]
    block = mf.Manifold(mf.Mesh64(
        vert_properties=np.concatenate([top, under, middle]),
        tri_verts=np.concatenate(faces).astype(np.uint64),
    ))
    if block.status() != mf.Error.NoError:
        raise ValueError(f"shaped floor is not a solid: {block.status()}")
    return block.simplify(FLOOR_TOLERANCE_MM)


def _polygon_parts(shape) -> list:
    """The polygons in a shapely result, dropping stray points and lines."""
    return [g for g in getattr(shape, "geoms", [shape]) if g.geom_type == "Polygon" and not g.is_empty]


def _filleted_rect_radius(width: float, pocket_depth: float) -> float:
    """Bottom fillet radius for the filleted-rectangle cutter profile."""
    return max(0.0, min(width / 3.0, pocket_depth / 2.0))


def _rounded_bottom_rect_profile_pts(
    width: float,
    depth: float,
    fillet_r: float,
    segs: int = CIRCLE_SEGS,
) -> np.ndarray:
    """CCW x/z profile for a rectangle with only the bottom corners filleted."""
    w = max(width, 0.01)
    d = max(depth, 0.01)
    hw = w / 2.0
    r = min(max(fillet_r, 0.0), hw, d)
    if r <= 1e-6:
        return _ensure_ccw(np.array([
            (hw, 0.0),
            (hw, d),
            (-hw, d),
            (-hw, 0.0),
        ], dtype=np.float64))

    n = max(4, segs // 8)
    pts: list[tuple[float, float]] = []

    # Start at the bottom-right floor point. Closing the polygon creates the
    # flat floor segment back from the bottom-left point.
    pts.append((hw - r, 0.0))

    right_cx, right_cy = hw - r, r
    for j in range(1, n + 1):
        a = -math.pi / 2.0 + j * (math.pi / 2.0) / n
        pts.append((right_cx + r * math.cos(a), right_cy + r * math.sin(a)))

    pts.append((hw, d))
    pts.append((-hw, d))

    left_cx, left_cy = -hw + r, r
    for j in range(0, n + 1):
        a = math.pi + j * (math.pi / 2.0) / n
        pts.append((left_cx + r * math.cos(a), left_cy + r * math.sin(a)))

    return _ensure_ccw(np.array(pts, dtype=np.float64))


def _make_filleted_rectangle_cutter(
    width: float,
    height: float,
    pocket_depth: float,
    wall_top_z: float,
    rotation: float,
    x: float,
    y: float,
):
    """Full-depth rectangle cutter with large bottom fillets along its length."""
    import manifold3d as mf

    w = max(width, 0.01)
    h = max(height, 0.01)
    z_margin = 0.005
    profile_depth = pocket_depth + z_margin * 2.0
    length = h
    r = _filleted_rect_radius(w, pocket_depth)
    profile = _rounded_bottom_rect_profile_pts(w, profile_depth, r)
    cs = _cs(profile)
    return (
        mf.Manifold.extrude(cs, length)
        .rotate((90.0, 0.0, 0.0))
        .translate((0.0, length / 2.0, wall_top_z - pocket_depth - z_margin))
        .rotate((0.0, 0.0, rotation))
        .translate((x, y, 0.0))
    )


def _make_magnet_holes(config: GenerateRequest):
    """Batch union of all magnet hole cylinders (4 per cell, or corners only).

    Magnets are always placed on full 42mm grid cells regardless of
    half_grid_base -- a 21mm cell is only 10.25mm from centre to edge
    (after 0.5mm clearance), so the 13mm magnet offset would extend
    beyond the cell boundary.
    """
    import manifold3d as mf

    if getattr(config, "half_grid_base", False):
        return mf.Manifold()

    diameter = getattr(config, "magnet_diameter", MAGNET_DIAMETER)
    depth = getattr(config, "magnet_depth", MAGNET_DEPTH)
    corners_only = getattr(config, "magnet_corners_only", False)

    r = diameter / 2
    mag = mf.Manifold.cylinder(depth + 0.01, r, circular_segments=ROUND_SEGS)

    x_cells = _base_cell_layout(config.grid_x, GF_GRID)
    y_cells = _base_cell_layout(config.grid_y, GF_GRID)

    if not x_cells or not y_cells:
        return mf.Manifold()

    # skip partial cells (width < 42mm) -- magnets only on full cells
    x_full = [(cx, cw) for cx, cw in x_cells if abs(cw - GF_GRID) < 0.01]
    y_full = [(cy, ch) for cy, ch in y_cells if abs(ch - GF_GRID) < 0.01]

    if not x_full or not y_full:
        return mf.Manifold()

    # outer bin corners for corners_only mode
    outer_corners = set()
    if corners_only:
        grid_ix_max = math.ceil(config.grid_x) - 1
        grid_iy_max = math.ceil(config.grid_y) - 1
        for ix, (cx, _) in enumerate([x_full[0], x_full[-1]]):
            for iy, (cy, _) in enumerate([y_full[0], y_full[-1]]):
                if not _cell_retains_base(config, ix if ix == 0 else grid_ix_max, iy if iy == 0 else grid_iy_max):
                    continue
                for dx, dy in [(-13.0, -13.0), (13.0, -13.0), (13.0, 13.0), (-13.0, 13.0)]:
                    # only the corner nearest the bin edge
                    if cx == x_full[0][0] and dx > 0 and len(x_full) > 1:
                        continue
                    if cx == x_full[-1][0] and dx < 0 and len(x_full) > 1:
                        continue
                    if cy == y_full[0][0] and dy > 0 and len(y_full) > 1:
                        continue
                    if cy == y_full[-1][0] and dy < 0 and len(y_full) > 1:
                        continue
                    outer_corners.add((round(cx + dx, 4), round(cy + dy, 4)))

    holes = []
    grid_ix = math.ceil(config.grid_x)
    grid_iy = math.ceil(config.grid_y)
    for iy in range(grid_iy):
        for ix in range(grid_ix):
            if not _cell_retains_base(config, ix, iy):
                continue
            cx, cy = _cell_center(ix, iy, config.grid_x, config.grid_y)
            if not any(abs(cx - fx) < 0.01 for fx, _ in x_full):
                continue
            if not any(abs(cy - fy) < 0.01 for fy, _ in y_full):
                continue
            for dx, dy in [(-13.0, -13.0), (13.0, -13.0), (13.0, 13.0), (-13.0, 13.0)]:
                pos = (round(cx + dx, 4), round(cy + dy, 4))
                if corners_only and pos not in outer_corners:
                    continue
                holes.append(mag.translate((pos[0], pos[1], 0.0)))

    if not holes:
        return mf.Manifold()
    return mf.Manifold.batch_boolean(holes, mf.OpType.Add)


def _shapely_to_cross_sections(shifted_pts: list[tuple], interior_rings: list[list[tuple]] = None) -> list[np.ndarray]:
    """
    Validate and repair a polygon via Shapely before passing to Clipper2.
    Returns a list of ring arrays (exterior + hole rings for EvenOdd fill).

    Two-stage repair:
    1. buffer(0) for polygons that are already self-intersecting (GEOS-invalid)
    2. morphological open (erode+dilate by _CLIP_EPS) to merge near-touching
       edges that Clipper2's integer rounding would otherwise bridge — these
       pass Shapely's validity check but still trigger the Clipper2 chord artifact.
    """
    from shapely.geometry import MultiPolygon as _SMPoly
    from shapely.geometry import Polygon as _SPoly

    holes = interior_rings if interior_rings else []
    sp = _SPoly(shifted_pts, holes=holes)

    if not sp.is_valid:
        sp = sp.buffer(0)

    # morphological open: collapses thin peninsulas / near-touching edges
    # 0.05mm is well below any meaningful feature size but larger than Clipper2
    # integer-snapping distance (1e-6 mm at default 1e6 scale factor)
    _CLIP_EPS = 0.05
    cleaned = sp.buffer(-_CLIP_EPS).buffer(_CLIP_EPS)
    if not cleaned.is_empty and cleaned.area > sp.area * 0.9:
        if not cleaned.is_valid:
            cleaned = cleaned.buffer(0)
        sp = cleaned

    if sp.is_empty or sp.area <= 0:
        return []

    polys = list(sp.geoms) if isinstance(sp, _SMPoly) else [sp]
    rings = []
    for p in polys:
        if p.is_empty or p.area <= 0:
            continue
        rings.append(np.array(p.exterior.coords[:-1], dtype=np.float64))
        # include interior rings (holes) for EvenOdd fill
        for interior in p.interiors:
            hole_coords = interior.coords[:-1]
            if len(hole_coords) >= 3:
                rings.append(np.array(hole_coords, dtype=np.float64))
    return rings


def _clip_to_interior(
    shifted: list[tuple],
    shifted_holes: list[list[tuple]],
    interior_rect,
) -> tuple[list[tuple], list[list[tuple]]]:
    """clip a shifted polygon (+ holes) to the bin interior boundary.

    returns (clipped_exterior, clipped_holes). if the polygon is entirely
    outside the interior, returns empty lists.
    """
    from shapely.geometry import MultiPolygon as _SMPoly
    from shapely.geometry import Polygon as _SPoly

    poly = _SPoly(shifted, holes=shifted_holes if shifted_holes else [])
    if not poly.is_valid:
        poly = poly.buffer(0)
    clipped = poly.intersection(interior_rect)
    if clipped.is_empty:
        return [], []

    # intersection can return LineString/Point/GeometryCollection when
    # a polygon only touches the clip rect at an edge or corner
    if not isinstance(clipped, (_SPoly, _SMPoly)):
        return [], []

    # intersection can produce MultiPolygon; take the largest piece
    if isinstance(clipped, _SMPoly):
        clipped = max(clipped.geoms, key=lambda g: g.area)

    ext = list(clipped.exterior.coords[:-1])
    holes = [list(ring.coords[:-1]) for ring in clipped.interiors if len(ring.coords) >= 4]
    return ext, holes


def bin_interior_inset(wall_thickness: float, stacking_lip: bool) -> float:
    """Wall/lip space reserved by both auto-sizing and pocket clipping."""
    return max(wall_thickness, LIP_D0 + LIP_D2 if stacking_lip else 0.0)


def _interior_clip_rect(config):
    """clip boundary for the bin interior in manifold coordinates (centred at origin).

    when the stacking lip is enabled its inner profile protrudes inward by
    LIP_D0+LIP_D2 (2.6mm) from the outer wall -- wider than typical wall_thickness.
    use the larger of the two so cutouts never breach the lip zone.
    """
    from shapely.geometry import Polygon as _SPoly

    outer_w = config.grid_x * GF_GRID - 0.5
    outer_h = config.grid_y * GF_GRID - 0.5
    inset = bin_interior_inset(config.wall_thickness, getattr(config, "stacking_lip", False))
    hw = outer_w / 2 - inset
    hh = outer_h / 2 - inset
    return _SPoly([(-hw, -hh), (hw, -hh), (hw, hh), (-hw, hh)])


def _make_polygon_cutouts(
    polygons: list[ScaledPolygon],
    config: GenerateRequest,
    wall_top_z: float,
    max_depth: float,
    offset_x: float,
    offset_y: float,
):
    """Batch union of all polygon cutout extrusions."""
    import manifold3d as mf

    interior_rect = _interior_clip_rect(config)

    cutters = []
    for poly in polygons:
        shifted = [
            (p[0] + offset_x, -(p[1] + offset_y))
            for p in poly.points_mm
        ]
        if len(shifted) < 3:
            continue
        # shift interior rings the same way
        shifted_holes = []
        for hole in (poly.interior_rings_mm or []):
            shifted_hole = [
                (p[0] + offset_x, -(p[1] + offset_y))
                for p in hole
            ]
            if len(shifted_hole) >= 3:
                shifted_holes.append(shifted_hole)

        # clip to bin interior so oversized tools don't breach walls
        shifted, shifted_holes = _clip_to_interior(shifted, shifted_holes, interior_rect)
        if len(shifted) < 3:
            continue

        try:
            rings = _shapely_to_cross_sections(shifted, shifted_holes)
            if not rings:
                continue
            has_holes = len(rings) > 1
            if has_holes:
                # use EvenOdd to handle holes -- same pattern as text labels
                cs = mf.CrossSection(rings, mf.FillRule.EvenOdd)
            else:
                cs = mf.CrossSection(rings)
            if cs.area() <= 0:
                cs = mf.CrossSection([r[::-1] for r in rings], mf.FillRule.EvenOdd if has_holes else mf.FillRule.Positive)
            if cs.area() > 0:
                shallow, deep = _pocket_depths(poly, config, max_depth)
                cutter = mf.Manifold.extrude(cs, deep + 0.01)
                if deep > shallow:
                    # Take the step out of one full-depth cutter. Joining two
                    # cutters leaves walls that almost line up, and cracks.
                    half = _shallow_half_plane(poly, config, max_depth, offset_x, offset_y)
                    step = _cs(_ensure_ccw(np.array(half.exterior.coords[:-1])))
                    cutter = cutter - mf.Manifold.extrude(step, deep - shallow + 1).translate((0.0, 0.0, -1.0))
                cutter = cutter.translate((0.0, 0.0, wall_top_z - deep))
                if poly.relief is not None:
                    cutter = cutter - _shaped_floor_block(poly, config, deep, wall_top_z, offset_x, offset_y)
                cutters.append(cutter)
        except Exception as e:
            logger.warning("polygon cutout failed: %s", e)

    if not cutters:
        return None
    return mf.Manifold.batch_boolean(cutters, mf.OpType.Add)


def _rings_to_shape(rings):
    """Shapely shape filled by the even-odd rule, as the cross-sections are."""
    from shapely.geometry import Polygon as _SPoly

    shape = _SPoly()
    for ring in rings:
        shape = shape.symmetric_difference(_SPoly(ring))
    return shape


def _bevel_cutter(rings: list[np.ndarray], size: float, surface_z: float):
    """45-degree bevel of even width around every edge of a pocket outline.

    Lofts through outlines offset by equal steps, so at any height the opening
    is the pocket grown by the same distance all the way round. Scaling the
    outline instead widens edges in proportion to their distance from its
    centre. The steps matter only where two edges are closer together than
    twice the bevel: they form the ridge left between them.
    """
    import manifold3d as mf
    import shapely

    # Take the outline back from the cross-section: it snaps coordinates, and a
    # bevel that starts even slightly off the pocket wall leaves cracks there.
    pocket = _rings_to_shape(mf.CrossSection(rings, mf.FillRule.EvenOdd).to_polygons())

    # carry the slope just past the surface so the boolean leaves no skin
    top = size + 0.01
    steps = max(1, math.ceil(top / BEVEL_STEP_MM))
    heights = [top * i / steps for i in range(steps + 1)]
    levels = [pocket]
    for height in heights[1:]:
        # drop points closer together than the export's vertex welding
        levels.append(pocket.buffer(height, quad_segs=BEVEL_SEGS // 4).simplify(0.01))

    index: dict[tuple[float, float, float], int] = {}
    faces: list[list[int]] = []

    def add(region, height_of, flip: bool) -> None:
        for triangle in shapely.constrained_delaunay_triangles(region).geoms:
            corners = shapely.geometry.polygon.orient(triangle).exterior.coords[:3]
            face = [index.setdefault((x, y, height_of(x, y)), len(index)) for x, y in corners]
            faces.append(face[::-1] if flip else face)

    def points(shape) -> set[tuple[float, float]]:
        return {(x, y) for x, y in shapely.get_coordinates(shape)}

    add(pocket, lambda x, y: 0.0, flip=True)
    for i in range(steps):
        inner = points(levels[i])
        lower, upper = heights[i], heights[i + 1]
        add(
            levels[i + 1].difference(levels[i]),
            lambda x, y, inner=inner, lower=lower, upper=upper: lower if (x, y) in inner else upper,
            flip=True,
        )
    add(levels[-1], lambda x, y: top, flip=False)

    solid = mf.Manifold(mf.Mesh64(
        vert_properties=np.array(list(index), dtype=np.float64),
        tri_verts=np.array(faces, dtype=np.uint64),
    ))
    if solid.status() != mf.Error.NoError:
        raise ValueError(f"bevel mesh is not a solid: {solid.status()}")
    return solid.translate((0.0, 0.0, surface_z - size))


def _make_chamfer_cutouts(
    polygons: list[ScaledPolygon],
    config,
    wall_top_z: float,
    chamfer_size: float,
    max_depth: float,
    offset_x: float,
    offset_y: float,
):
    """Per-polygon bevel cutter for the top edge of each pocket.

    Chamfer is clamped per-polygon to (pocket_depth - 1) so deep cutouts get
    their full chamfer and shallow ones don't punch through the floor. It
    stops at the bin interior, like the pocket, so it never thins the wall.
    """
    import manifold3d as mf

    interior_rect = _interior_clip_rect(config)

    cutters = []
    for poly in polygons:
        shifted = [
            (p[0] + offset_x, -(p[1] + offset_y))
            for p in poly.points_mm
        ]
        if len(shifted) < 3:
            continue
        shifted_holes = []
        for hole in (poly.interior_rings_mm or []):
            sh = [(p[0] + offset_x, -(p[1] + offset_y)) for p in hole]
            if len(sh) >= 3:
                shifted_holes.append(sh)

        # clip to bin interior so oversized tools don't breach walls
        shifted, shifted_holes = _clip_to_interior(shifted, shifted_holes, interior_rect)
        if len(shifted) < 3:
            continue

        shallow, _ = _pocket_depths(poly, config, max_depth)
        eff_chamfer = min(chamfer_size, max(0.0, shallow - 1))
        if eff_chamfer <= 0:
            continue

        try:
            rings = _shapely_to_cross_sections(shifted, shifted_holes)
            if rings:
                bevel = _bevel_cutter(rings, eff_chamfer, wall_top_z)
                if poly.relief is not None:
                    # none where the tool lies above the surface and there is no pocket
                    bevel = bevel - _shaped_floor_block(poly, config, shallow, wall_top_z, offset_x, offset_y)
                cutters.append(bevel)
        except Exception as e:
            logger.warning("chamfer cutout failed: %s", e)

    if not cutters:
        return None
    interior = mf.Manifold.extrude(
        _cs(_ensure_ccw(np.array(interior_rect.exterior.coords[:-1]))), wall_top_z + 1
    )
    return mf.Manifold.batch_boolean(cutters, mf.OpType.Add) ^ interior


def _make_finger_holes(
    polygons: list[ScaledPolygon],
    config: GenerateRequest,
    wall_top_z: float,
    max_depth: float,
    offset_x: float,
    offset_y: float,
):
    """Batch union of all finger hole cutters.

    Per-feature depth: each hole resolves to its own depth_override, falling
    back to the parent polygon's override, then the global cutout_depth."""
    import manifold3d as mf

    cutters = []
    for poly in polygons:
        for fh in poly.finger_holes:
            if getattr(fh, 'disabled', False):
                continue
            fh_x = fh.x_mm + offset_x
            fh_y = -(fh.y_mm + offset_y)
            shape = getattr(fh, 'shape', 'circle')
            rotation = getattr(fh, 'rotation', 0.0)
            override = fh.depth_override if fh.depth_override is not None else poly.depth_override
            pocket_depth = _resolve_pocket_depth(override, config, max_depth, insert=poly.relief is None)
            try:
                if shape == 'circle':
                    r = fh.radius_mm
                    if pocket_depth < r:
                        # A radius-r sphere this shallow would open narrower than
                        # the drawn circle. Use the larger sphere whose cap is
                        # exactly the drawn width at the surface and the requested
                        # depth, clipped so it cuts nothing above the surface.
                        sphere_r = (r * r + pocket_depth * pocket_depth) / (2 * pocket_depth)
                        cap = mf.Manifold.sphere(sphere_r, circular_segments=ROUND_SEGS).translate(
                            (0.0, 0.0, sphere_r - pocket_depth)
                        )
                        clip = mf.Manifold.cube(
                            (2 * r + 0.02, 2 * r + 0.02, pocket_depth + 0.02), center=True,
                        ).translate((0.0, 0.0, -pocket_depth / 2))
                        cutter = (cap ^ clip).translate((fh_x, fh_y, wall_top_z))
                    else:
                        # deeper pockets stop at the sphere's own radius; the
                        # cylinder shape reaches the full depth
                        cutter = mf.Manifold.sphere(r, circular_segments=ROUND_SEGS).translate(
                            (fh_x, fh_y, wall_top_z)
                        )
                elif shape == 'cylinder':
                    r = fh.radius_mm
                    cutter = (
                        mf.Manifold.cylinder(pocket_depth + 0.01, r, circular_segments=ROUND_SEGS)
                        .translate((fh_x, fh_y, wall_top_z - pocket_depth))
                    )
                elif shape == 'scoop':
                    # Keep the opening straight-sided; the bevel is at the
                    # floor, leaving a smaller flat area at full depth.
                    r = fh.radius_mm
                    bevel = min(r * 0.3, pocket_depth * 0.45)
                    floor_r = r - bevel
                    wall = mf.Manifold.cylinder(
                        pocket_depth - bevel + 0.01, r,
                        circular_segments=ROUND_SEGS,
                    ).translate((fh_x, fh_y, wall_top_z - pocket_depth + bevel))
                    floor_bevel = mf.Manifold.extrude(
                        mf.CrossSection.circle(floor_r, circular_segments=ROUND_SEGS),
                        bevel + 0.01, scale_top=(r / floor_r, r / floor_r),
                    ).translate((fh_x, fh_y, wall_top_z - pocket_depth))
                    cutter = wall + floor_bevel
                elif shape == 'square':
                    size = fh.radius_mm * 2
                    cut_z = wall_top_z - pocket_depth / 2
                    cutter = (
                        mf.Manifold.cube((size, size, pocket_depth + 0.01), center=True)
                        .rotate((0.0, 0.0, -rotation))
                        .translate((fh_x, fh_y, cut_z))
                    )
                elif shape == 'rectangle':
                    w = fh.width_mm if fh.width_mm else fh.radius_mm * 2
                    h = fh.height_mm if fh.height_mm else fh.radius_mm * 2
                    cut_z = wall_top_z - pocket_depth / 2
                    cutter = (
                        mf.Manifold.cube((w, h, pocket_depth + 0.01), center=True)
                        .rotate((0.0, 0.0, -rotation))
                        .translate((fh_x, fh_y, cut_z))
                    )
                elif shape == 'filleted_rectangle':
                    w = fh.width_mm if fh.width_mm else fh.radius_mm * 2
                    h = fh.height_mm if fh.height_mm else fh.radius_mm * 2
                    cutter = _make_filleted_rectangle_cutter(
                        w, h, pocket_depth, wall_top_z, -rotation, fh_x, fh_y
                    )
                else:
                    continue
                cutters.append(cutter)
            except Exception as e:
                logger.warning("finger hole failed: %s", e)

    if not cutters:
        return None
    return mf.Manifold.batch_boolean(cutters, mf.OpType.Add)


def _grip_depth(grip: Grip, poly: ScaledPolygon, config, max_depth: float) -> float:
    """how deep a grip goes: to the bottom of the tool where it is held, or below
    it to lift an end. The pocket there may have a second depth or a shaped floor."""
    if grip.depth_override is not None:
        return _resolve_pocket_depth(grip.depth_override, config, max_depth, insert=poly.relief is None)
    floor = max(_pocket_depth_at(x, y, [poly], config, max_depth) for x, y in grip.under)
    if floor <= 0:  # every place was on an island
        floor = _pocket_depths(poly, config, max_depth)[1]
    if grip.shape == "lift":
        return min(max_depth, floor + LIFT_GAP_MM)
    return min(max_depth, max(floor, MIN_PINCH_DEPTH_MM))


def _finger_room_cutters(area, depth: float, config, wall_top_z: float) -> list:
    """straight down from the top face, within the bin interior, with a bevel"""
    import manifold3d as mf

    interior = _interior_clip_rect(config)
    area = area.intersection(interior).simplify(0.01)
    bevel = min(getattr(config, "cutout_chamfer", 0.0), depth - 1)
    cutters = []
    for piece in getattr(area, "geoms", [area]):
        if piece.geom_type != "Polygon" or piece.area < 0.5:
            continue
        rings = _shapely_to_cross_sections(
            list(piece.exterior.coords[:-1]), [list(r.coords[:-1]) for r in piece.interiors]
        )
        if not rings:
            continue
        section = mf.CrossSection(rings, mf.FillRule.EvenOdd)
        cutters.append(mf.Manifold.extrude(section, depth + 0.01).translate((0.0, 0.0, wall_top_z - depth)))
        if bevel > 0:
            block = mf.Manifold.extrude(_cs(_ensure_ccw(np.array(interior.exterior.coords[:-1]))), wall_top_z + 1)
            cutters.append(_bevel_cutter(rings, bevel, wall_top_z) ^ block)
    return cutters


def _slot_depth(override: float | None, slot: SlotArea, polygons: list[ScaledPolygon], config, max_depth: float) -> float:
    """as deep as the deepest pocket it meets, and on under the tools when each of
    them rests on its pocket at both sides of the slot"""
    if override is not None:
        return _resolve_pocket_depth(override, config, max_depth, insert=False)
    met = {c.tool_id for c in slot.crossings}
    floor = max(_pocket_depths(p, config, max_depth)[1] for p in polygons if p.id in met)
    if all(c.rests for c in slot.crossings):
        return min(max_depth, floor + LIFT_GAP_MM)
    return min(max_depth, max(floor, MIN_PINCH_DEPTH_MM))


def _make_slots(
    polygons: list[ScaledPolygon], config, wall_top_z: float, max_depth: float, offset_x: float, offset_y: float,
):
    """Cutters for the slots shared by a row of tools."""
    import manifold3d as mf
    from shapely.geometry import box

    cutters = []
    for slot in config.finger_slots:
        area = resolve_slot(slot, [(p.id, p.points_mm) for p in polygons], config.cutout_clearance)
        if area is None:
            continue
        x0, y0, x1, y1 = area.box
        r = min(CORNER_MM, (x1 - x0) / 2 - 0.1, (y1 - y0) / 2 - 0.1)
        shape = box(x0 + offset_x, -(y1 + offset_y), x1 + offset_x, -(y0 + offset_y)).buffer(-r).buffer(r)
        cutters += _finger_room_cutters(shape, _slot_depth(slot.depth_override, area, polygons, config, max_depth), config, wall_top_z)
    return mf.Manifold.batch_boolean(cutters, mf.OpType.Add) if cutters else None


def _make_grips(
    polygons: list[ScaledPolygon],
    config,
    wall_top_z: float,
    max_depth: float,
    offset_x: float,
    offset_y: float,
):
    """Cutters for finger grips, with their bevel.

    They stop at the bin interior, like pockets. A pinch is cut beside the tool
    only, so what holds the tool up stays."""
    import manifold3d as mf
    from shapely.geometry import Polygon as _SPoly
    from shapely.ops import unary_union

    def placed(ring):
        return _SPoly([(x + offset_x, -(y + offset_y)) for x, y in ring])

    cutters = []
    for poly in polygons:
        for grip in poly.grips:
            try:
                area = unary_union([placed(pad).buffer(0) for pad in grip.pads])
                if grip.shape == "pinch":
                    # overlap the pocket a little: walls that only touch leave a skin
                    area = area.difference(placed(poly.points_mm).buffer(0).buffer(-0.05))
                cutters += _finger_room_cutters(area, _grip_depth(grip, poly, config, max_depth), config, wall_top_z)
            except Exception as e:
                logger.warning("grip failed: %s", e)

    if not cutters:
        return None
    return mf.Manifold.batch_boolean(cutters, mf.OpType.Add)


def _make_finger_hole_chamfers(
    polygons: list[ScaledPolygon],
    config,
    wall_top_z: float,
    chamfer_size: float,
    max_depth: float,
    offset_x: float,
    offset_y: float,
):
    """Chamfer cutters for finger holes (circles, squares, rectangles).

    Per-feature: chamfer is clamped to (pocket_depth - 1) of each finger hole's
    own depth (override → parent polygon override → global cutout_depth)."""
    import manifold3d as mf

    cutters = []
    for poly in polygons:
        for fh in poly.finger_holes:
            if getattr(fh, 'disabled', False):
                continue
            fh_x = fh.x_mm + offset_x
            fh_y = -(fh.y_mm + offset_y)
            shape = getattr(fh, 'shape', 'circle')
            rotation = getattr(fh, 'rotation', 0.0)
            override = fh.depth_override if fh.depth_override is not None else poly.depth_override
            pocket_depth = _resolve_pocket_depth(override, config, max_depth, insert=poly.relief is None)
            eff_chamfer = min(chamfer_size, max(0.0, pocket_depth - 1))
            if eff_chamfer <= 0:
                continue
            try:
                if shape in ('circle', 'cylinder', 'scoop'):
                    w = h = fh.radius_mm * 2
                    cs = mf.CrossSection.circle(fh.radius_mm, circular_segments=ROUND_SEGS)
                elif shape == 'square':
                    w = h = fh.radius_mm * 2
                    cs = mf.CrossSection.square((w, h), center=True)
                elif shape in ('rectangle', 'filleted_rectangle'):
                    w = fh.width_mm if fh.width_mm else fh.radius_mm * 2
                    h = fh.height_mm if fh.height_mm else fh.radius_mm * 2
                    cs = mf.CrossSection.square((w, h), center=True)
                else:
                    continue

                # These shapes are centred and axis-aligned, so scaling each
                # axis offsets every side by the same amount. Rotate afterwards:
                # scaling a rotated rectangle makes the bevel uneven.
                cutter = (
                    mf.Manifold.extrude(
                        cs, eff_chamfer + 0.01,
                        scale_top=(1 + 2 * eff_chamfer / w, 1 + 2 * eff_chamfer / h),
                    )
                    .rotate((0.0, 0.0, -rotation))
                    .translate((fh_x, fh_y, wall_top_z - eff_chamfer))
                )
                cutters.append(cutter)
            except Exception as e:
                logger.warning("finger hole chamfer failed: %s", e)

    if not cutters:
        return None
    return mf.Manifold.batch_boolean(cutters, mf.OpType.Add)


# ── text label helpers ────────────────────────────────────────────────────────

def _load_font(size_px: int):
    from PIL import ImageFont

    candidates = [
        "/usr/share/fonts/truetype/msttcorefonts/Arial.ttf",
        "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf",
        "/usr/share/fonts/truetype/liberation2/LiberationSans-Regular.ttf",
        "/usr/share/fonts/truetype/freefont/FreeSans.ttf",
        "/System/Library/Fonts/Helvetica.ttc",
        "/Library/Fonts/Arial.ttf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
    ]
    for fp in candidates:
        if os.path.exists(fp):
            try:
                return ImageFont.truetype(fp, size_px)
            except Exception:
                pass
    return ImageFont.load_default(size=size_px)


def _text_to_cross_section(text: str, font_size_mm: float):
    """Render text to a PIL bitmap and trace contours → CrossSection centred at origin."""
    import cv2
    import manifold3d as mf
    from PIL import Image, ImageDraw

    px_per_mm = TEXT_DPI / 25.4
    font_size_px = max(8, int(font_size_mm * px_per_mm))
    pad_px = 8

    font = _load_font(font_size_px)
    bbox = font.getbbox(text)
    tw = bbox[2] - bbox[0]
    th = bbox[3] - bbox[1]

    img_w = tw + 2 * pad_px
    img_h = th + 2 * pad_px
    img = Image.new('L', (img_w, img_h), 255)
    draw = ImageDraw.Draw(img)
    draw.text((pad_px - bbox[0], pad_px - bbox[1]), text, fill=0, font=font)

    arr = np.array(img)
    _, binary = cv2.threshold(arr, 127, 255, cv2.THRESH_BINARY_INV)

    contours, hierarchy = cv2.findContours(binary, cv2.RETR_CCOMP, cv2.CHAIN_APPROX_SIMPLE)
    if not contours or hierarchy is None:
        return None

    hierarchy = hierarchy[0]
    cx_px = img_w / 2.0
    cy_px = img_h / 2.0

    polys = []
    for i, cnt in enumerate(contours):
        pts = cnt.reshape(-1, 2).astype(np.float64)
        if len(pts) < 3:
            continue
        pts[:, 0] = (pts[:, 0] - cx_px) / px_per_mm
        pts[:, 1] = -(pts[:, 1] - cy_px) / px_per_mm  # flip y
        polys.append(pts)

    if not polys:
        return None

    # EvenOdd handles holes in letters (O, A, B, etc.) automatically
    cs = mf.CrossSection(polys, mf.FillRule.EvenOdd)
    return cs if cs.area() > 0 else None


def _point_in_polygon(px: float, py: float, pts: list[tuple[float, float]]) -> bool:
    """ray-casting point-in-polygon test"""
    inside = False
    for (xi, yi), (xj, yj) in zip(pts, pts[-1:] + pts[:-1]):
        if ((yi > py) != (yj > py)) and (px < (xj - xi) * (py - yi) / (yj - yi) + xi):
            inside = not inside
    return inside


def _pocket_depth_at(
    x: float,
    y: float,
    polygons: list[ScaledPolygon],
    config,
    max_depth: float,
) -> float:
    """Depth of the tool pocket at a layout position, 0 on the bin surface.

    Interior rings are islands that stay at the surface. Where pockets
    overlap, the deepest one sets the floor."""
    def depth_in(poly: ScaledPolygon) -> float:
        shallow, deep = _pocket_depths(poly, config, max_depth)
        if poly.relief is not None:
            return max(0.0, deep - float(poly.relief.underside(x, y, config.cutout_clearance)))
        if deep == shallow:
            return shallow
        nx, ny, offset = _deep_side(poly, config, max_depth)
        return deep if x * nx + y * ny > offset else shallow

    return max(
        (
            depth_in(poly)
            for poly in polygons
            if _point_in_polygon(x, y, poly.points_mm)
            and not any(_point_in_polygon(x, y, ring) for ring in poly.interior_rings_mm)
        ),
        default=0.0,
    )


def _make_text_labels(
    config: GenerateRequest,
    wall_top_z: float,
    emboss_only: bool,
    offset_x: float,
    offset_y: float,
    max_depth: float,
    polygons: list[ScaledPolygon],
):
    """Build manifold solids for text labels. Returns (recessed_cutter, embossed_body).

    A label sits on the floor of the pocket its centre is in, or on the bin
    surface at wall_top_z.
    """
    import manifold3d as mf

    recessed = []
    embossed = []

    for tl in (config.text_labels or []):
        if not _label_in_enabled_cell(config, tl.x, tl.y):
            continue

        cs = _text_to_cross_section(tl.text, tl.font_size)
        if cs is None:
            continue

        try:
            lx = tl.x + offset_x
            ly = -(tl.y + offset_y)

            depth = _pocket_depth_at(tl.x, tl.y, polygons, config, max_depth)
            base_z = wall_top_z - depth
            # on a shaped floor the text reaches down to the lowest point, so none
            # of it hangs, and recessed text is open to above, so none is buried
            deepest = max((
                _pocket_depths(poly, config, max_depth)[1] for poly in polygons
                if poly.relief is not None and depth > 0 and _point_in_polygon(tl.x, tl.y, poly.points_mm)
            ), default=0.0)
            root = max(0.0, deepest - depth)
            above = depth if deepest else 0.0

            if tl.emboss:
                solid = (
                    mf.Manifold.extrude(cs, tl.depth + root)
                    .rotate((0.0, 0.0, -tl.rotation))
                    .translate((lx, ly, base_z - root))
                )
                embossed.append(solid)
            else:
                cutter = (
                    mf.Manifold.extrude(cs, tl.depth + 0.01 + above)
                    .rotate((0.0, 0.0, -tl.rotation))
                    .translate((lx, ly, base_z - tl.depth - 0.01))
                )
                recessed.append(cutter)
        except Exception as e:
            logger.warning("text label '%s' failed: %s", tl.text, e)

    recessed_union = (
        mf.Manifold.batch_boolean(recessed, mf.OpType.Add) if recessed else None
    )
    embossed_union = (
        mf.Manifold.batch_boolean(embossed, mf.OpType.Add) if embossed else None
    )
    return recessed_union, embossed_union


def _split_rings(
    pts: list[tuple], holes: list[list[tuple]], half_plane
) -> list[tuple[list[tuple], list[list[tuple]]]]:
    """a ring set cut along the edge of a half-plane, one ring set per piece."""
    from shapely.geometry import Polygon as _SPoly
    from shapely.validation import make_valid

    shape = _SPoly(pts, holes=holes)
    if not shape.is_valid:
        shape = make_valid(shape)
    return [
        (list(p.exterior.coords[:-1]), [list(i.coords[:-1]) for i in p.interiors])
        for side in (shape.intersection(half_plane), shape.difference(half_plane))
        for p in _polygon_parts(side)
    ]


def _shrink_rings(
    pts: list[tuple], holes: list[list[tuple]], amount: float
) -> list[tuple[list[tuple], list[list[tuple]]]]:
    """inward offset of a ring set. returns one ring set per resulting piece;
    a narrow neck can split the shape and every piece must survive.
    mitre join so convex corners stay sharp and match the pocket walls."""
    from shapely.geometry import Polygon as _SPoly
    from shapely.validation import make_valid

    sp = _SPoly(pts, holes=holes)
    if not sp.is_valid:
        sp = make_valid(sp)
    shrunk = sp.buffer(-amount, join_style=2)
    if shrunk.is_empty:
        return []
    if shrunk.geom_type == "Polygon":
        pieces = [shrunk]
    else:
        pieces = [
            g for g in getattr(shrunk, "geoms", [])
            if g.geom_type == "Polygon" and not g.is_empty
        ]
    return [
        (list(p.exterior.coords[:-1]), [list(i.coords[:-1]) for i in p.interiors])
        for p in pieces
    ]


# ── export helpers ────────────────────────────────────────────────────────────

def _manifold_to_trimesh(m):
    import trimesh

    mesh = m.to_mesh()
    verts = mesh.vert_properties[:, :3].astype(np.float64)
    faces = mesh.tri_verts.astype(np.int64)
    tm = trimesh.Trimesh(vertices=verts, faces=faces, process=False)
    # Merge near-duplicate vertices before dropping degenerate faces at boolean
    # seams. Trimesh groups vertices by coordinates rounded to this precision;
    # three decimal places welds the observed seam gaps on affected exports.
    # The 0.001mm coordinate grid is far below FDM print resolution.
    tm.merge_vertices(digits_vertex=3)
    # drop zero-area faces, then clean up orphaned vertices
    mask = tm.nondegenerate_faces()
    tm.update_faces(mask)
    tm.remove_unreferenced_vertices()
    return tm


def _export_stl(m, path: str) -> None:
    tm = _manifold_to_trimesh(m)
    tm.export(path)


def _export_3mf(bin_m, text_m, path: str) -> None:
    import trimesh

    scene = trimesh.Scene()
    scene.add_geometry(_manifold_to_trimesh(bin_m), node_name='bin', geom_name='bin')
    scene.add_geometry(_manifold_to_trimesh(text_m), node_name='text', geom_name='text')
    data = scene.export(file_type='3mf')
    with open(path, 'wb') as f:
        f.write(data)


# ── main generator class ──────────────────────────────────────────────────────

class ManifoldSTLGenerator:
    def generate_bin(
        self,
        polygons: list[ScaledPolygon],
        config: GenerateRequest,
        output_path: str,
        threemf_path: str | None = None,
    ):
        """Generate bin STL using manifold3d. Returns (bin_manifold, text_manifold)."""
        import manifold3d as mf

        t0 = time.monotonic()

        bin_width = config.grid_x * GF_GRID
        bin_depth = config.grid_y * GF_GRID
        offset_x = -bin_width / 2
        offset_y = -bin_depth / 2
        wall_top_z = config.height_units * GF_HEIGHT_UNIT
        outer_w = config.grid_x * GF_GRID - 0.5
        outer_h = config.grid_y * GF_GRID - 0.5
        connect_bases = _partial_bins_connect_bases(config)
        partial_shell = _uses_partial_shell(config)

        t1 = time.monotonic()
        bin_body = _build_shell(config)
        logger.info("shell: %.2fs", time.monotonic() - t1)

        t1 = time.monotonic()
        bin_body = _add_lip_features(bin_body, config, outer_w, outer_h, wall_top_z)
        rim_units = (getattr(config, "rim_units", 0) or 0) if config.stacking_lip else 0
        if config.stacking_lip or rim_units > 0:
            logger.info("lip features: %.2fs", time.monotonic() - t1)

        if partial_shell:
            t1 = time.monotonic()
            top_z = _bin_top_z(config, wall_top_z)
            if connect_bases:
                disabled_cutters = _make_connect_mode_cell_cutters(config, top_z)
                if disabled_cutters:
                    bin_body = bin_body - disabled_cutters
                plates = _make_connect_mode_stability_plates(config)
                if plates:
                    bin_body = bin_body + plates
            else:
                disabled_cutters = _make_disabled_cell_cutters(config, top_z)
                if disabled_cutters:
                    bin_body = bin_body - disabled_cutters
            logger.info("partial bins: %.2fs", time.monotonic() - t1)

        # collect remaining cutters (pocket, magnets, finger holes, text) and
        # subtract them in one pass to avoid sequential z-plane imprecision
        cutters: list = []

        if config.magnets and not config.half_grid_base:
            cutters.append(_make_magnet_holes(config))

        max_depth = _max_pocket_depth(config)
        if polygons:
            t1 = time.monotonic()
            cutouts = _make_polygon_cutouts(polygons, config, wall_top_z, max_depth, offset_x, offset_y)
            if cutouts:
                cutters.append(cutouts)
            logger.info("polygon cutouts (%d): %.2fs", len(polygons), time.monotonic() - t1)

            t1 = time.monotonic()
            fholes = _make_finger_holes(polygons, config, wall_top_z, max_depth, offset_x, offset_y)
            if fholes:
                cutters.append(fholes)
            logger.info("finger holes: %.2fs", time.monotonic() - t1)

            grips = _make_grips(polygons, config, wall_top_z, max_depth, offset_x, offset_y)
            if grips:
                cutters.append(grips)
            slots = _make_slots(polygons, config, wall_top_z, max_depth, offset_x, offset_y)
            if slots:
                cutters.append(slots)

            chamfer_size = getattr(config, 'cutout_chamfer', 0.0)
            if chamfer_size > 0:
                t1 = time.monotonic()
                chamfers = _make_chamfer_cutouts(polygons, config, wall_top_z, chamfer_size, max_depth, offset_x, offset_y)
                if chamfers:
                    cutters.append(chamfers)
                fh_chamfers = _make_finger_hole_chamfers(polygons, config, wall_top_z, chamfer_size, max_depth, offset_x, offset_y)
                if fh_chamfers:
                    cutters.append(fh_chamfers)
                logger.info("chamfer cutouts: %.2fs", time.monotonic() - t1)

        # text labels (recessed cutters + embossed body additions).
        text_body = None
        if config.text_labels:
            t1 = time.monotonic()
            recessed, embossed = _make_text_labels(
                config,
                wall_top_z,
                False,
                offset_x,
                offset_y,
                max_depth,
                polygons or [],
            )
            if recessed:
                cutters.append(recessed)
            if embossed and not embossed.is_empty():
                text_body = embossed
            logger.info("text labels: %.2fs", time.monotonic() - t1)

        # single boolean subtraction for all cutters
        if cutters:
            t1 = time.monotonic()
            all_cutters = mf.Manifold.batch_boolean(cutters, mf.OpType.Add)
            bin_body = bin_body - all_cutters
            logger.info("subtract all cutters: %.2fs", time.monotonic() - t1)

        if config.finger_slots or any(poly.relief is not None or poly.grips for poly in polygons or []):
            # a bevel can meet a shaped floor or a grip in slivers thinner than the
            # export's vertex welding, which would open cracks there
            bin_body = bin_body.simplify(0.003)

        logger.info("total generate_bin: %.2fs", time.monotonic() - t0)

        # export STL
        t1 = time.monotonic()
        if text_body:
            combined = bin_body + text_body
            _export_stl(combined, output_path)
        else:
            _export_stl(bin_body, output_path)
        logger.info("export_stl: %.2fs", time.monotonic() - t1)

        # 3MF export (multi-colour)
        if text_body and threemf_path:
            try:
                _export_3mf(bin_body, text_body, threemf_path)
            except Exception:
                logger.warning("3MF export failed, skipping", exc_info=True)

        return bin_body, text_body

    def generate_insert(
        self,
        polygons: list[ScaledPolygon],
        config,
        output_path: str,
        offset_x: float,
        offset_y: float,
    ) -> bool:
        import manifold3d as mf

        insert_height = getattr(config, 'insert_height', 1.0)
        # the insert must drop into the pocket cut from the same outline; FDM
        # bias makes pockets undersized and positives oversized, so shrink
        fit_clearance = getattr(config, 'insert_clearance', 0.2)
        shapes = []
        failed = 0
        for poly in polygons:
            shifted = [
                (p[0] + offset_x, -(p[1] + offset_y))
                for p in poly.points_mm
            ]
            if len(shifted) < 3:
                logger.warning("insert: skipping polygon %s (%d points)", poly.id, len(shifted))
                failed += 1
                continue
            shifted_holes = []
            for hole in (poly.interior_rings_mm or []):
                shifted_hole = [
                    (p[0] + offset_x, -(p[1] + offset_y))
                    for p in hole
                ]
                if len(shifted_hole) >= 3:
                    shifted_holes.append(shifted_hole)
            ring_sets = [(shifted, shifted_holes)]
            if poly.depth_divider is not None:
                max_depth = _max_pocket_depth(config)
                shallow, deep = _pocket_depths(poly, config, max_depth)
                if deep > shallow:
                    # each floor gets its own piece; one piece cannot lie on both
                    half = _shallow_half_plane(poly, config, max_depth, offset_x, offset_y)
                    ring_sets = _split_rings(shifted, shifted_holes, half)
            if fit_clearance > 0:
                ring_sets = [
                    piece for pts, holes in ring_sets for piece in _shrink_rings(pts, holes, fit_clearance)
                ]
                if not ring_sets:
                    logger.warning("insert: polygon %s vanished at %.2fmm fit clearance", poly.id, fit_clearance)
                    failed += 1
                    continue
            made = 0
            try:
                for piece_pts, piece_holes in ring_sets:
                    rings = _shapely_to_cross_sections(piece_pts, piece_holes)
                    if not rings:
                        continue
                    has_holes = len(rings) > 1
                    cs = mf.CrossSection(rings, mf.FillRule.EvenOdd) if has_holes else mf.CrossSection(rings)
                    if cs.area() <= 0:
                        cs = mf.CrossSection([r[::-1] for r in rings], mf.FillRule.EvenOdd if has_holes else mf.FillRule.Positive)
                    if cs.area() > 0:
                        shapes.append(mf.Manifold.extrude(cs, insert_height))
                        made += 1
                if made == 0:
                    logger.warning("insert: empty cross-section for polygon %s", poly.id)
                    failed += 1
            except Exception as e:
                logger.warning("insert polygon %s failed: %s", poly.id, e)
                failed += 1

        if not shapes:
            logger.error("insert generation produced no shapes (%d polygons, %d failed)", len(polygons), failed)
            return False

        combined = mf.Manifold.batch_boolean(shapes, mf.OpType.Add)
        _export_stl(combined, output_path)
        logger.info("insert: exported %d shapes to %s", len(shapes), output_path)
        return True

    def generate_fit_test(self, polygons: list[ScaledPolygon], config) -> bytes | None:
        """STL of a thin frame around each tool pocket, for checking the fit.

        The openings are the bin's own pocket outlines, clearance and interior
        clipping included, cut right through. Islands would be loose pieces and
        cutouts would open the frame, so both are left out. Returns None when
        no pocket is inside the bin.
        """
        import manifold3d as mf
        from shapely.geometry import Polygon as _SPoly
        from shapely.ops import unary_union

        offset_x = -config.grid_x * GF_GRID / 2
        offset_y = -config.grid_y * GF_GRID / 2
        interior_rect = _interior_clip_rect(config)
        openings = []
        for poly in polygons:
            shifted = [(p[0] + offset_x, -(p[1] + offset_y)) for p in poly.points_mm]
            if len(shifted) < 3:
                continue
            exterior, _ = _clip_to_interior(shifted, [], interior_rect)
            if len(exterior) >= 3:
                openings.append(_SPoly(exterior).buffer(0))
        if not openings:
            return None

        # subtract every pocket, so a neighbour's border never intrudes
        pockets = unary_union(openings)
        frame = pockets.buffer(FIT_TEST_BORDER_MM, quad_segs=8).difference(pockets)
        rings = [
            np.array(ring.coords[:-1], dtype=np.float64)
            for part in getattr(frame, "geoms", [frame])
            for ring in (part.exterior, *part.interiors)
        ]
        body = mf.Manifold.extrude(mf.CrossSection(rings, mf.FillRule.EvenOdd), FIT_TEST_HEIGHT_MM)
        return _manifold_to_trimesh(body).export(file_type="stl")

    @staticmethod
    def _compute_split_points(total_mm: float, grid_count: float, bed_size: float) -> list[float]:
        """Split points relative to bin centre for one axis.

        Uses half-grid (21mm) granularity so fractional bins split cleanly.
        """
        if bed_size <= 0 or total_mm <= bed_size:
            return []
        import math as _m
        # work in half-units for split granularity
        half_units = int(grid_count * 2)
        max_halves = max(1, int(bed_size // GF_HALF_GRID))
        num_pieces = _m.ceil(half_units / max_halves)
        base = half_units // num_pieces
        extra = half_units % num_pieces
        sizes = [base + (1 if i < extra else 0) for i in range(num_pieces)]
        points = []
        pos = -total_mm / 2
        for s in sizes[:-1]:
            pos += s * GF_HALF_GRID
            points.append(pos)
        return points

    def split_bin(
        self,
        bin_body,
        text_body,
        config: GenerateRequest,
        bed_size: float,
        output_dir: str,
        session_id: str,
    ) -> list[str]:
        """Split completed bin into bed-sized pieces. Returns list of output paths."""
        import math

        span_x, span_y = (
            (config.grid_x, config.grid_y)
            if _partial_bins_connect_bases(config)
            else _effective_grid_span(config)
        )
        bin_width = span_x * GF_GRID
        bin_depth = span_y * GF_GRID

        fits_diagonal = (bin_width + bin_depth) / math.sqrt(2) <= bed_size
        if fits_diagonal:
            return []

        x_cuts = self._compute_split_points(config.grid_x * GF_GRID, config.grid_x, bed_size)
        y_cuts = self._compute_split_points(config.grid_y * GF_GRID, config.grid_y, bed_size)

        if not x_cuts and not y_cuts:
            return []

        part = bin_body + text_body if text_body else bin_body

        x_pieces = self._split_along_axis(part, x_cuts, axis='x')
        pieces = []
        for xp in x_pieces:
            pieces.extend(self._split_along_axis(xp, y_cuts, axis='y'))

        paths = []
        for i, piece in enumerate(pieces):
            path = f"{output_dir}/{session_id}_part{i + 1}.stl"
            _export_stl(piece, path)
            paths.append(path)

        return paths

    def export_separated_parts(
        self,
        bin_body,
        text_body,
        output_dir: str,
        session_id: str,
    ) -> list[str]:
        """Export each disconnected manifold volume as its own STL file."""
        part = bin_body + text_body if text_body and not text_body.is_empty() else bin_body
        pieces = [p for p in part.decompose() if not p.is_empty()]
        if len(pieces) < 2:
            return []

        paths = []
        for i, piece in enumerate(pieces):
            path = f"{output_dir}/{session_id}_part{i + 1}.stl"
            _export_stl(piece, path)
            paths.append(path)
        return paths

    def export_split_parts(
        self,
        bin_body,
        text_body,
        config: GenerateRequest,
        bed_size: float,
        output_dir: str,
        session_id: str,
    ) -> list[str]:
        """Export per-piece STLs for disconnected partial bins or bed-sized splits."""
        if _exports_separated_partial_parts(config):
            paths = self.export_separated_parts(bin_body, text_body, output_dir, session_id)
            if paths:
                return paths
        if bed_size > 0:
            return self.split_bin(bin_body, text_body, config, bed_size, output_dir, session_id)
        return []

    @staticmethod
    def _split_along_axis(part, cut_points: list[float], axis: str) -> list:
        if not cut_points:
            return [part]

        # normal vector for cut plane
        normal = (1.0, 0.0, 0.0) if axis == 'x' else (0.0, 1.0, 0.0)
        pieces = []
        remainder = part

        # split_by_plane returns the far side first. Working from the far end
        # leaves everything still to be cut in the remainder; the near end
        # would hand over all later pieces as one part.
        for cut in sorted(cut_points, reverse=True):
            top, bottom = remainder.split_by_plane(normal, cut)
            if not top.is_empty():
                pieces.append(top)
            remainder = bottom

        if not remainder.is_empty():
            pieces.append(remainder)

        return pieces
