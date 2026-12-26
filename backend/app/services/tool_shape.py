"""how high a tool's underside and top are, and where.

a tool's shape is recorded as it lies on the table: for places across its
outline, the height of its lowest and highest surface above the table. the
pocket floor follows the lowest surface, and everything above it is open, so a
tool always lifts straight out whatever its sides do.

a 3D model gives a grid of heights. a side photo gives heights along one
direction, taken to hold right across the tool.
"""
from __future__ import annotations

import base64
import math
import zlib
from dataclasses import dataclass
from functools import cached_property

import cv2
import numpy as np
from scipy.ndimage import distance_transform_edt

from app.models.schemas import Point, ProfilePoint, SideProfile, Tool, ToolShape, ToolShapeView
from app.services.geometry import optimal_rotation_angle

Affine = tuple[float, float, float, float, float, float]

# heights are stored as whole hundredths of a millimetre
HEIGHT_STEP_MM = 0.01
OUTSIDE = -1
# most an outline's points may miss a rigid move or scaling and still count as one
SAME_OUTLINE_MM = 0.01


# matrix (a, b, c, d, e, f) maps (x, y) to (a*x + c*y + e, b*x + d*y + f), as in the frontend's affine.ts

def apply(m, x, y):
    a, b, c, d, e, f = m
    return a * x + c * y + e, b * x + d * y + f


def compose(outer, inner) -> Affine:
    """the map that does inner first, then outer"""
    a, b, c, d, e, f = inner
    oa, ob, oc, od, _, _ = outer
    x, y = apply(outer, e, f)
    return oa * a + oc * b, ob * a + od * b, oa * c + oc * d, ob * c + od * d, x, y


def invert(m) -> Affine:
    a, b, c, d, e, f = m
    det = a * d - b * c
    if abs(det) < 1e-12:
        raise ValueError("transform cannot be inverted")
    ia, ib, ic, id_ = d / det, -b / det, -c / det, a / det
    return ia, ib, ic, id_, -(ia * e + ic * f), -(ib * e + id_ * f)


def encode_heights(bottom: np.ndarray, top: np.ndarray) -> str:
    """both grids as text. places outside the tool are inf in bottom."""
    outside = ~np.isfinite(bottom)
    stacked = np.stack([bottom, top])
    grid = np.where(outside, OUTSIDE, np.round(np.where(outside, 0, stacked) / HEIGHT_STEP_MM)).astype("<i2")
    # neighbours are alike, so differences pack far smaller
    return base64.b64encode(zlib.compress(np.diff(grid, axis=2, prepend=0).astype("<i2").tobytes(), 9)).decode()


def decode_heights(shape: ToolShape) -> tuple[np.ndarray, np.ndarray]:
    size = 2 * shape.rows * shape.cols * 2
    unpacked = zlib.decompressobj().decompress(base64.b64decode(shape.heights), size + 1)
    if len(unpacked) != size:
        raise ValueError("stored heights do not match their grid")
    steps = np.frombuffer(unpacked, "<i2").reshape(2, shape.rows, shape.cols)
    grid = np.cumsum(steps, axis=2, dtype=np.int64)
    # tops wrap past 327 mm only for data this module did not write
    heights = np.where(grid == OUTSIDE, np.inf, grid * HEIGHT_STEP_MM)
    return heights[0], heights[1]


def long_side_angle(points: list[Point]) -> float:
    """direction of the outline's long side, in degrees from its x axis, in (-90, 90]"""
    angle = -optimal_rotation_angle([(p.x, p.y) for p in points]) % 180
    return angle - 180 if angle > 90 else angle


def shape_from_profile(profile: SideProfile, points: list[Point]) -> ToolShape:
    """a side profile laid along an outline."""
    angle = math.radians(profile.angle if profile.angle is not None else long_side_angle(points))
    nx, ny = math.cos(angle), math.sin(angle)
    along = [p.x * nx + p.y * ny for p in points]
    low, length = min(along), max(along) - min(along)
    if length <= 0:
        raise ValueError("this tool has no outline to lay a profile along")
    return ToolShape(
        source="side",
        height_mm=max(p.top for p in profile.points),
        # the second column only has to make the map invertible
        transform=[nx * length, ny * length, -ny, nx, nx * low, ny * low],
        profile=profile.points,
    )


@dataclass(frozen=True)
class Relief:
    """a tool's shape placed in a layout."""

    shape: ToolShape
    to_layout: Affine

    @cached_property
    def _to_shape(self) -> Affine:
        return invert(self.to_layout)

    @cached_property
    def _grid(self) -> tuple[np.ndarray, np.ndarray]:
        """undersides, and the same with the places outside the tool taken from the nearest one inside"""
        bottom, _ = decode_heights(self.shape)
        outside = np.isinf(bottom)
        if outside.all():
            raise ValueError("shape has no heights")
        nearest = distance_transform_edt(outside, return_distances=False, return_indices=True)
        return bottom, bottom[tuple(nearest)]

    def _model_underside(self, x: np.ndarray, y: np.ndarray, nearest: bool) -> np.ndarray:
        """between grid places by interpolation, or the lowest one at the tool's edge"""
        grid = self._grid[1 if nearest else 0]
        rows, cols = grid.shape
        u, v = apply(self._to_shape, x, y)
        inside = (u >= 0) & (u <= cols - 1) & (v >= 0) & (v <= rows - 1)
        u, v = np.clip(u, 0, cols - 1), np.clip(v, 0, rows - 1)
        i, j = np.minimum(u.astype(int), max(cols - 2, 0)), np.minimum(v.astype(int), max(rows - 2, 0))
        i1, j1 = np.minimum(i + 1, cols - 1), np.minimum(j + 1, rows - 1)
        p, q = u - i, v - j
        corners = np.stack([grid[j, i], grid[j, i1], grid[j1, i], grid[j1, i1]])
        weights = np.stack([(1 - p) * (1 - q), p * (1 - q), (1 - p) * q, p * q])
        lowest = corners.min(axis=0)
        whole = np.isfinite(corners).all(axis=0)
        value = np.where(whole, (np.where(whole, corners, 0) * weights).sum(axis=0), lowest)
        return value if nearest else np.where(inside, value, np.inf)

    def underside(self, x, y, reach: float) -> np.ndarray:
        """lowest height of the tool within `reach` mm of each layout position,
        so a floor cut to it leaves that much room sideways as well. further out
        than that it carries on at the tool's nearest height."""
        x, y = np.asarray(x, dtype=float), np.asarray(y, dtype=float)
        side = self.shape.source == "side"

        def heights(px, py):
            if side:
                at, _ = apply(self._to_shape, px, py)
                points = self.shape.profile
                return np.interp(at, [p.at for p in points], [p.bottom for p in points])
            return self._model_underside(px, py, nearest=False)

        lowest = heights(x, y)
        spacing = max(0.5, reach / 4)
        for ring in range(1, math.ceil(reach / spacing - 1e-9) + 1):
            r = min(reach, ring * spacing)
            count = max(8, math.ceil(2 * math.pi * r / spacing))
            for k in range(count):
                a = 2 * math.pi * k / count
                lowest = np.minimum(lowest, heights(x + r * math.cos(a), y + r * math.sin(a)))
        missing = np.isinf(lowest)
        if missing.any():
            lowest = np.where(missing, self._model_underside(x, y, nearest=True), lowest)
        return lowest


def _colours(share: np.ndarray) -> np.ndarray:
    """dark blue for the table to pale yellow for the top, readable on light and dark pages"""
    stops = np.array([(30, 64, 120), (60, 140, 140), (250, 214, 110)], dtype=float)
    return np.stack([np.interp(share, [0, 0.5, 1], stops[:, k]) for k in range(3)], axis=-1)


def view_shape(tool: Tool) -> ToolShapeView:
    """the shape under the tool's outline, for checking how the two line up"""
    shape = tool.shape
    if shape is None or len(tool.points) < 3:
        raise ValueError("this tool has no shape")
    outline = np.array([(p.x, p.y) for p in tool.points])
    angle = long_side_angle(tool.points)
    direction = np.array([math.cos(math.radians(angle)), math.sin(math.radians(angle))])
    along = outline @ direction
    low, length = float(along.min()), float(np.ptp(along))

    margin = 4.0
    x0, y0 = outline.min(axis=0) - margin
    width, depth = np.ptp(outline, axis=0) + 2 * margin
    step = max(width, depth) / 500
    xs, ys = np.arange(x0, x0 + width, step) + step / 2, np.arange(y0, y0 + depth, step) + step / 2
    grid_x, grid_y = np.meshgrid(xs, ys)
    relief = Relief(shape, tuple(shape.transform))
    if shape.source == "side":
        bottom = relief.underside(grid_x, grid_y, 0)
        ring = np.round((outline - (x0, y0)) / step).astype(np.int32)
        inside = cv2.fillPoly(np.zeros(grid_x.shape, np.uint8), [ring], 1) > 0
        section = shape.profile
        angle = math.degrees(math.atan2(shape.transform[1], shape.transform[0]))
        length = math.hypot(shape.transform[0], shape.transform[1])
    else:
        # the nearest measured place, so the edge is drawn where the model ends
        heights, _ = decode_heights(shape)
        col, row = (np.round(v).astype(int) for v in apply(invert(shape.transform), grid_x, grid_y))
        on_grid = (col >= 0) & (col < shape.cols) & (row >= 0) & (row < shape.rows)
        bottom = np.where(
            on_grid, heights[row.clip(0, shape.rows - 1), col.clip(0, shape.cols - 1)], np.inf
        )
        inside = np.isfinite(bottom)
        section = _model_section(shape, direction, low, length)
    share = np.where(inside, np.where(inside, bottom, 0) / shape.height_mm, 0).clip(0, 1)
    picture = np.dstack([_colours(share)[..., ::-1], np.where(inside, 255, 0)]).astype(np.uint8)
    png = cv2.imencode(".png", picture)[1].tobytes()
    return ToolShapeView(
        section=section, length_mm=round(length, 2), angle=round(angle, 2), height_mm=shape.height_mm,
        map=f"data:image/png;base64,{base64.b64encode(png).decode()}",
        map_box=(float(x0), float(y0), float(width), float(depth)),
    )


def _model_section(shape: ToolShape, direction: np.ndarray, low: float, length: float) -> list[ProfilePoint]:
    bottom, top = decode_heights(shape)
    rows, cols = np.nonzero(np.isfinite(bottom))
    x, y = apply(shape.transform, cols, rows)
    at = (x * direction[0] + y * direction[1] - low) / length
    slots = 120
    slot = np.clip(np.round(at * slots), 0, slots).astype(int)
    lowest, highest = np.full(slots + 1, np.inf), np.full(slots + 1, -np.inf)
    np.minimum.at(lowest, slot, bottom[rows, cols])
    np.maximum.at(highest, slot, top[rows, cols])
    return [
        ProfilePoint(at=k / slots, bottom=round(float(lowest[k]), 2), top=round(float(highest[k]), 2))
        for k in np.flatnonzero(np.isfinite(lowest))
    ]


def _mean(points: list[Point]) -> tuple[float, float]:
    return sum(p.x for p in points) / len(points), sum(p.y for p in points) / len(points)


def placed_relief(tool: Tool, placed: list[Point], rotation: float) -> Relief | None:
    """the tool's shape where its outline was placed, by the map sync_placed_tools uses"""
    if tool.shape is None or not tool.points or not placed:
        return None
    lib_x, lib_y = _mean(tool.points)
    x, y = _mean(placed)
    cos, sin = math.cos(math.radians(rotation)), math.sin(math.radians(rotation))
    onto_layout = (cos, sin, -sin, cos, x - cos * lib_x + sin * lib_y, y - sin * lib_x - cos * lib_y)
    return Relief(tool.shape, compose(onto_layout, tool.shape.transform))


def _outline_move(old: list[Point], new: list[Point]) -> Affine | None:
    """the turn, flip, move or scaling that takes one outline to the other, if one does"""
    if len(old) != len(new) or len(old) < 3:
        return None
    a = np.array([(p.x, p.y, 1.0) for p in old])
    b = np.array([(p.x, p.y) for p in new])
    fit, *_ = np.linalg.lstsq(a, b, rcond=None)
    (ax, bx), (cx, dx), (ex, fx) = fit
    # the columns of a turn, flip or even scaling are square to each other and equally long
    size = math.hypot(ax, bx)
    square = abs(ax * cx + bx * dx) < 1e-3 * size**2 and abs(math.hypot(cx, dx) - size) < 1e-3 * size
    if size < 1e-6 or not square or np.abs(a @ fit - b).max() > SAME_OUTLINE_MM:
        return None
    return float(ax), float(bx), float(cx), float(dx), float(ex), float(fx)


def _any_outline_move(old: list[Point], new: list[Point]) -> Affine | None:
    # the editor turns a flipped outline's points round, so it keeps its direction
    return _outline_move(old, new) or _outline_move(old, new[::-1])


def follow_outline(
    shape: ToolShape,
    old_points: list[Point], new_points: list[Point],
    old_photo: list[float] | None, new_photo: list[float] | None,
) -> ToolShape:
    """the shape after an edit to the outline it lies under. turning, flipping,
    moving or scaling the outline takes the shape along; moving single points
    leaves it. the photo's transform makes the same moves, and the editor sends
    one for tools without a photo too. it shows a move even when points were
    edited in the same save, or when an even outline looks the same after it."""
    move = None
    if old_photo and new_photo and len(old_photo) == len(new_photo) == 6:
        try:
            move = compose(new_photo, invert(old_photo))
        except ValueError:
            pass
    if move is None:
        move = _any_outline_move(old_points, new_points)
    if move is None:
        return shape
    return shape.model_copy(update={"transform": list(compose(move, shape.transform))})
