"""The best places for a grip on a tool, and the grips a new bin starts with.

Mirrored in frontend/src/lib/gripSuggestions.ts; tests/fixtures/grip_suggestions.json
checks both.
"""

import math
import uuid
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from typing import Literal

from app.models.schemas import BinConfig, FingerHole, PlacedTool
from app.services.grips import (
    GRIP_ROOM_MM,
    GRIP_WIDTH_MM,
    LIFT_GAP_MM,
    MAX_PINCH_MM,
    XY,
    Grip,
    Ring,
    edge_normal_at,
    resolve_grip,
)
from app.services.stacking import pocket_floor_depth
from app.services.stl_generator_manifold import _max_pocket_depth, _resolve_pocket_depth
from app.services.tool_layout import Box, bounds, grid_size, outline_box, space_box, spread_placed
from app.services.tool_store import ToolStore

Shape = Literal["pinch", "lift"]
SHAPES: tuple[Shape, ...] = ("pinch", "lift")
# the width along the edge and the room beside the tool, None for the usual size
GripSizes = Mapping[Shape, tuple[float | None, float | None]]

# a tool standing this far out of the bin needs no grip
EASY_GRAB_MM = 10.0
# less room than this under the tool and no finger gets there
MIN_LIFT_GAP_MM = 5.0
# thinner than this, a tool is hard to pinch and easier to lift by an end
FLAT_MM = 10.0
COMFORTABLE_SPAN_MM = 60.0
STEP_MM = 3.0
MAX_STEPS = 200
MAX_SUGGESTIONS = 4
# a tool this much longer than wide has ends to lift and a middle to pinch
LONG = 1.5


@dataclass(frozen=True)
class BinRoom:
    pocket_depth: float
    max_depth: float
    # how far down the tool sits, where a contrast insert lifts it off the floor
    rest_depth: float
    # the box the bin holds now, and the grid cells a box needs
    contents: Box | None = None
    cells_for: Callable[[Box], float] | None = None


@dataclass(frozen=True)
class Suggestion:
    shape: Shape
    x: float
    y: float


def _pose(points: Sequence[XY]) -> tuple[XY, XY, float]:
    """the balance point, the direction the tool is longest in, and how much longer"""
    ox, oy = points[0]
    area = x = y = xx = yy = xy = 0.0
    for (px, py), (qx, qy) in zip(points, [*points[1:], points[0]], strict=True):
        ax, ay, bx, by = px - ox, py - oy, qx - ox, qy - oy
        cross = ax * by - bx * ay
        area += cross / 2
        x += (ax + bx) * cross / 6
        y += (ay + by) * cross / 6
        xx += (ax * ax + ax * bx + bx * bx) * cross / 12
        yy += (ay * ay + ay * by + by * by) * cross / 12
        xy += (ax * by + 2 * ax * ay + 2 * bx * by + bx * ay) * cross / 24
    if abs(area) < 1e-6:
        return (ox, oy), (1.0, 0.0), 1.0
    cx, cy = x / area, y / area
    sxx, syy, sxy = xx / area - cx * cx, yy / area - cy * cy, xy / area - cx * cy
    angle = math.atan2(2 * sxy, sxx - syy) / 2
    spread, mean = math.hypot((sxx - syy) / 2, sxy), (sxx + syy) / 2
    return (
        (cx + ox, cy + oy),
        (math.cos(angle), math.sin(angle)),
        math.sqrt((mean + spread) / max(1e-9, mean - spread)),
    )


def _along_outline(points: Sequence[XY]) -> list[XY]:
    edges = list(zip(points, [*points[1:], points[0]], strict=True))
    lengths = [math.dist(a, b) for a, b in edges]
    step = max(STEP_MM, sum(lengths) / MAX_STEPS)
    spots: list[XY] = []
    travelled = 0.0
    for ((ax, ay), (bx, by)), length in zip(edges, lengths, strict=True):
        while len(spots) * step < travelled + length:
            t = (len(spots) * step - travelled) / length
            spots.append((ax + (bx - ax) * t, ay + (by - ay) * t))
        travelled += length
    return spots


def _dot(a: XY, b: XY) -> float:
    return a[0] * b[0] + a[1] * b[1]


def _edges(grip: Grip) -> list[XY]:
    return [grip.edge, grip.far_edge] if grip.shape == "pinch" else [grip.edge]


def suggest_grips(
    points: Sequence[XY],
    sizes: GripSizes,
    thickness: float | None = None,
    room: BinRoom | None = None,
    outlines: Sequence[Ring] | None = None,
    inside: Box | None = None,
) -> list[Suggestion]:
    """the best places for a grip, best first. Every one has room for a finger.
    `sizes` is the width and room of each kind, `outlines` every tool in the bin."""
    if len(points) < 3:
        return []
    if room and thickness is not None and thickness - room.rest_depth >= EASY_GRAB_MM:
        return []
    outlines = [list(points)] if outlines is None else outlines
    centre, axis, ratio = _pose(points)

    def along(p: XY) -> float:
        return _dot((p[0] - centre[0], p[1] - centre[1]), axis)

    reach = max(abs(along(p)) for p in points)
    long = ratio >= LONG
    can_lift = room is None or min(room.max_depth - room.pocket_depth, LIFT_GAP_MM) >= MIN_LIFT_GAP_MM
    cells_now = room.cells_for(room.contents) if room and room.cells_for and room.contents else None

    def score_of(grip: Grip) -> float | None:
        """lower is better. 1 is about as bad as holding the tool by the wrong part"""
        off_centre = min(1.0, abs(along(grip.edge)) / reach) if reach else 0.0
        if grip.shape == "pinch":
            facing = -_dot(grip.normal, edge_normal_at(points, grip.far_edge, grip.width))
            if grip.span > MAX_PINCH_MM or facing < 0.8:
                return None
            # near the balance point, across the tool, between two parallel edges
            score = off_centre + 3 * (1 - facing) + max(0.0, grip.span - COMFORTABLE_SPAN_MM) / 30
            if long:
                score += abs(_dot(grip.normal, axis))
            if thickness is not None and thickness < FLAT_MM:
                score += 1.5
        else:
            if not can_lift or (long and off_centre < 0.7):
                return None
            # the further out, the less it takes to tip the tool up
            score = 1.5 * (1 - off_centre) + 0.3 * (1 - abs(_dot(grip.normal, axis))) if long else 0.2
            score += 0.5 if thickness is None else 0.0 if thickness < FLAT_MM else 1.0
        if cells_now is not None and room and room.cells_for and room.contents:
            box = bounds([room.contents, *((x, y, x, y) for pad in grip.pads for x, y in pad)])
            score += min(2.0, 0.7 * max(0.0, room.cells_for(box) - cells_now))
        # equal spots keep their order along the outline
        return round(score, 6)

    scored = []
    for x, y in _along_outline(points):
        for shape in SHAPES:
            grip = resolve_grip(points, shape, x, y, *sizes[shape])
            score = score_of(grip)
            if score is not None:
                scored.append((score, grip))
    scored.sort(key=lambda s: s[0])

    chosen: list[Grip] = []
    for _, grip in scored:
        if len(chosen) == MAX_SUGGESTIONS:
            break
        others = [e for c in chosen if c.shape == grip.shape for e in _edges(c)]
        if any(math.dist(e, o) < grip.width for e in _edges(grip) for o in others):
            continue
        if grip.blocked(inside, list(outlines)):
            continue
        chosen.append(grip)
    return [Suggestion(g.shape, *g.edge) for g in chosen]


def add_starting_grips(tools: list[PlacedTool], config: BinConfig, library: ToolStore, sizes: GripSizes) -> None:
    """give each tool of a new bin a grip, unless it brought cutouts of its own or
    every good spot would make the bin bigger. The grip belongs to the placement."""
    limit = _max_pocket_depth(config)

    def size() -> tuple[float, float]:
        moved = [
            (b[0] + dx, b[1] + dy, b[2] + dx, b[3] + dy)
            for b, (dx, dy) in zip(
                (space_box(t.points, t.finger_holes) for t in tools), spread_placed(tools, config), strict=True,
            )
        ]
        return grid_size(bounds(moved), config)

    without = size()
    for placed in tools:
        tool = library.get(placed.tool_id)
        if tool is None or placed.finger_holes:
            continue
        room = BinRoom(
            pocket_depth=_resolve_pocket_depth(placed.depth_override, config, limit, insert=False),
            max_depth=limit,
            rest_depth=pocket_floor_depth(placed, config, tool.shape is not None),
            contents=outline_box(placed.points),
            cells_for=lambda box: math.prod(grid_size(box, config)),
        )
        for spot in suggest_grips([(p.x, p.y) for p in placed.points], sizes, tool.height_mm, room):
            width, height = sizes[spot.shape]
            placed.finger_holes = [FingerHole(
                id=f"bin-fh-{uuid.uuid4()}", x=spot.x, y=spot.y, radius=15, width=width or GRIP_WIDTH_MM,
                height=height or GRIP_ROOM_MM, shape=spot.shape, bin_override=True,
            )]
            # not just as many cells: an 8x1 bin is no swap for a 4x2
            if all(now <= before for now, before in zip(size(), without, strict=True)):
                break
            placed.finger_holes = []
