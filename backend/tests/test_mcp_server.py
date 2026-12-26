"""The MCP server, driven by the SDK's own client over HTTP."""

import asyncio
import io
import os
import subprocess
import sys
from contextlib import asynccontextmanager
from pathlib import Path

import httpx2
import pytest
import trimesh
from fastapi import FastAPI
from mcp.client import Client
from mcp.client.streamable_http import streamable_http_client
from starlette.testclient import TestClient

import app.api.routes as routes
import app.main as main_mod
import app.services.remote_saliency as remote
from app.auth import AUTH_COOKIE_NAME
from app.config import ensure_user_dirs
from app.mcp_server import MCP_PATH, install_mcp
from tests.conftest import set_auth_mode
from tests.physical_size_fixture import rectangle_mask, synthetic_photo

BACKEND = Path(__file__).resolve().parent.parent
USER_A = "a" * 25
USER_B = "b" * 25


def _host():
    host = FastAPI()
    install_mcp(host, main_mod.app)
    return host


@asynccontextmanager
async def _connect(headers=None):
    host = _host()
    async with host.router.lifespan_context(host):
        http = httpx2.AsyncClient(
            transport=httpx2.ASGITransport(app=host), base_url="http://bins.example", headers=headers, timeout=60
        )
        async with http, Client(streamable_http_client(f"http://bins.example{MCP_PATH}", http_client=http)) as client:
            yield client


async def _call(client, tool, **arguments):
    result = await client.call_tool(tool, arguments)
    assert not result.is_error, result.content[0].text
    return result.structured_content if result.structured_content is not None else result.content


async def _refusal(client, tool, **arguments):
    result = await client.call_tool(tool, arguments)
    assert result.is_error, "expected the call to be refused"
    return result.content[0].text


@pytest.fixture()
def photo(auth_mode_settings, monkeypatch):
    """open mode, with a photo of a flat 80 x 30 mm rectangle uploaded over plain HTTP"""
    set_auth_mode(monkeypatch, "open")
    monkeypatch.setattr(routes.settings, "tracers", "replicate")
    monkeypatch.setattr(routes.settings, "replicate_api_token", "synthetic-test-token")
    monkeypatch.setattr(routes.settings, "tool_label_provider", "none")
    monkeypatch.setattr(routes, "_tracers", {})
    monkeypatch.setattr(routes.image_processor, "_tool_mask_session", None)
    monkeypatch.delenv("E2E_TEST_MODE", raising=False)
    ensure_user_dirs(auth_mode_settings / "default")
    # the /storage mount took its folder at import, before the sandbox existed
    [storage] = [r.app for r in main_mod.app.routes if getattr(r, "name", "") == "storage"]
    monkeypatch.setattr(storage, "all_directories", [auth_mode_settings])

    async def infer(client, config, data_uri):
        return rectangle_mask(data_uri)[0]

    monkeypatch.setattr(remote, "_via_replicate", infer)
    data, _, _ = synthetic_photo((210, 297))
    response = TestClient(main_mod.app).post("/api/upload", files={"image": ("photo.jpg", data, "image/jpeg")})
    return response.json()["session_id"]


async def _saved_tool(client, photo_id):
    await _call(client, "set_paper", photo_id=photo_id, paper_size="a4")
    await _call(client, "trace_photo", photo_id=photo_id)
    saved = await _call(client, "save_tools", photo_id=photo_id)
    return saved["tools"][0]


def test_photo_to_downloaded_bin(photo):
    async def run():
        async with _connect() as client:
            before = await _call(client, "get_photo", photo_id=photo)
            assert before["stage"] == "needs set_paper"
            assert len(before["paper_corners_px"]) == 4
            note, picture = await _call(client, "view_photo", photo_id=photo)
            assert picture.type == "image"

            assert (await _call(client, "set_paper", photo_id=photo, paper_size="a4"))["stage"] == "ready to trace"
            traced = await _call(client, "trace_photo", photo_id=photo)
            [outline] = traced["outlines"]
            assert outline["size_mm"] == pytest.approx([80, 30], abs=1)

            await _call(client, "update_outline", photo_id=photo, outline_id=outline["id"], label="block")
            [tool] = (await _call(client, "save_tools", photo_id=photo, outline_ids=[outline["id"]]))["tools"]
            assert tool["name"] == "block"
            tool = await _call(client, "update_tool", tool_id=tool["tool_id"], length_mm=90, smoothed=False)
            assert tool["size_mm"] == pytest.approx([90, 33.75], abs=1.3)
            assert (await _call(client, "list_tools", search="BLO"))["total"] == 1

            made = await _call(
                client, "create_bin", tool_ids=[tool["tool_id"]], name="blocks",
                config={"cutout_clearance": 0.3, "stacking_lip": False, "magnets": False},
            )
            assert made["problems"] == []
            assert made["size_mm"] == [126, 42, 28]
            assert (await _call(client, "view_bin", bin_id=made["bin_id"]))[1].type == "image"
            return await _call(client, "generate_bin", bin_id=made["bin_id"])

    made = asyncio.run(run())
    assert set(made["files"]) == {"stl", "fit_test_stl"}
    http = TestClient(main_mod.app)
    for path in made["files"].values():
        assert http.get(path).status_code == 200, path
    mesh = trimesh.load(io.BytesIO(http.get(made["files"]["stl"]).content), file_type="stl", force="mesh")
    pocket = min(mesh.section(plane_origin=[0, 0, 27], plane_normal=[0, 0, 1]).discrete, key=lambda p: p[:, 0].max())
    assert sorted(pocket[:, :2].max(axis=0) - pocket[:, :2].min(axis=0)) == pytest.approx([34.4, 90.6], abs=1.5)


def test_retracing_needs_permission_to_drop_outlines(photo):
    async def run():
        async with _connect() as client:
            await _call(client, "set_paper", photo_id=photo, paper_size="a4")
            [first] = (await _call(client, "trace_photo", photo_id=photo))["outlines"]
            assert "replace=true" in await _refusal(client, "trace_photo", photo_id=photo)
            assert (await _call(client, "get_photo", photo_id=photo))["outlines"] == [first]
            [second] = (await _call(client, "trace_photo", photo_id=photo, replace=True))["outlines"]
            assert second["id"] != first["id"]
            assert "already set" in await _refusal(client, "set_paper", photo_id=photo, paper_size="a3")

    asyncio.run(run())


def test_split_then_merge_restores_the_outline(photo):
    async def run():
        async with _connect() as client:
            await _call(client, "set_paper", photo_id=photo, paper_size="a4")
            [whole] = (await _call(client, "trace_photo", photo_id=photo))["outlines"]
            x, y, w, h = whole["box_px"]
            across = [[x + w * 0.6, y - 20], [x + w * 0.6, y + h + 20]]
            split = await _call(client, "split_outline", photo_id=photo, outline_id=whole["id"], cut=across)
            assert [o["size_mm"][0] for o in split["outlines"]] == pytest.approx([48, 32], abs=2)
            assert split["outlines"][0]["id"] == whole["id"]
            merged = await _call(
                client, "merge_outlines", photo_id=photo, outline_ids=[o["id"] for o in split["outlines"]]
            )
            [joined] = merged["outlines"]
            assert joined["id"] == whole["id"]
            assert joined["size_mm"] == pytest.approx(whole["size_mm"], abs=1)

    asyncio.run(run())


def test_bin_changes_keep_the_rest_and_report_problems(photo):
    async def run():
        async with _connect() as client:
            tool = await _saved_tool(client, photo)
            made = await _call(client, "create_bin", tool_ids=[tool["tool_id"]] * 2, config={"wall_thickness": 2})
            bin_id = made["bin_id"]
            a, b = made["placed_tools"]
            assert made["problems"] == []

            clash = await _call(
                client, "place_tool", bin_id=bin_id, placement_id=b["placement_id"], center_mm=a["center_mm"]
            )
            assert any("run into each other" in p for p in clash["problems"])

            # a turned tool still refits, and survives the sync with the library on the next read
            apart = [a["center_mm"][0], a["center_mm"][1] + 100]
            turned = await _call(
                client, "place_tool", bin_id=bin_id, placement_id=b["placement_id"], center_mm=apart, rotation=90
            )
            assert turned["problems"] == []
            moved = turned["placed_tools"][1]
            assert moved["box_size_mm"] == pytest.approx(b["box_size_mm"][::-1], abs=0.1)
            assert (await _call(client, "get_bin", bin_id=bin_id)) == turned

            fixed = await _call(client, "update_bin", bin_id=bin_id, config={"grid_x": 1, "cutout_depth": 60})
            assert fixed["auto_size"] is False
            assert fixed["settings"]["wall_thickness"] == 2
            assert any("bin wall" in p for p in fixed["problems"])
            assert any("60 mm pocket" in p for p in fixed["problems"])

            # an insert takes its height out of the 21.25 mm that 4 units allow
            shallow = {"cutout_depth": 20, "insert_enabled": True, "insert_height": 3}
            insert = await _call(client, "update_bin", bin_id=bin_id, auto_size=True, config=shallow)
            assert insert["problems"] == [f"{a['name']} asks for a 20 mm pocket, but this bin allows 18.25 mm"] * 2
            await _call(client, "update_bin", bin_id=bin_id, config={"insert_enabled": False})

            refit = await _call(client, "update_bin", bin_id=bin_id, auto_size=True, config={"cutout_depth": 15},
                                labels=[{"text": "A", "x": 10, "y": 10}])
            assert refit["problems"] == []
            assert refit["size_mm"][:2] == turned["size_mm"][:2]
            assert [t["text"] for t in refit["labels"]] == ["A"]

    asyncio.run(run())


def test_finger_cutouts_are_cut_into_the_bin(photo):
    async def run():
        async with _connect() as client:
            tool = await _saved_tool(client, photo)
            holes = [{"x": 0, "y": 15, "radius": 10}, {"x": 20, "y": 0, "shape": "rectangle", "width": 8, "height": 50}]
            tool = await _call(client, "update_tool", tool_id=tool["tool_id"], finger_holes=holes)
            circle, slot = tool["finger_holes"]
            # moving one by its id keeps its size; leaving the other out removes it
            tool = await _call(
                client, "update_tool", tool_id=tool["tool_id"], finger_holes=[{"id": slot["id"], "x": -20, "y": 0}]
            )
            assert tool["finger_holes"] == [{**slot, "x": -20}]
            twice = [{"id": slot["id"], "x": 0, "y": 0}] * 2
            assert "twice" in await _refusal(client, "update_tool", tool_id=tool["tool_id"], finger_holes=twice)
            assert "width" in await _refusal(
                client, "update_tool", tool_id=tool["tool_id"], finger_holes=[{"x": 0, "y": 0, "shape": "rectangle"}]
            )
            made = await _call(client, "create_bin", tool_ids=[tool["tool_id"]], config={"height_units": 6})
            assert made["problems"] == ["a finger cutout of tool 1 cuts into or through the bin wall"]
            made = await _call(client, "update_bin", bin_id=made["bin_id"], config={"grid_x": 3, "grid_y": 2})
            [placed] = made["placed_tools"]
            made = await _call(
                client, "place_tool", bin_id=made["bin_id"], placement_id=placed["placement_id"], center_mm=[63, 42]
            )
            assert made["problems"] == []
            return (await _call(client, "generate_bin", bin_id=made["bin_id"]))["files"]["stl"]

    stl = TestClient(main_mod.app).get(asyncio.run(run())).content
    mesh = trimesh.load(io.BytesIO(stl), file_type="stl", force="mesh")
    pocket = min(mesh.section(plane_origin=[0, 0, 40], plane_normal=[0, 0, 1]).discrete, key=lambda p: p[:, 0].max())
    # the 50 mm slot reaches past the 30 mm wide tool
    assert (pocket[:, 1].max() - pocket[:, 1].min()) == pytest.approx(50, abs=1)


def test_a_bin_starts_from_the_saved_defaults(photo):
    TestClient(main_mod.app).patch("/api/settings", json={"bin_defaults": {"height_units": 7, "wall_thickness": 2}})

    async def run():
        async with _connect() as client:
            tool = await _saved_tool(client, photo)
            made = await _call(client, "create_bin", tool_ids=[tool["tool_id"]], config={"wall_thickness": 3})
            assert (made["settings"]["height_units"], made["settings"]["wall_thickness"]) == (7, 3)

    asyncio.run(run())


def test_a_refused_bin_is_not_left_behind(photo):
    async def run():
        async with _connect() as client:
            tool = await _saved_tool(client, photo)
            too_thick = await _refusal(client, "create_bin", tool_ids=[tool["tool_id"]], config={"wall_thickness": 9})
            assert "wall thickness" in too_thick
            assert "not found" in await _refusal(client, "create_bin", tool_ids=["missing"])
            await _refusal(client, "create_bin", tool_ids=[tool["tool_id"]], config={"wall": 2})
            # legal beside the default depth, but these tools need a deeper bin: 25 x 5 is over 100 cells
            long = await _call(client, "update_tool", tool_id=tool["tool_id"], length_mm=450)
            assert "cells" in await _refusal(
                client, "create_bin", tool_ids=[long["tool_id"]], config={"grid_x": 25}
            )
            assert (await _call(client, "list_bins"))["total"] == 0

    asyncio.run(run())


def test_ids_cannot_reach_other_routes(photo):
    async def run():
        async with _connect() as client:
            for bad in ("../tools", "x/../../version", "a?b", "a\n"):
                await _refusal(client, "get_photo", photo_id=bad)

    asyncio.run(run())


def test_no_tool_deletes_anything(photo):
    async def run():
        async with _connect() as client:
            return [t.name for t in (await client.list_tools()).tools]

    names = asyncio.run(run())
    assert "generate_bin" in names
    assert not [n for n in names if "delete" in n or "remove" in n]


def _initialize(client, **headers):
    return client.post(MCP_PATH, headers={"Accept": "application/json, text/event-stream", **headers}, json={
        "jsonrpc": "2.0", "id": 1, "method": "initialize",
        "params": {"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "t", "version": "1"}},
    })


def test_web_pages_cannot_call_in(photo):
    with TestClient(_host()) as client:
        assert _initialize(client).status_code == 200
        # what a page sends after pointing its own hostname at this server
        assert _initialize(client, Host="evil.example", Origin="http://evil.example").status_code == 403


def test_native_mode_needs_the_login(native_client):
    account = {"email": "owner@example.com", "password": "correct horse battery"}
    assert native_client.post("/api/auth/setup", json=account).status_code == 200
    with TestClient(_host()) as client:
        assert _initialize(client).status_code == 401

    cookie = f"{AUTH_COOKIE_NAME}={native_client.cookies[AUTH_COOKIE_NAME]}"

    async def run():
        async with _connect({"Cookie": cookie}) as client:
            assert (await _call(client, "list_photos"))["total"] == 0

    asyncio.run(run())


def test_proxy_mode_keeps_users_apart(auth_mode_settings, monkeypatch):
    set_auth_mode(monkeypatch, "proxy", "proxy-secret")
    headers = {"X-User-Id": USER_A, "X-Proxy-Secret": "proxy-secret"}
    made = TestClient(main_mod.app).post("/api/bins", headers=headers, json={"name": "mine"}).json()

    async def run(user, secret="proxy-secret"):
        async with _connect({"X-User-Id": user, "X-Proxy-Secret": secret}) as client:
            return await client.call_tool("get_bin", {"bin_id": made["id"]})

    assert asyncio.run(run(USER_A)).structured_content["name"] == "mine"
    assert "not found" in asyncio.run(run(USER_B)).content[0].text
    assert asyncio.run(run(USER_A, "wrong")).is_error


@pytest.mark.parametrize("value,served", [(None, False), ("true", True)])
def test_off_unless_enabled(tmp_path, value, served):
    env = {**os.environ, "STORAGE_PATH": str(tmp_path), "AUTH_MODE": "open"}
    env.pop("MCP_ENABLED", None)
    if value:
        env["MCP_ENABLED"] = value
    code = (
        "import sys, app.main as m;"
        "print(any(getattr(r, 'path', '') == '/api/mcp' for r in m.app.router.routes), 'mcp' in sys.modules)"
    )
    done = subprocess.run([sys.executable, "-c", code], cwd=BACKEND, env=env, capture_output=True, text=True, check=True)
    assert done.stdout.split() == [str(served), str(served)]


def test_shape_a_tool_from_a_model_and_a_profile(photo):
    """an L-shaped block: 60 mm resting on the table, then 40 mm raised 10 mm above it"""
    low = trimesh.creation.box((60, 30, 20))
    low.apply_translation([-20, 0, 10])
    raised = trimesh.creation.box((40, 14, 6))
    raised.apply_translation([30, 0, 13])
    model = trimesh.util.concatenate([low, raised]).export(file_type="obj")

    async def drive():
        async with _connect() as client:
            made = await _call(client, "shape_tool", model=model, name="Block")
            assert (made["name"], made["height_mm"], made["shape"], made["up"]) == ("Block", 20, "model", "z")
            tool = made["tool_id"]
            note, picture = await _call(client, "view_tool", tool_id=tool)
            assert "Section" in note.text and picture.type == "image"

            bin_id = (await _call(client, "create_bin", tool_ids=[tool]))["bin_id"]
            shaped = await _volume(client, bin_id)
            placement = (await _call(client, "get_bin", bin_id=bin_id))["placed_tools"][0]
            assert placement["shaped_floor"] is True
            await _call(client, "place_tool", bin_id=bin_id, placement_id=placement["placement_id"], shaped_floor=False)
            flat = await _volume(client, bin_id)
            # 40 x 16 mm of pocket is 10 mm shallower, clearance included
            assert shaped - flat == pytest.approx(40 * 16 * 10, rel=0.1)

            await _call(client, "set_side_profile", tool_id=tool, points=[(0, 0, 20), (0.6, 0, 20), (0.6, 10, 16), (1, 10, 16)])
            await _call(client, "place_tool", bin_id=bin_id, placement_id=placement["placement_id"], shaped_floor=True)
            assert await _volume(client, bin_id) == pytest.approx(shaped, rel=0.01)

            again = await _call(client, "shape_tool", model=model, tool_id=tool, height_mm=18)
            assert again["match"] > 0.95 and again["height_mm"] == 18
            assert (await _call(client, "clear_tool_shape", tool_id=tool))["shape"] is None
            assert "flat floors" in (await _call(client, "view_tool", tool_id=tool))[0].text
            assert "surfaces" in await _refusal(client, "shape_tool", model="hello", tool_id=tool)
            assert "new tool" in await _refusal(client, "shape_tool", model=model, tool_id=tool, unit="in")
            assert "table" in await _refusal(client, "set_side_profile", tool_id=tool, points=[(0, 2, 9), (1, 2, 9)])

    asyncio.run(drive())


async def _volume(client, bin_id):
    made = await _call(client, "generate_bin", bin_id=bin_id)
    assert made["problems"] == []
    content = TestClient(main_mod.app).get(made["files"]["stl"]).content
    return trimesh.load(io.BytesIO(content), file_type="stl").volume
