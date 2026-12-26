"""Finger grips: they sit on the tool's edge, a fingertip fits, and the bin stays whole."""
import json
import math
from pathlib import Path

import manifold3d as mf
import pytest
import trimesh

from app.api.routes import _build_bin_from_tools
from app.mcp_server import _bin_problems, _fit_grid
from app.models.schemas import BinDefaults, BinModel, FingerHole, GenerateRequest, PlacedTool, Point, Tool
from app.services.bin_service import sync_placed_tools
from app.services.grips import resolve_grip
from app.services.polygon_scaler import DepthDivider, PolygonScaler, ScaledFingerHole, ScaledPolygon
from app.services.stl_generator_manifold import ManifoldSTLGenerator
from app.services.tool_shape import placed_relief
from tests.test_shaped_pockets import _screwdriver, _tool

SURFACE_Z = 42
CASES = json.loads((Path(__file__).parent / "fixtures" / "grips.json").read_text())


def _rect(length, width, cx=105.0, cy=105.0):
    return [(cx + sx * length / 2, cy + sy * width / 2) for sx, sy in ((-1, -1), (1, -1), (1, 1), (-1, 1))]


def _spanner():
    """a flat spanner: an 18 mm handle between two round heads, traced as many short edges"""
    from shapely.geometry import Point as Dot
    from shapely.geometry import box
    from shapely.ops import unary_union

    shape = unary_union([box(45, 96, 165, 114), Dot(40, 105).buffer(17), Dot(170, 105).buffer(15)])
    return list(shape.exterior.coords[:-1])


def _grip(shape, x, y, **values):
    return ScaledFingerHole("g", x, y, 15.0, shape, **values)


def _bin(tmp_path, points, *holes, relief=None, divider=None, **values):
    config = GenerateRequest(**{
        "grid_x": 5, "grid_y": 5, "height_units": 6, "magnets": False, "bed_size": 0, "cutout_depth": 20, **values,
    })
    pocket = ScaledPolygon("p", points, "T", list(holes), depth_divider=divider, relief=relief)
    pocket = PolygonScaler().prepare_for_generation(pocket, config.cutout_clearance, smoothed=False)
    path = tmp_path / "bin.stl"
    body, _ = ManifoldSTLGenerator().generate_bin([pocket], config, str(path))
    mesh = trimesh.load(path)
    assert mesh.is_watertight and mesh.is_winding_consistent
    return body


def _depth(body, x, y, grid=5):
    """depth of the floor under a layout position"""
    half = grid * 21
    return SURFACE_Z - body.ray_cast((x - half, half - y, 80), (x - half, half - y, 0))[0].position[2]


def _fingertip(edge, normal, depth):
    """a finger 18 mm wide and 14 mm thick held against the tool's edge, its tip at `depth`"""
    tip = mf.Manifold.sphere(1, 48).scale((9, 7, 8)).translate((0, 0, 8))
    finger = tip + mf.Manifold.cylinder(60, 1, circular_segments=48).scale((9, 7, 1)).translate((0, 0, 8))
    x, y = edge[0] + normal[0] * 7.3 - 105, 105 - (edge[1] + normal[1] * 7.3)
    return finger.rotate((0, 0, math.degrees(math.atan2(-normal[1], normal[0])) - 90)).translate((x, y, SURFACE_Z - depth))


def _clash(body, edge, normal, depth):
    return (body ^ _fingertip(edge, normal, depth)).volume()


@pytest.mark.parametrize("case", CASES, ids=lambda c: c["name"])
def test_matches_the_editor(case):
    """the same cases run against frontend/src/lib/grips.ts"""
    points = [tuple(p) for p in case["points"]]
    grip = resolve_grip(points, case["shape"], *case["at"], case.get("width"), case.get("room"))
    assert grip.edge == pytest.approx(case["edge"], abs=1e-3)
    assert grip.normal == pytest.approx(case["normal"], abs=1e-3)
    assert grip.span == pytest.approx(case["span"], abs=1e-3)
    assert [xy for pad in grip.pads for p in pad for xy in p] == pytest.approx(
        [xy for pad in case["pads"] for p in pad for xy in p], abs=1e-3)
    tools = [points, *([tuple(p) for p in t] for t in case.get("others", []))]
    assert grip.blocked(case.get("inside"), tools) == case["blocked"]


@pytest.mark.parametrize("offset", [-6, -2, 0, 3])
def test_a_pinch_gives_both_fingers_room_wherever_it_was_dropped(tmp_path, offset):
    body = _bin(tmp_path, _rect(120, 30), _grip("pinch", 105, 120 + offset))
    for edge, normal in (((105, 120), (0, 1)), ((105, 90), (0, -1))):
        assert _clash(body, edge, normal, 19.9) < 0.5
    # and not where there is no grip
    assert _clash(body, (145, 120), (0, 1), 19.9) > 500


def test_a_pinch_leaves_the_floor_that_holds_a_thin_tool(tmp_path):
    body = _bin(tmp_path, _rect(120, 20), _grip("pinch", 105, 115), cutout_depth=5)
    assert _depth(body, 105, 105) == pytest.approx(5, abs=0.05)
    assert _depth(body, 105, 114) == pytest.approx(5, abs=0.05)
    assert _depth(body, 105, 122) == pytest.approx(10, abs=0.05)


def test_a_lift_gets_a_finger_under_the_end(tmp_path):
    points = _spanner()
    body = _bin(tmp_path, points, _grip("lift", 188, 103), cutout_depth=7)
    assert _clash(body, (185, 105), (1, 0), 14.9) < 0.5
    assert _depth(body, 180, 105) == pytest.approx(15, abs=0.05)
    assert _depth(body, 170, 105) == pytest.approx(7, abs=0.05)


def test_depth_follows_a_second_depth(tmp_path):
    divider = DepthDivider(1, 0, 105, 20)
    body = _bin(tmp_path, _rect(120, 30), _grip("pinch", 140, 120), _grip("pinch", 70, 120), divider=divider, cutout_depth=12)
    assert _depth(body, 140, 128) == pytest.approx(20, abs=0.05)
    assert _depth(body, 70, 128) == pytest.approx(12, abs=0.05)


def test_a_pinch_keeps_a_shaped_floor(tmp_path):
    tool = _tool()
    placed = [Point(x=p.x + 105, y=p.y + 105) for p in tool.points]
    centre = _screwdriver().bounds.mean(axis=0)
    blade = (105 + 45 - centre[0], 105 + centre[1])
    values = {"relief": placed_relief(tool, placed, 0)}
    points = [(p.x, p.y) for p in placed]
    plain = _bin(tmp_path, points, **values)
    body = _bin(tmp_path, points, _grip("pinch", blade[0], blade[1] + 5), **values)
    for x in range(-20, 21, 5):
        assert _depth(body, blade[0] + x, blade[1]) == pytest.approx(_depth(plain, blade[0] + x, blade[1]), abs=0.05)
    assert _depth(body, blade[0], blade[1] + 10) == pytest.approx(10, abs=0.1)


def test_a_typed_depth_wins(tmp_path):
    body = _bin(tmp_path, _rect(120, 30), _grip("pinch", 105, 120, depth_override=25))
    assert _depth(body, 105, 128) == pytest.approx(25, abs=0.05)


@pytest.mark.parametrize("shape", ["pinch", "lift"])
@pytest.mark.parametrize("chamfer", [0, 2])
def test_a_grip_never_cuts_the_wall(tmp_path, shape, chamfer):
    points = _rect(150, 34, 105, 21)
    body = _bin(tmp_path, points, _grip(shape, 105, 38), grid_y=1, cutout_chamfer=chamfer)
    wall = mf.Manifold.cube((60, 1.5, 20)).translate((-30, -20.75, 15))
    plain = _bin(tmp_path, points, grid_y=1, cutout_chamfer=chamfer)
    assert (body ^ wall).volume() == pytest.approx((plain ^ wall).volume(), abs=0.01)


@pytest.mark.parametrize("angle", range(0, 360, 40))
@pytest.mark.parametrize("shape", ["pinch", "lift"])
@pytest.mark.parametrize("chamfer", [0, 1.5])
def test_bins_stay_printable_all_round_the_outline(tmp_path, shape, angle, chamfer):
    a = math.radians(angle)
    _bin(tmp_path, _spanner(), _grip(shape, 105 + 90 * math.cos(a), 105 + 40 * math.sin(a)), cutout_depth=7, cutout_chamfer=chamfer)


def _library_tool(width=30.0, holes=(), name="T"):
    return Tool(id=name, name=name, points=[Point(x=x, y=y) for x, y in _rect(120, width, 0, 0)], finger_holes=list(holes))


def test_a_bin_grip_stays_on_the_edge_when_the_tool_changes():
    grip = FingerHole(id="bin-fh-1", x=100, y=115, shape="pinch", bin_override=True)
    placed = PlacedTool(id="p", tool_id="T", name="T", finger_holes=[grip],
                        points=[Point(x=x, y=y) for x, y in _rect(120, 30, 100, 100)])
    bin_data = BinModel(id="b", placed_tools=[placed])

    class Tools:
        def get(self, _):
            return _library_tool(50)

    sync_placed_tools(bin_data, Tools())
    pt = bin_data.placed_tools[0]
    found = resolve_grip([(p.x, p.y) for p in pt.points], "pinch", pt.finger_holes[0].x, pt.finger_holes[0].y)
    assert found.edge == pytest.approx((100, 125))


def test_auto_size_makes_room_for_grips_but_not_for_plain_cutouts():
    def grid(*holes):
        tools = {"T": _library_tool(30, holes)}
        made = _build_bin_from_tools("b", "b", None, ["T"], tools, BinDefaults())
        before = (made.bin_config.grid_x, made.bin_config.grid_y)
        _fit_grid(made)
        assert (made.bin_config.grid_x, made.bin_config.grid_y) == before
        assert not [p for p in _bin_problems(made, set()) if "grip" in p]
        return before

    assert grid() == (4, 1)
    assert grid(FingerHole(id="a", x=0, y=15, shape="scoop")) == (4, 1)
    assert grid(FingerHole(id="a", x=0, y=15, shape="pinch")) == (4, 2)
    assert grid(FingerHole(id="a", x=60, y=0, shape="lift")) == (4, 1)


def test_agents_hear_when_a_finger_does_not_fit():
    tools = {"T": _library_tool(30, [FingerHole(id="a", x=0, y=15, shape="pinch")])}
    made = _build_bin_from_tools("b", "b", None, ["T"], tools, BinDefaults())
    made.bin_config.grid_y = 1
    for p in (*made.placed_tools[0].points, *made.placed_tools[0].finger_holes):
        p.y -= 21
    assert "no room for a finger in the pinch grip of T: the bin wall is in the way" in _bin_problems(made, set())


def test_a_pinch_leaves_the_wall_between_two_handles(tmp_path):
    handles = [(45, 88), (165, 88), (165, 97), (105, 97), (105, 113), (165, 113), (165, 122), (45, 122)]
    body = _bin(tmp_path, handles, _grip("pinch", 145, 88))
    for y in (99, 105, 111):
        assert _depth(body, 145, y) == pytest.approx(0, abs=0.01)
    assert _depth(body, 145, 80) == pytest.approx(20, abs=0.01)
