"""Finger grips: cutouts that sit on a tool's edge and size themselves.

A grip is stored as a FingerHole whose shape is "pinch" or "lift". Its x and y
only say which part of the edge it belongs to: it is moved to the nearest point
of the outline whenever it is used, so it stays on the edge when the outline is
resized or traced again. `width` runs along the edge and `height` is the room
outward from it.

Mirrored in frontend/src/lib/grips.ts; tests/fixtures/grips.json checks both.
"""

import math
from collections.abc import Sequence
from dataclasses import dataclass
from typing import Literal

from app.models.schemas import FingerHole, Point

XY = tuple[float, float]
Ring = list[XY]

GRIP_SHAPES = ("pinch", "lift")
GRIP_WIDTH_MM = 26.0
GRIP_ROOM_MM = 18.0
# the widest tool a hand closes on
MAX_PINCH_MM = 90.0
# how far a lifting finger reaches under the tool, and the space it needs there
LIFT_REACH_MM = 8.0
LIFT_GAP_MM = 8.0
# a pinch goes past the bottom of a thin tool, so fingers close below its edge
MIN_PINCH_DEPTH_MM = 10.0
CORNER_MM = 6.0
CORNER_STEPS = 6
# an adult fingertip: across the pad, and from pad to nail
FINGER_WIDTH_MM = 18.0
FINGER_THICKNESS_MM = 14.0
FINGER_GAP_MM = 0.5

Blocked = Literal["size", "wall", "tool"]


@dataclass(frozen=True)
class Grip:
    shape: Literal["pinch", "lift"]
    edge: XY  # on the outline
    normal: XY  # out of the tool
    span: float  # across the tool from the edge, along the normal
    width: float
    room: float
    depth_override: float | None
    pads: list[Ring]

    @property
    def far_edge(self) -> XY:
        """the far edge a pinch reaches to"""
        return self.edge[0] - self.normal[0] * self.span, self.edge[1] - self.normal[1] * self.span

    @property
    def under(self) -> list[XY]:
        """places under the tool that decide how deep the grip goes"""
        reach = self.span if self.shape == "pinch" else min(LIFT_REACH_MM, self.span)
        steps = max(2, math.ceil(reach / 2))
        return [
            (self.edge[0] - self.normal[0] * reach * (i + 0.5) / steps,
             self.edge[1] - self.normal[1] * reach * (i + 0.5) / steps)
            for i in range(steps)
        ]

    def fingers(self) -> list[Ring]:
        """outline of each fingertip in the grip, against the tool"""
        nx, ny = self.normal
        rings = [_fingertip(self.edge, self.normal)]
        if self.shape == "pinch":
            rings.append(_fingertip(self.far_edge, (-nx, -ny)))
        return rings

    def blocked(self, inside: tuple[float, float, float, float] | None, tools: list[Ring]) -> Blocked | None:
        """why a finger does not fit, if it does not. `inside` is the space within
        the bin's walls, `tools` every outline in the bin."""
        if self.width < FINGER_WIDTH_MM or self.room < FINGER_THICKNESS_MM + FINGER_GAP_MM:
            return "size"
        tips = [p for ring in self.fingers() for p in ring]
        if inside and any(not (inside[0] <= x <= inside[2] and inside[1] <= y <= inside[3]) for x, y in tips):
            return "wall"
        if any(_inside(p, ring) for ring in tools for p in tips):
            return "tool"
        return None


def is_grip(shape: str | None) -> bool:
    return shape in GRIP_SHAPES


def _fingertip(edge: XY, normal: XY) -> Ring:
    a, b = FINGER_WIDTH_MM / 2, FINGER_THICKNESS_MM / 2
    out = FINGER_GAP_MM + b
    ring = []
    for i in range(24):
        t = i * math.pi / 12
        u, v = a * math.cos(t), out + b * math.sin(t)
        ring.append(_place(edge, normal, u, v))
    return ring


def _place(edge: XY, normal: XY, along: float, outward: float) -> XY:
    return (
        edge[0] - normal[1] * along + normal[0] * outward,
        edge[1] + normal[0] * along + normal[1] * outward,
    )


def _inside(p: XY, ring: Sequence[XY]) -> bool:
    x, y = p
    inside = False
    for (xi, yi), (xj, yj) in zip(ring, [*ring[-1:], *ring[:-1]], strict=True):
        if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / (yj - yi) + xi:
            inside = not inside
    return inside


def nearest_edge(points: Sequence[XY], x: float, y: float) -> tuple[XY, float]:
    """the closest point of the outline, and how far along the outline it is"""
    best, found, travelled = math.inf, ((x, y), 0.0), 0.0
    for (ax, ay), (bx, by) in zip(points, [*points[1:], points[0]], strict=True):
        dx, dy = bx - ax, by - ay
        length = math.hypot(dx, dy)
        t = 0.0 if length == 0 else min(1.0, max(0.0, ((x - ax) * dx + (y - ay) * dy) / (length * length)))
        px, py = ax + dx * t, ay + dy * t
        distance = math.hypot(px - x, py - y)
        if distance < best - 1e-9:
            best, found = distance, ((px, py), travelled + length * t)
        travelled += length
    return found


def _along(points: Sequence[XY], at: float, perimeter: float) -> XY:
    left = at % perimeter
    for (ax, ay), (bx, by) in zip(points, [*points[1:], points[0]], strict=True):
        length = math.hypot(bx - ax, by - ay)
        if length > 0 and left <= length:
            return ax + (bx - ax) * left / length, ay + (by - ay) * left / length
        left -= length
    return points[0]


def _normal(points: Sequence[XY], edge: XY, at: float, width: float) -> XY:
    """outward, square to the stretch of edge the grip covers rather than to one
    traced segment, which can point anywhere"""
    closed = [*points[1:], points[0]]
    perimeter = sum(math.hypot(bx - ax, by - ay) for (ax, ay), (bx, by) in zip(points, closed, strict=True))
    half = min(width / 2, perimeter / 4)
    ax, ay = _along(points, at - half, perimeter)
    bx, by = _along(points, at + half, perimeter)
    area = sum(px * qy - qx * py for (px, py), (qx, qy) in zip(points, closed, strict=True))
    nx, ny = by - ay, ax - bx
    if area < 0:
        nx, ny = -nx, -ny
    length = math.hypot(nx, ny)
    if length < 1e-6:
        nx = edge[0] - sum(p[0] for p in points) / len(points)
        ny = edge[1] - sum(p[1] for p in points) / len(points)
        length = math.hypot(nx, ny)
    return (nx / length, ny / length) if length > 1e-6 else (0.0, -1.0)


def edge_normal_at(points: Sequence[XY], near: XY, width: float) -> XY:
    """out of the tool at the point of its edge nearest to `near`"""
    edge, at = nearest_edge(points, *near)
    return _normal(points, edge, at, width)


def _span(points: Sequence[XY], edge: XY, normal: XY) -> tuple[float, float, float]:
    """across the tool: to its far side if a hand can close on that, so both
    handles of a pair of pliers count, or else to the first edge met. Also how thick
    the part at each end is, one handle for example"""
    dx, dy = -normal[0], -normal[1]
    hits = []
    for (ax, ay), (bx, by) in zip(points, [*points[1:], points[0]], strict=True):
        # which side of the line each end is on, and how far along it
        sa = (ax - edge[0]) * dy - (ay - edge[1]) * dx
        sb = (bx - edge[0]) * dy - (by - edge[1]) * dx
        if (sa > 0) == (sb > 0):
            continue
        t = sa / (sa - sb)
        reach = (ax + (bx - ax) * t - edge[0]) * dx + (ay + (by - ay) * t - edge[1]) * dy
        if reach > 0.5:
            hits.append(reach)
    hits = sorted(hits) or [1.0]
    near = [h for h in hits if h <= MAX_PINCH_MM] or hits[:1]
    # the last one within reach can be the near side of a part that ends out of reach
    if len(near) > 1 and (len(hits) - len(near)) % 2 == 1:
        near.pop()
    return near[-1], near[0], near[-1] - near[-2] if len(near) > 1 else near[-1]


def _pad(edge: XY, normal: XY, width: float, inner: float, room: float) -> Ring:
    half = width / 2
    r = min(CORNER_MM, half, room)
    ring = [_place(edge, normal, half, -inner)]
    for centre, start in ((half - r, 0.0), (r - half, math.pi / 2)):
        for i in range(CORNER_STEPS + 1):
            t = start + i * math.pi / 2 / CORNER_STEPS
            ring.append(_place(edge, normal, centre + r * math.cos(t), room - r + r * math.sin(t)))
    ring.append(_place(edge, normal, -half, -inner))
    return ring


def resolve_grip(
    points: Sequence[XY],
    shape: Literal["pinch", "lift"],
    x: float,
    y: float,
    width: float | None = None,
    room: float | None = None,
    depth_override: float | None = None,
) -> Grip:
    """where a grip is cut, from the raw outline before smoothing and clearance"""
    width = width or GRIP_WIDTH_MM
    room = room or GRIP_ROOM_MM
    edge, at = nearest_edge(points, x, y)
    normal = _normal(points, edge, at, width)
    span, thickness, far_thickness = _span(points, edge, normal)
    if shape == "lift":
        pads = [_pad(edge, normal, width, min(LIFT_REACH_MM, thickness / 2), room)]
    else:
        # a pad reaches into its own handle only, or it would cut the wall between two
        far = (edge[0] - normal[0] * span, edge[1] - normal[1] * span)
        pads = [
            _pad(edge, normal, width, min(thickness, width) / 2, room),
            _pad(far, (-normal[0], -normal[1]), width, min(far_thickness, width) / 2, room),
        ]
    return Grip(shape, edge, normal, span, width, room, depth_override, pads)


def tool_grips(points: list[Point], holes: list[FingerHole]) -> list[Grip]:
    """the grips among a tool's cutouts, in its own space"""
    if len(points) < 3:
        return []
    outline = [(p.x, p.y) for p in points]
    return [
        resolve_grip(outline, h.shape, h.x, h.y, h.width, h.height, h.depth_override)
        for h in holes
        if is_grip(h.shape) and not h.disabled
    ]
