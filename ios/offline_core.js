/* Portable version of the Windows face adapter and scoring rules.
 * The TrimSync formulas derive from the MIT-licensed source in trim_sync/LICENSE.
 */
"use strict";

const OfflineCore = (() => {
  const baseKeys = ["cheek_l", "cheek_r", "jaw_l", "jaw_r", "bridge", "chin"];
  const extraKeys = ["forehead_l", "forehead_r", "forehead_top"];
  const shapes = {oval:"鹅蛋脸", round:"圆脸", square:"方脸", oblong:"长脸", heart:"心形脸", diamond:"菱形脸"};
  const units = {m:1000, cm:10, mm:1, px:1};
  const fringeNames = {open:"露额", partial:"半露额", covered:"刘海遮额"};
  const sideNames = {short:"耳周渐短", soft:"剪刀自然过渡", keep:"保留耳侧长度"};
  const careNames = {low:"较少", medium:"适中", high:"较多"};
  const clamp = x => Math.max(0, Math.min(1, x));
  const near = (x, target, tolerance) => clamp(1 - Math.abs(x-target)/tolerance);
  const round = (x, places=2) => {
    const sign = x < 0 ? -1 : 1;
    const factor = 10 ** places;
    const scaled = Math.abs(x) * factor;
    const floored = Math.floor(scaled);
    const frac = scaled - floored;
    const rounded = Math.abs(frac - 0.5) < 1e-12
      ? (floored % 2 === 0 ? floored : floored + 1)
      : Math.round(scaled);
    return sign * rounded / factor;
  };
  const dot = (a,b) => a.reduce((sum,x,i) => sum+x*b[i],0);
  const diff = (a,b) => a.map((x,i) => x-b[i]);
  const norm = x => Math.hypot(...x);
  const cross = (a,b) => [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]];

  function extractDepthFeatures(points) {
    if (!baseKeys.every(key => Array.isArray(points[key]) && points[key].length === 3)) return null;
    const across = diff(points.cheek_l, points.cheek_r);
    const cheekWidth = norm(across);
    if (cheekWidth <= 1e-12) return null;
    const horizontal = across.map(x => x / cheekWidth);

    const hasForeheadTop = Array.isArray(points.forehead_top) && points.forehead_top.length === 3;
    const upRaw = diff(hasForeheadTop ? points.forehead_top : points.bridge, points.chin);
    const offset = dot(upRaw, horizontal);
    const verticalRaw = upRaw.map((x, i) => x - offset * horizontal[i]);
    const verticalLen = norm(verticalRaw);
    if (verticalLen <= 1e-12) return null;
    const vertical = verticalRaw.map(x => x / verticalLen);

    let forward = cross(horizontal, vertical);
    const forwardLen = norm(forward);
    if (forwardLen <= 1e-12) return null;
    forward = forward.map(x => x / forwardLen);

    const cheekMid = points.cheek_l.map((x, i) => 0.5 * (x + points.cheek_r[i]));
    if (dot(diff(points.bridge, cheekMid), forward) < 0) {
      forward = forward.map(x => -x);
    }

    const toLocal = name => {
      const delta = diff(points[name], cheekMid);
      return [
        dot(delta, horizontal) / cheekWidth,
        dot(delta, vertical) / cheekWidth,
        dot(delta, forward) / cheekWidth,
      ];
    };

    const turnDegrees = (cheekKey, jawKey) => {
      const v1 = diff(points[jawKey], points[cheekKey]);
      const v2 = diff(points.chin, points[jawKey]);
      const n1 = norm(v1), n2 = norm(v2);
      if (n1 <= 1e-12 || n2 <= 1e-12) return 0;
      const cosTheta = Math.max(-1, Math.min(1, dot(v1, v2) / (n1 * n2)));
      return Math.acos(cosTheta) * (180 / Math.PI);
    };

    const jawL = toLocal("jaw_l");
    const jawR = toLocal("jaw_r");
    const bridge = toLocal("bridge");
    const chin = toLocal("chin");

    const avgTurn = 0.5 * (turnDegrees("cheek_l", "jaw_l") + turnDegrees("cheek_r", "jaw_r"));
    const angleScore = clamp((avgTurn - 20) / 55);
    const jawZ = 0.5 * (jawL[2] + jawR[2]);
    const jawSetback = clamp((0.05 - jawZ) / 0.25);
    const jawSharpness = clamp(0.75 * angleScore + 0.25 * jawSetback);

    const jawXRatio = Math.abs(jawL[0] - jawR[0]);
    const lateralProm = clamp((1 - jawXRatio) / 0.30);
    const bridgeChinZ = 0.5 * (bridge[2] + chin[2]);
    const forwardProm = clamp((0.18 - bridgeChinZ - jawZ) / 0.30);
    const cheekProminence = clamp(0.55 * lateralProm + 0.45 * forwardProm);

    let foreheadSlope = null;
    if (hasForeheadTop) {
      const foreheadTop = toLocal("forehead_top");
      const dy = foreheadTop[1] - bridge[1];
      if (dy > 1e-6) {
        const dz = bridge[2] - foreheadTop[2];
        const slopeDeg = Math.atan2(dz, dy) * (180 / Math.PI);
        foreheadSlope = round(clamp((slopeDeg + 5) / 50), 3);
      }
    }

    const cheekJawZ = 0.5 * jawZ;
    const faceDepthRatio = Math.max(0, bridge[2] - cheekJawZ);

    return {
      jaw_sharpness: round(jawSharpness, 3),
      cheek_prominence: round(cheekProminence, 3),
      forehead_slope: foreheadSlope,
      face_depth_ratio: round(faceDepthRatio, 3),
    };
  }

  function classify({length_to_width:a, forehead_to_cheek:f, jaw_to_cheek:j}, depthFeatures=null) {
    const scores = {
      round:.55*near(a,1.08,.30)+.25*near(j,.90,.20)+.20*near(f,.90,.22),
      square:.45*near(a,1.18,.30)+.35*near(j,.96,.16)+.20*near(f,.91,.22),
      oblong:.65*clamp((a-1.34)/.34)+.20*near(j,.86,.22)+.15*near(f,.90,.22),
      heart:.45*clamp((f-j+.02)/.22)+.25*near(f,.96,.19)+.30*clamp((1-j)/.25),
      diamond:.55*clamp((1-Math.max(f,j))/.25)+.25*near(a,1.35,.32)+.20*near(f,j,.16),
      oval:.55*near(a,1.36,.30)+.25*near(j,.82,.19)+.20*near(f,.88,.20),
    };
    if (depthFeatures) {
      if (depthFeatures.jaw_sharpness != null) {
        const jawDelta = (depthFeatures.jaw_sharpness - 0.5) * 0.16;
        scores.square = clamp(scores.square + jawDelta);
        scores.round = clamp(scores.round - 0.75 * jawDelta);
        scores.oval = clamp(scores.oval - 0.50 * jawDelta);
      }
      if (depthFeatures.cheek_prominence != null) {
        const cheekDelta = (depthFeatures.cheek_prominence - 0.5) * 0.12;
        scores.diamond = clamp(scores.diamond + cheekDelta);
      }
    }
    const [label,runnerUp] = Object.keys(scores).sort((x,y) => scores[y]-scores[x]);
    return {label, name:shapes[label], runnerUp, runnerUpName:shapes[runnerUp],
      ambiguous:scores[label]-scores[runnerUp]<.1,
      scores:Object.fromEntries(Object.entries(scores).map(([key,value]) => [key,round(value,3)]))};
  }

  function frontMeasurements(points, scale) {
    const across = diff(points.cheek_l,points.cheek_r);
    const cheek = norm(across);
    const horizontal = across.map(x=>x/cheek);
    const up = diff(points.forehead_top,points.chin);
    const offset = dot(up,horizontal);
    const corrected = up.map((x,i)=>x-offset*horizontal[i]);
    const length = norm(corrected);
    if (length*scale<=1e-6) throw new Error("额头上缘与下巴无法确定正面方向，请检查标记位置。");
    const vertical = corrected.map(x=>x/length);
    const distance = (left,right) => {
      const delta = diff(points[left],points[right]);
      return Math.hypot(dot(delta,horizontal),dot(delta,vertical))*scale;
    };
    const forehead = distance("forehead_l","forehead_r");
    const jaw = distance("jaw_l","jaw_r");
    if (Math.min(forehead,jaw)<=1e-6) throw new Error("额宽或下颌宽投影为零，请检查标记位置。");
    return {forehead,cheek:cheek*scale,jaw,length:length*scale};
  }

  const pick = (data,field,choices) => choices.includes(data[field]) ? data[field] : "any";

  function depthBalanceScore(style, depthFeatures) {
    const jawSharpness = depthFeatures.jaw_sharpness;
    const cheekProminence = depthFeatures.cheek_prominence;
    const foreheadSlope = depthFeatures.forehead_slope;

    let jawFit;
    if (jawSharpness >= 0.62) {
      const sideFit = style.sides !== "short" ? 1.0 : 0.35;
      const jawTraitFit = 1.0 - Math.abs(0.45 - style.traits.jaw);
      jawFit = 0.6 * sideFit + 0.4 * jawTraitFit;
    } else if (jawSharpness <= 0.38) {
      const sideFit = style.sides === "short" ? 1.0 : (style.sides === "soft" ? 0.65 : 0.35);
      const topFit = clamp(style.traits.top / 0.70);
      jawFit = 0.6 * sideFit + 0.4 * topFit;
    } else {
      jawFit = 0.75 + 0.25 * (1.0 - Math.abs(0.50 - style.traits.jaw));
    }

    const cheekFit = cheekProminence >= 0.62
      ? (style.sides === "soft" ? 1.0 : (style.sides === "keep" ? 0.8 : 0.45))
      : 0.85;

    let score;
    if (foreheadSlope != null) {
      let foreheadFit;
      if (foreheadSlope >= 0.58) {
        foreheadFit = style.fringe === "covered" ? 1.0 : (style.fringe === "partial" ? 0.85 : 0.35);
      } else if (foreheadSlope <= 0.30) {
        foreheadFit = (style.fringe === "open" || style.fringe === "partial") ? 1.0 : 0.65;
      } else {
        foreheadFit = 0.85;
      }
      score = 4.0 * jawFit + 2.0 * cheekFit + 2.0 * foreheadFit;
    } else {
      score = 5.0 * jawFit + 3.0 * cheekFit;
    }

    const reasons = [], considerations = [];
    if (jawSharpness >= 0.62) {
      if (style.sides !== "short") reasons.push("三维下颌折角较清晰，侧边适度过渡更能平衡轮廓。");
      else considerations.push("三维下颌折角较清晰，耳周推得过短可能放大方硬感。");
    } else if (jawSharpness <= 0.38 && style.sides === "short") {
      reasons.push("三维下颌线条偏柔和，利落短侧边有助于增强立体感。");
    }
    if (cheekProminence >= 0.62 && style.sides !== "short") {
      reasons.push("三维颧骨立体度较高，侧边留出自然衔接更协调。");
    }
    if (foreheadSlope != null && foreheadSlope >= 0.58) {
      if (style.fringe !== "open") reasons.push("三维额头倾角偏大，前额保留纹理或碎刘海更修饰比例。");
      else considerations.push("三维额头倾角偏大，全露额造型可先请理发师确认发际线衔接。");
    }
    return {score: round(score), reasons, considerations};
  }

  function rank(catalog,shape,front,jaw,inputs,depthFeatures=null) {
    const length=pick(inputs,"length",["short","medium","long"]);
    const texture=pick(inputs,"hairType",["straight","wavy","curly","coily"]);
    const density=pick(inputs,"density",["low","medium","high"]);
    const fringe=pick(inputs,"fringe",Object.keys(fringeNames));
    const sides=pick(inputs,"sides",Object.keys(sideNames));
    const care=inputs.care==="low";
    // The user describes the skull profile. It isn't measured by a front scan.
    const profileReasons = {
      flat_back: "你选择了后脑偏平，这款能在后区保留或增加体积。",
      wide_sides: "你选择了头侧偏宽，这款能收紧耳侧轮廓。",
      high_crown: "你选择了头顶偏高，这款能减少向上的堆叠或增加两侧层次。",
    };
    const profile=pick(inputs,"headProfile",Object.keys(profileReasons));
    const geometry={jaw:[clamp((.96-(front?.jaw_to_cheek ?? jaw))/.36),11]};
    if (front) {
      geometry.top=[clamp((1.66-front.length_to_width)/.46),15];
      geometry.forehead=[clamp((front.forehead_to_cheek-.69)/.4),10];
    }
    const candidates=catalog.filter(s=>length==="any" || s.length===length).map(style=>{
      const breakdown={};
      for (const name of ["top","forehead","jaw"]) {
        if (geometry[name]) {
          const [target,weight]=geometry[name];
          breakdown[name]=round(weight*(1-Math.abs(target-style.traits[name])));
        }
      }
      const reasons=[], considerations=[];
      if (geometry.top && Math.abs(geometry.top[0]-style.traits.top)<.30) reasons.push("顶部蓬度与脸长比例较匹配。");
      if (Math.abs(geometry.jaw[0]-style.traits.jaw)<.20) reasons.push("下颌附近的发量分布与轮廓较匹配。");
      if (depthFeatures) {
        const depth = depthBalanceScore(style, depthFeatures);
        breakdown.depth_balance = depth.score;
        reasons.push(...depth.reasons);
        considerations.push(...depth.considerations);
      }
      if (shape) {
        const primary=style.face_shapes.includes(shape.label);
        const alternate=shape.automatic?.ambiguous && shape.source==="geometry" && style.face_shapes.includes(shape.automatic.runnerUp);
        breakdown.face_shape=primary ? 10 : alternate ? 6 : 0;
      }
      if (length!=="any") breakdown.length=18;
      if (texture!=="any") {
        const match=style.textures.some(value=>value===texture || value==="all");
        breakdown.texture=match ? 24 : 4;
        if (match) reasons.push("目录适配所选发质。");
        else considerations.push("这款对所选发质的兼容性较低，可先确认自然干发是否能成形。");
      }
      if (profile!=="any") {
        const match = style.profiles?.includes(profile);
        breakdown.head_profile = match ? 9 : 0;
        if (match) reasons.push(profileReasons[profile]);
      }
      if (density!=="any") {
        const match=style.densities.includes(density);
        breakdown.density=match ? 12 : 2;
        if (match) reasons.push("目录适配所选发量。");
        else considerations.push("建议先请理发师确认实际发量能否撑起这个轮廓。");
      }
      if (care) {
        breakdown.maintenance={low:12,medium:6.6,high:1.44}[style.maintenance];
        if (style.maintenance==="low") reasons.push("平时打理较省时。");
        else considerations.push("这款需要多留一些造型或维护时间。");
      }
      for (const [name,value,labels,weight] of [["fringe",fringe,fringeNames,15],["sides",sides,sideNames,12]]) {
        if (value==="any") continue;
        const matched=style[name]===value;
        breakdown[name]=matched ? weight : 0;
        if (matched) reasons.push("符合你的"+labels[value]+"偏好。");
        else considerations.push("这款偏向"+labels[style[name]]+"。");
      }
      return {id:style.id,name:style.name,family:style.family,sketch:style.sketch || style.family,length:style.length,
        reason:style.description+reasons.join(""),fit:style.fit,score:round(Object.values(breakdown).reduce((a,b)=>a+b,0)),
        breakdown,maintenance:careNames[style.maintenance],brief:style.brief,considerations};
    });
    if (!candidates.length) throw new Error("发型目录没有所选长度的款式，请换一种长度。");
    candidates.sort((a,b)=>b.score-a.score || (a.id<b.id ? -1 : a.id>b.id ? 1 : 0));
    const families=new Set(), selected=[], reserve=[];
    for (const style of candidates) {
      // Keep the family budget independent for each texture tier.
      const key=[style.breakdown.texture,style.family,style.length].join(":");
      (families.has(key) ? reserve : selected).push(style);
      families.add(key);
    }
    const ordered = selected.concat(reserve);
    if (texture !== "any") ordered.sort((a,b)=>b.breakdown.texture - a.breakdown.texture);
    return ordered.slice(0,3);
  }

  function analyze(payload,catalog) {
    const {mode,unit,points}=payload;
    const mesh=mode==="mesh" && ["m","cm","mm"].includes(unit);
    if (!mesh && (mode!=="photo" || unit!=="px")) throw new Error("数据来源或单位无效。");
    const scale=units[unit],dimension=mesh ? 3 : 2;
    const valid=point=>Array.isArray(point) && point.length===dimension &&
      point.every(n=>Number.isFinite(n) && Math.abs(n)<=1e9);
    if (!points || !baseKeys.every(key=>valid(points[key])) ||
        !extraKeys.every(key=>!(key in points) || valid(points[key]))) {
      throw new Error("坐标无效。请标记全部六个基础部位，再检查额头标记。");
    }
    const [cheek,jaw,height]=[["cheek_l","cheek_r"],["jaw_l","jaw_r"],["bridge","chin"]]
      .map(([a,b])=>norm(diff(points[a],points[b]))*scale);
    if (Math.min(cheek,jaw,height)<=1e-6) throw new Error("有一组标记重合，请重新选点。");
    const ratios={height:height/cheek,jaw:jaw/cheek};
    const depthFeatures=mesh ? extractDepthFeatures(points) : null;
    let frontDimensions=null,frontRatios=null,automatic=null;
    if (extraKeys.every(key=>key in points)) {
      frontDimensions=frontMeasurements(points,scale);
      const front=frontDimensions;
      frontRatios={length_to_width:front.length/front.cheek,
        forehead_to_cheek:front.forehead/front.cheek,jaw_to_cheek:front.jaw/front.cheek};
      automatic=classify(frontRatios,depthFeatures);
    }
    const override=payload.shapeOverride ?? "auto";
    if (override!=="auto" && !Object.hasOwn(shapes,override)) throw new Error("手动脸型无效。");
    const label=override==="auto" ? automatic?.label : override;
    const faceShape=label ? {label,name:shapes[label],source:override==="auto" ? "geometry" : "manual",automatic} : null;
    const tips=[];
    if (["curly","coily"].includes(payload.hairType)) tips.push("卷发剪短前可和发型师确认干发长度，预留回缩空间。");
    if (payload.density==="low") tips.push("发量偏少时可保留发尾厚度，避免过度打薄。");
    if (payload.care==="low") tips.push("打理时间有限时，可按自然发流选长度和层次。");
    return {mode,inputUnit:unit,unit:mesh ? "mm" : "px",dimensions:{cheek,jaw,height},ratios,
      engine:faceShape ? "trimsync" : "basic",recommendationVersion:1,frontDimensions,frontRatios,depthFeatures,faceShape,
      recommendations:rank(catalog,faceShape,frontRatios,ratios.jaw,payload,depthFeatures),tips};
  }

  const types = {
    char:[1,"getInt8"], int8:[1,"getInt8"], uchar:[1,"getUint8"], uint8:[1,"getUint8"],
    short:[2,"getInt16"], int16:[2,"getInt16"], ushort:[2,"getUint16"], uint16:[2,"getUint16"],
    int:[4,"getInt32"], int32:[4,"getInt32"], uint:[4,"getUint32"], uint32:[4,"getUint32"],
    float:[4,"getFloat32"], float32:[4,"getFloat32"], double:[8,"getFloat64"], float64:[8,"getFloat64"],
  };
  const decoder=new TextDecoder();
  const maxBytes=120*1024*1024;
  const invalidMesh=()=>new Error("PLY 数据不完整或格式无效。");

  function parseHeader(view) {
    let pointer=0,format="",element=null;
    const elements=[];
    const bytes=new Uint8Array(view.buffer,view.byteOffset,view.byteLength);
    while (pointer<Math.min(65536,bytes.length)) {
      const newline=bytes.indexOf(10,pointer);
      if (newline<0 || newline>65535) break;
      const line=decoder.decode(bytes.subarray(pointer,newline)).trim();
      if (pointer===0 && line!=="ply") throw new Error("请选择真正的 PLY 文件。");
      pointer=newline+1;
      const [tag,...args]=line.split(/\s+/);
      if (tag==="end_header") {
        if (!["ascii","binary_little_endian","binary_big_endian"].includes(format)) throw invalidMesh();
        return {pointer,format,elements};
      }
      if (tag==="format") format=args[1]==="1.0" ? args[0] : "";
      if (tag==="element") {
        const count=Number(args[1]);
        if (!Number.isInteger(count) || count<0 || count>4e6 ||
            elements.some(part=>part.name===args[0])) throw invalidMesh();
        element={name:args[0],count,props:[]};
        elements.push(element);
      }
      if (tag==="property") {
        const list=args[0]==="list";
        const type=list ? args[2] : args[0];
        const countType=list ? args[1] : null;
        const name=list ? args[3] : args[1];
        if (!element || !types[type] || list && !types[countType] || !name ||
            element.props.some(prop=>prop.name===name)) throw invalidMesh();
        element.props.push({type,countType,name});
      }
    }
    throw new Error("PLY 文件头缺失或过长。");
  }

  function meshBuffer(vertices,triangles) {
    const output=new ArrayBuffer(8+vertices.length*4+triangles.length*4);
    const header=new DataView(output);
    header.setUint32(0,vertices.length/3,true);
    header.setUint32(4,triangles.length/3,true);
    new Float32Array(output,8,vertices.length).set(vertices);
    new Uint32Array(output,8+vertices.length*4,triangles.length).set(triangles);
    return output;
  }

  function measureUpperForehead(vertices, triangles, points, hairlineCenter) {
    const {bridge, cheek_l: leftCheek, cheek_r: rightCheek} = points;
    const cheekWidth = leftCheek[0] - rightCheek[0];
    const foreheadHeight = hairlineCenter[1] - bridge[1];
    if (cheekWidth <= 0 || foreheadHeight < 0.025 || foreheadHeight > 0.12 ||
        Math.abs(hairlineCenter[0] - bridge[0]) > cheekWidth * 0.15) return null;

    // Stay below both outer ends of the forehead rim. The reconstructed top strip can
    // end before it reaches the temples and shouldn't define the width at its cut edge.
    const rimLeft = vertices[765 * 3 + 1];
    const rimRight = vertices[330 * 3 + 1];
    const height = Math.min(hairlineCenter[1] - 0.30 * foreheadHeight,
      Math.min(rimLeft, rimRight) - 0.002);
    if (height <= bridge[1] + 0.015) return null;

    let left, right;
    for (let i = 0; i < 2304 * 3; i += 3) {
      for (let side = 0; side < 3; side += 1) {
        const a = triangles[i + side] * 3;
        const b = triangles[i + (side + 1) % 3] * 3;
        const y0 = vertices[a + 1], y1 = vertices[b + 1];
        if ((y0 <= height) === (y1 <= height)) continue;
        const t = (height - y0) / (y1 - y0);
        const x = vertices[a] + t * (vertices[b] - vertices[a]);
        const z = vertices[a + 2] + t * (vertices[b + 2] - vertices[a + 2]);
        if (!left || x > left[0]) left = [x, height, z];
        if (!right || x < right[0]) right = [x, height, z];
      }
    }
    if (!left || !right || left[0] <= bridge[0] || right[0] >= bridge[0]) return null;
    const fraction = (left[0] - right[0]) / cheekWidth;
    if (fraction < 0.64 || fraction > 1.18) return null;
    return {forehead_l: left, forehead_r: right};
  }

  function prepareFaceScan({vertices, triangles, baseVertexCount, baseTriangleCount}) {
    if (!Array.isArray(vertices) || vertices.length < 9 || vertices.length > 30000 ||
        vertices.length % 3 || !vertices.every(value => Number.isFinite(value) && Math.abs(value) < 1) ||
        !Array.isArray(triangles) || triangles.length < 3 || triangles.length > 90000 ||
        triangles.length % 3 || !triangles.every(i => Number.isInteger(i) && i >= 0 && i < vertices.length / 3)) {
      throw new Error("前置扫描的网格无效，请重新扫描。");
    }

    const buffer = meshBuffer(vertices, triangles);
    const exact = vertices.length === 1220 * 3 && triangles.length === 2304 * 3;
    const extended = baseVertexCount === 1220 && baseTriangleCount === 2304 &&
      vertices.length > 1220 * 3 && triangles.length > 2304 * 3 &&
      triangles.slice(0, 2304 * 3).every(i => i < 1220) &&
      triangles.slice(2304 * 3).some(i => i >= 1220);
    if (!exact && !extended) return {buffer};
    const at = index => vertices.slice(index * 3, index * 3 + 3);
    // ARKit 1220-vertex topology. Checked against the indexed ARKit OBJ sample
    // at https://gist.github.com/yosun/03dc47a5f8cba094960192cce1dac872.
    const cheek_l = at(1028), cheek_r = at(471);
    const jaw_l = at(1004), jaw_r = at(927);
    const bridge = at(36), chin = at(1049);
    if (!(cheek_r[0] < jaw_r[0] && jaw_r[0] < bridge[0] &&
          bridge[0] < jaw_l[0] && jaw_l[0] < cheek_l[0] &&
          bridge[1] > Math.max(cheek_l[1], cheek_r[1]) &&
          Math.min(cheek_l[1], cheek_r[1]) > Math.max(jaw_l[1], jaw_r[1]) &&
          Math.min(jaw_l[1], jaw_r[1]) > chin[1])) return {buffer};
    const points = {cheek_l, cheek_r, jaw_l, jaw_r, bridge, chin};
    return {buffer, points,
      measureForehead: (center, referencePoints) => measureUpperForehead(vertices, triangles, referencePoints, center)};
  }

  function parsePLY(buffer) {
    if (!(buffer instanceof ArrayBuffer) || buffer.byteLength>maxBytes) throw new Error("PLY 最大支持 120 MiB。");
    const view=new DataView(buffer);
    const {pointer:body,format,elements}=parseHeader(view);
    const vertex=elements.find(e=>e.name==="vertex"), face=elements.find(e=>e.name==="face");
    if (!vertex || vertex.count<3 || !face || !face.count) throw new Error("需要带有网格面的 PLY。");
    if (!["x","y","z"].every(k=>vertex.props.some(p=>p.name===k && !p.countType))) throw invalidMesh();
    const indexProp=face.props.find(p=>["vertex_indices","vertex_index"].includes(p.name) && p.countType);
    if (!indexProp) throw invalidMesh();

    let read;
    if (format==="ascii") {
      const ascii=decoder.decode(new Uint8Array(buffer,body));
      const token=/\s*(\S+)/y;
      read=()=>{
        const match=token.exec(ascii);
        if (!match) throw invalidMesh();
        const value=Number(match[1]);
        if (!Number.isFinite(value)) throw invalidMesh();
        return value;
      };
    } else {
      let pointer=body;
      const little=format==="binary_little_endian";
      const minimum=elements.reduce((sum,e)=>sum+e.count*e.props.reduce(
        (width,p)=>width+types[p.countType ?? p.type][0],0),0);
      if (minimum>buffer.byteLength-body) throw invalidMesh();
      read=type=>{
        const [size,method]=types[type];
        if (pointer+size>buffer.byteLength) throw invalidMesh();
        const value=view[method](pointer,little);
        pointer+=size;
        return value;
      };
    }
    const vertices=new Float32Array(vertex.count*3);
    const triangles=new Uint32Array(face.count*6);
    const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];
    let triangleOffset=0;
    for (const e of elements) {
      const isVertex=e===vertex;
      const props=e.props.map(p=>({...p,axis:isVertex ? ["x","y","z"].indexOf(p.name) : -1, indices:p===indexProp}));
      for (let i=0;i<e.count;i++) {
        for (const p of props) {
          if (!p.countType) {
            const value=read(p.type);
            if (p.axis<0) continue;
            if (!Number.isFinite(value) || Math.abs(value)>1e9) throw invalidMesh();
            const axis=p.axis;
            min[axis]=Math.min(min[axis],value);
            max[axis]=Math.max(max[axis],value);
            vertices[3*i+axis]=value;
            continue;
          }
          const count=read(p.countType);
          if (!Number.isInteger(count) || count<0 || count>maxBytes) throw invalidMesh();
          if (!p.indices) {
            for (let k=0;k<count;k++) read(p.type);
            continue;
          }
          if (count!==3 && count!==4) throw new Error("只支持三角面和四边面 PLY。");
          const row=[];
          for (let k=0;k<count;k++) {
            const index=read(p.type);
            if (!Number.isInteger(index) || index<0 || index>=vertex.count) throw invalidMesh();
            row.push(index);
          }
          triangles.set([row[0],row[1],row[2]],triangleOffset);
          triangleOffset+=3;
          if (count===4) {
            triangles.set([row[0],row[2],row[3]],triangleOffset);
            triangleOffset+=3;
          }
        }
      }
    }
    if (!max.some((value,i)=>value>min[i])) throw invalidMesh();
    return meshBuffer(vertices,triangles.subarray(0,triangleOffset));
  }

  function demoMesh() {
    const vertices=[],triangles=[];
    const rings=55,segments=100;
    for (let r=0;r<=rings;r++) {
      const radius=r/rings;
      for (let i=0;i<segments;i++) {
        const theta=2*Math.PI*i/segments, u=radius*Math.cos(theta), v=radius*Math.sin(theta);
        const x=.077*u*(1+.09*v-.13*Math.max(-v,0)), y=.104*v;
        const z=.038*(1-radius**2)**.62+
          .032*Math.exp(-((x/.015)**2)-((y+.007)/.032)**2)-
          .010*Math.exp(-(((Math.abs(x)-.032)/.018)**2)-((y-.024)/.014)**2)+
          .009*Math.exp(-((x/.031)**2)-((y+.05)/.016)**2)+
          .010*Math.exp(-((x/.038)**2)-((y+.079)/.015)**2);
        vertices.push(x,y,z);
        if (r>0) {
          const a=(r-1)*segments+i,b=(r-1)*segments+(i+1)%segments;
          triangles.push(a,a+segments,b+segments,a,b+segments,b);
        }
      }
    }
    return meshBuffer(vertices,triangles);
  }

  return {analyze, parsePLY, demoMesh, prepareFaceScan};
})();

if (typeof module!=="undefined" && module.exports) module.exports=OfflineCore;
