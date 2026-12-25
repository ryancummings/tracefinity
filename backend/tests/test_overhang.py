"""tools that reach past the sheet: found on the table by colour, then traced
on an even canvas with no table in view."""

import asyncio

import cv2
import numpy as np
import pytest

from app.services.ai_tracer import AITracer
from app.services.overhang import isolate_crossing_tools

MM_PER_PX = 0.5
W, H = 700, 1000
SHEET = (140, 200, 560, 794)  # left, top, right, bottom: A4
TABLE = (60, 90, 120)
STEEL = (110, 105, 100)
TOOL = (330, 60, 370, 930)


def _photo(tool=TOOL, colour=STEEL, table=TABLE) -> np.ndarray:
    img = np.full((H, W, 3), table, np.uint8)
    cv2.rectangle(img, SHEET[:2], (SHEET[2] - 1, SHEET[3] - 1), (235, 238, 240), -1)
    x0, y0, x1, y1 = tool
    cv2.rectangle(img, (x0, y0), (x1 - 1, y1 - 1), colour, -1)
    noise = np.random.default_rng(1).normal(0, 3, img.shape)
    return np.clip(img + noise, 0, 255).astype(np.uint8)


def _true_mask(tool=TOOL) -> np.ndarray:
    mask = np.zeros((H, W), bool)
    x0, y0, x1, y1 = tool
    mask[y0:y1, x0:x1] = True
    return mask


def _iou(a: np.ndarray, b: np.ndarray) -> float:
    return np.count_nonzero(a & b) / np.count_nonzero(a | b)


def _dark(pil_img) -> np.ndarray:
    return np.where(np.array(pil_img.convert("L")) < 150, 255, 0).astype(np.uint8)


def _trace(tmp_path, monkeypatch, img, saliency, sheet_rect=SHEET):
    path = tmp_path / "corrected.png"
    cv2.imwrite(str(path), img)
    tracer = AITracer(saliency_tracer="fal", remote_model="m", remote_token="x")
    seen = []

    async def fake(pil_img):
        seen.append(pil_img)
        return saliency(pil_img, len(seen))

    monkeypatch.setattr(tracer, "_saliency_on_image", fake)
    out = asyncio.run(tracer._generate_mask_saliency(
        str(path), str(tmp_path / "mask.png"), sheet_rect=sheet_rect, mm_per_px=MM_PER_PX,
    ))
    return cv2.imread(out, cv2.IMREAD_GRAYSCALE) == 0, seen


def test_tool_is_followed_onto_the_table():
    isolated = isolate_crossing_tools(_photo(), SHEET, MM_PER_PX)

    assert isolated is not None
    assert _iou(isolated.expected, _true_mask()) > 0.95


def test_canvas_has_no_table_and_maps_back_to_the_photo():
    isolated = isolate_crossing_tools(_photo(), SHEET, MM_PER_PX)

    # everything but the tool reads as one even sheet
    on_canvas = cv2.cvtColor(isolated.canvas, cv2.COLOR_BGR2GRAY)
    dark = np.where(on_canvas < 200, 255, 0).astype(np.uint8)
    mask = isolated.to_photo(dark) > 0
    assert mask.shape == (H, W)
    assert _iou(mask, _true_mask()) > 0.95


@pytest.mark.parametrize("tool", [
    (330, 300, 370, 700),  # well inside the sheet
    (330, 206, 370, 700),  # just inside its top edge
])
def test_tool_on_the_sheet_is_left_alone(tool):
    assert isolate_crossing_tools(_photo(tool), SHEET, MM_PER_PX) is None


def test_table_as_dark_as_the_tool_is_not_taken_for_it():
    assert isolate_crossing_tools(_photo(table=STEEL), SHEET, MM_PER_PX) is None


def test_sheet_filling_the_photo_has_no_table_to_search():
    x0, y0, x1, y1 = SHEET
    img = _photo()[y0:y1, x0:x1]

    assert isolate_crossing_tools(img, (0, 0, x1 - x0, y1 - y0), MM_PER_PX) is None


def test_long_tool_is_traced_whole(tmp_path, monkeypatch):
    mask, seen = _trace(tmp_path, monkeypatch, _photo(), lambda img, _n: _dark(img))

    assert len(seen) == 1
    assert _iou(mask, _true_mask()) > 0.95


def test_model_losing_the_tool_falls_back_to_the_sheet_crop(tmp_path, monkeypatch):
    def saliency(img, call):
        return np.zeros((img.height, img.width), np.uint8) if call == 1 else _dark(img)

    mask, seen = _trace(tmp_path, monkeypatch, _photo(), saliency)

    assert len(seen) > 1
    x0, _, x1, _ = TOOL
    assert mask[SHEET[1] + 20:SHEET[3] - 20, x0 + 2:x1 - 2].mean() > 0.95


def test_unknown_sheet_position_uses_the_sheet_crop(tmp_path, monkeypatch):
    _, seen = _trace(tmp_path, monkeypatch, _photo((330, 300, 370, 700)), lambda img, _n: _dark(img), None)

    assert len(seen) == 1
    assert abs(seen[0].width - (SHEET[2] - SHEET[0])) < 40
