"""Shared finger slots: one slot across a row of tools in a bin.

A slot is saved as the tools it serves, the way it runs and where it lies across
them. Its length follows the tools, so it stays right when they are moved.

Mirrored in frontend/src/lib/fingerSlots.ts; tests/fixtures/finger_slots.json checks both.
"""

from collections.abc import Sequence
from dataclasses import dataclass

from app.models.schemas import FingerSlot
from app.services.grips import FINGER_THICKNESS_MM, FINGER_WIDTH_MM, GRIP_ROOM_MM, GRIP_WIDTH_MM, XY

# a tool reaching this far past both sides of a slot rests on the pocket floor there
MIN_REST_MM = 8.0


@dataclass(frozen=True)
class Crossing:
    tool_id: str
    start: float  # along the slot
    end: float
    rests: bool  # held up on both sides, so the slot can go under it


@dataclass(frozen=True)
class SlotArea:
    crossings: list[Crossing]  # in order along the slot
    box: tuple[float, float, float, float]


def _crossing(tool_id: str, points: Sequence[XY], along: int, low: float, high: float) -> Crossing | None:
    """the stretch of a slot that an outline takes up, within the slot's width"""
    across = 1 - along
    reach: list[float] = []
    for a, b in zip(points, [*points[1:], points[0]], strict=True):
        if low <= a[across] <= high:
            reach.append(a[along])
        for edge in (low, high):
            if (a[across] < edge) != (b[across] < edge):
                t = (edge - a[across]) / (b[across] - a[across])
                reach.append(a[along] + (b[along] - a[along]) * t)
    if not reach:
        return None
    sides = [p[across] for p in points]
    rests = min(sides) <= low - MIN_REST_MM and max(sides) >= high + MIN_REST_MM
    return Crossing(tool_id, min(reach), max(reach), rests)


def resolve_slot(slot: FingerSlot, outlines: Sequence[tuple[str, Sequence[XY]]]) -> SlotArea | None:
    """where a slot is cut, or None when it meets none of its tools"""
    along = 0 if slot.axis == "x" else 1
    half = (slot.width or GRIP_WIDTH_MM) / 2
    low, high = slot.at - half, slot.at + half
    met = [
        crossing for tool_id, points in outlines
        if len(points) >= 3 and (crossing := _crossing(tool_id, points, along, low, high))
    ]
    own = [c for c in met if c.tool_id in slot.tool_ids]
    if not own:
        return None
    room = slot.room or GRIP_ROOM_MM
    start, end = min(c.start for c in own) - room, max(c.end for c in own) + room
    # a tool put in the way later is cut into as well, so it counts for the depth
    crossings = sorted((c for c in met if c.end > start and c.start < end), key=lambda c: (c.start, c.end))
    return SlotArea(crossings, (start, low, end, high) if along == 0 else (low, start, high, end))


def slot_blocked(slot: FingerSlot, area: SlotArea, inside: tuple[float, float, float, float]) -> tuple[str, ...] | None:
    """where a finger does not fit: ("tools", a, b), ("wall", a) or ("edge",).
    `inside` is the space within the bin's walls."""
    last = area.crossings[0]
    for crossing in area.crossings[1:]:
        if crossing.start - last.end < FINGER_THICKNESS_MM:
            return "tools", last.tool_id, crossing.tool_id
        if crossing.end > last.end:
            last = crossing
    along = 0 if slot.axis == "x" else 1
    # another tool can lie in the slot's end room, but the slot does not run on past it
    own = [c for c in area.crossings if c.tool_id in slot.tool_ids]
    end = max(own, key=lambda c: c.end)
    if own[0].start - inside[along] < FINGER_THICKNESS_MM:
        return "wall", own[0].tool_id
    if inside[along + 2] - end.end < FINGER_THICKNESS_MM:
        return "wall", end.tool_id
    across = 1 - along
    if min(area.box[across + 2], inside[across + 2]) - max(area.box[across], inside[across]) < FINGER_WIDTH_MM:
        return ("edge",)
    return None
