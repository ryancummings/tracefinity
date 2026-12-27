"""The grips a new bin starts with, and the spots both apps choose."""
import json
import math
import uuid
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.models.schemas import FingerHole, Point, Tool
from app.services.grip_suggestions import BinRoom, suggest_grips
from app.services.grips import tool_grips

CASES = json.loads((Path(__file__).parent / "fixtures" / "grip_suggestions.json").read_text())
SPANNER = next(c["points"] for c in CASES if c["name"] == "flat spanner")


@pytest.mark.parametrize("case", CASES, ids=lambda c: c["name"])
def test_spots_match_the_editor(case):
    points = [tuple(p) for p in case["points"]]
    room = None
    if r := case.get("room"):
        contents = cells = None
        if "grid" in r:
            (unit, margin), xs, ys = r["grid"], [p[0] for p in points], [p[1] for p in points]
            contents = (min(xs), min(ys), max(xs), max(ys))

            def cells(b):
                return math.ceil((b[2] - b[0] + margin) / unit) * math.ceil((b[3] - b[1] + margin) / unit)
        room = BinRoom(r["pocket"], r["max"], r["rest"], contents, cells)
    size = tuple(case.get("size", (None, None)))
    found = suggest_grips(
        points, {"pinch": size, "lift": size}, case.get("thickness"), room,
        [points, *case.get("others", [])], tuple(case["inside"]) if "inside" in case else None,
    )
    assert [s.shape for s in found] == [shape for shape, _, _ in case["spots"]]
    for spot, (_, x, y) in zip(found, case["spots"], strict=True):
        assert (spot.x, spot.y) == pytest.approx((x, y), abs=1e-3)


@pytest.fixture()
def client(tmp_path, monkeypatch):
    import app.api.routes as routes
    from app.config import ensure_user_dirs, settings

    def clear():
        routes._store_cache.clear()
        routes._project_store_cache.clear()
        routes._settings_store_cache.clear()

    monkeypatch.setattr(settings, "storage_path", tmp_path)
    monkeypatch.setattr(settings, "auth_mode", "open")
    ensure_user_dirs(tmp_path / "default")
    clear()
    yield TestClient(app)
    clear()


def _save(points, height_mm=7.0, holes=()):
    import app.api.routes as routes

    tool = Tool(
        id=str(uuid.uuid4()), name="tool", points=[Point(x=x, y=y) for x, y in points],
        finger_holes=list(holes), height_mm=height_mm, created_at="2025-01-01T00:00:00",
    )
    routes.get_stores("default")[1].set(tool.id, tool)
    return tool.id


def _new_bin(client, *tool_ids, **config):
    reply = client.post("/api/bins", json={"tool_ids": tool_ids, "bin_config": {"height_units": 5, **config}})
    assert reply.status_code == 200, reply.text
    return reply.json()


def _size(bin_data):
    return bin_data["bin_config"]["grid_x"], bin_data["bin_config"]["grid_y"]


class TestNewBins:
    def test_a_tool_gets_a_grip_and_the_bin_stays_the_same_size(self, client):
        tid = _save(SPANNER)
        client.patch("/api/settings", json={"auto_grips": False})
        plain = _new_bin(client, tid)
        assert plain["placed_tools"][0]["finger_holes"] == []
        client.patch("/api/settings", json={"auto_grips": True})

        made = _new_bin(client, tid)
        (grip,) = made["placed_tools"][0]["finger_holes"]
        assert grip["shape"] == "lift" and grip["bin_override"]
        assert _size(made) == _size(plain)

    def test_the_tool_and_older_bins_are_left_alone(self, client):
        tid = _save(SPANNER)
        client.patch("/api/settings", json={"auto_grips": False})
        older = _new_bin(client, tid)["id"]
        client.patch("/api/settings", json={"auto_grips": None})
        _new_bin(client, tid)
        assert client.get(f"/api/tools/{tid}").json()["finger_holes"] == []
        assert client.get(f"/api/bins/{older}").json()["placed_tools"][0]["finger_holes"] == []

    def test_the_grip_survives_a_reload_and_a_removed_one_stays_away(self, client):
        made = _new_bin(client, _save(SPANNER))
        again = client.get(f"/api/bins/{made['id']}").json()
        assert again["placed_tools"][0]["finger_holes"] == made["placed_tools"][0]["finger_holes"]
        again["placed_tools"][0]["finger_holes"] = []
        assert client.put(f"/api/bins/{made['id']}", json={"placed_tools": again["placed_tools"]}).status_code == 200
        assert client.get(f"/api/bins/{made['id']}").json()["placed_tools"][0]["finger_holes"] == []

    @pytest.mark.parametrize("shape", ["scoop", "pinch"])
    def test_a_tool_with_its_own_cutout_keeps_just_that(self, client, shape):
        own = FingerHole(id="own", x=0, y=-9, radius=15, shape=shape)
        made = _new_bin(client, _save(SPANNER, holes=[own]))
        assert [h["id"] for h in made["placed_tools"][0]["finger_holes"]] == ["own"]

    def test_no_grip_when_the_tool_stands_high_enough_or_nothing_is_free(self, client):
        assert _new_bin(client, _save(SPANNER, height_mm=60))["placed_tools"][0]["finger_holes"] == []
        full = [(0, 0), (74, 0), (74, 32), (0, 32)]
        assert _new_bin(client, _save(full, height_mm=20))["placed_tools"][0]["finger_holes"] == []

    def test_grips_use_the_saved_finger_room(self, client):
        client.patch("/api/settings", json={"cutout_defaults": {"lift": {"radius": 15, "width": 22, "height": 15}}})
        (grip,) = _new_bin(client, _save(SPANNER))["placed_tools"][0]["finger_holes"]
        assert (grip["width"], grip["height"]) == (22, 15)

    def test_tools_stay_clear_of_each_others_grips(self, client):
        client.patch("/api/settings", json={"auto_grips": False})
        # short enough that each leaves some of its grid free
        ids = [_save([(x * 0.75, y) for x, y in SPANNER]) for _ in range(2)]
        plain = _new_bin(client, *ids)
        client.patch("/api/settings", json={"auto_grips": None})
        made = _new_bin(client, *ids)
        assert _size(made) == _size(plain)
        outlines = [[(p["x"], p["y"]) for p in t["points"]] for t in made["placed_tools"]]
        for placed in made["placed_tools"]:
            points = [Point(**p) for p in placed["points"]]
            (grip,) = tool_grips(points, [FingerHole(**h) for h in placed["finger_holes"]])
            assert grip.blocked(None, outlines) is None

    def test_a_bin_from_a_project_gets_grips_too(self, client):
        tid = _save(SPANNER)
        project = client.post("/api/bin-projects", json={"name": "Drawer", "tool_ids": [tid], "default_bin_config": {"height_units": 5}}).json()
        made = client.post(f"/api/bin-projects/{project['id']}/create-bin", json={}).json()
        assert len(made["placed_tools"][0]["finger_holes"]) == 1


@pytest.mark.parametrize("route", ["/api/bins", "/api/bin-projects/{}/create-bin"])
def test_a_project_deleted_meanwhile_leaves_no_bin_behind(client, monkeypatch, route):
    import app.api.routes as routes

    project_id = client.post("/api/bin-projects", json={"name": "Drawer"}).json()["id"]
    build = routes._build_bin_from_tools

    def delete_first(**kwargs):
        routes.get_project_store("default").delete(project_id)
        return build(**kwargs)

    monkeypatch.setattr(routes, "_build_bin_from_tools", delete_first)
    body = {"project_id": project_id} if route == "/api/bins" else {}
    assert client.post(route.format(project_id), json=body).status_code == 404
    assert client.get("/api/bins").json()["bins"] == []
