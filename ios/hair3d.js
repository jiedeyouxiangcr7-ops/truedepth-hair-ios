"use strict";

/**
 * Hair3D: Pose-invariant 3D head completion, sculpted ears/neck,
 * compact mesh serialization, and 4-layer procedural men's hairstyles.
 *
 * Coordinate convention (WebGL2 / MeshView):
 *   +X = subject's left (viewer's right in front view)
 *   +Y = up (crown)
 *   +Z = forward toward viewer (nose tip)
 *   All triangles are counter-clockwise (CCW) when viewed from outside.
 */
const Hair3D = (() => {
  const MAX_COMPACT_VERTICES = 25000;
  const DEFAULT_CHEEK_HALF_W = 0.073;
  const BASE_POINT_KEYS = ["cheek_l", "cheek_r", "jaw_l", "jaw_r", "bridge", "chin"];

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

  function hashString(str) {
    let h = 2166136261 >>> 0;
    const s = String(str || "default");
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  function mulberry32(seed) {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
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
  // 1. Compact Mesh Serialization (Base64 Uint16 Quantized)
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
    const expectedBytes = 8 + (vCount + fCount) * 12;
    if (buffer.byteLength !== expectedBytes) return null;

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

    const span = [
      max[0] - min[0],
      max[1] - min[1],
      max[2] - min[2],
    ];
    const totalBytes = (vCount + fCount) * 6;
    const bytes = new Uint8Array(totalBytes);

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

    return {
      vCount,
      fCount,
      min,
      max,
      data: bytesToBase64(bytes),
    };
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
    const span = [
      max[0] - min[0],
      max[1] - min[1],
      max[2] - min[2],
    ];

    let byteOffset = 0;
    for (let i = 0; i < verts.length; i++) {
      const q = bytes[byteOffset] | (bytes[byteOffset + 1] << 8);
      byteOffset += 2;
      const axis = i % 3;
      verts[i] = min[axis] + (q / 65535) * span[axis];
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
  // 2. Pose-Invariant Head Frame
  // ---------------------------------------------------------------------------
  function buildHeadFrame(points, frontDimensions, depthFeatures) {
    const has3D = points && BASE_POINT_KEYS.every((k) => isVec3(points[k]));

    if (!has3D) {
      const cheekW = frontDimensions?.cheek > 1e-6 ? frontDimensions.cheek : 144;
      const cheekHalfW = DEFAULT_CHEEK_HALF_W;
      const fRatio = frontDimensions?.forehead > 1e-6
        ? clamp(frontDimensions.forehead / cheekW, 0.68, 1.12)
        : 0.90;
      const jRatio = frontDimensions?.jaw > 1e-6
        ? clamp(frontDimensions.jaw / cheekW, 0.62, 1.05)
        : 0.80;
      const lRatio = frontDimensions?.length > 1e-6
        ? clamp(frontDimensions.length / cheekW, 1.08, 1.68)
        : 1.34;

      const faceLen = cheekHalfW * 2 * lRatio;
      const chinY = -0.50 * faceLen;
      const hairlineY = chinY + faceLen;
      const bridgeY = chinY + 0.59 * faceLen;
      const jawY = chinY + 0.21 * faceLen;

      const jawSharpness = depthFeatures?.jaw_sharpness ?? 0.5;
      const foreheadSlope = depthFeatures?.forehead_slope ?? 0.42;
      const faceDepth = (depthFeatures?.face_depth_ratio ?? 0.28) * cheekHalfW * 1.4;
      const hairlineZ = (0.28 * cheekHalfW + 0.35 * faceDepth) * (1 - 0.16 * foreheadSlope);

      return {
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
        jawZ: -0.06 * cheekHalfW,
        chinZ: 0.24 * cheekHalfW,
        hairlineZ,
        transformToHead: (p) => [p[0], p[1], p[2]],
      };
    }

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

    // Place origin on the face midline, slightly above midCheek toward bridge, on cheekbone coronal plane (z=0)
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
      foreheadHalfW = clamp(0.5 * Math.abs(fhL[0] - fhR[0]), 0.65 * cheekHalfW, 1.15 * cheekHalfW);
    } else if (frontDimensions?.forehead > 1e-6 && frontDimensions?.cheek > 1e-6) {
      foreheadHalfW = cheekHalfW * clamp(frontDimensions.forehead / frontDimensions.cheek, 0.65, 1.15);
    } else {
      foreheadHalfW = cheekHalfW * 0.90;
    }

    const jawHalfW = clamp(0.5 * Math.abs(jawL[0] - jawR[0]), 0.58 * cheekHalfW, 1.08 * cheekHalfW);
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
      hairlineY = chinY + cheekHalfW * 2 * clamp(frontDimensions.length / frontDimensions.cheek, 1.05, 1.75);
      hairlineZ = bridge[2] * 0.35;
    } else {
      hairlineY = bridgeY + 0.68 * Math.max(0.4 * cheekHalfW, bridgeY - chinY);
      hairlineZ = bridge[2] * 0.35;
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

    return {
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
      hairlineZ,
      transformToHead,
    };
  }

  // ---------------------------------------------------------------------------
  // Mesh Builder & Normal Calculation Utilities
  // ---------------------------------------------------------------------------
  function createMeshBuilder(initialVertCap = 16384, initialIdxCap = 49152) {
    let vCap = initialVertCap;
    let iCap = initialIdxCap;
    let vCount = 0;
    let iCount = 0;
    let pos = new Float32Array(vCap * 3);
    let nrm = new Float32Array(vCap * 3);
    let tan = new Float32Array(vCap * 3);
    let atr = new Float32Array(vCap * 4);
    let idx = new Uint32Array(iCap);

    function ensureVerts(extra) {
      if (vCount + extra <= vCap) return;
      while (vCap < vCount + extra) vCap *= 2;
      const grow3 = (arr) => {
        const next = new Float32Array(vCap * 3);
        next.set(arr);
        return next;
      };
      const nextAtr = new Float32Array(vCap * 4);
      nextAtr.set(atr);
      pos = grow3(pos);
      nrm = grow3(nrm);
      tan = grow3(tan);
      atr = nextAtr;
    }

    function ensureIndices(extra) {
      if (iCount + extra <= iCap) return;
      while (iCap < iCount + extra) iCap *= 2;
      const next = new Uint32Array(iCap);
      next.set(idx);
      idx = next;
    }

    return {
      get vCount() { return vCount; },
      get fCount() { return iCount / 3; },
      addVertex(x, y, z, nx, ny, nz, tx, ty, tz, matId, ao, param, strandV) {
        ensureVerts(1);
        const v3 = vCount * 3;
        const v4 = vCount * 4;
        pos[v3] = x; pos[v3 + 1] = y; pos[v3 + 2] = z;
        nrm[v3] = nx; nrm[v3 + 1] = ny; nrm[v3 + 2] = nz;
        tan[v3] = tx; tan[v3 + 1] = ty; tan[v3 + 2] = tz;
        atr[v4] = matId; atr[v4 + 1] = ao; atr[v4 + 2] = param; atr[v4 + 3] = strandV;
        return vCount++;
      },
      addTri(a, b, c) {
        ensureIndices(3);
        idx[iCount++] = a;
        idx[iCount++] = b;
        idx[iCount++] = c;
      },
      addQuad(a, b, c, d) {
        ensureIndices(6);
        idx[iCount++] = a; idx[iCount++] = b; idx[iCount++] = c;
        idx[iCount++] = a; idx[iCount++] = c; idx[iCount++] = d;
      },
      finish() {
        return {
          vCount,
          fCount: iCount / 3,
          positions: pos.slice(0, vCount * 3),
          normals: nrm.slice(0, vCount * 3),
          tangents: tan.slice(0, vCount * 3),
          attribs: atr.slice(0, vCount * 4),
          indices: idx.slice(0, iCount),
        };
      },
    };
  }

  function computeSmoothNormals(positions, indices, vStart = 0, vEnd = positions.length / 3, fStart = 0, fEnd = indices.length / 3) {
    const nrm = new Float32Array(positions.length);
    for (let f = fStart; f < fEnd; f++) {
      const i0 = indices[f * 3];
      const i1 = indices[f * 3 + 1];
      const i2 = indices[f * 3 + 2];
      const a = i0 * 3, b = i1 * 3, c = i2 * 3;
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
    for (let v = vStart; v < vEnd; v++) {
      const o = v * 3;
      const len = Math.hypot(nrm[o], nrm[o + 1], nrm[o + 2]);
      if (len > 1e-12) {
        nrm[o] /= len; nrm[o + 1] /= len; nrm[o + 2] /= len;
      } else {
        nrm[o] = 0; nrm[o + 1] = 0; nrm[o + 2] = 1;
      }
    }
    return nrm;
  }

  function tangentFromNormal(nx, ny, nz) {
    const refX = Math.abs(nx) < 0.85 ? 1 : 0;
    const refY = Math.abs(nx) < 0.85 ? 0 : 1;
    // t = normalize(ref - dot(ref, n) * n)
    const d = refX * nx + refY * ny;
    let tx = refX - d * nx;
    let ty = refY - d * ny;
    let tz = -d * nz;
    const len = Math.hypot(tx, ty, tz) || 1;
    return [tx / len, ty / len, tz / len];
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
    const fixedCenter = [
      0.5 * (min[0] + max[0]),
      0.5 * (min[1] + max[1]),
      0.5 * (min[2] + max[2]),
    ];
    const fixedSpan = Math.max(max[0] - min[0], max[1] - min[1], max[2] - min[2], 1e-6);
    return { fixedCenter, fixedSpan, min, max };
  }

  // ---------------------------------------------------------------------------
  // 3. Completed Head + 3D Ears + Neck Mesh
  // ---------------------------------------------------------------------------
  function buildScanProfile(scanPos, scanTris, faceMidY, W) {
    const BINS = 36;
    const binMaxR = new Float32Array(BINS);
    const binZ = new Float32Array(BINS);
    const binEdgeR = new Float32Array(BINS);
    const binEdgeZ = new Float32Array(BINS);

    const vCount = scanPos.length / 3;
    // Detect mesh perimeter vertices (edges appearing once)
    const edgeCounts = new Map();
    for (let i = 0; i < scanTris.length; i += 3) {
      const tri = [scanTris[i], scanTris[i + 1], scanTris[i + 2]];
      for (let e = 0; e < 3; e++) {
        const a = tri[e], b = tri[(e + 1) % 3];
        const key = a < b ? a * 100000 + b : b * 100000 + a;
        edgeCounts.set(key, (edgeCounts.get(key) || 0) + 1);
      }
    }
    const isBoundary = new Uint8Array(vCount);
    for (const [key, count] of edgeCounts.entries()) {
      if (count === 1) {
        const a = Math.floor(key / 100000);
        const b = key % 100000;
        isBoundary[a] = 1;
        isBoundary[b] = 1;
      }
    }

    for (let v = 0; v < vCount; v++) {
      const x = scanPos[v * 3];
      const y = scanPos[v * 3 + 1];
      const z = scanPos[v * 3 + 2];
      const dx = x;
      const dy = y - faceMidY;
      const r = Math.hypot(dx, dy);
      if (r < 1e-6) continue;
      let theta = Math.atan2(dy, dx);
      if (theta < 0) theta += Math.PI * 2;
      const bin = Math.min(BINS - 1, Math.floor((theta / (Math.PI * 2)) * BINS));
      if (r > binMaxR[bin]) {
        binMaxR[bin] = r;
        binZ[bin] = z;
      }
      if (isBoundary[v] && r > 0.42 * W && r > binEdgeR[bin]) {
        binEdgeR[bin] = r;
        binEdgeZ[bin] = z;
      }
    }

    const rTable = new Float32Array(BINS);
    const zTable = new Float32Array(BINS);
    for (let b = 0; b < BINS; b++) {
      if (binEdgeR[b] > 0) {
        rTable[b] = binEdgeR[b];
        zTable[b] = binEdgeZ[b];
      } else {
        rTable[b] = binMaxR[b];
        zTable[b] = binZ[b];
      }
    }

    // Fill any empty bins by circular interpolation
    for (let b = 0; b < BINS; b++) {
      if (rTable[b] > 0) continue;
      let prev = (b + BINS - 1) % BINS;
      let next = (b + 1) % BINS;
      for (let step = 0; step < BINS && rTable[prev] === 0; step++) prev = (prev + BINS - 1) % BINS;
      for (let step = 0; step < BINS && rTable[next] === 0; step++) next = (next + 1) % BINS;
      rTable[b] = 0.5 * (rTable[prev] + rTable[next]) || W * 0.9;
      zTable[b] = 0.5 * (zTable[prev] + zTable[next]);
    }

    return (theta) => {
      let t = theta % (Math.PI * 2);
      if (t < 0) t += Math.PI * 2;
      const pos = (t / (Math.PI * 2)) * BINS;
      const b0 = Math.floor(pos) % BINS;
      const b1 = (b0 + 1) % BINS;
      const frac = pos - Math.floor(pos);
      return {
        r: lerp(rTable[b0], rTable[b1], frac),
        z: lerp(zTable[b0], zTable[b1], frac),
      };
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

    // Ensure CCW outward (+Z) triangle winding after rigid frame transform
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

    const scanNormals = computeSmoothNormals(scanPos, scanTris);
    return { vCount, fCount, scanPos, scanTris, scanNormals };
  }

  function evalSkullNeckPoint(t, phi, frame, hasScan) {
    const W = frame.cheekHalfW;
    const FH = frame.foreheadHalfW;
    const JW = frame.jawHalfW;
    const H = frame.faceLen;
    const chinY = frame.chinY;
    const bridgeY = frame.bridgeY;
    const hairlineY = frame.hairlineY;
    const jawY = frame.jawY;
    const crownY = hairlineY + 0.34 * H;
    const neckBaseY = chinY - 0.38 * H;

    const sinP = Math.sin(phi);
    const cosP = Math.cos(phi);
    const frontW = Math.max(0, cosP);
    const backW = Math.max(0, -cosP);
    const absSin = Math.abs(sinP);

    let y;
    let rx;
    let rzFront;
    let rzBack;
    let zCenter = 0;
    let inFacialFront = false;

    const zFhRef = hasScan
      ? clamp(frame.hairlineZ, 0.04 * W, 0.34 * W)
      : (0.28 * W + 0.35 * frame.faceDepth) * (1 - 0.16 * frame.foreheadSlope);
    const zCheekRef = hasScan
      ? clamp(0.20 * W + 0.22 * frame.faceDepth, 0.08 * W, 0.40 * W)
      : 0.24 * W + 0.42 * frame.faceDepth;
    const zChinRef = hasScan
      ? clamp(frame.chinZ, 0.04 * W, 0.34 * W)
      : Math.max(0.24 * W, frame.chinZ);
    const rzBackHairline = lerp(0.82 * W, 1.24 * W, Math.exp(-Math.pow((1.0 - 0.62) / 0.42, 2)));

    if (t <= 0.25) {
      // Cranial vault dome: C1 continuous with facial/occipital section at t = 0.25
      const u = t / 0.25;
      const angle = u * (Math.PI * 0.5);
      const domeR = Math.sin(angle);
      y = lerp(crownY, hairlineY, 1 - Math.cos(angle));
      const cranialSide = 1.06 * W;
      const sideBlend = smoothstep(-0.15, 0.45, -cosP);
      const cranialW = lerp(FH, cranialSide, sideBlend);
      rx = cranialW * domeR;
      zCenter = lerp(-0.28 * W, 0, smoothstep(0, 1, u));
      rzFront = lerp(0.28 * W, zFhRef, Math.pow(domeR, 0.55)) * domeR;
      rzBack = rzBackHairline * domeR;
    } else if (t <= 0.72) {
      // Hairline (t=0.25) -> bridge -> cheek -> jaw -> chin (t=0.72)
      const u = (t - 0.25) / 0.47;
      y = lerp(hairlineY, chinY, u);

      // Lateral silhouette across forehead, cheek, jaw, chin
      const yNorm = (y - chinY) / H; // 1 at hairline, 0 at chin
      const wFore = FH;
      const wCheek = W;
      const wJaw = JW;
      let lateralFront;
      if (y > bridgeY) {
        const s = smoothstep(bridgeY, hairlineY, y);
        lateralFront = lerp(wCheek * 0.98, wFore, s);
      } else if (y > jawY) {
        const s = smoothstep(jawY, bridgeY, y);
        lateralFront = lerp(wJaw, wCheek, s);
      } else {
        const s = smoothstep(chinY, jawY, y);
        lateralFront = lerp(0.38 * W, wJaw, Math.pow(s, 0.72));
      }

      // Cranial / occipital side width stays slightly fuller behind the ears
      const cranialSide = lerp(1.06 * W, 0.74 * W, smoothstep(hairlineY, chinY, y));
      const sideBlend = smoothstep(-0.15, 0.45, -cosP);
      rx = lerp(lateralFront, cranialSide, sideBlend);

      // Jaw angle sharpness boost near jawY at lateral jaw corners
      const jawCorner = Math.exp(-Math.pow((y - jawY) / (0.14 * H), 2)) * Math.pow(absSin, 2.2) * frontW;
      rx += frame.jawSharpness * 0.08 * W * jawCorner;

      // Front Z contour aligned to actual scanned face depth
      if (yNorm > 0.52) {
        rzFront = lerp(zCheekRef, zFhRef, smoothstep(0.52, 1.0, yNorm));
      } else {
        rzFront = lerp(zChinRef, zCheekRef, smoothstep(0.0, 0.52, yNorm));
      }

      // Occiput curve (peaks at -1.24 * W around bridge/mid-cranium, tucks to -0.82 * W at nape)
      const occiputPeak = Math.exp(-Math.pow((yNorm - 0.62) / 0.42, 2));
      rzBack = lerp(0.82 * W, 1.24 * W, occiputPeak);

      if (!hasScan && frontW > 0.08 && y < hairlineY + 0.04 * H) {
        inFacialFront = true;
      }
    } else if (t <= 0.82) {
      // Submental chin underside -> upper neck transition (tucks cleanly backward to throat)
      const u = (t - 0.72) / 0.10;
      const s = smoothstep(0, 1, u);
      y = lerp(chinY, chinY - 0.11 * H, s);
      const neckRx = 0.64 * W;
      rx = lerp(lerp(0.38 * W, 0.68 * W, backW), neckRx, s);
      rzFront = lerp(zChinRef, 0.36 * W, s);
      rzBack = lerp(0.82 * W, 0.72 * W, s);
      zCenter = lerp(0, -0.26 * W, s);
    } else {
      // Tapered male neck cylinder tilted slightly back, widening subtly at base
      const u = (t - 0.82) / 0.18;
      y = lerp(chinY - 0.11 * H, neckBaseY, u);
      const flare = 1 + 0.12 * Math.pow(u, 1.3);
      rx = 0.64 * W * flare;
      rzFront = 0.50 * W * flare;
      rzBack = 0.62 * W * flare;
      zCenter = lerp(-0.26 * W, -0.34 * W, u);
    }

    let x = rx * sinP;
    const rz = cosP >= 0 ? rzFront : rzBack;
    let z = zCenter + rz * cosP;

    // Parametric face sculpting when no TrueDepth scan buffer is provided
    if (inFacialFront) {
      const yRel = y;
      // Brow ridge
      const brow = Math.exp(-Math.pow((yRel - (bridgeY + 0.13 * H)) / (0.07 * H), 2)) *
        Math.exp(-Math.pow(x / (0.62 * W), 4));
      // Eye sockets
      const eyeL = Math.exp(-Math.pow((Math.abs(x) - 0.37 * W) / (0.19 * W), 2) -
        Math.pow((yRel - (bridgeY + 0.02 * H)) / (0.08 * H), 2));
      // Nose bridge + tip
      const noseY = clamp((bridgeY + 0.12 * H - yRel) / (0.36 * H), 0, 1);
      const noseProfile = Math.sin(noseY * Math.PI * 0.85) * smoothstep(1, 0.82, noseY);
      const nose = Math.exp(-Math.pow(x / (0.14 * W), 2)) *
        (yRel <= bridgeY + 0.12 * H && yRel >= bridgeY - 0.26 * H ? noseProfile : 0);
      // Lips
      const lipY = chinY + 0.34 * (bridgeY - chinY);
      const lips = Math.exp(-Math.pow(x / (0.28 * W), 2) - Math.pow((yRel - lipY) / (0.055 * H), 2));
      // Chin knob
      const chinKnob = Math.exp(-Math.pow(x / (0.26 * W), 2) - Math.pow((yRel - (chinY + 0.06 * H)) / (0.07 * H), 2));

      z += W * (0.11 * brow - 0.13 * eyeL + 0.34 * nose + 0.10 * lips + 0.11 * chinKnob);
    }

    return { x, y, z, inFacialFront };
  }

  function addSculptedEars(builder, frame) {
    const W = frame.cheekHalfW;
    const H = frame.faceLen;
    const yBot = frame.jawY + 0.20 * (frame.bridgeY - frame.jawY);
    const yTop = frame.bridgeY + 0.15 * (frame.hairlineY - frame.bridgeY);
    const earCy = 0.5 * (yBot + yTop);
    const earRy = Math.max(0.16 * H, 0.5 * (yTop - yBot));
    const earRz = 0.54 * earRy;
    const earBaseZ = -0.34 * W;
    const flareAngle = (18 * Math.PI) / 180;
    const cosF = Math.cos(flareAngle);
    const sinF = Math.sin(flareAngle);

    // 24 angular x 16 radial grid each (~1,440 triangles total for both ears)
    const ANG_STEPS = 24;
    const RAD_STEPS = 16;

    for (const side of [1, -1]) {
      const grid = new Array(RAD_STEPS);
      const anchorX = side * (W * 1.00);

      for (let rIdx = 0; rIdx < RAD_STEPS; rIdx++) {
        grid[rIdx] = new Int32Array(ANG_STEPS);
        const r = rIdx / (RAD_STEPS - 1); // 0=center, 0.78=outer rim, 1=back root into skull

        for (let aIdx = 0; aIdx < ANG_STEPS; aIdx++) {
          const theta = (2 * Math.PI * aIdx) / ANG_STEPS;
          const cosT = Math.cos(theta); // +1 anterior (toward face), -1 posterior
          const sinT = Math.sin(theta); // +1 top, -1 earlobe bottom

          // Front ear profile vs back wrap into head
          let radProfile;
          let depthOut = 0;
          let ao = 0.94;

          if (r <= 0.78) {
            const rn = r / 0.78;
            radProfile = rn;
            const centerFade = smoothstep(0.0, 0.18, rn);
            // Concha bowl depression (uniform at rn=0 center so no degenerate twist)
            const concha = Math.exp(-Math.pow((rn - 0.18) / 0.25, 2)) *
              lerp(0.65, 0.4 + 0.6 * smoothstep(0.5, -0.5, cosT), centerFade);
            // Antihelix raised Y-ridge
            const antihelix = Math.exp(-Math.pow((rn - 0.55) / 0.14, 2)) * smoothstep(0.6, -0.2, cosT);
            // Scapha hollow between antihelix & helix
            const scapha = Math.exp(-Math.pow((rn - 0.73) / 0.09, 2)) * smoothstep(0.4, -0.3, cosT);
            // Outer Helix rim curl
            const helix = Math.exp(-Math.pow((rn - 0.91) / 0.10, 2)) * smoothstep(-0.7, 0.6, sinT + 0.35);
            // Tragus anterior cartilage bump
            const tragus = Math.exp(-Math.pow((rn - 0.48) / 0.16, 2)) *
              Math.exp(-Math.pow((cosT - 0.85) / 0.28, 2)) *
              Math.exp(-Math.pow((sinT + 0.12) / 0.32, 2));
            // Earlobe plump bottom
            const lobe = Math.exp(-Math.pow((rn - 0.68) / 0.28, 2)) * smoothstep(-0.35, -0.92, sinT);

            depthOut = earRy * (
              0.03 -
              0.15 * concha +
              centerFade * (
                0.10 * antihelix -
                0.05 * scapha +
                0.13 * helix +
                0.10 * tragus +
                0.07 * lobe
              )
            );
            ao = lerp(0.95, 0.62, clamp(concha * 1.15));
          } else {
            // Back side of ear wrapping back into the skull surface
            const backU = (r - 0.78) / 0.22;
            radProfile = lerp(1.0, 0.56, backU);
            depthOut = earRy * lerp(0.06, -0.14, backU);
            ao = lerp(0.84, 0.64, backU);
          }

          // Anatomical ear silhouette: wider at upper helix, narrower rounded lobe at bottom
          const widthMod = 1.0 + 0.14 * smoothstep(-0.2, 0.8, sinT) - 0.18 * smoothstep(-0.3, -1.0, sinT);
          const localZ = radProfile * earRz * widthMod * cosT;
          const localY = radProfile * earRy * sinT;
          const localX = depthOut;

          // Flare posterior (-Z) outward by 18 deg
          const rotX = localX * cosF - localZ * sinF;
          const rotZ = localX * sinF + localZ * cosF;

          const x = anchorX + side * rotX;
          const y = earCy + localY;
          const z = earBaseZ + rotZ;

          grid[rIdx][aIdx] = builder.addVertex(x, y, z, side, 0, 0, 0, 1, 0, 0.5, ao, 0, 0);
        }
      }

      // Connect radial rings with CCW outward winding
      for (let rIdx = 0; rIdx < RAD_STEPS - 1; rIdx++) {
        for (let aIdx = 0; aIdx < ANG_STEPS; aIdx++) {
          const aNext = (aIdx + 1) % ANG_STEPS;
          const v00 = grid[rIdx][aIdx];
          const v01 = grid[rIdx][aNext];
          const v10 = grid[rIdx + 1][aIdx];
          const v11 = grid[rIdx + 1][aNext];
          if (side === 1) {
            builder.addQuad(v00, v10, v11, v01);
          } else {
            builder.addQuad(v00, v01, v11, v10);
          }
        }
      }
    }
  }

  function buildScanDepthField(scanPos, scanTris, faceMidY, W, frame) {
    const profile = buildScanProfile(scanPos, scanTris, faceMidY, W);
    const G = 40;
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (let i = 0; i < scanPos.length; i += 3) {
      const x = scanPos[i], y = scanPos[i + 1];
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
    }
    const pad = 0.08 * W;
    minX -= pad; maxX += pad; minY -= pad; maxY += pad;
    const spanX = Math.max(1e-5, maxX - minX);
    const spanY = Math.max(1e-5, maxY - minY);

    const zGrid = new Float32Array(G * G).fill(-Infinity);
    const cov = new Uint8Array(G * G);
    const splat = (x, y, z) => {
      const gx = clamp(Math.floor(((x - minX) / spanX) * (G - 1)), 0, G - 1);
      const gy = clamp(Math.floor(((y - minY) / spanY) * (G - 1)), 0, G - 1);
      const cell = gy * G + gx;
      cov[cell] = 1;
      if (z > zGrid[cell]) zGrid[cell] = z;
    };
    for (let f = 0; f < scanTris.length; f += 3) {
      const i0 = scanTris[f] * 3, i1 = scanTris[f + 1] * 3, i2 = scanTris[f + 2] * 3;
      const x0 = scanPos[i0], y0 = scanPos[i0 + 1], z0 = scanPos[i0 + 2];
      const x1 = scanPos[i1], y1 = scanPos[i1 + 1], z1 = scanPos[i1 + 2];
      const x2 = scanPos[i2], y2 = scanPos[i2 + 1], z2 = scanPos[i2 + 2];
      splat(x0, y0, z0); splat(x1, y1, z1); splat(x2, y2, z2);
      splat((x0 + x1 + x2) / 3, (y0 + y1 + y2) / 3, (z0 + z1 + z2) / 3);
      splat(0.5 * (x0 + x1), 0.5 * (y0 + y1), 0.5 * (z0 + z1));
      splat(0.5 * (x1 + x2), 0.5 * (y1 + y2), 0.5 * (z1 + z2));
      splat(0.5 * (x2 + x0), 0.5 * (y2 + y0), 0.5 * (z2 + z0));
    }

    // Fill tiny interior pinholes (cells with >=3 covered neighbors)
    const cov2 = new Uint8Array(cov);
    const zGrid2 = new Float32Array(zGrid);
    for (let gy = 1; gy < G - 1; gy++) {
      for (let gx = 1; gx < G - 1; gx++) {
        const c = gy * G + gx;
        if (cov[c]) continue;
        let cnt = 0, zSum = 0;
        for (const nb of [c - 1, c + 1, c - G, c + G]) {
          if (cov[nb]) { cnt++; zSum += zGrid[nb]; }
        }
        if (cnt >= 3) {
          cov2[c] = 1;
          zGrid2[c] = zSum / cnt;
        }
      }
    }

    return (x, y, z) => {
      if (z <= -0.08 * W) return z;
      const topLimit = frame.hairlineY + 0.04 * frame.faceLen;
      if (y > topLimit) return z;
      const yFade = smoothstep(topLimit, frame.hairlineY - 0.03 * frame.faceLen, y);
      const dx = x, dy = y - faceMidY;
      const rad = Math.hypot(dx, dy);
      const prof = profile(Math.atan2(dy, dx));
      const fx = ((x - minX) / spanX) * (G - 1);
      const fy = ((y - minY) / spanY) * (G - 1);
      if (fx >= 0 && fx <= G - 1 && fy >= 0 && fy <= G - 1) {
        const gx = Math.round(fx), gy = Math.round(fy);
        const cell = gy * G + gx;
        if (cov2[cell] && rad < 0.95 * prof.r) {
          return lerp(z, Math.min(z, zGrid2[cell] - 0.020 * W), yFade);
        }
      }
      if (rad < 0.92 * prof.r) {
        return lerp(z, Math.min(z, prof.z - 0.020 * W), yFade);
      }
      if (rad <= 1.38 * prof.r) {
        const radialBlend = 1 - smoothstep(0.92 * prof.r, 1.38 * prof.r, rad);
        const zBlend = smoothstep(-0.08 * W, 0.08 * W, z);
        return lerp(z, prof.z - 0.002 * W, radialBlend * zBlend * yFade);
      }
      return z;
    };
  }

  function buildCompletedHead(faceBuffer, frame, points) {
    const W = frame.cheekHalfW;
    const faceMidY = 0.5 * (frame.hairlineY + frame.chinY);
    const parsedScan = parseValidFaceBuffer(faceBuffer, frame);
    const builder = createMeshBuilder(8192, 24576);

    // Part A: Real Scanned Front Face (matId = 0.0)
    let scanDepthFn = null;
    if (parsedScan) {
      const { vCount, fCount, scanPos, scanTris, scanNormals } = parsedScan;
      for (let v = 0; v < vCount; v++) {
        const o = v * 3;
        const nx = scanNormals[o], ny = scanNormals[o + 1], nz = scanNormals[o + 2];
        const [tx, ty, tz] = tangentFromNormal(nx, ny, nz);
        builder.addVertex(
          scanPos[o], scanPos[o + 1], scanPos[o + 2],
          nx, ny, nz, tx, ty, tz,
          0.0, 1.0, 0.0, 0.0
        );
      }
      for (let f = 0; f < fCount; f++) {
        builder.addTri(scanTris[f * 3], scanTris[f * 3 + 1], scanTris[f * 3 + 2]);
      }
      scanDepthFn = buildScanDepthField(scanPos, scanTris, faceMidY, W, frame);
    }

    // Part B: 56 x 44 Continuous Closed Skull, Jaw-Underneath & Tapered Neck (zero hole-culling folds)
    const COLS = 56;
    const ROWS = 44;
    const skullVStart = builder.vCount;
    const skullFStart = builder.fCount;

    const grid = new Array(ROWS);

    for (let r = 0; r < ROWS; r++) {
      const t = r / (ROWS - 1);
      grid[r] = new Int32Array(COLS);
      for (let c = 0; c < COLS; c++) {
        const phi = (2 * Math.PI * c) / COLS;
        const pt = evalSkullNeckPoint(t, phi, frame, Boolean(parsedScan));
        let x = pt.x, y = pt.y, z = pt.z;

        if (scanDepthFn) {
          z = scanDepthFn(x, y, z);
        }

        const matId = (!parsedScan && pt.inFacialFront) ? 0.0 : 0.5;
        grid[r][c] = builder.addVertex(x, y, z, 0, 1, 0, 1, 0, 0, matId, 1.0, 0.0, 0.0);
      }
    }

    for (let r = 0; r < ROWS - 1; r++) {
      for (let c = 0; c < COLS; c++) {
        const cNext = (c + 1) % COLS;
        const a = grid[r][c];
        const b = grid[r + 1][c];
        const d = grid[r + 1][cNext];
        const e = grid[r][cNext];
        builder.addTri(a, b, d);
        builder.addTri(a, d, e);
      }
    }

    // Close neck base cleanly
    const neckBaseY = frame.chinY - 0.38 * frame.faceLen;
    const neckCapCenter = builder.addVertex(0, neckBaseY, -0.34 * W, 0, -1, 0, 1, 0, 0, 0.5, 0.72, 0, 0);
    for (let c = 0; c < COLS; c++) {
      const cNext = (c + 1) % COLS;
      builder.addTri(grid[ROWS - 1][c], neckCapCenter, grid[ROWS - 1][cNext]);
    }

    // Part C: Left & Right 3D Sculpted Ears (matId = 0.5)
    const earVStart = builder.vCount;
    const earFStart = builder.fCount;
    addSculptedEars(builder, frame);

    const mesh = builder.finish();
    // Recompute smooth outward normals for parametric skull + ears (preserve Part A scan normals)
    const partBNormals = computeSmoothNormals(
      mesh.positions, mesh.indices,
      skullVStart, mesh.vCount,
      skullFStart, mesh.fCount
    );
    for (let v = skullVStart; v < mesh.vCount; v++) {
      const o = v * 3;
      const nx = partBNormals[o], ny = partBNormals[o + 1], nz = partBNormals[o + 2];
      mesh.normals[o] = nx;
      mesh.normals[o + 1] = ny;
      mesh.normals[o + 2] = nz;
      const [tx, ty, tz] = tangentFromNormal(nx, ny, nz);
      mesh.tangents[o] = tx;
      mesh.tangents[o + 1] = ty;
      mesh.tangents[o + 2] = tz;
    }

    return {
      ...mesh,
      skullVStart,
      earVStart,
      earFStart,
    };
  }

  // ---------------------------------------------------------------------------
  // 4. Four-Layer High-Detail Men's 3D Hair
  // ---------------------------------------------------------------------------
  function applyScalpFadeLayer(head, frame, style) {
    const W = frame.cheekHalfW;
    const H = frame.faceLen;
    const id = style?.id || "";
    const sides = style?.sides || "soft";
    const hairlineY = frame.hairlineY;
    const bridgeY = frame.bridgeY;
    const jawY = frame.jawY;

    // Determine fade height cutoff
    let fadeLowY;
    let fadeHighY;
    if (sides === "short") {
      if (id === "high_fade_buzz" || id === "coily_drop_fade" || id === "american_spiky") {
        fadeLowY = bridgeY + 0.08 * H;
        fadeHighY = bridgeY + 0.36 * H;
      } else if (id === "low_crew" || id === "soft_french" || id === "short_curly_taper" || id === "side_part_pomade") {
        fadeLowY = jawY + 0.38 * (bridgeY - jawY);
        fadeHighY = bridgeY + 0.18 * H;
      } else {
        fadeLowY = bridgeY - 0.06 * H;
        fadeHighY = bridgeY + 0.25 * H;
      }
    } else {
      fadeLowY = jawY + 0.24 * (bridgeY - jawY);
      fadeHighY = bridgeY + 0.16 * H;
    }

    const { positions, attribs, skullVStart, earVStart } = head;
    const vLimit = earVStart || head.vCount;
    for (let v = skullVStart || 0; v < vLimit; v++) {
      const o3 = v * 3;
      const o4 = v * 4;
      if (attribs[o4] < 0.25) continue; // skip front face skin (matId 0.0)
      const x = positions[o3];
      const y = positions[o3 + 1];
      const z = positions[o3 + 2];

      // Exclude front face, center forehead skin, and lower neck below fadeLowY
      if (z > 0.04 * W && Math.abs(x) < 0.85 * frame.foreheadHalfW) continue;
      const inScalpFootprint =
        y >= fadeLowY &&
        z < 0.14 * W &&
        !(z > 0.06 * W && y < hairlineY - 0.04 * H);

      if (!inScalpFootprint) continue;

      const dropRear = z < -0.55 * W ? 0.10 * H * smoothstep(-0.55 * W, -1.05 * W, z) : 0;
      const effLow = fadeLowY - dropRear;
      const h = smoothstep(effLow, fadeHighY - dropRear * 0.5, y);
      if (h <= 0.01) continue;

      attribs[o4] = 1.0;
      const maxDensity = sides === "short" ? 0.90 : 0.85;
      const minDensity = sides === "short" ? 0.0 : 0.28;
      attribs[o4 + 2] = lerp(minDensity, maxDensity, h);
    }
  }

  function addVolumeCoreLayer(builder, frame, style) {
    const W = frame.cheekHalfW;
    const FH = frame.foreheadHalfW;
    const H = frame.faceLen;
    const hairlineY = frame.hairlineY;
    const crownY = hairlineY + 0.34 * H;
    const sketch = style?.sketch || "side_part";
    const topTrait = clamp(style?.traits?.top ?? 0.5, 0, 1);
    const sides = style?.sides || "soft";
    const id = style?.id || "";

    const COLS = 48;
    const ROWS = 32;
    const grid = new Array(ROWS);

    const isSidePart = sketch === "side_part";
    const isCurtain = sketch === "curtain" || id === "morgan_crop";
    const partX = isSidePart
      ? (id === "korean_comma_part" ? -0.22 * FH : -0.34 * FH)
      : (isCurtain ? 0.0 : 999);

    const sideThick = sides === "short" ? 0.036 * W : sides === "soft" ? 0.054 * W : 0.072 * W;
    const crownThick = lerp(0.105 * W, 0.175 * W, topTrait);

    const coreVStart = builder.vCount;
    const coreFStart = builder.fCount;

    for (let r = 0; r < ROWS; r++) {
      const rv = r / (ROWS - 1); // 0=crown apex, 1=outer hair perimeter
      grid[r] = new Int32Array(COLS);

      // Perimeter skull row t stops above ears/nape depending on sides
      const tMaxBase = sides === "short" ? 0.34 : sides === "soft" ? 0.42 : 0.48;

      for (let c = 0; c < COLS; c++) {
        const phi = (2 * Math.PI * c) / COLS;
        const cosP = Math.cos(phi);
        // Back nape reaches slightly lower than front hairline; front meets hairline cleanly
        const backExt = Math.max(0, -cosP) * (sketch === "wolf" || style?.length === "long" ? 0.20 : 0.11);
        const frontW = Math.max(0, cosP);
        const maxT = lerp(tMaxBase + backExt, 0.242, Math.pow(frontW, 0.85));
        const t = rv * maxT;

        const basePt = evalSkullNeckPoint(t, phi, frame, true);
        const outDir = vNorm([basePt.x, basePt.y - (hairlineY - 0.22 * H), basePt.z + 0.30 * W]);

        // Smoothly tuck only the very outermost perimeter ring into skull so crown & hairline stay solid
        const rimTuck = rv > 0.88 ? lerp(1.0, -0.22, smoothstep(0.88, 1.0, rv)) : 1.0;
        const topFocus = smoothstep(0.95, 0.12, rv);
        let thick = lerp(sideThick, crownThick, topFocus) * rimTuck;

        // Depress parting trough for side_part / curtain so scalp line peeks through
        let ao = 0.36;
        if ((isSidePart || isCurtain) && cosP > -0.15 && rv > 0.08 && rv < 0.92) {
          const distPart = Math.abs(basePt.x - partX);
          const trough = 1 - smoothstep(0.0, 0.16 * W, distPart);
          thick *= lerp(1.0, 0.12, trough);
          ao = lerp(0.36, 0.52, trough);
        }

        const x = basePt.x + outDir[0] * thick;
        const y = basePt.y + outDir[1] * thick;
        const z = basePt.z + outDir[2] * thick;
        const [tx, ty, tz] = tangentFromNormal(outDir[0], outDir[1], outDir[2]);
        grid[r][c] = builder.addVertex(x, y, z, outDir[0], outDir[1], outDir[2], tx, ty, tz, 2.0, ao, 0.5, 0.0);
      }
    }

    for (let r = 0; r < ROWS - 1; r++) {
      for (let c = 0; c < COLS; c++) {
        const cNext = (c + 1) % COLS;
        builder.addQuad(grid[r][c], grid[r + 1][c], grid[r + 1][cNext], grid[r][cNext]);
      }
    }
    return { coreVStart, coreFStart, coreVEnd: builder.vCount, coreFEnd: builder.fCount };
  }

  function addStrandTube(
    builder,
    P0, P1, P2, P3,
    width0, width1, thickness,
    segments = 10, sides = 5,
    curlParams = null, seed = 0,
    headCenter = [0, 0, 0],
    fringeCollector = null
  ) {
    const N_PTS = segments + 1;
    const pts = new Array(N_PTS);
    const tangs = new Array(N_PTS);

    for (let s = 0; s < N_PTS; s++) {
      const t = s / segments;
      const u = 1 - t;
      const u2 = u * u, t2 = t * t;
      const b0 = u2 * u, b1 = 3 * u2 * t, b2 = 3 * u * t2, b3 = t2 * t;
      pts[s] = [
        b0 * P0[0] + b1 * P1[0] + b2 * P2[0] + b3 * P3[0],
        b0 * P0[1] + b1 * P1[1] + b2 * P2[1] + b3 * P3[1],
        b0 * P0[2] + b1 * P1[2] + b2 * P2[2] + b3 * P3[2],
      ];
      const d0 = 3 * u2, d1 = 6 * u * t, d2 = 3 * t2;
      const tx = d0 * (P1[0] - P0[0]) + d1 * (P2[0] - P1[0]) + d2 * (P3[0] - P2[0]);
      const ty = d0 * (P1[1] - P0[1]) + d1 * (P2[1] - P1[1]) + d2 * (P3[1] - P2[1]);
      const tz = d0 * (P1[2] - P0[2]) + d1 * (P2[2] - P1[2]) + d2 * (P3[2] - P2[2]);
      tangs[s] = vNorm([tx, ty, tz], vNorm(vSub(P3, P0), [0, -1, 0]));
    }

    // Apply 3D helical curl wave if requested
    if (curlParams && curlParams.amp > 1e-6) {
      let nVec = vNorm(vSub(P0, headCenter), [0, 1, 0]);
      nVec = vNorm(vSub(nVec, vScale(tangs[0], vDot(nVec, tangs[0]))), [0, 0, 1]);
      let bVec = vNorm(vCross(nVec, tangs[0]), [1, 0, 0]);
      const curled = new Array(N_PTS);
      curled[0] = pts[0];

      for (let s = 1; s < N_PTS; s++) {
        const T = tangs[s];
        nVec = vNorm(vSub(nVec, vScale(T, vDot(nVec, T))), nVec);
        bVec = vNorm(vCross(nVec, T), bVec);
        const t = s / segments;
        const ramp = smoothstep(0.04, 0.36, t) * (1 - 0.25 * Math.pow(t, 4));
        const angle = curlParams.freq * t + curlParams.phase;
        const amp = curlParams.amp * ramp;
        const offN = amp * Math.cos(angle);
        const offB = amp * Math.sin(angle);
        curled[s] = [
          pts[s][0] + offN * nVec[0] + offB * bVec[0],
          pts[s][1] + offN * nVec[1] + offB * bVec[1],
          pts[s][2] + offN * nVec[2] + offB * bVec[2],
        ];
      }
      for (let s = 0; s < N_PTS; s++) pts[s] = curled[s];
      for (let s = 0; s < N_PTS; s++) {
        const prev = pts[Math.max(0, s - 1)];
        const next = pts[Math.min(segments, s + 1)];
        tangs[s] = vNorm(vSub(next, prev), tangs[s]);
      }
    }

    // Parallel-transport (B, N, T) frame along final centerline
    let N = vNorm(vSub(P0, headCenter), [0, 1, 0]);
    N = vNorm(vSub(N, vScale(tangs[0], vDot(N, tangs[0]))), [0, 0, 1]);
    let B = vNorm(vCross(N, tangs[0]), [1, 0, 0]);
    N = vNorm(vCross(tangs[0], B), N);

    const rings = new Array(segments);
    const strandSeed = Math.floor((seed % 1) * 64);
    const aoJitter = ((seed * 17.31) % 1 - 0.5) * 0.08;

    for (let s = 0; s < segments; s++) {
      const t = s / segments;
      const T = tangs[s];
      if (s > 0) {
        N = vNorm(vSub(N, vScale(T, vDot(N, T))), N);
        B = vNorm(vCross(N, T), B);
        N = vNorm(vCross(T, B), N);
      }

      const taper = t > 0.72 ? Math.pow(clamp(1 - (t - 0.72) / 0.28, 0.02, 1), 0.65) : 1.0;
      let w = lerp(width0, width1, t) * taper;
      let h = Math.min(thickness, w * 0.44) * (1 - 0.45 * t) * taper;

      // Differential-geometry anti-pinch cap: keep cross-section smaller than local curvature radius
      const stepNext = vLen(vSub(pts[s + 1], pts[s]));
      const stepPrev = s > 0 ? vLen(vSub(pts[s], pts[s - 1])) : stepNext;
      const minStep = Math.min(stepNext, stepPrev);
      const turnNext = Math.acos(clamp(vDot(T, tangs[s + 1]), -1, 1));
      const turnPrev = s > 0 ? Math.acos(clamp(vDot(tangs[s - 1], T), -1, 1)) : turnNext;
      const maxTurn = Math.max(turnNext, turnPrev, 0.05);
      const maxSafeR = 0.45 * minStep / maxTurn;
      if (w > maxSafeR) w = maxSafeR;
      if (h > maxSafeR) h = maxSafeR;

      const ao = clamp(0.42 + 0.53 * Math.pow(t, 0.75) + aoJitter, 0.34, 0.98);

      const ring = new Int32Array(sides);
      for (let k = 0; k < sides; k++) {
        const phi = (2 * Math.PI * k) / sides;
        const cosK = Math.cos(phi);
        const sinK = Math.sin(phi);
        const vx = pts[s][0] + w * cosK * B[0] + h * sinK * N[0];
        const vy = pts[s][1] + w * cosK * B[1] + h * sinK * N[1];
        const vz = pts[s][2] + w * cosK * B[2] + h * sinK * N[2];
        const nxRaw = (cosK / Math.max(w, 1e-6)) * B[0] + (sinK / Math.max(h, 1e-6)) * N[0];
        const nyRaw = (cosK / Math.max(w, 1e-6)) * B[1] + (sinK / Math.max(h, 1e-6)) * N[1];
        const nzRaw = (cosK / Math.max(w, 1e-6)) * B[2] + (sinK / Math.max(h, 1e-6)) * N[2];
        const [nx, ny, nz] = vNorm([nxRaw, nyRaw, nzRaw], N);
        const param = (k / sides) + strandSeed;
        ring[k] = builder.addVertex(vx, vy, vz, nx, ny, nz, T[0], T[1], T[2], 2.0, ao, param, t);
      }
      rings[s] = ring;
    }

    // Tip apex at t = 1
    const tipT = tangs[segments];
    const tipIdx = builder.addVertex(
      pts[segments][0], pts[segments][1], pts[segments][2],
      tipT[0], tipT[1], tipT[2],
      tipT[0], tipT[1], tipT[2],
      2.0, 0.95, 0.5 + strandSeed, 1.0
    );

    // Collect representative mid-to-tip positions for Layer 4 hair-on-skin AO
    if (fringeCollector) {
      fringeCollector(pts[Math.floor(segments * 0.65)]);
      fringeCollector(pts[segments]);
    }

    // Connect rings (CCW outward)
    for (let s = 0; s < segments - 1; s++) {
      for (let k = 0; k < sides; k++) {
        const kNext = (k + 1) % sides;
        builder.addQuad(rings[s][k], rings[s][kNext], rings[s + 1][kNext], rings[s + 1][k]);
      }
    }
    const lastRing = rings[segments - 1];
    for (let k = 0; k < sides; k++) {
      const kNext = (k + 1) % sides;
      builder.addTri(lastRing[k], lastRing[kNext], tipIdx);
    }
  }

  function scalpAnchor(frame, uLat, vAP, loft = 0) {
    // uLat in [-1, 1] (left to right), vAP in [0, 1] (0=front hairline, 0.45=crown, 1=nape)
    const W = frame.cheekHalfW;
    const FH = frame.foreheadHalfW;
    const H = frame.faceLen;
    const hairlineY = frame.hairlineY;
    const crownY = hairlineY + 0.34 * H;
    const jawY = frame.jawY;

    const absU = Math.abs(uLat);
    const signU = uLat >= 0 ? 1 : -1;
    // Map vAP to sagittal arc: front hairline -> crown -> back nape
    let y, z;
    if (vAP <= 0.45) {
      const s = vAP / 0.45;
      y = lerp(hairlineY + 0.02 * H, crownY, Math.sin(s * Math.PI * 0.5));
      z = lerp(frame.hairlineZ + 0.14 * W, -0.34 * W, s);
    } else {
      const s = (vAP - 0.45) / 0.55;
      y = lerp(crownY, jawY + 0.18 * H, Math.pow(s, 1.2));
      z = lerp(-0.34 * W, -1.16 * W, Math.sin(s * Math.PI * 0.5)) + 0.22 * W * Math.pow(s, 2.5);
    }

    const sideW = lerp(FH * 1.02, 1.05 * W, smoothstep(0.0, 0.5, vAP)) *
      lerp(1.0, 0.80, smoothstep(0.65, 1.0, vAP));
    const latAngle = absU * (Math.PI * 0.46);
    const x = signU * sideW * Math.sin(latAngle);
    // Drop y gently as uLat moves toward the temples/ears
    const sideDrop = (1 - Math.cos(latAngle)) * (0.28 * H + 0.14 * H * smoothstep(0.3, 0.9, vAP));
    const yOut = y - sideDrop;
    const zPull = -0.18 * W * (1 - Math.cos(latAngle)) * (1 - vAP);
    const zOut = z + zPull;

    const headCenter = [0, hairlineY - 0.22 * H, -0.32 * W];
    const normal = vNorm([x - headCenter[0], yOut - headCenter[1], zOut - headCenter[2]], [0, 1, 0]);
    return {
      pos: vAdd([x, yOut, zOut], vScale(normal, loft)),
      normal,
      headCenter,
    };
  }

  function addHairStrandLayers(builder, frame, style, fringePoints) {
    const W = frame.cheekHalfW;
    const FH = frame.foreheadHalfW;
    const JW = frame.jawHalfW;
    const H = frame.faceLen;
    const hairlineY = frame.hairlineY;
    const bridgeY = frame.bridgeY;
    const jawY = frame.jawY;
    const chinY = frame.chinY;
    const crownY = hairlineY + 0.34 * H;
    const headCenter = [0, hairlineY - 0.22 * H, -0.32 * W];

    const id = style?.id || "side_part";
    const sketch = style?.sketch || "side_part";
    const fringe = style?.fringe || "partial";
    const sides = style?.sides || "soft";
    const length = style?.length || "short";
    const topTrait = clamp(style?.traits?.top ?? 0.5, 0, 1);
    const fhTrait = clamp(style?.traits?.forehead ?? 0.5, 0, 1);
    const jawTrait = clamp(style?.traits?.jaw ?? 0.3, 0, 1);

    const rng = mulberry32(hashString(`${id}:${sketch}:${length}:${fringe}:${sides}`));
    const collectFringe = (pt) => {
      if (pt[1] > jawY - 0.12 * H && pt[1] < hairlineY + 0.28 * H) {
        fringePoints.push(pt);
      }
    };

    const isLongNape = sketch === "wolf" || length === "long";
    const addStrand = (P0, P1, P2, P3, w0, w1, th, segs, curlParams, maxBackLoft = (isLongNape ? 0.30 : 0.09) * W) => {
      // Gently hug side/temple/posterior control points to cranial/nape ellipsoid so strands never poke off the ears or back
      const clampBackPt = (p, loftCap) => {
        if (p[2] > 0.04 * W) return p;
        const cx = 0, cy = hairlineY - 0.16 * H, cz = -0.32 * W;
        const dx = p[0] - cx, dy = p[1] - cy, dz = p[2] - cz;
        const neckTaper = p[1] < jawY ? smoothstep(chinY - 0.10 * H, jawY, p[1]) : 1.0;
        const rx = lerp(0.68 * W, 1.04 * W, neckTaper);
        const ry = 0.56 * H;
        const rz = lerp(0.58 * W, 0.92 * W, neckTaper);
        const ellipR = Math.hypot(dx / rx, dy / ry, dz / rz);
        if (ellipR <= 1.0) return p;
        const distOver = (ellipR - 1.0) * W;
        if (distOver <= loftCap) return p;
        const targetFactor = (1.0 + loftCap / W) / ellipR;
        return [cx + dx * targetFactor, cy + dy * targetFactor, cz + dz * targetFactor];
      };
      const cP1 = isLongNape ? P1 : clampBackPt(P1, maxBackLoft);
      const cP2 = clampBackPt(P2, maxBackLoft);
      const cP3 = clampBackPt(P3, maxBackLoft);
      addStrandTube(builder, P0, cP1, cP2, cP3, w0, w1, th, segs, 5, curlParams, rng(), headCenter, collectFringe);
    };

    // 1. BUZZ / CREW CUTS (~430 micro-tufts, segments=7 => ~38k total triangles)
    if (sketch === "buzz") {
      const count = 430;
      const isHighBuzz = id === "high_fade_buzz";
      const isMidCrew = id === "mid_fade_crew";
      const baseLen = isHighBuzz ? 0.11 * W : isMidCrew ? 0.25 * W : 0.21 * W;

      for (let i = 0; i < count; i++) {
        const uLat = (rng() * 2 - 1) * (isHighBuzz ? 0.88 : 0.94);
        const vAP = Math.pow(rng(), 0.92) * 0.86;
        const frontBoost = smoothstep(0.45, 0.0, vAP) * (isHighBuzz ? 0.03 * W : 0.12 * W);
        const len = (baseLen + frontBoost) * (0.75 + 0.5 * rng()) * (1 - 0.45 * Math.abs(uLat));
        const { pos: P0, normal: N } = scalpAnchor(frame, uLat, vAP, 0.008 * W);

        // Micro-tufts point outward & forward on top, slightly down/back on crown & sides
        const dirForward = vAP < 0.45 ? [0.10 * uLat, 0.35 + 0.45 * topTrait, 0.72] : [0.25 * uLat, -0.30, -0.75];
        const dir = vNorm(vAdd(vScale(N, 0.82), vScale(dirForward, 0.55)));
        const P1 = vAdd(P0, vScale(dir, len * 0.38));
        const P2 = vAdd(P0, vScale(dir, len * 0.74));
        const P3 = vAdd(P0, vScale(dir, len));
        addStrand(P0, P1, P2, P3, 0.036 * W, 0.020 * W, 0.020 * W, 7, null);
      }
      return;
    }

    // 2. CROP / TEXTURED FRINGE (360 strands radiating from crown whorl into forward bangs)
    if (sketch === "crop") {
      const count = 360;
      const isCaesar = id === "caesar_crop";
      const isMicro = id === "micro_textured_fringe";
      const isMorgan = id === "morgan_crop";
      const dropDepth = isCaesar ? 0.40 : isMicro ? 0.64 : isMorgan ? 0.62 : 0.52;
      const bangEndY = lerp(hairlineY, bridgeY, dropDepth);
      const clusters = isCaesar ? 14 : 9;

      for (let i = 0; i < count; i++) {
        const tier = i / count;
        const uLat = (rng() * 2 - 1) * (sides === "short" ? 0.88 : 0.98);
        const vAP = tier < 0.62 ? 0.04 + rng() * 0.52 : 0.50 + rng() * 0.42;
        const { pos: P0, normal: N } = scalpAnchor(frame, uLat, vAP, 0.015 * W);

        if (vAP <= 0.56) {
          // Cluster strands into textured forward locks
          const cIdx = Math.round(((uLat + 1) * 0.5) * clusters);
          const clusterU = (cIdx / clusters) * 2 - 1;
          const lockU = lerp(uLat, clusterU, isCaesar ? 0.35 : 0.58) + (rng() - 0.5) * 0.08;
          const morganGap = isMorgan && Math.abs(lockU) < 0.14 ? (lockU >= 0 ? 0.12 : -0.12) : 0;
          const targetX = (lockU + morganGap) * FH * 1.02;

          const startToFront = vAP < 0.20;
          const yEnd = startToFront
            ? bangEndY + (rng() - 0.5) * (isCaesar ? 0.04 * H : 0.12 * H) + Math.abs(lockU) * 0.06 * H
            : lerp(hairlineY + 0.08 * H, bangEndY + 0.10 * H, rng());
          const zEnd = frame.hairlineZ + 0.24 * W + 0.18 * frame.faceDepth * (1 - Math.abs(lockU));
          const P3 = [targetX, yEnd, zEnd];

          const loft = (0.08 + 0.12 * topTrait + (startToFront ? 0.06 : 0.02)) * W;
          const mid1 = vAdd(lerpVec(P0, P3, 0.33), vScale(N, loft));
          const mid2 = vAdd(lerpVec(P0, P3, 0.72), [0, 0.02 * H, 0.12 * W]);
          addStrand(P0, mid1, mid2, P3, 0.068 * W, 0.028 * W, 0.026 * W, 10, null);
        } else {
          // Back / temple short tapered layers hugging occiput tightly
          const len = (0.18 + 0.10 * rng()) * W;
          const downDir = vNorm([uLat * 0.25, -0.78, -0.58]);
          const P1 = vAdd(P0, vScale(vAdd(N, downDir), len * 0.26));
          const P2 = vAdd(P0, vScale(downDir, len * 0.65));
          const P3 = vAdd(P0, vScale(downDir, len));
          addStrand(P0, P1, P2, P3, 0.052 * W, 0.024 * W, 0.022 * W, 9, null, 0.04 * W);
        }
      }
      return;
    }

    // 3. SPIKY (350 strands grouped into energetic 45-65 deg upward-forward spikes)
    if (sketch === "spiky") {
      const count = 350;
      const isTall = id === "american_spiky";
      const spikeCount = 30;
      const spikeCenters = [];
      for (let s = 0; s < spikeCount; s++) {
        spikeCenters.push({
          u: (rng() * 2 - 1) * 0.78,
          v: 0.03 + rng() * 0.48,
          len: (isTall ? 0.56 : 0.44) * W * (0.75 + 0.5 * rng()),
        });
      }

      for (let i = 0; i < count; i++) {
        if (i < count * 0.72) {
          const sp = spikeCenters[i % spikeCount];
          const uLat = sp.u + (rng() - 0.5) * 0.12;
          const vAP = clamp(sp.v + (rng() - 0.5) * 0.10, 0.02, 0.58);
          const { pos: P0, normal: N } = scalpAnchor(frame, uLat, vAP, 0.014 * W);
          const spikeDir = vNorm([
            sp.u * 0.48,
            isTall ? 0.84 : 0.68,
            0.52 - 0.55 * sp.v,
          ]);
          const tipBase = scalpAnchor(frame, sp.u, sp.v, 0.02 * W).pos;
          const P3 = vAdd(tipBase, vScale(spikeDir, sp.len));
          const P1 = vAdd(P0, vScale(vNorm(vAdd(N, spikeDir)), sp.len * 0.36));
          const P2 = vAdd(lerpVec(P0, P3, 0.70), [0, 0.04 * W, 0]);
          addStrand(P0, P1, P2, P3, 0.058 * W, 0.016 * W, 0.026 * W, 10, null);
        } else {
          // Short tapered crown/back/sides
          const uLat = (rng() * 2 - 1) * 0.92;
          const vAP = 0.48 + rng() * 0.42;
          const { pos: P0, normal: N } = scalpAnchor(frame, uLat, vAP, 0.01 * W);
          const len = (0.24 + 0.16 * rng()) * W;
          const dir = vNorm([uLat * 0.35, -0.68, -0.55]);
          addStrand(P0, vAdd(P0, vScale(N, len * 0.35)), vAdd(P0, vScale(dir, len * 0.7)), vAdd(P0, vScale(dir, len)), 0.048 * W, 0.020 * W, 0.020 * W, 9, null);
        }
      }
      return;
    }

    // 4. QUIFF / POMPADOUR (350 strands with lifted S-arch front roll sweeping back)
    if (sketch === "quiff") {
      const count = 350;
      const isPomp = id === "vintage_pompadour";
      const isMedQuiff = id === "medium_textured_quiff";
      const archLift = (isPomp ? 0.64 : isMedQuiff ? 0.46 : 0.56) * W;

      for (let i = 0; i < count; i++) {
        const tier = i / count;
        const uLat = (rng() * 2 - 1) * (sides === "short" ? 0.85 : 0.96);
        const vAP = tier < 0.68 ? 0.02 + rng() * 0.48 : 0.46 + rng() * 0.44;
        const { pos: P0, normal: N } = scalpAnchor(frame, uLat, vAP, 0.018 * W);

        if (vAP <= 0.50) {
          const frontFactor = smoothstep(0.50, 0.0, vAP);
          const lift = archLift * (0.45 + 0.55 * frontFactor) * (1 - 0.45 * Math.abs(uLat));
          const sweepX = (isPomp ? 0.08 : 0.22) * W + (isPomp ? 0 : (rng() - 0.5) * 0.18 * W);
          const fwdRoll = isPomp ? 0.48 * W * frontFactor : 0.24 * W * frontFactor;

          const P1 = vAdd(P0, [0.06 * W, lift * 0.85, fwdRoll]);
          const P2 = vAdd(P0, [sweepX * 0.7, lift * 0.95, -0.35 * W + fwdRoll * 0.2]);
          const endAnchor = scalpAnchor(frame, clamp(uLat + 0.14, -0.95, 0.95), clamp(vAP + 0.38, 0.2, 0.85), 0.06 * W).pos;
          const P3 = [endAnchor[0] + sweepX * 0.4, endAnchor[1] + lift * 0.18, endAnchor[2]];
          addStrand(P0, P1, P2, P3, 0.060 * W, 0.028 * W, 0.028 * W, 11, null);
        } else {
          const len = (isMedQuiff ? 0.40 : 0.28) * W * (0.8 + 0.4 * rng());
          const dir = vNorm([uLat * 0.30, -0.75, -0.58]);
          addStrand(P0, vAdd(P0, vScale(N, len * 0.3)), vAdd(P0, vScale(dir, len * 0.7)), vAdd(P0, vScale(dir, len)), 0.052 * W, 0.024 * W, 0.022 * W, 10, null);
        }
      }
      return;
    }

    // 5. SLICK BACK (350 sleek parallel backward-sweeping ribbons)
    if (sketch === "slick_back") {
      const count = 350;
      for (let i = 0; i < count; i++) {
        const uLat = (rng() * 2 - 1) * 0.88;
        const vAP = rng() * 0.65;
        const { pos: P0, normal: N } = scalpAnchor(frame, uLat, vAP, 0.018 * W);
        const targetV = clamp(vAP + 0.42 + 0.15 * rng(), 0.35, 0.96);
        const end = scalpAnchor(frame, uLat * 0.86, targetV, 0.045 * W).pos;
        const lift = (0.28 * W + 0.12 * W * topTrait) * smoothstep(0.55, 0.0, vAP) * (1 - 0.4 * Math.abs(uLat));
        const P1 = vAdd(lerpVec(P0, end, 0.25), vScale(N, lift));
        const P2 = vAdd(lerpVec(P0, end, 0.68), [0, lift * 0.55, -0.10 * W]);
        addStrand(P0, P1, P2, end, 0.064 * W, 0.032 * W, 0.026 * W, 11, null);
      }
      return;
    }

    // 6. SIDE PART & KOREAN COMMA PART (360 strands with clear left-side part + sweep)
    if (sketch === "side_part") {
      const count = 360;
      const isComma = id === "korean_comma_part";
      const isPomade = id === "side_part_pomade";
      const partU = isComma ? -0.24 : -0.34;

      for (let i = 0; i < count; i++) {
        const tier = i / count;
        let uLat = (rng() * 2 - 1) * 0.96;
        // Keep strands slightly away from the exact part line so scalp trough stays crisp
        if (Math.abs(uLat - partU) < 0.045) uLat += uLat >= partU ? 0.055 : -0.055;
        const vAP = tier < 0.72 ? 0.02 + rng() * 0.58 : 0.55 + rng() * 0.38;
        const { pos: P0, normal: N } = scalpAnchor(frame, uLat, vAP, 0.016 * W);

        const isMajorSide = uLat > partU;
        if (vAP <= 0.62) {
          if (isMajorSide) {
            if (isComma && vAP < 0.22 && uLat < 0.35) {
              // Signature Korean C-hook comma fringe curving forward & inward toward nose bridge
              const lift = (0.22 + 0.14 * topTrait) * W;
              const P1 = vAdd(P0, [0.22 * W, lift, 0.18 * W]);
              const P2 = vAdd(P0, [0.30 * W, -0.04 * H, 0.34 * W]);
              const P3 = [0.05 * FH + (rng() - 0.5) * 0.14 * FH, lerp(hairlineY, bridgeY, 0.68), frame.hairlineZ + 0.30 * W];
              addStrand(P0, P1, P2, P3, 0.060 * W, 0.026 * W, 0.025 * W, 11, null);
            } else {
              // Lush lifted sweep to the subject's right (+X) and back
              const sweepU = clamp(uLat + 0.38 + 0.22 * rng(), -0.2, 0.98);
              const targetV = clamp(vAP + (isPomade ? 0.36 : 0.24), 0.15, 0.88);
              const end = scalpAnchor(frame, sweepU, targetV, 0.048 * W).pos;
              const lift = (isPomade ? 0.30 : 0.22) * W * smoothstep(0.55, 0.0, vAP);
              const P1 = vAdd(lerpVec(P0, end, 0.28), [0.10 * W, lift, isComma ? 0.10 * W : -0.04 * W]);
              const P2 = vAdd(lerpVec(P0, end, 0.68), [0.08 * W, lift * 0.45, 0]);
              addStrand(P0, P1, P2, end, 0.058 * W, 0.026 * W, 0.024 * W, 11, null);
            }
          } else {
            // Minor left side (-X): neat downward/backward taper above the ear (never stabbing ear)
            const sweepU = clamp(uLat - 0.14, -0.92, partU - 0.06);
            const dropY = (isComma ? 0.24 * H : 0.12 * H) * (1 - smoothstep(0.55, 0.85, Math.abs(uLat)));
            const end = scalpAnchor(frame, sweepU, clamp(vAP + 0.24, 0.15, 0.84), 0.032 * W).pos;
            end[1] = Math.max(bridgeY + 0.08 * H, end[1] - dropY * smoothstep(0.28, 0.0, vAP));
            if (isComma && vAP < 0.18 && Math.abs(uLat) < 0.65) end[2] += 0.12 * W;
            const P1 = vAdd(lerpVec(P0, end, 0.32), vScale(N, 0.08 * W));
            const P2 = lerpVec(P0, end, 0.70);
            addStrand(P0, P1, P2, end, 0.064 * W, 0.026 * W, 0.024 * W, 10, null);
          }
        } else {
          const len = (isComma ? 0.34 : 0.24) * W;
          const dir = vNorm([uLat * 0.20, -0.74, -0.58]);
          const pEnd = vAdd(P0, vScale(dir, len));
          pEnd[1] = Math.max(bridgeY + 0.04 * H, pEnd[1]);
          addStrand(P0, vAdd(P0, vScale(N, len * 0.28)), vAdd(P0, vScale(dir, len * 0.65)), pEnd, 0.054 * W, 0.024 * W, 0.022 * W, 10, null);
        }
      }
      return;
    }

    // 7. CURTAIN (360 center-parted dual waves framing temples / cheekbones / jaw)
    if (sketch === "curtain") {
      const count = 360;
      const isBracket = id === "korean_bracket_fringe";
      const isLong = id === "retro_long_curtain";
      const reachY = isBracket
        ? lerp(bridgeY, hairlineY, 0.28)
        : isLong ? jawY - 0.08 * H : lerp(bridgeY, jawY, 0.45);

      for (let i = 0; i < count; i++) {
        const tier = i / count;
        let uLat = (rng() * 2 - 1) * 0.96;
        if (Math.abs(uLat) < 0.05) uLat += uLat >= 0 ? 0.06 : -0.06;
        const sign = uLat >= 0 ? 1 : -1;
        const vAP = tier < 0.72 ? 0.02 + rng() * 0.56 : 0.54 + rng() * 0.38;
        const { pos: P0, normal: N } = scalpAnchor(frame, uLat, vAP, 0.016 * W);

        if (vAP <= 0.58) {
          const isFront = vAP < 0.28;
          const outFlare = isBracket ? 0.16 * W : 0.22 * W;
          const endX = isBracket && isFront
            ? sign * lerp(0.18 * FH, 0.85 * FH, Math.abs(uLat))
            : sign * lerp(0.78 * W, 1.12 * W, Math.abs(uLat));
          const endY = isFront
            ? reachY + (rng() - 0.5) * 0.12 * H
            : lerp(reachY, bridgeY + 0.05 * H, rng() * 0.5);
          const endZ = isFront
            ? frame.hairlineZ + (isBracket ? 0.32 * W : 0.16 * W) - Math.abs(uLat) * 0.22 * W
            : -0.20 * W - vAP * 0.65 * W;

          const P1 = vAdd(P0, [sign * outFlare * 0.8, 0.12 * W, isFront ? 0.18 * W : -0.06 * W]);
          const P2 = [
            endX + sign * (isBracket ? 0.18 * W : 0.10 * W),
            lerp(P0[1], endY, 0.58),
            lerp(P0[2], endZ, 0.62) + (isBracket && isFront ? 0.14 * W : 0),
          ];
          const P3 = [endX, endY, endZ];
          addStrand(P0, P1, P2, P3, 0.058 * W, 0.026 * W, 0.024 * W, isLong ? 12 : 11, null);
        } else {
          const len = (isLong ? 0.72 : 0.44) * W * (0.8 + 0.4 * rng());
          const dir = vNorm([sign * 0.22, -0.82, -0.45]);
          addStrand(P0, vAdd(P0, vScale(N, len * 0.25)), vAdd(P0, vScale(dir, len * 0.65)), vAdd(P0, vScale(dir, len)), 0.056 * W, 0.026 * W, 0.024 * W, 10, null);
        }
      }
      return;
    }

    // 8. WOLF / MULLET (380 multi-tier wispy crown + bangs + cheek sideburns + flared nape)
    if (sketch === "wolf") {
      const count = 380;
      const isLongWolf = id === "layered_wolf_cut";
      const napeBottomY = isLongWolf ? chinY - 0.22 * H : chinY - 0.08 * H;

      for (let i = 0; i < count; i++) {
        const tier = i / count;
        if (tier < 0.36) {
          // Choppy crown & wispy eyebrow-skimming bangs
          const uLat = (rng() * 2 - 1) * 0.88;
          const vAP = 0.04 + rng() * 0.44;
          const { pos: P0, normal: N } = scalpAnchor(frame, uLat, vAP, 0.016 * W);
          const P3 = [
            uLat * FH * 1.06 + (rng() - 0.5) * 0.12 * W,
            lerp(hairlineY, bridgeY, 0.55 + 0.30 * rng()),
            frame.hairlineZ + 0.26 * W * (1 - 0.6 * Math.abs(uLat)),
          ];
          const P1 = vAdd(lerpVec(P0, P3, 0.30), vScale(N, 0.16 * W));
          const P2 = vAdd(lerpVec(P0, P3, 0.70), [0, 0.03 * H, 0.08 * W]);
          addStrand(P0, P1, P2, P3, 0.056 * W, 0.020 * W, 0.024 * W, 10, null);
        } else if (tier < 0.60) {
          // Wispy cheek/jaw-framing sideburns & mid layers
          const sign = rng() < 0.5 ? 1 : -1;
          const uLat = sign * (0.68 + 0.28 * rng());
          const vAP = 0.15 + rng() * 0.40;
          const { pos: P0, normal: N } = scalpAnchor(frame, uLat, vAP, 0.014 * W);
          const endY = isLongWolf ? lerp(jawY, chinY, rng()) : lerp(bridgeY, jawY, rng());
          const P3 = [sign * lerp(JW * 1.08, W * 1.15, rng()), endY, -0.05 * W + (rng() - 0.5) * 0.22 * W];
          const P1 = vAdd(lerpVec(P0, P3, 0.32), [sign * 0.12 * W, 0.04 * W, 0]);
          const P2 = vAdd(lerpVec(P0, P3, 0.72), [sign * 0.08 * W, 0, 0]);
          addStrand(P0, P1, P2, P3, 0.054 * W, 0.018 * W, 0.022 * W, 11, null);
        } else {
          // Signature flared / flipped nape tail down neck
          const uLat = (rng() * 2 - 1) * 0.92;
          const vAP = 0.52 + rng() * 0.42;
          const { pos: P0, normal: N } = scalpAnchor(frame, uLat, vAP, 0.016 * W);
          const sign = uLat >= 0 ? 1 : -1;
          const endY = lerp(jawY - 0.04 * H, napeBottomY, Math.pow(rng(), 0.75));
          const flareX = sign * (0.28 + 0.55 * Math.abs(uLat)) * W * (isLongWolf ? 1.25 : 1.05);
          const flareBack = -0.78 * W - 0.34 * W * (1 - Math.abs(uLat));
          const P1 = vAdd(P0, [sign * 0.06 * W, -0.14 * H, -0.10 * W]);
          const P2 = [P0[0] * 0.92, lerp(P0[1], endY, 0.65), flareBack + 0.14 * W];
          const P3 = [flareX + sign * 0.18 * W, endY, flareBack - 0.16 * W];
          addStrand(P0, P1, P2, P3, 0.058 * W, 0.020 * W, 0.024 * W, 11, null);
        }
      }
      return;
    }

    // 9. CURLY / WAVY / COILY (320-340 helical 3D curl tubes across 5 distinct curl patterns)
    if (sketch === "curly") {
      const isCoily = id === "coily_drop_fade";
      const isShortCurly = id === "short_curly_taper";
      const isJPerm = id === "japanese_perm_short";
      const isLongCurls = id === "mens_long_curls";
      const count = isLongCurls ? 310 : 330;
      const segs = isLongCurls ? 13 : 12;

      const freq = isCoily ? 14.5 : isShortCurly ? 11.5 : isJPerm ? 8.0 : isLongCurls ? 11.5 : 7.5;
      const amp = (isCoily ? 0.056 : isShortCurly ? 0.068 : isJPerm ? 0.072 : isLongCurls ? 0.095 : 0.078) * W;

      for (let i = 0; i < count; i++) {
        const tier = i / count;
        const maxU = sides === "short" ? 0.88 : 0.96;
        const uLat = (rng() * 2 - 1) * maxU;
        const vAP = tier < 0.72 ? 0.02 + rng() * 0.56 : 0.52 + rng() * 0.40;
        const { pos: P0 } = scalpAnchor(frame, uLat, vAP, 0.018 * W);
        const curlParams = { freq: freq * (0.85 + 0.3 * rng()), amp, phase: rng() * Math.PI * 2 };

        if (isCoily) {
          // Upright spring coils on top with drop fade sides
          const len = (0.38 + 0.22 * topTrait + 0.14 * rng()) * W * (1 - 0.40 * Math.abs(uLat));
          const dir = vNorm([uLat * 0.25, 0.88, 0.22 - 0.55 * vAP]);
          const P1 = vAdd(P0, vScale(dir, len * 0.35));
          const P2 = vAdd(P0, vScale(dir, len * 0.70));
          const P3 = vAdd(P0, vScale(dir, len));
          addStrand(P0, P1, P2, P3, 0.038 * W, 0.024 * W, 0.022 * W, segs, curlParams);
        } else if (isLongCurls) {
          // Cascading shoulder-length curls draping around ears, jaw & neck
          const sign = uLat >= 0 ? 1 : -1;
          const isFront = vAP < 0.24 && Math.abs(uLat) < 0.55;
          const endY = isFront
            ? lerp(bridgeY, jawY, 0.4 + 0.5 * rng())
            : lerp(jawY - 0.05 * H, chinY - 0.26 * H, rng());
          const endX = sign * lerp(0.55 * W, 1.24 * W, Math.abs(uLat));
          const endZ = isFront
            ? frame.hairlineZ + 0.20 * W
            : lerp(0.05 * W, -1.05 * W, smoothstep(0.15, 0.90, vAP));
          const P1 = vAdd(P0, [sign * 0.22 * W, 0.10 * W, isFront ? 0.14 * W : -0.08 * W]);
          const P2 = [endX + sign * 0.12 * W, lerp(P0[1], endY, 0.55), lerp(P0[2], endZ, 0.55)];
          const P3 = [endX, endY, endZ];
          addStrand(P0, P1, P2, P3, 0.044 * W, 0.022 * W, 0.022 * W, segs, curlParams);
        } else {
          // Short/medium curly & Japanese perm waves spilling forward/outward
          const sign = uLat >= 0 ? 1 : -1;
          const isFront = vAP < 0.36;
          const bangDrop = isJPerm ? 0.65 : isShortCurly ? 0.55 : 0.45;
          const endY = isFront
            ? lerp(hairlineY, bridgeY, bangDrop + 0.25 * rng())
            : lerp(bridgeY, jawY, 0.35 * rng());
          const endX = (uLat + (isFront ? 0 : sign * 0.16)) * W * 1.06;
          const endZ = isFront
            ? frame.hairlineZ + 0.28 * W * (1 - 0.5 * Math.abs(uLat))
            : -0.22 * W - vAP * 0.68 * W;
          const P1 = vAdd(P0, [sign * 0.12 * W, 0.18 * W, isFront ? 0.18 * W : -0.10 * W]);
          const P2 = [lerp(P0[0], endX, 0.65), lerp(P0[1], endY, 0.48), lerp(P0[2], endZ, 0.60)];
          const P3 = [endX, endY, endZ];
          addStrand(P0, P1, P2, P3, 0.042 * W, 0.020 * W, 0.020 * W, segs, curlParams);
        }
      }
      return;
    }

    // 10. LONG LAYERS (japanese_long_layers & long_slick_half_up, 360 strands)
    {
      const count = 360;
      const isHalfUp = id === "long_slick_half_up";
      const bunCenter = [0, hairlineY + 0.06 * H, -1.16 * W];

      for (let i = 0; i < count; i++) {
        const tier = i / count;
        if (isHalfUp && tier < 0.48) {
          if (tier < 0.36) {
            // Top & upper-temple strands pulled taut into back crown knot
            const uLat = (rng() * 2 - 1) * 0.88;
            const vAP = rng() * 0.48;
            const { pos: P0, normal: N } = scalpAnchor(frame, uLat, vAP, 0.016 * W);
            const lift = 0.20 * W * smoothstep(0.45, 0.0, vAP);
            const P1 = vAdd(lerpVec(P0, bunCenter, 0.30), [0, lift, 0]);
            const P2 = vAdd(lerpVec(P0, bunCenter, 0.72), [0, lift * 0.4, 0]);
            addStrand(P0, P1, P2, bunCenter, 0.056 * W, 0.028 * W, 0.024 * W, 11, null);
          } else {
            // Coiled half-bun / tied tail at bunCenter
            const ang = (tier - 0.36) / 0.12 * Math.PI * 6;
            const rBun = 0.18 * W;
            const P0 = [bunCenter[0] + rBun * Math.cos(ang), bunCenter[1] + rBun * Math.sin(ang) * 0.8, bunCenter[2] - 0.04 * W];
            const P1 = [bunCenter[0] + rBun * Math.cos(ang + 1.0), bunCenter[1] + rBun * Math.sin(ang + 1.0), bunCenter[2] - 0.12 * W];
            const P2 = [bunCenter[0] + rBun * 0.8 * Math.cos(ang + 2.2), bunCenter[1] + rBun * 0.8 * Math.sin(ang + 2.2) - 0.08 * W, bunCenter[2] - 0.14 * W];
            const P3 = [bunCenter[0] + (rng() - 0.5) * 0.18 * W, bunCenter[1] - 0.34 * W, bunCenter[2] - 0.12 * W];
            addStrand(P0, P1, P2, P3, 0.058 * W, 0.026 * W, 0.026 * W, 10, null);
          }
        } else {
          // Loose layered lower / full draping locks down past ears & jaw
          let uLat = (rng() * 2 - 1) * 0.96;
          if (!isHalfUp && Math.abs(uLat) < 0.05) uLat += uLat >= 0 ? 0.06 : -0.06;
          const sign = uLat >= 0 ? 1 : -1;
          const vAP = isHalfUp ? 0.42 + rng() * 0.50 : rng() * 0.88;
          const { pos: P0, normal: N } = scalpAnchor(frame, uLat, vAP, 0.016 * W);
          const isFrontFace = !isHalfUp && vAP < 0.25;
          const endY = isFrontFace
            ? lerp(jawY, chinY - 0.04 * H, rng())
            : lerp(jawY - 0.10 * H, chinY - 0.30 * H, rng());
          const endX = sign * lerp(0.55 * W, 1.18 * W, Math.abs(uLat));
          const endZ = isFrontFace
            ? 0.08 * W + (rng() - 0.5) * 0.18 * W
            : lerp(-0.10 * W, -1.06 * W, smoothstep(0.20, 0.92, vAP));
          const P1 = vAdd(P0, [sign * 0.18 * W, 0.08 * W, isFrontFace ? 0.10 * W : -0.08 * W]);
          const P2 = [endX + sign * 0.08 * W, lerp(P0[1], endY, 0.55), lerp(P0[2], endZ, 0.55)];
          const P3 = [endX, endY, endZ];
          addStrand(P0, P1, P2, P3, 0.060 * W, 0.024 * W, 0.024 * W, 12, null);
        }
      }
    }
  }

  function lerpVec(a, b, t) {
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  }

  function applyHairContactShadowAO(headAttribs, headPositions, headVCount, frame, fringePoints) {
    if (!fringePoints.length) return;
    const W = frame.cheekHalfW;
    const minDist = 0.04 * W;
    const maxDist = 0.25 * W;
    const maxDistSq = maxDist * maxDist;

    // Downsample fringe points to at most ~220 representative samples for sub-2ms speed
    const step = Math.max(1, Math.floor(fringePoints.length / 220));
    const samples = [];
    for (let i = 0; i < fringePoints.length; i += step) samples.push(fringePoints[i]);

    for (let v = 0; v < headVCount; v++) {
      const o4 = v * 4;
      if (headAttribs[o4] >= 0.8) continue; // only shadow skin/face/neck/ears (matId < 0.8)
      const o3 = v * 3;
      const vx = headPositions[o3];
      const vy = headPositions[o3 + 1];
      const vz = headPositions[o3 + 2];
      if (vy < frame.jawY - 0.14 * frame.faceLen) continue;

      let dMinSq = maxDistSq;
      for (let s = 0; s < samples.length; s++) {
        const p = samples[s];
        const dx = vx - p[0], dy = vy - p[1], dz = vz - p[2];
        const dSq = dx * dx + dy * dy + dz * dz;
        if (dSq < dMinSq) dMinSq = dSq;
      }

      if (dMinSq < maxDistSq) {
        const d = Math.sqrt(dMinSq);
        const factor = smoothstep(minDist, maxDist, d);
        const shadowAo = 0.56 + 0.44 * factor;
        headAttribs[o4 + 1] = Math.min(headAttribs[o4 + 1], shadowAo);
      }
    }
  }

  function mergeHeadAndHair(head, headAttribs, hair) {
    const totalV = head.vCount + hair.vCount;
    const totalI = head.indices.length + hair.indices.length;

    const positions = new Float32Array(totalV * 3);
    const normals = new Float32Array(totalV * 3);
    const tangents = new Float32Array(totalV * 3);
    const attribs = new Float32Array(totalV * 4);
    const indices = new Uint32Array(totalI);

    positions.set(head.positions, 0);
    positions.set(hair.positions, head.vCount * 3);

    normals.set(head.normals, 0);
    normals.set(hair.normals, head.vCount * 3);

    tangents.set(head.tangents, 0);
    tangents.set(hair.tangents, head.vCount * 3);

    attribs.set(headAttribs, 0);
    attribs.set(hair.attribs, head.vCount * 4);

    indices.set(head.indices, 0);
    const vOffset = head.vCount;
    const iOffset = head.indices.length;
    for (let i = 0; i < hair.indices.length; i++) {
      indices[iOffset + i] = hair.indices[i] + vOffset;
    }

    return {
      positions,
      normals,
      tangents,
      attribs,
      indices,
      headFaces: head.fCount,
      hairFaces: hair.fCount,
      vertices: totalV,
      faces: head.fCount + hair.fCount,
    };
  }

  function buildHairstyleMesh(frame, style, options = {}) {
    const resolvedFrame = frame || buildHeadFrame(null, null, null);
    const head = options.head || buildCompletedHead(options.faceBuffer, resolvedFrame, options.points);
    const { fixedCenter, fixedSpan } = computeBounds(head.positions);

    if (options.showHair === false) {
      return {
        positions: head.positions,
        normals: head.normals,
        tangents: head.tangents,
        attribs: head.attribs,
        indices: head.indices,
        fixedCenter,
        fixedSpan,
        stats: {
          vertices: head.vCount,
          faces: head.fCount,
          headFaces: head.fCount,
          hairFaces: 0,
        },
      };
    }

    // Clone head attribs and head object view so Layer 1 & Layer 4 don't mutate cached head
    const headAttribs = new Float32Array(head.attribs);
    const headView = {
      ...head,
      attribs: headAttribs,
    };

    // Layer 1: Scalp Fade / Taper Shading (matId = 1.0)
    applyScalpFadeLayer(headView, resolvedFrame, style);

    // Layer 2 & Layer 3: Inner Dark Hair Volume Core + 300-440 3D Strand Tubes
    const hairBuilder = createMeshBuilder(32768, 147456);
    const coreRange = addVolumeCoreLayer(hairBuilder, resolvedFrame, style);
    const fringePoints = [];
    addHairStrandLayers(hairBuilder, resolvedFrame, style, fringePoints);
    const hair = hairBuilder.finish();

    // Recompute smooth outward normals on the volume core so parting trough walls shade accurately
    const coreNormals = computeSmoothNormals(
      hair.positions, hair.indices,
      coreRange.coreVStart, coreRange.coreVEnd,
      coreRange.coreFStart, coreRange.coreFEnd
    );
    for (let v = coreRange.coreVStart; v < coreRange.coreVEnd; v++) {
      const o = v * 3;
      hair.normals[o] = coreNormals[o];
      hair.normals[o + 1] = coreNormals[o + 1];
      hair.normals[o + 2] = coreNormals[o + 2];
    }

    // Layer 4: Hair-on-Skin Contact Shadow (AO)
    applyHairContactShadowAO(headAttribs, head.positions, head.vCount, resolvedFrame, fringePoints);

    const merged = mergeHeadAndHair(head, headAttribs, hair);
    return {
      positions: merged.positions,
      normals: merged.normals,
      tangents: merged.tangents,
      attribs: merged.attribs,
      indices: merged.indices,
      fixedCenter,
      fixedSpan,
      stats: {
        vertices: merged.vertices,
        faces: merged.faces,
        headFaces: merged.headFaces,
        hairFaces: merged.hairFaces,
      },
    };
  }

  // ---------------------------------------------------------------------------
  // 5. Unified Scene Builder
  // ---------------------------------------------------------------------------
  function buildScene({
    faceBuffer = null,
    points = null,
    frontDimensions = null,
    depthFeatures = null,
    style = null,
    showHair = true,
  } = {}) {
    const frame = buildHeadFrame(points, frontDimensions, depthFeatures);
    const head = buildCompletedHead(faceBuffer, frame, points);
    return buildHairstyleMesh(frame, style, {
      head,
      faceBuffer,
      points,
      showHair,
    });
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
