from __future__ import annotations

import math
import re
import uuid
from typing import Annotated, Any, Literal

from pydantic import BaseModel, BeforeValidator, Field, field_validator, model_validator

from app.constants import (
    MAX_BIN_GRID_CELLS,
    MAX_BIN_GRID_UNITS,
    MIN_BIN_GRID_UNITS,
    PaperSize,
)

MAX_TOOL_HEIGHT_MM = 300.0
MIN_CAMERA_DISTANCE_MM = 100.0
MAX_CAMERA_DISTANCE_MM = 10000.0


class Point(BaseModel):
    x: float
    y: float

    @field_validator("x", "y")
    @classmethod
    def validate_finite(cls, v: float) -> float:
        if not math.isfinite(v):
            raise ValueError("point coordinate must be finite")
        return v


class CaptureCrop(BaseModel):
    x: float
    y: float
    width: float
    height: float

    @field_validator("x", "y", "width", "height")
    @classmethod
    def validate_finite(cls, v: float) -> float:
        if not math.isfinite(v):
            raise ValueError("capture crop value must be finite")
        return v

    @field_validator("x", "y")
    @classmethod
    def validate_origin(cls, v: float) -> float:
        if v < 0 or v > 1:
            raise ValueError("capture crop origin must be between 0 and 1")
        return v

    @field_validator("width", "height")
    @classmethod
    def validate_size(cls, v: float) -> float:
        if v <= 0 or v > 1:
            raise ValueError("capture crop size must be between 0 and 1")
        return v


class PhotoWarning(BaseModel):
    code: str
    message: str


class FingerHole(BaseModel):
    id: str
    x: float  # center position in pixels
    y: float
    radius: float = 15.0  # radius in mm for circles, half-width for squares
    width: float | None = None  # for rectangles; for grips, along the edge
    height: float | None = None  # for rectangles; for grips, the room beside the tool
    rotation: float = 0.0  # degrees
    # pinch and lift are grips, which sit on the outline: services/grips.py
    shape: Literal["circle", "cylinder", "scoop", "square", "rectangle", "filleted_rectangle", "pinch", "lift"] = "circle"
    depth_override: float | None = None  # mm; None = use bin_config.cutout_depth
    bin_override: bool = False  # placement owns this cutout's shape and position
    disabled: bool = False  # placement-level deletion of a library cutout


class TextLabel(BaseModel):
    id: str
    text: str
    x: float
    y: float
    font_size: float = 5.0
    rotation: float = 0.0
    emboss: bool = True
    depth: float = 0.5


class FingerSlot(BaseModel):
    """one slot across a row of tools; its length follows the tools it names"""
    id: str
    tool_ids: list[str]  # placements in this bin
    axis: Literal["x", "y"]  # the way it runs
    at: float  # its middle on the other axis, mm, bin-space
    width: float | None = Field(default=None, gt=0, le=200)
    room: float | None = Field(default=None, gt=0, le=100)  # past the first and last tool
    depth_override: float | None = Field(default=None, gt=0, le=200)  # None = set from the pockets


class Polygon(BaseModel):
    id: str
    points: list[Point]
    label: str
    finger_holes: list[FingerHole] = []
    interior_rings: list[list[Point]] = []
    # how far the tool's outer edge stands above the paper. the outline stays
    # as traced on the photo; the correction applies when it becomes a tool
    height_mm: float | None = Field(default=None, gt=0, le=MAX_TOOL_HEIGHT_MM)


class UploadResponse(BaseModel):
    session_id: str
    image_url: str
    detected_corners: list[Point] | None
    image_width: int | None = None
    image_height: int | None = None
    corner_source: Literal["detected", "station", "none"] = "none"
    station_id: str | None = None
    # how the applied station compares with the sheet detected in this upload
    station_suggestion: "PhotoStationSuggestion | None" = None


class CornersRequest(BaseModel):
    corners: list[Point]
    paper_size: PaperSize
    save_station_name: str | None = None


class CornersResponse(BaseModel):
    corrected_image_url: str
    scale_factor: float
    warnings: list[PhotoWarning] = []
    station: "PhotoStation | None" = None


class RedetectCornersResponse(BaseModel):
    corners: list[Point]


class TraceRequest(BaseModel):
    provider: Literal["google"] = "google"
    api_key: str | None = None
    tracer: str | None = None


class TraceResponse(BaseModel):
    polygons: list[Polygon]
    mask_url: str | None = None


class PolygonsRequest(BaseModel):
    polygons: list[Polygon]


class SplitPolygonRequest(BaseModel):
    polygon: Polygon
    cut: list[Point] = Field(min_length=2, max_length=5000)
    # number used for the first new piece's fallback "tool N" label
    label_start: int = Field(default=1, ge=1)


class MergePolygonsRequest(BaseModel):
    polygons: list[Polygon] = Field(min_length=2, max_length=50)


class TraceRegionRequest(BaseModel):
    x: float
    y: float
    width: float = Field(gt=0)
    height: float = Field(gt=0)
    tracer: str | None = None
    label_start: int = Field(default=1, ge=1)

    @field_validator("x", "y", "width", "height")
    @classmethod
    def validate_finite(cls, v: float) -> float:
        if not math.isfinite(v):
            raise ValueError("region value must be finite")
        return v


class CameraDistanceRequest(BaseModel):
    # None goes back to the distance worked out from the photo's lens data
    distance_mm: float | None = Field(default=None, ge=MIN_CAMERA_DISTANCE_MM, le=MAX_CAMERA_DISTANCE_MM)


class HeightPreviewResponse(BaseModel):
    # None when the photo has no lens data and no distance was entered
    camera_distance_mm: float | None = None
    camera_distance_source: Literal["photo", "entered"] | None = None
    # corrected copies of the outlines that have a height
    polygons: list[Polygon] = []
    # corrected long and short side by outline id
    sizes_mm: dict[str, tuple[float, float]] = {}
    error: str | None = None


class PolygonsResponse(BaseModel):
    polygons: list[Polygon]


class BinParams(BaseModel):
    grid_x: float = 2
    grid_y: float = 2
    height_units: int = 4
    magnets: bool = True
    magnet_diameter: float = 6.0
    magnet_depth: float = 2.4
    magnet_corners_only: bool = False
    stacking_lip: bool = True
    rim_units: int = 0  # extra height units (x7mm) the wall/lip rises above the floor face
    wall_thickness: float = 1.6
    cutout_depth: float = 20.0
    cutout_clearance: float = 1.0
    insert_enabled: bool = False
    insert_height: float = 1.0
    insert_clearance: float = 0.2  # mm shaved off the insert so it fits the pocket
    cutout_chamfer: float = 0.0
    half_grid_base: bool = False  # use 21mm half-grid cells for the bottom baseplate
    partial_bins: bool = False
    partial_bins_values: list[bool] = []
    partial_bins_connect: bool = False
    partial_bins_retain_wall: bool = False

    @model_validator(mode="after")
    def normalize_partial_bins_values(self) -> "BinParams":
        expected = math.ceil(self.grid_x) * math.ceil(self.grid_y)
        if expected > MAX_BIN_GRID_CELLS:
            raise ValueError(
                f"grid footprint must not exceed {MAX_BIN_GRID_CELLS} cells"
            )
        if len(self.partial_bins_values) != expected:
            self.partial_bins_values = [True] * expected
        if not self.partial_bins_connect:
            self.partial_bins_retain_wall = False
        if self.partial_bins and not any(self.partial_bins_values):
            raise ValueError("at least one grid cell must remain enabled when partial bins is on")
        return self

    @field_validator("grid_x", "grid_y")
    @classmethod
    def validate_grid(cls, v: float) -> float:
        if v < MIN_BIN_GRID_UNITS:
            raise ValueError(f"grid size must be at least {MIN_BIN_GRID_UNITS:g} unit")
        if v > MAX_BIN_GRID_UNITS:
            raise ValueError(f"grid size must not exceed {MAX_BIN_GRID_UNITS:g} units per axis")
        if v * 2 != int(v * 2):
            raise ValueError("grid size must be a multiple of 0.5")
        return v

    @field_validator("height_units")
    @classmethod
    def validate_height(cls, v: int) -> int:
        if v < 1 or v > 20:
            raise ValueError("height must be between 1 and 20 units")
        return v

    @field_validator("rim_units")
    @classmethod
    def validate_rim(cls, v: int) -> int:
        if v < 0 or v > 20:
            raise ValueError("rim must be between 0 and 20 units")
        return v

    @field_validator("cutout_depth")
    @classmethod
    def validate_depth(cls, v: float) -> float:
        if v < 0.25 or v > 200:
            raise ValueError("cutout depth must be between 0.25 and 200mm")
        return v

    @field_validator("cutout_clearance")
    @classmethod
    def validate_clearance(cls, v: float) -> float:
        if v < 0 or v > 10:
            raise ValueError("clearance must be between 0 and 10mm")
        return v

    @field_validator("insert_height")
    @classmethod
    def validate_insert_height(cls, v: float) -> float:
        if v < 0.1 or v > 10:
            raise ValueError("insert height must be between 0.1 and 10mm")
        return v

    @field_validator("insert_clearance")
    @classmethod
    def validate_insert_clearance(cls, v: float) -> float:
        if v < 0 or v > 2:
            raise ValueError("insert clearance must be between 0 and 2mm")
        return v

    @field_validator("cutout_chamfer")
    @classmethod
    def validate_chamfer(cls, v: float) -> float:
        if v < 0 or v > 5:
            raise ValueError("cutout chamfer must be between 0 and 5mm")
        return v

    @field_validator("wall_thickness")
    @classmethod
    def validate_wall(cls, v: float) -> float:
        if v < 0.4 or v > 5:
            raise ValueError("wall thickness must be between 0.4 and 5mm")
        return v

    @model_validator(mode="after")
    def half_grid_disables_magnets(self) -> "BinParams":
        if self.half_grid_base:
            self.magnets = False
        return self


class BinDefaults(BinParams):
    bed_size: float = 256.0  # mm, 0 = no splitting


def _check_bin_overrides(value: Any) -> dict[str, Any]:
    """Only the settings a layer sets, checked the way a full config is.

    Unknown names are dropped, so a file written by a newer version still loads.
    """
    if isinstance(value, BaseModel):
        value = value.model_dump()
    if not isinstance(value, dict):
        raise ValueError("bin settings must be an object")
    given = {k: v for k, v in value.items() if k in BinDefaults.model_fields and v is not None}
    checked = BinDefaults.model_validate(given).model_dump()
    return {k: checked[k] for k in given}


# a partial BinDefaults: one layer of settings, stacked by stack_bin_settings
BinOverrides = Annotated[dict[str, Any], BeforeValidator(_check_bin_overrides)]


def stack_bin_settings(*layers: dict[str, Any] | None) -> BinDefaults:
    """Built-in values with each layer's settings applied in order; later layers win.

    A width and a depth that are each fine in their own layer can be too large
    together. The one set last stays and the other shrinks to what still fits.
    """
    merged: dict[str, Any] = {}
    last_axis = "grid_x"
    for layer in layers:
        merged.update(layer or {})
        last_axis = next((axis for axis in ("grid_x", "grid_y") if axis in (layer or {})), last_axis)
    other_axis = "grid_y" if last_axis == "grid_x" else "grid_x"
    room = MAX_BIN_GRID_CELLS // math.ceil(merged.get(last_axis, 1))
    if merged.get(other_axis, 1) > room:
        merged[other_axis] = float(room)
    return BinDefaults.model_validate(merged)


class GenerateRequest(BinDefaults):
    polygons: list[Polygon] | None = None  # optional: use these instead of session polygons
    text_labels: list[TextLabel] = []
    finger_slots: list[FingerSlot] = []


class GenerateResponse(BaseModel):
    stl_url: str
    stl_urls: list[str] = []
    threemf_url: str | None = None
    split_count: int = 1
    zip_url: str | None = None
    insert_stl_url: str | None = None
    warning: str | None = None


class Layout(BaseModel):
    bin_config: GenerateRequest = GenerateRequest()
    polygons: list[Polygon] = []
    text_labels: list[TextLabel] = []


class Session(BaseModel):
    id: str
    name: str | None = None
    description: str | None = None
    tags: list[str] = []
    created_at: str | None = None
    original_image_path: str | None = None
    original_image_width: int | None = None
    original_image_height: int | None = None
    capture_crop: CaptureCrop | None = None
    corrected_image_path: str | None = None
    mask_image_path: str | None = None
    corners: list[Point] | None = None
    # where detection last found the sheet; corners may since have come from a station
    detected_corners: list[Point] | None = None
    # the station whose saved corners and paper size the session holds
    station_id: str | None = None
    paper_size: PaperSize | None = None
    scale_factor: float | None = None
    focal_length_35mm: float | None = None
    # measured by the user; replaces the distance worked out from the lens data
    camera_distance_mm: float | None = None
    photo_warnings: list[PhotoWarning] | None = None
    polygons: list[Polygon] | None = None
    stl_path: str | None = None
    layout: Layout | None = None


class SessionSummary(BaseModel):
    id: str
    name: str | None
    description: str | None
    tags: list[str]
    created_at: str | None
    thumbnail_url: str | None
    tool_count: int
    has_stl: bool


class SessionListResponse(BaseModel):
    sessions: list[SessionSummary]


class SessionUpdateRequest(BaseModel):
    name: str | None = None
    description: str | None = None
    tags: list[str] | None = None
    layout: Layout | None = None


class StatusResponse(BaseModel):
    status: str


# --- user settings ---

CutoutShape = Literal["circle", "cylinder", "scoop", "square", "rectangle", "filleted_rectangle", "pinch", "lift"]


class CutoutSize(BaseModel):
    radius: float = Field(gt=0, le=200)
    width: float | None = Field(default=None, gt=0, le=200)
    height: float | None = Field(default=None, gt=0, le=200)


class UserSettings(BaseModel):
    bin_defaults: BinOverrides = {}
    cutout_defaults: dict[CutoutShape, CutoutSize] = {}
    text_size: float | None = Field(default=None, ge=1, le=50)
    paper_size: PaperSize | None = None
    cutout_shape: CutoutShape | None = None
    snap_enabled: bool | None = None
    snap_grid: float | None = Field(default=None, gt=0, le=100)
    tool_sort: Literal["date", "name"] | None = None
    auto_grips: bool | None = None  # false keeps grips out of new bins
    # null until something is saved, so a browser with older local settings knows to send them
    updated_at: str | None = None


class UserSettingsResponse(UserSettings):
    account: str  # whose settings these are, so a shared browser never mixes two accounts


class UserSettingsUpdate(UserSettings):
    account: str | None = None  # refused when the signed-in account is another one


# --- photo stations ---

PhotoStationMatchStatus = Literal["exact", "near", "far"]


class PhotoStation(BaseModel):
    id: str
    name: str
    image_width: int
    image_height: int
    image_path: str | None = None
    capture_crop: CaptureCrop | None = None
    paper_size: PaperSize
    corners: list[Point]
    # where detection found the sheet in the photo the station was saved from;
    # later captures are compared with this, since the corners may have been set by hand
    detected_corners: list[Point] | None = None
    created_at: str | None = None
    updated_at: str | None = None
    last_used_at: str | None = None

    @field_validator("image_width", "image_height")
    @classmethod
    def validate_image_dimension(cls, v: int) -> int:
        if v <= 0:
            raise ValueError("station image dimensions must be positive")
        return v

    @field_validator("corners")
    @classmethod
    def validate_corners(cls, v: list[Point]) -> list[Point]:
        if len(v) != 4:
            raise ValueError("station corners must contain four points")
        return v


class PhotoStationSuggestion(BaseModel):
    station: PhotoStation
    match_status: PhotoStationMatchStatus
    width_delta_percent: float = 0.0
    height_delta_percent: float = 0.0
    max_corner_drift_px: float | None = None
    max_corner_drift_percent: float | None = None
    # largest change in the length of a sheet side; position alone hides a change of scale
    max_side_change_percent: float | None = None
    warnings: list[str] = []


class PhotoStationListResponse(BaseModel):
    stations: list[PhotoStation]


class PhotoStationSuggestionsResponse(BaseModel):
    suggestions: list[PhotoStationSuggestion]
    station_count: int


class PhotoStationCreateRequest(BaseModel):
    name: str
    session_id: str
    paper_size: PaperSize | None = None
    corners: list[Point] | None = None


class PhotoStationUpdateRequest(BaseModel):
    name: str | None = None
    paper_size: PaperSize | None = None
    corners: list[Point] | None = None


class ReuseCornersRequest(BaseModel):
    station_id: str


class ReuseCornersResponse(BaseModel):
    corners: list[Point]
    paper_size: PaperSize
    suggestion: PhotoStationSuggestion


# --- tool library ---

class ProfilePoint(BaseModel):
    """Heights above the table at one place along a tool, seen from the side."""
    at: float = Field(ge=0, le=1)  # share of the tool's extent along the profile's direction
    bottom: float = Field(ge=0, le=MAX_TOOL_HEIGHT_MM)  # mm
    top: float = Field(ge=0, le=MAX_TOOL_HEIGHT_MM)  # mm

    @model_validator(mode="after")
    def validate_order(self) -> "ProfilePoint":
        if self.top < self.bottom:
            raise ValueError("the top of a profile cannot be below its underside")
        return self


class SideProfile(BaseModel):
    points: list[ProfilePoint] = Field(min_length=2, max_length=200)
    # degrees from the tool's own x axis to the direction the profile runs in;
    # None = along the outline's long side
    angle: float | None = None

    @field_validator("angle")
    @classmethod
    def validate_angle(cls, v: float | None) -> float | None:
        if v is not None and not math.isfinite(v):
            raise ValueError("angle must be finite")
        return v

    @model_validator(mode="after")
    def validate_profile(self) -> "SideProfile":
        at = [p.at for p in self.points]
        if at != sorted(at) or at[0] == at[-1]:
            raise ValueError("profile points must run along the tool in order")
        if min(p.bottom for p in self.points) > 0:
            raise ValueError("a profile must touch the table somewhere")
        if max(p.top for p in self.points) <= 0:
            raise ValueError("a profile needs some height")
        return self


class ToolShapeInfo(BaseModel):
    """How high a tool's underside and top are, in the pose it was traced in."""
    source: Literal["model", "side"]
    height_mm: float  # table to highest point
    # [a, b, c, d, e, f] like source_image_transform, to the tool's mm. maps a
    # model's (column, row), or a side profile's (at, 0)
    transform: list[float] = Field(min_length=6, max_length=6)
    profile: list[ProfilePoint] = []  # side profiles only


class ToolShape(ToolShapeInfo):
    # models only: undersides, then tops, of a rows x cols grid. see tool_shape.py
    cols: int = 0
    rows: int = 0
    heights: str = ""


class Tool(BaseModel):
    id: str
    name: str
    points: list[Point]  # mm, centered at (0,0)
    finger_holes: list[FingerHole] = []  # mm, relative to tool origin
    interior_rings: list[list[Point]] = []  # mm, centered at (0,0)
    smoothed: bool = True
    smooth_level: float = 0.5
    # full thickness lying as traced, from the table to the highest point. not the
    # outline's height_mm, which is only how high its widest edge stands
    height_mm: float | None = Field(default=None, gt=0, le=MAX_TOOL_HEIGHT_MM)
    source_session_id: str | None = None
    source_polygon_id: str | None = None
    source_image_path: str | None = None
    source_image_width: int | None = None
    source_image_height: int | None = None
    source_image_transform: list[float] | None = None  # 2D affine [a, b, c, d, e, f] mapping image-px to mm
    category: str | None = None
    drawer: str | None = None
    tags: list[str] = []
    project_ids: list[str] = []
    review_status: str | None = None
    needs_cleanup: bool = False
    thumbnail_path: str | None = None
    created_at: str | None = None
    shape: ToolShape | None = None


class ToolDetailResponse(Tool):
    image_context: dict | None = None
    shape: ToolShapeInfo | None = None  # without the height grid


class ToolShapeView(BaseModel):
    """A tool's shape for looking at: a side view, and its underside from above."""
    # lowest underside and highest top across the tool, along its long side
    section: list[ProfilePoint]
    length_mm: float
    angle: float  # direction of the section, in degrees from the tool's x axis
    height_mm: float
    # png data url: dark where the tool touches the table, light at height_mm,
    # clear where there is no tool. it covers `map_box`, [x, y, width, height] in tool mm
    map: str
    map_box: tuple[float, float, float, float]


class ToolModelResult(BaseModel):
    """What was made of an uploaded 3D model."""
    tool_id: str
    height_mm: float
    up: str  # the model's axis that points up, such as "z" or "-y"
    # share of the model's silhouette and the outline that overlap; None for a new tool
    match: float | None = None
    scale: float = 1.0  # applied to the model's own size
    warnings: list[str] = []


class SidePhotoResponse(BaseModel):
    """A profile read from a side photo, for checking. Nothing is saved."""
    profile: SideProfile
    height_mm: float
    # the photo the profile's coordinates refer to, turned upright
    image_width: int
    image_height: int
    # [a, b, c, d, e, f] from (mm along the tool, mm above the table) to photo pixels
    photo_transform: list[float]
    length_mm: float
    warnings: list[str] = []
    photo: str | None = None  # data url of that photo


class ToolSummary(BaseModel):
    id: str
    name: str
    created_at: str | None
    point_count: int
    points: list[Point] = []
    interior_rings: list[list[Point]] = []
    smoothed: bool = False
    smooth_level: float = 0.5
    height_mm: float | None = None
    thumbnail_url: str | None = None
    image_transform: list[float] | None = None
    image_context: dict | None = None
    category: str | None = None
    drawer: str | None = None
    tags: list[str] = []
    project_ids: list[str] = []
    review_status: str | None = None
    needs_cleanup: bool = False
    shape_source: Literal["model", "side"] | None = None


class ToolUpdateRequest(BaseModel):
    name: str | None = None
    points: list[Point] | None = None
    finger_holes: list[FingerHole] | None = None
    interior_rings: list[list[Point]] | None = None
    smoothed: bool | None = None
    smooth_level: float | None = None
    height_mm: float | None = Field(default=None, gt=0, le=MAX_TOOL_HEIGHT_MM)  # null clears it
    source_image_transform: list[float] | None = None
    category: str | None = None
    drawer: str | None = None
    tags: list[str] | None = None
    project_ids: list[str] | None = None
    review_status: str | None = None
    needs_cleanup: bool | None = None


class ToolListResponse(BaseModel):
    tools: list[ToolSummary]


class SaveToolsRequest(BaseModel):
    polygon_ids: list[str] | None = None


class SaveToolsResponse(BaseModel):
    tool_ids: list[str]


# --- bin projects ---

ProjectStatus = Literal["active", "ready_to_print", "printed", "archived"]
ProjectHealthSeverity = Literal["warning", "error"]
ProjectHealthCode = Literal[
    "missing_tool",
    "missing_bin",
    "bin_missing_project_id",
    "bin_project_mismatch",
    "outside_tool",
    "tool_missing_project_id",
    "tool_extra_project_id",
]

# a project grid describes a whole drawer, so it is much larger than a single bin
MAX_TARGET_GRID = 40


def _check_target_grid(v: float | None) -> float | None:
    """Validate an optional drawer grid size in gridfinity units."""
    if v is None:
        return v
    if v < 1 or v > MAX_TARGET_GRID:
        raise ValueError(f"grid size must be between 1 and {MAX_TARGET_GRID}")
    if v * 2 != int(v * 2):
        raise ValueError("grid size must be a multiple of 0.5")
    return v


PLACEMENT_ROTATIONS = (0, 90, 180, 270)


class ProjectBinPlacement(BaseModel):
    """Position of one bin on the project drawer grid, in gridfinity units from the top-left.

    A bin may be placed more than once, so placements carry their own id.
    """

    id: str = Field(default_factory=lambda: str(uuid.uuid4()))
    bin_id: str
    x: float = 0
    y: float = 0
    rotation: int = 0  # 90 and 270 swap the bin footprint
    color: str | None = None  # #rrggbb highlight; None uses the default bin colour
    on: str | None = None  # placement this bin is stacked on; None stands on the drawer floor

    @field_validator("color")
    @classmethod
    def validate_color(cls, v: str | None) -> str | None:
        if v is None:
            return v
        value = v.strip().lower()
        if not re.fullmatch(r"#[0-9a-f]{6}", value):
            raise ValueError("colour must be a #rrggbb hex value")
        return value

    @field_validator("x", "y")
    @classmethod
    def validate_offset(cls, v: float) -> float:
        if v < 0 or v > MAX_TARGET_GRID:
            raise ValueError(f"placement offset must be between 0 and {MAX_TARGET_GRID}")
        if v * 2 != int(v * 2):
            raise ValueError("placement offset must be a multiple of 0.5")
        return v

    @field_validator("rotation")
    @classmethod
    def validate_rotation(cls, v: int) -> int:
        if v not in PLACEMENT_ROTATIONS:
            raise ValueError("placement rotation must be 0, 90, 180 or 270")
        return v


DEFAULT_SKETCH_NAME = "Drawer plan"

_SKETCH_NAMESPACE = uuid.UUID("6f1a6f4c-1d8e-5a9b-9a21-0f2a4f6f7c10")


def legacy_sketch_id(project_id: str | None) -> str:
    """Id of the sketch a pre-multi-sketch project migrates into."""
    if not project_id:
        return str(uuid.uuid4())
    return str(uuid.uuid5(_SKETCH_NAMESPACE, f"legacy-sketch:{project_id}"))


# inside height a drawer has for bins, and how much of it the baseplate takes, in mm
DrawerHeight = Annotated[float | None, Field(ge=10, le=1000)]
BaseHeight = Annotated[float, Field(ge=0, le=100)]


class ProjectSketch(BaseModel):
    """One drawer plan: a grid plus the bins placed on it. A project may hold several."""

    id: str = Field(default_factory=lambda: str(uuid.uuid4()))
    name: str = DEFAULT_SKETCH_NAME
    target_grid_x: float | None = None
    target_grid_y: float | None = None
    target_height_mm: DrawerHeight = None
    base_height_mm: BaseHeight = 0
    bin_layout: list[ProjectBinPlacement] = []
    created_at: str | None = None
    updated_at: str | None = None

    @field_validator("target_grid_x", "target_grid_y")
    @classmethod
    def validate_target_grid(cls, v: float | None) -> float | None:
        return _check_target_grid(v)


class BinProject(BaseModel):
    id: str
    name: str
    description: str | None = None
    status: ProjectStatus = "active"
    tool_ids: list[str] = []
    bin_ids: list[str] = []
    sketches: list[ProjectSketch] = []
    default_bin_config: BinOverrides | None = None
    notes: str | None = None
    created_at: str | None = None
    updated_at: str | None = None

    @model_validator(mode="before")
    @classmethod
    def migrate_single_sketch(cls, data):
        """Fold a pre-multi-sketch record (grid + layout on the project) into one sketch."""
        if not isinstance(data, dict):
            return data
        legacy_keys = ("target_grid_x", "target_grid_y", "bin_layout")
        if not any(key in data for key in legacy_keys):
            return data

        data = dict(data)
        grid_x = data.pop("target_grid_x", None)
        grid_y = data.pop("target_grid_y", None)
        layout = data.pop("bin_layout", None) or []
        if not data.get("sketches") and (layout or grid_x is not None or grid_y is not None):
            data["sketches"] = [{
                "id": legacy_sketch_id(data.get("id")),
                "name": DEFAULT_SKETCH_NAME,
                "target_grid_x": grid_x,
                "target_grid_y": grid_y,
                "bin_layout": layout,
                "created_at": data.get("created_at"),
                "updated_at": data.get("updated_at"),
            }]
        return data


class BinProjectDetail(BinProject):
    placed_tool_ids: list[str] = []
    unplaced_tool_ids: list[str] = []


class BinProjectSummary(BaseModel):
    id: str
    name: str
    description: str | None = None
    status: ProjectStatus = "active"
    tool_count: int = 0
    bin_count: int = 0
    placed_count: int = 0
    unplaced_count: int = 0
    sketch_count: int = 0
    created_at: str | None = None
    updated_at: str | None = None


class BinProjectListResponse(BaseModel):
    projects: list[BinProjectSummary]


class BinProjectCreateRequest(BaseModel):
    name: str
    description: str | None = None
    status: ProjectStatus = "active"
    default_bin_config: BinOverrides | None = None
    notes: str | None = None
    tool_ids: list[str] = []


class BinProjectUpdateRequest(BaseModel):
    name: str | None = None
    description: str | None = None
    status: ProjectStatus | None = None
    default_bin_config: BinOverrides | None = None
    notes: str | None = None


class ProjectSketchCreateRequest(BaseModel):
    name: str | None = None
    target_grid_x: float | None = None
    target_grid_y: float | None = None
    target_height_mm: DrawerHeight = None
    base_height_mm: BaseHeight = 0

    @field_validator("target_grid_x", "target_grid_y")
    @classmethod
    def validate_target_grid(cls, v: float | None) -> float | None:
        return _check_target_grid(v)


class ProjectSketchUpdateRequest(BaseModel):
    name: str | None = None
    target_grid_x: float | None = None
    target_grid_y: float | None = None
    target_height_mm: DrawerHeight = None
    base_height_mm: BaseHeight | None = None
    bin_layout: list[ProjectBinPlacement] | None = None

    @field_validator("target_grid_x", "target_grid_y")
    @classmethod
    def validate_target_grid(cls, v: float | None) -> float | None:
        return _check_target_grid(v)


class BinProjectToolsRequest(BaseModel):
    tool_ids: list[str]


class BinProjectCreateBinRequest(BaseModel):
    name: str | None = None
    tool_ids: list[str] | None = None
    bin_config: BinOverrides | None = None  # stacked on the saved defaults


class BinProjectBinsRequest(BaseModel):
    bin_ids: list[str]
    import_tools: bool = False
    allow_reassign: bool = False


class ProjectHealthIssue(BaseModel):
    code: ProjectHealthCode
    severity: ProjectHealthSeverity
    message: str
    tool_id: str | None = None
    bin_id: str | None = None
    other_project_id: str | None = None
    repairable: bool = False


class ProjectHealthResponse(BaseModel):
    issues: list[ProjectHealthIssue]
    repairable_count: int = 0
    manual_count: int = 0


# --- bins ---

class DepthSplit(BaseModel):
    """A second depth for the part of a pocket beyond a straight divider.

    Stored relative to the tool, so moving or rotating the placement carries it.
    """
    angle: float = 0.0  # degrees from the tool's own x axis to the second-depth side
    position: float = Field(default=0.5, ge=0, le=1)  # share of the outline's extent along that direction
    depth: float = Field(gt=0, le=200)  # mm, limited like depth_override

    @field_validator("angle")
    @classmethod
    def validate_angle(cls, v: float) -> float:
        if not math.isfinite(v):
            raise ValueError("angle must be finite")
        return v


class PlacedTool(BaseModel):
    id: str  # placement instance id
    tool_id: str  # reference to library tool
    name: str
    points: list[Point]  # mm, bin-space (always raw/accurate)
    finger_holes: list[FingerHole] = []  # mm, bin-space
    interior_rings: list[list[Point]] = []  # mm, bin-space
    rotation: float = 0.0  # degrees, applied on top of library points
    depth_override: float | None = None  # mm; None = use bin_config.cutout_depth
    depth_split: DepthSplit | None = None  # takes the place of a shaped floor
    shaped_floor: bool = True  # follow the library tool's shape, when it has one


class BinConfig(BinDefaults):
    text_labels: list[TextLabel] = []


class BinModel(BaseModel):
    id: str
    name: str | None = None
    project_id: str | None = None
    auto_size: bool = True
    bin_config: BinConfig = BinConfig()
    placed_tools: list[PlacedTool] = []
    text_labels: list[TextLabel] = []
    finger_slots: list[FingerSlot] = []
    stl_path: str | None = None
    created_at: str | None = None

    @model_validator(mode="before")
    @classmethod
    def _migrate_auto_size_grid(cls, data):
        # this fork stored the mode as auto_size_grid before upstream added auto_size
        if isinstance(data, dict) and "auto_size_grid" in data:
            data = dict(data)
            legacy = data.pop("auto_size_grid")
            if "auto_size" not in data and legacy is not None:
                data["auto_size"] = legacy
        return data


class BinPreviewTool(BaseModel):
    points: list[Point]
    interior_rings: list[list[Point]] = []


class BinStickOut(BaseModel):
    """What stands highest above a bin's top face; negative when it all sits below."""
    name: str
    mm: float
    is_label: bool = False


class BinSummary(BaseModel):
    id: str
    name: str | None
    project_id: str | None = None
    created_at: str | None
    tool_ids: list[str] = []
    tool_count: int
    has_stl: bool
    grid_x: float = 2
    grid_y: float = 2
    height_units: int = 4
    stacking_lip: bool = True
    rim_units: int = 0
    half_grid_base: bool = False
    stick_out: BinStickOut | None = None
    tools_without_height: list[str] = []
    preview_tools: list[BinPreviewTool] = []


class BinListResponse(BaseModel):
    bins: list[BinSummary]


class BinUpdateRequest(BaseModel):
    name: str | None = None
    project_id: str | None = None
    auto_size: bool | None = None
    bin_config: BinConfig | None = None
    placed_tools: list[PlacedTool] | None = None
    text_labels: list[TextLabel] | None = None
    finger_slots: list[FingerSlot] | None = None


class CreateBinRequest(BaseModel):
    name: str | None = None
    project_id: str | None = None
    tool_ids: list[str] = []  # pre-place these tools
    bin_config: BinOverrides | None = None  # stacked on the saved defaults
