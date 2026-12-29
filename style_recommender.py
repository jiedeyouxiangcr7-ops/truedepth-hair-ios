"""Rank haircuts from measured proportions and explicit preferences."""

import json
from pathlib import Path

from trim_sync.recommend import score_hairstyle
from trim_sync.types import FaceShapeResult, Hairstyle, Preferences


CATALOG_PATH = Path(__file__).with_name("hairstyles.json")
SHAPES = {
    "oval": "鹅蛋脸", "round": "圆脸", "square": "方脸",
    "oblong": "长脸", "heart": "心形脸", "diamond": "菱形脸",
}
LENGTHS = {"short", "medium", "long"}
TEXTURES = {"straight", "wavy", "curly", "coily"}
DENSITIES = {"low", "medium", "high"}
FRINGES = {"open": "露额", "partial": "半露额", "covered": "刘海遮额"}
SIDES = {"short": "耳周渐短", "soft": "剪刀自然过渡", "keep": "保留耳侧长度"}
MAINTENANCE = {"low": "较少", "medium": "适中", "high": "较多"}
# A front scan cannot observe the back of the skull. These are optional,
# user-reported styling preferences, independent of the measured face shape.
PROFILE_REASONS = {
    "flat_back": "你选择了后脑偏平，这款能在后区保留或增加体积。",
    "wide_sides": "你选择了头侧偏宽，这款能收紧耳侧轮廓。",
    "high_crown": "你选择了头顶偏高，这款能减少向上的堆叠或增加两侧层次。",
}
HAIRLINES = {"high", "normal", "low", "receding"}
BRIEF_FIELDS = ("front", "top", "sides", "back", "styling")
SILHOUETTE_FIELDS = set("crown lift span fringe temple cheek ear jaw back nape edge texture asymmetry support".split())
TRAIT_FIELDS = ("top", "forehead", "jaw")
UNKNOWN_SHAPE = FaceShapeResult("", 0.0, "", False, {}, ())


def load_catalog():
    entries = json.loads(CATALOG_PATH.read_text(encoding="utf-8"))
    if not isinstance(entries, list) or not entries:
        raise ValueError("发型目录为空，请检查 hairstyles.json。")
    used_ids = set()
    for entry in entries:
        if not isinstance(entry, dict):
            raise ValueError("发型目录条目格式无效，请检查 hairstyles.json。")
        if (
            any(not isinstance(entry.get(key), str) or not entry[key].strip()
                for key in ("id", "name", "description", "family"))
            or entry["id"] in used_ids
            or entry.get("length") not in LENGTHS
            or entry.get("maintenance") not in MAINTENANCE
            or entry.get("fringe") not in FRINGES
            or entry.get("sides") not in SIDES
        ):
            raise ValueError("发型目录包含重复编号或无效字段，请检查 hairstyles.json。")
        used_ids.add(entry["id"])
        for key, allowed in (("face_shapes", SHAPES), ("textures", TEXTURES | {"all"}),
                             ("densities", DENSITIES)):
            values = entry.get(key)
            if (not isinstance(values, list) or not values
                    or any(not isinstance(value, str) or value not in allowed for value in values)):
                raise ValueError("发型目录的脸型、发质或发量字段无效。")
        if "profiles" in entry and (not isinstance(entry["profiles"], list) or
                any(key not in PROFILE_REASONS for key in entry["profiles"])):
            raise ValueError("发型目录的头型偏好无效。")
        if "sketch" in entry and (not isinstance(entry["sketch"], str) or not entry["sketch"].strip()):
            raise ValueError("发型目录的线稿标识无效。")
        if "hairline" in entry:
            hairlines = entry["hairline"]
            if (not isinstance(hairlines, list) or not hairlines
                    or any(not isinstance(value, str) or value not in HAIRLINES for value in hairlines)):
                raise ValueError("发型目录的发际线字段无效。")
        vector = entry.get("silhouette")
        if (not isinstance(vector, dict) or set(vector) != SILHOUETTE_FIELDS
                or any(type(v) is not int or not 0 <= v <= 10 for v in vector.values())):
            raise ValueError(f"{entry['id']} 需要完整的 14 维造型标注，每项为 0 到 10 的整数。")
        traits = entry.get("traits")
        brief = entry.get("brief")
        if (not isinstance(traits, dict) or any(type(traits.get(key)) not in (int, float)
                or not 0 <= traits[key] <= 1 for key in TRAIT_FIELDS)):
            raise ValueError("发型目录的轮廓参数应介于 0 和 1 之间。")
        if (not isinstance(brief, dict) or any(not isinstance(brief.get(key), str)
                or not brief[key].strip() for key in BRIEF_FIELDS)):
            raise ValueError("发型目录缺少剪发沟通内容。")
    return entries


def choice(inputs, field, allowed):
    value = inputs.get(field)
    return value if isinstance(value, str) and value in allowed else "any"


def clamp(value):
    return max(0.0, min(1.0, value))


def score_points(value):
    """Match offline_core's half-even rule even at a binary half-cent boundary."""
    cents = value * 100
    lower = int(cents)
    if abs(cents - lower - 0.5) < 1e-12:
        return (lower + lower % 2) / 100
    return round(cents) / 100


def geometry_weights(front_ratios, jaw_ratio):
    # Estimate how much volume or coverage could balance each measured ratio.
    if front_ratios:
        return {
            "top": (clamp((1.66 - front_ratios["length_to_width"]) / 0.46), 15),
            "forehead": (clamp((front_ratios["forehead_to_cheek"] - 0.69) / 0.40), 10),
            "jaw": (clamp((0.96 - front_ratios["jaw_to_cheek"]) / 0.36), 11),
        }
    return {"jaw": (clamp((0.96 - jaw_ratio) / 0.36), 11)}


def contour_effects(v, front):
    # Compare projected visual effects with normalized facial targets.
    height = 0.55 * v["crown"] + 0.45 * v["lift"]
    breadth = 0.45 * v["span"] + 0.55 * v["ear"]
    lower = 0.60 * v["jaw"] + 0.20 * v["cheek"] + 0.12 * v["nape"] + 0.08 * v["ear"]
    if not front:
        return {"jaw": lower}
    coverage = 0.65 * v["fringe"] + 0.25 * v["temple"] + 0.10 * v["asymmetry"]
    return {
        "top": clamp(height + 0.35 * (0.5 - breadth) - 0.15 * v["fringe"]),
        "forehead": coverage,
        "jaw": lower,
    }


def proportion_fit(delta):
    # Softer loss near a good fit, with full penalty at the opposite extreme.
    return 1 - delta * (0.35 + 0.65 * delta)


def depth_balance_score(entry, depth_features, v):
    jaw_sharpness = depth_features["jaw_sharpness"]
    cheek_prominence = depth_features["cheek_prominence"]
    forehead_slope = depth_features.get("forehead_slope")

    # Continuous blends mirror ios/offline_core.js. Thresholds only control copy.
    soft = clamp((0.50 - jaw_sharpness) / 0.24)
    sharp = clamp((jaw_sharpness - 0.50) / 0.24)
    definition = 0.50 * v["edge"] + 0.30 * (1 - v["ear"]) + 0.20 * v["texture"]
    framing = 0.55 * v["cheek"] + 0.25 * v["temple"] + 0.20 * v["ear"]
    jaw_fit = 1 - soft * (1 - definition) - sharp * (0.60 * definition + 0.40 * (1 - framing))
    cheek_fit = 0.85 + clamp((cheek_prominence - 0.50) / 0.24) * (framing - 0.85)
    score = 10 * jaw_fit + 6 * cheek_fit
    if forehead_slope is not None:
        low = clamp((0.44 - forehead_slope) / 0.28)
        high = clamp((forehead_slope - 0.44) / 0.28)
        coverage = 0.75 * v["fringe"] + 0.25 * v["temple"]
        forehead_fit = 0.85 * (1 - low - high) + low * (1 - 0.5 * coverage) + high * (0.35 + 0.65 * coverage)
        score = 8 * jaw_fit + 4 * cheek_fit + 4 * forehead_fit

    reasons = []
    considerations = []
    if jaw_sharpness >= 0.62:
        if entry["sides"] != "short":
            reasons.append("三维下颌折角较清晰，侧边适度过渡更能平衡轮廓。")
        else:
            considerations.append("三维下颌折角较清晰，耳周推得过短可能放大方硬感。")
    elif jaw_sharpness <= 0.38 and entry["sides"] == "short":
        reasons.append("三维下颌线条偏柔和，利落短侧边有助于增强立体感。")
    if cheek_prominence >= 0.62 and entry["sides"] != "short":
        reasons.append("三维颧骨立体度较高，侧边留出自然衔接更协调。")
    if forehead_slope is not None and forehead_slope >= 0.58:
        if entry["fringe"] != "open":
            reasons.append("三维额头倾角偏大，前额保留纹理或碎刘海更修饰比例。")
        else:
            considerations.append("三维额头倾角偏大，全露额造型可先请理发师确认发际线衔接。")

    return score_points(score), reasons, considerations


def adjust_targets(geometry, layout):
    """Bounded changes to existing targets, not an extra bonus for a scan."""
    def signed(x):
        return max(-1, min(1, x))

    upper, middle, lower = layout["thirds"]
    focus = signed((layout["centerY"] - 0.57) / 0.09)
    compact = signed((0.40 - layout["eyeSpread"]) / 0.09)
    margin = signed((layout["outerSpace"] - 0.20) / 0.08)
    gap = signed((layout["fiveEyes"][2] - 0.20) / 0.08)
    shifts = {
        "top": -0.11 * signed((middle - 1/3) / 0.085) - 0.07 * focus,
        "forehead": 0.20 * signed((upper - 1/3) / 0.10) + 0.05 * margin - 0.04 * gap,
        "jaw": 0.10 * signed((1/3 - lower) / 0.085) + 0.05 * signed((0.34 - layout["lipSpan"]) / 0.10),
    }
    for key, shift in shifts.items():
        target, weight = geometry[key]
        geometry[key] = (clamp(target + shift), weight)
    return clamp(0.50 + 0.24 * compact + 0.15 * margin)



def region_profile(data, front):
    """Validate individual sides and produce bounded, confidence-weighted styling signals."""
    if not front or not isinstance(data, dict) or not 96 <= front["cheek"] <= 204:
        return None
    readings, weights, tips = {}, {}, []
    for kind in ("temple", "corner"):
        temple = kind == "temple"
        lo, hi, tolerance = (-8, 14, 2.5) if temple else (-18, 34, 4)
        signals = {}
        for side in ("Left", "Right"):
            key = kind + side
            item = data.get(key)
            if not isinstance(item, dict):
                continue
            mm, samples, spread = (item.get(k) for k in ("mm", "samples", "spreadMM"))
            if (type(samples) not in (int, float) or not 3 <= samples <= 7 or int(samples) != samples
                    or type(mm) not in (int, float) or not lo <= mm <= hi
                    or type(spread) not in (int, float) or not 0 <= spread <= tolerance):
                continue
            readings[key] = dict(mm=mm, samples=samples, spreadMM=spread)
            relative = mm * 150 / front["cheek"]
            x = clamp((relative - 1) / 6 if temple else (relative - 3) / 15)
            stability = (1 - 0.30 * spread / tolerance) * (0.85 + 0.05 * min(samples - 3, 3))
            signals[side] = x * x * (3 - 2 * x) * stability
        values = list(signals.values())
        if values:
            weights[kind] = (0.55 * values[0] if len(values) == 1 else
                             0.65 * max(values) + 0.35 * min(values))
            # Give side-specific advice only on clear evidence. A missing side
            # stays unknown and never counts as evidence of asymmetry.
            if max(values) >= 0.45 and (len(values) == 1 or min(values) <= 0.18):
                side = "左" if max(signals, key=signals.get) == "Left" else "右"
                tips.append(side + ("太阳穴上方可留一点厚度，鬓角从下方渐短。" if temple else
                                    "额角可沿自然发际线修边，分缝尽量避开这里。"))
    return dict(readings=readings, weights=weights, tips=tips) if readings else None


def score_regions(weights, v, fringe, sides, breakdown, reasons, considerations):
    if weights.get("temple", 0) > 0:
        fit = 0.40 * v["temple"] + 0.22 * v["cheek"] + 0.23 * clamp(v["ear"] / 0.55) + 0.15 * (1 - v["edge"])
        breakdown["temple_balance"] = score_points((3 if sides == "short" else 6) * weights["temple"] * fit)
        if weights["temple"] >= 0.30:
            if fit >= 0.55:
                reasons.append("太阳穴附近留有层次，可柔化颧侧到前额的过渡。")
            elif fit < 0.30:
                considerations.append("太阳穴一带可少推薄一些，让侧边自然衔接。")
    if weights.get("corner", 0) > 0:
        fit = 0.72 * v["temple"] + 0.23 * v["fringe"] + 0.05 * v["asymmetry"]
        breakdown["corner_balance"] = score_points((2.5 if fringe == "open" else 5) * weights["corner"] * fit)
        if weights["corner"] >= 0.30:
            if fit >= 0.55:
                reasons.append("额角的发束可以修饰发际线的留白。")
            elif fit < 0.30:
                considerations.append("额角露出较多，修边时可保留自然发际线。")


def rank_styles(shape, front_ratios, jaw_ratio, inputs, depth_features=None, layout=None, regions=None):
    catalog = load_catalog()
    length = choice(inputs, "length", LENGTHS)
    texture = choice(inputs, "hairType", TEXTURES)
    density = choice(inputs, "density", DENSITIES)
    care = "low" if inputs.get("care") == "low" else "any"
    fringe = choice(inputs, "fringe", FRINGES)
    sides = choice(inputs, "sides", SIDES)
    preferences = Preferences(desired_length=length, texture=texture, maintenance=care)
    profile = choice(inputs, "headProfile", PROFILE_REASONS)
    geometry = geometry_weights(front_ratios, jaw_ratio)
    framing_target = adjust_targets(geometry, layout) if layout else None
    diamond = heart = 0
    if front_ratios:
        f, j = front_ratios["forehead_to_cheek"], front_ratios["jaw_to_cheek"]
        diamond = 0.25 * clamp((0.90 - max(f, j)) / 0.18)
        heart = 0.25 * clamp((f - j - 0.04) / 0.20)
    if length != "any":
        catalog = [entry for entry in catalog if entry["length"] == length]
        if not catalog:
            raise ValueError("发型目录没有所选长度的款式，请换一种长度或编辑目录。")

    candidates = []
    for entry in catalog:
        style = Hairstyle(
            name=entry["name"], description=entry["description"],
            face_shapes=tuple(entry["face_shapes"]), length=entry["length"],
            fade="none", textures=tuple(entry["textures"]),
            maintenance=entry["maintenance"], category="classic",
        )
        original = score_hairstyle(style, shape or UNKNOWN_SHAPE, preferences).breakdown
        v = {k: x / 10 for k, x in entry["silhouette"].items()}
        effects = contour_effects(v, front_ratios)
        breakdown = {}
        for key, (target, weight) in geometry.items():
            fit = proportion_fit(abs(target - effects[key]))
            # Blend instead of adding points twice for the same measurements.
            if key == "forehead":
                fit += diamond * (v["span"] - fit)
            elif key == "jaw":
                fit += heart * (v["jaw"] - fit)
            if layout and key == "forehead":
                frame = 0.65 * v["temple"] + 0.35 * v["cheek"]
                fit += 0.22 * (1 - abs(frame - framing_target) - fit)
            breakdown[key] = score_points(weight * fit)
        reasons = []
        considerations = []
        if "top" in geometry and abs(geometry["top"][0] - effects["top"]) < 0.30:
            reasons.append("顶部蓬度与脸长比例较匹配。")
        if abs(geometry["jaw"][0] - effects["jaw"]) < 0.20:
            reasons.append("下颌附近的发量分布与轮廓较匹配。")
        if depth_features is not None:
            depth_score, depth_reasons, depth_considerations = depth_balance_score(entry, depth_features, v)
            breakdown["depth_balance"] = depth_score
            reasons.extend(depth_reasons)
            considerations.extend(depth_considerations)
        if regions:
            score_regions(regions["weights"], v, fringe, sides, breakdown, reasons, considerations)
        if shape:
            if shape.scores:
                gap = max(shape.scores.values()) - max(shape.scores[k] for k in entry["face_shapes"])
                breakdown["face_shape"] = score_points(6 * clamp(1 - gap / 0.25))
            else:
                breakdown["face_shape"] = 10 if shape.label in entry["face_shapes"] else 0
        if length != "any":
            breakdown["length"] = original["length"]
        if texture != "any":
            breakdown["texture"] = 2 * original["texture"]
            if original["texture"] == 12:
                reasons.append("目录适配所选发质。")
            else:
                considerations.append("这款对所选发质的兼容性较低，可先确认自然干发是否能成形。")
        if profile != "any":
            matches_profile = profile in entry.get("profiles", ())
            relief = {
                "flat_back": v["back"],
                "wide_sides": 1 - v["ear"],
                "high_crown": 1 - 0.7 * v["crown"] - 0.3 * v["lift"],
            }[profile]
            breakdown["head_profile"] = score_points((5 if matches_profile else 0) + 4 * relief)
            if matches_profile:
                reasons.append(PROFILE_REASONS[profile])
        if density != "any":
            density_match = density in entry["densities"]
            capacity = {"low": 0.3, "medium": 0.6, "high": 1}[density]
            breakdown["density"] = score_points(12 - 6 * max(0, v["support"] - capacity)) if density_match else 2
            if density_match:
                reasons.append("目录适配所选发量。")
            else:
                considerations.append("建议先请理发师确认实际发量能否撑起这个轮廓。")
        if care != "any":
            breakdown["maintenance"] = original["maintenance"]
            if style.maintenance == "low":
                reasons.append("平时打理较省时。")
            else:
                considerations.append("这款需要多留一些造型或维护时间。")
        for key, desired, options, weight in (
            ("fringe", fringe, FRINGES, 15), ("sides", sides, SIDES, 12),
        ):
            if desired == "any":
                continue
            matched = entry[key] == desired
            breakdown[key] = weight if matched else 0
            if matched:
                reasons.append("符合你的" + options[desired] + "偏好。")
            else:
                considerations.append("这款偏向" + options[entry[key]] + "。")
        candidates.append({
            "id": entry["id"], "name": style.name, "family": entry["family"],
            "sketch": entry.get("sketch", entry["family"]), "length": style.length,
            "reason": style.description + "".join(reasons), "fit": entry.get("fit"),
            "score": score_points(sum(breakdown.values())), "breakdown": breakdown,
            "maintenance": MAINTENANCE[style.maintenance],
            "brief": {key: entry["brief"][key] for key in BRIEF_FIELDS},
            "considerations": considerations,
        })

    def tier(item):
        parts = item["breakdown"]
        return 2 * (parts.get("texture") == 4) + (parts.get("density") == 2)

    candidates.sort(key=lambda item: (tier(item), -item["score"], item["id"]))
    ordered = candidates[:3]
    # Preserve a three-way near tie instead of replacing a potential winner.
    if len(ordered) == 3 and (tier(ordered[0]) != tier(ordered[2])
                              or round((ordered[0]["score"] - ordered[2]["score"]) * 100) > 50):
        seen = {(item["family"], item["length"]) for item in ordered[:2]}
        for item in candidates[2:]:
            if tier(item) != tier(ordered[2]) or round((ordered[2]["score"] - item["score"]) * 100) > 200:
                break
            if (item["family"], item["length"]) not in seen:
                ordered[2] = item
                break
    # Preserve within-tier gaps while separating fallbacks from the UI tie window.
    offset = 0
    for index, item in enumerate(ordered):
        item["rawScore"] = item["score"]
        if index and tier(item) != tier(ordered[index - 1]):
            offset = max(0, item["rawScore"] - ordered[index - 1]["score"] + 3)
        item["score"] = score_points(item["rawScore"] - offset)
    return ordered
