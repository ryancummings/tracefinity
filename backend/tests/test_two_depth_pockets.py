"""A pocket divided in two must have each depth on its own side of the divider."""
import math

import pytest
import trimesh
from fastapi.testclient import TestClient

from app.api import routes
from app.config import ensure_user_dirs
from app.main import app
from app.models.schemas import BinConfig, BinModel, DepthSplit, GenerateRequest, PlacedTool, Point, TextLabel
from app.services.polygon_scaler import DepthDivider, PolygonScaler, ScaledPolygon
from app.services.stl_generator_manifold import ManifoldSTLGenerator

SURFACE_Z = 35
RECT = [(20, 20), (140, 20), (140, 40), (20, 40)]


def _rotated(points, degrees, cx=84, cy=42):
    a = math.radians(degrees)
    return [
        (cx + (x - cx) * math.cos(a) - (y - cy) * math.sin(a), cy + (x - cx) * math.sin(a) + (y - cy) * math.cos(a))
        for x, y in points
    ]


def _config(**values):
    return GenerateRequest(**{
        "grid_x": 4, "grid_y": 2, "height_units": 5, "magnets": False, "bed_size": 0,
        "cutout_depth": 10, "cutout_clearance": 0, **values,
    })


def _pocket(split, points=RECT, rotation=0.0, holes=(), override=None, clearance=0.0, smoothed=False):
    polygon = ScaledPolygon(
        "p", points, "P", interior_rings_mm=list(holes), depth_override=override,
        depth_divider=DepthDivider.from_split(split, points, rotation),
    )
    return PolygonScaler().prepare_for_generation(polygon, clearance, smoothed)


def _generate(tmp_path, polygon, config):
    path = tmp_path / "bin.stl"
    body, text = ManifoldSTLGenerator().generate_bin([polygon], config, str(path))
    assert trimesh.load(path).is_watertight
    return body, text


def _depth(body, x, y):
    """Depth of the bin's floor under a layout position."""
    return SURFACE_Z - body.ray_cast((x - 84, 42 - y, 60), (x - 84, 42 - y, 0))[0].position[2]


@pytest.mark.parametrize("main,second", [(10, 20), (20, 10)])
def test_each_side_has_its_own_depth(tmp_path, main, second):
    # a quarter of the way along 20..140 is x=50
    body, _ = _generate(tmp_path, _pocket(DepthSplit(angle=0, position=0.25, depth=second)), _config(cutout_depth=main))
    assert _depth(body, 30, 30) == pytest.approx(main)
    assert _depth(body, 49.5, 30) == pytest.approx(main)
    assert _depth(body, 50.5, 30) == pytest.approx(second)
    assert _depth(body, 130, 30) == pytest.approx(second)
    assert _depth(body, 84, 60) == pytest.approx(0)


@pytest.mark.parametrize("rotation", [30, 90, 200])
def test_divider_turns_with_the_tool(tmp_path, rotation):
    points = _rotated([(44, 32), (124, 32), (124, 52), (44, 52)], rotation)
    split = DepthSplit(angle=0, position=0.25, depth=20)
    body, _ = _generate(tmp_path, _pocket(split, points, rotation), _config(grid_y=2))
    (near, far) = _rotated([(63, 42), (65, 42)], rotation)
    assert _depth(body, *near) == pytest.approx(10)
    assert _depth(body, *far) == pytest.approx(20)


@pytest.mark.parametrize("main,second", [(10, 20), (20, 10)])
def test_deeper_side_gets_clearance_at_the_step(tmp_path, main, second):
    pocket = _pocket(DepthSplit(angle=0, position=0.5, depth=second), clearance=1)
    body, _ = _generate(tmp_path, pocket, _config(cutout_depth=main, cutout_clearance=1))
    toward_shallow = -1 if second > main else 1
    assert _depth(body, 80 + toward_shallow * 0.9, 30) == pytest.approx(20)
    assert _depth(body, 80 + toward_shallow * 1.1, 30) == pytest.approx(10)


def test_depths_are_limited_like_any_pocket_and_equal_depths_add_no_step(tmp_path):
    body, _ = _generate(tmp_path, _pocket(DepthSplit(depth=200)), _config())
    assert _depth(body, 130, 30) == pytest.approx(5 * 7 - 4.75 - 2)
    split, _ = _generate(tmp_path, _pocket(DepthSplit(depth=1), override=5), _config())
    plain, _ = _generate(tmp_path, ScaledPolygon("p", RECT, "P", depth_override=5), _config())
    assert split.volume() == pytest.approx(plain.volume())


def test_concave_outline_island_and_bevel(tmp_path):
    # the divider crosses both arms of the U and the island
    u_shape = [(20, 10), (140, 10), (140, 30), (60, 30), (60, 50), (140, 50), (140, 74), (20, 74)]
    island = [(90, 56), (110, 56), (110, 68), (90, 68)]
    pocket = _pocket(DepthSplit(angle=0, position=2 / 3, depth=18), u_shape, holes=[island])
    body, _ = _generate(tmp_path, pocket, _config(cutout_chamfer=1))
    assert [_depth(body, x, 20) for x in (90, 120)] == pytest.approx([10, 18])
    assert [_depth(body, x, 53) for x in (90, 120)] == pytest.approx([10, 18])
    assert [_depth(body, x, 62) for x in (95, 105)] == pytest.approx([0, 0])


@pytest.mark.parametrize("smoothed", [False, True])
def test_wavy_outline_stays_watertight(tmp_path, smoothed):
    points = [
        (84 + (50 + 6 * math.sin(5 * a)) * math.cos(a), 42 + (20 + 3 * math.sin(7 * a)) * math.sin(a))
        for a in (i * 2 * math.pi / 300 for i in range(300))
    ]
    pocket = _pocket(DepthSplit(angle=17, position=0.4, depth=22), points, clearance=0.7, smoothed=smoothed)
    body, _ = _generate(tmp_path, pocket, _config(cutout_clearance=0.7, cutout_chamfer=1.5))
    assert _depth(body, 60, 42) == pytest.approx(10)
    assert _depth(body, 110, 42) == pytest.approx(22)


def test_label_sits_on_the_floor_of_its_side(tmp_path):
    for x, depth in [(40, 10), (120, 18)]:
        label = TextLabel(id="t", text="M", x=x, y=30, depth=0.5)
        _, text = _generate(tmp_path, _pocket(DepthSplit(depth=18)), _config(text_labels=[label]))
        assert text.bounding_box()[2] == pytest.approx(SURFACE_Z - depth)


def test_insert_gets_a_piece_for_each_floor(tmp_path):
    config = _config(insert_enabled=True, insert_height=1, insert_clearance=0.2, cutout_clearance=1)
    path = tmp_path / "insert.stl"
    pocket = _pocket(DepthSplit(position=0.5, depth=18), clearance=1)
    assert ManifoldSTLGenerator().generate_insert([pocket], config, str(path), -84, -42)
    pieces = sorted(trimesh.load(path).split(), key=lambda mesh: mesh.bounds[0][0])
    assert len(pieces) == 2
    # the step is at x=79; each piece stops 0.2mm short of it
    assert pieces[0].bounds[1][0] == pytest.approx(79 - 0.2 - 84, abs=0.01)
    assert pieces[1].bounds[0][0] == pytest.approx(79 + 0.2 - 84, abs=0.01)


def test_saved_split_survives_a_reload_and_reaches_the_export(tmp_path, monkeypatch):
    monkeypatch.setattr(routes.settings, "storage_path", tmp_path)
    monkeypatch.setattr(routes, "_store_cache", {})
    monkeypatch.setattr(routes, "_stl_generation_semaphore", None)
    ensure_user_dirs(tmp_path / "default")
    _, _, bins = routes.get_stores("default")
    tool = PlacedTool(id="p", tool_id="t", name="P", points=[Point(x=x, y=y) for x, y in RECT])
    bins.set("two", BinModel(id="two", placed_tools=[tool], bin_config=BinConfig(
        grid_x=4, grid_y=2, height_units=5, cutout_depth=10, cutout_clearance=0, magnets=False)))
    client = TestClient(app)
    tools = client.get("/api/bins/two").json()["placed_tools"]
    assert tools[0]["depth_split"] is None
    volumes = []
    for split in (None, {"angle": 0, "position": 0.5, "depth": 20}):
        tools[0]["depth_split"] = split
        assert client.put("/api/bins/two", json={"placed_tools": tools}).status_code == 200
        assert client.get("/api/bins/two").json()["placed_tools"][0]["depth_split"] == split
        assert client.post("/api/bins/two/generate").status_code == 200
        path = tmp_path / "default" / "outputs" / "two.stl"
        volumes.append(trimesh.load(path).volume)
    assert volumes[0] - volumes[1] == pytest.approx(60 * 20 * 10, rel=0.001)
    for bad in ({"depth": 0}, {"depth": 10, "position": 1.5}):
        tools[0]["depth_split"] = bad
        assert client.put("/api/bins/two", json={"placed_tools": tools}).status_code == 422
