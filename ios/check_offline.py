"""Compare the portable parser and ranking with the Windows implementation."""

import argparse
import base64
import hashlib
import json
import math
import struct
import subprocess
import sys
from pathlib import Path

IOS = Path(__file__).resolve().parent
ROOT = IOS.parent
sys.path.insert(0, str(ROOT))

from app import analyze, read_ply
from test_face_adapter import LAYOUT, POINTS

NODE_RUNNER = """
const fs=require('node:fs'), crypto=require('node:crypto');
const core=require('./ios/offline_core.js');
const data=JSON.parse(fs.readFileSync(0,'utf8'));
const catalog=JSON.parse(fs.readFileSync('hairstyles.json','utf8'));
const digest=input=>{
  const source=typeof input==='string' ? fs.readFileSync(input) : Buffer.from(input.base64,'base64');
  const bytes=Buffer.from(core.parsePLY(Uint8Array.from(source).buffer));
  return {vertices:bytes.readUInt32LE(0),triangles:bytes.readUInt32LE(4),
    sha256:crypto.createHash('sha256').update(bytes).digest('hex')};
};
process.stdout.write(JSON.stringify({
  analysis:data.cases.map(input=>core.analyze(input,catalog)),
  meshes:data.meshes.map(digest),
}));
"""


def payloads(report):
    basic = {k: p for k, p in POINTS.items() if not k.startswith("forehead")}
    sharp = {
        **POINTS,
        "jaw_l": [0.070, -0.062, -0.018],
        "jaw_r": [-0.070, -0.062, -0.018],
        "forehead_top": [0.0, 0.108, -0.045],
    }
    soft = {
        **POINTS,
        "jaw_l": [0.052, -0.052, 0.008],
        "jaw_r": [-0.052, -0.052, 0.008],
        "forehead_top": [0.0, 0.108, 0.018],
    }
    scans = [
        {"mode": "mesh", "unit": "m", "points": POINTS},
        {"mode": "mesh", "unit": "m", "points": basic},
        {"mode": "mesh", "unit": "m", "points": sharp},
        {"mode": "mesh", "unit": "m", "points": soft},
        {"mode": "mesh", "unit": "cm", "points": {k: [x * 100 for x in p] for k, p in POINTS.items()}},
        {"mode": "photo", "unit": "px", "points": {k: [x * 1000, y * -1000] for k, (x, y, _) in POINTS.items()}},
    ]
    if report:
        original = json.loads(report.read_text(encoding="utf-8"))
        scans.extend({"mode": s["mode"], "unit": s["inputUnit"], "points": s["points"]}
                     for s in original["samples"])
    profiles = [
        {},
        {"length": "short", "hairType": "straight", "density": "medium",
         "care": "low", "fringe": "partial", "sides": "soft"},
        {"length": "short", "hairType": "straight", "density": "medium",
         "care": "low", "fringe": "covered", "sides": "short"},
        {"length": "long", "hairType": "curly", "density": "high"},
        {"shapeOverride": "diamond", "hairType": "coily", "care": "low"},
        *({"length": length, "hairType": texture, "density": density, "fringe": "partial"}
          for length in ("short", "medium", "long")
          for texture in ("straight", "wavy", "curly", "coily")
          for density in ("low", "medium", "high")),
        *({"headProfile": profile, "length": length, "hairType": texture}
          for profile in ("flat_back", "wide_sides", "high_crown")
          for length in ("short", "medium", "long")
          for texture in ("straight", "wavy", "curly", "coily")),
    ]
    cases = [{**scan, **profile} for scan in scans for profile in profiles]
    for scan in scans[:6]:
        for delta in ({}, {"eyeChinMM": 125}, {"band0": .25, "band2": .10, "band4": .25},
                      {"noseDrop": .49}, {"mouthDrop": .71}, {"lipSpan": .41},
                      {"browRise": .12}, {"band1": None}, {"band3": .33}, {"mouthDrop": .25}):
            for profile in (profiles[0], profiles[1], profiles[4]):
                cases.append({**scan, **profile, "layoutInput": {**LAYOUT, **delta}})
    readings = [("templeLeft", 6.5), ("templeRight", 2), ("cornerLeft", 17), ("cornerRight", -1)]
    for mask in range(16):
        areas = {key: dict(mm=value, spreadMM=1, samples=5)
                 for i, (key, value) in enumerate(readings) if mask & (1 << i)}
        for scan in scans[:6]:
            for profile in (profiles[0], profiles[1], profiles[4], {"length": "long", "fringe": "open"}):
                cases.append({**scan, **profile, "layoutInput": LAYOUT, "regionInput": areas})
    for item in (None, [], {}, 4, {"mm": True, "samples": 3, "spreadMM": 0},
                 {"mm": 5, "samples": 2, "spreadMM": 0}, {"mm": 9, "samples": 5, "spreadMM": 3}):
        cases.append({**scans[0], "regionInput": {"templeRight": item, "cornerLeft": item}})
    return cases


def small_meshes():
    header = (
        "ply\nformat {format} 1.0\nelement vertex 4\n"
        "property float x\nproperty float y\nproperty float z\nproperty uchar red\n"
        "element face 1\nproperty list uchar uint vertex_indices\nend_header\n"
    )
    rows = [(0, 0, 0, 30), (1, 0, 0, 40), (1, 1, 0, 50), (0, 1, 0, 60)]
    ascii_body = ("\n".join(" ".join(map(str, row)) for row in rows) + "\n4 0 1 2 3\n").encode()
    yield header.format(format="ascii").encode() + ascii_body
    for endian, format in (("<", "binary_little_endian"), (">", "binary_big_endian")):
        vertices = b"".join(struct.pack(endian + "3fB", *row) for row in rows)
        yield header.format(format=format).encode() + vertices + struct.pack(endian + "B4I", 4, 0, 1, 2, 3)


def compare(actual, expected, path=""):
    if isinstance(expected, (int, float)) and not isinstance(expected, bool):
        assert isinstance(actual, (int, float)) and math.isclose(actual, expected, abs_tol=1e-9), (path, actual, expected)
    elif isinstance(expected, dict):
        assert expected.keys() == actual.keys(), (path, actual.keys(), expected.keys())
        for key, value in expected.items():
            compare(actual[key], value, f"{path}.{key}")
    elif isinstance(expected, list):
        assert len(actual) == len(expected), path
        for index, value in enumerate(expected):
            compare(actual[index], value, f"{path}[{index}]")
    else:
        assert actual == expected, (path, actual, expected)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--report", type=Path)
    parser.add_argument("--ply", type=Path, action="append", default=[])
    args = parser.parse_args()
    cases = payloads(args.report)
    fixtures = list(small_meshes())
    meshes = [{"base64": base64.b64encode(item).decode()} for item in fixtures]
    meshes += [str(path.resolve()) for path in args.ply]
    process = subprocess.run(["node", "-e", NODE_RUNNER], cwd=ROOT,
                             input=json.dumps({"cases": cases, "meshes": meshes}), encoding="utf-8",
                             capture_output=True, check=True)
    run = json.loads(process.stdout)
    compare(run["analysis"], [analyze(case) for case in cases], "analysis")
    for entry, source in zip(run["meshes"], fixtures + [file.read_bytes() for file in args.ply], strict=True):
        original = read_ply(source)
        vertices, triangles = struct.unpack_from("<II", original)
        compare(entry, {"vertices": vertices, "triangles": triangles,
                        "sha256": hashlib.sha256(original).hexdigest()}, "mesh")
    print(f"Matched {len(cases)} analysis cases and {len(meshes)} PLY payloads.")


if __name__ == "__main__":
    main()
