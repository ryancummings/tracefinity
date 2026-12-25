"""Every part of a split bin must fit the bed and together rebuild the bin."""
import math

import numpy as np
import pytest
import trimesh

from app.models.schemas import GenerateRequest
from app.services.stl_generator_manifold import ManifoldSTLGenerator


@pytest.mark.parametrize("grid_x,grid_y,bed,columns,rows", [
    (8, 1, 120, 4, 1),
    (13, 1, 256, 3, 1),
    (1, 8, 120, 1, 4),
    (7, 7, 100, 4, 4),
    (6.5, 1, 100, 4, 1),
    (4, 1, 84, 2, 1),
])
def test_split_parts_fit_bed_and_cover_bin(tmp_path, grid_x, grid_y, bed, columns, rows):
    config = GenerateRequest(
        grid_x=grid_x, grid_y=grid_y, height_units=3, magnets=False,
        stacking_lip=True, bed_size=bed,
    )
    generator = ManifoldSTLGenerator()
    body, text = generator.generate_bin([], config, str(tmp_path / "bin.stl"))
    paths = generator.split_bin(body, text, config, bed, str(tmp_path), "bin")
    parts = [trimesh.load(path) for path in paths]

    assert len(parts) == columns * rows
    for part in parts:
        assert part.is_watertight
        assert max(part.extents[:2]) <= bed + 0.01

    # same material as the whole bin, with no two parts sharing any of it
    assert sum(part.volume for part in parts) == pytest.approx(body.volume(), rel=1e-4)
    boxes = np.array([part.bounds[:, :2] for part in parts])
    footprint = sum(math.prod(high - low) for low, high in boxes)
    assert footprint == pytest.approx((grid_x * 42 - 0.5) * (grid_y * 42 - 0.5), rel=1e-4)
