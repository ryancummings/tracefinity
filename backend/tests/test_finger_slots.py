"""Shared finger slots: one slot across a row of tools, deep enough to get under them."""
import json
from pathlib import Path

import pytest
import trimesh

from app.mcp_server import _bin_problems, _bin_summary, _fit_grid
from app.models.schemas import BinModel, FingerSlot, GenerateRequest, PlacedTool, Point
from app.services.finger_slots import resolve_slot
from app.services.polygon_scaler import PolygonScaler, ScaledPolygon
from app.services.stl_generator_manifold import ManifoldSTLGenerator

CASES = json.loads((Path(__file__).parent / "fixtures" / "finger_slots.json").read_text())
SURFACE_Z = 42
AT = 105


def _rect(x, y, w, h):
    return [(x, y), (x + w, y), (x + w, y + h), (x, y + h)]


# 15 mm apart, in a 5x5 bin
ROW = {"a": _rect(45, 35, 20, 140), "b": _rect(80, 35, 20, 140), "c": _rect(115, 35, 20, 140)}


def _slot(**values):
    return FingerSlot(**{"id": "s", "tool_ids": list(ROW), "axis": "x", "at": AT, **values})


def _generate(tmp_path, tools=ROW, slot=None, depths=None, **values):
    config = GenerateRequest(**{
        "grid_x": 5, "grid_y": 5, "height_units": 6, "magnets": False, "bed_size": 0, "cutout_depth": 15,
        "finger_slots": [slot or _slot()], **values,
    })
    pockets = [
        PolygonScaler().prepare_for_generation(
            ScaledPolygon(name, points, name, depth_override=(depths or {}).get(name)), config.cutout_clearance, smoothed=False)
        for name, points in tools.items()
    ]
    path = tmp_path / "bin.stl"
    body, _ = ManifoldSTLGenerator().generate_bin(pockets, config, str(path))
    mesh = trimesh.load(path)
    assert mesh.is_watertight and mesh.is_winding_consistent
    return body


def _depth(body, x, y):
    return SURFACE_Z - body.ray_cast((x - 105, 105 - y, 80), (x - 105, 105 - y, 0))[0].position[2]


@pytest.mark.parametrize("case", CASES, ids=[c["name"] for c in CASES])
def test_slots_lie_where_the_editor_draws_them(case):
    area = resolve_slot(FingerSlot(id="s", **case["slot"]), [(t["id"], t["points"]) for t in case["tools"]])
    if case["box"] is None:
        assert area is None
        return
    assert area.box == pytest.approx(case["box"])
    assert [(c.tool_id, c.rests) for c in area.crossings] == [(c[0], c[3]) for c in case["crossings"]]
    assert [v for c in area.crossings for v in (c.start, c.end)] == pytest.approx([v for c in case["crossings"] for v in c[1:3]])


def test_a_slot_joins_the_row_and_goes_under_it(tmp_path):
    body = _generate(tmp_path)
    for x in (35, 55, 72, 90, 107, 125, 145):  # past the ends, under the tools and between them
        assert _depth(body, x, AT) == pytest.approx(23, abs=0.05)
    assert _depth(body, 55, 60) == pytest.approx(15, abs=0.05)
    assert _depth(body, 72, 60) == pytest.approx(0, abs=0.05)


def test_the_deepest_pocket_sets_the_depth(tmp_path):
    body = _generate(tmp_path, depths={"b": 20})
    assert _depth(body, 72, AT) == pytest.approx(28, abs=0.05)


def test_a_short_tool_keeps_its_floor(tmp_path):
    body = _generate(tmp_path, tools={**ROW, "c": _rect(115, 85, 20, 40)})
    assert _depth(body, 125, AT) == pytest.approx(15, abs=0.05)
    assert _depth(body, 107, AT) == pytest.approx(15, abs=0.05)


def test_a_short_tool_in_a_shallow_pocket_keeps_its_floor_too(tmp_path):
    body = _generate(tmp_path, tools={**ROW, "c": _rect(115, 85, 20, 40)}, cutout_depth=6)
    assert _depth(body, 107, AT) == pytest.approx(6, abs=0.05)


def test_a_pocket_that_only_reaches_the_slot_by_its_clearance_is_left_out(tmp_path):
    # the editor draws the tool itself, which ends 0.3 mm short of the slot
    body = _generate(tmp_path, tools={**ROW, "near": _rect(137, 60, 10, 31.7)}, cutout_clearance=0.5)
    assert _depth(body, 72, AT) == pytest.approx(23, abs=0.05)


def test_a_chosen_depth_wins(tmp_path):
    assert _depth(_generate(tmp_path, slot=_slot(depth_override=12)), 72, AT) == pytest.approx(12, abs=0.05)


def test_a_slot_stops_at_the_walls(tmp_path):
    body = _generate(tmp_path, slot=_slot(room=100))
    size = body.bounding_box()
    assert size[3] - size[0] == pytest.approx(209.5, abs=0.01)
    assert _depth(body, 1.2, AT) < 1  # the wall still stands


def test_a_slot_with_no_tools_is_not_cut(tmp_path):
    assert _depth(_generate(tmp_path, slot=_slot(tool_ids=["gone"])), 72, AT) == pytest.approx(0, abs=0.05)


def _bin(slots):
    placed = [
        PlacedTool(id=name, tool_id=name, name=name, points=[Point(x=x, y=y) for x, y in points])
        for name, points in ROW.items()
    ]
    return BinModel(id="b", placed_tools=placed, finger_slots=slots)


def test_an_auto_sized_bin_makes_room_and_carries_the_slot_along():
    plain, slotted = _bin([]), _bin([_slot()])
    _fit_grid(plain)
    _fit_grid(slotted)
    assert (plain.bin_config.grid_x, slotted.bin_config.grid_x) == (3, 4)
    middle = sum(p.y for p in slotted.placed_tools[0].points) / 4
    assert slotted.finger_slots[0].at == pytest.approx(middle)


def test_agents_see_the_slot():
    assert _bin_summary(_bin([_slot()]), set())["finger_slots"] == [{"tools": ["a", "b", "c"], "box_mm": [27, 92, 153, 118]}]


def test_agents_hear_where_fingers_do_not_fit():
    def slot_problems(at=AT, shift=0.0, grid=5):
        data = _bin([_slot(at=at)])
        data.bin_config.grid_x = data.bin_config.grid_y = grid
        for p in data.placed_tools[1].points:
            p.x += shift
        return [p for p in _bin_problems(data, set()) if "slot" in p]

    assert slot_problems() == []
    assert slot_problems(shift=-5) == ["no room for a finger in the finger slot between a and b"]
    assert slot_problems(grid=3.5) == ["no room for a finger in the finger slot between c and the bin wall"]
    data = _bin([_slot(tool_ids=["b", "c"])])
    data.bin_config.grid_x = data.bin_config.grid_y = 5
    for p in data.placed_tools[0].points:
        p.x -= 38  # near the wall, in the slot's end room but not past it
    data.finger_slots[0].room = 60
    assert [p for p in _bin_problems(data, set()) if "slot" in p] == []
    assert slot_problems(at=199) == []  # past the tools, so it is not cut
    data = _bin([_slot(at=5)])
    data.bin_config.grid_x = data.bin_config.grid_y = 5
    for tool in data.placed_tools:
        for p in tool.points:
            p.y -= 30
    assert "the bin wall makes a finger slot too narrow for a finger" in _bin_problems(data, set())
