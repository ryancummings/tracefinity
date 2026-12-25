import json

import pytest
from fastapi.testclient import TestClient

import app.api.routes as routes
from app.config import ensure_user_dirs, settings
from app.main import app
from app.services.settings_store import SettingsStore


def _clear():
    routes._store_cache.clear()
    routes._project_store_cache.clear()
    routes._settings_store_cache.clear()


@pytest.fixture()
def client(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "storage_path", tmp_path)
    monkeypatch.setattr(settings, "auth_mode", "open")
    ensure_user_dirs(tmp_path / "default")
    _clear()
    yield TestClient(app)
    _clear()


def test_nothing_saved_yet_is_told_apart_from_saved_defaults(client):
    assert client.get("/api/settings").json()["updated_at"] is None
    assert client.patch("/api/settings", json={"text_size": 7}).json()["updated_at"]


def test_update_changes_only_what_it_names_and_survives_a_restart(client, tmp_path):
    client.patch("/api/settings", json={"bin_defaults": {"magnets": False}, "paper_size": "letter"})
    client.patch("/api/settings", json={"text_size": 7})
    _clear()

    saved = client.get("/api/settings").json()
    assert saved["bin_defaults"] == {"magnets": False}
    assert saved["paper_size"] == "letter"
    assert saved["text_size"] == 7


def test_layers_hold_only_the_settings_they_were_given(client):
    saved = client.patch("/api/settings", json={
        "bin_defaults": {"cutout_clearance": 0.5, "from_a_newer_version": 1},
    }).json()
    assert saved["bin_defaults"] == {"cutout_clearance": 0.5}


@pytest.mark.parametrize("body", [
    {"bin_defaults": {"cutout_clearance": 50}},
    {"paper_size": "b5"},
])
def test_bad_values_are_refused_and_change_nothing(client, body):
    client.patch("/api/settings", json={"text_size": 7})
    assert client.patch("/api/settings", json=body).status_code == 422
    assert client.get("/api/settings").json()["text_size"] == 7


def test_new_bin_stacks_defaults_then_project_then_request(client):
    client.patch("/api/settings", json={
        "bin_defaults": {"cutout_clearance": 0.5, "height_units": 6, "magnets": False},
    })
    project = client.post("/api/bin-projects", json={
        "name": "Drawer", "default_bin_config": {"height_units": 5, "cutout_depth": 12},
    }).json()

    for path in (f"/api/bin-projects/{project['id']}/create-bin", "/api/bins"):
        body = {"bin_config": {"cutout_depth": 9}, "project_id": project["id"]}
        config = client.post(path, json=body).json()["bin_config"]
        assert config["cutout_clearance"] == 0.5
        assert config["magnets"] is False
        assert config["height_units"] == 5
        assert config["cutout_depth"] == 9
        assert config["magnet_diameter"] == 6.0


def test_changed_defaults_leave_existing_bins_alone(client):
    before = client.post("/api/bins", json={"name": "Old"}).json()
    client.patch("/api/settings", json={"bin_defaults": {"height_units": 9}})
    assert client.get(f"/api/bins/{before['id']}").json()["bin_config"] == before["bin_config"]


def test_a_project_saved_with_every_setting_keeps_them(client, tmp_path):
    project = client.post("/api/bin-projects", json={"name": "Drawer"}).json()
    path = tmp_path / "default" / "bin-projects.json"
    data = json.loads(path.read_text())
    full = client.post("/api/bins", json={}).json()["bin_config"]
    data[project["id"]]["default_bin_config"] = {**full, "magnet_diameter": 6.2}
    path.write_text(json.dumps(data))
    _clear()
    client.patch("/api/settings", json={"bin_defaults": {"magnet_diameter": 8, "height_units": 9}})

    config = client.post(f"/api/bin-projects/{project['id']}/create-bin", json={}).json()["bin_config"]
    assert config["magnet_diameter"] == 6.2
    assert config["height_units"] == 4


def test_unreadable_settings_are_set_aside_not_overwritten(tmp_path):
    (tmp_path / "settings.json").write_text("{broken")
    store = SettingsStore(tmp_path)
    assert store.get().updated_at is None
    assert [p.read_text() for p in tmp_path.glob("settings.corrupt-*.json")] == ["{broken"]


def test_grid_defaults_too_large_together_shrink_the_earlier_one(client):
    client.patch("/api/settings", json={"bin_defaults": {"grid_x": 10}})
    project = client.post("/api/bin-projects", json={"name": "D", "default_bin_config": {"grid_y": 20}}).json()
    for path, body in [
        (f"/api/bin-projects/{project['id']}/create-bin", {}),
        ("/api/bins", {"project_id": project["id"]}),
        ("/api/bins", {"bin_config": {"grid_y": 20}}),
    ]:
        config = client.post(path, json=body).json()["bin_config"]
        assert (config["grid_x"], config["grid_y"]) == (5, 20)
        assert len(config["partial_bins_values"]) == 100


def test_defaults_that_contradict_each_other_are_explained(client):
    client.patch("/api/settings", json={"bin_defaults": {"partial_bins": True}})
    response = client.post("/api/bins", json={"bin_config": {"partial_bins_values": [False] * 4}})
    assert response.status_code == 422
    assert "at least one grid cell" in response.json()["detail"]


def test_settings_of_another_account_are_refused(client):
    account = client.get("/api/settings").json()["account"]
    assert client.patch("/api/settings", json={"text_size": 7, "account": account}).status_code == 200
    assert client.patch("/api/settings", json={"text_size": 9, "account": "someone-else"}).status_code == 409
    assert client.get("/api/settings").json()["text_size"] == 7
