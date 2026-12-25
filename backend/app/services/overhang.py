"""tools that reach past the edge of the sheet.

a saliency model picks the object that stands out. cropped to the sheet that
is the tool, but a tool cut off by the crop is often missed or cut short,
and with the table in view it is the sheet that stands out. so the part of
the tool lying on the table is found first, from its colour where it crosses
the edge of the sheet, and the model is then shown the whole tool on one
even sheet of paper with no table at all.
"""
from __future__ import annotations

import logging
from dataclasses import dataclass

import cv2
import numpy as np

logger = logging.getLogger(__name__)

# long edge the table is searched at; enough for a millimetre or better
SEARCH_DIM = 1000
GRABCUT_ITERATIONS = 6
# the sheet's own edge is never quite where the corners say
EDGE_MARGIN_MM = 1.5
# a tool crossing the edge fills at least this much of this wide a band
EDGE_BAND_MM = 3.0
MIN_CROSSING_MM = 2.0
# how unlike paper a pixel must be, in 8-bit lab: darker, or more colourful
TOOL_LIGHTNESS_STEP = 45
TOOL_COLOUR_STEP = 14
# a table with this much of it in the tool's colour hides where the tool ends,
# and grabcut takes up to a minute to find that out
SAME_COLOUR_STEP = 8
MAX_SAME_COLOUR_SHARE = 0.5
# less than this past the edge is a shadow or a loose corner
MIN_REACH_MM = 5.0
# a tool leaves the frame about as wide as it left the sheet. a table that
# looks like the tool floods the frame's edge instead
MAX_FRAME_CONTACT_RATIO = 2.5
MAX_AREA_RATIO = 1.5

CANVAS_LEVEL = 235
CANVAS_PADDING = 0.1
# paper this close to its local brightness counts as blank, which hides
# creases, grain and the sheet's edge
PAPER_HEADROOM = 1.06
# above 1 darkens pale tools, which otherwise fade into the paper
CONTRAST = 1.8
# the model has to keep most of what lies on the paper to be believed
MIN_KEPT_FRACTION = 0.6

Rect = tuple[float, float, float, float]


@dataclass(frozen=True)
class IsolatedTools:
    """the photo with everything but the paper and the tools blanked out."""

    canvas: np.ndarray
    # where the photo's top-left corner lies on the canvas
    offset: tuple[int, int]
    # everything that looks like a crossing tool, in photo pixels
    expected: np.ndarray

    def to_photo(self, mask: np.ndarray) -> np.ndarray:
        """a mask of the canvas (fg=255) as a mask of the photo."""
        h, w = self.expected.shape
        x, y = self.offset
        full = np.zeros((h, w), np.uint8)
        x0, y0 = max(0, -x), max(0, -y)
        x1, y1 = min(w, mask.shape[1] - x), min(h, mask.shape[0] - y)
        full[y0:y1, x0:x1] = mask[y0 + y:y1 + y, x0 + x:x1 + x]
        return full

    def believable(self, mask: np.ndarray) -> bool:
        """whether a photo mask kept the tools it was shown."""
        kept = np.count_nonzero(self.expected & (mask > 0))
        return kept >= MIN_KEPT_FRACTION * np.count_nonzero(self.expected)


def _box(shape: tuple[int, int], rect: Rect, inset: float) -> np.ndarray:
    region = np.zeros(shape, bool)
    x0, y0, x1, y1 = rect
    region[
        max(0, round(y0 + inset)):max(0, round(y1 - inset)),
        max(0, round(x0 + inset)):max(0, round(x1 - inset)),
    ] = True
    return region


def _touching(mask: np.ndarray, seed: np.ndarray) -> np.ndarray:
    """the connected parts of mask that overlap seed."""
    _, labels = cv2.connectedComponents(mask.astype(np.uint8))
    wanted = np.unique(labels[seed & mask])
    return np.isin(labels, wanted[wanted > 0])


def _grow(mask: np.ndarray, size: int) -> np.ndarray:
    return cv2.dilate(mask.astype(np.uint8), np.ones((size, size), np.uint8)) > 0


def _crossing_tools(img: np.ndarray, sheet: Rect, px_per_mm: float) -> np.ndarray | None:
    """what lies on the sheet and runs over its edge."""
    margin = EDGE_MARGIN_MM * px_per_mm
    inside = _box(img.shape[:2], sheet, margin)
    if np.count_nonzero(inside) < 100:
        return None
    lab = cv2.cvtColor(img, cv2.COLOR_BGR2LAB).astype(np.float32)
    lightness = lab[..., 0]
    paper = np.median(lab[inside & (lightness >= np.percentile(lightness[inside], 60))], axis=0)
    away = np.abs(lab - paper)
    unlike_paper = (away[..., 0] > TOOL_LIGHTNESS_STEP) | (np.hypot(away[..., 1], away[..., 2]) > TOOL_COLOUR_STEP)

    _, labels = cv2.connectedComponents((inside & unlike_paper).astype(np.uint8))
    band_px = EDGE_BAND_MM * px_per_mm
    band = inside & ~_box(img.shape[:2], sheet, margin + band_px)
    ids, counts = np.unique(labels[band], return_counts=True)
    crossing = ids[(ids > 0) & (counts >= band_px * MIN_CROSSING_MM * px_per_mm)]
    return np.isin(labels, crossing) if len(crossing) else None


def _on_table(img: np.ndarray, sheet: Rect, tools: np.ndarray, px_per_mm: float) -> np.ndarray | None:
    """the rest of the crossing tools, past the edge of the sheet."""
    margin = max(1.0, EDGE_MARGIN_MM * px_per_mm)
    inside = _box(img.shape[:2], sheet, margin)
    around = _box(img.shape[:2], sheet, -margin)

    # the correction leaves black where the photo ended
    no_photo = ~around & (img.max(axis=2) < 4)
    table = ~around & ~no_photo
    if not table.any():
        return None
    lab = cv2.cvtColor(img, cv2.COLOR_BGR2LAB).astype(np.float32)
    from_tool = np.linalg.norm(lab[table] - np.median(lab[tools], axis=0), axis=1)
    if np.mean(from_tool < SAME_COLOUR_STEP) > MAX_SAME_COLOUR_SHARE:
        logger.info("the table is the tool's colour; not following it past the sheet")
        return None

    labels = np.full(img.shape[:2], cv2.GC_PR_BGD, np.uint8)
    labels[around] = cv2.GC_BGD
    labels[cv2.erode(tools.astype(np.uint8), np.ones((3, 3), np.uint8)) > 0] = cv2.GC_FGD
    # the strip along the sheet's edge is table or tool, never known paper
    reach = 2 * round(2 * margin) + 1
    labels[around & ~inside & _grow(tools, reach)] = cv2.GC_PR_FGD
    labels[no_photo] = cv2.GC_BGD

    cv2.grabCut(
        img, labels, None, np.zeros((1, 65)), np.zeros((1, 65)), GRABCUT_ITERATIONS, cv2.GC_INIT_WITH_MASK
    )
    found = tools | (labels == cv2.GC_FGD) | (labels == cv2.GC_PR_FGD)
    found = cv2.morphologyEx(found.astype(np.uint8), cv2.MORPH_OPEN, np.ones((3, 3), np.uint8)) > 0
    outside = _touching(found, tools) & ~inside

    past_edge = outside & ~_box(img.shape[:2], sheet, -MIN_REACH_MM * px_per_mm)
    if not past_edge.any():
        return None
    at_edge = np.count_nonzero(around & ~_box(img.shape[:2], sheet, -margin + 1) & outside)
    frame = np.count_nonzero(np.concatenate([outside[0], outside[-1], outside[:, 0], outside[:, -1]]))
    if frame > MAX_FRAME_CONTACT_RATIO * max(at_edge, 1) or np.count_nonzero(outside) > MAX_AREA_RATIO * np.count_nonzero(inside):
        logger.info("the table looks like the tool; not following it past the sheet")
        return None
    return outside


def _paper_light(img: np.ndarray, inside: np.ndarray) -> np.ndarray:
    """how bright blank paper is at every pixel, from a smooth fit to it."""
    h, w = inside.shape
    step = max(1, max(h, w) // 256)

    def terms(x, y):
        return np.stack([np.ones_like(x), x, y, x * y, x * x, y * y], axis=-1)

    ys, xs = np.nonzero(inside[::step, ::step])
    basis = terms(xs * step / w - 0.5, ys * step / h - 0.5)
    pixels = img[::step, ::step][ys, xs].astype(np.float64)
    darkest = pixels.min(axis=1)
    blank = darkest >= np.percentile(darkest, 40)
    for _ in range(4):
        fit = np.linalg.lstsq(basis[blank], pixels[blank], rcond=None)[0]
        off = np.abs(pixels - basis @ fit).max(axis=1)
        blank = off < max(4.0, 2 * float(np.median(off[blank])))
    seen = basis[blank] @ fit

    # evaluated coarsely, since it is smooth. held to levels the paper really
    # has: the curve means nothing out on the table
    gx, gy = np.meshgrid(np.linspace(-0.5, 0.5, 64, dtype=np.float32), np.linspace(-0.5, 0.5, 64, dtype=np.float32))
    light = np.clip(terms(gx, gy) @ fit, seen.min(axis=0), seen.max(axis=0)).astype(np.float32)
    return np.maximum(cv2.resize(light, (w, h), interpolation=cv2.INTER_LINEAR), 40)


def isolate_crossing_tools(img: np.ndarray, sheet: Rect, mm_per_px: float) -> IsolatedTools | None:
    """the photo reduced to its paper and tools, or None when nothing crosses
    the edge of the sheet or the tool cannot be told from the table.

    img is the corrected photo in bgr and sheet the paper in it as
    (left, top, right, bottom)."""
    h, w = img.shape[:2]
    shrink = min(1.0, SEARCH_DIM / max(h, w))
    small = cv2.resize(img, None, fx=shrink, fy=shrink, interpolation=cv2.INTER_AREA) if shrink < 1 else img
    small_sheet = tuple(v * shrink for v in sheet)
    px_per_mm = shrink / mm_per_px

    tools = _crossing_tools(small, small_sheet, px_per_mm)
    if tools is None:
        return None
    outside = _on_table(small, small_sheet, tools, px_per_mm)
    if outside is None:
        return None

    # bridge the strip along the sheet's edge that belongs to neither side
    bridge = round(2 * EDGE_MARGIN_MM * px_per_mm) | 1
    whole = np.pad((tools | outside).astype(np.uint8), bridge)
    whole = cv2.morphologyEx(whole, cv2.MORPH_CLOSE, np.ones((bridge, bridge), np.uint8))
    whole = whole[bridge:-bridge, bridge:-bridge]
    expected = cv2.resize(whole * 255, (w, h), interpolation=cv2.INTER_LINEAR) > 127

    inside = _box((h, w), sheet, EDGE_MARGIN_MM / mm_per_px)
    keep = inside | _grow(expected, 3)
    share = np.minimum(1.0, PAPER_HEADROOM * img.astype(np.float32) / _paper_light(img, inside))
    even = (CANVAS_LEVEL * share ** CONTRAST).astype(np.uint8)
    even[~keep] = CANVAS_LEVEL

    ys, xs = np.nonzero(keep)
    x0, x1, y0, y1 = int(xs.min()), int(xs.max()) + 1, int(ys.min()), int(ys.max()) + 1
    pad = round(CANVAS_PADDING * max(x1 - x0, y1 - y0))
    canvas = cv2.copyMakeBorder(
        even[y0:y1, x0:x1], pad, pad, pad, pad, cv2.BORDER_CONSTANT, value=(CANVAS_LEVEL,) * 3
    )
    logger.info("following a tool past the edge of the sheet")
    return IsolatedTools(canvas=canvas, offset=(pad - x0, pad - y0), expected=expected)
