"""The fit-test frame must have the same openings as the bin it stands in for."""
import io

import pytest
import trimesh
from fastapi.testclient import TestClient
from shapely.geometry import Polygon
from shapely.ops import unary_union

from app.api import routes
from app.config import ensure_user_dirs
from app.main import app
from app.models.schemas import BinConfig, BinModel, FingerHole, PlacedTool, Point

URL = "/api/files/bins/fit/bin_fit_test.stl"


def _rect(x1, y1, x2, y2):
    return [Point(x=x, y=y) for x, y in [(x1, y1), (x2, y1), (x2, y2), (x1, y2)]]


@pytest.fixture
def save_bin(tmp_path, monkeypatch):
    monkeypatch.setattr(routes.settings, "storage_path", tmp_path)
    monkeypatch.setattr(routes, "_store_cache", {})
    ensure_user_dirs(tmp_path / "default")
    _, _, bins = routes.get_stores("default")

    def save(tools, **config):
        bins.set("fit", BinModel(
            id="fit", name="工具 bin", placed_tools=tools,
            bin_config=BinConfig(**{"grid_x": 4, "grid_y": 2, "cutout_clearance": 0.5, **config}),
        ))
    return save


def _openings(mesh):
    """Short and long side of each hole through the frame."""
    top = mesh.triangles[mesh.face_normals[:, 2] > 0.99][:, :, :2]
    frame = unary_union([Polygon(triangle) for triangle in top])
    holes = [Polygon(ring).bounds for part in getattr(frame, "geoms", [frame]) for ring in part.interiors]
    return sorted(tuple(sorted((x2 - x1, y2 - y1))) for x1, y1, x2, y2 in holes)


def test_frame_openings_match_the_pockets(save_bin):
    save_bin([
        PlacedTool(id="a", tool_id="a", name="A", points=_rect(20, 20, 80, 40),
                   finger_holes=[FingerHole(id="h", x=20, y=30, radius=12)],
                   interior_rings=[_rect(30, 25, 50, 35)]),
        PlacedTool(id="b", tool_id="b", name="B", points=_rect(100, 20, 140, 60)),
    ])
    response = TestClient(app).get(URL)
    assert response.status_code == 200, response.text
    assert response.headers["content-disposition"].endswith("-fit-test.stl")
    mesh = trimesh.load(io.BytesIO(response.content), file_type="stl")
    assert mesh.is_watertight
    assert mesh.extents[2] == pytest.approx(2)
    # 0.5mm clearance on every side
    assert _openings(mesh) == [pytest.approx((21, 61), abs=0.01), pytest.approx((41, 41), abs=0.01)]


def test_close_neighbours_keep_their_full_openings(save_bin):
    save_bin([
        PlacedTool(id="a", tool_id="a", name="A", points=_rect(20, 20, 80, 40)),
        PlacedTool(id="b", tool_id="b", name="B", points=_rect(20, 43, 80, 60)),
    ])
    mesh = trimesh.load(io.BytesIO(TestClient(app).get(URL).content), file_type="stl")
    assert mesh.is_watertight and mesh.body_count == 1
    assert _openings(mesh) == [pytest.approx((18, 61), abs=0.01), pytest.approx((21, 61), abs=0.01)]


def test_frame_shows_a_pocket_cut_short_by_an_undersized_bin(save_bin):
    save_bin([PlacedTool(id="a", tool_id="a", name="A", points=_rect(-20, 20, 80, 40))])
    mesh = trimesh.load(io.BytesIO(TestClient(app).get(URL).content), file_type="stl")
    assert _openings(mesh) == [pytest.approx((21, 80.5 - 0.25 - 2.6), abs=0.01)]


def test_missing_and_empty_bins_are_reported(save_bin):
    client = TestClient(app)
    assert client.get(URL).status_code == 404
    save_bin([])
    assert client.get(URL).status_code == 400
