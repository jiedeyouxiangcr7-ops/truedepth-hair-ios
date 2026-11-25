from dataclasses import dataclass


@dataclass(frozen=True)
class FaceMeasurements:
    length_to_width: float
    forehead_to_cheek: float
    jaw_to_cheek: float


@dataclass(frozen=True)
class DepthFeatures:
    jaw_sharpness: float
    cheek_prominence: float
    forehead_slope: float | None
    face_depth_ratio: float


@dataclass(frozen=True)
class FaceShapeResult:
    label: str
    confidence: float
    runner_up: str
    ambiguous: bool
    scores: dict[str, float]
    reasons: tuple[str, ...]


@dataclass(frozen=True)
class Preferences:
    desired_length: str = "any"
    maintenance: str = "any"
    fade: str = "any"
    texture: str = "any"
    category: str = "any"


@dataclass(frozen=True)
class Hairstyle:
    name: str
    description: str
    face_shapes: tuple[str, ...]
    length: str
    fade: str
    textures: tuple[str, ...]
    maintenance: str
    category: str


@dataclass(frozen=True)
class Recommendation:
    style: Hairstyle
    score: float
    reasons: tuple[str, ...]
    breakdown: dict[str, float]
