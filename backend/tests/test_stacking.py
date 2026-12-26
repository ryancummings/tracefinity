"""stacked bins: how high they really sit, what sticks out, and stacks in a drawer plan."""

import pytest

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
from app.services.stacking import bin_stick_out
from app.services.stl_generator_manifold import ManifoldSTLGenerator
from app.services.tool_shape import shape_from_profile
from tests.test_bin_projects import _api_client

SQUARE = [Point(x=10, y=10), Point(x=30, y=10), Point(x=30, y=30), Point(x=10, y=30)]


def _bin_solid(tmp_path, grid=(2, 2), **config):
    request = GenerateRequest(grid_x=grid[0], grid_y=grid[1], **config)
    return ManifoldSTLGenerator().generate_bin([], request, str(tmp_path / "bin.stl"))[0]


def _rests_at(lower, upper) -> float:
    """the lowest height the upper bin can come down to without cutting into the lower one"""
    low, high = 0.0, 200.0
    while high - low > 0.005:
        middle = (low + high) / 2
        if (lower ^ upper.translate((0, 0, middle))).volume() > 1e-3:
            low = middle
        else:
            high = middle
    return high


# the plan's arithmetic in frontend/src/lib/stacking.ts rests on these
@pytest.mark.parametrize("config, rests, top", [
    ({"height_units": 4, "stacking_lip": True, "rim_units": 0}, 28, 32.4),
    ({"height_units": 4, "stacking_lip": False}, 28, 28),
    ({"height_units": 4, "stacking_lip": True, "rim_units": 1}, 34.65, 39.4),
    ({"height_units": 3, "stacking_lip": True, "rim_units": 2}, 34.65, 39.4),
])
def test_a_stacked_bin_rests_where_the_plan_says(tmp_path, config, rests, top):
    lower = _bin_solid(tmp_path, **config)
    assert lower.bounding_box()[5] == pytest.approx(top, abs=0.01)
    for upper in ({"magnets": False}, {"half_grid_base": True}):
        assert _rests_at(lower, _bin_solid(tmp_path, **upper)) == pytest.approx(rests, abs=0.05)


def _placed(tool_id="t", **extra) -> PlacedTool:
    return PlacedTool(id=f"p-{tool_id}", tool_id=tool_id, name=f"Tool {tool_id}", points=SQUARE, **extra)


def _over(bin_data: BinModel, **heights):
    tools = {k: Tool(id=k, name=k, points=SQUARE, height_mm=v) for k, v in heights.items()}
    return bin_stick_out(bin_data, tools)


def test_stick_out_uses_the_depth_that_is_cut():
    def over(height, tool=None, **config):
        return _over(BinModel(id="b", bin_config=BinConfig(**config), placed_tools=[_placed(**(tool or {}))]), t=height)[0].mm

    assert over(30, cutout_depth=20) == 10
    assert over(15, cutout_depth=20) == -5
    assert over(30, {"depth_override": 12}, cutout_depth=20) == 18
    # a 2u bin has room for 7.25 mm only
    assert over(30, height_units=2, cutout_depth=20) == 22.75
    # the thick end lies in the deeper part
    assert over(30, {"depth_split": DepthSplit(depth=21)}, cutout_depth=10) == 9
    # the tool lies on the insert, and an insert at the deepest pocket lifts it
    assert over(30, cutout_depth=20, insert_enabled=True, insert_height=1) == 10
    assert over(30, cutout_depth=21.25, insert_enabled=True, insert_height=2) == 10.75


def test_a_shaped_pocket_has_no_insert_to_lift_its_tool():
    shape = shape_from_profile(
        SideProfile(points=[ProfilePoint(at=0, bottom=0, top=30), ProfilePoint(at=1, bottom=5, top=30)]),
        [Point(x=0, y=0), Point(x=40, y=0), Point(x=40, y=10)],
    )

    def over(**extra):
        bin_data = BinModel(
            id="b", placed_tools=[_placed(**extra)],
            bin_config=BinConfig(cutout_depth=21.25, insert_enabled=True, insert_height=2),
        )
        tool = Tool(id="t", name="t", points=[], height_mm=30, shape=shape)
        return bin_stick_out(bin_data, {"t": tool})[0].mm

    assert over() == 8.75
    assert over(shaped_floor=False) == 10.75


def test_stick_out_names_the_tallest_part_and_what_is_unknown():
    bin_data = BinModel(id="b", placed_tools=[_placed("a"), _placed("b"), _placed("c")])
    highest, unknown = _over(bin_data, a=22, b=25, c=None)
    assert (highest.name, highest.mm) == ("Tool b", 5)
    assert unknown == ["Tool c"]


def test_raised_labels_on_the_top_face_stick_out():
    def label(**extra):
        return TextLabel(**{"id": "l", "text": "M4", "x": 60, "y": 60, "font_size": 5, "depth": 0.5, "emboss": True, **extra})

    def highest(text):
        return _over(BinModel(id="b", placed_tools=[_placed()], text_labels=[text]), t=5)[0]

    assert (highest(label()).mm, highest(label()).is_label) == (0.5, True)
    assert highest(label(emboss=False)).mm < 0
    assert highest(label(x=20, y=20)).mm < 0  # on a pocket's floor

    # the island inside a closed handle is as high as the top face
    hole = [Point(x=x, y=y) for x, y in ((15, 15), (25, 15), (25, 25), (15, 25))]
    ringed = BinModel(id="b", placed_tools=[_placed(interior_rings=[hole])], text_labels=[label(x=20, y=20)])
    assert _over(ringed, t=5)[0].is_label


@pytest.fixture
def plan(tmp_path, monkeypatch):
    client = _api_client(tmp_path, monkeypatch)
    project = client.post("/api/bin-projects", json={"name": "Drawer"}).json()
    bins = [client.post("/api/bins", json={"name": n, "project_id": project["id"]}).json()["id"] for n in "abc"]
    url = f"/api/bin-projects/{project['id']}/sketches"
    sketch = client.post(url, json={"target_height_mm": 90}).json()
    return client, bins, f"{url}/{sketch['id']}", sketch


def _stack(bins, supports):
    return [{"id": f"p{i}", "bin_id": b, "on": on} for i, (b, on) in enumerate(zip(bins, supports))]


def test_plan_keeps_its_height_limit_and_stacks(plan):
    client, bins, url, sketch = plan
    assert (sketch["target_height_mm"], sketch["base_height_mm"]) == (90, 0)
    layout = _stack(bins, [None, "p0", "p1"])
    saved = client.patch(url, json={"bin_layout": layout, "base_height_mm": 5}).json()
    assert [p["on"] for p in saved["bin_layout"]] == [None, "p0", "p1"]
    assert (saved["target_height_mm"], saved["base_height_mm"]) == (90, 5)
    assert client.patch(url, json={"target_height_mm": None}).json()["target_height_mm"] is None
    assert client.patch(url, json={"target_height_mm": 5}).status_code == 422


@pytest.mark.parametrize("supports", [["gone", None, None], ["p0", None, None], ["p1", "p0", None], [None, "p0", "p0"]])
def test_plan_refuses_impossible_stacks(plan, supports):
    client, bins, url, _ = plan
    assert client.patch(url, json={"bin_layout": _stack(bins, supports)}).status_code == 400


def test_deleting_a_bin_lowers_the_ones_above_it(plan):
    client, bins, url, _ = plan
    client.patch(url, json={"bin_layout": _stack(bins, [None, "p0", "p1"])})
    client.delete(f"/api/bins/{bins[1]}")
    project = client.get(url.split("/sketches")[0]).json()
    assert [(p["id"], p["on"]) for p in project["sketches"][0]["bin_layout"]] == [("p0", None), ("p2", "p0")]


def test_tool_height_is_saved_cleared_and_reported(plan):
    client, _, _, _ = plan
    points = [p.model_dump() for p in SQUARE]
    from app.api import routes
    routes.get_stores("default")[1].set("t", Tool(id="t", name="Pliers", points=SQUARE))
    assert client.put("/api/tools/t", json={"height_mm": 30}).status_code == 200
    client.put("/api/tools/t", json={"points": points})
    assert client.get("/api/tools/t").json()["height_mm"] == 30
    client.post("/api/bins", json={"tool_ids": ["t"], "bin_config": {"cutout_depth": 18, "rim_units": 1}})
    [summary] = [b for b in client.get("/api/bins").json()["bins"] if b["tool_count"]]
    assert summary["stick_out"] == {"name": "Pliers", "mm": 12, "is_label": False}
    assert (summary["stacking_lip"], summary["rim_units"], summary["tools_without_height"]) == (True, 1, [])
    client.put("/api/tools/t", json={"height_mm": None})
    assert client.get("/api/tools/t").json()["height_mm"] is None
    assert client.put("/api/tools/t", json={"height_mm": 0}).status_code == 422
