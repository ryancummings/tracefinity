"""MCP server: lets an agent take a photo through to a printable bin.

every tool calls the app's own HTTP routes in-process, with the caller's
identity headers, so authentication, validation and storage rules are the ones
the web interface gets. there are no tools that delete a photo, tool or bin.
"""
from __future__ import annotations

import asyncio
import base64
import io
import math
import re
import uuid
from typing import Annotated, Any, Literal

import httpx
from fastapi import FastAPI
from mcp.server.mcpserver import Context, Image, MCPServer
from mcp.server.mcpserver.exceptions import ToolError
from mcp.server.streamable_http_manager import StreamableHTTPSessionManager
from mcp.server.transport_security import TransportSecuritySettings
from mcp.types import ToolAnnotations
from PIL import Image as PILImage
from PIL import ImageDraw, ImageFont
from pydantic import BaseModel, Field
from shapely.geometry import Point as ShapelyPoint
from shapely.geometry import Polygon as ShapelyPolygon
from shapely.geometry import box
from starlette.requests import Request
from starlette.routing import Route
from starlette.types import Receive, Scope, Send

from app.auth import get_user_id
from app.config import settings
from app.constants import GF_GRID, MAX_BIN_GRID_CELLS, MAX_BIN_GRID_UNITS, PaperSize
from app.models.schemas import (
    MAX_CAMERA_DISTANCE_MM,
    MAX_TOOL_HEIGHT_MM,
    MIN_CAMERA_DISTANCE_MM,
    BinConfig,
    BinDefaults,
    BinModel,
    FingerHole,
    Point,
    Polygon,
    Session,
    TextLabel,
    Tool,
    ToolDetailResponse,
    ToolShapeView,
)
from app.services.finger_slots import SlotArea, resolve_slot, slot_blocked
from app.services.grips import is_grip, tool_grips
from app.services.height_correction import outline_size_mm
from app.services.stl_generator_manifold import _max_pocket_depth, bin_interior_inset
from app.services.tool_layout import bounds, grid_units, outline_box, space_box

MCP_PATH = "/api/mcp"
# the headers that carry identity; everything else on the MCP request stays there
IDENTITY_HEADERS = ("cookie", "x-user-id", "x-proxy-secret")
MAX_VIEW_PX = 1400
OUTLINE_COLOURS = ("#e6194b", "#0072b2", "#2ca02c", "#d95f02", "#9467bd", "#008080")

INSTRUCTIONS = """\
Tracefinity turns a photo of tools lying on a sheet of paper into a Gridfinity bin with fitted pockets.

Usual order:
1. A photo. This server takes no image data: upload over HTTP to the same host and port as this MCP server,
   `curl -F image=@photo.jpg http://HOST:PORT/api/upload` (add `;type=image/heic` for HEIC), and use the
   `session_id` in the reply as photo_id. Or use list_photos to pick up one the person uploaded in the app.
2. view_photo, check that the marked corners sit on the corners of the paper, then set_paper.
3. trace_photo, then view_photo again and compare the outlines with the tools. Fix with trace_region,
   merge_outlines, split_outline and update_outline.
4. save_tools puts chosen outlines in the tool library. If the person has a measured length, give it to update_tool.
   Optional, for a pocket floor that follows the tool's underside, so a thick handle sits deeper than a thin blade:
   shape_tool with a 3D model you wrote or were given, or set_side_profile with measured heights. Then view_tool.
   A binary or large model goes in over HTTP: `curl -F model=@tool.stl http://HOST:PORT/api/tools/TOOL_ID/model`,
   or `/api/tools/from-model` to make a new tool from the model alone. A photo of the tool's side, taken level with
   the table: `curl -F image=@side.jpg http://HOST:PORT/api/tools/TOOL_ID/side-photo` returns a profile to check
   and pass to set_side_profile.
5. create_bin, view_bin, then update_bin or place_tool until `problems` is empty.
6. generate_bin returns download paths. Prefix them with this server's scheme, host and port.

Sizes are in millimetres. A grid unit is 42 mm and a height unit 7 mm. Tools raised above the paper look too big in
the photo; set height_mm on the outline (how far its outer edge stands above the paper) before save_tools.
Nothing here deletes a photo, tool or bin; the person does that in the app. A page of the app that is already open on
the same photo, tool or bin does not see your changes and can overwrite them, so ask the person to reload it.
"""

MAX_MODEL_TEXT = 2_000_000

READ = ToolAnnotations(read_only_hint=True, open_world_hint=False)
ADD = ToolAnnotations(read_only_hint=False, destructive_hint=False, open_world_hint=False)
CHANGE = ToolAnnotations(read_only_hint=False, destructive_hint=True, open_world_hint=False)


class BinSettings(BaseModel):
    """Bin settings to change. Anything left out keeps its value."""

    model_config = {"extra": "forbid"}

    grid_x: float | None = Field(None, description="width in 42 mm units; fixes the size, which turns auto_size off")
    grid_y: float | None = Field(None, description="depth in 42 mm units; fixes the size, which turns auto_size off")
    height_units: int | None = Field(None, description="height in 7 mm units")
    cutout_depth: float | None = Field(None, description="pocket depth in mm, limited by the bin height")
    cutout_clearance: float | None = Field(None, description="gap added round each tool in mm")
    cutout_chamfer: float | None = Field(None, description="bevel on the pocket edge in mm")
    wall_thickness: float | None = None
    stacking_lip: bool | None = None
    rim_units: int | None = Field(None, description="extra wall height above the pockets, in 7 mm units")
    magnets: bool | None = None
    magnet_diameter: float | None = None
    magnet_depth: float | None = None
    magnet_corners_only: bool | None = None
    half_grid_base: bool | None = Field(None, description="21 mm base cells; turns magnets off")
    insert_enabled: bool | None = Field(None, description="also make a contrast insert for the pocket floor")
    insert_height: float | None = None
    insert_clearance: float | None = None
    bed_size: float | None = Field(None, description="printer bed in mm; larger bins are split, 0 never splits")


class LabelSpec(BaseModel):
    """Text on the top face, placed in mm from the bin's top-left corner."""

    model_config = {"extra": "forbid"}

    text: str
    x: float
    y: float
    font_size: float = 5.0
    rotation: float = 0.0
    emboss: bool = Field(True, description="true raises the text, false recesses it")
    depth: float = 0.5


class HoleSpec(BaseModel):
    """A cutout, in mm from the tool's centre, y down, before any rotation in a bin.

    To let fingers reach the tool use a grip: "pinch" makes room on both sides of the tool, "lift" makes
    room at one spot of the edge and goes under the tool there, for flat tools. A grip moves to the nearest
    point of the outline and sets its own size and depth, so x, y and shape are enough."""

    model_config = {"extra": "forbid"}

    id: str | None = Field(None, description="give an existing cutout's id to change it; leave out for a new one")
    x: float
    y: float
    shape: Literal["pinch", "lift", "circle", "cylinder", "scoop", "square", "rectangle", "filleted_rectangle"] = "circle"
    radius: float = Field(12.0, gt=0, le=100, description="for a square, half its side; not used by grips")
    width: float | None = Field(None, gt=0, le=500, description="rectangles; for a grip, its length along the edge")
    height: float | None = Field(None, gt=0, le=500, description="rectangles; for a grip, the room beside the tool")
    rotation: float = 0.0
    depth_override: float | None = Field(None, gt=0, le=200, description="mm; leave out for the bin's pocket depth, or for a grip's own")


# ids become path segments of the inner request. pydantic's $ does not match before a trailing newline
Id = Annotated[str, Field(pattern=r"^[A-Za-z0-9_-]{1,64}$")]


class Api:
    """the app's own HTTP routes, called as whoever called the MCP server."""

    def __init__(self, app: FastAPI, ctx: Context):
        incoming = ctx.headers or {}
        self._app = app
        self._headers = {name: incoming[name] for name in IDENTITY_HEADERS if incoming.get(name)}

    async def request(self, method: str, path: str, **kwargs: Any) -> httpx.Response:
        transport = httpx.ASGITransport(app=self._app, raise_app_exceptions=False)
        async with httpx.AsyncClient(
            transport=transport, base_url="http://tracefinity.internal", headers=self._headers, timeout=None
        ) as client:
            response = await client.request(method, path, **kwargs)
        if response.is_error:
            raise ToolError(_error_text(response))
        return response

    async def get(self, path: str) -> Any:
        return (await self.request("GET", path)).json()

    async def send(self, method: str, path: str, body: Any = None) -> Any:
        return (await self.request(method, path, json=body)).json()

    async def session(self, photo_id: str) -> Session:
        return Session.model_validate(await self.get(f"/api/sessions/{photo_id}"))

    async def tool(self, tool_id: str) -> ToolDetailResponse:
        return ToolDetailResponse.model_validate(await self.get(f"/api/tools/{tool_id}"))

    async def bin(self, bin_id: str) -> BinModel:
        return BinModel.model_validate(await self.get(f"/api/bins/{bin_id}"))

    async def shaped_tools(self) -> set[str]:
        return {t["id"] for t in (await self.get("/api/tools"))["tools"] if t["shape_source"]}

    async def bin_summary(self, bin_id: str) -> dict[str, Any]:
        return _bin_summary(await self.bin(bin_id), await self.shaped_tools())

    async def save_outlines(self, photo_id: str, polygons: list[Polygon]) -> None:
        await self.send("PUT", f"/api/sessions/{photo_id}/polygons", {"polygons": [p.model_dump() for p in polygons]})

    async def save_bin(self, bin_data: BinModel) -> None:
        body = bin_data.model_dump(include={"name", "auto_size", "bin_config", "placed_tools", "text_labels", "finger_slots"})
        await self.send("PUT", f"/api/bins/{bin_data.id}", body)

    async def image(self, stored_path: str) -> PILImage.Image:
        response = await self.request("GET", f"/storage/{stored_path}")
        return PILImage.open(io.BytesIO(response.content)).convert("RGB")


def _error_text(response: httpx.Response) -> str:
    try:
        detail = response.json()["detail"]
    except (ValueError, KeyError, TypeError):
        return f"Tracefinity answered with status {response.status_code}"
    if isinstance(detail, dict):
        detail = detail.get("message", detail)
    if isinstance(detail, list):
        detail = "; ".join(f"{'.'.join(map(str, e.get('loc', ())))}: {e.get('msg')}" for e in detail)
    return str(detail)


# --- summaries: outlines have hundreds of points, so an agent gets sizes instead ---


def _outline_summary(number: int, poly: Polygon, scale: float | None) -> dict[str, Any]:
    x0, y0, x1, y1 = outline_box(poly.points)
    return {
        "number": number,
        "id": poly.id,
        "label": poly.label,
        "size_mm": outline_size_mm(poly, scale) if scale else None,
        "height_mm": poly.height_mm,
        "box_px": [round(v) for v in (x0, y0, x1 - x0, y1 - y0)],
        "holes": len(poly.interior_rings),
    }


async def _photo_summary(api: Api, session: Session) -> dict[str, Any]:
    ready = session.corrected_image_path is not None
    polygons = session.polygons or []
    summary = {
        "photo_id": session.id,
        "name": session.name,
        "stage": "traced" if polygons else "ready to trace" if ready else "needs set_paper",
        "paper_size": session.paper_size,
        "paper_corners_px": None if ready else [[p.x, p.y] for p in session.corners or []] or None,
        "warnings": [w.message for w in session.photo_warnings or []],
        "outlines": [_outline_summary(i, p, session.scale_factor) for i, p in enumerate(polygons, 1)],
    }
    if ready:
        preview = await api.send(
            "POST", f"/api/sessions/{session.id}/height-preview", {"polygons": [p.model_dump() for p in polygons]}
        )
        summary["camera_distance_mm"] = preview["camera_distance_mm"]
        summary["height_corrected_sizes_mm"] = preview["sizes_mm"]
        if preview["error"]:
            summary["warnings"].append(preview["error"])
    return summary


def _tool_size(points: list[Point]) -> tuple[float, float]:
    return outline_size_mm(Polygon(id="", label="", points=points), 1.0)


def _box_size(points: list[Point]) -> tuple[float, float]:
    x0, y0, x1, y1 = outline_box(points)
    return x1 - x0, y1 - y0


def _tool_summary(tool: Tool) -> dict[str, Any]:
    return {
        "tool_id": tool.id,
        "name": tool.name,
        "size_mm": _tool_size(tool.points) if tool.points else None,
        "smoothed": tool.smoothed,
        "smooth_level": tool.smooth_level,
        "box_size_mm": [round(v, 1) for v in _box_size(tool.points)] if tool.points else None,
        "finger_holes": [h.model_dump(include=set(HoleSpec.model_fields)) for h in tool.finger_holes],
        "category": tool.category,
        "drawer": tool.drawer,
        "tags": tool.tags,
        "photo_id": tool.source_session_id,
        "height_mm": tool.height_mm,
        "shape": tool.shape.source if tool.shape else None,
    }


def _hole_outline(hole: FingerHole) -> list[tuple[float, float]]:
    rectangular = hole.shape in ("rectangle", "filleted_rectangle")
    if not rectangular and hole.shape != "square":
        return list(ShapelyPoint(hole.x, hole.y).buffer(hole.radius).exterior.coords)[:-1]
    half_w = (hole.width if rectangular and hole.width else hole.radius * 2) / 2
    half_h = (hole.height if rectangular and hole.height else hole.radius * 2) / 2
    cos, sin = math.cos(math.radians(hole.rotation)), math.sin(math.radians(hole.rotation))
    corners = [(-half_w, -half_h), (half_w, -half_h), (half_w, half_h), (-half_w, half_h)]
    return [(hole.x + a * cos - b * sin, hole.y + a * sin + b * cos) for a, b in corners]


def _wall_left(hole: FingerHole, bc: BinConfig) -> float:
    """wall between a finger cutout and the outside of the bin, as wallLeftByCutout
    in frontend/src/lib/binSizing.ts: cutouts are not clipped to the bin interior"""
    inset, corner = 0.25, 3.75
    shell = box(
        inset + corner, inset + corner, bc.grid_x * GF_GRID - inset - corner, bc.grid_y * GF_GRID - inset - corner
    ).buffer(corner)
    cutout = ShapelyPolygon(_hole_outline(hole))
    return (shell.exterior.distance(cutout) if shell.contains(cutout) else 0.0) - bc.cutout_chamfer


GRIP_BLOCKED = {
    "size": "make it wider or give it more room",
    "wall": "the bin wall is in the way",
    "tool": "a tool is in the way",
}


def _bin_problems(bin_data: BinModel, shaped: set[str]) -> list[str]:
    """what would make the printed bin wrong, by the rules the generator cuts with.
    `shaped` names the library tools that have a shape."""
    bc = bin_data.bin_config
    problems = []
    edge = 0.25 + bin_interior_inset(bc.wall_thickness, bc.stacking_lip) + bc.cutout_clearance - 1e-6
    outlined = [pt for pt in bin_data.placed_tools if len(pt.points) >= 3]
    for pt in outlined:
        x0, y0, x1, y1 = outline_box(pt.points)
        if min(x0, y0) < edge or x1 > bc.grid_x * GF_GRID - edge or y1 > bc.grid_y * GF_GRID - edge:
            problems.append(f"{pt.name} reaches into the bin wall, so its pocket will be cut short")
    shapes = [ShapelyPolygon([(p.x, p.y) for p in pt.points]).buffer(0) for pt in outlined]
    for i, a in enumerate(shapes):
        for j in range(i + 1, len(shapes)):
            if a.distance(shapes[j]) < 2 * bc.cutout_clearance + 1e-6:
                problems.append(f"the pockets of {outlined[i].name} and {outlined[j].name} run into each other")
    for pt in bin_data.placed_tools:
        if any(not h.disabled and not is_grip(h.shape) and _wall_left(h, bc) < bc.wall_thickness - 0.05 for h in pt.finger_holes):
            problems.append(f"a finger cutout of {pt.name} cuts into or through the bin wall")
    wall = edge - bc.cutout_clearance
    space = (wall, wall, bc.grid_x * GF_GRID - wall, bc.grid_y * GF_GRID - wall)
    rings = [[(p.x, p.y) for p in pt.points] for pt in outlined]
    for pt in outlined:
        for grip in tool_grips(pt.points, pt.finger_holes):
            if reason := grip.blocked(space, rings):
                problems.append(f"no room for a finger in the {grip.shape} grip of {pt.name}: {GRIP_BLOCKED[reason]}")
    names = {pt.id: pt.name for pt in outlined}
    for slot in bin_data.finger_slots:
        area = resolve_slot(slot, [(pt.id, ring) for pt, ring in zip(outlined, rings, strict=True)])
        blocked = slot_blocked(slot, area, space) if area else None
        if blocked:
            where, *ids = blocked
            beside = " and ".join([names[i] for i in ids] + (["the bin wall"] if where == "wall" else []))
            problems.append(
                f"no room for a finger in the finger slot between {beside}" if ids
                else "the bin wall makes a finger slot too narrow for a finger")
    limit = _max_pocket_depth(bc)
    for pt in outlined:
        depth = pt.depth_override if pt.depth_override is not None else bc.cutout_depth
        if pt.depth_split:
            depth = max(depth, pt.depth_split.depth)
        # the insert lies on the pocket floor, so the generator cuts that much deeper. a shaped floor has none
        no_insert = pt.tool_id in shaped and pt.shaped_floor and not pt.depth_split
        insert = bc.insert_height if bc.insert_enabled and not no_insert else 0
        if depth + insert > limit:
            problems.append(f"{pt.name} asks for a {depth:g} mm pocket, but this bin allows {limit - insert:g} mm")
    return problems


def _bin_summary(bin_data: BinModel, shaped: set[str]) -> dict[str, Any]:
    config = bin_data.bin_config
    placed = []
    for pt in bin_data.placed_tools:
        x0, y0, x1, y1 = outline_box(pt.points) if pt.points else (0.0, 0.0, 0.0, 0.0)
        placed.append({
            "placement_id": pt.id,
            "tool_id": pt.tool_id,
            "name": pt.name,
            "center_mm": [round((x0 + x1) / 2, 1), round((y0 + y1) / 2, 1)],
            "box_size_mm": [round(x1 - x0, 1), round(y1 - y0, 1)],
            "rotation": pt.rotation,
            "depth_mm": pt.depth_override if pt.depth_override is not None else config.cutout_depth,
            "shaped_floor": pt.shaped_floor,
        })
    return {
        "bin_id": bin_data.id,
        "name": bin_data.name,
        "project_id": bin_data.project_id,
        "size_mm": [config.grid_x * GF_GRID, config.grid_y * GF_GRID, config.height_units * 7],
        "auto_size": bin_data.auto_size,
        "settings": config.model_dump(include=set(BinSettings.model_fields)),
        "placed_tools": placed,
        "finger_slots": [
            {"tools": [c.tool_id for c in area.crossings], "box_mm": [round(v, 1) for v in area.box]}
            for area in _slot_areas(bin_data)
        ],
        "labels": [tl.model_dump(exclude={"id"}) for tl in bin_data.text_labels],
        "problems": _bin_problems(bin_data, shaped),
    }


# --- layout, matching what the bin page does when auto-size is on ---


def _shift(pt, dx: float, dy: float) -> None:
    pt.points = [Point(x=p.x + dx, y=p.y + dy) for p in pt.points]
    pt.finger_holes = [h.model_copy(update={"x": h.x + dx, "y": h.y + dy}) for h in pt.finger_holes]
    pt.interior_rings = [[Point(x=p.x + dx, y=p.y + dy) for p in ring] for ring in pt.interior_rings]


def _turn(pt, rotation: float) -> None:
    """turn a placement about its centroid, the pivot sync_placed_tools uses"""
    delta = rotation - pt.rotation
    cos, sin = math.cos(math.radians(delta)), math.sin(math.radians(delta))
    cx = sum(p.x for p in pt.points) / len(pt.points)
    cy = sum(p.y for p in pt.points) / len(pt.points)

    def turned(p) -> dict[str, float]:
        dx, dy = p.x - cx, p.y - cy
        return {"x": cx + dx * cos - dy * sin, "y": cy + dx * sin + dy * cos}

    pt.points = [Point(**turned(p)) for p in pt.points]
    pt.finger_holes = [
        h.model_copy(update={**turned(h), "rotation": h.rotation + delta}) for h in pt.finger_holes
    ]
    pt.interior_rings = [[Point(**turned(p)) for p in ring] for ring in pt.interior_rings]
    pt.rotation = rotation


def _slot_areas(bin_data: BinModel) -> list[SlotArea]:
    outlines = [(pt.id, [(p.x, p.y) for p in pt.points]) for pt in bin_data.placed_tools]
    return [area for slot in bin_data.finger_slots if (area := resolve_slot(slot, outlines))]


def _fit_grid(bin_data: BinModel) -> None:
    """resize an auto-sized bin to its tools and centre them, labels included"""
    outlined = [pt for pt in bin_data.placed_tools if pt.points]
    if not bin_data.auto_size or not outlined:
        return
    bc = bin_data.bin_config
    margin = 2 * (bin_interior_inset(bc.wall_thickness, bc.stacking_lip) + bc.cutout_clearance) + 0.5
    x0, y0, x1, y1 = bounds([
        *(space_box(pt.points, pt.finger_holes) for pt in outlined),
        *(area.box for area in _slot_areas(bin_data)),
    ])
    grid_x = grid_units(x1 - x0, margin, bc.half_grid_base)
    grid_y = grid_units(y1 - y0, margin, bc.half_grid_base)
    if max(grid_x, grid_y) > MAX_BIN_GRID_UNITS or math.ceil(grid_x) * math.ceil(grid_y) > MAX_BIN_GRID_CELLS:
        raise ToolError(f"this layout needs a {grid_x:g} x {grid_y:g} bin, which is larger than Tracefinity makes")
    dx = grid_x * GF_GRID / 2 - (x0 + x1) / 2
    dy = grid_y * GF_GRID / 2 - (y0 + y1) / 2
    for pt in outlined:
        _shift(pt, dx, dy)
    for label in bin_data.text_labels:
        label.x += dx
        label.y += dy
    for slot in bin_data.finger_slots:
        slot.at += dy if slot.axis == "x" else dx
    bin_data.bin_config = type(bc).model_validate({**bc.model_dump(), "grid_x": grid_x, "grid_y": grid_y})


# --- pictures ---


def _badge(draw: ImageDraw.ImageDraw, xy: tuple[float, float], text: str, colour: str) -> None:
    font = ImageFont.load_default(size=22)
    draw.text(xy, text, fill="white", font=font, anchor="mm", stroke_width=5, stroke_fill=colour)


def _loop(draw: ImageDraw.ImageDraw, points: list[tuple[float, float]], colour: str, width: int = 4) -> None:
    draw.line([*points, points[0]], fill=colour, width=width, joint="curve")


def _jpeg(img: PILImage.Image) -> Image:
    out = io.BytesIO()
    img.save(out, format="JPEG", quality=85)
    return Image(data=out.getvalue(), format="jpeg")


def _draw_photo(img: PILImage.Image, session: Session) -> tuple[PILImage.Image, float]:
    factor = min(1.0, MAX_VIEW_PX / max(img.size))
    img = img.resize((round(img.width * factor), round(img.height * factor)))
    draw = ImageDraw.Draw(img)

    def view(points: list[Point]) -> list[tuple[float, float]]:
        return [(p.x * factor, p.y * factor) for p in points]

    if not session.corrected_image_path:
        if session.corners:
            corners = view(session.corners)
            _loop(draw, corners, OUTLINE_COLOURS[0])
            for name, corner in zip(("TL", "TR", "BR", "BL"), corners):
                _badge(draw, corner, name, OUTLINE_COLOURS[0])
        return img, factor
    for i, poly in enumerate(session.polygons or [], 1):
        colour = OUTLINE_COLOURS[(i - 1) % len(OUTLINE_COLOURS)]
        for ring in [poly.points, *poly.interior_rings]:
            if len(ring) > 1:
                _loop(draw, view(ring), colour)
        x0, y0, x1, y1 = outline_box(poly.points)
        _badge(draw, ((x0 + x1) / 2 * factor, (y0 + y1) / 2 * factor), str(i), colour)
    return img, factor


def _draw_bin(bin_data: BinModel) -> PILImage.Image:
    bc = bin_data.bin_config
    width, height = bc.grid_x * GF_GRID, bc.grid_y * GF_GRID
    s = 1000 / max(width, height)
    pad = 20
    img = PILImage.new("RGB", (round(width * s) + 2 * pad, round(height * s) + 2 * pad), "white")
    draw = ImageDraw.Draw(img)

    def at(x: float, y: float) -> tuple[float, float]:
        return x * s + pad, y * s + pad

    for step in range(math.ceil(bc.grid_x) + 1):
        x = min(step * GF_GRID, width)
        draw.line([at(x, 0), at(x, height)], fill="#cccccc", width=2)
    for step in range(math.ceil(bc.grid_y) + 1):
        y = min(step * GF_GRID, height)
        draw.line([at(0, y), at(width, y)], fill="#cccccc", width=2)
    wall = 0.25 + bin_interior_inset(bc.wall_thickness, bc.stacking_lip)
    draw.rectangle([at(wall, wall), at(width - wall, height - wall)], outline="#555555", width=3)
    for i, pt in enumerate(bin_data.placed_tools, 1):
        if len(pt.points) < 2:
            continue
        colour = OUTLINE_COLOURS[(i - 1) % len(OUTLINE_COLOURS)]
        for ring in [pt.points, *pt.interior_rings]:
            if len(ring) > 1:
                _loop(draw, [at(p.x, p.y) for p in ring], colour)
        for hole in pt.finger_holes:
            if hole.disabled or is_grip(hole.shape):
                continue
            _loop(draw, [at(x, y) for x, y in _hole_outline(hole)], colour, 2)
        for grip in tool_grips(pt.points, pt.finger_holes):
            for pad in grip.pads:
                _loop(draw, [at(x, y) for x, y in pad], colour, 2)
        x0, y0, x1, y1 = outline_box(pt.points)
        _badge(draw, at((x0 + x1) / 2, (y0 + y1) / 2), str(i), colour)
    for area in _slot_areas(bin_data):
        x0, y0, x1, y1 = area.box
        draw.rectangle([at(x0, y0), at(x1, y1)], outline="#555555", width=2)
    for label in bin_data.text_labels:
        font = ImageFont.load_default(size=max(10, label.font_size * s))
        draw.text(at(label.x, label.y), label.text, fill="black", font=font, anchor="mm")
    return img


def _draw_tool(tool: Tool, view: ToolShapeView | None) -> PILImage.Image:
    """the outline over the tool's underside, and below it the tool from the side"""
    x0, y0, x1, y1 = outline_box(tool.points)
    x0, y0, x1, y1 = x0 - 4, y0 - 4, x1 + 4, y1 + 4
    s = min(1000 / (x1 - x0), 1000 / (y1 - y0))
    pad = 20
    side_s = min(s, 1000 / view.length_mm) if view else 0
    side = round(view.height_mm * side_s) + 70 if view else 0
    top = round((y1 - y0) * s) + 2 * pad
    width = max(round((x1 - x0) * s), round(view.length_mm * side_s) if view else 0) + 2 * pad
    img = PILImage.new("RGB", (width, top + side), "white")
    draw = ImageDraw.Draw(img)

    def at(p: Point) -> tuple[float, float]:
        return (p.x - x0) * s + pad, (p.y - y0) * s + pad

    if view:
        x, y, w, h = view.map_box
        under = PILImage.open(io.BytesIO(base64.b64decode(view.map.partition(",")[2]))).convert("RGBA")
        under = under.resize((max(1, round(w * s)), max(1, round(h * s))))
        img.paste(under, tuple(round(v) for v in at(Point(x=x, y=y))), under)
    for ring in [tool.points, *tool.interior_rings]:
        if len(ring) > 1:
            _loop(draw, [at(p) for p in ring], OUTLINE_COLOURS[0])
    if view:
        table = top + side - 40
        edge = [(pad + p.at * view.length_mm * side_s, p) for p in view.section]
        draw.polygon(
            [(x, table - p.top * side_s) for x, p in edge]
            + [(x, table - p.bottom * side_s) for x, p in reversed(edge)], fill="#9db7c9", outline="#1e4078",
        )
        draw.line([(pad, table), (width - pad, table)], fill="black", width=2)
        font = ImageFont.load_default(size=18)
        draw.text((pad, table + 8), f"side view, {view.height_mm:g} mm tall, on the table", fill="black", font=font)
    return img


def _outline(session: Session, outline_id: str) -> Polygon:
    for poly in session.polygons or []:
        if poly.id == outline_id:
            return poly
    raise ToolError(f"photo {session.id} has no outline {outline_id}")


def _download_paths(base: str, result: dict[str, Any]) -> dict[str, str]:
    names = {"threemf_url": "bin.3mf", "zip_url": "bin_parts.zip", "insert_stl_url": "bin_insert.stl"}
    paths = {"stl": f"{base}/bin.stl", "fit_test_stl": f"{base}/bin_fit_test.stl"}
    for key, filename in names.items():
        if result.get(key):
            paths[re.sub("_(stl_)?url$", "", key)] = f"{base}/{filename}"
    return paths


def build_server(app: FastAPI) -> MCPServer:
    server = MCPServer(
        "tracefinity",
        title="Tracefinity",
        instructions=INSTRUCTIONS,
        version=settings.app_version if settings.show_app_version else "",
        # the app configures logging itself
        log_level=None,
        # nothing to push: each request stands alone
        subscriptions=False,
    )
    # local models need several GB each run, and agents call tools in parallel
    trace_lock = asyncio.Lock()

    @server.tool(annotations=READ)
    async def list_photos(ctx: Context, limit: Annotated[int, Field(ge=1, le=200)] = 20) -> dict[str, Any]:
        """List uploaded photos, newest first."""
        sessions = (await Api(app, ctx).get("/api/sessions"))["sessions"]
        keys = ("name", "created_at", "tool_count")
        return {
            "total": len(sessions),
            "photos": [{"photo_id": s["id"], **{k: s[k] for k in keys}} for s in sessions[:limit]],
        }

    @server.tool(annotations=READ)
    async def get_photo(ctx: Context, photo_id: Id) -> dict[str, Any]:
        """Get a photo's stage, warnings and traced outlines, with their ids and sizes."""
        api = Api(app, ctx)
        return await _photo_summary(api, await api.session(photo_id))

    @server.tool(annotations=READ, structured_output=False)
    async def view_photo(ctx: Context, photo_id: Id) -> list[Any]:
        """See the photo with the detected paper corners or, once set_paper is done, the numbered outlines."""
        api = Api(app, ctx)
        session = await api.session(photo_id)
        path = session.corrected_image_path or session.original_image_path
        if not path:
            raise ToolError("this photo's image is gone")
        image = await api.image(path)
        view, factor = await asyncio.to_thread(_draw_photo, image, session)
        note = (
            f"The photo is {image.width} x {image.height} px, shown at {view.width} x {view.height}. "
            f"Divide positions you read off this picture by {factor:.4f} before passing them to a tool."
        )
        return [note, _jpeg(view)]

    @server.tool(annotations=CHANGE)
    async def set_paper(
        ctx: Context,
        photo_id: Id,
        paper_size: PaperSize,
        corners: Annotated[
            list[tuple[float, float]] | None,
            Field(min_length=4, max_length=4, description="[x, y] in photo px: top left, top right, bottom right, bottom left"),
        ] = None,
    ) -> dict[str, Any]:
        """Set the paper size, and its corners if the detected ones are wrong. This sets the scale for every
        measurement and can be done once per photo: the original is then replaced by a flattened copy."""
        api = Api(app, ctx)
        session = await api.session(photo_id)
        if session.corrected_image_path:
            raise ToolError("the paper is already set for this photo; upload it again to change it")
        points = [{"x": x, "y": y} for x, y in corners] if corners else [p.model_dump() for p in session.corners or []]
        if len(points) != 4:
            raise ToolError("no paper was found in this photo; use view_photo and pass its four corners")
        await api.send(
            "POST", f"/api/sessions/{photo_id}/corners", {"paper_size": paper_size, "corners": points}
        )
        return await _photo_summary(api, await api.session(photo_id))

    @server.tool(annotations=CHANGE)
    async def trace_photo(
        ctx: Context,
        photo_id: Id,
        tracer: Annotated[str | None, Field(description="a tracer id from list_tracers; the default is the first")] = None,
        replace: Annotated[bool, Field(description="throw away the photo's current outlines, edits included")] = False,
    ) -> dict[str, Any]:
        """Trace every tool in the photo. Takes from seconds to a minute or more."""
        api = Api(app, ctx)
        async with trace_lock:
            if (await api.session(photo_id)).polygons and not replace:
                raise ToolError("this photo already has outlines; pass replace=true to trace it again and lose them")
            await api.send("POST", f"/api/sessions/{photo_id}/trace", {"tracer": tracer})
        return await _photo_summary(api, await api.session(photo_id))

    @server.tool(annotations=READ)
    async def list_tracers(ctx: Context) -> dict[str, Any]:
        """List the tracing models this server offers. Local ones keep the photo on the server."""
        status = await Api(app, ctx).get("/api/api-keys")
        return {"tracers": [t for t in status["tracers"] if not t["needs_key"]]}

    @server.tool(annotations=ADD)
    async def trace_region(
        ctx: Context,
        photo_id: Id,
        x: float,
        y: float,
        width: Annotated[float, Field(gt=0)],
        height: Annotated[float, Field(gt=0)],
    ) -> dict[str, Any]:
        """Trace one tool the full trace missed, inside a box in photo px, and add it to the outlines."""
        api = Api(app, ctx)
        async with trace_lock:
            count = len((await api.session(photo_id)).polygons or [])
            found = await api.send(
                "POST", f"/api/sessions/{photo_id}/trace-region",
                {"x": x, "y": y, "width": width, "height": height, "label_start": count + 1},
            )
            # read again: tracing takes long enough for an edit to land meanwhile
            session = await api.session(photo_id)
            added = [Polygon.model_validate(p) for p in found["polygons"]]
            await api.save_outlines(photo_id, [*(session.polygons or []), *added])
        return await _photo_summary(api, await api.session(photo_id))

    @server.tool(annotations=CHANGE)
    async def merge_outlines(
        ctx: Context, photo_id: Id, outline_ids: Annotated[list[str], Field(min_length=2, max_length=50)]
    ) -> dict[str, Any]:
        """Join outlines that belong to one tool. The result keeps the first one's id and label."""
        api = Api(app, ctx)
        session = await api.session(photo_id)
        if len(set(outline_ids)) != len(outline_ids):
            raise ToolError("outline_ids lists the same outline twice")
        parts = [_outline(session, i) for i in outline_ids]
        merged = await api.send(
            "POST", f"/api/sessions/{photo_id}/polygons/merge", {"polygons": [p.model_dump() for p in parts]}
        )
        joined = Polygon.model_validate(merged["polygons"][0])
        kept = [
            joined if p.id == outline_ids[0] else p
            for p in session.polygons or [] if p.id == outline_ids[0] or p.id not in outline_ids
        ]
        await api.save_outlines(photo_id, kept)
        return await _photo_summary(api, await api.session(photo_id))

    @server.tool(annotations=CHANGE)
    async def split_outline(
        ctx: Context,
        photo_id: Id,
        outline_id: str,
        cut: Annotated[
            list[tuple[float, float]],
            Field(min_length=2, max_length=200, description="[x, y] points in photo px of a line right across the outline"),
        ],
    ) -> dict[str, Any]:
        """Cut one outline that covers two tools. The larger piece keeps the id and label."""
        api = Api(app, ctx)
        session = await api.session(photo_id)
        poly = _outline(session, outline_id)
        current = session.polygons or []
        pieces = await api.send("POST", f"/api/sessions/{photo_id}/polygons/split", {
            "polygon": poly.model_dump(),
            "cut": [{"x": x, "y": y} for x, y in cut],
            "label_start": len(current) + 1,
        })
        split = [Polygon.model_validate(p) for p in pieces["polygons"]]
        at = current.index(poly)
        await api.save_outlines(photo_id, [*current[:at], *split, *current[at + 1:]])
        return await _photo_summary(api, await api.session(photo_id))

    @server.tool(annotations=CHANGE)
    async def update_outline(
        ctx: Context,
        photo_id: Id,
        outline_id: str,
        label: str | None = None,
        height_mm: Annotated[
            float | None,
            Field(ge=0, le=MAX_TOOL_HEIGHT_MM, description="how far the tool's outer edge stands above the paper; 0 clears it"),
        ] = None,
        camera_distance_mm: Annotated[
            float | None,
            Field(ge=MIN_CAMERA_DISTANCE_MM, le=MAX_CAMERA_DISTANCE_MM,
                  description="measured camera to paper distance for the whole photo, needed when get_photo shows none"),
        ] = None,
    ) -> dict[str, Any]:
        """Name an outline, or set the tool height that corrects its size. Anything left out keeps its value."""
        api = Api(app, ctx)
        session = await api.session(photo_id)
        poly = _outline(session, outline_id)
        if camera_distance_mm is not None:
            await api.send("PUT", f"/api/sessions/{photo_id}/camera-distance", {"distance_mm": camera_distance_mm})
        if label is not None:
            poly.label = label
        if height_mm is not None:
            poly.height_mm = height_mm or None
        await api.save_outlines(photo_id, session.polygons or [])
        return await _photo_summary(api, await api.session(photo_id))

    @server.tool(annotations=ADD)
    async def save_tools(
        ctx: Context,
        photo_id: Id,
        outline_ids: Annotated[list[str] | None, Field(description="leave out to save every outline")] = None,
    ) -> dict[str, Any]:
        """Add outlines to the tool library as new tools. Calling it twice makes duplicates."""
        api = Api(app, ctx)
        if outline_ids is not None:
            session = await api.session(photo_id)
            for outline_id in outline_ids:
                _outline(session, outline_id)
        saved = await api.send("POST", f"/api/sessions/{photo_id}/save-tools", {"polygon_ids": outline_ids})
        return {"tools": [_tool_summary(await api.tool(tool_id)) for tool_id in saved["tool_ids"]]}

    @server.tool(annotations=READ)
    async def list_tools(
        ctx: Context,
        search: Annotated[str | None, Field(description="words to find in the name, category, drawer or tags")] = None,
        limit: Annotated[int, Field(ge=1, le=500)] = 50,
    ) -> dict[str, Any]:
        """List the tool library, newest first."""
        tools = (await Api(app, ctx).get("/api/tools"))["tools"]
        words = (search or "").lower().split()

        def matches(t: dict[str, Any]) -> bool:
            text = " ".join([t["name"], t["category"] or "", t["drawer"] or "", *t["tags"]]).lower()
            return all(w in text for w in words)

        found = [t for t in tools if matches(t)]
        return {"total": len(found), "tools": [
            {
                "tool_id": t["id"],
                "name": t["name"],
                "size_mm": _tool_size([Point(**p) for p in t["points"]]) if t["points"] else None,
                "category": t["category"],
                "drawer": t["drawer"],
                "tags": t["tags"],
            }
            for t in found[:limit]
        ]}

    @server.tool(annotations=CHANGE)
    async def update_tool(
        ctx: Context,
        tool_id: Id,
        name: str | None = None,
        length_mm: Annotated[
            float | None, Field(gt=1, le=1000, description="measured length of the longest side; scales the whole outline")
        ] = None,
        smoothed: Annotated[bool | None, Field(description="smooth curves instead of the exact trace")] = None,
        category: str | None = None,
        drawer: str | None = None,
        tags: list[str] | None = None,
        finger_holes: Annotated[
            list[HoleSpec] | None, Field(description="replaces all the tool's finger cutouts; check them with view_bin")
        ] = None,
    ) -> dict[str, Any]:
        """Change a library tool. Anything left out keeps its value. Bins that use the tool follow it."""
        api = Api(app, ctx)
        tool = await api.tool(tool_id)
        given = {"name": name, "smoothed": smoothed, "category": category, "drawer": drawer, "tags": tags}
        body: dict[str, Any] = {k: v for k, v in given.items() if v is not None}
        if length_mm is not None:
            body.update(_scaled_tool(tool, length_mm))
        if finger_holes is not None:
            body["finger_holes"] = _finger_holes(tool, finger_holes)
        await api.send("PUT", f"/api/tools/{tool_id}", body)
        return _tool_summary(await api.tool(tool_id))

    @server.tool(annotations=READ, structured_output=False)
    async def view_tool(ctx: Context, tool_id: Id) -> list[Any]:
        """See a library tool's outline and, if it has a shape, its underside (dark where it touches the table,
        pale where it is high) and side view. The coloured area should fill the outline."""
        api = Api(app, ctx)
        tool = await api.tool(tool_id)
        if len(tool.points) < 3:
            raise ToolError("this tool has no outline")
        view = ToolShapeView.model_validate(await api.get(f"/api/tools/{tool_id}/shape")) if tool.shape else None
        note = (
            f"Section along the long side, {view.angle:g} degrees from the tool's x axis, as [at, bottom, top]: "
            + str([[round(p.at, 3), p.bottom, p.top] for p in view.section[:: max(1, len(view.section) // 30)]])
        ) if view else "This tool has no shape, so its pockets have flat floors."
        return [note, _jpeg(await asyncio.to_thread(_draw_tool, tool, view))]

    @server.tool(annotations=CHANGE)
    async def shape_tool(
        ctx: Context,
        model: Annotated[str, Field(min_length=1, max_length=MAX_MODEL_TEXT, description="the model as OBJ or ASCII STL text")],
        tool_id: Annotated[Id | None, Field(description="the tool to shape; leave out to make a new one from the model")] = None,
        format: Literal["obj", "stl"] = "obj",
        name: Annotated[str | None, Field(description="for a new tool")] = None,
        up: Annotated[
            Literal["x", "-x", "y", "-y", "z", "-z"] | None,
            Field(description="the model's axis that points up when the tool lies in its bin; left out, it is worked out"),
        ] = None,
        unit: Annotated[
            Literal["mm", "cm", "in", "m"] | None, Field(description="for a new tool; a given outline sets the size itself")
        ] = None,
        height_mm: Annotated[
            float | None, Field(gt=0, le=MAX_TOOL_HEIGHT_MM, description="measured height; stretches the model to it")
        ] = None,
    ) -> dict[str, Any]:
        """Make a tool's pockets follow the underside of a 3D model, open above so the tool lifts straight out.
        The model is turned, scaled and laid on the tool's outline, which stays as traced. Model the whole solid
        tool, lying as in its photo. Replaces the tool's current shape. Check warnings, then view_tool."""
        api = Api(app, ctx)
        if tool_id is not None and (name is not None or unit is not None):
            raise ToolError("name and unit are for a new tool; leave out tool_id to make one")
        form = {"up": up, "height_mm": height_mm, "name": name or (None if tool_id else "tool"), "unit": unit}
        response = await api.request(
            "POST", f"/api/tools/{tool_id}/model" if tool_id else "/api/tools/from-model",
            files={"model": (f"model.{format}", model.encode())},
            data={k: str(v) for k, v in form.items() if v is not None},
        )
        result = response.json()
        return {**_tool_summary(await api.tool(result["tool_id"])),
                **{k: result[k] for k in ("up", "match", "scale", "warnings")}}

    @server.tool(annotations=CHANGE)
    async def set_side_profile(
        ctx: Context,
        tool_id: Id,
        points: Annotated[
            list[tuple[float, float, float]],
            Field(min_length=2, max_length=200, description="[at, bottom, top] in order: at runs from 0 to 1 along "
                  "the tool, bottom and top are mm above the table. bottom is 0 where the tool rests"),
        ],
        angle: Annotated[
            float | None,
            Field(description="direction `at` runs in, in degrees from the tool's x axis, y down; "
                  "left out, along the outline's long side from its left end, or its top end if upright"),
        ] = None,
    ) -> dict[str, Any]:
        """Make a tool's pockets follow heights along its length, taken to hold right across it. Repeat an `at`
        for a step. Replaces the tool's current shape. Check with view_tool."""
        api = Api(app, ctx)
        await api.send("PUT", f"/api/tools/{tool_id}/side-profile", {
            "points": [{"at": a, "bottom": b, "top": t} for a, b, t in points], "angle": angle,
        })
        return _tool_summary(await api.tool(tool_id))

    @server.tool(annotations=CHANGE)
    async def clear_tool_shape(ctx: Context, tool_id: Id) -> dict[str, Any]:
        """Forget a tool's shape, so its pockets have flat floors again. Its height stays."""
        api = Api(app, ctx)
        await api.send("DELETE", f"/api/tools/{tool_id}/shape")
        return _tool_summary(await api.tool(tool_id))

    @server.tool(annotations=READ)
    async def list_bins(ctx: Context, limit: Annotated[int, Field(ge=1, le=500)] = 50) -> dict[str, Any]:
        """List bins, newest first."""
        bins = (await Api(app, ctx).get("/api/bins"))["bins"]
        keys = ("name", "project_id", "created_at", "grid_x", "grid_y", "height_units", "tool_ids")
        return {"total": len(bins), "bins": [{"bin_id": b["id"], **{k: b[k] for k in keys}} for b in bins[:limit]]}

    @server.tool(annotations=READ)
    async def list_projects(ctx: Context) -> dict[str, Any]:
        """List bin projects: groups of tools and bins planned together."""
        projects = (await Api(app, ctx).get("/api/bin-projects"))["projects"]
        keys = ("name", "description", "status", "tool_count", "bin_count", "unplaced_count")
        return {"projects": [{"project_id": p["id"], **{k: p[k] for k in keys}} for p in projects]}

    @server.tool(annotations=READ)
    async def get_bin(ctx: Context, bin_id: Id) -> dict[str, Any]:
        """Get a bin's settings and tool positions, and any problems that would spoil the print."""
        return await Api(app, ctx).bin_summary(bin_id)

    @server.tool(annotations=READ, structured_output=False)
    async def view_bin(ctx: Context, bin_id: Id) -> list[Any]:
        """See the bin from above: tool outlines and finger cutouts, numbered in placed_tools order, inside
        the usable area. Clearance is not drawn."""
        api = Api(app, ctx)
        bin_data = await api.bin(bin_id)
        problems = "; ".join(_bin_problems(bin_data, await api.shaped_tools())) or "none"
        return [f"Problems: {problems}", _jpeg(await asyncio.to_thread(_draw_bin, bin_data))]

    @server.tool(annotations=ADD)
    async def create_bin(
        ctx: Context,
        tool_ids: Annotated[list[Id], Field(min_length=1, description="library tools to place, each once per entry")],
        name: str | None = None,
        config: BinSettings | None = None,
        project_id: Id | None = None,
    ) -> dict[str, Any]:
        """Make a bin holding these tools, spread out and sized to fit. Settings left out come from the
        project's and the user's saved defaults. A tool without cutouts gets a finger grip where one fits
        without a bigger bin, unless the user turned that off."""
        api = Api(app, ctx)
        changes = config.model_dump(exclude_none=True) if config else {}
        # checked before anything is created, so a bad setting leaves no half-made bin
        _checked_config(BinDefaults(), changes)
        # only what was asked for, so the rest comes from the saved defaults
        body = {"name": name, "project_id": project_id, "tool_ids": tool_ids, "bin_config": changes}
        bin_data = BinModel.model_validate(await api.send("POST", "/api/bins", body))
        if {"grid_x", "grid_y"} & changes.keys():
            try:
                _apply_config(bin_data, changes)
                await api.save_bin(bin_data)
            except ToolError:
                # the size is only known once the tools are placed; an agent could not remove this bin itself
                await api.send("DELETE", f"/api/bins/{bin_data.id}")
                raise
        return await api.bin_summary(bin_data.id)

    @server.tool(annotations=CHANGE)
    async def update_bin(
        ctx: Context,
        bin_id: Id,
        name: str | None = None,
        config: BinSettings | None = None,
        auto_size: Annotated[bool | None, Field(description="size the bin to its tools and centre them")] = None,
        labels: Annotated[list[LabelSpec] | None, Field(description="replaces all the bin's labels")] = None,
    ) -> dict[str, Any]:
        """Change a bin's name, settings or text labels. Anything left out keeps its value."""
        api = Api(app, ctx)
        bin_data = await api.bin(bin_id)
        changes = config.model_dump(exclude_none=True) if config else {}
        if auto_size and {"grid_x", "grid_y"} & changes.keys():
            raise ToolError("give either grid_x and grid_y or auto_size=true, not both")
        if name is not None:
            bin_data.name = name
        if auto_size is not None:
            bin_data.auto_size = auto_size
        if labels is not None:
            bin_data.text_labels = [
                TextLabel(id=f"label-{i}", **label.model_dump()) for i, label in enumerate(labels, 1)
            ]
        _apply_config(bin_data, changes)
        await api.save_bin(bin_data)
        return await api.bin_summary(bin_id)

    @server.tool(annotations=CHANGE)
    async def place_tool(
        ctx: Context,
        bin_id: Id,
        placement_id: str,
        center_mm: Annotated[
            tuple[float, float] | None, Field(description="[x, y] from the bin's top-left corner, y down")
        ] = None,
        rotation: Annotated[float | None, Field(description="degrees clockwise from the library outline")] = None,
        depth_mm: Annotated[
            float | None, Field(ge=0, le=200, description="pocket depth for this tool alone; 0 goes back to the bin's")
        ] = None,
        shaped_floor: Annotated[
            bool | None, Field(description="follow the tool's shape, if it has one; false cuts a flat floor")
        ] = None,
    ) -> dict[str, Any]:
        """Move, turn or set the depth of one tool in a bin. An auto-sized bin then refits and recentres its
        tools, so only their positions relative to each other hold."""
        api = Api(app, ctx)
        bin_data = await api.bin(bin_id)
        pt = next((p for p in bin_data.placed_tools if p.id == placement_id), None)
        if pt is None:
            raise ToolError(f"bin {bin_id} has no placement {placement_id}")
        if (rotation is not None or center_mm is not None) and not pt.points:
            raise ToolError("this tool has no outline to move")
        x0, y0, x1, y1 = outline_box(pt.points) if pt.points else (0.0, 0.0, 0.0, 0.0)
        target = center_mm or ((x0 + x1) / 2, (y0 + y1) / 2)
        if rotation is not None:
            _turn(pt, rotation % 360)
        if pt.points:
            x0, y0, x1, y1 = outline_box(pt.points)
            _shift(pt, target[0] - (x0 + x1) / 2, target[1] - (y0 + y1) / 2)
        if depth_mm is not None:
            pt.depth_override = depth_mm or None
        if shaped_floor is not None:
            pt.shaped_floor = shaped_floor
        _fit_grid(bin_data)
        await api.save_bin(bin_data)
        return await api.bin_summary(bin_id)

    @server.tool(annotations=ADD)
    async def generate_bin(ctx: Context, bin_id: Id) -> dict[str, Any]:
        """Make the printable files. Returns download paths on this server; a bin larger than the printer bed
        also gets a zip of its parts. Files expire, usually after a day; call this again to remake them."""
        api = Api(app, ctx)
        # the generator uses the stored bin; reading it first brings in changes to its library tools
        bin_data = await api.bin(bin_id)
        result = await api.send("POST", f"/api/bins/{bin_id}/generate")
        problems = _bin_problems(bin_data, await api.shaped_tools())
        if result["warning"]:
            problems.append(result["warning"])
        return {
            "files": _download_paths(f"/api/files/bins/{bin_id}", result),
            "parts": result["split_count"],
            "problems": problems,
        }

    return server


def _finger_holes(tool: Tool, specs: list[HoleSpec]) -> list[dict[str, Any]]:
    current = {h.id: h.model_dump() for h in tool.finger_holes}
    given = [spec.id for spec in specs if spec.id is not None]
    if len(set(given)) != len(given):
        raise ToolError("finger_holes lists the same cutout twice")
    holes = []
    for spec in specs:
        if spec.id is not None and spec.id not in current:
            raise ToolError(f"this tool has no finger cutout {spec.id}")
        if spec.id is None:
            hole = {**spec.model_dump(), "id": str(uuid.uuid4())}
        else:
            hole = {**current[spec.id], **spec.model_dump(exclude_unset=True)}
        if hole["shape"] in ("rectangle", "filleted_rectangle") and not (hole["width"] and hole["height"]):
            raise ToolError("a rectangle needs a width and a height")
        holes.append(hole)
    return holes


def _scaled_tool(tool: Tool, length_mm: float) -> dict[str, Any]:
    """the outline scaled to a measured length, as the tool editor does it: about
    its centroid, with finger cutouts moved but not resized"""
    longest = _tool_size(tool.points)[0] if tool.points else 0
    if longest <= 0:
        raise ToolError("this tool has no outline to scale")
    f = length_mm / longest
    cx = sum(p.x for p in tool.points) / len(tool.points)
    cy = sum(p.y for p in tool.points) / len(tool.points)

    def scaled(p) -> dict[str, float]:
        return {"x": cx + (p.x - cx) * f, "y": cy + (p.y - cy) * f}

    body: dict[str, Any] = {
        "points": [scaled(p) for p in tool.points],
        "finger_holes": [{**h.model_dump(), **scaled(h)} for h in tool.finger_holes],
        "interior_rings": [[scaled(p) for p in ring] for ring in tool.interior_rings],
    }
    if tool.source_image_transform:
        a, b, c, d, e, g = tool.source_image_transform
        # keeps the photo under the outline in the editor
        body["source_image_transform"] = [a * f, b * f, c * f, d * f, e * f + cx * (1 - f), g * f + cy * (1 - f)]
    return body


def _checked_config(current: BinDefaults, changes: dict[str, Any]) -> BinDefaults:
    try:
        return type(current).model_validate({**current.model_dump(), **changes})
    except ValueError as e:
        messages = [err["msg"] for err in e.errors()] if hasattr(e, "errors") else [str(e)]
        raise ToolError("; ".join(messages)) from e


def _apply_config(bin_data: BinModel, changes: dict[str, Any]) -> None:
    if {"grid_x", "grid_y"} & changes.keys():
        bin_data.auto_size = False
    bin_data.bin_config = _checked_config(bin_data.bin_config, changes)
    _fit_grid(bin_data)


class _Endpoint:
    """the MCP endpoint, run fresh for each start of the host app"""

    def __init__(self, api: FastAPI):
        self._api = api
        self._manager: StreamableHTTPSessionManager | None = None
        self._running: Any = None

    async def start(self) -> None:
        server = build_server(self._api)
        server.streamable_http_app(
            json_response=True,
            stateless_http=True,
            transport_security=TransportSecuritySettings(
                # any hostname may point here, but a browser page may not call in:
                # MCP clients send no Origin, and a page reaching a server that
                # needs no login by DNS rebinding always does
                validate_host=False,
                allowed_origins=settings.cors_origins,
            ),
        )
        self._manager = server.session_manager
        self._running = self._manager.run()
        await self._running.__aenter__()

    async def stop(self) -> None:
        if self._running is not None:
            await self._running.__aexit__(None, None, None)
            self._running = self._manager = None

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        # refused here as well as in the routes, so an unknown caller cannot list the tools
        await get_user_id(Request(scope))
        assert self._manager is not None, "the MCP server has not started"
        await self._manager.handle_request(scope, receive, send)


def install_mcp(app: FastAPI, api: FastAPI | None = None) -> None:
    """serve MCP on app at MCP_PATH, running the tools against api's routes"""
    endpoint = _Endpoint(api or app)
    app.router.routes.append(Route(MCP_PATH, endpoint=endpoint))
    app.router.on_startup.append(endpoint.start)
    app.router.on_shutdown.append(endpoint.stop)
