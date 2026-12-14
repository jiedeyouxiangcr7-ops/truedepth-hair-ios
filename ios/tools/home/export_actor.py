"""Build the self-contained, Y-up RealityKit character from the Hair X web art source.

Requires Node + its installed preview dependencies, Python with numpy and usd-core.
Only the resulting USDZ is shipped. Xcode never calls this script.
"""
import argparse
import base64
import json
import os
from pathlib import Path
import subprocess
import tempfile
from zipfile import ZipFile

import numpy as np

# Keep files readable by the OS releases supported by the app.
os.environ.setdefault("USD_WRITE_NEW_USDC_FILES_AS_VERSION", "0.8.0")
from pxr import Gf, Sdf, Usd, UsdGeom, UsdShade, UsdSkel, UsdUtils, Vt

HERE = Path(__file__).resolve().parent
ACTOR = HERE.parents[1] / "App" / "HomeActor.usdz"
# sRGB, metallic, roughness. The last two materials are separate translucent meshes.
PALETTE = {
    "Ceramic": ("B6CDEC", .23, .36), "Fleece": ("97AED7", .21, .44),
    "Sole": ("CADAF4", .22, .36), "Pants": ("344562", .09, .50),
    "Collar": ("698BBD", .22, .41), "Cuff": ("607699", .22, .41),
    "Porcelain": ("E2EFFF", .21, .23), "Iris": ("224579", .19, .31),
    "Brow": ("39517F", .18, .49), "Groom": ("345C9C", .38, .39),
    "Titanium": ("9BB6DC", .84, .27), "Obsidian": ("0C1224", .48, .23),
    "Screen": ("205DC3", 0, .28), "Sensor": ("59DEFF", 0, .32),
    "Scan": ("248AFF", 0, .6), "Trace": ("59DEFF", 0, .6)
}


def material(stage, name):
    color, metal, rough = PALETTE[name]
    tint = Gf.Vec3f(*((v / 255) ** 2.2 for v in bytes.fromhex(color)))
    path = "/Hero/Looks/" + name
    mat = UsdShade.Material.Define(stage, path)
    shader = UsdShade.Shader.Define(stage, path + "/Surface")
    shader.CreateIdAttr("UsdPreviewSurface")
    types = Sdf.ValueTypeNames
    shader.CreateInput("diffuseColor", types.Color3f).Set(tint)
    shader.CreateInput("metallic", types.Float).Set(metal)
    shader.CreateInput("roughness", types.Float).Set(rough)
    if name in ("Screen", "Sensor", "Scan", "Trace"):
        shader.CreateInput("emissiveColor", types.Color3f).Set(tint * .84)
    if name in ("Scan", "Trace"):
        shader.CreateInput("opacity", types.Float).Set(.28 if name == "Scan" else .76)
    mat.CreateSurfaceOutput().ConnectToSource(shader.ConnectableAPI(), "surface")
    return mat


def matrices(values):
    # Three's column-major array already encodes USD's row-vector convention.
    return Vt.Matrix4dArray.FromNumpy(np.asarray(values, dtype="f8").reshape(-1, 4, 4))


def make_skeleton(stage, data):
    paths = []
    for name, parent in zip(data["joints"], data["parents"]):
        paths.append(paths[parent] + "/" + name if parent >= 0 else name)
    topology = UsdSkel.Topology(Vt.TokenArray(paths))
    assert topology.Validate()[0] and list(topology.GetParentIndices()) == data["parents"]
    skeleton = UsdSkel.Skeleton.Define(stage, "/Hero/Rig")
    bind = matrices(data["bind"])
    skeleton.CreateJointsAttr(paths)
    skeleton.CreateBindTransformsAttr(bind)
    skeleton.CreateRestTransformsAttr(UsdSkel.ComputeJointLocalTransforms(topology, bind))
    action = UsdSkel.Animation.Define(stage, "/Hero/ExploreAndMatch")
    action.CreateJointsAttr(paths)
    previous = None
    for frame, pose in enumerate(data["frames"]):
        local = UsdSkel.ComputeJointLocalTransforms(topology, matrices(pose))
        translations, rotations, scales = UsdSkel.DecomposeTransforms(local)
        if previous is not None:
            for i, q in enumerate(rotations):
                if Gf.Dot(previous[i], q) < 0:
                    rotations[i] = -q
        previous = rotations
        action.CreateTranslationsAttr().Set(translations, frame)
        action.CreateRotationsAttr().Set(rotations, frame)
        action.CreateScalesAttr().Set(scales, frame)
    UsdSkel.BindingAPI.Apply(skeleton.GetPrim()).CreateAnimationSourceRel().SetTargets([action.GetPath()])
    return skeleton


def make_mesh(stage, skeleton, name, chunks):
    def decode(c, field, dtype="f4"):
        return np.frombuffer(base64.b64decode(c[field]), dtype=dtype)

    def joined(field, dtype="f4"):
        return np.concatenate([decode(chunk, field, dtype) for chunk in chunks])

    positions = joined("positions").reshape(-1, 3)
    normals = joined("normals").reshape(-1, 3)
    weights = joined("weights").reshape(-1, 4)
    ids = joined("ids", "u2").astype("i4").reshape(-1, 4)
    assert np.isfinite(positions).all() and np.isfinite(normals).all()
    assert len(positions) == len(normals) == len(weights) == len(ids)
    assert np.allclose(weights.sum(1), 1, atol=.0005)
    weights /= weights.sum(1, keepdims=True)
    order = np.argsort(-weights, axis=1)
    ids = np.take_along_axis(ids, order, axis=1)
    weights = np.take_along_axis(weights, order, axis=1)
    offset, faces = 0, []
    for chunk in chunks:
        faces.append(decode(chunk, "indices", "u4") + offset)
        offset += len(decode(chunk, "positions")) // 3
    indices = np.concatenate(faces).reshape(-1, 3)
    assert indices.max() < len(positions)
    # Ignore the degenerate end caps in the original extruded phone bevel.
    a, b, c = positions[indices].transpose(1, 0, 2)
    indices = indices[np.linalg.norm(np.cross(b-a, c-a), axis=1) > 1e-13]
    mesh = UsdGeom.Mesh.Define(stage, "/Hero/" + name)
    mesh.CreateSubdivisionSchemeAttr(UsdGeom.Tokens.none)
    mesh.CreateDoubleSidedAttr(True)
    mesh.CreatePointsAttr(Vt.Vec3fArray.FromNumpy(positions))
    mesh.CreateNormalsAttr(Vt.Vec3fArray.FromNumpy(normals))
    mesh.SetNormalsInterpolation(UsdGeom.Tokens.vertex)
    mesh.CreateFaceVertexCountsAttr(Vt.IntArray(len(indices), 3))
    mesh.CreateFaceVertexIndicesAttr(Vt.IntArray.FromNumpy(indices.astype("i4").flatten()))
    mesh.CreateExtentAttr(UsdGeom.PointBased.ComputeExtent(mesh.GetPointsAttr().Get()))
    binding = UsdSkel.BindingAPI.Apply(mesh.GetPrim())
    binding.CreateSkeletonRel().SetTargets([skeleton.GetPath()])
    binding.CreateGeomBindTransformAttr(Gf.Matrix4d(1))
    binding.CreateJointIndicesPrimvar(False, 4).Set(Vt.IntArray.FromNumpy(ids.flatten()))
    binding.CreateJointWeightsPrimvar(False, 4).Set(Vt.FloatArray.FromNumpy(weights.flatten()))
    UsdShade.MaterialBindingAPI.Apply(mesh.GetPrim()).Bind(material(stage, name))


def export_actor(data, temp, destination):
    source = temp / "HomeActor.usdc"
    stage = Usd.Stage.CreateNew(str(source))
    UsdGeom.SetStageMetersPerUnit(stage, 1)
    UsdGeom.SetStageUpAxis(stage, UsdGeom.Tokens.y)
    stage.SetStartTimeCode(0)
    stage.SetEndTimeCode(len(data["frames"])-1)
    stage.SetTimeCodesPerSecond(data["fps"])
    stage.SetFramesPerSecond(data["fps"])
    root = UsdSkel.Root.Define(stage, "/Hero")
    stage.SetDefaultPrim(root.GetPrim())
    UsdGeom.Scope.Define(stage, "/Hero/Looks")
    skeleton = make_skeleton(stage, data)
    by_material = {}
    for part in data["parts"]:
        by_material.setdefault(part["name"], []).append(part)
    for name, chunks in by_material.items():
        make_mesh(stage, skeleton, name, chunks)
    root.CreateExtentAttr([(-.55, -.05, -.6), (.96, 1.95, .75)])
    stage.GetRootLayer().customLayerData = {
        "source": "Hair X. Character based on the CC0 MakeHuman mesh and skeleton."
    }
    stage.GetRootLayer().Save()
    package = temp / "HomeActor.usdz"
    if not UsdUtils.CreateNewUsdzPackage(Sdf.AssetPath(str(source)), str(package)):
        raise RuntimeError("Unable to package HomeActor")
    with ZipFile(package) as archive:
        assert archive.namelist() == ["HomeActor.usdc"] and archive.testzip() is None
    check = Usd.Stage.Open(str(package))
    rig = UsdSkel.Skeleton.Get(check, "/Hero/Rig")
    cache = UsdSkel.Cache()
    cache.Populate(UsdSkel.Root.Get(check, "/Hero"), Usd.PrimDefaultPredicate)
    skel = cache.GetSkelQuery(rig)
    display = UsdGeom.Mesh.Get(check, "/Hero/Screen")
    fan = UsdGeom.Mesh.Get(check, "/Hero/Scan")

    def deformed(mesh, transforms, time):
        points = mesh.GetPointsAttr().Get()
        skin = cache.GetSkinningQuery(mesh.GetPrim())
        if not skin.ComputeSkinnedPoints(transforms, points, time):
            raise ValueError(f"Unbound mesh {mesh.GetPath()}")
        return np.asarray(points)

    elevations = []
    for t, expected in enumerate(data["frames"]):
        transforms = np.asarray(skel.ComputeJointSkelTransforms(t))
        np.testing.assert_allclose(transforms, np.array(expected).reshape(-1, 4, 4), atol=.00055)
        skinning = skel.ComputeSkinningTransforms(t)
        phone = deformed(display, skinning, t).mean(axis=0)
        sensor, left, right = deformed(fan, skinning, t)
        # The virtual sensor stays 78.5 mm above the screen centre. A loose
        # wrist, a detached cone or residual light after the scan fails here.
        assert abs(np.linalg.norm(sensor-phone) - .0785) < .0006
        reach = np.linalg.norm((left+right)*.5 - sensor)
        seconds = t / data["fps"]
        if seconds <= 1.9 or seconds >= 3.08:
            assert reach < .0001
        if 2.25 <= seconds <= 2.82:
            assert reach > .2
        elevations.append(phone[1])
    assert max(elevations) - elevations[0] > .45
    destination.write_bytes(package.read_bytes())
    print(f"{destination} · {destination.stat().st_size:,} bytes · {len(data['frames'])} validated poses")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("preview", type=Path, help="Folder containing assets/actor.glb and src/actor.js")
    parser.add_argument("--out", type=Path, default=ACTOR)
    args = parser.parse_args()
    with tempfile.TemporaryDirectory() as directory:
        tmp = Path(directory)
        sample = tmp / "actor.json"
        subprocess.run(["node", str(HERE / "sample-actor.mjs"), str(args.preview.resolve()), str(sample)], check=True)
        export_actor(json.loads(sample.read_text(encoding="utf8")), tmp, args.out)
