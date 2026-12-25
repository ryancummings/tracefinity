"""correct outlines for how far the tool stands above the paper.

everything in the corrected image is measured at the scale of the paper. a
point `t` above the paper seen from `H` above it lands `H / (H - t)` times
too far from the foot of the camera, the point of the paper straight below
the lens. a tool with upright sides therefore traces too big by its top
edge, and on the side facing away from the foot too long by the visible
wall. both go when the outline is shrunk toward the foot by `(H - t) / H`
and only the part it shares with the original is kept: the shrunk outline is
right where the top edge was traced, the original where the base was.

the camera's position comes from the paper's corners and the lens: either
the 35mm-equivalent focal length in the photo's exif, or a distance the user
measured, which fixes the focal length instead.
"""
from __future__ import annotations

import math
from dataclasses import dataclass

import cv2
import numpy as np
from scipy.optimize import least_squares

from app.constants import PAPER_SIZES
from app.models.schemas import Point, Polygon, Session
from app.services.image_processor import correction_geometry
from app.services.outline_ops import OutlineOpError, largest_part, ring_points, to_shapely
from app.services.photo_checks import FULL_FRAME_DIAG_MM

# corners are trusted to about this much of the photo's long side
CORNER_NOISE_FRACTION = 0.0007
# a hand-held photo from above is rarely tilted more than this. far away the
# corners barely show a tilt, and without a prior their noise reads as one
TILT_PRIOR_RAD = math.radians(4)
# taller than this share of the camera distance the geometry is hopeless
MAX_HEIGHT_FRACTION = 0.5


class HeightCorrectionError(ValueError):
    """the outline cannot be corrected with what is known about the photo"""


@dataclass(frozen=True)
class CameraPose:
    """camera position over the corrected image, in mm at the paper's scale
    from the image's top-left corner."""

    foot_x: float
    foot_y: float
    height: float


def _solve(corners: np.ndarray, paper: np.ndarray, matrix: np.ndarray, noise_px: float) -> np.ndarray:
    """camera position in paper coordinates, z positive above the paper."""
    count, rvecs, tvecs, _ = cv2.solvePnPGeneric(paper, corners, matrix, None, flags=cv2.SOLVEPNP_IPPE)
    # a rectangle seen from far away fits two mirrored tilts almost equally.
    # facing the paper head-on is the third start, between the two
    starts = [np.concatenate([r.ravel(), t.ravel()]) for r, t in zip(rvecs[:count], tvecs[:count])]
    if not starts:
        raise HeightCorrectionError("the paper corners do not describe a sheet")
    head_on = starts[0].copy()
    rotation = cv2.Rodrigues(starts[0][:3])[0]
    spin = math.atan2(rotation[1, 0] - rotation[0, 1], rotation[0, 0] + rotation[1, 1])
    head_on[:3] = (0.0, 0.0, spin)
    starts.append(head_on)

    def residuals(pose):
        projected = cv2.projectPoints(paper, pose[:3], pose[3:], matrix, None)[0].reshape(-1, 2)
        lean = cv2.Rodrigues(pose[:3])[0][:2, 2]
        return np.concatenate([((projected - corners) / noise_px).ravel(), lean / TILT_PRIOR_RAD])

    best = min((least_squares(residuals, s, x_scale="jac") for s in starts), key=lambda fit: fit.cost)
    position = -cv2.Rodrigues(best.x[:3])[0].T @ best.x[3:]
    return np.array([position[0], position[1], abs(position[2])])


def camera_pose(session: Session) -> CameraPose | None:
    """where the camera was, or None when the photo carries no lens data and
    no distance was entered."""
    width, height = session.original_image_width, session.original_image_height
    if not (session.corners and len(session.corners) == 4 and session.paper_size and width and height):
        return None
    if not session.camera_distance_mm and not session.focal_length_35mm:
        return None

    corners = np.array([(p.x, p.y) for p in session.corners], dtype=np.float64)
    geometry = correction_geometry([tuple(c) for c in corners], width, height, PAPER_SIZES[session.paper_size])
    w_mm, h_mm = geometry.paper_mm
    paper = np.array([(0, 0, 0), (w_mm, 0, 0), (w_mm, h_mm, 0), (0, h_mm, 0)], dtype=np.float64)

    # the lens looks through the middle of the frame the camera took, which
    # a capture crop kept only part of
    crop = session.capture_crop
    frame_w = width / crop.width if crop else width
    frame_h = height / crop.height if crop else height
    centre = (
        (0.5 - crop.x) * frame_w if crop else width / 2,
        (0.5 - crop.y) * frame_h if crop else height / 2,
    )
    noise_px = max(frame_w, frame_h) * CORNER_NOISE_FRACTION

    def solve(focal_px: float) -> np.ndarray:
        matrix = np.array([[focal_px, 0, centre[0]], [0, focal_px, centre[1]], [0, 0, 1]], dtype=np.float64)
        return _solve(corners, paper, matrix, noise_px)

    distance = session.camera_distance_mm
    if distance:
        diagonal_px = (math.dist(corners[0], corners[2]) + math.dist(corners[1], corners[3])) / 2
        focal_px = distance * diagonal_px / math.hypot(w_mm, h_mm)
        position = solve(focal_px)
        # a tilt makes the estimate miss a little; one step corrects it
        position = solve(focal_px * distance / position[2])
    else:
        position = solve(session.focal_length_35mm / FULL_FRAME_DIAG_MM * math.hypot(frame_w, frame_h))
    return CameraPose(
        foot_x=float(position[0]) + geometry.origin_mm[0],
        foot_y=float(position[1]) + geometry.origin_mm[1],
        height=float(position[2]),
    )


def correct_polygon(poly: Polygon, pose: CameraPose, mm_per_px: float) -> Polygon:
    """the outline of a tool `poly.height_mm` tall, at the paper's scale.
    unchanged when no height was entered."""
    tall = poly.height_mm
    if not tall:
        return poly
    if tall > pose.height * MAX_HEIGHT_FRACTION:
        raise HeightCorrectionError(
            f"{poly.label}: a height of {tall:g} mm is too much for a camera "
            f"{pose.height / 10:.0f} cm from the paper"
        )
    ratio = (pose.height - tall) / pose.height
    foot_x, foot_y = pose.foot_x / mm_per_px, pose.foot_y / mm_per_px

    def shrink(x: float, y: float) -> tuple[float, float]:
        return foot_x + (x - foot_x) * ratio, foot_y + (y - foot_y) * ratio

    try:
        traced = to_shapely(poly)
        shrunk = to_shapely(poly.model_copy(update={
            "points": [Point(x=x, y=y) for x, y in (shrink(p.x, p.y) for p in poly.points)],
            "interior_rings": [
                [Point(x=x, y=y) for x, y in (shrink(p.x, p.y) for p in ring)]
                for ring in poly.interior_rings
            ],
        }))
        shape = largest_part(traced.intersection(shrunk))
    except (OutlineOpError, ValueError) as e:
        raise HeightCorrectionError(f"{poly.label}: the outline cannot be corrected for height") from e

    holes = []
    for hole in poly.finger_holes:
        x, y = shrink(hole.x, hole.y)
        holes.append(hole.model_copy(update={"x": x, "y": y}))
    return poly.model_copy(update={
        "points": ring_points(shape.exterior.coords),
        "interior_rings": [ring_points(ring.coords) for ring in shape.interiors],
        "finger_holes": holes,
    })


def correct_session_polygons(session: Session, polygons: list[Polygon]) -> tuple[list[Polygon], CameraPose | None]:
    """height-corrected copies of the outlines, and the camera used."""
    if not any(p.height_mm for p in polygons):
        return polygons, None
    pose = camera_pose(session)
    if pose is None:
        raise HeightCorrectionError(
            "this photo has no lens data; enter the camera distance to correct for tool height"
        )
    return [correct_polygon(p, pose, session.scale_factor) for p in polygons], pose


def top_plane_transform(
    poly: Polygon, corrected: Polygon, pose: CameraPose | None, mm_per_px: float
) -> tuple[float, float, float] | None:
    """(mm per px, x, y) that lays the photo under a corrected tool centred
    on its bounding box. the photo shows the tool's top edge, so it is scaled
    for that height, not for the paper's."""
    if not corrected.points:
        return None
    ratio = (pose.height - poly.height_mm) / pose.height if pose and poly.height_mm else 1.0
    xs = [p.x * mm_per_px for p in corrected.points]
    ys = [p.y * mm_per_px for p in corrected.points]
    foot_x, foot_y = (pose.foot_x, pose.foot_y) if pose else (0.0, 0.0)
    return (
        mm_per_px * ratio,
        foot_x * (1 - ratio) - (min(xs) + max(xs)) / 2,
        foot_y * (1 - ratio) - (min(ys) + max(ys)) / 2,
    )


def outline_size_mm(poly: Polygon, mm_per_px: float) -> tuple[float, float]:
    """long and short side of the tightest box round the outline."""
    points = np.array([(p.x, p.y) for p in poly.points], dtype=np.float32)
    long, short = sorted(cv2.minAreaRect(points)[1], reverse=True)
    return round(long * mm_per_px, 1), round(short * mm_per_px, 1)
