"use strict";

/**
 * Hair3D: Pose-invariant TrueDepth + MakeHuman base.obj head bust fusion,
 * unified C1 anatomical cage fitting for artist-modeled hair .obj meshes,
 * and compact 16-bit mesh persistence.
 *
 * Coordinate convention (WebGL2 / MeshView):
 *   +X = subject's left (viewer's right in front view)
 *   +Y = up (crown)
 *   +Z = forward toward viewer (nose tip)
 */
const Hair3D = (() => {
  const MAX_COMPACT_VERTICES = 25000;
  const DEFAULT_CHEEK_HALF_W = 0.072;
  const BASE_POINT_KEYS = ["cheek_l", "cheek_r", "jaw_l", "jaw_r", "bridge", "chin"];

  const sculpt = typeof HairSculpt !== "undefined" ? HairSculpt : require("./style_mesh.js");
  const Assets =
    typeof Hair3DAssets !== "undefined"
      ? Hair3DAssets
      : typeof require === "function"
        ? require("./hair3d_assets.js")
        : null;

  // ---------------------------------------------------------------------------
  // Math & Deterministic PRNG Helpers
  // ---------------------------------------------------------------------------
  const clamp = (x, lo = 0, hi = 1) => (x < lo ? lo : x > hi ? hi : x);
  const lerp = (a, b, t) => a + (b - a) * t;
  const smoothstep = (e0, e1, x) => {
    const t = clamp((x - e0) / (e1 - e0 || 1e-9), 0, 1);
    return t * t * (3 - 2 * t);
  };

  function vSub(a, b) {
    return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  }
  function vAdd(a, b) {
    return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  }
  function vScale(a, s) {
    return [a[0] * s, a[1] * s, a[2] * s];
  }
  function vDot(a, b) {
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  }
  function vCross(a, b) {
    return [
      a[1] * b[2] - a[2] * b[1],
      a[2] * b[0] - a[0] * b[2],
      a[0] * b[1] - a[1] * b[0],
    ];
  }
  function vLen(a) {
    return Math.hypot(a[0], a[1], a[2]);
  }
  function vNorm(a, fallback = [0, 1, 0]) {
    const len = vLen(a);
    return len > 1e-9 ? [a[0] / len, a[1] / len, a[2] / len] : fallback.slice();
  }
  function isVec3(p) {
    return (
      Array.isArray(p) &&
      p.length === 3 &&
      Number.isFinite(p[0]) &&
      Number.isFinite(p[1]) &&
      Number.isFinite(p[2])
    );
  }

  // ---------------------------------------------------------------------------
  // 1. Compact Mesh Serialization (Base64 Uint16 Quantized — Backward Compatible)
  // ---------------------------------------------------------------------------
  function bytesToBase64(bytes) {
    const chunkSize = 0x8000;
    const chunks = [];
    for (let i = 0; i < bytes.length; i += chunkSize) {
      const sub = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
      chunks.push(String.fromCharCode.apply(null, sub));
    }
    const bin = chunks.join("");
    if (typeof btoa === "function") return btoa(bin);
    if (typeof Buffer !== "undefined") {
      return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("base64");
    }
    throw new Error("Base64 encoder unavailable.");
  }

  function base64ToBytes(b64) {
    if (typeof atob === "function") {
      const bin = atob(b64);
      const out = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
      return out;
    }
    if (typeof Buffer !== "undefined") {
      return new Uint8Array(Buffer.from(b64, "base64"));
    }
    throw new Error("Base64 decoder unavailable.");
  }

  function encodeMeshCompact(buffer) {
    if (!(buffer instanceof ArrayBuffer) || buffer.byteLength < 8) return null;
    const view = new DataView(buffer);
    const vCount = view.getUint32(0, true);
    const fCount = view.getUint32(4, true);
    if (vCount < 3 || vCount > MAX_COMPACT_VERTICES || fCount < 1) return null;
    if (buffer.byteLength !== 8 + (vCount + fCount) * 12) return null;

    const verts = new Float32Array(buffer, 8, vCount * 3);
    const tris = new Uint32Array(buffer, 8 + vCount * 12, fCount * 3);
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < verts.length; i++) {
      const val = verts[i];
      if (!Number.isFinite(val)) return null;
      const axis = i % 3;
      if (val < min[axis]) min[axis] = val;
      if (val > max[axis]) max[axis] = val;
    }
    const span = [max[0] - min[0], max[1] - min[1], max[2] - min[2]];
    const bytes = new Uint8Array((vCount + fCount) * 6);
    let byteOffset = 0;
    for (let i = 0; i < verts.length; i++) {
      const axis = i % 3;
      const s = span[axis];
      const q = s > 1e-12
        ? Math.max(0, Math.min(65535, Math.round(((verts[i] - min[axis]) / s) * 65535)))
        : 0;
      bytes[byteOffset++] = q & 0xff;
      bytes[byteOffset++] = (q >> 8) & 0xff;
    }
    for (let i = 0; i < tris.length; i++) {
      const idx = tris[i];
      if (idx >= vCount || idx >= 65535) return null;
      bytes[byteOffset++] = idx & 0xff;
      bytes[byteOffset++] = (idx >> 8) & 0xff;
    }
    return { vCount, fCount, min, max, data: bytesToBase64(bytes) };
  }

  function decodeMeshCompact(packed) {
    if (!packed || typeof packed !== "object") return null;
    const { vCount, fCount, min, max, data } = packed;
    if (
      !Number.isInteger(vCount) || vCount < 3 || vCount > MAX_COMPACT_VERTICES ||
      !Number.isInteger(fCount) || fCount < 1 ||
      !isVec3(min) || !isVec3(max) || typeof data !== "string"
    ) {
      return null;
    }
    let bytes;
    try {
      bytes = base64ToBytes(data);
    } catch {
      return null;
    }
    if (bytes.length !== (vCount + fCount) * 6) return null;
    const buffer = new ArrayBuffer(8 + (vCount + fCount) * 12);
    const view = new DataView(buffer);
    view.setUint32(0, vCount, true);
    view.setUint32(4, fCount, true);
    const verts = new Float32Array(buffer, 8, vCount * 3);
    const tris = new Uint32Array(buffer, 8 + vCount * 12, fCount * 3);
    const span = [max[0] - min[0], max[1] - min[1], max[2] - min[2]];
    let byteOffset = 0;
    for (let i = 0; i < verts.length; i++) {
      const q = bytes[byteOffset] | (bytes[byteOffset + 1] << 8);
      byteOffset += 2;
      verts[i] = min[i % 3] + (q / 65535) * span[i % 3];
    }
    for (let i = 0; i < tris.length; i++) {
      const idx = bytes[byteOffset] | (bytes[byteOffset + 1] << 8);
      byteOffset += 2;
      if (idx >= vCount) return null;
      tris[i] = idx;
    }
    return buffer;
  }

  // ---------------------------------------------------------------------------
  // 2. Pose-Invariant Anatomical Head Frame (Fixes Bug 1: No 29cm Conehead)
  // ---------------------------------------------------------------------------
  function buildHeadFrame(points, frontDimensions, depthFeatures) {
    const has3D = points && BASE_POINT_KEYS.every((k) => isVec3(points[k]));

    let frame;
    if (!has3D) {
      const cheekW = frontDimensions?.cheek > 1e-6 ? frontDimensions.cheek : 144;
      const cheekHalfW = DEFAULT_CHEEK_HALF_W;
      const fRatio = frontDimensions?.forehead > 1e-6
        ? clamp(frontDimensions.forehead / cheekW, 0.72, 1.12)
        : 0.90;
      const jRatio = frontDimensions?.jaw > 1e-6
        ? clamp(frontDimensions.jaw / cheekW, 0.65, 1.06)
        : 0.80;
      const lRatio = frontDimensions?.length > 1e-6
        ? clamp(frontDimensions.length / cheekW, 1.10, 1.65)
        : 1.38;

      const faceLen = cheekHalfW * 2 * lRatio;
      const chinY = -0.50 * faceLen;
      const bridgeY = chinY + 0.58 * faceLen;
      const jawY = chinY + 0.25 * faceLen;
      const hairlineY = chinY + faceLen;
      const foreheadSlope = depthFeatures?.forehead_slope ?? 0.42;
      const jawSharpness = depthFeatures?.jaw_sharpness ?? 0.5;
      const faceDepth = (depthFeatures?.face_depth_ratio ?? 0.28) * cheekHalfW * 2.0;

      frame = {
        has3D: false,
        mirrored: false,
        origin: [0, 0, 0],
        uX: [1, 0, 0],
        uY: [0, 1, 0],
        uZ: [0, 0, 1],
        cheekHalfW,
        foreheadHalfW: cheekHalfW * fRatio,
        jawHalfW: cheekHalfW * jRatio,
        chinY,
        bridgeY,
        hairlineY,
        jawY,
        faceLen,
        jawSharpness,
        foreheadSlope,
        faceDepth,
        cheekZ: 0,
        jawZ: -0.008,
        chinZ: 0.039,
        bridgeZ: 0.064,
        hairlineZ: 0.048,
        transformToHead: (p) => [p[0], p[1], p[2]],
        headToAnchor: (p) => [p[0], p[1] - 0.012, p[2] - 0.015],
      };
    } else {
      const across = vSub(points.cheek_l, points.cheek_r);
      const cheekW = vLen(across);
      const cheekHalfW = Math.max(1e-4, 0.5 * cheekW);
      const uX = vNorm(across, [1, 0, 0]);

      const hasForeheadTop = isVec3(points.forehead_top);
      const topRef = hasForeheadTop
        ? points.forehead_top
        : vAdd(points.bridge, vScale(vSub(points.bridge, points.chin), 0.68));
      const upRaw = vSub(topRef, points.chin);
      const upOrtho = vSub(upRaw, vScale(uX, vDot(upRaw, uX)));
      const uY = vNorm(upOrtho, [0, 1, 0]);

      let uZ = vNorm(vCross(uX, uY), [0, 0, 1]);
      const midCheek = vScale(vAdd(points.cheek_l, points.cheek_r), 0.5);
      let mirrored = false;
      if (vDot(vSub(points.bridge, midCheek), uZ) < 0) {
        uZ = vScale(uZ, -1);
        mirrored = true;
      }

      const bridgeRelY = vDot(vSub(points.bridge, midCheek), uY);
      const origin = vAdd(midCheek, vScale(uY, 0.24 * bridgeRelY));
      const transformToHead = (p) => {
        const d = vSub(p, origin);
        return [vDot(d, uX), vDot(d, uY), vDot(d, uZ)];
      };

      const jawL = transformToHead(points.jaw_l);
      const jawR = transformToHead(points.jaw_r);
      const bridge = transformToHead(points.bridge);
      const chin = transformToHead(points.chin);

      let foreheadHalfW;
      if (isVec3(points.forehead_l) && isVec3(points.forehead_r)) {
        const fhL = transformToHead(points.forehead_l);
        const fhR = transformToHead(points.forehead_r);
        foreheadHalfW = clamp(0.5 * Math.abs(fhL[0] - fhR[0]), 0.70 * cheekHalfW, 1.15 * cheekHalfW);
      } else if (frontDimensions?.forehead > 1e-6 && frontDimensions?.cheek > 1e-6) {
        foreheadHalfW = cheekHalfW * clamp(frontDimensions.forehead / frontDimensions.cheek, 0.70, 1.15);
      } else {
        foreheadHalfW = cheekHalfW * 0.90;
      }

      const jawHalfW = clamp(0.5 * Math.abs(jawL[0] - jawR[0]), 0.62 * cheekHalfW, 1.08 * cheekHalfW);
      const chinY = chin[1];
      const bridgeY = bridge[1];
      const jawY = 0.5 * (jawL[1] + jawR[1]);

      let hairlineY;
      let hairlineZ;
      if (hasForeheadTop) {
        const fhTop = transformToHead(points.forehead_top);
        hairlineY = Math.max(bridgeY + 0.35 * cheekHalfW, fhTop[1]);
        hairlineZ = fhTop[2];
      } else if (frontDimensions?.length > 1e-6 && frontDimensions?.cheek > 1e-6) {
        hairlineY = chinY + cheekHalfW * 2 * clamp(frontDimensions.length / frontDimensions.cheek, 1.05, 1.70);
        hairlineZ = bridge[2] * 0.78;
      } else {
        hairlineY = bridgeY + 0.62 * Math.max(0.4 * cheekHalfW, bridgeY - chinY);
        hairlineZ = bridge[2] * 0.78;
      }

      const faceLen = Math.max(1.8 * cheekHalfW, hairlineY - chinY);
      const jawZ = 0.5 * (jawL[2] + jawR[2]);

      let jawSharpness = depthFeatures?.jaw_sharpness;
      if (jawSharpness == null) {
        const cheekL = transformToHead(points.cheek_l);
        const cheekR = transformToHead(points.cheek_r);
        const turn = (c, j) => {
          const a = vNorm(vSub(j, c));
          const b = vNorm(vSub(chin, j));
          return Math.acos(clamp(vDot(a, b), -1, 1)) * (180 / Math.PI);
        };
        const avgTurn = 0.5 * (turn(cheekL, jawL) + turn(cheekR, jawR));
        const angleScore = clamp((avgTurn - 20) / 55);
        const jawSetback = clamp((0.05 - jawZ / cheekW) / 0.25);
        jawSharpness = clamp(0.75 * angleScore + 0.25 * jawSetback);
      }

      let foreheadSlope = depthFeatures?.forehead_slope;
      if (foreheadSlope == null) {
        const dy = Math.max(1e-5, hairlineY - bridgeY);
        const dz = bridge[2] - hairlineZ;
        const deg = Math.atan2(dz, dy) * (180 / Math.PI);
        foreheadSlope = clamp((deg + 5) / 50);
      }

      const faceDepth = Math.max(0.28 * cheekHalfW, bridge[2] - 0.5 * jawZ);

      frame = {
        has3D: true,
        mirrored,
        origin,
        uX,
        uY,
        uZ,
        cheekHalfW,
        foreheadHalfW,
        jawHalfW,
        chinY,
        bridgeY,
        hairlineY,
        jawY,
        faceLen,
        jawSharpness,
        foreheadSlope,
        faceDepth,
        cheekZ: 0,
        jawZ,
        chinZ: chin[2],
        bridgeZ: bridge[2],
        hairlineZ,
        transformToHead,
        headToAnchor: (p) => [
          origin[0] + p[0] * uX[0] + p[1] * uY[0] + p[2] * uZ[0],
          origin[1] + p[0] * uX[1] + p[1] * uY[1] + p[2] * uZ[1],
          origin[2] + p[0] * uX[2] + p[1] * uY[2] + p[2] * uZ[2],
        ],
      };
    }

    // Anatomical skull height anchored by chin-to-bridge + bizygomatic cheek width.
    // Prevents high ForeheadCapture samples (+110mm) from inflating skull into a conehead.
    const chinToBridge = Math.max(0.95 * frame.cheekHalfW, frame.bridgeY - frame.chinY);
    const skullHeight = clamp(
      0.5 * (1.94 * chinToBridge + 3.16 * frame.cheekHalfW),
      1.80 * chinToBridge,
      2.06 * chinToBridge
    );
    frame.chinToBridge = chinToBridge;
    frame.skullHeight = skullHeight;
    frame.crownY = frame.chinY + skullHeight;

    const anatHairlineY = frame.bridgeY + 0.58 * chinToBridge;
    frame.hairAnchorY = clamp(
      lerp(anatHairlineY, frame.hairlineY, 0.28),
      frame.bridgeY + 0.48 * chinToBridge,
      frame.crownY - 0.20 * skullHeight
    );
    frame.neckBaseY = frame.chinY - 0.18 * chinToBridge;
    return frame;
  }

  // ---------------------------------------------------------------------------
  // 3. Unified C1 Anatomical Cage Warp: Canonical Base Space -> User HeadFrame
  // ---------------------------------------------------------------------------
  function mapVerticalY(y, canon, frame) {
    const anchorsY = [
      canon.neckBaseY,
      canon.chinY,
      canon.jawY,
      canon.bridgeY,
      canon.trichionY,
      canon.crownY,
    ];
    const targetY = [
      frame.neckBaseY,
      frame.chinY,
      frame.jawY,
      frame.bridgeY,
      frame.hairAnchorY,
      frame.crownY,
    ];
    if (y <= anchorsY[0]) {
      const s = (targetY[1] - targetY[0]) / Math.max(1e-5, anchorsY[1] - anchorsY[0]);
      return targetY[0] + (y - anchorsY[0]) * s;
    }
    const last = anchorsY.length - 1;
    if (y >= anchorsY[last]) {
      const s = frame.skullHeight / Math.max(1e-5, canon.crownY - canon.chinY);
      return targetY[last] + (y - anchorsY[last]) * s;
    }
    for (let i = 0; i < last; i++) {
      if (y <= anchorsY[i + 1]) {
        const u = (y - anchorsY[i]) / Math.max(1e-6, anchorsY[i + 1] - anchorsY[i]);
        // Blend linear with smoothstep slightly so height segments never kink at anchors
        const us = lerp(u, u * u * (3 - 2 * u), 0.22);
        return lerp(targetY[i], targetY[i + 1], us);
      }
    }
    return targetY[last];
  }

  function makeCanonicalDeformer(frame) {
    const c = Assets.canon;
    const sJaw = frame.jawHalfW / c.jawHalfW;
    const sCheek = frame.cheekHalfW / c.cheekHalfW;
    const sFore = frame.foreheadHalfW / c.foreheadHalfW;
    const sCranium = Math.max(frame.foreheadHalfW * 1.03, frame.cheekHalfW * 0.99) / c.cranialHalfW;
    const sDepthHead = 0.5 * (frame.skullHeight / (c.crownY - c.chinY) + sCranium);

    const dzChin = frame.chinZ - c.chinZ * sDepthHead;
    const dzJaw = frame.jawZ - c.jawZ * sDepthHead;
    const dzBridge = frame.bridgeZ - c.bridgeZ * sDepthHead;
    const dzCheek = frame.cheekZ - c.cheekZ * sDepthHead;

    return function deformPoint(x, y, z) {
      const wy = mapVerticalY(y, c, frame);

      // Lateral scale varying smoothly by vertical zone + front-vs-cranial depth
      let sFront;
      if (y < c.jawY) {
        sFront = lerp(0.5 * (sJaw + 1), sJaw, smoothstep(c.neckBaseY, c.jawY, y));
      } else if (y < c.cheekY) {
        sFront = lerp(sJaw, sCheek, smoothstep(c.jawY, c.cheekY, y));
      } else {
        sFront = lerp(sCheek, sFore, smoothstep(c.cheekY, c.foreheadY, y));
      }
      const craniumBlend = smoothstep(c.earZ + 0.015, c.earZ - 0.025, z) * smoothstep(c.jawY - 0.015, c.bridgeY + 0.015, y);
      const sx = lerp(sFront, sCranium, craniumBlend);
      const wx = x * sx;

      // Smooth front Z alignment onto scanned landmarks, decaying gently behind ears into occiput
      const frontMask = smoothstep(-0.015, 0.050, z);
      let dzFront;
      if (y < c.jawY) {
        dzFront = lerp(dzJaw, dzChin, smoothstep(c.neckBaseY, c.jawY, y));
      } else if (y < c.cheekY) {
        dzFront = lerp(dzChin * 0.4 + dzJaw * 0.6, dzCheek, smoothstep(c.jawY, c.cheekY, y));
      } else if (y < c.bridgeY + 0.025) {
        dzFront = lerp(dzCheek, dzBridge, smoothstep(c.cheekY, c.bridgeY, y));
      } else {
        // Above bridge, gently relax toward anatomical forehead slope
        dzFront = dzBridge * (1 - 0.55 * smoothstep(c.bridgeY + 0.02, c.trichionY + 0.02, y));
      }
      const wz = z * sDepthHead + frontMask * dzFront;
      return [wx, wy, wz];
    };
  }

  // ---------------------------------------------------------------------------
  // 4. Mesh Helpers & Scan Perimeter Fusion
  // ---------------------------------------------------------------------------
  function computeSmoothNormals(positions, indices) {
    const nrm = new Float32Array(positions.length);
    for (let f = 0; f < indices.length; f += 3) {
      const a = indices[f] * 3;
      const b = indices[f + 1] * 3;
      const c = indices[f + 2] * 3;
      const e1x = positions[b] - positions[a];
      const e1y = positions[b + 1] - positions[a + 1];
      const e1z = positions[b + 2] - positions[a + 2];
      const e2x = positions[c] - positions[a];
      const e2y = positions[c + 1] - positions[a + 1];
      const e2z = positions[c + 2] - positions[a + 2];
      const nx = e1y * e2z - e1z * e2y;
      const ny = e1z * e2x - e1x * e2z;
      const nz = e1x * e2y - e1y * e2x;
      nrm[a] += nx; nrm[a + 1] += ny; nrm[a + 2] += nz;
      nrm[b] += nx; nrm[b + 1] += ny; nrm[b + 2] += nz;
      nrm[c] += nx; nrm[c + 1] += ny; nrm[c + 2] += nz;
    }
    for (let o = 0; o < nrm.length; o += 3) {
      const len = Math.hypot(nrm[o], nrm[o + 1], nrm[o + 2]);
      if (len > 1e-12) {
        nrm[o] /= len; nrm[o + 1] /= len; nrm[o + 2] /= len;
      } else {
        nrm[o] = 0; nrm[o + 1] = 0; nrm[o + 2] = 1;
      }
    }
    return nrm;
  }

  function weldCoincidentNormals(positions, normals) {
    const sums = new Map();
    const vCount = positions.length / 3;
    const keys = new Array(vCount);
    for (let v = 0; v < vCount; v++) {
      const o = v * 3;
      const key =
        Math.round(positions[o] * 5000) + "," +
        Math.round(positions[o + 1] * 5000) + "," +
        Math.round(positions[o + 2] * 5000);
      keys[v] = key;
      let acc = sums.get(key);
      if (!acc) {
        acc = [0, 0, 0];
        sums.set(key, acc);
      }
      acc[0] += normals[o];
      acc[1] += normals[o + 1];
      acc[2] += normals[o + 2];
    }
    for (let v = 0; v < vCount; v++) {
      const acc = sums.get(keys[v]);
      const len = Math.hypot(acc[0], acc[1], acc[2]) || 1;
      const o = v * 3;
      normals[o] = acc[0] / len;
      normals[o + 1] = acc[1] / len;
      normals[o + 2] = acc[2] / len;
    }
  }

  function computeBounds(positions) {
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < positions.length; i += 3) {
      const x = positions[i], y = positions[i + 1], z = positions[i + 2];
      if (x < min[0]) min[0] = x; if (x > max[0]) max[0] = x;
      if (y < min[1]) min[1] = y; if (y > max[1]) max[1] = y;
      if (z < min[2]) min[2] = z; if (z > max[2]) max[2] = z;
    }
    return {
      fixedCenter: [0.5 * (min[0] + max[0]), 0.5 * (min[1] + max[1]), 0.5 * (min[2] + max[2])],
      fixedSpan: Math.max(max[0] - min[0], max[1] - min[1], max[2] - min[2], 1e-6),
      min,
      max,
    };
  }

  function parseValidFaceBuffer(faceBuffer, frame) {
    if (!(faceBuffer instanceof ArrayBuffer) || faceBuffer.byteLength < 20) return null;
    const view = new DataView(faceBuffer);
    const vCount = view.getUint32(0, true);
    const fCount = view.getUint32(4, true);
    if (vCount < 3 || vCount > 50000 || fCount < 1 || faceBuffer.byteLength !== 8 + (vCount + fCount) * 12) {
      return null;
    }
    const rawVerts = new Float32Array(faceBuffer, 8, vCount * 3);
    const rawTris = new Uint32Array(faceBuffer, 8 + vCount * 12, fCount * 3);
    const scanPos = new Float32Array(vCount * 3);
    for (let v = 0; v < vCount; v++) {
      const p = frame.transformToHead([rawVerts[v * 3], rawVerts[v * 3 + 1], rawVerts[v * 3 + 2]]);
      if (!Number.isFinite(p[0]) || !Number.isFinite(p[1]) || !Number.isFinite(p[2])) return null;
      scanPos[v * 3] = p[0];
      scanPos[v * 3 + 1] = p[1];
      scanPos[v * 3 + 2] = p[2];
    }

    const scanTris = new Uint32Array(fCount * 3);
    scanTris.set(rawTris);

    let zSum = 0;
    const sampleStep = Math.max(1, Math.floor(fCount / 200));
    for (let f = 0; f < fCount; f += sampleStep) {
      const i0 = scanTris[f * 3], i1 = scanTris[f * 3 + 1], i2 = scanTris[f * 3 + 2];
      if (i0 >= vCount || i1 >= vCount || i2 >= vCount) return null;
      const a = i0 * 3, b = i1 * 3, c = i2 * 3;
      const e1x = scanPos[b] - scanPos[a], e1y = scanPos[b + 1] - scanPos[a + 1];
      const e2x = scanPos[c] - scanPos[a], e2y = scanPos[c + 1] - scanPos[a + 1];
      zSum += e1x * e2y - e1y * e2x;
    }
    if (frame.mirrored || zSum < 0) {
      for (let f = 0; f < fCount; f++) {
        const tmp = scanTris[f * 3 + 1];
        scanTris[f * 3 + 1] = scanTris[f * 3 + 2];
        scanTris[f * 3 + 2] = tmp;
      }
    }
    return { vCount, fCount, scanPos, scanTris };
  }

  function analyzeOuterBoundaryAndSmooth(scanPos, scanTris, vCount, frame) {
    const edgeCounts = new Map();
    const adj = Array.from({ length: vCount }, () => []);
    for (let i = 0; i < scanTris.length; i += 3) {
      const tri = [scanTris[i], scanTris[i + 1], scanTris[i + 2]];
      for (let e = 0; e < 3; e++) {
        const a = tri[e], b = tri[(e + 1) % 3];
        if (!adj[a].includes(b)) adj[a].push(b);
        if (!adj[b].includes(a)) adj[b].push(a);
        const key = a < b ? a * 65536 + b : b * 65536 + a;
        edgeCounts.set(key, (edgeCounts.get(key) || 0) + 1);
      }
    }

    // Collect connected components of boundary edges so eye/mouth slits are IGNORED
    const bAdj = new Map();
    const bEdges = [];
    for (const [key, count] of edgeCounts.entries()) {
      if (count !== 1) continue;
      const a = Math.floor(key / 65536);
      const b = key % 65536;
      bEdges.push([a, b]);
      if (!bAdj.has(a)) bAdj.set(a, []);
      if (!bAdj.has(b)) bAdj.set(b, []);
      bAdj.get(a).push(b);
      bAdj.get(b).push(a);
    }

    const seen = new Set();
    const outerVerts = new Uint8Array(vCount);
    const outerSegments = [];
    const minOuterSpan = 1.25 * frame.cheekHalfW;

    for (const start of bAdj.keys()) {
      if (seen.has(start)) continue;
      const comp = [];
      const stack = [start];
      seen.add(start);
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      while (stack.length) {
        const u = stack.pop();
        comp.push(u);
        const x = scanPos[u * 3], y = scanPos[u * 3 + 1];
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
        for (const nb of bAdj.get(u)) {
          if (!seen.has(nb)) {
            seen.add(nb);
            stack.push(nb);
          }
        }
      }
      if (Math.max(maxX - minX, maxY - minY) >= minOuterSpan) {
        for (const u of comp) outerVerts[u] = 1;
      }
    }

    for (const [a, b] of bEdges) {
      if (outerVerts[a] && outerVerts[b]) {
        outerSegments.push([
          scanPos[a * 3], scanPos[a * 3 + 1],
          scanPos[b * 3], scanPos[b * 3 + 1],
        ]);
      }
    }

    // Propagate geodesic edge distance inward from outer perimeter only
    const dist = new Float32Array(vCount);
    dist.fill(1e6);
    const queue = [];
    for (let v = 0; v < vCount; v++) {
      if (outerVerts[v]) {
        dist[v] = 0;
        queue.push(v);
      }
    }
    let head = 0;
    while (head < queue.length) {
      const u = queue[head++];
      const ux = scanPos[u * 3], uy = scanPos[u * 3 + 1], uz = scanPos[u * 3 + 2];
      const du = dist[u];
      if (du > 0.42 * frame.cheekHalfW) continue;
      for (const nb of adj[u]) {
        const nd = du + Math.hypot(
          scanPos[nb * 3] - ux,
          scanPos[nb * 3 + 1] - uy,
          scanPos[nb * 3 + 2] - uz
        );
        if (nd < dist[nb]) {
          dist[nb] = nd;
          queue.push(nb);
        }
      }
    }

    // Gentle Laplacian softening only on outer perimeter & upper ForeheadCapture transition
    const rimRange = 0.28 * frame.cheekHalfW;
    const temp = new Float32Array(vCount * 3);
    for (let pass = 0; pass < 3; pass++) {
      temp.set(scanPos);
      for (let v = 0; v < vCount; v++) {
        const nbs = adj[v];
        if (!nbs.length) continue;
        const y = scanPos[v * 3 + 1];
        const rimW = 1 - clamp(dist[v] / rimRange, 0, 1);
        const fhW = smoothstep(frame.bridgeY + 0.34 * frame.chinToBridge, frame.bridgeY + 0.56 * frame.chinToBridge, y);
        const w = clamp(0.45 * rimW + 0.28 * fhW, 0, 0.55);
        if (w < 0.02) continue;
        let ax = 0, ay = 0, az = 0;
        for (const nb of nbs) {
          ax += scanPos[nb * 3];
          ay += scanPos[nb * 3 + 1];
          az += scanPos[nb * 3 + 2];
        }
        const inv = 1 / nbs.length;
        temp[v * 3] = lerp(scanPos[v * 3], ax * inv, w * 0.55);
        temp[v * 3 + 1] = lerp(scanPos[v * 3 + 1], ay * inv, w * 0.45);
        temp[v * 3 + 2] = lerp(scanPos[v * 3 + 2], az * inv, w);
      }
      scanPos.set(temp);
    }

    // Recompute smoothed outerSegments after gentle Laplacian
    for (let i = 0, s = 0; i < bEdges.length; i++) {
      const [a, b] = bEdges[i];
      if (outerVerts[a] && outerVerts[b]) {
        outerSegments[s++] = [
          scanPos[a * 3], scanPos[a * 3 + 1],
          scanPos[b * 3], scanPos[b * 3 + 1],
        ];
      }
    }

    return { outerVerts, rimDist: dist, outerSegments };
  }

  function signedDistToPolygonXY(x, y, segments) {
    if (!segments.length) return -1;
    let minD2 = Infinity;
    let inside = false;
    for (let i = 0; i < segments.length; i++) {
      const [x1, y1, x2, y2] = segments[i];
      const dx = x2 - x1, dy = y2 - y1;
      const l2 = dx * dx + dy * dy;
      let t = l2 > 1e-12 ? ((x - x1) * dx + (y - y1) * dy) / l2 : 0;
      t = clamp(t, 0, 1);
      const px = x1 + t * dx, py = y1 + t * dy;
      const d2 = (x - px) * (x - px) + (y - py) * (y - py);
      if (d2 < minD2) minD2 = d2;
      if ((y1 > y) !== (y2 > y)) {
        const xInt = x1 + ((y - y1) * (x2 - x1)) / (y2 - y1);
        if (x < xInt) inside = !inside;
      }
    }
    const d = Math.sqrt(minD2);
    return inside ? d : -d;
  }

  function buildSurfaceXYGrid(positions, normals, tris, { filterFront = true, nzMin = 0.04 } = {}) {
    const fCount = tris.length / 3;
    const min = computeBounds(positions);
    const loX = min.min[0] - 0.005, hiX = min.max[0] + 0.005;
    const loY = min.min[1] - 0.005, hiY = min.max[1] + 0.005;
    const NX = 40, NY = 52;
    const spanX = Math.max(1e-5, hiX - loX);
    const spanY = Math.max(1e-5, hiY - loY);
    const buckets = Array.from({ length: NX * NY }, () => []);

    for (let f = 0; f < fCount; f++) {
      const i0 = tris[f * 3], i1 = tris[f * 3 + 1], i2 = tris[f * 3 + 2];
      if (filterFront) {
        const nzAvg = (normals[i0 * 3 + 2] + normals[i1 * 3 + 2] + normals[i2 * 3 + 2]) / 3;
        if (nzAvg < nzMin) continue;
      }
      const x0 = positions[i0 * 3], y0 = positions[i0 * 3 + 1];
      const x1 = positions[i1 * 3], y1 = positions[i1 * 3 + 1];
      const x2 = positions[i2 * 3], y2 = positions[i2 * 3 + 1];
      const gx0 = clamp(Math.floor(((Math.min(x0, x1, x2) - loX) / spanX) * NX), 0, NX - 1);
      const gx1 = clamp(Math.floor(((Math.max(x0, x1, x2) - loX) / spanX) * NX), 0, NX - 1);
      const gy0 = clamp(Math.floor(((Math.min(y0, y1, y2) - loY) / spanY) * NY), 0, NY - 1);
      const gy1 = clamp(Math.floor(((Math.max(y0, y1, y2) - loY) / spanY) * NY), 0, NY - 1);
      for (let gy = gy0; gy <= gy1; gy++) {
        for (let gx = gx0; gx <= gx1; gx++) {
          buckets[gy * NX + gx].push(f);
        }
      }
    }

    return function evalAt(x, y) {
      if (x < loX || x > hiX || y < loY || y > hiY) return null;
      const gx = clamp(Math.floor(((x - loX) / spanX) * NX), 0, NX - 1);
      const gy = clamp(Math.floor(((y - loY) / spanY) * NY), 0, NY - 1);
      const cell = buckets[gy * NX + gx];
      let bestZ = -Infinity;
      let best = null;
      for (let k = 0; k < cell.length; k++) {
        const f = cell[k];
        const i0 = tris[f * 3], i1 = tris[f * 3 + 1], i2 = tris[f * 3 + 2];
        const ax = positions[i0 * 3], ay = positions[i0 * 3 + 1];
        const bx = positions[i1 * 3], by = positions[i1 * 3 + 1];
        const cx = positions[i2 * 3], cy = positions[i2 * 3 + 1];
        const det = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
        if (Math.abs(det) < 1e-12) continue;
        const w0 = ((by - cy) * (x - cx) + (cx - bx) * (y - cy)) / det;
        const w1 = ((cy - ay) * (x - cx) + (ax - cx) * (y - cy)) / det;
        const w2 = 1 - w0 - w1;
        if (w0 < -0.04 || w1 < -0.04 || w2 < -0.04) continue;
        const z = w0 * positions[i0 * 3 + 2] + w1 * positions[i1 * 3 + 2] + w2 * positions[i2 * 3 + 2];
        if (z > bestZ) {
          bestZ = z;
          const nx = w0 * normals[i0 * 3] + w1 * normals[i1 * 3] + w2 * normals[i2 * 3];
          const ny = w0 * normals[i0 * 3 + 1] + w1 * normals[i1 * 3 + 1] + w2 * normals[i2 * 3 + 1];
          const nz = w0 * normals[i0 * 3 + 2] + w1 * normals[i1 * 3 + 2] + w2 * normals[i2 * 3 + 2];
          const nlen = Math.hypot(nx, ny, nz) || 1;
          best = { z, nx: nx / nlen, ny: ny / nlen, nz: nz / nlen };
        }
      }
      return best;
    };
  }

  // ---------------------------------------------------------------------------
  // 5. Completed Head Bust + TrueDepth Scan Fusion + Neck Geometry Probe
  // ---------------------------------------------------------------------------
  function measureNeckCrossSection(basePos, vCount, frame) {
    // Sample the actual cut edge, not the chin above it. The rear of the
    // canonical nape is substantially farther from the origin than the throat.
    let floor = Infinity;
    for (let i = 0; i < vCount; i++) floor = Math.min(floor, basePos[i * 3 + 1]);
    let width = 0, back = Infinity, front = -Infinity;
    for (let i = 0; i < vCount; i++) {
      const at = i * 3;
      if (basePos[at + 1] > floor + 0.006) continue;
      width = Math.max(width, Math.abs(basePos[at]));
      back = Math.min(back, basePos[at + 2]);
      front = Math.max(front, basePos[at + 2]);
    }
    const unit = frame.cheekHalfW;
    return {
      centerZ: (front + back) * 0.5,
      rx: clamp(width + 0.006, 0.42 * unit, 0.80 * unit),
      rz: clamp((front - back) * 0.5 + 0.007, 0.42 * unit, 1.10 * unit),
      baseY: floor - 0.016,
    };
  }

  function buildMockNeckCollar(frame, neckInfo) {
    const segs = 64;
    const hw = frame.cheekHalfW;
    const cz0 = neckInfo.centerZ;
    const rx0 = neckInfo.rx;
    const rz0 = neckInfo.rz;
    const baseY = neckInfo.baseY;

    // Profile rings: snug ribbed mock-neck sleeve -> smooth broad shoulder slope -> full upper chest
    const rings = [
      { yOff: 0.022, rx: rx0 * 0.90, rz: rz0 * 0.90, zShift: 0.0, ao: 0.58, dip: 0.002 },
      { yOff: 0.029, rx: rx0 + 0.0030, rz: rz0 + 0.0030, zShift: 0.0, ao: 0.90, dip: 0.003 },
      { yOff: 0.030, rx: rx0 + 0.0068, rz: rz0 + 0.0068, zShift: 0.0, ao: 1.00, dip: 0.003 },
      { yOff: 0.019, rx: rx0 + 0.0080, rz: rz0 + 0.0080, zShift: 0.0, ao: 0.95, dip: 0.002 },
      { yOff: 0.006, rx: rx0 + 0.0095, rz: rz0 + 0.0090, zShift: 0.001, ao: 0.92, dip: 0.001 },
      { yOff: -0.008, rx: lerp(rx0, 1.15 * hw, 0.42), rz: lerp(rz0, 0.80 * hw, 0.35), zShift: 0.003, ao: 0.96, dip: 0.0 },
      { yOff: -0.024, rx: 1.56 * hw, rz: 0.90 * hw, zShift: 0.005, ao: 0.99, dip: 0.0 },
      { yOff: -0.046, rx: 2.04 * hw, rz: 1.02 * hw, zShift: 0.006, ao: 1.00, dip: 0.0 },
      { yOff: -0.074, rx: 2.32 * hw, rz: 1.08 * hw, zShift: 0.006, ao: 0.98, dip: 0.0 },
      { yOff: -0.106, rx: 2.42 * hw, rz: 1.10 * hw, zShift: 0.005, ao: 0.92, dip: 0.0 },
      { yOff: -0.132, rx: 2.38 * hw, rz: 1.06 * hw, zShift: 0.004, ao: 0.78, dip: 0.0 },
      { yOff: -0.142, rx: 2.24 * hw, rz: 0.96 * hw, zShift: 0.004, ao: 0.60, dip: 0.0 },
    ];

    const ringCount = rings.length;
    const stride = segs + 1;
    const vCount = ringCount * stride + 1;
    const positions = new Float32Array(vCount * 3);
    const tangents = new Float32Array(vCount * 3);
    const attribs = new Float32Array(vCount * 4);
    const uvs = new Float32Array(vCount * 2);

    for (let r = 0; r < ringCount; r++) {
      const cfg = rings[r];
      const vCoord = r / (ringCount - 1);
      const shoulderFactor = smoothstep(0.0, -0.06, cfg.yOff);
      for (let s = 0; s <= segs; s++) {
        const u = s / segs;
        const theta = u * Math.PI * 2;
        const sinT = Math.sin(theta);
        const cosT = Math.cos(theta);
        const shapeX = sinT * (1.0 + 0.05 * shoulderFactor * sinT * sinT);
        const frontChest = cosT > 0 ? 1.06 : 0.94;
        const x = cfg.rx * shapeX;
        const z = cz0 + cfg.zShift + cfg.rz * cosT * (1.0 + (frontChest - 1.0) * shoulderFactor);
        const frontW = Math.max(0, cosT);
        const shoulderSlopeDrop = 0.014 * shoulderFactor * (sinT * sinT);
        const y = baseY + cfg.yOff - cfg.dip * frontW - shoulderSlopeDrop;

        const idx = r * stride + s;
        positions[idx * 3] = x;
        positions[idx * 3 + 1] = y;
        positions[idx * 3 + 2] = z;

        tangents[idx * 3] = cosT;
        tangents[idx * 3 + 1] = 0;
        tangents[idx * 3 + 2] = -sinT;

        attribs[idx * 4] = 3.0;
        attribs[idx * 4 + 1] = cfg.ao;
        attribs[idx * 4 + 2] = r <= 4 ? 1.0 : 0.35;
        attribs[idx * 4 + 3] = 0.0;

        uvs[idx * 2] = u * 6.0;
        uvs[idx * 2 + 1] = vCoord * 2.0;
      }
    }

    const capIdx = ringCount * stride;
    positions[capIdx * 3] = 0;
    positions[capIdx * 3 + 1] = baseY - 0.145;
    positions[capIdx * 3 + 2] = cz0 + 0.004;
    tangents[capIdx * 3] = 1;
    attribs[capIdx * 4] = 3.0;
    attribs[capIdx * 4 + 1] = 0.5;
    attribs[capIdx * 4 + 2] = 0.0;
    attribs[capIdx * 4 + 3] = 0.0;
    uvs[capIdx * 2] = 0.5;
    uvs[capIdx * 2 + 1] = 1.0;

    const triList = [];
    for (let r = 0; r < ringCount - 1; r++) {
      for (let s = 0; s < segs; s++) {
        const a = r * stride + s;
        const b = a + 1;
        const c = (r + 1) * stride + s;
        const d = c + 1;
        triList.push(a, c, b, b, c, d);
      }
    }
    const lastRing = (ringCount - 1) * stride;
    for (let s = 0; s < segs; s++) {
      triList.push(lastRing + s, capIdx, lastRing + s + 1);
    }

    const indices = new Uint32Array(triList);
    const normals = computeSmoothNormals(positions, indices);
    return { vCount, fCount: indices.length / 3, positions, normals, tangents, attribs, uvs, indices };
  }

  function buildCompletedHead(faceBuffer, frame, _points, { faceUVs = null } = {}) {
    if (!Assets) throw new Error("Hair3DAssets unavailable");
    const deform = makeCanonicalDeformer(frame);
    const rawHead = Assets.getHead();
    const hvCount = rawHead.vCount;
    const basePos = new Float32Array(hvCount * 3);
    for (let v = 0; v < hvCount; v++) {
      const o = v * 3;
      const p = deform(rawHead.positions[o], rawHead.positions[o + 1], rawHead.positions[o + 2]);
      basePos[o] = p[0];
      basePos[o + 1] = p[1];
      basePos[o + 2] = p[2];
    }
    const neckInfo = measureNeckCrossSection(basePos, hvCount, frame);
    const baseTris = rawHead.indices;
    const baseNormals = computeSmoothNormals(basePos, baseTris);
    weldCoincidentNormals(basePos, baseNormals);

    const parsed = faceBuffer ? parseValidFaceBuffer(faceBuffer, frame) : null;
    if (!parsed) {
      const attribs = new Float32Array(hvCount * 4);
      const uvs = new Float32Array(hvCount * 2);
      for (let v = 0; v < hvCount; v++) {
        const y = basePos[v * 3 + 1];
        const neckShade = lerp(0.90, 1.0, smoothstep(frame.neckBaseY, frame.chinY + 0.015, y));
        attribs[v * 4] = 0.0;
        attribs[v * 4 + 1] = neckShade;
        attribs[v * 4 + 2] = 0.0;
        attribs[v * 4 + 3] = 0.0;
      }
      const bounds = computeBounds(basePos);
      return {
        vCount: hvCount,
        fCount: baseTris.length / 3,
        positions: basePos,
        normals: baseNormals,
        uvs,
        attribs,
        indices: new Uint32Array(baseTris),
        fittedBasePos: basePos,
        fittedBaseNormals: baseNormals,
        hasScan: false,
        neckInfo,
        fixedCenter: bounds.fixedCenter,
        fixedSpan: bounds.fixedSpan,
      };
    }

    const { vCount: svCount, scanPos, scanTris } = parsed;
    const { rimDist, outerSegments } = analyzeOuterBoundaryAndSmooth(scanPos, scanTris, svCount, frame);
    const evalBaseAtXY = buildSurfaceXYGrid(basePos, baseNormals, baseTris, { filterFront: true, nzMin: -0.30 });

    // Pre-index front/lateral base.obj vertices for exact 3D nearest-surface fallback around mandible/chin
    const baseFrontVerts = [];
    for (let v = 0; v < hvCount; v++) {
      const o = v * 3;
      if (baseNormals[o + 2] > -0.30 && basePos[o + 1] >= frame.neckBaseY + 0.006) {
        baseFrontVerts.push(v);
      }
    }
    function nearestBaseSurface(sx, sy, sz) {
      const xyHit = evalBaseAtXY(sx, sy);
      if (xyHit) return { x: sx, y: sy, z: xyHit.z, nx: xyHit.nx, ny: xyHit.ny, nz: xyHit.nz, exactXY: true };
      let bestV = -1;
      let bestD2 = Infinity;
      for (let k = 0; k < baseFrontVerts.length; k++) {
        const v = baseFrontVerts[k];
        const o = v * 3;
        const dx = basePos[o] - sx;
        const dy = basePos[o + 1] - sy;
        const dz = basePos[o + 2] - sz;
        const d2 = dx * dx + dy * dy + 0.35 * dz * dz;
        if (d2 < bestD2) {
          bestD2 = d2;
          bestV = v;
        }
      }
      if (bestV < 0) return null;
      const o = bestV * 3;
      return {
        x: basePos[o],
        y: basePos[o + 1],
        z: basePos[o + 2],
        nx: baseNormals[o],
        ny: baseNormals[o + 1],
        nz: baseNormals[o + 2],
        exactXY: false,
      };
    }

    // 1) Feather scan outer perimeter smoothly onto deformed base.obj without XY triangle folding
    const rimBlendWidth = 0.38 * frame.cheekHalfW;
    for (let v = 0; v < svCount; v++) {
      const o = v * 3;
      const sx = scanPos[o], sy = scanPos[o + 1], sz = scanPos[o + 2];
      const wRim = smoothstep(0, rimBlendWidth, rimDist[v]);
      const fhCurve = smoothstep(
        frame.hairAnchorY - 0.16 * frame.cheekHalfW,
        frame.hairAnchorY + 0.14 * frame.cheekHalfW,
        sy
      );
      if (wRim >= 0.999 && fhCurve <= 0.01) continue;
      const baseHit = nearestBaseSurface(sx, sy, sz);
      if (!baseHit) continue;
      if (!baseHit.exactXY) {
        // Pull XY softly (max 35%) toward mandible contour to prevent crossing interior vertices
        const xyPull = 0.35 * (1 - wRim);
        scanPos[o] = lerp(sx, baseHit.x, xyPull);
        scanPos[o + 1] = lerp(sy, baseHit.y, xyPull);
      }
      const zTarget = baseHit.z + 0.0005 * (1 - wRim * fhCurve);
      const zBlend = wRim * (1 - 0.88 * fhCurve);
      scanPos[o + 2] = lerp(zTarget, sz, zBlend);
    }

    // Gentle post-snap rim relaxation pass so jaw/chin transition melts seamlessly into base.obj mandible
    const scanAdj = Array.from({ length: svCount }, () => []);
    for (let i = 0; i < scanTris.length; i += 3) {
      const a = scanTris[i], b = scanTris[i + 1], c = scanTris[i + 2];
      if (!scanAdj[a].includes(b)) scanAdj[a].push(b);
      if (!scanAdj[a].includes(c)) scanAdj[a].push(c);
      if (!scanAdj[b].includes(a)) scanAdj[b].push(a);
      if (!scanAdj[b].includes(c)) scanAdj[b].push(c);
      if (!scanAdj[c].includes(a)) scanAdj[c].push(a);
      if (!scanAdj[c].includes(b)) scanAdj[c].push(b);
    }
    const smoothedScan = new Float32Array(scanPos);
    for (let v = 0; v < svCount; v++) {
      const wRim = smoothstep(0, rimBlendWidth, rimDist[v]);
      if (wRim >= 0.98) continue;
      const nbs = scanAdj[v];
      if (!nbs.length) continue;
      let ax = 0, ay = 0, az = 0;
      for (const nb of nbs) {
        ax += scanPos[nb * 3];
        ay += scanPos[nb * 3 + 1];
        az += scanPos[nb * 3 + 2];
      }
      const inv = 1 / nbs.length;
      const w = 0.28 * (1 - wRim);
      smoothedScan[v * 3] = lerp(scanPos[v * 3], ax * inv, w);
      smoothedScan[v * 3 + 1] = lerp(scanPos[v * 3 + 1], ay * inv, w);
      smoothedScan[v * 3 + 2] = lerp(scanPos[v * 3 + 2], az * inv, w);
    }
    scanPos.set(smoothedScan);
    const scanNormals = computeSmoothNormals(scanPos, scanTris);

    // 2) Blend scan normals seamlessly to base.obj normals along outer perimeter & upper forehead
    for (let v = 0; v < svCount; v++) {
      const o = v * 3;
      const fhCurve = smoothstep(
        frame.hairAnchorY - 0.10 * frame.cheekHalfW,
        frame.hairAnchorY + 0.14 * frame.cheekHalfW,
        scanPos[o + 1]
      );
      const tNorm = smoothstep(0, 0.42 * frame.cheekHalfW, rimDist[v]) * (1 - 0.65 * fhCurve);
      if (tNorm >= 0.999) continue;
      const baseHit = nearestBaseSurface(scanPos[o], scanPos[o + 1], scanPos[o + 2]);
      if (!baseHit) continue;
      const nx = lerp(baseHit.nx, scanNormals[o], tNorm);
      const ny = lerp(baseHit.ny, scanNormals[o + 1], tNorm);
      const nz = lerp(baseHit.nz, scanNormals[o + 2], tNorm);
      const len = Math.hypot(nx, ny, nz) || 1;
      scanNormals[o] = nx / len;
      scanNormals[o + 1] = ny / len;
      scanNormals[o + 2] = nz / len;
    }

    // 3) Evaluate signed XY distance of base.obj front vertices to scan outer perimeter;
    //    tuck overlap ring strictly behind scan & cull ALL interior front-face base.obj folds (including lips/chin).
    const evalScanAtXY = buildSurfaceXYGrid(scanPos, scanNormals, scanTris, { filterFront: false });
    const fittedBasePos = new Float32Array(basePos);
    const scanSnapWeight = new Float32Array(hvCount);
    const baseSD = new Float32Array(hvCount);
    const baseFrontCull = new Uint8Array(hvCount);
    const cullThresh = 0.08 * frame.cheekHalfW;
    const frontZCutoff = frame.jawZ - 0.10 * frame.cheekHalfW;

    for (let v = 0; v < hvCount; v++) {
      const o = v * 3;
      const bx = basePos[o], by = basePos[o + 1], bz = basePos[o + 2];
      if (bz < frontZCutoff || by > frame.crownY - 0.008 || by < frame.chinY - 0.022) {
        baseSD[v] = -1;
        continue;
      }
      const sd = signedDistToPolygonXY(bx, by, outerSegments);
      baseSD[v] = sd;
      if (sd > -0.06 * frame.cheekHalfW) {
        const hit = evalScanAtXY(bx, by);
        if (hit) {
          if (sd > -0.025 * frame.cheekHalfW) {
            const wSnap = smoothstep(-0.025 * frame.cheekHalfW, 0.035 * frame.cheekHalfW, sd);
            fittedBasePos[o + 2] = lerp(bz, hit.z, wSnap);
            scanSnapWeight[v] = wSnap;
          }
          const pull = smoothstep(-0.05 * frame.cheekHalfW, 0.02 * frame.cheekHalfW, sd);
          const inset = 0.0012 + 0.0025 * smoothstep(0, cullThresh, Math.max(0, sd));
          const maxAllowedZ = hit.z - inset;
          basePos[o + 2] = Math.min(bz, lerp(bz, maxAllowedZ, pull));
        }
      }
      if (sd > cullThresh && by < frame.hairAnchorY + 0.025 * frame.cheekHalfW) {
        baseFrontCull[v] = 1;
      }
    }

    // Smooth scan-to-skull seam transition on fittedBasePos so .mhclo bindings follow forehead contours seamlessly
    const baseAdj = Array.from({ length: hvCount }, () => []);
    for (let f = 0; f < baseTris.length; f += 3) {
      const a = baseTris[f], b = baseTris[f + 1], c = baseTris[f + 2];
      if (!baseAdj[a].includes(b)) baseAdj[a].push(b);
      if (!baseAdj[a].includes(c)) baseAdj[a].push(c);
      if (!baseAdj[b].includes(a)) baseAdj[b].push(a);
      if (!baseAdj[b].includes(c)) baseAdj[b].push(c);
      if (!baseAdj[c].includes(a)) baseAdj[c].push(a);
      if (!baseAdj[c].includes(b)) baseAdj[c].push(b);
    }
    for (let pass = 0; pass < 2; pass++) {
      const nextFB = new Float32Array(fittedBasePos);
      for (let v = 0; v < hvCount; v++) {
        const sw = scanSnapWeight[v];
        if (sw <= 0.01 || sw >= 0.99) continue;
        const nbs = baseAdj[v];
        if (!nbs.length) continue;
        let ax = 0, ay = 0, az = 0;
        for (const nb of nbs) {
          ax += fittedBasePos[nb * 3];
          ay += fittedBasePos[nb * 3 + 1];
          az += fittedBasePos[nb * 3 + 2];
        }
        const inv = 1 / nbs.length;
        const o = v * 3;
        nextFB[o] = lerp(fittedBasePos[o], ax * inv, 0.35);
        nextFB[o + 1] = lerp(fittedBasePos[o + 1], ay * inv, 0.35);
        nextFB[o + 2] = lerp(fittedBasePos[o + 2], az * inv, 0.45);
      }
      fittedBasePos.set(nextFB);
    }
    const fittedBaseNormals = computeSmoothNormals(fittedBasePos, baseTris);
    weldCoincidentNormals(fittedBasePos, fittedBaseNormals);

    // Compact remaining base.obj vertices + scan vertices cleanly into unified head mesh
    const keptBaseTris = [];
    const baseVertUsed = new Uint8Array(hvCount);
    for (let f = 0; f < baseTris.length; f += 3) {
      const i0 = baseTris[f], i1 = baseTris[f + 1], i2 = baseTris[f + 2];
      if (baseFrontCull[i0] && baseFrontCull[i1] && baseFrontCull[i2]) continue;
      keptBaseTris.push(i0, i1, i2);
      baseVertUsed[i0] = 1;
      baseVertUsed[i1] = 1;
      baseVertUsed[i2] = 1;
    }

    const oldToNew = new Int32Array(hvCount).fill(-1);
    let keptBaseVCount = 0;
    for (let v = 0; v < hvCount; v++) {
      if (baseVertUsed[v]) oldToNew[v] = keptBaseVCount++;
    }

    const totalV = keptBaseVCount + svCount;
    const totalF = keptBaseTris.length / 3 + scanTris.length / 3;
    const positions = new Float32Array(totalV * 3);
    const normals = new Float32Array(totalV * 3);
    const attribs = new Float32Array(totalV * 4);
    const uvs = new Float32Array(totalV * 2);
    const indices = new Uint32Array(totalF * 3);

    for (let v = 0; v < hvCount; v++) {
      const nv = oldToNew[v];
      if (nv < 0) continue;
      const o = v * 3, no = nv * 3, a = nv * 4;
      positions[no] = basePos[o];
      positions[no + 1] = basePos[o + 1];
      positions[no + 2] = basePos[o + 2];
      normals[no] = baseNormals[o];
      normals[no + 1] = baseNormals[o + 1];
      normals[no + 2] = baseNormals[o + 2];
      const y = basePos[o + 1];
      attribs[a] = 0.0;
      attribs[a + 1] = lerp(0.90, 1.0, smoothstep(frame.neckBaseY, frame.chinY + 0.015, y));
      attribs[a + 2] = 0.0;
      attribs[a + 3] = 0.0;
    }

    positions.set(scanPos, keptBaseVCount * 3);
    normals.set(scanNormals, keptBaseVCount * 3);
    for (let v = 0; v < svCount; v++) {
      const a = (keptBaseVCount + v) * 4;
      attribs[a] = 0.0;
      attribs[a + 1] = 1.0;
      attribs[a + 2] = 0.0;
      attribs[a + 3] = 0.0;
    }

    for (let i = 0; i < keptBaseTris.length; i++) {
      indices[i] = oldToNew[keptBaseTris[i]];
    }
    const offset = keptBaseTris.length;
    for (let i = 0; i < scanTris.length; i++) {
      indices[offset + i] = scanTris[i] + keptBaseVCount;
    }

    const bounds = computeBounds(positions);
    return {
      vCount: totalV,
      fCount: totalF,
      positions,
      normals,
      uvs,
      attribs,
      indices,
      fittedBasePos,
      fittedBaseNormals,
      hasScan: true,
      neckInfo,
      fixedCenter: bounds.fixedCenter,
      fixedSpan: bounds.fixedSpan,
    };
  }

  // ---------------------------------------------------------------------------
  // 6. All 28 Men's Hairstyles Mapped to Curated Real 3D Artist Assets
  // ---------------------------------------------------------------------------
  const STYLE_ASSET_MAP = {
    low_crew: { asset: "buzz", topLoft: 0.008, sideTuck: 0.995, fadeHeight: 0.34, mirrorX: false },
    high_fade_buzz: { asset: "buzz", topLoft: 0.002, sideTuck: 0.990, fadeHeight: 0.56, mirrorX: false },
    mid_fade_crew: { asset: "buzz", topLoft: 0.012, sideTuck: 0.992, fadeHeight: 0.44, mirrorX: false },

    side_part: { asset: "short01", topLoft: 0.002, sideTuck: 0.985, fringeDrop: 0.000, mirrorX: false },
    side_part_pomade: { asset: "mhair02", topLoft: 0.006, sideTuck: 0.975, fringeDrop: -0.003, mirrorX: false },
    korean_comma_part: { asset: "short03", topLoft: 0.004, sideTuck: 0.960, fringeDrop: -0.014, mirrorX: false },

    soft_french: { asset: "short02", topLoft: 0.000, sideTuck: 0.970, fringeDrop: 0.004, mirrorX: false },
    caesar_crop: { asset: "short02", topLoft: -0.003, sideTuck: 0.960, fringeDrop: 0.000, mirrorX: true },
    micro_textured_fringe: { asset: "short02", topLoft: 0.004, sideTuck: 0.980, fringeDrop: 0.006, mirrorX: false },
    morgan_crop: { asset: "short02", topLoft: 0.008, sideTuck: 0.985, fringeDrop: 0.007, mirrorX: true },

    american_spiky: { asset: "maxwell", topLoft: 0.005, sideTuck: 0.965, fringeDrop: -0.003, mirrorX: false },
    open_textured_short: { asset: "short04", topLoft: 0.004, sideTuck: 0.980, fringeDrop: 0.000, mirrorX: false },

    textured_quiff: { asset: "maxwell", topLoft: 0.010, sideTuck: 0.960, fringeDrop: -0.004, mirrorX: true },
    vintage_pompadour: { asset: "mhair02", topLoft: 0.012, sideTuck: 0.955, fringeDrop: -0.005, mirrorX: true },
    classic_slick_back: { asset: "hair05", topLoft: 0.004, sideTuck: 0.965, fringeDrop: -0.004, mirrorX: false },
    medium_textured_quiff: { asset: "hair05", topLoft: 0.009, sideTuck: 0.980, fringeDrop: 0.000, mirrorX: true },

    korean_bracket_fringe: { asset: "curtain", topLoft: 0.002, sideTuck: 0.930, fringeDrop: -0.012, backLen: 0.86, mirrorX: false },
    retro_curtain: { asset: "curtain", topLoft: 0.000, sideTuck: 0.960, fringeDrop: -0.006, backLen: 0.95, mirrorX: true },
    retro_long_curtain: { asset: "curtain", topLoft: 0.000, sideTuck: 0.990, fringeDrop: 0.004, backLen: 1.08, mirrorX: false },
    japanese_long_layers: { asset: "hair05", topLoft: 0.003, sideTuck: 1.010, fringeDrop: 0.006, backLen: 1.45, mirrorX: true },
    long_slick_half_up: { asset: "hair05", topLoft: 0.006, sideTuck: 0.985, fringeDrop: -0.004, backLen: 1.38, mirrorX: false },

    short_curly_taper: { asset: "afro", topLoft: 0.002, sideTuck: 0.880, fringeDrop: 0.004, mirrorX: false },
    coily_drop_fade: { asset: "afro", topLoft: 0.004, sideTuck: 0.865, fringeDrop: -0.002, mirrorX: true },
    japanese_perm_short: { asset: "short02", topLoft: 0.005, sideTuck: 0.945, fringeDrop: 0.004, mirrorX: true },
    medium_natural_waves: { asset: "curly_med", topLoft: 0.003, sideTuck: 0.965, fringeDrop: 0.000, backLen: 0.92, mirrorX: true },
    mens_long_curls: { asset: "curly_med", topLoft: 0.004, sideTuck: 1.000, fringeDrop: 0.005, backLen: 1.08, mirrorX: false },

    short_wolf_mullet: { asset: "hair05", topLoft: 0.006, sideTuck: 0.945, fringeDrop: 0.000, backLen: 1.55, mirrorX: false },
    layered_wolf_cut: { asset: "hair05", topLoft: 0.008, sideTuck: 0.975, fringeDrop: 0.004, backLen: 1.80, mirrorX: true },
  };

  function resolveStyleSpec(style) {
    const id = style?.id || "";
    if (sculpt.supports(id)) return {asset: "sculpt", id};
    if (STYLE_ASSET_MAP[id]) return STYLE_ASSET_MAP[id];
    const sketch = style?.sketch || "";
    const bySketch = {
      buzz: STYLE_ASSET_MAP.low_crew,
      side_part: STYLE_ASSET_MAP.side_part,
      crop: STYLE_ASSET_MAP.soft_french,
      spiky: STYLE_ASSET_MAP.american_spiky,
      quiff: STYLE_ASSET_MAP.textured_quiff,
      slick_back: STYLE_ASSET_MAP.classic_slick_back,
      curtain: STYLE_ASSET_MAP.korean_bracket_fringe,
      curly: STYLE_ASSET_MAP.short_curly_taper,
      wolf: STYLE_ASSET_MAP.short_wolf_mullet,
      long_layers: STYLE_ASSET_MAP.japanese_long_layers,
    };
    return bySketch[sketch] || STYLE_ASSET_MAP.side_part;
  }

  function applyHairContactShadowAO(headAttribs, headPositions, hvCount, frame, spec) {
    const topBandY = frame.hairAnchorY + 0.04 * frame.cheekHalfW;
    const isFadeBuzz = spec.asset === "buzz";
    const fadeLowY = frame.bridgeY + (isFadeBuzz ? spec.fadeHeight : 0.16) * frame.chinToBridge;

    for (let v = 0; v < hvCount; v++) {
      const x = headPositions[v * 3];
      const y = headPositions[v * 3 + 1];
      const z = headPositions[v * 3 + 2];
      // Temple + nape hairline shadow AO under the hairstyle
      const underCrown = smoothstep(frame.hairAnchorY - 0.12 * frame.cheekHalfW, topBandY, y);
      const backWrap = smoothstep(0.08 * frame.cheekHalfW, -0.02 * frame.cheekHalfW, z);
      const templeShadow = underCrown * (0.14 + 0.10 * backWrap);
      headAttribs[v * 4 + 1] = clamp(headAttribs[v * 4 + 1] * (1 - templeShadow), 0.72, 1.0);

      // Subtle clipper taper stubble below hair edge for buzz & short fade styles
      if (isFadeBuzz || spec.asset === "short01" || spec.asset === "short04" || spec.asset === "maxwell") {
        const ax = Math.abs(x);
        const sideBand = smoothstep(0.55 * frame.cheekHalfW, 0.92 * frame.cheekHalfW, ax) * smoothstep(0.04 * frame.cheekHalfW, -0.01 * frame.cheekHalfW, z);
        const napeBand = smoothstep(-0.01 * frame.cheekHalfW, -0.045 * frame.cheekHalfW, z);
        const inZone = Math.max(sideBand, napeBand) * smoothstep(fadeLowY - 0.025, fadeLowY + 0.012, y) * (1 - smoothstep(frame.hairAnchorY + 0.01, frame.crownY, y));
        const density = inZone * (isFadeBuzz ? 0.78 : 0.48);
        if (density > 0.04) {
          headAttribs[v * 4] = 1.0;
          headAttribs[v * 4 + 2] = density;
        }
      }
    }
  }

  function enforceScalpClearanceSmooth(
    hairPos,
    hairIdx,
    cvCount,
    headPositions,
    headNormals,
    headIndices,
    frame,
    isBuzz
  ) {
    const cellSize = 0.010;
    const invCell = 1 / cellSize;
    const grid = new Map();
    const earRadiusW = 0.95 * frame.cheekHalfW;

    const sx = [], sy = [], sz = [], snx = [], sny = [], snz = [];
    const addSample = (px, py, pz, nx, ny, nz) => {
      if (
        Math.abs(px) > earRadiusW &&
        py >= frame.jawY - 0.015 &&
        py <= frame.bridgeY + 0.032 &&
        pz >= -0.078 &&
        pz <= -0.022
      ) {
        return;
      }
      if (py < frame.bridgeY - 0.025) return;
      const nLen = Math.hypot(nx, ny, nz) || 1;
      const idx = sx.length;
      sx.push(px); sy.push(py); sz.push(pz);
      snx.push(nx / nLen); sny.push(ny / nLen); snz.push(nz / nLen);
      const key = Math.floor(px * invCell) + "," + Math.floor(py * invCell) + "," + Math.floor(pz * invCell);
      let list = grid.get(key);
      if (!list) {
        list = [];
        grid.set(key, list);
      }
      list.push(idx);
    };

    for (let f = 0; f < headIndices.length; f += 3) {
      const a = headIndices[f] * 3, b = headIndices[f + 1] * 3, c = headIndices[f + 2] * 3;
      const x0 = headPositions[a], y0 = headPositions[a + 1], z0 = headPositions[a + 2];
      const x1 = headPositions[b], y1 = headPositions[b + 1], z1 = headPositions[b + 2];
      const x2 = headPositions[c], y2 = headPositions[c + 1], z2 = headPositions[c + 2];
      const nx0 = headNormals[a], ny0 = headNormals[a + 1], nz0 = headNormals[a + 2];
      const nx1 = headNormals[b], ny1 = headNormals[b + 1], nz1 = headNormals[b + 2];
      const nx2 = headNormals[c], ny2 = headNormals[c + 1], nz2 = headNormals[c + 2];
      addSample(x0, y0, z0, nx0, ny0, nz0);
      addSample(x1, y1, z1, nx1, ny1, nz1);
      addSample(x2, y2, z2, nx2, ny2, nz2);
      addSample(0.5 * (x0 + x1), 0.5 * (y0 + y1), 0.5 * (z0 + z1), nx0 + nx1, ny0 + ny1, nz0 + nz1);
      addSample(0.5 * (x1 + x2), 0.5 * (y1 + y2), 0.5 * (z1 + z2), nx1 + nx2, ny1 + ny2, nz1 + nz2);
      addSample(0.5 * (x2 + x0), 0.5 * (y2 + y0), 0.5 * (z2 + z0), nx2 + nx0, ny2 + ny0, nz2 + nz0);
      addSample((x0 + x1 + x2) / 3, (y0 + y1 + y2) / 3, (z0 + z1 + z2) / 3, nx0 + nx1 + nx2, ny0 + ny1 + ny2, nz0 + nz1 + nz2);
    }

    const queryNearest = (px, py, pz) => {
      const ix = Math.floor(px * invCell);
      const iy = Math.floor(py * invCell);
      const iz = Math.floor(pz * invCell);
      let bestIdx = -1;
      let bestD2 = 0.025 * 0.025;
      for (let dz = -1; dz <= 1; dz++) {
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const list = grid.get((ix + dx) + "," + (iy + dy) + "," + (iz + dz));
            if (!list) continue;
            for (let k = 0; k < list.length; k++) {
              const s = list[k];
              const ddx = px - sx[s];
              const ddy = py - sy[s];
              const ddz = pz - sz[s];
              const d2 = ddx * ddx + ddy * ddy + ddz * ddz;
              if (d2 < bestD2) {
                bestD2 = d2;
                bestIdx = s;
              }
            }
          }
        }
      }
      return bestIdx;
    };

    const disp = new Float32Array(cvCount * 3);
    const minYClamp = frame.bridgeY - 0.012;
    for (let v = 0; v < cvCount; v++) {
      const o = v * 3;
      const px = hairPos[o], py = hairPos[o + 1], pz = hairPos[o + 2];
      if (py < minYClamp) continue;
      const s = queryNearest(px, py, pz);
      if (s < 0) continue;
      const signedGap = (px - sx[s]) * snx[s] + (py - sy[s]) * sny[s] + (pz - sz[s]) * snz[s];
      const minGap = isBuzz ? 0.0010 : (pz > 0 && py > frame.bridgeY ? 0.0016 : 0.0014);
      if (signedGap < minGap) {
        const push = minGap - signedGap;
        disp[o] = push * snx[s];
        disp[o + 1] = push * sny[s];
        disp[o + 2] = push * snz[s];
      }
    }

    // 3 passes of displacement smoothing along hair connectivity
    const adj = Array.from({ length: cvCount }, () => []);
    for (let f = 0; f < hairIdx.length; f += 3) {
      const a = hairIdx[f], b = hairIdx[f + 1], c = hairIdx[f + 2];
      if (!adj[a].includes(b)) adj[a].push(b);
      if (!adj[a].includes(c)) adj[a].push(c);
      if (!adj[b].includes(a)) adj[b].push(a);
      if (!adj[b].includes(c)) adj[b].push(c);
      if (!adj[c].includes(a)) adj[c].push(a);
      if (!adj[c].includes(b)) adj[c].push(b);
    }

    for (let pass = 0; pass < 3; pass++) {
      const next = new Float32Array(disp);
      for (let v = 0; v < cvCount; v++) {
        const nbs = adj[v];
        if (!nbs.length) continue;
        let ax = 0, ay = 0, az = 0;
        for (const nb of nbs) {
          ax += disp[nb * 3];
          ay += disp[nb * 3 + 1];
          az += disp[nb * 3 + 2];
        }
        const inv = 1 / nbs.length;
        const o = v * 3;
        next[o] = 0.45 * disp[o] + 0.55 * (ax * inv);
        next[o + 1] = 0.45 * disp[o + 1] + 0.55 * (ay * inv);
        next[o + 2] = 0.45 * disp[o + 2] + 0.55 * (az * inv);
      }
      disp.set(next);
    }

    for (let i = 0; i < hairPos.length; i++) {
      hairPos[i] += disp[i];
    }

    // Final hard floor so smoothed vertex displacements never dip below 1.2mm
    const minResGap = isBuzz ? 0.0009 : 0.0012;
    for (let v = 0; v < cvCount; v++) {
      const o = v * 3;
      const px = hairPos[o], py = hairPos[o + 1], pz = hairPos[o + 2];
      if (py < minYClamp) continue;
      const s = queryNearest(px, py, pz);
      if (s < 0) continue;
      const signedGap = (px - sx[s]) * snx[s] + (py - sy[s]) * sny[s] + (pz - sz[s]) * snz[s];
      if (signedGap < minResGap) {
        const push = minResGap - signedGap;
        hairPos[o] += push * snx[s];
        hairPos[o + 1] += push * sny[s];
        hairPos[o + 2] += push * snz[s];
      }
    }
  }

  function computeScalpCover(headPositions, hvCount, hairPos, cvCount, frame) {
    const cover = new Float32Array(hvCount);
    const cellSize = 0.008;
    const invCell = 1 / cellSize;
    const grid = new Map();
    for (let v = 0; v < cvCount; v++) {
      const o = v * 3;
      const ix = Math.floor(hairPos[o] * invCell);
      const iy = Math.floor(hairPos[o + 1] * invCell);
      const iz = Math.floor(hairPos[o + 2] * invCell);
      const key = ix + "," + iy + "," + iz;
      let list = grid.get(key);
      if (!list) {
        list = [];
        grid.set(key, list);
      }
      list.push(v);
    }

    const earRadiusW = 0.95 * frame.cheekHalfW;
    for (let v = 0; v < hvCount; v++) {
      const o = v * 3;
      const x = headPositions[o], y = headPositions[o + 1], z = headPositions[o + 2];
      // Exclude outer ear pinna
      if (
        Math.abs(x) > earRadiusW &&
        y >= frame.jawY - 0.015 &&
        y <= frame.bridgeY + 0.032 &&
        z >= -0.078 &&
        z <= -0.022
      ) {
        continue;
      }
      const front = smoothstep(frame.hairAnchorY - 0.010, frame.hairAnchorY + 0.005, y);
      const backSide = smoothstep(-0.008, -0.035, z) * smoothstep(frame.jawY - 0.01, frame.jawY + 0.025, y);
      const region = Math.max(front, backSide);
      if (region <= 0.001) continue;

      const ix = Math.floor(x * invCell);
      const iy = Math.floor(y * invCell);
      const iz = Math.floor(z * invCell);
      let minD2 = Infinity;
      for (let dz = -1; dz <= 1; dz++) {
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const list = grid.get((ix + dx) + "," + (iy + dy) + "," + (iz + dz));
            if (!list) continue;
            for (let k = 0; k < list.length; k++) {
              const hv = list[k] * 3;
              const ddx = hairPos[hv] - x;
              const ddy = hairPos[hv + 1] - y;
              const ddz = hairPos[hv + 2] - z;
              const d2 = ddx * ddx + ddy * ddy + ddz * ddz;
              if (d2 < minD2) minD2 = d2;
            }
          }
        }
      }
      if (!Number.isFinite(minD2)) continue;
      const d = Math.sqrt(minD2);
      const prox = 1 - smoothstep(0.003, 0.011, d);
      cover[v] = prox * region;
    }
    return cover;
  }

  function buildHairstyleMesh(frame, style, { head, showHair = true } = {}) {
    if (!Assets) throw new Error("Hair3DAssets unavailable");
    const spec = resolveStyleSpec(style);
    const deform = makeCanonicalDeformer(frame);

    const hvCount = head.vCount;
    const headPositions = head.positions;
    const headNormals = head.normals;
    const headUVs = head.uvs || new Float32Array(hvCount * 2);
    const headTangents = new Float32Array(hvCount * 3);
    for (let v = 0; v < hvCount; v++) {
      headTangents[v * 3 + 1] = 1;
    }
    const headAttribs = new Float32Array(head.attribs);

    const headCenter = [0, frame.bridgeY + 0.16 * frame.chinToBridge, -0.38 * frame.cheekHalfW];
    const isCardHair = showHair && !["buzz", "sculpt"].includes(spec.asset);

    // Make a mutable copy of headPositions when we tuck covered upper scalp & supra-auricular temple away from wig cap
    const outHeadPositions = isCardHair ? new Float32Array(headPositions) : headPositions;
    if (isCardHair) {
      const earRadiusW = 0.98 * frame.cheekHalfW;
      for (let v = 0; v < hvCount; v++) {
        const o = v * 3;
        const x = outHeadPositions[o], y = outHeadPositions[o + 1], z = outHeadPositions[o + 2];
        // Upper crown & parietal cap
        const yCrown = smoothstep(frame.hairAnchorY - 0.004, frame.hairAnchorY + 0.022, y);
        const backMask = smoothstep(frame.bridgeZ - 0.008, frame.cheekZ - 0.015, z);
        // Supra-auricular temple & occiput above ear pinna
        const yTemple = smoothstep(frame.bridgeY + 0.012, frame.bridgeY + 0.032, y);
        const zBehindTemple = smoothstep(frame.cheekZ - 0.005, frame.cheekZ - 0.030, z);
        const notEarHelix = 1 - smoothstep(earRadiusW, earRadiusW + 0.012, Math.abs(x))
          * smoothstep(frame.jawY - 0.01, frame.jawY + 0.01, y)
          * (1 - smoothstep(frame.bridgeY + 0.022, frame.bridgeY + 0.038, y))
          * smoothstep(-0.075, -0.055, z) * (1 - smoothstep(-0.030, -0.015, z));
        const coverW = clamp(
          Math.max(yCrown * backMask, yCrown * 0.9, yTemple * zBehindTemple) * notEarHelix,
          0, 1
        );
        if (coverW > 0.01) {
          const dx = x - headCenter[0], dy = y - headCenter[1], dz = z - headCenter[2];
          const dLen = Math.hypot(dx, dy, dz) || 1;
          const tuck = -0.0010 * coverW;
          outHeadPositions[o] += (dx / dLen) * tuck;
          outHeadPositions[o + 1] += (dy / dLen) * tuck;
          outHeadPositions[o + 2] += (dz / dLen) * tuck;
        }
      }
    }

    const headOnlyCenter = [0, 0.5 * (frame.neckBaseY + frame.crownY) + 0.008, -0.22 * frame.cheekHalfW];
    let headOnlySpan = Math.max(2.65 * frame.cheekHalfW, (frame.crownY - frame.neckBaseY) * 1.18);

    const arTransform = frame.has3D
      ? { has3D: true, origin: frame.origin, uX: frame.uX, uY: frame.uY, uZ: frame.uZ }
      : { has3D: false, origin: [0, -0.012, -0.015], uX: [1, 0, 0], uY: [0, 1, 0], uZ: [0, 0, 1] };

    if (!showHair) {
      const headPosCopy = new Float32Array(outHeadPositions);
      const headNrmCopy = new Float32Array(headNormals);
      const headUVCopy = new Float32Array(headUVs);
      const headIdxCopy = new Uint32Array(head.indices);
      return {
        positions: headPosCopy,
        normals: headNrmCopy,
        tangents: headTangents,
        attribs: headAttribs,
        uvs: headUVCopy,
        indices: headIdxCopy,
        fixedCenter: headOnlyCenter,
        fixedSpan: headOnlySpan,
        hasHairAlpha: false,
        hairTexKey: null,
        parts: {
          head: {
            positions: headPosCopy,
            normals: headNrmCopy,
            uvs: headUVCopy,
            indices: headIdxCopy,
          },
          hair: null,
          arTransform,
        },
        stats: {
          vertices: hvCount,
          faces: head.fCount,
          headFaces: head.fCount,
          hairFaces: 0,
        },
      };
    }

    applyHairContactShadowAO(headAttribs, outHeadPositions, hvCount, frame, spec);

    const fitted = spec.asset === "sculpt" ? sculpt.build(spec.id, frame, head) : null;
    const asset = fitted || Assets.getHair(spec.asset);
    if (fitted) {
      // Preserve the full top and nape around the turntable and in exports.
      headOnlyCenter[1] += fitted.height * .55;
      headOnlyCenter[2] = headCenter[2];
      headOnlySpan = Math.max(headOnlySpan + fitted.height * .96, fitted.width * 1.04);
    }
    const cvCount = asset.vCount;
    const hairPos = new Float32Array(cvCount * 3);
    const hairNrm = new Float32Array(cvCount * 3);
    const hairTan = new Float32Array(cvCount * 3);
    const hairUV = new Float32Array(asset.uvs || cvCount * 2);
    const hairAtr = new Float32Array(cvCount * 4);

    if (fitted) {
      hairPos.set(fitted.positions);
      hairTan.set(fitted.tangents);
      hairAtr.set(fitted.attributes);
    }
    const signX = spec.mirrorX ? -1 : 1;
    const sideTuck = spec.sideTuck ?? 1.0;
    const topLoft = spec.topLoft ?? 0.0;
    const fringeDrop = spec.fringeDrop ?? 0.0;
    const backLen = spec.backLen ?? 1.0;

    const canonHead = Assets.getHead();
    const srcHeadPos = head.fittedBasePos || head.positions;
    const srcHeadNrm = head.fittedBaseNormals || head.normals;
    let targetPos = srcHeadPos;
    let targetNrm = srcHeadNrm;
    if (spec.mirrorX && canonHead.mirror && srcHeadPos.length === canonHead.vCount * 3) {
      targetPos = new Float32Array(canonHead.vCount * 3);
      targetNrm = new Float32Array(canonHead.vCount * 3);
      for (let v = 0; v < canonHead.vCount; v++) {
        const mv = canonHead.mirror[v] * 3;
        const o = v * 3;
        targetPos[o] = -srcHeadPos[mv];
        targetPos[o + 1] = srcHeadPos[mv + 1];
        targetPos[o + 2] = srcHeadPos[mv + 2];
        targetNrm[o] = -srcHeadNrm[mv];
        targetNrm[o + 1] = srcHeadNrm[mv + 1];
        targetNrm[o + 2] = srcHeadNrm[mv + 2];
      }
    }

    const triPerim = (posArr, a, b, c) => {
      const a0 = a * 3, b0 = b * 3, c0 = c * 3;
      return (
        Math.hypot(posArr[b0] - posArr[a0], posArr[b0 + 1] - posArr[a0 + 1], posArr[b0 + 2] - posArr[a0 + 2]) +
        Math.hypot(posArr[c0] - posArr[b0], posArr[c0 + 1] - posArr[b0 + 1], posArr[c0 + 2] - posArr[b0 + 2]) +
        Math.hypot(posArr[a0] - posArr[c0], posArr[a0 + 1] - posArr[c0 + 1], posArr[a0 + 2] - posArr[c0 + 2])
      );
    };

    const canUseMhclo = Boolean(asset.bindIdx && asset.bindW && asset.bindOff && targetPos.length >= canonHead.vCount * 3);
    const tailScaleY = frame.skullHeight / Math.max(1e-5, Assets.canon.crownY - Assets.canon.chinY);

    // Procedural locks are already in the fitted frame. Deform only artist assets.
    if (!fitted) for (let v = 0; v < cvCount; v++) {
      const o = v * 3;
      const acx = asset.positions[o];
      const acy = asset.positions[o + 1];
      const acz = asset.positions[o + 2];

      const topW = smoothstep(Assets.canon.trichionY - 0.025, Assets.canon.crownY + 0.010, acy);
      const sideW = smoothstep(0.035, 0.080, Math.abs(acx)) * (1 - topW * 0.7);
      const frontW = smoothstep(0.020, 0.070, acz) * (1 - topW * 0.5);
      const lowNapeW = Math.max(
        smoothstep(Assets.canon.jawY + 0.02, Assets.canon.neckBaseY, acy),
        smoothstep(Assets.canon.cheekY, Assets.canon.jawY - 0.01, acy) * smoothstep(0.0, -0.055, acz)
      );

      let wp;
      if (canUseMhclo) {
        const bi = v * 3;
        const wi = v * 2;
        const b0 = asset.bindIdx[bi], b1 = asset.bindIdx[bi + 1], b2 = asset.bindIdx[bi + 2];
        const w0 = asset.bindW[wi], w1 = asset.bindW[wi + 1];
        const w2 = Math.max(0.0, 1.0 - w0 - w1);
        const i0 = b0 * 3, i1 = b1 * 3, i2 = b2 * 3;

        const bx = w0 * targetPos[i0] + w1 * targetPos[i1] + w2 * targetPos[i2];
        const by = w0 * targetPos[i0 + 1] + w1 * targetPos[i1 + 1] + w2 * targetPos[i2 + 1];
        const bz = w0 * targetPos[i0 + 2] + w1 * targetPos[i1 + 2] + w2 * targetPos[i2 + 2];

        const sScale = clamp(
          triPerim(targetPos, b0, b1, b2) / Math.max(1e-5, triPerim(canonHead.positions, b0, b1, b2)),
          0.80,
          1.25
        );

        let nx = w0 * targetNrm[i0] + w1 * targetNrm[i1] + w2 * targetNrm[i2];
        let ny = w0 * targetNrm[i0 + 1] + w1 * targetNrm[i1 + 1] + w2 * targetNrm[i2 + 1];
        let nz = w0 * targetNrm[i0 + 2] + w1 * targetNrm[i1 + 2] + w2 * targetNrm[i2 + 2];
        const nL = Math.hypot(nx, ny, nz) || 1;
        nx /= nL; ny /= nL; nz /= nL;

        const rx = Math.abs(ny) < 0.92 ? 0.0 : 1.0;
        const ry = Math.abs(ny) < 0.92 ? 1.0 : 0.0;
        let tx = ry * nz - 0.0 * ny;
        let ty = 0.0 * nx - rx * nz;
        let tz = rx * ny - ry * nx;
        const tL = Math.hypot(tx, ty, tz) || 1;
        tx /= tL; ty /= tL; tz /= tL;

        const bbx = ny * tz - nz * ty;
        const bby = nz * tx - nx * tz;
        const bbz = nx * ty - ny * tx;

        const dt = asset.bindOff[o] * sScale;
        const db = asset.bindOff[o + 1] * sScale;
        const dn = asset.bindOff[o + 2] * sScale;

        let wx = bx + dt * tx + db * bbx + dn * nx;
        let wy = by + dt * ty + db * bby + dn * ny;
        const wz = bz + dt * tz + db * bbz + dn * nz;

        wx *= lerp(1.0, sideTuck, sideW);
        wy += (topLoft * topW - fringeDrop * frontW - (backLen - 1.0) * 0.040 * lowNapeW) * tailScaleY;
        wp = [wx * signX, wy, wz];
      } else {
        let cx = acx * signX;
        let cy = acy;
        cx = cx * lerp(1.0, sideTuck, sideW);
        cy += topLoft * topW - fringeDrop * frontW - (backLen - 1.0) * 0.040 * lowNapeW;
        wp = deform(cx, cy, acz);
      }

      hairPos[o] = wp[0];
      hairPos[o + 1] = wp[1];
      hairPos[o + 2] = wp[2];

      const nx = asset.normals[o] * signX;
      const ny = asset.normals[o + 1];
      const nz = asset.normals[o + 2];
      const nLen = Math.hypot(nx, ny, nz) || 1;
      hairNrm[o] = nx / nLen;
      hairNrm[o + 1] = ny / nLen;
      hairNrm[o + 2] = nz / nLen;

      if (asset.tangents) {
        const tx = asset.tangents[o] * signX;
        const ty = asset.tangents[o + 1];
        const tz = asset.tangents[o + 2];
        const tLen = Math.hypot(tx, ty, tz) || 1;
        hairTan[o] = tx / tLen;
        hairTan[o + 1] = ty / tLen;
        hairTan[o + 2] = tz / tLen;
      } else {
        hairTan[o + 1] = -1;
      }

      const a = v * 4;
      const aoCrown = lerp(0.84, 1.0, smoothstep(Assets.canon.jawY, Assets.canon.crownY, acy));
      hairAtr[a] = 2.0; // UV hair material
      hairAtr[a + 1] = aoCrown;
      hairAtr[a + 2] = topW;
      hairAtr[a + 3] = 0.5;
    }

    const rawIdx = asset.indices;
    const fCountHair = rawIdx.length / 3;
    const hairIdx = new Uint32Array(rawIdx.length);
    if (spec.mirrorX) {
      // Flip triangle winding when mirroring X so gl_FrontFacing stays outward consistent
      for (let f = 0; f < fCountHair; f++) {
        hairIdx[f * 3] = rawIdx[f * 3];
        hairIdx[f * 3 + 1] = rawIdx[f * 3 + 2];
        hairIdx[f * 3 + 2] = rawIdx[f * 3 + 1];
      }
    } else {
      hairIdx.set(rawIdx);
    }

    // Nearest-scalp minimum clearance (>=1.4mm) + 3-pass Laplacian displacement smoothing
    if (!fitted) enforceScalpClearanceSmooth(
      hairPos,
      hairIdx,
      cvCount,
      outHeadPositions,
      headNormals,
      head.indices,
      frame,
      spec.asset === "buzz"
    );

    const scalpCover = fitted || spec.asset === "buzz"
      ? new Float32Array(hvCount)
      : computeScalpCover(outHeadPositions, hvCount, hairPos, cvCount, frame);
    for (let v = 0; v < hvCount; v++) {
      headAttribs[v * 4 + 3] = scalpCover[v];
    }

    // Recompute smooth vertex normals on deformed hair triangles so deformed card curves match exactly
    const recomputedHairNormals = computeSmoothNormals(hairPos, hairIdx);
    hairNrm.set(recomputedHairNormals);

    // Merge head + hair buffers
    const totalV = hvCount + cvCount;
    const positions = new Float32Array(totalV * 3);
    const normals = new Float32Array(totalV * 3);
    const tangents = new Float32Array(totalV * 3);
    const attribs = new Float32Array(totalV * 4);
    const uvs = new Float32Array(totalV * 2);
    const indices = new Uint32Array(head.indices.length + hairIdx.length);

    const hairVOff = hvCount;
    positions.set(outHeadPositions, 0);
    positions.set(hairPos, hairVOff * 3);
    normals.set(headNormals, 0);
    normals.set(hairNrm, hairVOff * 3);
    tangents.set(headTangents, 0);
    tangents.set(hairTan, hairVOff * 3);
    attribs.set(headAttribs, 0);
    attribs.set(hairAtr, hairVOff * 4);
    uvs.set(headUVs, 0);
    uvs.set(hairUV, hairVOff * 2);

    indices.set(head.indices, 0);
    const hairIdxOff = head.indices.length;
    for (let i = 0; i < hairIdx.length; i++) {
      indices[hairIdxOff + i] = hairIdx[i] + hairVOff;
    }

    return {
      positions,
      normals,
      tangents,
      attribs,
      uvs,
      indices,
      fixedCenter: headOnlyCenter,
      fixedSpan: headOnlySpan,
      domeCenter: headCenter,
      hasHairAlpha: Boolean(asset.hasAlpha),
      hairTexKey: asset.tex,
      parts: {
        head: {
          positions: new Float32Array(outHeadPositions),
          normals: new Float32Array(headNormals),
          uvs: new Float32Array(headUVs),
          indices: new Uint32Array(head.indices),
          scalpCover,
        },
        hair: {
          positions: hairPos,
          normals: hairNrm,
          uvs: hairUV,
          indices: hairIdx,
          hasAlpha: Boolean(asset.hasAlpha),
          texKey: asset.tex,
          // Native renderers do not run the WebGL material. Pass the fitted
          // strand metadata locally for baking at the export boundary.
          ...(fitted ? {strandAttributes: hairAtr} : {}),
        },
        arTransform,
      },
      stats: {
        vertices: totalV,
        faces: indices.length / 3,
        headFaces: head.fCount,
        hairFaces: fCountHair,
      },
    };
  }

  // ---------------------------------------------------------------------------
  // 7. Unified Scene Builder
  // ---------------------------------------------------------------------------
  function buildScene({
    faceBuffer = null,
    points = null,
    frontDimensions = null,
    depthFeatures = null,
    style = null,
    showHair = true,
    faceUVs = null,
    studioPortrait = false,
  } = {}) {
    const frame = buildHeadFrame(points, frontDimensions, depthFeatures);
    const head = buildCompletedHead(faceBuffer, frame, points, { faceUVs });
    const scene = buildHairstyleMesh(frame, style, {head, showHair});
    if (!studioPortrait || !head.neckInfo) return scene;

    // Draw the existing mock-neck in the fitting room only. Keep scene.parts
    // untouched: the face mesh, occlusion head and USDZ stay independent of it.
    const knit = buildMockNeckCollar(frame, head.neckInfo);
    const offset = scene.positions.length / 3;
    for (const key of ["positions", "normals", "tangents", "attribs", "uvs"]) {
      const combined = new Float32Array(scene[key].length + knit[key].length);
      combined.set(scene[key]);
      combined.set(knit[key], scene[key].length);
      scene[key] = combined;
    }
    const indices = new Uint32Array(scene.indices.length + knit.indices.length);
    indices.set(scene.indices);
    for (let i = 0; i < knit.indices.length; i++) {
      indices[scene.indices.length + i] = knit.indices[i] + offset;
    }
    scene.indices = indices;
    scene.stats = {...scene.stats, vertices: scene.positions.length / 3,
      faces: indices.length / 3, collarFaces: knit.fCount};
    scene.fixedCenter[1] -= 0.012;
    return scene;
  }

  return {
    encodeMeshCompact,
    decodeMeshCompact,
    buildHeadFrame,
    buildCompletedHead,
    buildHairstyleMesh,
    buildScene,
  };
})();

if (typeof module !== "undefined" && module.exports) {
  module.exports = Hair3D;
}
