"""a tool lying across the sheet cuts the bright region in two. one half has
passed for the sheet, and so has a box round the sheet and the tool."""

import cv2
import numpy as np
import pytest

from app.services.image_processor import ImageProcessor

SHEET = np.array([(300, 250), (930, 280), (888, 1170), (258, 1140)], np.float32)  # A4
TABLE = (40, 60, 85)


def _photo(*tools, sheet=SHEET) -> np.ndarray:
    img = np.full((1400, 1200, 3), TABLE, np.uint8)
    cv2.fillPoly(img, [sheet.astype(np.int32)], (232, 234, 236))
    for points, colour in tools:
        cv2.fillPoly(img, [np.array(points, np.int32)], colour)
    noise = np.random.default_rng(2).normal(0, 3, img.shape)
    return np.clip(img + noise, 0, 255).astype(np.uint8)


def _processor() -> ImageProcessor:
    ip = ImageProcessor.__new__(ImageProcessor)
    ip._tool_mask_session = None
    return ip


def _error(corners) -> float:
    return float(np.linalg.norm(np.asarray(corners) - SHEET, axis=1).max())


HALF = [(300, 250), (930, 280), (913, 640), (283, 610)]
ACROSS = [(100, 610), (1100, 650), (1100, 740), (100, 700)]
DIAGONAL = [(150, 900), (1050, 380), (1100, 470), (200, 990)]


@pytest.mark.parametrize("tool", [ACROSS, DIAGONAL])
@pytest.mark.parametrize("found", [HALF, None])
def test_pieces_are_rejoined_into_the_sheet(tool, found):
    corners = _processor()._rejoin_split_sheet(_photo((tool, (60, 40, 170))), found)

    assert corners is not None
    assert _error(corners) < 5


def test_box_round_the_sheet_and_tool_is_replaced():
    box = [(200, 180), (1050, 200), (1030, 1240), (190, 1220)]

    corners = _processor()._rejoin_split_sheet(_photo((DIAGONAL, (150, 145, 140))), box)

    assert corners is not None
    assert _error(corners) < 5


def test_good_corners_are_kept():
    found = [tuple(map(float, p)) for p in SHEET + 3]

    assert _processor()._rejoin_split_sheet(_photo((DIAGONAL, (60, 40, 170))), found) is None


def test_two_sheets_apart_are_not_joined():
    other = [(300, 900), (930, 930), (920, 1300), (290, 1270)]
    small = np.array([(300, 100), (930, 130), (915, 500), (290, 470)], np.float32)
    img = _photo((other, (232, 234, 236)), sheet=small)

    assert _processor()._rejoin_split_sheet(img, [tuple(map(float, p)) for p in small]) is None


def test_detection_returns_the_whole_sheet(tmp_path):
    path = tmp_path / "photo.png"
    cv2.imwrite(str(path), _photo((ACROSS, (60, 40, 170))))

    corners = _processor().detect_paper_corners(str(path))

    assert corners is not None
    assert _error(corners) < 5
