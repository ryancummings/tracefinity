"""turn a 3D model of a tool into the heights a pocket floor follows.

the model is laid flat, turned and moved until its silhouette sits on the
traced outline, then measured from above and below on a grid. the outline
stays the photo's: a model decides how deep the pocket is at each place, not
how wide it is. a tool can also be made from a model alone, with the
silhouette as its outline.
"""
from __future__ import annotations

import io
import logging
import math
import zipfile
from dataclasses import dataclass

import cv2
import numpy as np
from scipy.spatial import cKDTree
from shapely import affinity
from shapely.geometry import Polygon as ShapelyPolygon

from app.models.schemas import MAX_TOOL_HEIGHT_MM, Point, ToolShape
from app.services.tool_shape import encode_heights

logger = logging.getLogger(__name__)

MODEL_FORMATS = {".stl": "stl", ".obj": "obj", ".ply": "ply", ".3mf": "3mf", ".glb": "glb"}
MAX_FACES = 1_000_000
MAX_UNPACKED_BYTES = 200 * 1024 * 1024
# as an outline can reach; a longer model is in the wrong unit
MAX_MODEL_MM = 1000.0
MIN_MODEL_MM = 5.0

# a stored grid is at most this many places, and never finer than this
MAX_GRID_PLACES = 20_000
MIN_GRID_STEP_MM = 0.5
# places measured at once, to bound memory
RASTER_CHUNK = 4_000_000

SILHOUETTE_PLACES = 40_000  # when comparing silhouettes
OUTLINE_STEP_MM = 0.2  # when the silhouette becomes the outline
OUTLINE_TOLERANCE_MM = 0.1
MIN_HOLE_AREA_MM2 = 20.0

# sizes a file's numbers may be in, as mm
UNITS = {"mm": 1.0, "cm": 10.0, "in": 25.4, "m": 1000.0}
# a model this close to the outline's size is taken to be the real size
TRUE_SIZE_TOLERANCE = 0.08
GOOD_MATCH = 0.85
# two ways up whose matches differ by less cannot be told apart
CLEAR_MATCH_MARGIN = 0.02

# rotations that point each model axis up
_UP = {
    "z": [(1, 0, 0), (0, 1, 0), (0, 0, 1)],
    "-z": [(1, 0, 0), (0, -1, 0), (0, 0, -1)],
    "y": [(1, 0, 0), (0, 0, -1), (0, 1, 0)],
    "-y": [(1, 0, 0), (0, 0, 1), (0, -1, 0)],
    "x": [(0, 0, -1), (0, 1, 0), (1, 0, 0)],
    "-x": [(0, 0, 1), (0, 1, 0), (-1, 0, 0)],
}
UP_AXES = tuple(_UP)


class ToolModelError(ValueError):
    """the file cannot be used as a model of a tool"""


@dataclass(frozen=True)
class FittedModel:
    shape: ToolShape
    up: str
    match: float | None
    scale: float
    warnings: list[str]


def load_model(content: bytes, extension: str) -> np.ndarray:
    """the model's triangles as an (n, 3, 3) array, in mm if the file says its unit."""
    import trimesh

    kind = MODEL_FORMATS.get(extension.lower())
    if kind is None:
        raise ToolModelError(f"use one of these formats: {', '.join(e[1:].upper() for e in MODEL_FORMATS)}")
    try:
        if kind == "3mf":
            with zipfile.ZipFile(io.BytesIO(content)) as archive:
                if sum(entry.file_size for entry in archive.infolist()) > MAX_UNPACKED_BYTES:
                    raise ToolModelError("this model is too large")
        scene = trimesh.load_scene(io.BytesIO(content), file_type=kind)
        unit = {"meters": 1000.0, "meter": 1000.0, "m": 1000.0, "inch": 25.4, "inches": 25.4, "in": 25.4,
                "centimeter": 10.0, "centimeters": 10.0, "cm": 10.0}.get(str(scene.units or "").lower(), 1.0)
        mesh = scene.to_mesh()
        triangles = np.asarray(mesh.triangles, dtype=np.float64) * unit
    except ToolModelError:
        raise
    except Exception as e:
        logger.info("model could not be read: %s", e)
        raise ToolModelError("this file could not be read as a 3D model") from e
    if len(triangles) == 0:
        raise ToolModelError("this file has no surfaces in it")
    if len(triangles) > MAX_FACES:
        raise ToolModelError(f"this model has {len(triangles):,} triangles; reduce it to {MAX_FACES:,} or fewer")
    if not np.isfinite(triangles).all():
        raise ToolModelError("this model has broken coordinates")
    if np.ptp(triangles.reshape(-1, 3), axis=0).max() <= 0:
        raise ToolModelError("this model has no size")
    return triangles


def _lay(triangles: np.ndarray, up: str) -> np.ndarray:
    """triangles with `up` pointing up, seen from above in the tool's frame: x right, y down, z height"""
    laid = triangles @ np.array(_UP[up], dtype=float).T
    laid[..., 1] *= -1
    return laid


def _raster(triangles: np.ndarray, step: float, pad: int = 1) -> tuple[np.ndarray, np.ndarray, float, float]:
    """lowest and highest surface over a grid of places `step` apart, with the
    x and y of its first place. inf and -inf where there is no surface."""
    flat = triangles[..., :2]
    low, high = flat.reshape(-1, 2).min(axis=0), flat.reshape(-1, 2).max(axis=0)
    cols, rows = (np.ceil((high - low) / step).astype(int) + 1 + 2 * pad).tolist()
    # centre the grid on the model, so a symmetrical tool gets a symmetrical grid
    x0, y0 = (low + high) / 2 - (np.array([cols, rows]) - 1) / 2 * step

    a, b, c = (flat[:, k] for k in range(3))
    det = (b[:, 0] - a[:, 0]) * (c[:, 1] - a[:, 1]) - (c[:, 0] - a[:, 0]) * (b[:, 1] - a[:, 1])
    # upright faces cover no place from above
    kept = np.abs(det) > 1e-12
    triangles, flat, det = triangles[kept], flat[kept], det[kept]
    first = np.ceil((flat.min(axis=1) - (x0, y0)) / step - 1e-6).astype(np.int64)
    last = np.floor((flat.max(axis=1) - (x0, y0)) / step + 1e-6).astype(np.int64)
    first, last = np.maximum(first, 0), np.minimum(last, (cols - 1, rows - 1))
    wide, tall = (np.maximum(last - first + 1, 0)).T
    counts = wide * tall

    bottom = np.full(rows * cols, np.inf)
    top = np.full(rows * cols, -np.inf)
    order = np.flatnonzero(counts)
    ends = np.cumsum(counts[order])
    start = 0
    while start < len(order):
        done = ends[start - 1] if start else 0
        # always at least one triangle, which never covers more than the grid
        stop = max(start + 1, int(np.searchsorted(ends, done + RASTER_CHUNK, side="right")))
        batch = order[start:stop]
        n = counts[batch]
        t = np.repeat(batch, n)
        nth = np.arange(n.sum()) - np.repeat(np.cumsum(n) - n, n)
        i, j = first[t, 0] + nth % wide[t], first[t, 1] + nth // wide[t]
        px, py = x0 + i * step, y0 + j * step
        p, q, r = triangles[t, 0], triangles[t, 1], triangles[t, 2]
        u = ((px - p[:, 0]) * (r[:, 1] - p[:, 1]) - (r[:, 0] - p[:, 0]) * (py - p[:, 1])) / det[t]
        v = ((q[:, 0] - p[:, 0]) * (py - p[:, 1]) - (px - p[:, 0]) * (q[:, 1] - p[:, 1])) / det[t]
        hit = (u >= -1e-6) & (v >= -1e-6) & (u + v <= 1 + 1e-6)
        z = (p[:, 2] + u * (q[:, 2] - p[:, 2]) + v * (r[:, 2] - p[:, 2]))[hit]
        place = (j * cols + i)[hit]
        np.minimum.at(bottom, place, z)
        np.maximum.at(top, place, z)
        start = stop
    return bottom.reshape(rows, cols), top.reshape(rows, cols), float(x0), float(y0)


def _silhouette(triangles: np.ndarray, step: float) -> ShapelyPolygon | None:
    """the largest piece of the model's shadow from above, holes included"""
    bottom, _, x0, y0 = _raster(triangles, step)
    covered = np.isfinite(bottom).astype(np.uint8)
    contours, tree = cv2.findContours(covered, cv2.RETR_CCOMP, cv2.CHAIN_APPROX_NONE)
    best = None
    for k, contour in enumerate(contours):
        if tree[0][k][3] >= 0 or len(contour) < 3:
            continue
        holes = [c[:, 0] for c, link in zip(contours, tree[0]) if link[3] == k and len(c) >= 3]
        part = ShapelyPolygon(contour[:, 0], holes).buffer(0)
        if best is None or part.area > best.area:
            best = part
    if best is None or best.is_empty:
        return None
    # contours run through the outermost covered places; the edge is on average half a step further out
    grown = best.buffer(0.5, join_style="mitre")
    if grown.geom_type != "Polygon":
        grown = max(grown.geoms, key=lambda g: g.area)
    return affinity.affine_transform(grown, [step, 0, 0, step, x0, y0])


def _step_for(triangles: np.ndarray, places: int) -> float:
    width, height = np.ptp(triangles[..., :2].reshape(-1, 2), axis=0)
    # a flat upright sheet has no area, but its length still has to be covered
    return max(math.sqrt(width * height / places), max(width, height) / places * 4, 1e-9)


def _spaced(shape: ShapelyPolygon, count: int) -> np.ndarray:
    ring = shape.exterior
    return np.array([ring.interpolate(k / count, normalized=True).coords[0] for k in range(count)])


def _fit_outline(silhouette: ShapelyPolygon, outline: ShapelyPolygon) -> tuple[np.ndarray, float]:
    """turn, scale and move that lay the silhouette on the outline, as a 2 x 3
    matrix, and the share of the two that then overlaps. never mirrors."""
    source = _spaced(silhouette, 300)
    target = _spaced(outline, 1500)
    tree = cKDTree(target)
    middle = np.array(silhouette.centroid.coords[0])
    goal = np.array(outline.centroid.coords[0])
    size = math.sqrt(outline.area / silhouette.area)

    def improve(matrix: np.ndarray, rounds: int) -> tuple[np.ndarray, float]:
        miss = math.inf
        for _ in range(rounds):
            moved = source @ matrix[:, :2].T + matrix[:, 2]
            distance, nearest = tree.query(moved)
            last, miss = miss, float(np.square(distance).mean())
            if last - miss < 1e-9 * max(last, 1e-9) and math.isfinite(last):
                break
            to = target[nearest]
            sc, tc = source.mean(axis=0), to.mean(axis=0)
            s, t = source - sc, to - tc
            # best similarity as one complex factor
            along = (s * t).sum()
            across = (s[:, 0] * t[:, 1] - s[:, 1] * t[:, 0]).sum()
            cos, sin = np.array([along, across]) / np.square(s).sum()
            turn = np.array([[cos, -sin], [sin, cos]])
            matrix = np.column_stack([turn, tc - turn @ sc])
        return matrix, miss

    tries = []
    for degrees in range(0, 360, 30):
        cos, sin = size * math.cos(math.radians(degrees)), size * math.sin(math.radians(degrees))
        turn = np.array([[cos, -sin], [sin, cos]])
        tries.append(improve(np.column_stack([turn, goal - turn @ middle]), 12))
    tries.sort(key=lambda t: t[1])
    best = None
    for matrix, _ in tries[:3]:
        matrix, _ = improve(matrix, 100)
        laid = affinity.affine_transform(
            silhouette, [matrix[0, 0], matrix[0, 1], matrix[1, 0], matrix[1, 1], matrix[0, 2], matrix[1, 2]]
        ).buffer(0)
        # holes are left out: a photo often traces them shut
        ours, theirs = ShapelyPolygon(laid.exterior) if laid.geom_type == "Polygon" else laid, outline
        union = ours.union(theirs).area
        overlap = ours.intersection(theirs).area / union if union else 0.0
        if best is None or overlap > best[1]:
            best = matrix, overlap
    return best


def _measured(triangles: np.ndarray) -> ToolShape:
    """the shape of a model already laid in the tool's frame, in mm"""
    triangles = triangles.copy()
    triangles[..., 2] -= triangles[..., 2].min()
    height = float(triangles[..., 2].max())
    if height <= 0:
        raise ToolModelError("this model is flat; a tool needs some thickness")
    if height > MAX_TOOL_HEIGHT_MM:
        raise ToolModelError(f"this model stands {height:.0f} mm tall; the most is {MAX_TOOL_HEIGHT_MM:g} mm")
    if np.ptp(triangles[..., :2].reshape(-1, 2), axis=0).max() > MAX_MODEL_MM:
        raise ToolModelError(f"this model is longer than {MAX_MODEL_MM:g} mm; check its unit")
    step = max(MIN_GRID_STEP_MM, _step_for(triangles, MAX_GRID_PLACES))
    bottom, top, x0, y0 = _raster(triangles, step)
    if not np.isfinite(bottom).any():
        raise ToolModelError("this model is too thin to measure")
    rows, cols = bottom.shape
    return ToolShape(
        source="model", height_mm=round(height, 2),
        transform=[step, 0.0, 0.0, step, x0, y0],
        cols=cols, rows=rows, heights=encode_heights(bottom, top),
    )


def _with_height(triangles: np.ndarray, height_mm: float | None) -> np.ndarray:
    if height_mm is None:
        return triangles
    tall = np.ptp(triangles[..., 2])
    if tall <= 0:
        raise ToolModelError("this model is flat; a tool needs some thickness")
    stretched = triangles.copy()
    stretched[..., 2] *= height_mm / tall
    return stretched


def fit_model(
    triangles: np.ndarray, points: list[Point], up: str | None = None, height_mm: float | None = None,
) -> FittedModel:
    """lay a model on a tool's outline. `up` picks which way up it lies, and
    `height_mm` replaces its height with a measured one."""
    outline = ShapelyPolygon([(p.x, p.y) for p in points]).buffer(0)
    if outline.geom_type != "Polygon":
        outline = max(outline.geoms, key=lambda g: g.area, default=ShapelyPolygon())
    if outline.is_empty:
        raise ToolModelError("this tool has no outline to lay the model on")
    outline = ShapelyPolygon(outline.exterior)

    fits = []
    for axis in [up] if up else UP_AXES:
        laid = _lay(triangles, axis)
        silhouette = _silhouette(laid, _step_for(laid, SILHOUETTE_PLACES))
        if silhouette is not None:
            matrix, match = _fit_outline(silhouette, outline)
            fits.append((match, axis, matrix))
    if not fits:
        raise ToolModelError("this model is too thin to measure")
    match, axis, matrix = max(fits, key=lambda f: f[0])

    warnings = []
    if up is None:
        # of the ways up that fit as well, keep the one the model was drawn in
        alike = [f for f in fits if f[0] > match - CLEAR_MATCH_MARGIN]
        if len(alike) > 1:
            match, axis, matrix = alike[0]
            others = ", ".join(f[1] for f in alike[1:])
            warnings.append(
                f"The outline fits this model more than one way up. It lies with its {axis} axis up; "
                f"check that, and turn it over if it is wrong (the others are {others})."
            )
    if match < GOOD_MATCH:
        warnings.append(
            f"The model covers the outline only {match:.0%}. Check that it is the same tool, "
            "lying the same way as in the photo."
        )

    size = math.hypot(matrix[0, 0], matrix[1, 0])
    unit = min(UNITS.values(), key=lambda mm: abs(math.log(size / mm)))
    true_size = abs(math.log(size / unit)) <= math.log(1 + TRUE_SIZE_TOLERANCE)
    laid = _lay(triangles, axis)
    flat = laid[..., :2] @ matrix[:, :2].T + matrix[:, 2]
    # near its real size a model's own thickness is better than one scaled by the trace's error
    laid = np.concatenate([flat, laid[..., 2:] * (unit if true_size else size)], axis=-1)
    if not true_size and height_mm is None:
        warnings.append(
            f"The model was resized {size:.3g} times to fit the outline, its thickness too. "
            "Measure the tool's height and enter it to be sure."
        )
    return FittedModel(_measured(_with_height(laid, height_mm)), axis, round(match, 3), float(f"{size:.4g}"), warnings)


def tool_from_model(
    triangles: np.ndarray, up: str | None = None, unit: str = "mm", height_mm: float | None = None,
) -> tuple[FittedModel, list[Point], list[list[Point]]]:
    """a tool made from a model alone: its shape, outline and holes, centred at the origin."""
    triangles = triangles * UNITS[unit]
    warnings = []
    if up is None:
        # lying on its broadest side, the way it was drawn if that is one of them
        extents = np.ptp(triangles.reshape(-1, 3), axis=0)
        up = "xyz"[2 - int(np.argmin(extents[::-1]))]
        if up != "z":
            warnings.append(f"The model was laid flat with its {up} axis up. Turn it over if that is wrong.")
    laid = _lay(triangles, up)
    flat = laid[..., :2].reshape(-1, 2)
    longest = np.ptp(flat, axis=0).max()
    if not MIN_MODEL_MM <= longest <= MAX_MODEL_MM:
        raise ToolModelError(
            f"this model would be {longest:.3g} mm long; choose the unit it was drawn in "
            f"({', '.join(UNITS)})"
        )
    laid[..., :2] -= (flat.min(axis=0) + flat.max(axis=0)) / 2
    laid = _with_height(laid, height_mm)
    silhouette = _silhouette(laid, max(OUTLINE_STEP_MM, _step_for(laid, 2_000_000)))
    if silhouette is None:
        raise ToolModelError("this model is too thin to measure")
    silhouette = silhouette.simplify(OUTLINE_TOLERANCE_MM)

    def ring(coords) -> list[Point]:
        return [Point(x=x, y=y) for x, y in list(coords)[:-1]]

    holes = [r for r in silhouette.interiors if ShapelyPolygon(r).area >= MIN_HOLE_AREA_MM2]
    fitted = FittedModel(_measured(laid), up, None, UNITS[unit], warnings)
    return fitted, ring(silhouette.exterior.coords), [ring(r.coords) for r in holes]
