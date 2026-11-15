"""Connect the local scan landmarks to the TrimSync face-shape API."""

import math

import numpy as np

from trim_sync.face_shape import classify_face_shape
from trim_sync.types import FaceMeasurements, FaceShapeResult
from style_recommender import SHAPES, rank_styles


FOREHEAD_POINTS = ("forehead_l", "forehead_r", "forehead_top")



def front_measurements(points, scale):
    xyz = {name: np.asarray(point, dtype=float) for name, point in points.items()}
    across = xyz["cheek_l"] - xyz["cheek_r"]
    cheek = float(np.linalg.norm(across))
    horizontal = across / cheek
    up = xyz["forehead_top"] - xyz["chin"]
    vertical = up - horizontal * np.dot(up, horizontal)
    vertical_length = float(np.linalg.norm(vertical))
    if vertical_length <= scale ** -1 * 1e-6:
        raise ValueError("额头上缘与下巴无法确定正面方向，请检查标记位置。")
    vertical /= vertical_length

    def projected_distance(first, second):
        delta = xyz[first] - xyz[second]
        return math.hypot(float(delta @ horizontal), float(delta @ vertical))

    forehead = projected_distance("forehead_l", "forehead_r")
    jaw = projected_distance("jaw_l", "jaw_r")
    if min(forehead, jaw) * scale <= 1e-6:
        raise ValueError("额宽或下颌宽投影为零，请检查标记位置。")
    return {
        "forehead": forehead * scale, "cheek": cheek * scale,
        "jaw": jaw * scale, "length": vertical_length * scale,
    }


def shape_recommendations(points, scale, jaw_ratio, inputs):
    has_forehead = all(key in points for key in FOREHEAD_POINTS)
    front = ratios = automatic = None
    if has_forehead:
        front = front_measurements(points, scale)
        ratios = {
            "length_to_width": front["length"] / front["cheek"],
            "forehead_to_cheek": front["forehead"] / front["cheek"],
            "jaw_to_cheek": front["jaw"] / front["cheek"],
        }
        automatic = classify_face_shape(FaceMeasurements(**ratios))

    override = inputs.get("shapeOverride", "auto")
    if override != "auto" and override not in SHAPES:
        raise ValueError("手动脸型无效。")

    shape = automatic if override == "auto" else FaceShapeResult(
        label=override, confidence=0.0, runner_up="", ambiguous=False, scores={}, reasons=(),
    )
    recommendations = rank_styles(shape, ratios, jaw_ratio, inputs)
    face_shape = None
    if shape is not None:
        face_shape = {
            "label": shape.label, "name": SHAPES[shape.label],
            "source": "manual" if override != "auto" else "geometry",
            "automatic": None if automatic is None else {
                "label": automatic.label, "name": SHAPES[automatic.label],
                "runnerUp": automatic.runner_up, "runnerUpName": SHAPES[automatic.runner_up],
                "ambiguous": automatic.ambiguous, "scores": automatic.scores,
            },
        }

    return {
        "engine": "trimsync" if shape else "basic",
        "recommendationVersion": 1,
        "frontDimensions": front,
        "frontRatios": ratios,
        "faceShape": face_shape,
        "recommendations": recommendations,
    }
