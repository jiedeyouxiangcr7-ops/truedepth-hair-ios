import math
import unittest

import numpy as np

from app import analyze


POINTS = {
    "cheek_l": [0.075, 0.0, 0.0],
    "cheek_r": [-0.075, 0.0, 0.0],
    "jaw_l": [0.064, -0.060, 0.025],
    "jaw_r": [-0.064, -0.060, -0.025],
    "bridge": [0.0, 0.028, 0.018],
    "chin": [0.0, -0.098, 0.0],
    "forehead_l": [0.064, 0.064, 0.01],
    "forehead_r": [-0.064, 0.064, -0.01],
    "forehead_top": [0.0, 0.108, 0.0],
}


class FaceAdapterTests(unittest.TestCase):
    def test_scan_projection_matches_frontal_2d_and_is_pose_invariant(self):
        scan = analyze({"mode": "mesh", "unit": "m", "points": POINTS})
        self.assertAlmostEqual(scan["frontDimensions"]["jaw"], 128)
        self.assertGreater(scan["dimensions"]["jaw"], 128)
        foto = {name: [x * 1500 + 400, -y * 1500 + 500]
                for name, (x, y, _) in POINTS.items()}
        photo = analyze({"mode": "photo", "unit": "px", "points": foto})

        angle = 0.71
        cos, sin = math.cos(angle), math.sin(angle)
        rotation = np.array([[cos, 0, sin], [0, 1, 0], [-sin, 0, cos]])
        transformed = {name: ((rotation @ xyz + [0.8, -0.4, 0.5]) * 100).tolist()
                       for name, xyz in POINTS.items()}
        rotated = analyze({"mode": "mesh", "unit": "cm", "points": transformed})
        for match in (photo, rotated):
            for feature, value in scan["frontRatios"].items():
                self.assertAlmostEqual(value, match["frontRatios"][feature])
            self.assertEqual(scan["faceShape"], match["faceShape"])
            self.assertEqual(scan["recommendations"], match["recommendations"])

    def test_missing_forehead_falls_back_and_manual_override_uses_trimsync(self):
        points = {k: v for k, v in POINTS.items()
                  if not k.startswith("forehead")}
        payload = {"mode": "mesh", "unit": "m", "points": points}
        self.assertEqual(analyze(payload)["engine"], "basic")
        auto = analyze({**payload, "points": POINTS})
        manual = analyze({**payload, "shapeOverride": "diamond", "length": "medium"})
        self.assertEqual(auto["faceShape"]["source"], "geometry")
        self.assertEqual(manual["engine"], "trimsync")
        self.assertEqual(manual["faceShape"]["label"], "diamond")
        self.assertEqual(manual["faceShape"]["source"], "manual")
        self.assertIsNone(manual["frontRatios"])
        self.assertEqual(manual["recommendations"][0]["breakdown"]["length"], 18.0)

    def test_preferences_change_the_style_without_changing_face_shape(self):
        case = {"mode": "mesh", "unit": "m", "points": POINTS, "length": "short",
                "hairType": "straight", "density": "medium", "care": "low"}
        side_part = analyze({**case, "fringe": "partial", "sides": "soft"})
        fringe = analyze({**case, "fringe": "covered", "sides": "short"})
        self.assertEqual(side_part["faceShape"], fringe["faceShape"])
        self.assertEqual(side_part["recommendations"][0]["id"], "side_part")
        self.assertEqual(fringe["recommendations"][0]["id"], "soft_french")
        self.assertEqual(set(fringe["recommendations"][0]["brief"]),
                         {"front", "top", "sides", "back", "styling"})
        self.assertTrue(all(item["length"] == "short" for item in fringe["recommendations"]))

    def test_texture_and_density_affect_long_hair_ranking(self):
        case = {"mode": "mesh", "unit": "m", "points": POINTS, "length": "long"}
        curly = analyze({**case, "hairType": "curly", "density": "high"})
        straight = analyze({**case, "hairType": "straight", "density": "low"})
        self.assertEqual(curly["recommendations"][0]["id"], "long_curl")
        self.assertEqual(straight["recommendations"][0]["id"], "long_straight")
        unspecified = analyze(case)["recommendations"][0]["breakdown"]
        self.assertNotIn("texture", unspecified)
        self.assertNotIn("density", unspecified)

    def test_degenerate_roof_landmark_requires_a_repick(self):
        points = {**POINTS, "forehead_top": POINTS["chin"]}
        with self.assertRaises(ValueError):
            analyze({"mode": "mesh", "unit": "m", "points": points})


if __name__ == "__main__":
    unittest.main()
