const IDENTITY = [1, 0, 0, 0, 1, 0, 0, 0, 1];
const DEPTH_SCALE = 0.55;
const PICK_RANGE = 16777215;

const HAIR_PRESETS = {
  black: {base: [0.185, 0.190, 0.215], sheen: [0.62, 0.66, 0.74]},
  espresso: {base: [0.26, 0.175, 0.12], sheen: [0.70, 0.50, 0.35]},
  ash: {base: [0.31, 0.29, 0.28], sheen: [0.70, 0.66, 0.62]},
};

function shader(gl, kind, source) {
  const handle = gl.createShader(kind);
  gl.shaderSource(handle, source);
  gl.compileShader(handle);
  if (!gl.getShaderParameter(handle, gl.COMPILE_STATUS)) {
    throw new Error(gl.getShaderInfoLog(handle));
  }
  return handle;
}

function program(gl) {
  const handle = gl.createProgram();
  const vertex = shader(gl, gl.VERTEX_SHADER, `#version 300 es
    layout(location=0) in vec3 aPosition;
    layout(location=1) in vec3 aNormal;
    layout(location=2) in vec3 aTangent;
    layout(location=3) in vec4 aMeta;
    layout(location=4) in vec2 aUV;

    uniform mat3 rotation;
    uniform vec2 screenScale, pan;
    uniform float depthScale;
    uniform vec3 uDomeCenter;

    out vec3 positionInView;
    out vec3 normalInView;
    out vec3 tangentInView;
    out vec3 domeNormalInView;
    out vec3 vModelPos;
    out vec4 vMeta;
    out vec2 vUV;

    vec3 safeNormalize(vec3 v, vec3 fallback) {
      float len = length(v);
      return len > 1e-6 ? v / len : fallback;
    }

    void main() {
      positionInView = rotation * aPosition;
      normalInView = safeNormalize(rotation * aNormal, vec3(0.0, 0.0, 1.0));
      tangentInView = safeNormalize(rotation * aTangent, vec3(0.0, 1.0, 0.0));
      domeNormalInView = safeNormalize(rotation * (aPosition - uDomeCenter), vec3(0.0, 0.4, 0.9));
      vModelPos = aPosition;
      vMeta = aMeta;
      vUV = aUV;
      gl_Position = vec4(positionInView.xy * screenScale + pan,
                         -positionInView.z * depthScale, 1.0);
    }`);
  const fragment = shader(gl, gl.FRAGMENT_SHADER, `#version 300 es
    precision highp float;
    precision highp int;

    uniform bool picking;
    uniform int skinMode;
    uniform int uRenderPass;
    uniform bool uHasHairAlpha;
    uniform sampler2D uHairTex;
    uniform vec3 hairBaseColor;
    uniform vec3 hairSheenColor;

    in vec3 positionInView;
    in vec3 normalInView;
    in vec3 tangentInView;
    in vec3 domeNormalInView;
    in vec3 vModelPos;
    in vec4 vMeta;
    in vec2 vUV;

    out vec4 color;

    vec3 safeNormalize(vec3 v, vec3 fallback) {
      float len = length(v);
      return len > 1e-6 ? v / len : fallback;
    }

    float hash31(vec3 p) {
      p = fract(p * 0.1031);
      p += dot(p, p.yzx + 33.33);
      return fract((p.x + p.y) * p.z);
    }

    vec3 shadeSkin(vec3 N, vec3 L, vec3 L2, vec3 V, float rim, float matId, float ao) {
      vec3 H = normalize(L + V);
      if (skinMode == 1) {
        vec3 jade = vec3(0.85, 0.90, 0.87);
        float keyDiff = max(0.0, dot(N, L));
        float fillDiff = max(0.0, dot(N, L2));
        float spec = pow(max(0.0, dot(N, H)), 36.0) * 0.14;
        vec3 lit = jade * (0.29 + 0.61 * keyDiff + 0.22 * fillDiff)
                 + vec3(0.95, 0.98, 0.96) * spec
                 + vec3(0.88, 0.94, 0.91) * rim * 0.18;
        return lit * ao;
      }

      float faceWarmth = 1.0 - smoothstep(0.18, 0.28, matId);
      vec3 skinBase = mix(vec3(0.89, 0.73, 0.65), vec3(0.90, 0.73, 0.65), faceWarmth);
      float ndl = dot(N, L);
      float wrapDiff = clamp((ndl + 0.36) / 1.36, 0.0, 1.0);
      float fillDiff = max(0.0, dot(N, L2));
      vec3 sss = vec3(0.95, 0.44, 0.30) * pow(max(1e-4, 1.0 - abs(ndl)), 2.2) * 0.15;
      float spec = pow(max(0.0, dot(N, H)), 28.0) * 0.10;
      vec3 rimCol = vec3(0.96, 0.88, 0.84) * rim * 0.15;
      vec3 lit = skinBase * (0.25 + 0.64 * wrapDiff + 0.24 * fillDiff)
               + sss
               + vec3(1.0, 0.96, 0.92) * spec
               + rimCol;
      return lit * ao;
    }

    void main() {
      float matId = vMeta.x;
      float ao = vMeta.y;
      float param = vMeta.z;
      float strandV = vMeta.w;
      vec4 hairTex = texture(uHairTex, vUV);

      if (picking) {
        if (matId >= 1.5 && uHasHairAlpha && hairTex.a < 0.35) discard;
        uint n = uint(round(gl_FragCoord.z * 16777215.0));
        color = vec4(float(n & 255u), float((n >> 8) & 255u),
                     float((n >> 16) & 255u), 255.0) / 255.0;
        return;
      }

      float outAlpha = 1.0;
      if (uRenderPass == 0) {
        if (matId >= 1.5 && uHasHairAlpha && hairTex.a < 0.45) discard;
      } else {
        if (matId < 1.5 || !uHasHairAlpha) discard;
        if (hairTex.a < 0.06 || hairTex.a >= 0.62) discard;
        outAlpha = smoothstep(0.06, 0.56, hairTex.a) * 0.92;
      }

      vec3 N = safeNormalize(normalInView, vec3(0.0, 0.0, 1.0));
      if (!gl_FrontFacing) N = -N;
      vec3 T = safeNormalize(tangentInView, vec3(0.0, 1.0, 0.0));
      vec3 V = vec3(0.0, 0.0, 1.0);
      vec3 L = normalize(vec3(-0.34, 0.62, 0.71));
      vec3 L2 = normalize(vec3(0.68, 0.20, 0.50));
      vec3 L3 = normalize(vec3(0.0, 0.92, -0.38));

      vec3 col;
      if (matId < 0.8) {
        float rim = pow(max(1e-4, 1.0 - max(0.0, N.z)), 2.8);
        col = shadeSkin(N, L, L2, V, rim, matId, ao);
      } else if (matId < 1.5) {
        float rim = pow(max(1e-4, 1.0 - max(0.0, N.z)), 2.8);
        vec3 skinCol = shadeSkin(N, L, L2, V, rim, 0.0, 1.0);
        vec3 gridPos = vModelPos * 140.0;
        vec3 cell = floor(gridPos);
        vec3 local = fract(gridPos) - 0.5;
        float h = hash31(cell);
        float density = clamp(param, 0.0, 1.0);
        float dotMask = smoothstep(0.54, 0.18, length(local));
        float follicle = dotMask * step(1.0 - density * 0.88, h);
        float blend = clamp(density * 0.46 + follicle * 0.46 * density, 0.0, 0.88);
        vec3 stubbleTint = skinMode == 1 ? mix(vec3(0.32, 0.36, 0.35), hairBaseColor, 0.45) : hairBaseColor;
        float stubbleLit = 0.36 + 0.54 * max(0.0, dot(N, L)) + 0.16 * max(0.0, dot(N, L2));
        vec3 stubbleCol = stubbleTint * stubbleLit + hairSheenColor * rim * 0.12;
        col = mix(skinCol, stubbleCol, blend) * ao;
      } else {
        vec3 domeN = safeNormalize(domeNormalInView, N);
        N = safeNormalize(mix(N, domeN, 0.48), N);
        float rim = pow(max(1e-4, 1.0 - max(0.0, N.z)), 2.5);

        float fiberLum = uHasHairAlpha ? clamp(hairTex.r, 0.38, 1.25) : clamp(hairTex.r, 0.48, 1.20);
        vec3 H1 = normalize(L + V);
        vec3 T1 = safeNormalize(T + (-0.10) * N, T);
        vec3 T2 = safeNormalize(T + 0.18 * N, T);
        float d1 = clamp(dot(T1, H1), -1.0, 1.0);
        float d2 = clamp(dot(T2, H1), -1.0, 1.0);
        float spec1 = pow(max(1e-4, sqrt(max(0.0, 1.0 - d1 * d1))), 48.0);
        float spec2 = pow(max(1e-4, sqrt(max(0.0, 1.0 - d2 * d2))), 12.0);

        float crownFill = 0.14 * clamp((dot(N, L3) + 0.40) / 1.40, 0.0, 1.0);
        float diff = 0.36
                   + 0.54 * clamp((dot(N, L) + 0.48) / 1.48, 0.0, 1.0)
                   + 0.22 * max(0.0, dot(N, L2))
                   + crownFill;
        vec3 baseCol = hairBaseColor * diff * fiberLum * ao;
        vec3 specCol = (hairSheenColor * spec1 * 0.54
                      + mix(hairBaseColor, hairSheenColor, 0.65) * spec2 * 0.32)
                      * (0.40 + 0.60 * fiberLum) * ao;
        vec3 hairRim = mix(hairBaseColor, hairSheenColor, 0.56) * rim * 0.28 * ao;
        col = baseCol + specCol + hairRim;
      }

      col = pow(clamp(col, 0.0, 1.0), vec3(1.0 / 1.08));
      color = vec4(col, outAlpha);
    }`);
  gl.attachShader(handle, vertex);
  gl.attachShader(handle, fragment);
  gl.linkProgram(handle);
  gl.deleteShader(vertex);
  gl.deleteShader(fragment);
  if (!gl.getProgramParameter(handle, gl.LINK_STATUS)) {
    throw new Error(gl.getProgramInfoLog(handle));
  }
  return handle;
}

function turn(rotation, axis, angle) {
  const next = [...rotation];
  const a = (axis + 1) % 3;
  const b = (axis + 2) % 3;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  for (let column = 0; column < 9; column += 3) {
    next[column + a] = cos * rotation[column + a] - sin * rotation[column + b];
    next[column + b] = sin * rotation[column + a] + cos * rotation[column + b];
  }
  return next;
}

function turntableMatrix(yaw, pitch) {
  const cy = Math.cos(yaw);
  const sy = Math.sin(yaw);
  const cx = Math.cos(pitch);
  const sx = Math.sin(pitch);
  return [
    cy, sx * sy, -cx * sy,
    0, cx, sx,
    sy, -sx * cy, cx * cy,
  ];
}

function computeBounds(coords) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < coords.length; i += 1) {
    const axis = i % 3;
    if (coords[i] < min[axis]) min[axis] = coords[i];
    if (coords[i] > max[axis]) max[axis] = coords[i];
  }
  const center = min.map((low, axis) => (low + max[axis]) / 2);
  const span = Math.max(...max.map((high, axis) => high - min[axis]));
  return {center, span};
}

function computeVertexNormals(positions, indices) {
  const normals = new Float32Array(positions.length);
  for (let i = 0; i < indices.length; i += 3) {
    const i0 = indices[i] * 3;
    const i1 = indices[i + 1] * 3;
    const i2 = indices[i + 2] * 3;
    const ax = positions[i1] - positions[i0];
    const ay = positions[i1 + 1] - positions[i0 + 1];
    const az = positions[i1 + 2] - positions[i0 + 2];
    const bx = positions[i2] - positions[i0];
    const by = positions[i2 + 1] - positions[i0 + 1];
    const bz = positions[i2 + 2] - positions[i0 + 2];
    const nx = ay * bz - az * by;
    const ny = az * bx - ax * bz;
    const nz = ax * by - ay * bx;
    normals[i0] += nx;
    normals[i0 + 1] += ny;
    normals[i0 + 2] += nz;
    normals[i1] += nx;
    normals[i1 + 1] += ny;
    normals[i1 + 2] += nz;
    normals[i2] += nx;
    normals[i2 + 1] += ny;
    normals[i2 + 2] += nz;
  }
  for (let i = 0; i < normals.length; i += 3) {
    const nx = normals[i];
    const ny = normals[i + 1];
    const nz = normals[i + 2];
    const len = Math.hypot(nx, ny, nz);
    if (len > 1e-8) {
      normals[i] = nx / len;
      normals[i + 1] = ny / len;
      normals[i + 2] = nz / len;
    } else {
      normals[i] = 0;
      normals[i + 1] = 0;
      normals[i + 2] = 1;
    }
  }
  return normals;
}

export class MeshView {
  constructor(canvas) {
    this.canvas = canvas;
    this.skinMode = 0;
    this.hairColorKey = "black";
    this.turntableMode = false;
    this.center = [0, 0, 0];
    this.span = 1;
    this.domeCenterNorm = [0, 0.15, -0.15];
    this.hasHairAlpha = false;
    this.hairTexKey = null;
    this._animFrame = null;
    this.reset();
    this.count = 0;
  }

  prepare() {
    if (this.gl) return;
    const gl = this.canvas.getContext("webgl2", {
      antialias: true,
      alpha: true,
      powerPreference: "high-performance",
    });
    if (!gl) throw new Error("当前浏览器无法启用 WebGL 2，无法预览三维网格。");
    const handle = program(gl);
    this.gl = gl;
    this.uniforms = Object.fromEntries(
      [
        "rotation",
        "screenScale",
        "pan",
        "depthScale",
        "picking",
        "skinMode",
        "uRenderPass",
        "uHasHairAlpha",
        "uHairTex",
        "uDomeCenter",
        "hairBaseColor",
        "hairSheenColor",
      ].map(name => [name, gl.getUniformLocation(handle, name)])
    );
    this.positionBuffer = gl.createBuffer();
    this.normalBuffer = gl.createBuffer();
    this.tangentBuffer = gl.createBuffer();
    this.attribBuffer = gl.createBuffer();
    this.uvBuffer = gl.createBuffer();
    this.indexBuffer = gl.createBuffer();
    this.vertices = this.positionBuffer;
    this.faces = this.indexBuffer;

    gl.useProgram(handle);
    gl.enable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    gl.disable(gl.DITHER);

    const bindAttrib = (buffer, location, size) => {
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.enableVertexAttribArray(location);
      gl.vertexAttribPointer(location, size, gl.FLOAT, false, 0, 0);
    };
    bindAttrib(this.positionBuffer, 0, 3);
    bindAttrib(this.normalBuffer, 1, 3);
    bindAttrib(this.tangentBuffer, 2, 3);
    bindAttrib(this.attribBuffer, 3, 4);
    bindAttrib(this.uvBuffer, 4, 2);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.indexBuffer);

    this.textures = new Map();
    this.fallbackTex = this.createFallbackTexture();
    gl.uniform1i(this.uniforms.uHairTex, 0);
    this.preloadHairTextures();
  }

  createFallbackTexture() {
    const gl = this.gl;
    const size = 64;
    const data = new Uint8Array(size * size * 4);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const lum = Math.round(186 + 22 * Math.sin(x * 1.15 + Math.sin(y * 0.25) * 1.6));
        const i = (y * size + x) * 4;
        data[i] = lum;
        data[i + 1] = lum;
        data[i + 2] = lum;
        data[i + 3] = 255;
      }
    }
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, size, size, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
    return tex;
  }

  preloadHairTextures() {
    if (typeof Hair3DAssets === "undefined" || !Hair3DAssets.textures) return;
    const gl = this.gl;
    for (const [key, src] of Object.entries(Hair3DAssets.textures)) {
      if (this.textures.has(key)) continue;
      const img = new Image();
      img.onload = () => {
        if (!this.gl) return;
        const tex = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
        gl.generateMipmap(gl.TEXTURE_2D);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
        this.textures.set(key, tex);
        if (this.hairTexKey === key && this.count > 0) {
          this.draw();
        }
      };
      img.src = src;
    }
  }

  uploadBuffers(positions, normals, tangents, attribs, uvs, indices) {
    const gl = this.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.positionBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, positions, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.normalBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, normals, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.tangentBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, tangents, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.attribBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, attribs, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.uvBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, uvs, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.indexBuffer);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
  }

  load(buffer) {
    this.prepare();
    const header = new DataView(buffer);
    const vertices = header.getUint32(0, true);
    const faces = header.getUint32(4, true);
    if (buffer.byteLength !== 8 + (vertices + faces) * 12) {
      throw new Error("无法读取网格预览数据。");
    }
    const coords = new Float32Array(buffer, 8, vertices * 3);
    const triangles = new Uint32Array(buffer, 8 + vertices * 12, faces * 3);
    const {center, span} = computeBounds(coords);
    if (!(span > 0)) throw new Error("网格尺寸无效。");
    this.center = center;
    this.span = span;
    this.domeCenterNorm = [0, 0, 0];
    this.hasHairAlpha = false;
    this.hairTexKey = null;

    const normPos = new Float32Array(coords.length);
    const invHalfSpan = 2 / this.span;
    for (let i = 0; i < coords.length; i += 1) {
      normPos[i] = (coords[i] - this.center[i % 3]) * invHalfSpan;
    }

    const normals = computeVertexNormals(normPos, triangles);
    const tangents = new Float32Array(vertices * 3);
    for (let i = 1; i < tangents.length; i += 3) tangents[i] = 1;

    const attribs = new Float32Array(vertices * 4);
    for (let i = 0; i < attribs.length; i += 4) {
      attribs[i] = 0.0;
      attribs[i + 1] = 1.0;
    }
    const uvs = new Float32Array(vertices * 2);

    this.uploadBuffers(normPos, normals, tangents, attribs, uvs, triangles);
    this.count = triangles.length;
    this.reset();
    return {vertices, faces};
  }

  loadScene(scene, {keepView = false} = {}) {
    this.prepare();
    const {positions, normals, tangents, attribs, uvs, indices, fixedCenter, fixedSpan, domeCenter, hasHairAlpha, hairTexKey} = scene;
    const hasFixedCenter = Boolean(fixedCenter && fixedCenter.length >= 3);
    const hasFixedSpan = typeof fixedSpan === "number" && fixedSpan > 0;
    const bounds = (hasFixedCenter && hasFixedSpan) ? null : computeBounds(positions);
    this.center = hasFixedCenter
      ? [fixedCenter[0], fixedCenter[1], fixedCenter[2]]
      : bounds.center;
    this.span = hasFixedSpan ? fixedSpan : bounds.span;
    if (!(this.span > 0)) throw new Error("网格尺寸无效。");

    const normPos = new Float32Array(positions.length);
    const invHalfSpan = 2 / this.span;
    for (let i = 0; i < positions.length; i += 1) {
      normPos[i] = (positions[i] - this.center[i % 3]) * invHalfSpan;
    }
    this.domeCenterNorm = domeCenter
      ? [
          (domeCenter[0] - this.center[0]) * invHalfSpan,
          (domeCenter[1] - this.center[1]) * invHalfSpan,
          (domeCenter[2] - this.center[2]) * invHalfSpan,
        ]
      : [0, 0.15, -0.15];
    this.hairTexKey = hairTexKey || null;
    this.hasHairAlpha = Boolean(hasHairAlpha);

    const toF32 = arr => (arr instanceof Float32Array ? arr : new Float32Array(arr));
    const uvArray = uvs ? toF32(uvs) : new Float32Array((positions.length / 3) * 2);
    const idxArray = indices instanceof Uint32Array ? indices : new Uint32Array(indices);
    this.uploadBuffers(normPos, toF32(normals), toF32(tangents), toF32(attribs), uvArray, idxArray);
    this.count = idxArray.length;
    if (!keepView) this.reset();
    return {vertices: positions.length / 3, faces: idxArray.length / 3};
  }

  setAppearance({skinMode, hairColor} = {}) {
    if (skinMode !== undefined) {
      this.skinMode = Number(skinMode) === 1 ? 1 : 0;
    }
    if (hairColor !== undefined) {
      this.hairColorKey = hairColor;
    }
  }

  cancelAnimation() {
    if (this._animFrame != null) {
      cancelAnimationFrame(this._animFrame);
      this._animFrame = null;
    }
  }

  setViewAngle(yawRad, pitchRad = -0.06) {
    this.cancelAnimation();
    this.yaw = yawRad;
    this.pitch = pitchRad;
    this.matrix = turntableMatrix(yawRad, pitchRad);
    this.pan = [0, 0];
  }

  animateToAngle(yawRad, pitchRad = -0.06, durationMs = 620) {
    this.cancelAnimation();
    const reduced = typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
    if (reduced || durationMs <= 0) {
      this.setViewAngle(yawRad, pitchRad);
      this.draw();
      return;
    }
    const startYaw = this.yaw;
    const startPitch = this.pitch;
    const startPan = [this.pan[0], this.pan[1]];
    let deltaYaw = yawRad - startYaw;
    while (deltaYaw > Math.PI) deltaYaw -= Math.PI * 2;
    while (deltaYaw < -Math.PI) deltaYaw += Math.PI * 2;
    const deltaPitch = pitchRad - startPitch;
    const startTime = performance.now();

    const step = (now) => {
      if (this._animFrame == null) return;
      const t = Math.min(1, (now - startTime) / durationMs);
      const ease = 1 - Math.pow(1 - t, 4);
      this.yaw = startYaw + deltaYaw * ease;
      this.pitch = startPitch + deltaPitch * ease;
      this.pan = [startPan[0] * (1 - ease), startPan[1] * (1 - ease)];
      this.matrix = turntableMatrix(this.yaw, this.pitch);
      this.draw();
      if (t < 1) {
        this._animFrame = requestAnimationFrame(step);
      } else {
        this._animFrame = null;
      }
    };
    this._animFrame = requestAnimationFrame(step);
  }

  reset() {
    this.cancelAnimation();
    this.matrix = [...IDENTITY];
    this.zoom = 1;
    this.pan = [0, 0];
    this.yaw = 0;
    this.pitch = 0;
  }

  rotate(axis, angle) {
    this.matrix = turn(this.matrix, axis, angle);
  }

  drag(dx, dy, pan) {
    if (pan) {
      const w = this.canvas.clientWidth || this.canvas.width || 1;
      const h = this.canvas.clientHeight || this.canvas.height || 1;
      this.pan[0] += 2 * dx / w;
      this.pan[1] -= 2 * dy / h;
    } else if (this.turntableMode) {
      this.yaw += dx * 0.009;
      this.pitch = Math.max(-0.85, Math.min(0.85, this.pitch + dy * 0.009));
      this.matrix = turntableMatrix(this.yaw, this.pitch);
    } else {
      this.rotate(1, dx * 0.009);
      this.rotate(0, dy * 0.009);
    }
  }

  attachControls(element, {onChange, turntable = true} = {}) {
    this.turntableMode = Boolean(turntable);
    const pointers = new Map();
    let lastPinchDist = 0;
    const prevTouchAction = element.style.touchAction;
    element.style.touchAction = "none";

    const getPinchDist = () => {
      const iter = pointers.values();
      const a = iter.next().value;
      const b = iter.next().value;
      if (!a || !b) return 0;
      return Math.hypot(b.x - a.x, b.y - a.y);
    };

    const onPointerDown = (e) => {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      this.cancelAnimation();
      try {
        element.setPointerCapture?.(e.pointerId);
      } catch {}
      pointers.set(e.pointerId, {x: e.clientX, y: e.clientY});
      if (pointers.size === 2) {
        lastPinchDist = getPinchDist();
      }
    };

    const onPointerMove = (e) => {
      if (!pointers.has(e.pointerId)) return;
      const prev = pointers.get(e.pointerId);
      const curr = {x: e.clientX, y: e.clientY};
      pointers.set(e.pointerId, curr);

      if (pointers.size === 1) {
        const dx = curr.x - prev.x;
        const dy = curr.y - prev.y;
        if (dx !== 0 || dy !== 0) {
          this.drag(dx, dy, e.shiftKey);
          this.draw();
          onChange?.();
        }
      } else if (pointers.size >= 2) {
        const dist = getPinchDist();
        if (lastPinchDist > 0 && dist > 0) {
          this.zoom = Math.max(0.55, Math.min(2.8, this.zoom * (dist / lastPinchDist)));
          this.draw();
          onChange?.();
        }
        lastPinchDist = dist;
      }
    };

    const onPointerEnd = (e) => {
      pointers.delete(e.pointerId);
      try {
        element.releasePointerCapture?.(e.pointerId);
      } catch {}
      if (pointers.size < 2) {
        lastPinchDist = 0;
      }
    };

    const onWheel = (e) => {
      e.preventDefault();
      const factor = Math.exp(-e.deltaY * 0.0015);
      this.zoom = Math.max(0.55, Math.min(2.8, this.zoom * factor));
      this.draw();
      onChange?.();
    };

    element.addEventListener("pointerdown", onPointerDown);
    element.addEventListener("pointermove", onPointerMove);
    element.addEventListener("pointerup", onPointerEnd);
    element.addEventListener("pointercancel", onPointerEnd);
    element.addEventListener("wheel", onWheel, {passive: false});

    return () => {
      element.removeEventListener("pointerdown", onPointerDown);
      element.removeEventListener("pointermove", onPointerMove);
      element.removeEventListener("pointerup", onPointerEnd);
      element.removeEventListener("pointercancel", onPointerEnd);
      element.removeEventListener("wheel", onWheel);
      pointers.clear();
      element.style.touchAction = prevTouchAction;
    };
  }

  scale() {
    const {width, height} = this.canvas;
    const base = 0.86 * this.zoom * Math.min(width, height);
    return [base / width, base / height];
  }

  draw({picking = false, visible = true} = {}) {
    const gl = this.gl;
    if (!gl) return;
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    gl.depthFunc(gl.LESS);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    if (!visible || !this.count) return;
    const u = this.uniforms;
    const hair = HAIR_PRESETS[this.hairColorKey] || HAIR_PRESETS.black;
    const tex = (this.hairTexKey && this.textures?.get(this.hairTexKey)) || this.fallbackTex;
    const hasAlpha = this.hasHairAlpha && Boolean(this.hairTexKey && this.textures?.get(this.hairTexKey));
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.uniformMatrix3fv(u.rotation, false, this.matrix);
    gl.uniform2fv(u.screenScale, this.scale());
    gl.uniform2fv(u.pan, this.pan);
    gl.uniform1f(u.depthScale, DEPTH_SCALE);
    gl.uniform1i(u.picking, Number(picking));
    gl.uniform1i(u.skinMode, this.skinMode);
    gl.uniform1i(u.uHasHairAlpha, Number(hasAlpha));
    gl.uniform3fv(u.uDomeCenter, this.domeCenterNorm);
    gl.uniform3fv(u.hairBaseColor, hair.base);
    gl.uniform3fv(u.hairSheenColor, hair.sheen);

    // Pass 0: Opaque head + hair cutout (depth write ON)
    gl.uniform1i(u.uRenderPass, 0);
    gl.drawElements(gl.TRIANGLES, this.count, gl.UNSIGNED_INT, 0);

    // Pass 1: Soft feathered hair strand edges (depth test LEQUAL, depth write OFF)
    if (!picking && hasAlpha) {
      gl.depthFunc(gl.LEQUAL);
      gl.depthMask(false);
      gl.enable(gl.BLEND);
      gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.uniform1i(u.uRenderPass, 1);
      gl.drawElements(gl.TRIANGLES, this.count, gl.UNSIGNED_INT, 0);
      gl.depthMask(true);
      gl.disable(gl.BLEND);
      gl.depthFunc(gl.LESS);
    }
  }

  project(point) {
    const v = point.map((x, i) => (x - this.center[i]) * 2 / this.span);
    const m = this.matrix;
    const [sx, sy] = this.scale();
    const x = (v[0] * m[0] + v[1] * m[3] + v[2] * m[6]) * sx + this.pan[0];
    const y = (v[0] * m[1] + v[1] * m[4] + v[2] * m[7]) * sy + this.pan[1];
    return [(x + 1) / 2 * this.canvas.width, (1 - y) / 2 * this.canvas.height];
  }

  pick(x, y) {
    const {width, height} = this.canvas;
    if (x < 0 || y < 0 || x >= width || y >= height) return null;
    this.draw({picking: true});
    const pixel = new Uint8Array(4);
    this.gl.readPixels(Math.floor(x), height - 1 - Math.floor(y), 1, 1,
      this.gl.RGBA, this.gl.UNSIGNED_BYTE, pixel);
    this.draw();
    if (!pixel[3]) return null;
    const depth = (pixel[0] + 256 * pixel[1] + 65536 * pixel[2]) / PICK_RANGE;
    const [sx, sy] = this.scale();
    const vx = ((Math.floor(x) + 0.5) / width * 2 - 1 - this.pan[0]) / sx;
    const vy = (1 - (Math.floor(y) + 0.5) / height * 2 - this.pan[1]) / sy;
    const vz = (1 - 2 * depth) / DEPTH_SCALE;
    const m = this.matrix;
    return this.center.map((center, i) =>
      center + (m[3 * i] * vx + m[3 * i + 1] * vy + m[3 * i + 2] * vz) * this.span / 2
    );
  }
}
