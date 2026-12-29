import {MeshView} from "/viewer.js";

const {text: tx, choose: bi} = globalThis.HairLocale;
const byId = id => document.getElementById(id);
const offline = globalThis.TrueDepthOffline;
let desktopCatalog;
const native = globalThis.webkit?.messageHandlers?.documentActions;
const overlay = byId("overlay");
const context = overlay.getContext("2d");
const viewer = new MeshView(byId("mesh-canvas"));
const marks = [
  ["cheek_l", tx("左颧部"), tx("颧骨外侧")],
  ["cheek_r", tx("右颧部"), tx("颧骨外侧")],
  ["jaw_l", tx("左下颌角"), tx("下颌轮廓转折")],
  ["jaw_r", tx("右下颌角"), tx("下颌轮廓转折")],
  ["bridge", tx("鼻根"), tx("两眼之间")],
  ["chin", tx("下巴尖"), tx("下巴中线最低点")],
  ["forehead_l", tx("左上额"), tx("上额轮廓外缘")],
  ["forehead_r", tx("右上额"), tx("上额轮廓外缘")],
  ["forehead_top", tx("额头上缘中点"), tx("额头中线靠发际处")],
];
const baseCount = 6;
const marksReady = () => marks.slice(0, nativeScan ? marks.length : baseCount)
  .every(([key]) => key in points);
const rescanRequired = () => nativeScan && !marksReady();
const canRescanForehead = () => rescanRequired() && Boolean(measureNativeForehead) &&
  marks.slice(0, baseCount).every(([key]) => key in points);
const metrics = [
  [tx("颧宽"), "dimensions", "cheek"],
  [tx("下颌宽"), "dimensions", "jaw"],
  [tx("鼻根至下巴"), "dimensions", "height"],
  [tx("长度 / 颧宽"), "ratios", "height"],
  [tx("下颌宽 / 颧宽"), "ratios", "jaw"],
];
const preferences = {
  length: "length", hairType: "hair-type", density: "density", care: "care",
  shapeOverride: "shape-override", fringe: "fringe", sides: "sides", headProfile: "head-profile",
};
let mode = null;
let sourceName = "";
let demo = false;
let nativeScan = false;
let hairFlow = null;
let photo = null;
let points = {};
let measureNativeForehead = null;
const autoForeheadSides = new Set();
let selected = 0;
let pointer = null;
let panMode = false;
let current = null;
let latestMeshBuffer = null;
let latestOpticalMetrics = null;
let layoutInput = null;
let regionInput = null;
let latestFaceTexture = null;
let latestFaceUVs = null;
let latestSkinTone = null;
let samples = [];
let sourceRequest = 0;
let analysisRequest = 0;
const activeOverlayPointers = new Map();
let lastOverlayPinchDist = 0;

function status(message, error = false) {
  byId("status").textContent = message;
  byId("status").classList.toggle("error", error);
}

function node(tag, value) {
  const element = document.createElement(tag);
  element.textContent = value;
  return element;
}

const markButtons = marks.map(([, name, hint], i) => {
  const item = node("li", "");
  const button = node("button", "");
  button.className = "landmark";
  button.type = "button";
  const number = node("span", i + 1);
  number.className = "number";
  button.append(number, node("span", name), node("small", hint));
  button.addEventListener("click", () => {
    selected = i;
    updateMarks();
    status(tx("在画布中点击") + name + tx("。"));
  });
  item.append(button);
  byId(i < baseCount ? "landmarks" : "forehead-landmarks").append(item);
  return button;
});

function updateMarks() {
  const retry = rescanRequired();
  markButtons.forEach((button, i) => {
    const set = Boolean(points[marks[i][0]]);
    button.disabled = !mode || retry;
    button.setAttribute("aria-pressed", String(Boolean(mode) && i === selected));
    button.lastChild.textContent = set ? (retry ? tx("已标记") : tx("已标记 · 可重选")) : marks[i][2];
  });
  byId("clear-marks").disabled = retry || !Object.keys(points).length;
  byId("calculate").disabled = !marksReady();
  byId("scan-retry").hidden = !retry;
  if (retry) {
    const missing = marks.flatMap(([key], i) => (key in points ? [] : [i + 1]));
    const foreheadOnly = canRescanForehead();
    byId("rescan-face").textContent = foreheadOnly ? tx("补扫额头") : tx("重新扫描");
    byId("scan-retry-message").textContent = tx("本次扫描缺少第 ") + missing.join(tx("、")) +
      (foreheadOnly ? tx(" 点。已保留脸模。请拨开刘海，让头发和额头的交界完整露出，再补扫额头。")
        : tx(" 点。请拨开刘海，让头发和额头的交界完整露出，再重新扫描。"));
  }
}

function photoBounds() {
  const scale = Math.min(overlay.width / photo.width, overlay.height / photo.height);
  return {
    scale,
    left: (overlay.width - photo.width * scale) / 2,
    top: (overlay.height - photo.height * scale) / 2,
  };
}

function draw() {
  viewer.draw({visible: mode === "mesh"});
  context.clearRect(0, 0, overlay.width, overlay.height);
  const photoView = mode === "photo" ? photoBounds() : null;
  if (photoView) {
    const {left, top, scale} = photoView;
    context.drawImage(photo, left, top, photo.width * scale, photo.height * scale);
  }
  if (nativeScan) return;
  const dpr = overlay.width / overlay.clientWidth;
  for (let i = 0; i < marks.length; i += 1) {
    const point = points[marks[i][0]];
    if (!point) continue;
    const [x, y] = photoView
      ? [photoView.left + point[0] * photoView.scale, photoView.top + point[1] * photoView.scale]
      : viewer.project(point);
    context.beginPath();
    context.arc(x, y, 8.5 * dpr, 0, 2 * Math.PI);
    context.fillStyle = "#f7ae77";
    context.fill();
    context.strokeStyle = "#172b29";
    context.lineWidth = 1.5 * dpr;
    context.stroke();
    context.font = "bold " + 11 * dpr + "px system-ui";
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.fillStyle = "#172b29";
    context.fillText(String(i + 1), x, y + 0.5 * dpr);
  }
}

function format(value, unit) {
  return value.toFixed(unit ? 1 : 3) + (unit ? " " + unit : "");
}

const briefLabels = {
  front: tx("前额和刘海"), top: tx("顶部"), sides: tx("耳周和鬓角"), back: tx("后颈"), styling: tx("日常打理"),
};
const factorLabels = {
  top: tx("脸长与顶部"), forehead: tx("额宽与前额覆盖"), jaw: tx("下颌附近体积"), face_shape: tx("脸型"),
  length: tx("长度"), texture: tx("发质"), density: tx("发量"), maintenance: tx("打理"), fringe: tx("刘海"), sides: tx("两侧"),
  temple_balance: tx("太阳穴衔接"), corner_balance: tx("额角修饰"),
  depth_balance: tx("三维立体轮廓"), head_profile: tx("自选头型"),
};

const sketchPaths = {
  buzz: "M22 28 C22 15 42 15 42 28 C42 22 22 22 22 28 Z",
  crop: "M20 29 C20 14 44 14 44 29 L41 26 L37 28 L33 25 L29 28 L25 26 Z",
  spiky: "M20 29 L23 18 L27 22 L32 12 L37 22 L41 18 L44 29 C40 24 24 24 20 29 Z",
  side_part: "M20 30 C19 15 44 13 44 29 C40 23 31 20 24 25 L20 30 Z M26 17 L28 24",
  quiff: "M21 29 C19 16 27 10 38 13 C44 15 45 22 43 29 C38 23 26 23 21 29 Z",
  slick_back: "M21 29 C21 15 35 12 43 18 C45 21 44 26 43 29 C39 21 25 21 21 29 Z",
  curtain: "M19 34 C19 14 45 14 45 34 L41 34 C41 25 36 22 32 27 C28 22 23 25 23 34 Z",
  wolf: "M18 39 C18 14 46 14 46 39 L43 44 L40 37 C40 26 36 23 32 26 C28 23 24 26 24 37 L21 44 Z",
  curly: "M20 30 C17 24 20 16 26 15 C29 11 36 11 39 15 C45 16 47 24 44 30 C40 24 24 24 20 30 Z",
  long_layers: "M18 44 C18 14 46 14 46 44 L41 44 C41 30 38 24 32 26 C26 24 23 30 23 44 Z",
};

function renderSketch(key) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 64 64");
  svg.setAttribute("class", "style-sketch");
  svg.setAttribute("aria-hidden", "true");
  const head = document.createElementNS(ns, "path");
  head.setAttribute("d", "M22 29 C22 44 26 52 32 52 C38 52 42 44 42 29");
  head.setAttribute("fill", "none");
  head.setAttribute("stroke", "#60756e");
  head.setAttribute("stroke-width", "2.2");
  head.setAttribute("stroke-linecap", "round");
  const hair = document.createElementNS(ns, "path");
  hair.setAttribute("d", sketchPaths[key] || sketchPaths.side_part);
  hair.setAttribute("fill", "#076452");
  hair.setAttribute("fill-opacity", "0.85");
  hair.setAttribute("stroke", "#076452");
  hair.setAttribute("stroke-width", "1.6");
  hair.setAttribute("stroke-linejoin", "round");
  svg.append(head, hair);
  return svg;
}

function renderBrief(style, expanded) {
  const details = node("details", "");
  details.className = "haircut-brief";
  details.open = expanded;
  details.append(node("summary", tx("理发师沟通单 · 打理") + style.maintenance));
  const grid = node("dl", "");
  grid.className = "brief-grid";
  const lines = [style.name];
  for (const [key, label] of Object.entries(briefLabels)) {
    grid.append(node("dt", label), node("dd", style.brief[key]));
    lines.push(label + tx("：") + style.brief[key]);
  }
  details.append(grid);
  if (style.considerations.length) {
    const notes = node("p", style.considerations.join(" "));
    notes.className = "style-notes";
    details.append(notes);
    lines.push(...style.considerations);
  }
  const factors = Object.entries(style.breakdown)
    .map(([key, value]) => factorLabels[key] + " " + value.toFixed(1));
  const breakdown = node("p", tx("排序分拆　") + factors.join(" · "));
  breakdown.className = "score-breakdown";
  details.append(breakdown);
  const copy = node("button", tx("复制给理发师"));
  copy.type = "button";
  copy.addEventListener("click", async () => {
    try {
      const text = lines.join("\n");
      if (native) native.postMessage({action: "copy", text});
      else await navigator.clipboard.writeText(text);
      copy.textContent = tx("已复制");
    } catch {
      copy.textContent = tx("请选中文字复制");
    }
  });
  details.append(copy);
  return details;
}

function updateResults() {
  byId("metrics").replaceChildren(...metrics.map(([label, group, key]) => {
    const card = node("div", "");
    card.className = "metric";
    const value = current ? format(current[group][key], group === "dimensions" ? current.unit : "") : "—";
    card.append(node("span", label), node("strong", value));
    return card;
  }));
  const localized = HairLocale.report(current);
  const shape = localized?.faceShape;
  const automatic = shape?.automatic;
  let shapeStatus = rescanRequired()
    ? (canRescanForehead() ? tx("请补扫额头，完成本次测量。") : tx("本次扫描的标记不齐，请重新扫描。"))
    : tx("补齐额头三点可自动判断脸型，也可以手动指定。");
  if (current?.engine === "basic") shapeStatus = tx("已按基础轮廓和填写的偏好推荐。补齐额头三点可以加入全脸长、额宽和脸型。");
  if (shape) {
    shapeStatus = tx("脸型参考 · ") + shape.name + (shape.source === "manual" ? tx("（手动指定）") : tx("（几何估计）"));
    if (automatic?.ambiguous) shapeStatus += tx(" · 自动候选接近：") + automatic.name + tx("、") + automatic.runnerUpName;
    else if (shape.source === "manual" && automatic) shapeStatus += tx(" · 自动候选 ") + automatic.name;
  }
  byId("shape-status").textContent = shapeStatus;
  const ratios = current?.frontRatios;
  byId("front-ratios").hidden = !ratios;
  byId("front-ratios").textContent = ratios
    ? tx("正面比例 · 全脸长 / 颧宽 ") + format(ratios.length_to_width) +
      tx(" · 额宽 / 颧宽 ") + format(ratios.forehead_to_cheek) +
      tx(" · 下颌宽 / 颧宽 ") + format(ratios.jaw_to_cheek)
    : "";
  const options = localized?.recommendations ?? [];
  const close = options.length >= 2 && Math.abs(options[0].score - options[1].score) <= 2;
  byId("style-margin").textContent = close ? tx("前两款的排序分接近，可以先按想留的长度或刘海方向选。") : "";
  byId("style-margin").hidden = !close;
  const rows = options.map((style, i) => {
    const item = node("li", "");
    const reason = node("p", style.reason);
    reason.className = "style-reason";
    item.append(node("strong", (i + 1) + ". " + style.name), reason);
    if (style.fit) item.append(node("p", style.fit));
    if (style.brief) item.append(renderBrief(style, i === 0));
    return item;
  });
  byId("recommendations").replaceChildren(...rows);
  byId("tips").replaceChildren(...(localized?.tips ?? []).map(tip => node("li", tip)));
  byId("add-compare").disabled = !current;
  byId("export-report").disabled = !current && !samples.length;
  hairFlow?.render(current);
}

function invalidateResult() {
  analysisRequest += 1;
  current = null;
  updateResults();
}

function setSource(newMode, name, detail, isDemo = false, isNativeScan = false) {
  mode = newMode;
  sourceName = name;
  demo = isDemo;
  nativeScan = isNativeScan;
  latestOpticalMetrics = null;
  layoutInput = null;
  regionInput = null;
  points = {};
  selected = nativeScan ? -1 : 0;
  if (newMode === "mesh") photo = null;
  byId("source-info").textContent = name + " · " + detail;
  byId("empty").hidden = true;
  byId("view-label").hidden = false;
  byId("view-label").textContent = nativeScan ? tx("3D 脸模") :
    demo ? tx("合成网格") : newMode === "mesh" ? tx("三维网格") : tx("二维照片");
  byId("mesh-tools").hidden = newMode !== "mesh";
  measureNativeForehead = null;
  autoForeheadSides.clear();
  byId("import-landmarks").hidden = !offline || isDemo || nativeScan;
  setPanMode(false);
  byId("unit").value = "m";
  byId("unit").disabled = isDemo || nativeScan;
  byId("viewer-hint").textContent = nativeScan ? tx("拖动查看不同角度。") :
    newMode === "mesh"
      ? tx("拖动旋转，使用 ＋／− 缩放。开启「平移」后拖动可移动模型。请核对导出单位。")
      : tx("点击照片标记六个部位。请尽量使用同一人的原图，并保持标记定义一致。");
  invalidateResult();
  updateMarks();
  status(nativeScan ? tx("正在检查面部标记…") : tx("请在画布中点击左颧部。"));
  draw();
}

async function check(response) {
  if (!response.ok) {
    const detail = await response.json().catch(() => ({}));
    throw new Error(detail.error || tx("请求失败，请重试。"));
  }
  return response;
}

async function loadMesh(file) {
  const requestId = ++sourceRequest;
  status(file ? tx("正在读取 PLY…") : tx("正在载入合成网格…"));
  try {
    if (file && file.size > 120 * 1024 * 1024) throw new Error(tx("PLY 最大支持 120 MiB。"));
    let buffer;
    if (offline) {
      const bytes = file ? await file.arrayBuffer() : null;
      if (requestId !== sourceRequest) return;
      buffer = bytes ? offline.parsePLY(bytes) : offline.demoMesh();
    } else {
      const response = await check(file ? await fetch("/api/mesh", {
        method: "POST", headers: {"Content-Type": "application/octet-stream"}, body: file,
      }) : await fetch("/api/demo"));
      buffer = await response.arrayBuffer();
    }
    if (requestId !== sourceRequest) return;
    const stats = viewer.load(buffer);
    latestMeshBuffer = buffer;
    latestFaceTexture = null;
    latestFaceUVs = null;
    latestSkinTone = null;
    setSource("mesh", file?.name ?? tx("合成示例"), stats.vertices.toLocaleString() + tx(" 顶点 · ") +
      stats.faces.toLocaleString() + tx(" 三角面"), !file);
  } catch (error) {
    if (requestId === sourceRequest) status(tx(error.message), true);
  }
}

function updateForeheadSides(center) {
  if (!measureNativeForehead) return;
  const sides = measureNativeForehead(center, points);
  for (const key of ["forehead_l", "forehead_r"]) {
    if (points[key] && !autoForeheadSides.has(key)) continue;
    if (sides) {
      points[key] = sides[key];
      autoForeheadSides.add(key);
    } else {
      delete points[key];
      autoForeheadSides.delete(key);
    }
  }
}

if (native && offline) {
  const scanButton = byId("scan-face");
  scanButton.hidden = false;
  const startScan = () => native.postMessage({action: "scan"});
  scanButton.addEventListener("click", startScan);
  byId("rescan-face").addEventListener("click", () => {
    native.postMessage({action: canRescanForehead() ? "forehead" : "scan"});
  });
  globalThis.receiveNativeScan = async scan => {
    try {
      const {buffer, points: suggested, measureForehead} = offline.prepareFaceScan(scan);
      const stats = viewer.load(buffer);
      latestMeshBuffer = buffer;
      latestFaceTexture = typeof scan.faceTexture === "string" && scan.faceTexture.startsWith("data:image/") ? scan.faceTexture : null;
      latestFaceUVs = Array.isArray(scan.faceUVs) && scan.faceUVs.length >= 2440 ? scan.faceUVs : null;
      latestSkinTone = Array.isArray(scan.skinTone) && scan.skinTone.length === 3 ? scan.skinTone : null;
      sourceRequest += 1;
      const depth = Number.isInteger(scan.depthViews) && scan.depthViews >= 0 && scan.depthViews <= 5
        ? " · " + scan.depthViews + tx("/5 角度通过红外深度校验") : "";
      setSource("mesh", tx("TrueDepth 多角度扫描"), stats.vertices.toLocaleString() + tx(" 顶点 · ") +
        stats.faces.toLocaleString() + tx(" 三角面") + depth, false, true);
      points = suggested ?? {};
      regionInput = suggested && scan.regionInput ? scan.regionInput : null;
      if (suggested && scan.opticalMetrics?.eyeChinMM) {
        const keys = ["eyeChinMM","browRise","noseDrop","mouthDrop","lipSpan","band0","band1","band2","band3","band4"];
        layoutInput = Object.fromEntries(keys.map(k=>[k,scan.opticalMetrics[k]]));
      }
      if (suggested && scan.opticalMetrics && typeof Eyewear !== "undefined") {
        latestOpticalMetrics = Eyewear.measureOptics(scan,suggested);
      }
      measureNativeForehead = measureForehead ?? null;
      const center = scan.hairlineCenter;
      if (suggested && Array.isArray(center) && center.length === 3 &&
          center.every(value => Number.isFinite(value) && Math.abs(value) < 1)) {
        points.forehead_top = center;
        updateForeheadSides(center);
      }
      updateMarks();
      if (marksReady()) await calculate();
      else {
        status(canRescanForehead() ? tx("额头标记不齐，请补扫额头。") : tx("面部标记不齐，请重新扫描。"), true);
        updateResults();
      }
      hairFlow?.render(current);
      hairFlow?.showScan();
      return true;
    } catch (error) {
      status(tx(error.message), true);
      return false;
    }
  };
}

async function loadPhoto(file) {
  const requestId = ++sourceRequest;
  const url = URL.createObjectURL(file);
  status(tx("正在打开照片…"));
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    if (requestId !== sourceRequest) return;
    photo = image;
    latestMeshBuffer = null;
    latestFaceTexture = null;
    latestFaceUVs = null;
    latestSkinTone = null;
    setSource("photo", file.name, photo.width + " × " + photo.height + " px");
  } catch {
    if (requestId === sourceRequest) status(tx("无法打开这张照片。若为 HEIC，请转换成 JPEG 或 PNG。"), true);
  } finally {
    URL.revokeObjectURL(url);
  }
}

function pick(event) {
  const bounds = overlay.getBoundingClientRect();
  const x = (event.clientX - bounds.left) * overlay.width / bounds.width;
  const y = (event.clientY - bounds.top) * overlay.height / bounds.height;
  if (mode === "mesh") return viewer.pick(x, y);
  const {scale, left, top} = photoBounds();
  const point = [(x - left) / scale, (y - top) / scale];
  return point[0] >= 0 && point[0] < photo.width && point[1] >= 0 && point[1] < photo.height
    ? point : null;
}

overlay.addEventListener("pointerdown", event => {
  if (!mode) return;
  if (event.pointerType === "mouse" && event.button !== 0) return;
  try { overlay.setPointerCapture(event.pointerId); } catch {}
  activeOverlayPointers.set(event.pointerId, {x: event.clientX, y: event.clientY});
  if (activeOverlayPointers.size === 1) {
    pointer = {id: event.pointerId, x: event.clientX, y: event.clientY, moved: false};
  } else if (activeOverlayPointers.size === 2) {
    pointer = null;
    const [a, b] = [...activeOverlayPointers.values()];
    lastOverlayPinchDist = Math.hypot(b.x - a.x, b.y - a.y);
  }
});
overlay.addEventListener("pointermove", event => {
  if (!activeOverlayPointers.has(event.pointerId)) return;
  activeOverlayPointers.set(event.pointerId, {x: event.clientX, y: event.clientY});
  if (activeOverlayPointers.size >= 2 && mode === "mesh") {
    const [a, b] = [...activeOverlayPointers.values()];
    const dist = Math.hypot(b.x - a.x, b.y - a.y);
    if (lastOverlayPinchDist > 0 && dist > 0) {
      zoomBy(dist / lastOverlayPinchDist);
    }
    lastOverlayPinchDist = dist;
    return;
  }
  if (pointer?.id !== event.pointerId) return;
  const dx = event.clientX - pointer.x;
  const dy = event.clientY - pointer.y;
  if (!pointer.moved && Math.hypot(dx, dy) < 4) return;
  pointer = {id: event.pointerId, x: event.clientX, y: event.clientY, moved: true};
  if (mode === "mesh") {
    viewer.drag(dx, dy, event.shiftKey || panMode);
    draw();
  }
});
function clearOverlayPointer(event) {
  activeOverlayPointers.delete(event.pointerId);
  if (activeOverlayPointers.size < 2) lastOverlayPinchDist = 0;
}
overlay.addEventListener("lostpointercapture", event => {
  clearOverlayPointer(event);
  pointer = null;
});
overlay.addEventListener("pointerup", event => {
  clearOverlayPointer(event);
  if (pointer?.id !== event.pointerId) return;
  const {moved} = pointer;
  pointer = null;
  if (moved || !mode || selected < 0 || rescanRequired()) return;
  const point = pick(event);
  if (!point) {
    status(tx("请点击可见的面部表面或照片范围内。"), true);
    return;
  }
  const key = marks[selected][0];
  layoutInput = null;
  regionInput = null;
  points[key] = point;
  autoForeheadSides.delete(key);
  if (points.forehead_top && ["forehead_top", "cheek_l", "cheek_r", "bridge"].includes(key)) {
    updateForeheadSides(points.forehead_top);
  }
  const next = marks.findIndex(([key]) => !points[key]);
  if (nativeScan) selected = -1;
  else if (next !== -1 && (next < baseCount || byId("extra-marks").open)) selected = next;
  invalidateResult();
  updateMarks();
  draw();
  if (next === -1) status(tx("九个部位已标记，可以计算脸型与推荐。"));
  else if (next >= baseCount && !byId("extra-marks").open) status(tx("已完成基础标记，可以计算，或展开额头标记以判断脸型。"));
  else status(tx("下一点为") + marks[next][1] + tx("。"));
});
overlay.addEventListener("wheel", event => {
  if (mode !== "mesh") return;
  event.preventDefault();
  zoomBy(Math.exp(-event.deltaY * 0.001));
}, {passive: false});

function zoomBy(factor) {
  viewer.zoom = Math.min(8, Math.max(0.25, viewer.zoom * factor));
  draw();
}

function setPanMode(active) {
  panMode = active;
  byId("pan-toggle").setAttribute("aria-pressed", String(active));
  byId("pan-toggle").textContent = active ? tx("结束平移") : tx("平移");
}

async function importLandmarks(file) {
  if (!mode || demo) return;
  const requestId = sourceRequest;
  try {
    if (file.size > 8 * 1024 * 1024) throw new Error(tx("请选择 8 MiB 以内的标点 JSON。"));
    const report = JSON.parse(await file.text());
    if (requestId !== sourceRequest) return;
    const samples = [report.current, ...(Array.isArray(report.samples) ? report.samples : [])];
    const sample = samples.find(item => item?.source?.name === sourceName && item.mode === mode);
    if (!sample) throw new Error(tx("报告没有当前文件的标点。请先打开同名的原始扫描或照片。"));
    const unit = sample.inputUnit;
    const prefs = Object.fromEntries(Object.entries(preferences).map(([key, id]) => {
      const value = sample.preferences?.[key];
      const options = byId(id).options;
      return [key, [...options].some(option => option.value === value) ? value : options[0].value];
    }));
    const analysis = offline.analyze({mode, unit, points: sample.points, layoutInput: sample.layoutInput, regionInput: sample.regionInput, ...prefs});
    regionInput = analysis.regionInput ?? null;
    layoutInput = analysis.featureLayout ? sample.layoutInput : null;
    points = Object.fromEntries(marks.filter(([key]) => key in sample.points)
      .map(([key]) => [key, sample.points[key]]));
    if (mode === "mesh") byId("unit").value = unit;
    for (const [key, id] of Object.entries(preferences)) byId(id).value = prefs[key];
    selected = 0;
    byId("extra-marks").open = marks.slice(baseCount).some(([key]) => key in points);
    invalidateResult();
    updateMarks();
    draw();
    current = {...analysis, ...(layoutInput ? {layoutInput} : {}), source: {name: sourceName, synthetic: false}, points: {...points}, preferences: prefs};
    updateResults();
    status(tx("已恢复标点并在本机重新计算。"));
  } catch (error) {
    if (requestId === sourceRequest) status(tx(error.message), true);
  }
}

async function calculate() {
  if (!marksReady()) return;
  const requestId = ++analysisRequest;
  const prefs = Object.fromEntries(Object.entries(preferences).map(([key, id]) => [key, byId(id).value]));
  const data = {mode, unit: mode === "mesh" ? byId("unit").value : "px", points, ...(layoutInput ? {layoutInput} : {}), ...(regionInput ? {regionInput} : {}), ...prefs};
  const source = {name: sourceName, synthetic: demo};
  try {
    if (!offline && HairLocale.language === "en") {
      desktopCatalog ??= fetch("/hairstyles.json").then(check).then(r => r.json()).then(HairLocale.setCatalog);
      await desktopCatalog;
    }
    const analysis = offline ? offline.analyze(data) : await (await check(await fetch("/api/analyze", {
      method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify(data),
    }))).json();
    if (requestId !== analysisRequest) return;
    current = {...analysis, ...(analysis.featureLayout ? {layoutInput} : {}), source, points: {...points}, preferences: prefs};
    updateResults();
    status(tx("测量完成，可将结果加入对照。"));
    return current;
  } catch (error) {
    if (requestId === analysisRequest) status(tx(error.message), true);
  }
}

function updateComparison() {
  byId("table-wrap").hidden = !samples.length;
  byId("clear-compare").disabled = !samples.length;
  byId("compare-rows").replaceChildren(...samples.map(HairLocale.report).map((sample, i) => {
    const row = node("tr", "");
    const type = sample.source.synthetic ? tx("合成") : sample.mode === "mesh" ? "3D" : "2D";
    const title = (i + 1) + ". " + sample.source.name + bi("（", " (") + type + tx("）");
    const values = metrics.map(([, group, key]) => format(sample[group][key],
      group === "dimensions" ? sample.unit : ""));
    const faceShape = sample.faceShape?.name ?? "—";
    const front = sample.frontRatios;
    const frontValues = front ? [
      front.length_to_width, front.forehead_to_cheek, front.jaw_to_cheek,
    ].map(value => format(value)).join(" / ") : "—";
    row.append(...[title, ...values, frontValues, faceShape, sample.recommendations[0].name]
      .map(value => node("td", value)));
    return row;
  }));
  const scans = samples.filter(s => !s.source.synthetic && s.mode === "mesh");
  const photos = samples.filter(s => s.mode === "photo");
  const summaries = [];
  for (const [label, group] of [[tx("3D 扫描"), scans], [tx("2D 照片"), photos]]) {
    if (group.length < 2) continue;
    const span = key => {
      const ratios = group.map(sample => sample.ratios[key]);
      return (Math.max(...ratios) - Math.min(...ratios)).toFixed(3);
    };
    summaries.push(label + tx("组内极差（长度 / 颧宽 ") + span("height") +
      tx("，下颌宽 / 颧宽 ") + span("jaw") + tx("）"));
  }
  byId("spread").textContent = summaries.join(tx("。"));
  byId("spread").hidden = !summaries.length;
  updateResults();
}

function exportReport() {
  const report = {version: 3, savedAt: new Date().toISOString(), current: HairLocale.report(current), samples: samples.map(HairLocale.report)};
  const text = JSON.stringify(report, null, 2);
  if (native) {
    native.postMessage({action: "share", text});
    return;
  }
  const blob = new Blob([text], {type: "application/json"});
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = "truedepth-report-" + new Date().toISOString().slice(0, 10) + ".json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

for (const [id, open] of [["mesh-file", loadMesh], ["photo-file", loadPhoto], ["report-file", importLandmarks]]) {
  byId(id).addEventListener("change", event => {
    const file = event.target.files[0];
    event.target.value = "";
    if (file) open(file);
  });
}
byId("load-demo").addEventListener("click", () => loadMesh());
byId("roll").addEventListener("click", () => { viewer.rotate(2, Math.PI / 2); draw(); });
byId("flip").addEventListener("click", () => { viewer.rotate(1, Math.PI); draw(); });
byId("reset-view").addEventListener("click", () => { viewer.reset(); setPanMode(false); draw(); });
byId("zoom-in").addEventListener("click", () => zoomBy(1.25));
byId("zoom-out").addEventListener("click", () => zoomBy(0.8));
byId("pan-toggle").addEventListener("click", () => setPanMode(!panMode));
byId("clear-marks").addEventListener("click", () => {
  points = {};
  layoutInput = null;
  regionInput = null;
  autoForeheadSides.clear();
  selected = 0;
  invalidateResult();
  updateMarks();
  draw();
  if (nativeScan) status(tx("面部标记已清除，请重新扫描。"), true);
  else status(tx("已清除标记。"));
});
byId("extra-marks").addEventListener("toggle", event => {
  if (!mode || nativeScan || !marksReady()) return;
  if (!event.target.open) {
    if (selected >= baseCount) selected = baseCount - 1;
    updateMarks();
    return;
  }
  const missing = marks.findIndex(([key], index) => index >= baseCount && !points[key]);
  if (missing !== -1) {
    selected = missing;
    updateMarks();
    status(tx("请在画布中点击") + marks[missing][1] + tx("。"));
  }
});
byId("calculate").addEventListener("click", calculate);
for (const id of [...Object.values(preferences), "unit"]) {
  byId(id).addEventListener("change", () => {
    if (hairFlow?.preferenceChanged()) return;
    invalidateResult();
    calculate();
  });
}
byId("add-compare").addEventListener("click", () => {
  if (!current || samples.includes(current)) {
    status(tx("这次测量已加入对照。"));
    return;
  }
  samples.push(current);
  updateComparison();
  status(tx("已加入对照，目前有 ") + samples.length + tx(" 个样本。"));
});
byId("clear-compare").addEventListener("click", () => { samples = []; updateComparison(); });
byId("export-report").addEventListener("click", exportReport);

new ResizeObserver(() => {
  const dpr = Math.min(window.devicePixelRatio || 1, 3);
  const width = Math.max(1, Math.round(dpr * overlay.clientWidth));
  const height = Math.max(1, Math.round(dpr * overlay.clientHeight));
  for (const canvas of [overlay, viewer.canvas]) {
    canvas.width = width;
    canvas.height = height;
  }
  draw();
}).observe(byId("stage"));

if ((native || globalThis.location?.search?.includes("flow=1") || globalThis.__HAIR_FLOW__) && offline && typeof createHairFlow === "function") {
  hairFlow = createHairFlow(() => byId("scan-face").click());
}
updateMarks();
updateResults();
