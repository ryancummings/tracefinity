"""Bevels must be the same width all round; labels must sit on the pocket floor."""
import math
from pathlib import Path

import pytest
import trimesh
from shapely.geometry import Point as ShapelyPoint
from shapely.geometry import Polygon

from app.models.schemas import GenerateRequest, TextLabel
from app.services.polygon_scaler import ScaledFingerHole, ScaledPolygon
from app.services.stl_generator_manifold import ManifoldSTLGenerator

SURFACE_Z = 28
# a long L: its bounding-box centre is far from most of its edges
L_SHAPE = [(20, 20), (148, 20), (148, 34), (40, 34), (40, 64), (20, 64)]


def _generate(tmp_path: Path, polygons, **config):
    request = GenerateRequest(
        grid_x=4, grid_y=2, height_units=4, magnets=False, cutout_depth=10,
        cutout_clearance=0, bed_size=0, **config,
    )
    path = tmp_path / "bin.stl"
    body, text = ManifoldSTLGenerator().generate_bin(polygons, request, str(path))
    assert trimesh.load(path).is_watertight
    return body, text


def _opening(body, depth: float) -> Polygon:
    """The pocket opening at a depth below the surface, in layout coordinates."""
    rings = body.slice(SURFACE_Z - depth).to_polygons()
    shapes = sorted((Polygon(ring) for ring in rings), key=lambda shape: shape.area)
    assert len(shapes) >= 2, "expected the bin outline and at least one opening"
    exterior = [(x + 84, 42 - y) for x, y in shapes[-2].exterior.coords]
    return Polygon(exterior)


def _assert_same_shape(actual: Polygon, expected: Polygon, tolerance: float):
    assert actual.hausdorff_distance(expected) < tolerance


@pytest.mark.parametrize("depth", [0.01, 1.0, 1.9])
def test_pocket_bevel_is_even_along_every_edge(tmp_path, depth):
    body, _ = _generate(tmp_path, [ScaledPolygon("l", L_SHAPE, "L")], cutout_chamfer=2)
    _assert_same_shape(_opening(body, depth), Polygon(L_SHAPE).buffer(2 - depth, quad_segs=32), 0.05)


def test_bevel_narrows_an_island_evenly(tmp_path):
    outer = [(20, 20), (120, 20), (120, 64), (20, 64)]
    island = [(30, 30), (60, 30), (60, 54), (30, 54)]
    body, _ = _generate(
        tmp_path, [ScaledPolygon("ring", outer, "Ring", interior_rings_mm=[island])], cutout_chamfer=2,
    )
    rings = [Polygon(ring) for ring in body.slice(SURFACE_Z - 1).to_polygons()]
    assert min(ring.area for ring in rings) == pytest.approx(28 * 22, rel=0.01)


def test_bevel_leaves_the_bin_wall_alone(tmp_path):
    polygon = ScaledPolygon("wide", [(3, 20), (100, 20), (100, 60), (3, 60)], "Wide")
    body, _ = _generate(tmp_path, [polygon], cutout_chamfer=3, stacking_lip=False)
    assert _opening(body, 0.01).bounds[0] >= 0.25 + 1.6 - 0.01


@pytest.mark.parametrize("rotation", [0, 30, 45, 90])
def test_rectangular_cutout_bevel_is_even_at_any_rotation(tmp_path, rotation):
    hole = ScaledFingerHole("h", 84, 42, 5, shape="rectangle", width_mm=50, height_mm=10, rotation=rotation)
    polygon = ScaledPolygon("p", [(80, 40), (88, 40), (88, 44), (80, 44)], "P", [hole])
    body, _ = _generate(tmp_path, [polygon], cutout_chamfer=2)
    angle = math.radians(rotation)
    corners = [
        (84 + x * math.cos(angle) - y * math.sin(angle), 42 + x * math.sin(angle) + y * math.cos(angle))
        for x, y in [(-26, -6), (26, -6), (26, 6), (-26, 6)]
    ]
    _assert_same_shape(_opening(body, 1), Polygon(corners), 0.05)


def _label(x, y, **values):
    return TextLabel(id="t", text="M", x=x, y=y, depth=0.5, **values)


@pytest.mark.parametrize("override,depth", [(None, 10), (6, 6), (18, 18), (100, 21.25)])
def test_label_sits_on_the_floor_of_its_own_pocket(tmp_path, override, depth):
    polygon = ScaledPolygon("p", [(20, 20), (80, 20), (80, 60), (20, 60)], "P", depth_override=override)
    _, text = _generate(tmp_path, [polygon], text_labels=[_label(50, 40)])
    assert text.bounding_box()[2] == pytest.approx(SURFACE_Z - depth)


def test_recessed_label_is_cut_into_the_overridden_floor(tmp_path):
    polygon = ScaledPolygon("p", [(20, 20), (80, 20), (80, 60), (20, 60)], "P", depth_override=6)
    plain, _ = _generate(tmp_path, [polygon])
    cut, _ = _generate(tmp_path, [polygon], text_labels=[_label(50, 40, emboss=False)])
    removed = (plain - cut).bounding_box()
    assert removed[2] == pytest.approx(SURFACE_Z - 6.5, abs=0.02)
    assert removed[5] == pytest.approx(SURFACE_Z - 6, abs=0.02)


def test_label_on_an_island_or_beside_the_pocket_stays_on_the_surface(tmp_path):
    outer = [(20, 20), (120, 20), (120, 64), (20, 64)]
    island = [(30, 30), (60, 30), (60, 54), (30, 54)]
    polygon = ScaledPolygon("p", outer, "P", interior_rings_mm=[island], depth_override=6)
    for x, y in [(45, 42), (140, 42)]:
        assert not Polygon(outer, [island]).contains(ShapelyPoint(x, y))
        _, text = _generate(tmp_path, [polygon], text_labels=[_label(x, y)])
        assert text.bounding_box()[2] == pytest.approx(SURFACE_Z)


def test_bevels_from_both_sides_meet_in_a_ridge(tmp_path):
    # a U with a 2mm tongue of material between its arms
    u_shape = [(20, 20), (100, 20), (100, 30), (40, 30), (40, 32), (100, 32), (100, 42), (20, 42)]
    body, _ = _generate(tmp_path, [ScaledPolygon("u", u_shape, "U")], cutout_chamfer=2)
    hit = body.ray_cast((80 - 84, 42 - 31, 40), (80 - 84, 42 - 31, 0))[0]
    height = hit.position[2]
    # each side has cut 1mm down by the middle of the tongue
    assert height == pytest.approx(SURFACE_Z - 1, abs=0.3)
