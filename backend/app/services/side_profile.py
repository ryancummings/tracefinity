"""read a tool's height profile from a photo of its side.

the photo needs no sheet of paper: the traced outline already gives the
tool's length, and the tool in the photo is that long too. the table is the
line the tool stands on, which levels the photo as well.
"""
from __future__ import annotations

import math

import numpy as np
from shapely.geometry import LineString
from shapely.geometry import Polygon as ShapelyPolygon

from app.models.schemas import MAX_TOOL_HEIGHT_MM, Point, ProfilePoint, SidePhotoResponse, SideProfile
from app.services.outline_ops import OutlineOpError
from app.services.tool_shape import long_side_angle

SAMPLES = 240
# heights closer to a straight line than this are dropped
PROFILE_TOLERANCE_MM = 0.4
# closer to the table than this counts as touching it
CONTACT_MM = 0.6
# a photo is held roughly level; a steeper table line means a bad outline
MAX_TILT_DEGREES = 30.0
CLEAR_DIRECTION_MARGIN = 0.15


def _stand_line(outline: ShapelyPolygon) -> tuple[np.ndarray, np.ndarray]:
    """the two points the tool stands on: the lower edge of its hull under its middle"""
    hull = np.array(outline.convex_hull.exterior.coords[:-1])
    middle = outline.centroid.x
    best = None
    for p, q in zip(hull, np.roll(hull, -1, axis=0)):
        left, right = (p, q) if p[0] < q[0] else (q, p)
        if not left[0] <= middle <= right[0] or right[0] - left[0] < 1e-9:
            continue
        y = left[1] + (right[1] - left[1]) * (middle - left[0]) / (right[0] - left[0])
        # photo y runs down, so the lowest edge has the largest y
        if best is None or y > best[0]:
            best = y, left, right
    if best is None:
        raise OutlineOpError("the tool in this photo has no underside")
    return best[1], best[2]


def _across(shape: ShapelyPolygon, x: float) -> tuple[float, float] | None:
    _, low, _, high = shape.bounds
    cut = shape.intersection(LineString([(x, low - 1), (x, high + 1)]))
    if cut.is_empty:
        return None
    return cut.bounds[1], cut.bounds[3]


def _thin(at: np.ndarray, bottom: np.ndarray, top: np.ndarray) -> list[int]:
    """places to keep so that lines between them stay within tolerance of both edges"""
    keep = {0, len(at) - 1}
    spans = [(0, len(at) - 1)]
    while spans:
        i, j = spans.pop()
        if j - i < 2:
            continue
        inner = slice(i + 1, j)
        miss = np.zeros(j - i - 1)
        for edge in (bottom, top):
            line = np.interp(at[inner], [at[i], at[j]], [edge[i], edge[j]])
            miss = np.maximum(miss, np.abs(edge[inner] - line))
        worst = int(np.argmax(miss))
        if miss[worst] > PROFILE_TOLERANCE_MM:
            k = i + 1 + worst
            keep.add(k)
            spans += [(i, k), (k, j)]
    return sorted(keep)


def _runs_backwards(thickness: np.ndarray, points: list[Point], angle: float) -> tuple[bool, bool]:
    """whether the photo shows the tool's far end first, judged by where the
    tool is wide, and whether that is clear. thick parts are mostly wide parts."""
    turn = math.radians(-angle)
    outline = ShapelyPolygon([
        (p.x * math.cos(turn) - p.y * math.sin(turn), p.x * math.sin(turn) + p.y * math.cos(turn)) for p in points
    ]).buffer(0)
    low, _, high, _ = outline.bounds
    spans = [_across(outline, low + (high - low) * (k + 0.5) / len(thickness)) for k in range(len(thickness))]
    width = np.array([s[1] - s[0] if s else 0.0 for s in spans])
    if width.std() < 1e-6 or thickness.std() < 1e-6:
        return False, False
    onward = float(np.corrcoef(width, thickness)[0, 1])
    back = float(np.corrcoef(width, thickness[::-1])[0, 1])
    return back > onward, abs(back - onward) > CLEAR_DIRECTION_MARGIN


def read_profile(
    silhouette: list[Point], image_size: tuple[int, int], outline: list[Point],
    height_mm: float | None = None, reverse: bool | None = None,
) -> SidePhotoResponse:
    """the profile of a tool from its silhouette in a side photo. `outline` is
    its traced outline, `height_mm` a measured height that replaces the photo's."""
    side = ShapelyPolygon([(p.x, p.y) for p in silhouette]).buffer(0)
    if side.geom_type != "Polygon":
        side = max(side.geoms, key=lambda g: g.area, default=ShapelyPolygon())
    if side.is_empty:
        raise OutlineOpError("no tool found in this photo")

    left, right = _stand_line(side)
    tilt = math.atan2(right[1] - left[1], right[0] - left[0])
    if abs(math.degrees(tilt)) > MAX_TILT_DEGREES:
        raise OutlineOpError("the tool does not lie level in this photo; hold the camera upright and level")
    # along and above the table line, still in pixels
    cos, sin = math.cos(tilt), math.sin(tilt)
    level = np.array(side.exterior.coords) - left
    along = level @ (cos, sin)
    above = level @ (sin, -cos)
    start, length_px = along.min(), np.ptp(along)
    levelled = ShapelyPolygon(np.column_stack([along, above])).buffer(0)

    angle = long_side_angle(outline)
    direction = np.array([math.cos(math.radians(angle)), math.sin(math.radians(angle))])
    length_mm = float(np.ptp(np.array([(p.x, p.y) for p in outline]) @ direction))
    mm = length_mm / length_px

    # ends included, but a hair inside, where the silhouette still has height
    at = np.linspace(0, 1, SAMPLES)
    spans = [_across(levelled, start + length_px * min(max(a, 0.002), 0.998)) for a in at]
    if any(s is None for s in spans):
        raise OutlineOpError("the tool in this photo is in separate pieces")
    bottom, top = (np.maximum(np.array(edge) * mm, 0) for edge in zip(*spans))
    bottom = np.where(bottom < CONTACT_MM, 0, bottom)
    stretch = 1.0
    if height_mm is not None:
        stretch = height_mm / top.max()
        bottom, top = bottom * stretch, top * stretch
    if top.max() > MAX_TOOL_HEIGHT_MM:
        raise OutlineOpError(f"the tool in this photo would be {top.max():.0f} mm tall; check that it shows its side")

    warnings = []
    backwards, clear = _runs_backwards(top - bottom, outline, angle)
    if reverse is None:
        reverse = backwards
        if not clear:
            warnings.append("The photo does not show which end is which. Check that the profile is the right way round.")
    kept = _thin(at, bottom, top)
    points = [
        ProfilePoint(at=round(float(at[k]), 4), bottom=round(float(bottom[k]), 2), top=round(float(top[k]), 2))
        for k in kept
    ]
    # thinning can drop the place where a hollow meets the table
    if min(p.bottom for p in points) > 0:
        lowest = min(points, key=lambda p: p.bottom)
        lowest.bottom = 0.0
    # from mm along the tool and above the table to photo pixels
    origin = left + start * np.array([cos, sin])
    px, up = 1 / mm, 1 / (mm * stretch)
    photo = [px * cos, px * sin, up * sin, -up * cos, float(origin[0]), float(origin[1])]
    if reverse:
        points = [p.model_copy(update={"at": round(1 - p.at, 4)}) for p in reversed(points)]
        photo = [-photo[0], -photo[1], photo[2], photo[3],
                 photo[4] + photo[0] * length_mm, photo[5] + photo[1] * length_mm]
    return SidePhotoResponse(
        profile=SideProfile(points=points, angle=angle),
        height_mm=round(float(top.max()), 1),
        image_width=image_size[0], image_height=image_size[1],
        photo_transform=[float(v) for v in photo],
        length_mm=round(length_mm, 2),
        warnings=warnings,
    )
