"""Compile curated MakeHuman head bust, buzz shell, hair meshes, and textures into ios/hair3d_assets.js."""

import base64
import json
import struct
from pathlib import Path

import numpy as np

IOS = Path(__file__).resolve().parent
SRC = IOS / "assets_src"
OUT = IOS / "hair3d_assets.js"

# Canonical centering origin in MakeHuman decimeters -> converted to meters (* 0.1)
ORIGIN_DM = np.array([0.0, 7.1793, 0.8429], dtype=np.float64)

CANON = {
    "chinY": round((6.1555 - ORIGIN_DM[1]) * 0.1, 6),
    "chinZ": round((1.2306 - ORIGIN_DM[2]) * 0.1, 6),
    "jawY": round((6.7219 - ORIGIN_DM[1]) * 0.1, 6),
    "jawHalfW": 0.06364,
    "jawZ": round((0.7674 - ORIGIN_DM[2]) * 0.1, 6),
    "cheekY": 0.0,
    "cheekHalfW": 0.06963,
    "cheekZ": 0.0,
    "bridgeY": round((7.2837 - ORIGIN_DM[1]) * 0.1, 6),
    "bridgeZ": round((1.4905 - ORIGIN_DM[2]) * 0.1, 6),
    "foreheadY": round((7.7849 - ORIGIN_DM[1]) * 0.1, 6),
    "foreheadHalfW": 0.07222,
    "foreheadZ": round((0.7886 - ORIGIN_DM[2]) * 0.1, 6),
    "trichionY": round((7.9300 - ORIGIN_DM[1]) * 0.1, 6),
    "crownY": round((8.4913 - ORIGIN_DM[1]) * 0.1, 6),
    "neckBaseY": round((5.9516 - ORIGIN_DM[1]) * 0.1, 6),
    "cranialHalfW": 0.07521,
    "earZ": round((0.3754 - ORIGIN_DM[2]) * 0.1, 6),
    "domeCenter": [0.0, round((7.42 - ORIGIN_DM[1]) * 0.1, 6), round((0.48 - ORIGIN_DM[2]) * 0.1, 6)],
}


def compute_vertex_normals(pos: np.ndarray, tris: np.ndarray) -> np.ndarray:
    nrm = np.zeros_like(pos, dtype=np.float64)
    p0 = pos[tris[:, 0]]
    p1 = pos[tris[:, 1]]
    p2 = pos[tris[:, 2]]
    fn = np.cross(p1 - p0, p2 - p0)
    for k in range(3):
        np.add.at(nrm, tris[:, k], fn)
    lens = np.linalg.norm(nrm, axis=1, keepdims=True)
    safe = lens[:, 0] > 1e-12
    nrm[safe] /= lens[safe]
    nrm[~safe] = [0.0, 0.0, 1.0]
    return nrm


def compute_hair_tangents(pos: np.ndarray, uv: np.ndarray, tris: np.ndarray, nrm: np.ndarray) -> np.ndarray:
    """Compute per-vertex hair flow tangent along +V (root->tip) via UV triangle Jacobian."""
    tan = np.zeros_like(pos, dtype=np.float64)
    p0 = pos[tris[:, 0]]
    e1 = pos[tris[:, 1]] - p0
    e2 = pos[tris[:, 2]] - p0
    uv0 = uv[tris[:, 0]]
    duv1 = uv[tris[:, 1]] - uv0
    duv2 = uv[tris[:, 2]] - uv0
    det = duv1[:, 0] * duv2[:, 1] - duv2[:, 0] * duv1[:, 1]
    valid = np.abs(det) > 1e-9
    # dP/dV = (-du2 * e1 + du1 * e2) / det  (length-weighted by |det| avoids div/0 jitter)
    sign = np.where(det >= 0.0, 1.0, -1.0)[:, None]
    bv = (-duv2[:, 0:1] * e1 + duv1[:, 0:1] * e2) * sign
    bv[~valid] = [0.0, -1.0, 0.0]
    for k in range(3):
        np.add.at(tan, tris[:, k], bv)
    # Gram-Schmidt orthogonalize against vertex normal
    proj = np.sum(tan * nrm, axis=1, keepdims=True) * nrm
    tan = tan - proj
    lens = np.linalg.norm(tan, axis=1, keepdims=True)
    bad = lens[:, 0] <= 1e-10
    if bad.any():
        # Fallback along vertical head tangent
        ref = np.tile(np.array([0.0, -1.0, 0.0]), (len(pos), 1))
        alt = np.tile(np.array([1.0, 0.0, 0.0]), (len(pos), 1))
        use_alt = np.abs(np.sum(ref * nrm, axis=1)) > 0.9
        ref[use_alt] = alt[use_alt]
        fb = ref - np.sum(ref * nrm, axis=1, keepdims=True) * nrm
        fb /= np.maximum(np.linalg.norm(fb, axis=1, keepdims=True), 1e-9)
        tan[bad] = fb[bad]
        lens = np.linalg.norm(tan, axis=1, keepdims=True)
    tan /= np.maximum(lens, 1e-9)
    return tan


def pack_u16_vec(arr: np.ndarray, bounds_min: np.ndarray, bounds_span: np.ndarray) -> str:
    norm = np.clip((arr - bounds_min) / np.maximum(bounds_span, 1e-9), 0.0, 1.0)
    q = np.rint(norm * 65535.0).astype("<u2")
    return base64.b64encode(q.tobytes()).decode("ascii")


def pack_i8_vec(arr: np.ndarray) -> str:
    q = np.clip(np.rint(arr * 127.0), -127, 127).astype("i1")
    return base64.b64encode(q.tobytes()).decode("ascii")


def pack_indices(tris: np.ndarray) -> str:
    assert tris.max() < 65535
    return base64.b64encode(tris.astype("<u2").tobytes()).decode("ascii")


def encode_mesh_payload(pos_dm: np.ndarray, tris: np.ndarray, uv: np.ndarray | None = None, compute_tangents: bool = False) -> dict:
    pos_m = (pos_dm - ORIGIN_DM) * 0.1
    nrm = compute_vertex_normals(pos_m, tris)
    pmin = pos_m.min(axis=0)
    pspan = np.maximum(pos_m.max(axis=0) - pmin, 1e-6)
    payload = {
        "vCount": int(len(pos_m)),
        "tCount": int(len(tris)),
        "min": [round(float(x), 6) for x in pmin],
        "span": [round(float(x), 6) for x in pspan],
        "pos": pack_u16_vec(pos_m, pmin, pspan),
        "nrm": pack_i8_vec(nrm),
        "idx": pack_indices(tris),
    }
    if uv is not None:
        umin = uv.min(axis=0)
        uspan = np.maximum(uv.max(axis=0) - umin, 1e-6)
        payload["uvMin"] = [round(float(x), 6) for x in umin]
        payload["uvSpan"] = [round(float(x), 6) for x in uspan]
        payload["uv"] = pack_u16_vec(uv, umin, uspan)
    if compute_tangents and uv is not None:
        tan = compute_hair_tangents(pos_m, uv, tris, nrm)
        payload["tan"] = pack_i8_vec(tan)
    return payload


def build():
    meta = json.loads((SRC / "meta.json").read_text(encoding="utf-8"))
    hb = np.load(SRC / "head_and_buzz.npz")

    head_payload = encode_mesh_payload(hb["head_pos"].astype(np.float64), hb["head_tris"].astype(np.int32))
    buzz_payload = encode_mesh_payload(
        hb["buzz_pos"].astype(np.float64),
        hb["buzz_tris"].astype(np.int32),
        uv=hb["buzz_uv"].astype(np.float64),
        compute_tangents=True,
    )
    buzz_payload["tex"] = "buzz"
    buzz_payload["hasAlpha"] = False
    buzz_payload["license"] = meta["buzz"]["license"]

    textures = {
        "buzz": "data:image/png;base64," + base64.b64encode((SRC / "tex_buzz.png").read_bytes()).decode("ascii")
    }
    hair_meshes = {"buzz": buzz_payload}

    for key, info in meta["assets"].items():
        d = np.load(SRC / f"hair_{key}.npz")
        mesh_payload = encode_mesh_payload(
            d["pos"].astype(np.float64),
            d["tris"].astype(np.int32),
            uv=d["uv"].astype(np.float64),
            compute_tangents=True,
        )
        mesh_payload["tex"] = key
        mesh_payload["hasAlpha"] = bool(info["hasAlpha"])
        mesh_payload["license"] = info["license"]
        hair_meshes[key] = mesh_payload
        textures[key] = "data:image/png;base64," + base64.b64encode((SRC / f"tex_{key}.png").read_bytes()).decode("ascii")

    bundle = {
        "canon": CANON,
        "head": head_payload,
        "textures": textures,
        "hairs": hair_meshes,
    }
    bundle_json = json.dumps(bundle, ensure_ascii=True, separators=(",", ":")).replace("<", r"\u003c")

    js = f'''"use strict";

/**
 * Hair3DAssets: Quantized CC0 / CC-BY MakeHuman head bust, hair meshes,
 * and normalized strand luminance/alpha textures.
 * Generated by ios/build_assets_3d.py — do not edit by hand.
 */
const Hair3DAssets = (() => {{
  const BUNDLE = {bundle_json};

  function b64ToBytes(b64) {{
    if (typeof atob === "function") {{
      const bin = atob(b64);
      const out = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
      return out;
    }}
    return new Uint8Array(Buffer.from(b64, "base64"));
  }}

  function decodeVecU16(b64, dims, minArr, spanArr) {{
    const bytes = b64ToBytes(b64);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const n = bytes.byteLength / (2 * dims);
    const out = new Float32Array(n * dims);
    const inv = 1 / 65535;
    for (let i = 0; i < n; i++) {{
      for (let d = 0; d < dims; d++) {{
        const q = view.getUint16((i * dims + d) * 2, true);
        out[i * dims + d] = minArr[d] + q * inv * spanArr[d];
      }}
    }}
    return out;
  }}

  function decodeVecI8(b64, len) {{
    const bytes = b64ToBytes(b64);
    const view = new Int8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const out = new Float32Array(len);
    const inv = 1 / 127;
    for (let i = 0; i < len; i++) out[i] = view[i] * inv;
    return out;
  }}

  function decodeIdxU16(b64) {{
    const bytes = b64ToBytes(b64);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const count = bytes.byteLength / 2;
    const out = new Uint32Array(count);
    for (let i = 0; i < count; i++) out[i] = view.getUint16(i * 2, true);
    return out;
  }}

  const cache = new Map();

  function unpackMesh(key, raw) {{
    if (cache.has(key)) return cache.get(key);
    const vCount = raw.vCount;
    const positions = decodeVecU16(raw.pos, 3, raw.min, raw.span);
    const normals = decodeVecI8(raw.nrm, vCount * 3);
    const indices = decodeIdxU16(raw.idx);
    const tangents = raw.tan ? decodeVecI8(raw.tan, vCount * 3) : null;
    const uvs = raw.uv ? decodeVecU16(raw.uv, 2, raw.uvMin, raw.uvSpan) : null;
    const decoded = {{
      vCount,
      tCount: raw.tCount,
      positions,
      normals,
      tangents,
      uvs,
      indices,
      tex: raw.tex || null,
      hasAlpha: Boolean(raw.hasAlpha),
    }};
    cache.set(key, decoded);
    return decoded;
  }}

  function getHead() {{
    return unpackMesh("__head__", BUNDLE.head);
  }}

  function getHair(key) {{
    const raw = BUNDLE.hairs[key] || BUNDLE.hairs.short01;
    return unpackMesh("hair:" + (BUNDLE.hairs[key] ? key : "short01"), raw);
  }}

  return {{
    canon: BUNDLE.canon,
    textures: BUNDLE.textures,
    getHead,
    getHair,
    hairKeys: Object.keys(BUNDLE.hairs),
  }};
}})();

if (typeof module !== "undefined" && module.exports) {{
  module.exports = Hair3DAssets;
}}
'''
    if "</script" in js.lower():
        raise RuntimeError("Generated JS contains forbidden closing script tag")
    OUT.write_text(js, encoding="utf-8", newline="\n")
    print(f"Wrote {OUT} ({OUT.stat().st_size / 1024:.1f} KB)")


if __name__ == "__main__":
    build()
