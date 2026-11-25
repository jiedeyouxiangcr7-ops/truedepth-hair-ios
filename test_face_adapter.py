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
        self.assertIsNotNone(scan["depthFeatures"])
        self.assertIsNone(photo["depthFeatures"])
        self.assertEqual(scan["depthFeatures"], rotated["depthFeatures"])
        self.assertEqual(scan["faceShape"], rotated["faceShape"])
        self.assertEqual(scan["recommendations"], rotated["recommendations"])
        self.assertIn("depth_balance", scan["recommendations"][0]["breakdown"])
        self.assertNotIn("depth_balance", photo["recommendations"][0]["breakdown"])
        self.assertTrue(all(isinstance(item.get("sketch"), str) and item["sketch"]
                            for item in scan["recommendations"]))

    def test_depth_features_pose_invariance_and_3d_refinement(self):
        # Arbitrary 3D rotation (Rx @ Ry @ Rz) + translation + mm scaling
        ax, ay, az = 0.43, -0.67, 0.29
        rx = np.array([[1, 0, 0], [0, math.cos(ax), -math.sin(ax)], [0, math.sin(ax), math.cos(ax)]])
        ry = np.array([[math.cos(ay), 0, math.sin(ay)], [0, 1, 0], [-math.sin(ay), 0, math.cos(ay)]])
        rz = np.array([[math.cos(az), -math.sin(az), 0], [math.sin(az), math.cos(az), 0], [0, 0, 1]])
        rot = rx @ ry @ rz
        base = analyze({"mode": "mesh", "unit": "m", "points": POINTS})
        moved = {name: ((rot @ xyz + [0.12, -0.35, 0.44]) * 1000).tolist()
                 for name, xyz in POINTS.items()}
        moved_res = analyze({"mode": "mesh", "unit": "mm", "points": moved})
        self.assertEqual(base["depthFeatures"], moved_res["depthFeatures"])
        self.assertEqual(base["faceShape"], moved_res["faceShape"])
        self.assertEqual(base["recommendations"], moved_res["recommendations"])

        # Sharp angular jaw vs soft tapered jaw
        sharp_pts = {
            **POINTS,
            "jaw_l": [0.070, -0.062, -0.018],
            "jaw_r": [-0.070, -0.062, -0.018],
            "forehead_top": [0.0, 0.108, -0.045],
        }
        soft_pts = {
            **POINTS,
            "jaw_l": [0.052, -0.052, 0.008],
            "jaw_r": [-0.052, -0.052, 0.008],
            "forehead_top": [0.0, 0.108, 0.018],
        }
        sharp = analyze({"mode": "mesh", "unit": "m", "points": sharp_pts})
        soft = analyze({"mode": "mesh", "unit": "m", "points": soft_pts})
        self.assertGreater(sharp["depthFeatures"]["jaw_sharpness"],
                           soft["depthFeatures"]["jaw_sharpness"])
        self.assertGreater(sharp["depthFeatures"]["forehead_slope"],
                           soft["depthFeatures"]["forehead_slope"])
        self.assertGreater(sharp["faceShape"]["automatic"]["scores"]["square"],
                           soft["faceShape"]["automatic"]["scores"]["square"])

        # Missing forehead_top keeps 3D depthFeatures with forehead_slope=None
        no_forehead = {k: v for k, v in POINTS.items() if not k.startswith("forehead")}
        basic_3d = analyze({"mode": "mesh", "unit": "m", "points": no_forehead})
        self.assertIsNotNone(basic_3d["depthFeatures"])
        self.assertIsNone(basic_3d["depthFeatures"]["forehead_slope"])
        self.assertIn("depth_balance", basic_3d["recommendations"][0]["breakdown"])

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
        coily = analyze({**case, "hairType": "coily", "density": "high"})
        straight = analyze({**case, "hairType": "straight", "density": "low"})
        self.assertEqual(coily["recommendations"][0]["breakdown"]["texture"], 24)
        self.assertEqual(coily["recommendations"][0]["breakdown"]["density"], 12)
        self.assertEqual(straight["recommendations"][0]["breakdown"]["texture"], 24)
        self.assertEqual(straight["recommendations"][0]["breakdown"]["density"], 12)
        self.assertNotEqual(coily["recommendations"][0]["id"],
                            straight["recommendations"][0]["id"])
        unspecified = analyze(case)["recommendations"][0]["breakdown"]
        self.assertNotIn("texture", unspecified)
        self.assertNotIn("density", unspecified)

    def test_degenerate_roof_landmark_requires_a_repick(self):
        points = {**POINTS, "forehead_top": POINTS["chin"]}
        with self.assertRaises(ValueError):
            analyze({"mode": "mesh", "unit": "m", "points": points})


if __name__ == "__main__":
    unittest.main()
