import argparse
import io
import json
import math
import struct
import threading
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import numpy as np
from plyfile import PlyData, PlyParseError

from face_adapter import FOREHEAD_POINTS, shape_recommendations


ROOT = Path(__file__).resolve().parent
LIMIT = 120 * 1024 * 1024
LANDMARKS = ("cheek_l", "cheek_r", "jaw_l", "jaw_r", "bridge", "chin")
ASSETS = {
    "/": ("index.html", "text/html; charset=utf-8"),
    "/style.css": ("style.css", "text/css; charset=utf-8"),
    "/locale.js": ("locale.js", "text/javascript; charset=utf-8"),
    "/hairstyles.json": ("hairstyles.json", "application/json; charset=utf-8"),
    "/app.js": ("app.js", "text/javascript; charset=utf-8"),
    "/viewer.js": ("viewer.js", "text/javascript; charset=utf-8"),
}


def mesh_bytes(vertices, triangles):
    vertices = np.asarray(vertices, dtype="<f4")
    triangles = np.asarray(triangles, dtype="<u4")
    return (
        struct.pack("<II", len(vertices), len(triangles))
        + vertices.tobytes()
        + triangles.tobytes()
    )


def read_ply(data):
    if not data.startswith((b"ply\n", b"ply\r\n")):
        raise ValueError("请选择真正的 PLY 文件。")
    # Bound the declared element counts before the parser allocates arrays.
    header, separator, _ = data[:65536].partition(b"end_header")
    if not separator:
        raise ValueError("PLY 文件头缺失或过长。")
    for line in header.splitlines():
        parts = line.split()
        if parts and parts[0] == b"element" and (
            len(parts) != 3 or not 0 <= int(parts[2]) <= 4_000_000
        ):
            raise ValueError("PLY 元素数量无效或超出原型限制。")
    mesh = PlyData.read(io.BytesIO(data), mmap=False)
    if "vertex" not in mesh or "face" not in mesh:
        raise ValueError("需要带有网格面的 PLY。请重新导出网格。")
    vertex = mesh["vertex"].data
    if not {"x", "y", "z"} <= set(vertex.dtype.names):
        raise ValueError("PLY 顶点缺少 x、y 或 z 坐标。")
    xyz = np.column_stack((vertex["x"], vertex["y"], vertex["z"]))
    if len(xyz) < 3 or not np.isfinite(xyz).all() or np.abs(xyz).max() > 1e9:
        raise ValueError("PLY 顶点坐标无效。")
    faces = mesh["face"].data
    index_name = next((key for key in ("vertex_indices", "vertex_index")
                       if key in faces.dtype.names), None)
    if index_name is None or len(faces) == 0:
        raise ValueError("PLY 没有可用的网格面。")
    indices = faces[index_name]
    sizes = np.fromiter(map(len, indices), dtype=np.int64, count=len(faces))
    if sizes.min() < 3 or sizes.max() > 4:
        raise ValueError("此原型支持三角面和四边面。请先将其他多边形三角化。")
    flattened = np.concatenate(indices)
    if flattened.dtype.kind not in "iu" or flattened.min() < 0 or flattened.max() >= len(xyz):
        raise ValueError("PLY 网格面的顶点索引无效。")
    if sizes.min() == sizes.max() == 3:
        triangles = flattened.reshape(-1, 3)
    else:
        offsets = np.cumsum(sizes) - sizes
        first = flattened[offsets]
        third = flattened[offsets + 2]
        triangles = np.column_stack((first, flattened[offsets + 1], third))
        quads = sizes == 4
        extra = np.column_stack((first[quads], third[quads], flattened[offsets[quads] + 3]))
        triangles = np.vstack((triangles, extra))
    if np.ptp(xyz, axis=0).max() <= 0:
        raise ValueError("PLY 没有可显示的几何尺寸。")
    return mesh_bytes(xyz, triangles)


def sample_mesh():
    vertices = []
    triangles = []
    rings, segments = 62, 120
    for row in range(rings + 1):
        radius = row / rings
        for col in range(segments):
            angle = 2 * math.pi * col / segments
            u, v = radius * math.cos(angle), radius * math.sin(angle)
            width = 1 + 0.09 * v - 0.13 * max(-v, 0)
            x, y = 0.077 * u * width, 0.104 * v
            dome = 0.038 * (1 - radius ** 2) ** 0.62
            nose = 0.032 * math.exp(-((x / 0.015) ** 2) - ((y + 0.007) / 0.032) ** 2)
            sockets = -0.010 * math.exp(-((abs(x) - 0.032) / 0.018) ** 2
                                        - ((y - 0.024) / 0.014) ** 2)
            mouth = -0.003 * math.exp(-(x / 0.027) ** 2 - ((y + 0.048) / 0.004) ** 2)
            lips = 0.009 * math.exp(-(x / 0.031) ** 2 - ((y + 0.050) / 0.016) ** 2)
            chin = 0.010 * math.exp(-(x / 0.038) ** 2 - ((y + 0.079) / 0.015) ** 2)
            vertices.append((x, y, dome + nose + sockets + lips + mouth + chin))
            if row:
                a = (row - 1) * segments + col
                b = (row - 1) * segments + (col + 1) % segments
                triangles.extend(((a, a + segments, b + segments), (a, b + segments, b)))
    return mesh_bytes(vertices, triangles)


def analyze(payload):
    mode = payload.get("mode")
    unit = payload.get("unit")
    if mode == "mesh" and unit in ("m", "cm", "mm"):
        dimension = 3
        scale = {"m": 1000, "cm": 10, "mm": 1}[unit]
        output_unit = "mm"
    elif mode == "photo" and unit == "px":
        dimension, scale, output_unit = 2, 1, "px"
    else:
        raise ValueError("数据来源或单位无效。")
    points = payload.get("points")
    if not isinstance(points, dict):
        raise ValueError("需要面部标记坐标。")
    for key in (*LANDMARKS, *FOREHEAD_POINTS):
        if key in FOREHEAD_POINTS and key not in points:
            continue
        point = points.get(key)
        if (not isinstance(point, list) or len(point) != dimension
                or any(type(n) not in (int, float) or abs(n) > 1e9 or not math.isfinite(n)
                       for n in point)):
            raise ValueError("坐标无效。请标记全部六个基础部位，再检查额头标记。")

    cheek = math.dist(points["cheek_l"], points["cheek_r"]) * scale
    jaw = math.dist(points["jaw_l"], points["jaw_r"]) * scale
    height = math.dist(points["bridge"], points["chin"]) * scale
    if min(cheek, jaw, height) <= 1e-6:
        raise ValueError("有一组标记重合，请重新选点。")
    height_ratio, jaw_ratio = height / cheek, jaw / cheek
    recommendation = shape_recommendations(
        {key: points[key] for key in (*LANDMARKS, *FOREHEAD_POINTS) if key in points},
        scale, jaw_ratio, payload,
    )
    hair_type = payload.get("hairType", "any")
    density = payload.get("density", "any")
    care = payload.get("care", "any")
    tips = list(recommendation.get("tips", []))
    if hair_type in ("curly", "coily"):
        tips.append("卷发剪短前可和发型师确认干发长度，预留回缩空间。")
    if density == "low":
        tips.append("发量偏少时可保留发尾厚度，避免过度打薄。")
    if care == "low":
        tips.append("打理时间有限时，可按自然发流选长度和层次。")
    return {
        "mode": mode, "inputUnit": unit, "unit": output_unit,
        "dimensions": {"cheek": cheek, "jaw": jaw, "height": height},
        "ratios": {"height": height_ratio, "jaw": jaw_ratio},
        **recommendation,
        "tips": tips,
    }


class Handler(BaseHTTPRequestHandler):
    def log_message(self, format, *args):
        pass

    def respond(self, status, content, mime):
        self.send_response(status)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(content)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Security-Policy",
                         "default-src 'self'; img-src 'self' blob:; style-src 'self'; object-src 'none'; frame-ancestors 'none'")
        self.end_headers()
        self.wfile.write(content)

    def send_json(self, status, data):
        self.respond(status, json.dumps(data, ensure_ascii=False, allow_nan=False).encode(),
                     "application/json; charset=utf-8")

    def do_GET(self):
        if self.path in ASSETS:
            file, mime = ASSETS[self.path]
            self.respond(200, (ROOT / file).read_bytes(), mime)
        elif self.path == "/api/demo":
            self.respond(200, sample_mesh(), "application/octet-stream")
        elif self.path == "/favicon.ico":
            self.respond(204, b"", "image/x-icon")
        else:
            self.send_json(404, {"error": "地址不存在。"})

    def do_POST(self):
        routes = {
            "/api/mesh": (LIMIT, "application/octet-stream"),
            "/api/analyze": (16384, "application/json"),
        }
        if self.path not in routes:
            self.send_json(404, {"error": "地址不存在。"})
            return
        limit, content_type = routes[self.path]
        origin = self.headers.get("Origin")
        expected = f"http://127.0.0.1:{self.server.server_address[1]}"
        if ((origin and origin != expected)
                or self.headers.get("Host") != expected.removeprefix("http://")
                or self.headers.get_content_type() != content_type):
            self.send_json(403, {"error": "请从本机工具页面提交。"})
            return
        self.connection.settimeout(30)
        try:
            size = int(self.headers.get("Content-Length", "0"))
            if not 0 < size <= limit:
                self.send_json(413, {"error": "文件为空或超出大小限制（PLY 最大 120 MiB）。"})
                return
            data = self.rfile.read(size)
            if len(data) != size:
                raise ValueError("数据未传完整。请重试。")
            if self.path == "/api/mesh":
                self.respond(200, read_ply(data), "application/octet-stream")
            else:
                payload = json.loads(data)
                if not isinstance(payload, dict):
                    raise ValueError("测量数据格式无效。")
                self.send_json(200, analyze(payload))
        except (ValueError, TypeError, OverflowError, PlyParseError, IndexError, OSError) as exc:
            detail = str(exc)
            if not detail or detail.isascii():
                detail = "无法读取文件或计算测量。请检查文件格式和标记后重试。"
            self.send_json(400, {"error": detail})


def main():
    parser = argparse.ArgumentParser(description="TrueDepth 发型原型")
    parser.add_argument("--port", type=int, default=0, help="本地端口，默认自动分配")
    parser.add_argument("--no-browser", action="store_true")
    args = parser.parse_args()
    with ThreadingHTTPServer(("127.0.0.1", args.port), Handler) as server:
        url = f"http://127.0.0.1:{server.server_address[1]}/"
        print(f"打开 {url} · 关闭此窗口即可停止", flush=True)
        if not args.no_browser:
            threading.Timer(0.3, webbrowser.open, args=(url,)).start()
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
