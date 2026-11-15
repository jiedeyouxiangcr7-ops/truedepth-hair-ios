const IDENTITY = [1, 0, 0, 0, 1, 0, 0, 0, 1];
const DEPTH_SCALE = 0.55;
const PICK_RANGE = 16777215;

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
    layout(location=0) in vec3 position;
    uniform mat3 rotation;
    uniform vec2 screenScale, pan;
    uniform float depthScale;
    out vec3 positionInView;
    void main() {
      positionInView = rotation * position;
      gl_Position = vec4(positionInView.xy * screenScale + pan,
                         -positionInView.z * depthScale, 1.0);
    }`);
  const fragment = shader(gl, gl.FRAGMENT_SHADER, `#version 300 es
    precision highp float;
    precision highp int;
    uniform bool picking;
    uniform vec3 surfaceColor;
    in vec3 positionInView;
    out vec4 color;
    void main() {
      if (picking) {
        uint n = uint(round(gl_FragCoord.z * 16777215.0));
        color = vec4(float(n & 255u), float((n >> 8) & 255u),
                     float((n >> 16) & 255u), 255.0) / 255.0;
      } else {
        vec3 normal = normalize(cross(dFdx(positionInView), dFdy(positionInView)));
        vec3 light = normalize(vec3(-0.38, 0.65, 0.67));
        float brightness = 0.36 + 0.64 * max(0.0, dot(normal, light));
        color = vec4(surfaceColor * brightness, 1.0);
      }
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

export class MeshView {
  constructor(canvas) {
    this.canvas = canvas;
    this.reset();
    this.count = 0;
  }

  prepare() {
    if (this.gl) return;
    const gl = this.canvas.getContext("webgl2", {antialias: false, alpha: true});
    if (!gl) throw new Error("当前浏览器无法启用 WebGL 2，无法预览三维网格。");
    const handle = program(gl);
    this.gl = gl;
    this.uniforms = Object.fromEntries(
      ["rotation", "screenScale", "pan", "depthScale", "picking", "surfaceColor"]
        .map(name => [name, gl.getUniformLocation(handle, name)])
    );
    this.vertices = gl.createBuffer();
    this.faces = gl.createBuffer();
    gl.useProgram(handle);
    gl.enable(gl.DEPTH_TEST);
    gl.disable(gl.DITHER);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vertices);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.faces);
  }

  load(buffer, baseFaces) {
    this.prepare();
    const header = new DataView(buffer);
    const vertices = header.getUint32(0, true);
    const faces = header.getUint32(4, true);
    if (buffer.byteLength !== 8 + (vertices + faces) * 12) {
      throw new Error("无法读取网格预览数据。");
    }
    const coords = new Float32Array(buffer, 8, vertices * 3);
    const triangles = new Uint32Array(buffer, 8 + vertices * 12, faces * 3);
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < coords.length; i += 1) {
      const axis = i % 3;
      min[axis] = Math.min(min[axis], coords[i]);
      max[axis] = Math.max(max[axis], coords[i]);
    }
    this.center = min.map((low, axis) => (low + max[axis]) / 2);
    this.span = Math.max(...max.map((high, axis) => high - min[axis]));
    if (!(this.span > 0)) throw new Error("网格尺寸无效。");
    for (let i = 0; i < coords.length; i += 1) {
      coords[i] = (coords[i] - this.center[i % 3]) * 2 / this.span;
    }
    const gl = this.gl;
    gl.bufferData(gl.ARRAY_BUFFER, coords, gl.STATIC_DRAW);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, triangles, gl.STATIC_DRAW);
    this.count = triangles.length;
    this.baseCount = baseFaces === undefined ? this.count : baseFaces * 3;
    this.reset();
    return {vertices, faces};
  }

  reset() {
    this.matrix = [...IDENTITY];
    this.zoom = 1;
    this.pan = [0, 0];
  }

  rotate(axis, angle) {
    this.matrix = turn(this.matrix, axis, angle);
  }

  drag(dx, dy, pan) {
    if (pan) {
      this.pan[0] += 2 * dx / this.canvas.clientWidth;
      this.pan[1] -= 2 * dy / this.canvas.clientHeight;
    } else {
      this.rotate(1, dx * 0.009);
      this.rotate(0, dy * 0.009);
    }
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
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    if (!visible || !this.count) return;
    const u = this.uniforms;
    gl.uniformMatrix3fv(u.rotation, false, this.matrix);
    gl.uniform2fv(u.screenScale, this.scale());
    gl.uniform2fv(u.pan, this.pan);
    gl.uniform1f(u.depthScale, DEPTH_SCALE);
    gl.uniform1i(u.picking, Number(picking));
    gl.uniform3f(u.surfaceColor, 0.71, 0.85, 0.76);
    gl.drawElements(gl.TRIANGLES, picking ? this.count : this.baseCount, gl.UNSIGNED_INT, 0);
    if (!picking && this.baseCount < this.count) {
      gl.uniform3f(u.surfaceColor, 0.25, 0.89, 0.89);
      gl.drawElements(gl.TRIANGLES, this.count - this.baseCount, gl.UNSIGNED_INT, this.baseCount * 4);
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
