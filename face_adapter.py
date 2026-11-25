"""Connect the local scan landmarks to the TrimSync face-shape API."""

import math

import numpy as np

from trim_sync.face_shape import classify_face_shape
from trim_sync.types import FaceMeasurements, FaceShapeResult
from style_recommender import SHAPES, rank_styles


FOREHEAD_POINTS = ("forehead_l", "forehead_r", "forehead_top")
BASE_POINTS = ("cheek_l", "cheek_r", "jaw_l", "jaw_r", "bridge", "chin")


def _clamp01(value):
    return max(0.0, min(1.0, value))


def extract_depth_features(points):
    if not all(key in points and len(points[key]) == 3 for key in BASE_POINTS):
        return None
    xyz = {name: np.asarray(point, dtype=float) for name, point in points.items()}
    across = xyz["cheek_l"] - xyz["cheek_r"]
    cheek_width = float(np.linalg.norm(across))
    if cheek_width <= 1e-12:
        return None
    horizontal = across / cheek_width

    has_forehead_top = "forehead_top" in xyz and len(xyz["forehead_top"]) == 3
    up_raw = (xyz["forehead_top"] if has_forehead_top else xyz["bridge"]) - xyz["chin"]
    vertical_raw = up_raw - horizontal * float(np.dot(up_raw, horizontal))
    vertical_len = float(np.linalg.norm(vertical_raw))
    if vertical_len <= 1e-12:
        return None
    vertical = vertical_raw / vertical_len

    forward = np.cross(horizontal, vertical)
    forward_len = float(np.linalg.norm(forward))
    if forward_len <= 1e-12:
        return None
    forward = forward / forward_len

    cheek_mid = 0.5 * (xyz["cheek_l"] + xyz["cheek_r"])
    if float(np.dot(xyz["bridge"] - cheek_mid, forward)) < 0.0:
        forward = -forward

    def to_local(name):
        delta = xyz[name] - cheek_mid
        return (
            float(np.dot(delta, horizontal)) / cheek_width,
            float(np.dot(delta, vertical)) / cheek_width,
            float(np.dot(delta, forward)) / cheek_width,
        )

    def turn_degrees(cheek_key, jaw_key):
        v1 = xyz[jaw_key] - xyz[cheek_key]
        v2 = xyz["chin"] - xyz[jaw_key]
        n1 = float(np.linalg.norm(v1))
        n2 = float(np.linalg.norm(v2))
        if n1 <= 1e-12 or n2 <= 1e-12:
            return 0.0
        cos_theta = max(-1.0, min(1.0, float(np.dot(v1, v2)) / (n1 * n2)))
        return math.degrees(math.acos(cos_theta))

    jaw_l = to_local("jaw_l")
    jaw_r = to_local("jaw_r")
    bridge = to_local("bridge")
    chin = to_local("chin")

    avg_turn = 0.5 * (turn_degrees("cheek_l", "jaw_l") + turn_degrees("cheek_r", "jaw_r"))
    angle_score = _clamp01((avg_turn - 20.0) / 55.0)
    jaw_z = 0.5 * (jaw_l[2] + jaw_r[2])
    jaw_setback = _clamp01((0.05 - jaw_z) / 0.25)
    jaw_sharpness = _clamp01(0.75 * angle_score + 0.25 * jaw_setback)

    jaw_x_ratio = abs(jaw_l[0] - jaw_r[0])
    lateral_prom = _clamp01((1.0 - jaw_x_ratio) / 0.30)
    bridge_chin_z = 0.5 * (bridge[2] + chin[2])
    forward_prom = _clamp01((0.18 - bridge_chin_z - jaw_z) / 0.30)
    cheek_prominence = _clamp01(0.55 * lateral_prom + 0.45 * forward_prom)

    forehead_slope = None
    if has_forehead_top:
        forehead_top = to_local("forehead_top")
        dy = forehead_top[1] - bridge[1]
        if dy > 1e-6:
            dz = bridge[2] - forehead_top[2]
            slope_deg = math.degrees(math.atan2(dz, dy))
            forehead_slope = round(_clamp01((slope_deg + 5.0) / 50.0), 3)

    cheek_jaw_z = 0.5 * jaw_z
    face_depth_ratio = max(0.0, bridge[2] - cheek_jaw_z)

    return {
        "jaw_sharpness": round(jaw_sharpness, 3),
        "cheek_prominence": round(cheek_prominence, 3),
        "forehead_slope": forehead_slope,
        "face_depth_ratio": round(face_depth_ratio, 3),
    }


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
    depth_features = extract_depth_features(points) if inputs.get("mode", "mesh") == "mesh" else None
    front = ratios = automatic = None
    if has_forehead:
        front = front_measurements(points, scale)
        ratios = {
            "length_to_width": front["length"] / front["cheek"],
            "forehead_to_cheek": front["forehead"] / front["cheek"],
            "jaw_to_cheek": front["jaw"] / front["cheek"],
        }
        automatic = classify_face_shape(FaceMeasurements(**ratios), depth_features=depth_features)

    override = inputs.get("shapeOverride", "auto")
    if override != "auto" and override not in SHAPES:
        raise ValueError("手动脸型无效。")

    shape = automatic if override == "auto" else FaceShapeResult(
        label=override, confidence=0.0, runner_up="", ambiguous=False, scores={}, reasons=(),
    )
    recommendations = rank_styles(shape, ratios, jaw_ratio, inputs, depth_features=depth_features)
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
        "depthFeatures": depth_features,
        "faceShape": face_shape,
        "recommendations": recommendations,
    }
