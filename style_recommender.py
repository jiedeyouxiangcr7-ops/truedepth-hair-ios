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
BRIEF_FIELDS = ("front", "top", "sides", "back", "styling")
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


def geometry_weights(front_ratios, jaw_ratio):
    # Estimate how much volume or coverage could balance each measured ratio.
    if front_ratios:
        return {
            "top": (clamp((1.66 - front_ratios["length_to_width"]) / 0.46), 15),
            "forehead": (clamp((front_ratios["forehead_to_cheek"] - 0.69) / 0.40), 10),
            "jaw": (clamp((0.96 - front_ratios["jaw_to_cheek"]) / 0.36), 11),
        }
    return {"jaw": (clamp((0.96 - jaw_ratio) / 0.36), 11)}


def rank_styles(shape, front_ratios, jaw_ratio, inputs):
    catalog = load_catalog()
    length = choice(inputs, "length", LENGTHS)
    texture = choice(inputs, "hairType", TEXTURES)
    density = choice(inputs, "density", DENSITIES)
    care = "low" if inputs.get("care") == "low" else "any"
    fringe = choice(inputs, "fringe", FRINGES)
    sides = choice(inputs, "sides", SIDES)
    preferences = Preferences(desired_length=length, texture=texture, maintenance=care)
    geometry = geometry_weights(front_ratios, jaw_ratio)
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
        breakdown = {
            key: round(weight * (1 - abs(target - entry["traits"][key])), 2)
            for key, (target, weight) in geometry.items()
        }
        reasons = []
        considerations = []
        if "top" in geometry and abs(geometry["top"][0] - entry["traits"]["top"]) < 0.30:
            reasons.append("顶部蓬度与脸长比例较匹配。")
        if abs(geometry["jaw"][0] - entry["traits"]["jaw"]) < 0.20:
            reasons.append("下颌附近的发量分布与轮廓较匹配。")
        if shape:
            breakdown["face_shape"] = round((original["face_shape"] - 8) / 3, 2)
        if length != "any":
            breakdown["length"] = original["length"]
        if texture != "any":
            breakdown["texture"] = 2 * original["texture"]
            if original["texture"] == 12:
                reasons.append("目录适配所选发质。")
            else:
                considerations.append("这款对所选发质的兼容性较低，可先确认自然干发是否能成形。")
        if density != "any":
            density_match = density in entry["densities"]
            breakdown["density"] = 12 if density_match else 2
            if density_match:
                reasons.append("目录适配所选发量。")
            else:
                considerations.append("建议先请理发师确认实际发量能否撑起这个轮廓。")
        if care != "any":
            breakdown["maintenance"] = original["maintenance"]
            if style.maintenance == "low":
                reasons.append("平时打理较省时。")
            else:
                considerations.append("这款需要额外吹整时间。")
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
            "id": entry["id"], "name": style.name, "family": entry["family"], "length": style.length,
            "reason": style.description + "".join(reasons),
            "score": round(sum(breakdown.values()), 2), "breakdown": breakdown,
            "maintenance": MAINTENANCE[style.maintenance],
            "brief": {key: entry["brief"][key] for key in BRIEF_FIELDS},
            "considerations": considerations,
        })

    candidates.sort(key=lambda item: (-item["score"], item["id"]))
    selected, reserve = [], []
    families = set()
    for candidate in candidates:
        family = (candidate["family"], candidate["length"])
        if family in families:
            reserve.append(candidate)
        else:
            selected.append(candidate)
            families.add(family)
    return (selected + reserve)[:3]
