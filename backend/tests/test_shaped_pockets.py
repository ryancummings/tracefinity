"""Pockets that follow a tool's underside: the tool must fit, rest at its depth and lift straight out."""
import base64
import io
import math
from types import SimpleNamespace

import cv2
import numpy as np
import pillow_heif
import pytest
import trimesh
from fastapi.testclient import TestClient
from PIL import Image

from app.api import routes
from app.config import ensure_user_dirs
from app.main import app
from app.mcp_server import _bin_problems
from app.models.schemas import (
    BinConfig,
    BinModel,
    DepthSplit,
    GenerateRequest,
    PlacedTool,
    Point,
    ProfilePoint,
    SideProfile,
    TextLabel,
    Tool,
)
from app.services.polygon_scaler import PolygonScaler, ScaledFingerHole, ScaledPolygon
from app.services.side_profile import read_profile
from app.services.stl_generator_manifold import ManifoldSTLGenerator
from app.services.tool_model import ToolModelError, fit_model, load_model, tool_from_model
from app.services.tool_shape import decode_heights, follow_outline, placed_relief, shape_from_profile

SURFACE_Z = 42
HANDLE_R = 12.0


def _turn(degrees, axis):
    return trimesh.transformations.rotation_matrix(math.radians(degrees), axis)


def _screwdriver():
    """A round handle from x=-90 to 10, then a thin blade and a crosswise head, all on one axis."""
    handle = trimesh.creation.cylinder(HANDLE_R, 100, sections=128)
    handle.apply_transform(_turn(90, [0, 1, 0]))
    handle.apply_translation([-40, 0, HANDLE_R])
    blade = trimesh.creation.box((70, 6, 4))
    blade.apply_translation([45, 0, HANDLE_R])
    head = trimesh.creation.box((10, 26, 8))
    head.apply_translation([85, 4, HANDLE_R])
    return trimesh.util.concatenate([handle, blade, head])


def _stl(mesh):
    return mesh.export(file_type="stl")


def _tool(mesh=None, **values):
    fitted, points, holes = tool_from_model(load_model(_stl(mesh or _screwdriver()), ".stl"))
    return Tool(**{"id": "t", "name": "T", "points": points, "interior_rings": holes, "shape": fitted.shape,
                   "smoothed": False, **values})


def _moved(points, degrees=0.0, dx=0.0, dy=0.0):
    c, s = math.cos(math.radians(degrees)), math.sin(math.radians(degrees))
    return [Point(x=c * p.x - s * p.y + dx, y=s * p.x + c * p.y + dy) for p in points]


def _bin(tmp_path, tool, rotation=0.0, clearance=1.0, holes=(), **values):
    """The bin's solid with the tool placed in the middle, turned by `rotation`."""
    config = GenerateRequest(**{
        "grid_x": 5, "grid_y": 5, "height_units": 6, "magnets": False, "bed_size": 0,
        "cutout_depth": 20, "cutout_clearance": clearance, **values,
    })
    placed = _moved(tool.points, rotation, 105, 105)
    polygon = ScaledPolygon(
        "p", [(p.x, p.y) for p in placed], "T", list(holes), relief=placed_relief(tool, placed, rotation)
    )
    pocket = PolygonScaler().prepare_for_generation(polygon, clearance, smoothed=False)
    path = tmp_path / "bin.stl"
    body, text = ManifoldSTLGenerator().generate_bin([pocket], config, str(path))
    mesh = trimesh.load(path)
    assert mesh.is_watertight and mesh.is_winding_consistent
    return body, text


def _depth(body, x, y):
    """Depth of the floor under a layout position."""
    return SURFACE_Z - body.ray_cast((x - 105, 105 - y, 80), (x - 105, 105 - y, 0))[0].position[2]


def _as_solid(mesh, tool, rotation, depth, shift=(0.0, 0.0), lift=0.0):
    """The tool itself, resting in the pocket made for it."""
    import manifold3d as mf

    laid = mesh.copy()
    middle = laid.bounds.mean(axis=0)
    laid.apply_translation([-middle[0], -middle[1], SURFACE_Z - depth + lift])
    laid.apply_transform(_turn(-rotation, [0, 0, 1]))
    laid.apply_translation([*shift, 0])
    parts = [
        mf.Manifold(mf.Mesh64(np.asarray(p.vertices, dtype=np.float64), np.asarray(p.faces, dtype=np.uint64)))
        for p in laid.split()
    ]
    return mf.Manifold.batch_boolean(parts, mf.OpType.Add)


@pytest.mark.parametrize("rotation", [0, 90, 33])
@pytest.mark.parametrize("depth", [12, 20])
def test_the_tool_rests_in_its_pocket_and_lifts_straight_out(tmp_path, rotation, depth):
    tool = _tool()
    body, _ = _bin(tmp_path, tool, rotation, cutout_depth=depth)
    for shift in [(0, 0), (0.6, 0.6), (-0.8, 0)]:
        for lift in (0.02, 3, 9, 18):
            clash = body ^ _as_solid(_screwdriver(), tool, rotation, depth, shift, lift)
            assert clash.volume() < 0.5, (shift, lift)
    # and no deeper than it has to be: 1 mm down it meets the floor nearly everywhere
    assert (body ^ _as_solid(_screwdriver(), tool, rotation, depth, lift=-1)).volume() > 500


def test_floor_follows_the_underside(tmp_path):
    tool = _tool()
    centre = _screwdriver().bounds.mean(axis=0)
    body, _ = _bin(tmp_path, tool, clearance=0)

    def at(x, y):
        return _depth(body, 105 + x - centre[0], 105 - (y - centre[1]))

    assert at(-40, 0) == pytest.approx(20, abs=0.05)
    curved = 20 - (12 - math.sqrt(144 - 64))
    assert curved - 0.05 < at(-40, 8) < curved + 0.5
    assert at(45, 0) == pytest.approx(10, abs=0.05)
    assert at(85, 10) == pytest.approx(12, abs=0.05)
    assert at(45, 20) == pytest.approx(0)


def test_clearance_widens_steps_in_the_floor(tmp_path):
    tool = _tool()
    centre = _screwdriver().bounds.mean(axis=0)
    body, _ = _bin(tmp_path, tool, clearance=1.5)
    # the handle ends at x=10
    assert _depth(body, 105 + 11.2 - centre[0], 105 + centre[1]) == pytest.approx(20, abs=0.1)
    assert _depth(body, 105 + 13.5 - centre[0], 105 + centre[1]) == pytest.approx(10, abs=0.1)


def test_parts_above_the_surface_get_no_pocket_or_bevel(tmp_path):
    tool = _tool()
    centre = _screwdriver().bounds.mean(axis=0)
    body, _ = _bin(tmp_path, tool, cutout_depth=8, cutout_chamfer=2)
    y = 105 + centre[1]
    assert _depth(body, 105 - 40 - centre[0], y) == pytest.approx(8, abs=0.05)
    # the blade's underside is 10 mm up
    for across in range(-8, 9):
        assert _depth(body, 105 + 45 - centre[0], y + across) == pytest.approx(0, abs=0.01)


def test_shape_limits_and_labels(tmp_path):
    tool = _tool()
    centre = _screwdriver().bounds.mean(axis=0)
    x, y = 105 - 40 - centre[0], 105 + centre[1] + 6
    for emboss in (True, False):
        label = TextLabel(id="l", text="HHHH", x=x, y=y, font_size=8, emboss=emboss, depth=1)
        body, text = _bin(tmp_path, tool, cutout_depth=100, height_units=6, text_labels=[label])
        assert _depth(body, 105 - 60 - centre[0], 105 + centre[1]) == pytest.approx(42 - 4.75 - 2, abs=0.05)
        if emboss:
            # every letter stands on the floor
            assert (body + text).decompose().__len__() == 1


# --- models ---


def test_model_is_found_whatever_its_direction_and_unit():
    tool = _tool()
    outline = _moved(tool.points, 37, 3, 4)
    for turned, unit, up in [(0, 1, "z"), (90, 1 / 25.4, "-y"), (-90, 0.001, "y"), (180, 0.1, "-z")]:
        model = _screwdriver()
        model.apply_transform(_turn(turned, [1, 0, 0]))
        model.apply_scale(unit)
        fitted = fit_model(load_model(_stl(model), ".stl"), outline)
        assert (fitted.up, fitted.warnings) == (up, [])
        assert fitted.match > 0.95
        assert fitted.shape.height_mm == pytest.approx(24, abs=0.05)
        relief = placed_relief(tool.model_copy(update={"points": outline, "shape": fitted.shape}), outline, 0)
        centre = _screwdriver().bounds.mean(axis=0)
        [handle, blade] = _moved([Point(x=x - centre[0], y=centre[1]) for x in (-40, 45)], 37, 3, 4)
        assert relief.underside(handle.x, handle.y, 0) == pytest.approx(0, abs=0.1)
        assert relief.underside(blade.x, blade.y, 0) == pytest.approx(10, abs=0.1)


def test_model_of_unknown_size_is_fitted_and_says_so():
    tool = _tool()
    model = _screwdriver()
    model.apply_scale(1 / 180)
    fitted = fit_model(load_model(_stl(model), ".stl"), tool.points)
    assert fitted.shape.height_mm == pytest.approx(24, abs=0.4)
    assert "resized" in fitted.warnings[0]
    measured = fit_model(load_model(_stl(model), ".stl"), tool.points, height_mm=22)
    assert measured.shape.height_mm == pytest.approx(22)
    assert measured.warnings == []


def test_symmetrical_and_wrong_models_are_flagged():
    wedge = trimesh.creation.extrude_polygon(
        __import__("shapely").Polygon([(0, 0), (100, 0), (100, 10), (0, 25)]), 30
    )
    wedge.apply_transform(_turn(90, [1, 0, 0]))
    fitted = fit_model(load_model(_stl(wedge), ".stl"), _tool(wedge).points)
    assert any("more than one way up" in w for w in fitted.warnings)
    fitted = fit_model(load_model(_stl(trimesh.creation.box((30, 30, 30))), ".stl"), _tool().points)
    assert any("same tool" in w for w in fitted.warnings)


def test_ring_keeps_its_hole_and_leaning_model_lies_flat():
    ring = trimesh.creation.annulus(15, 30, 8, sections=128)
    ring.apply_transform(_turn(90, [1, 0, 0]))
    fitted, points, holes = tool_from_model(load_model(_stl(ring), ".stl"))
    assert fitted.shape.height_mm == pytest.approx(8, abs=0.01)
    assert max(p.x for p in points) == pytest.approx(30, abs=0.2)
    assert len(holes) == 1
    assert max(p.x for p in holes[0]) == pytest.approx(15, abs=0.2)


@pytest.mark.parametrize("name", [".glb", ".3mf", ".ply", ".obj"])
def test_formats_and_units(name):
    model = _screwdriver()
    if name == ".glb":
        model.apply_scale(0.001)  # glTF is always in metres
    source = trimesh.Scene([model]) if name in (".glb", ".3mf") else model
    content = source.export(file_type=name[1:])
    triangles = load_model(content.encode() if isinstance(content, str) else content, name)
    assert np.ptp(triangles.reshape(-1, 3), axis=0) == pytest.approx([180, 29, 24], abs=0.1)


@pytest.mark.parametrize("content,name", [
    (b"", ".stl"), (b"nonsense", ".obj"), (b"PK\x03\x04junk", ".3mf"), (b"{}", ".glb"), (b"x", ".step"),
    (b"v 0 0 0\nv nan 0 0\nv 0 1 0\nf 1 2 3\n", ".obj"), (b"v 0 0 0\nv 0 0 0\nv 0 0 0\nf 1 2 3\n", ".obj"),
])
def test_unusable_files_are_refused(content, name):
    with pytest.raises(ToolModelError):
        tool_from_model(load_model(content, name))


# --- edits to the outline ---


def test_shape_follows_edits_to_the_outline():
    tool = _tool()
    centre = _screwdriver().bounds.mean(axis=0)
    blade = Point(x=45 - centre[0], y=centre[1])

    def edited(change, photo=None):
        points = [change(p) for p in tool.points]
        shape = follow_outline(tool.shape, tool.points, points, photo and [1, 0, 0, 1, 0, 0], photo)
        at = change(blade)
        moved = tool.model_copy(update={"points": points, "shape": shape})
        return float(placed_relief(moved, points, 0).underside(at.x, at.y, 0))

    assert edited(lambda p: Point(x=-p.y, y=p.x)) == pytest.approx(10, abs=0.05)
    assert edited(lambda p: Point(x=-p.x, y=p.y)) == pytest.approx(10, abs=0.05)
    assert edited(lambda p: Point(x=2 * p.x + 5, y=2 * p.y)) == pytest.approx(10, abs=0.05)
    # the editor turns the points of a flipped outline round
    flipped = [Point(x=-p.x, y=p.y) for p in reversed(tool.points)]
    shape = follow_outline(tool.shape, tool.points, flipped, None, None)
    assert shape.transform[:4] == pytest.approx([-tool.shape.transform[0], 0, 0, tool.shape.transform[3]], abs=1e-6)
    # one dragged corner leaves the shape where it is
    dragged = [Point(x=p.x + (9 if i == 0 else 0), y=p.y) for i, p in enumerate(tool.points)]
    assert follow_outline(tool.shape, tool.points, dragged, None, None) == tool.shape
    # with both at once the photo tells the turn
    turned = [Point(x=-p.y, y=p.x) for p in dragged]
    shape = follow_outline(tool.shape, tool.points, turned, [1, 0, 0, 1, 0, 0], [0, 1, -1, 0, 0, 0])
    assert shape.transform[:4] == pytest.approx([0, tool.shape.transform[0], -tool.shape.transform[0], 0])


def test_heights_survive_storage():
    shape = _tool().shape
    bottom, top = decode_heights(type(shape).model_validate_json(shape.model_dump_json()))
    assert np.nanmin(bottom) == pytest.approx(0, abs=0.02)
    assert top[np.isfinite(top)].max() == pytest.approx(24, abs=0.02)
    assert len(shape.heights) < 30_000


# --- side photos ---


def _side_photo(mesh, tilt=0.0, mirrored=False, px=8.0):
    """Silhouette of the model seen level from the side, as photo pixels."""
    points = mesh.triangles[..., [0, 2]] * (-px if mirrored else px, -px)
    c, s = math.cos(math.radians(tilt)), math.sin(math.radians(tilt))
    points = points @ np.array([[c, s], [-s, c]]) + (900, 700)
    mask = np.zeros((1000, 1800), np.uint8)
    for triangle in points:
        cv2.fillConvexPoly(mask, np.round(triangle).astype(np.int32), 255)
    return mask


def _outline_of(mask):
    contours, _ = cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
    return [Point(x=float(x), y=float(y)) for x, y in max(contours, key=cv2.contourArea)[:, 0]]


def _bottom(profile, at):
    return np.interp(at, [p.at for p in profile.points], [p.bottom for p in profile.points])


def _hammer():
    """Lies flat on the table along its length, with a thin raised end that is also narrow."""
    body = trimesh.creation.box((100, 40, 30))
    body.apply_translation([-30, 0, 15])
    arm = trimesh.creation.box((80, 14, 6))
    arm.apply_translation([60, 0, 15])
    return trimesh.util.concatenate([body, arm])


@pytest.mark.parametrize("tilt", [0, 4, -7])
@pytest.mark.parametrize("mirrored", [False, True])
def test_side_photo_gives_heights_along_the_tool(tilt, mirrored):
    outline = _moved(_tool(_hammer()).points, 25)
    seen = read_profile(_outline_of(_side_photo(_hammer(), tilt, mirrored)), (1800, 1000), outline)
    assert seen.warnings == []
    assert seen.height_mm == pytest.approx(30, abs=0.5)
    assert seen.length_mm == pytest.approx(180, abs=0.5)
    # x=20 is where the body ends, 100 of 180 mm along
    assert _bottom(seen.profile, 0.3) == pytest.approx(0, abs=0.01)
    assert _bottom(seen.profile, 0.8) == pytest.approx(12, abs=0.5)
    assert len(seen.profile.points) < 20

    a, b, c, d, e, f = seen.photo_transform
    x, y = 0.9 * 180, 15
    assert _side_photo(_hammer(), tilt, mirrored)[round(b * x + d * y + f), round(a * x + c * y + e)]
    y = 5  # under the arm
    assert not _side_photo(_hammer(), tilt, mirrored)[round(b * x + d * y + f), round(a * x + c * y + e)]


def test_side_photo_with_measured_height_and_direction():
    outline = _tool(_hammer()).points
    photo = _outline_of(_side_photo(_hammer()))
    assert read_profile(photo, (1800, 1000), outline, height_mm=27).height_mm == pytest.approx(27)
    turned = read_profile(photo, (1800, 1000), outline, reverse=True).profile
    assert _bottom(turned, 0.2) == pytest.approx(12, abs=0.5)
    symmetrical = trimesh.creation.box((100, 20, 10))
    unclear = read_profile(_outline_of(_side_photo(symmetrical)), (1800, 1000), _tool(symmetrical).points)
    assert "which end" in unclear.warnings[0]


@pytest.mark.parametrize("rotation", [0, 70])
def test_side_profile_shapes_the_floor(tmp_path, rotation):
    outline = _tool(_hammer()).points
    profile = read_profile(_outline_of(_side_photo(_hammer())), (1800, 1000), outline).profile
    tool = Tool(id="t", name="T", points=outline, shape=shape_from_profile(profile, outline))
    body, _ = _bin(tmp_path, tool, rotation)
    [thick, thin] = _moved([Point(x=-50, y=0), Point(x=60, y=0)], rotation, 105, 105)
    assert _depth(body, thick.x, thick.y) == pytest.approx(20, abs=0.05)
    assert _depth(body, thin.x, thin.y) == pytest.approx(8, abs=0.5)
    for lift in (0.3, 5, 19):
        assert (body ^ _as_solid(_hammer(), tool, rotation, 20, lift=lift)).volume() < 1


@pytest.mark.parametrize("points", [
    [(0, 5, 9), (1, 5, 9)],  # floats above the table
    [(0.5, 0, 9), (0.2, 0, 9)],  # runs backwards
    [(0, 0, 0), (1, 0, 0)],  # no height
])
def test_impossible_profiles_are_refused(points):
    with pytest.raises(ValueError):
        SideProfile(points=[ProfilePoint(at=a, bottom=b, top=t) for a, b, t in points])


# --- over HTTP ---


@pytest.fixture()
def client(tmp_path, monkeypatch):
    monkeypatch.setattr(routes.settings, "storage_path", tmp_path)
    monkeypatch.setenv("E2E_TEST_MODE", "1")  # no tracing model
    routes._store_cache.clear()
    ensure_user_dirs(tmp_path / "default")
    yield TestClient(app)
    routes._store_cache.clear()


def _upload_model(client, path, mesh, **form):
    return client.post(path, files={"model": ("Driver.stl", io.BytesIO(_stl(mesh)))}, data=form)


def _exported(client, tmp_path, bin_id, **placement):
    bin_data = client.get(f"/api/bins/{bin_id}").json()
    bin_data["placed_tools"][0].update(placement)
    assert client.put(f"/api/bins/{bin_id}", json={"placed_tools": bin_data["placed_tools"]}).status_code == 200
    response = client.post(f"/api/bins/{bin_id}/generate")
    assert response.status_code == 200, response.text
    return trimesh.load(tmp_path / "default" / "outputs" / f"{bin_id}.stl").volume, response.json()


def test_tool_from_model_to_bin(client, tmp_path):
    made = _upload_model(client, "/api/tools/from-model", _screwdriver()).json()
    tool = client.get(f"/api/tools/{made['tool_id']}").json()
    assert (tool["name"], tool["height_mm"], tool["shape"]["source"]) == ("Driver", 24, "model")
    assert "heights" not in tool["shape"]
    assert client.get("/api/tools").json()["tools"][0]["shape_source"] == "model"

    bin_id = client.post("/api/bins", json={"tool_ids": [made["tool_id"]]}).json()["id"]
    shaped, _ = _exported(client, tmp_path, bin_id)
    flat, _ = _exported(client, tmp_path, bin_id, shaped_floor=False)
    assert shaped > flat + 5000
    stepped, _ = _exported(client, tmp_path, bin_id, shaped_floor=True, depth_split={"depth": 5})
    assert stepped != pytest.approx(shaped)
    again, _ = _exported(client, tmp_path, bin_id, depth_split=None)
    assert again == pytest.approx(shaped)
    # the cached file must not outlive the shape
    assert client.delete(f"/api/tools/{made['tool_id']}/shape").status_code == 200
    removed, _ = _exported(client, tmp_path, bin_id)
    assert removed == pytest.approx(flat)
    assert client.get(f"/api/tools/{made['tool_id']}").json()["height_mm"] == 24


def test_insert_is_left_out_of_shaped_pockets_and_said_so(client, tmp_path):
    made = _upload_model(client, "/api/tools/from-model", _screwdriver()).json()
    created = client.post("/api/bins", json={"tool_ids": [made["tool_id"]], "bin_config": {"insert_enabled": True}})
    for _ in range(2):  # made, then from the cache
        _, result = _exported(client, tmp_path, created.json()["id"])
        assert result["insert_stl_url"] is None
        assert "Driver" in result["warning"]


def test_shape_survives_turning_the_tool_in_the_editor(client):
    made = _upload_model(client, "/api/tools/from-model", _screwdriver()).json()
    url = f"/api/tools/{made['tool_id']}"
    before = client.get(url).json()
    client.put(url, json={"points": [{"x": -p["y"], "y": p["x"]} for p in before["points"]]})
    after = client.get(url).json()["shape"]["transform"]
    assert after[:2] == pytest.approx([0, before["shape"]["transform"][0]])


def test_flipping_an_even_outline_flips_its_shape(client):
    """A flipped rectangle has the same points as one turned half way, so the editor says which it was."""
    wedge = trimesh.Trimesh(
        vertices=[[0, 0, 0], [80, 0, 9], [80, 20, 0], [0, 20, 0], [0, 0, 20], [80, 0, 20], [80, 20, 20], [0, 20, 20]],
        faces=[[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4],
               [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]],
    )
    made = _upload_model(client, "/api/tools/from-model", wedge, up="z").json()
    url = f"/api/tools/{made['tool_id']}"
    _, tools, _ = routes.get_stores("default")

    def raised():
        tool = tools.get(made["tool_id"])
        relief = placed_relief(tool, tool.points, 0)
        return [[round(float(relief.underside(x, y, 0))) for x in (-36, 36)] for y in (-8, 8)]

    before = raised()
    assert sorted(sum(before, [])) == [0, 0, 0, 8]
    for transform, change in [([-1, 0, 0, 1, 0, 0], lambda p: {"x": -p["x"], "y": p["y"]}),
                              ([-1, 0, 0, -1, 0, 0], lambda p: {"x": p["x"], "y": -p["y"]})]:
        points = [change(p) for p in reversed(client.get(url).json()["points"])]
        assert client.put(url, json={"points": points, "source_image_transform": transform}).status_code == 200
        before = [row[::-1] for row in before] if transform[3] == 1 else before[::-1]
        assert raised() == before


def test_finger_cutout_stops_at_a_shaped_pocket_with_inserts_on(tmp_path):
    # beside the handle, clear of its pocket
    hole = ScaledFingerHole("h", 60, 85, 6, shape="cylinder")
    body, _ = _bin(tmp_path, _tool(), holes=[hole], insert_enabled=True, insert_height=3)
    assert _depth(body, 60, 85) == pytest.approx(20, abs=0.05)


def test_insert_warning_names_both_reasons():
    flat, shaped = SimpleNamespace(relief=None, label="Flat"), SimpleNamespace(relief=object(), label="Driver")
    assert routes._insert_warning([flat], True) is None
    assert routes._insert_warning([shaped], False).startswith("No insert for Driver")
    both = routes._insert_warning([flat, shaped], False)
    assert routes.INSERT_FAILED_WARNING in both and "Driver" in both


def test_model_and_side_photo_for_a_traced_tool(client):
    traced = _tool(_hammer())
    _, tools, _ = routes.get_stores("default")
    tools.set("t", Tool(id="t", name="T", points=traced.points))
    fitted = _upload_model(client, "/api/tools/t/model", _hammer(), up="z").json()
    assert fitted["height_mm"] == 30
    assert fitted["match"] > 0.95
    assert tools.get("t").points == traced.points

    seen = np.repeat(np.where(_side_photo(_hammer()) > 0, 40.0, 230.0)[..., None], 3, axis=2)
    photo = np.clip(seen + np.random.default_rng(0).normal(0, 8, seen.shape), 0, 255).astype(np.uint8)
    png = cv2.imencode(".png", photo)[1].tobytes()
    seen = client.post("/api/tools/t/side-photo", files={"image": ("side.png", png, "image/png")})
    assert seen.status_code == 200, seen.text
    assert seen.json()["height_mm"] == pytest.approx(30, abs=1)
    shown = cv2.imdecode(np.frombuffer(base64.b64decode(seen.json()["photo"].partition(",")[2]), np.uint8), 1)
    assert shown.shape[1::-1] == (seen.json()["image_width"], seen.json()["image_height"])
    assert tools.get("t").shape.source == "model"  # nothing saved yet
    # a phone's own format, from a browser that does not know it
    heic = io.BytesIO()
    pillow_heif.from_pillow(Image.fromarray(photo)).save(heic, quality=90)
    seen_heic = client.post(
        "/api/tools/t/side-photo", files={"image": ("side.heic", heic.getvalue(), "application/octet-stream")}
    )
    assert seen_heic.status_code == 200, seen_heic.text
    assert seen_heic.json()["photo"].startswith("data:image/jpeg;base64,")
    assert client.put("/api/tools/t/side-profile", json=seen.json()["profile"]).status_code == 200
    assert client.get("/api/tools/t").json()["shape"]["source"] == "side"


def test_shape_view_lines_up_with_the_outline(client):
    outline = _moved(_tool(_hammer()).points, 30)
    _, tools, _ = routes.get_stores("default")
    tools.set("t", Tool(id="t", name="T", points=outline))
    assert client.get("/api/tools/t/shape").status_code == 404
    _upload_model(client, "/api/tools/t/model", _hammer(), up="z")
    for source in ("model", "side"):
        view = client.get("/api/tools/t/shape").json()
        png = base64.b64decode(view["map"].partition(",")[2])
        picture = cv2.imdecode(np.frombuffer(png, np.uint8), cv2.IMREAD_UNCHANGED)
        x, y, w, h = view["map_box"]
        area = (picture[..., 3] > 0).mean() * w * h
        assert area == pytest.approx(100 * 40 + 80 * 14, rel=0.03), source
        assert view["length_mm"] == pytest.approx(180, abs=0.5)
        assert np.interp(0.3, [p["at"] for p in view["section"]], [p["bottom"] for p in view["section"]]) < 0.1
        assert np.interp(0.8, [p["at"] for p in view["section"]], [p["bottom"] for p in view["section"]]) == pytest.approx(12, abs=0.1)
        points = [{"at": a, "bottom": b, "top": t} for a, b, t in [(0, 0, 30), (0.55, 0, 30), (0.56, 12, 18), (1, 12, 18)]]
        assert client.put("/api/tools/t/side-profile", json={"points": points}).status_code == 200


def test_bad_uploads_are_refused_and_change_nothing(client):
    made = _upload_model(client, "/api/tools/from-model", _screwdriver()).json()
    url = f"/api/tools/{made['tool_id']}"
    before = client.get(url).json()
    assert client.post(f"{url}/model", files={"model": ("a.stl", b"junk")}).status_code == 400
    assert client.post(f"{url}/model", files={"model": ("a.step", b"junk")}).status_code == 400
    assert client.post(f"{url}/side-photo", files={"image": ("a.png", b"junk", "text/plain")}).status_code == 400
    assert _upload_model(client, "/api/tools/missing/model", _screwdriver()).status_code == 404
    tiny = _screwdriver()
    tiny.apply_scale(0.001)
    refused = _upload_model(client, "/api/tools/from-model", tiny)
    assert refused.status_code == 400 and "unit" in refused.json()["detail"]
    assert client.get(url).json() == before


def test_bins_without_a_shape_are_not_affected():
    tool = Tool(id="t", name="T", points=_tool().points)
    placed = PlacedTool(id="p", tool_id="t", name="T", points=tool.points, depth_split=DepthSplit(depth=9))
    assert placed_relief(tool, placed.points, 0) is None
    assert not routes._floor_is_shaped(placed, _tool())
    assert BinModel(id="b", bin_config=BinConfig(), placed_tools=[placed]).placed_tools[0].shaped_floor


def test_agents_hear_of_no_depth_problem_an_insert_would_cause():
    square = [Point(x=20, y=20), Point(x=60, y=20), Point(x=60, y=60), Point(x=20, y=60)]
    placed = PlacedTool(id="p", tool_id="t", name="T", points=square)
    config = BinConfig(cutout_depth=21.25, insert_enabled=True, insert_height=2)
    bin_data = BinModel(id="b", bin_config=config, placed_tools=[placed])
    assert _bin_problems(bin_data, {"t"}) == []
    assert "allows 19.25 mm" in _bin_problems(bin_data, set())[0]
