"""Tools standing above the paper are corrected back to their real size.

The outlines here are projected through a known pinhole camera, so every
expected size is the physical one, not a recorded output."""

import math

import cv2
import numpy as np
import pytest
from fastapi.testclient import TestClient
from PIL import Image
from pydantic import ValidationError
from shapely import affinity
from shapely.geometry import MultiPoint, box
from shapely.geometry import Polygon as Shape

import app.api.routes as routes
from app.config import ensure_user_dirs
from app.main import app
from app.models.schemas import CaptureCrop, FingerHole, Point, Polygon, Session
from app.services.height_correction import (
    HeightCorrectionError,
    camera_pose,
    correct_polygon,
    correct_session_polygons,
    outline_size_mm,
)
from app.services.image_processor import correction_geometry
from app.services.outline_ops import merge_polygons, split_polygon

W, H = 1536, 2048
PAPER = (210.0, 297.0)
SF = 0.1
FIVE_FEET = 1524.0
F35_DIAG = math.hypot(36, 24)


class Shot:
    """a photo of a4 paper from `distance` mm, zoomed so the sheet fills
    `fill` of the frame, tilted by `tilt` degrees toward `direction`."""

    def __init__(self, distance=FIVE_FEET, fill=0.62, tilt=0.0, direction=0.7, noise=None, look_at=(0, 0)):
        self.focal = fill * H / PAPER[1] * distance
        self.k = np.array([[self.focal, 0, W / 2], [0, self.focal, H / 2], [0, 0, 1]])
        target = np.array([PAPER[0] / 2 + look_at[0], PAPER[1] / 2 + look_at[1], 0.0])
        away = math.tan(math.radians(tilt)) * distance
        self.camera = target + [away * math.cos(direction), away * math.sin(direction), -distance]
        z = (target - self.camera) / np.linalg.norm(target - self.camera)
        x = np.cross([0, 1, 0], z)
        x /= np.linalg.norm(x)
        rotation = np.array([x, np.cross(z, x), z])
        self.pose = cv2.Rodrigues(rotation)[0], -rotation @ self.camera
        self.corners = self.pixels([(0, 0, 0), (PAPER[0], 0, 0), (*PAPER, 0), (0, PAPER[1], 0)])
        if noise is not None:
            self.corners = self.corners + noise
        self.geometry = correction_geometry([tuple(c) for c in self.corners], W, H, PAPER)

    def pixels(self, points):
        return cv2.projectPoints(np.float64(points), *self.pose, self.k, None)[0].reshape(-1, 2)

    def session(self, **fields):
        defaults = dict(
            id="s", paper_size="a4", scale_factor=SF,
            corners=[Point(x=x, y=y) for x, y in self.corners],
            original_image_width=W, original_image_height=H,
            focal_length_35mm=self.focal * F35_DIAG / math.hypot(W, H),
        )
        return Session(**{**defaults, **fields})

    def outline(self, footprint: Shape, height: float, holes=(), **fields) -> Polygon:
        """what a perfect tracer returns for an upright-sided tool."""
        rings = [self._seen(footprint, height)]
        # through a hole only what neither rim hides is visible
        rings += [self._plane(h, 0).intersection(self._plane(h, height)) for h in holes]
        points = [[Point(x=x / SF, y=y / SF) for x, y in r.exterior.coords[:-1]] for r in rings]
        return Polygon(**{**dict(id="p", label="tool", points=points[0], interior_rings=points[1:], height_mm=height), **fields})

    def _plane(self, shape, z):
        px = self.pixels([(x, y, -z) for x, y in shape.exterior.coords[:-1]])
        mm = cv2.perspectiveTransform(np.float32([px]), self.geometry.matrix)[0] / 10
        return Shape(mm + np.array(self.geometry.origin_mm))

    def _seen(self, shape, z):
        ends = [self._plane(shape, 0), self._plane(shape, z)]
        return MultiPoint([p for e in ends for p in e.exterior.coords]).convex_hull


def block(w, h, x=0.0, y=0.0, angle=0.0):
    return affinity.translate(
        affinity.rotate(box(-w / 2, -h / 2, w / 2, h / 2), angle), PAPER[0] / 2 + x, PAPER[1] / 2 + y
    )


@pytest.mark.parametrize("distance", [600.0, FIVE_FEET])
@pytest.mark.parametrize("tilt", [0, 5, 10])
@pytest.mark.parametrize("where", [(0, 0, 0), (45, 80, 15), (-50, -70, 60)])
def test_thick_block_comes_out_at_its_real_size(distance, tilt, where):
    shot = Shot(distance=distance, tilt=tilt)
    traced = shot.outline(block(75, 70, *where), 40)
    corrected = correct_polygon(traced, camera_pose(shot.session()), SF)

    assert outline_size_mm(traced, SF)[0] > 76.5
    assert outline_size_mm(corrected, SF) == pytest.approx((75, 70), abs=0.35)


@pytest.mark.parametrize("seed", range(6))
def test_imprecise_corners_do_not_read_as_a_tilt(seed):
    """from five feet a pixel of corner error looks like degrees of tilt."""
    noise = np.random.default_rng(seed).normal(0, 1.0, (4, 2))
    shot = Shot(noise=noise)
    traced = shot.outline(block(75, 70, 45, 80, 15), 40)
    size = outline_size_mm(correct_polygon(traced, camera_pose(shot.session()), SF), SF)
    assert size == pytest.approx((75, 70), abs=1.0)


def test_hole_is_opened_back_up():
    shot = Shot(tilt=6)
    hole = block(20, 20, 30, 50)
    traced = shot.outline(block(80, 60, 30, 50), 30, holes=[hole])
    corrected = correct_polygon(traced, camera_pose(shot.session()), SF)

    ring = Shape([(p.x * SF, p.y * SF) for p in corrected.interior_rings[0]])
    before = Shape([(p.x * SF, p.y * SF) for p in traced.interior_rings[0]])
    assert before.area < 370
    assert ring.area == pytest.approx(400, rel=0.03)


def test_entered_distance_stands_in_for_lens_data():
    shot = Shot(tilt=5)
    assert camera_pose(shot.session(focal_length_35mm=None)) is None

    by_lens = camera_pose(shot.session())
    by_hand = camera_pose(shot.session(focal_length_35mm=None, camera_distance_mm=FIVE_FEET))
    assert by_lens.height == pytest.approx(FIVE_FEET, rel=0.01)
    assert by_hand.height == pytest.approx(FIVE_FEET, rel=0.01)
    assert by_hand.foot_x == pytest.approx(by_lens.foot_x, abs=5)
    # and it wins over lens data that is wrong
    wrong = camera_pose(shot.session(focal_length_35mm=26, camera_distance_mm=FIVE_FEET))
    assert wrong.height == pytest.approx(FIVE_FEET, rel=0.01)


def test_capture_crop_keeps_the_camera_where_it_was():
    shot = Shot(tilt=5, look_at=(30, 40))
    whole = camera_pose(shot.session())
    crop = CaptureCrop(x=0.1, y=0.05, width=0.8, height=0.9)
    left, top = crop.x * W, crop.y * H
    cropped = camera_pose(shot.session(
        corners=[Point(x=x - left, y=y - top) for x, y in shot.corners],
        original_image_width=round(W * crop.width), original_image_height=round(H * crop.height),
        capture_crop=crop,
    ))
    assert cropped.height == pytest.approx(whole.height, rel=0.005)
    # relative to the paper: the image origin moved with the crop
    corners = [(x - left, y - top) for x, y in shot.corners]
    origin = correction_geometry(corners, round(W * crop.width), round(H * crop.height), PAPER).origin_mm
    assert cropped.foot_x - origin[0] == pytest.approx(whole.foot_x - shot.geometry.origin_mm[0], abs=3)
    assert cropped.foot_y - origin[1] == pytest.approx(whole.foot_y - shot.geometry.origin_mm[1], abs=3)


def test_outlines_without_a_height_are_untouched():
    shot = Shot()
    flat = shot.outline(block(75, 70), 40, height_mm=None)
    polygons, pose = correct_session_polygons(shot.session(focal_length_35mm=None), [flat])
    assert polygons == [flat] and pose is None


def test_height_without_a_camera_distance_is_refused():
    shot = Shot()
    with pytest.raises(HeightCorrectionError, match="camera distance"):
        correct_session_polygons(shot.session(focal_length_35mm=None), [shot.outline(block(75, 70), 40)])


def test_height_near_the_camera_is_refused():
    shot = Shot(distance=400)
    tall = shot.outline(block(40, 40), 20, height_mm=250)
    with pytest.raises(HeightCorrectionError, match="too much"):
        correct_polygon(tall, camera_pose(shot.session()), SF)


def test_schema_rejects_impossible_heights():
    for bad in (0, -5, 1000):
        with pytest.raises(ValidationError):
            Polygon(id="p", label="x", points=[], height_mm=bad)


def test_split_and_merge_keep_the_height():
    shape = Polygon(id="a", label="a", height_mm=30, points=[Point(x=x, y=y) for x, y in [(0, 0), (100, 0), (100, 40), (0, 40)]])
    pieces = split_polygon(shape, [Point(x=50, y=-5), Point(x=50, y=45)], lambda n: f"tool {n}")
    assert [p.height_mm for p in pieces] == [30, 30]
    bare = pieces[0].model_copy(update={"height_mm": None})
    assert merge_polygons([bare, pieces[1]]).height_mm == 30


# --- routes ---


def _session_on_disk(tmp_path, monkeypatch, **fields):
    monkeypatch.setattr(routes.settings, "storage_path", tmp_path)
    routes._store_cache.clear()
    ensure_user_dirs(tmp_path / "default")
    client = TestClient(app)
    Image.new("RGB", (2100, 2970), "white").save(tmp_path / "default" / "processed" / "s.jpg")
    shot = Shot(tilt=5)
    traced = shot.outline(
        block(75, 70, 40, 60, 0), 40,
        finger_holes=[FingerHole(id="f", x=1000, y=1000)],
    )
    session = shot.session(corrected_image_path="default/processed/s.jpg", polygons=[traced], **fields)
    sessions, tools, _ = routes.get_stores("default")
    sessions.set("s", session)
    return client, shot, traced, tools


def test_saved_tool_has_its_real_size_and_the_photo_lines_up(tmp_path, monkeypatch):
    client, shot, traced, tools = _session_on_disk(tmp_path, monkeypatch)
    resp = client.post("/api/sessions/s/save-tools", json={})
    assert resp.status_code == 200, resp.text
    tool = tools.get(resp.json()["tool_ids"][0])

    xs, ys = [p.x for p in tool.points], [p.y for p in tool.points]
    assert (max(xs) - min(xs), max(ys) - min(ys)) == pytest.approx((75, 70), abs=0.4)

    # the photo shows the top face, so that is what must sit under the outline
    a, _, _, d, e, f = tool.source_image_transform
    top = shot._plane(block(75, 70, 40, 60, 0), 40)
    for (x, y), corner in zip(top.exterior.coords, [(37.5, -35), (37.5, 35), (-37.5, 35), (-37.5, -35)]):
        assert (x / SF * a + e, y / SF * d + f) == pytest.approx(corner, abs=0.6)
    # and the session keeps the outline as traced
    assert client.get("/api/sessions/s").json()["polygons"][0]["points"][0]["x"] == traced.points[0].x


def test_preview_matches_what_is_saved(tmp_path, monkeypatch):
    client, _, traced, tools = _session_on_disk(tmp_path, monkeypatch)
    preview = client.post("/api/sessions/s/height-preview", json={"polygons": [traced.model_dump()]}).json()
    assert preview["camera_distance_source"] == "photo"
    assert preview["camera_distance_mm"] == pytest.approx(FIVE_FEET, rel=0.01)
    assert preview["sizes_mm"]["p"] == pytest.approx([75, 70], abs=0.4)

    tool = tools.get(client.post("/api/sessions/s/save-tools", json={}).json()["tool_ids"][0])
    shown = preview["polygons"][0]["points"]
    assert len(shown) == len(tool.points)
    dx, dy = shown[0]["x"] * SF - tool.points[0].x, shown[0]["y"] * SF - tool.points[0].y
    for s, t in zip(shown, tool.points):
        assert (s["x"] * SF - dx, s["y"] * SF - dy) == pytest.approx((t.x, t.y), abs=1e-6)


def test_missing_distance_blocks_saving_until_entered(tmp_path, monkeypatch):
    client, _, traced, tools = _session_on_disk(tmp_path, monkeypatch, focal_length_35mm=None)
    assert client.post("/api/sessions/s/height-preview", json={"polygons": [traced.model_dump()]}).json()["camera_distance_mm"] is None
    refused = client.post("/api/sessions/s/save-tools", json={})
    assert refused.status_code == 400 and "camera distance" in refused.json()["detail"]
    assert not list(tools.all())

    assert client.put("/api/sessions/s/camera-distance", json={"distance_mm": FIVE_FEET}).status_code == 200
    preview = client.post("/api/sessions/s/height-preview", json={"polygons": [traced.model_dump()]}).json()
    assert preview["camera_distance_source"] == "entered"
    assert client.post("/api/sessions/s/save-tools", json={}).status_code == 200


@pytest.mark.parametrize("bad", [0, -1, 5, 1e9])
def test_camera_distance_is_bounded(tmp_path, monkeypatch, bad):
    client, *_ = _session_on_disk(tmp_path, monkeypatch)
    assert client.put("/api/sessions/s/camera-distance", json={"distance_mm": bad}).status_code == 422
