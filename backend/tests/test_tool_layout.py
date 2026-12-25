"""Several tools put in one new bin start side by side, not stacked."""

import math
from itertools import combinations
from unittest.mock import MagicMock

import pytest

from app.api.routes import _build_bin_from_tools
from app.constants import GF_GRID
from app.models.schemas import BinDefaults, FingerHole, Point, Tool
from app.services.stl_generator_manifold import bin_interior_inset
from app.services.tool_layout import footprint, outline_box, pocket_spacing


def _tool(id: str, w: float, h: float, holes: list[FingerHole] | None = None) -> Tool:
    return Tool(
        id=id, name=id, created_at="2025-01-01T00:00:00", finger_holes=holes or [],
        points=[Point(x=x, y=y) for x, y in [(-w / 2, -h / 2), (w / 2, -h / 2), (w / 2, h / 2), (-w / 2, h / 2)]],
    )


def _build(tools: list[Tool], config: BinDefaults | None = None):
    store = MagicMock()
    store.get = {t.id: t for t in tools}.get
    return _build_bin_from_tools("bin", "test", None, [t.id for t in tools], store, config)


def _assert_spread(result):
    spacing = pocket_spacing(result.bin_config)
    boxes = [footprint(t.points, t.finger_holes) for t in result.placed_tools]
    for a, b in combinations(boxes, 2):
        apart = max(b[0] - a[2], a[0] - b[2], b[1] - a[3], a[1] - b[3])
        assert apart >= spacing - 1e-6


def _assert_inside(result):
    bc = result.bin_config
    inset = 0.25 + bin_interior_inset(bc.wall_thickness, bc.stacking_lip) + bc.cutout_clearance
    for tool in result.placed_tools:
        x0, y0, x1, y1 = outline_box(tool.points)
        assert min(x0, y0) >= inset - 1e-6
        assert x1 <= bc.grid_x * GF_GRID - inset + 1e-6
        assert y1 <= bc.grid_y * GF_GRID - inset + 1e-6


@pytest.mark.parametrize("sizes", [
    [(100, 20), (100, 20)],
    [(150, 25), (40, 60), (30, 30), (90, 15)],
    [(20, 20)] * 12,
])
@pytest.mark.parametrize("half_grid", [False, True])
def test_tools_keep_a_wall_between_them_and_fit(sizes, half_grid):
    tools = [_tool(f"t{i}", w, h) for i, (w, h) in enumerate(sizes)]
    result = _build(tools, BinDefaults(half_grid_base=half_grid))
    _assert_spread(result)
    _assert_inside(result)
    # the tools come back in the order they were picked
    assert [t.tool_id for t in result.placed_tools] == [t.id for t in tools]


def test_two_long_tools_stack_rather_than_make_a_long_bin():
    result = _build([_tool("a", 100, 20), _tool("b", 100, 20)])
    assert (result.bin_config.grid_x, result.bin_config.grid_y) == (3, 2)


def test_finger_cutouts_past_the_outline_do_not_reach_the_next_tool():
    hole = FingerHole(id="h", x=0, y=10, radius=12)
    result = _build([_tool("a", 100, 20, [hole]), _tool("b", 100, 20)])
    _assert_spread(result)
    # the cutout moves with its tool
    a = result.placed_tools[0]
    x0, _, x1, y1 = outline_box(a.points)
    assert (a.finger_holes[0].x, a.finger_holes[0].y) == pytest.approx(((x0 + x1) / 2, y1))


def test_rotated_rectangular_cutout_uses_its_turned_size():
    hole = FingerHole(id="h", x=0, y=0, shape="rectangle", width=40, height=10, rotation=90)
    x0, y0, x1, y1 = footprint([Point(x=0, y=0), Point(x=1, y=1), Point(x=1, y=0)], [hole])
    assert (x0, y0, x1, y1) == pytest.approx((-5, -20, 5, 20))
    assert math.isclose(x1 - x0, 10)
