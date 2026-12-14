// Styling priors are adjustable heuristics. All geometry below uses millimetres.
const Eyewear = (() => {
  const styles = ["自然协调", "柔和亲和", "利落干练", "斯文知性", "时尚个性"];
  const valid = (n,min,max) => Number.isFinite(n) && n >= min && n <= max;
  const clamp = n => Math.max(0,Math.min(1,n));
  const usable = r => valid(r?.frontRatios?.jaw_to_cheek ?? r?.ratios?.jaw,.35,1.35);
  const ellipse = "M50 0 A50 50 0 1 1 49.99 0Z";
  const box = "M8 0H92Q100 0 100 8V92Q100 100 92 100H8Q0 100 0 92V8Q0 0 8 0Z";
  // Curve, lens aspect, flare, upper/lower emphasis, rim, lift, weight and left lens outline.
  const frames = [
    ["圆框",1,1,.2,.4,.4,.3,0,.4,ellipse],
    ["椭圆框",.98,.67,.35,.35,.35,.2,0,.25,ellipse],
    ["正方框",.1,.89,.65,.8,.8,.8,0,.88,box],
    ["矩形框",.12,.59,.75,.55,.45,.43,0,.5,box],
    ["圆角方框",.55,.76,.5,.5,.5,.48,.1,.5,"M26 0H74Q100 0 100 29V70Q100 100 73 100H27Q0 100 0 70V29Q0 0 26 0Z"],
    ["波士顿框",.82,.88,.4,.6,.42,.45,.18,.5,"M0 30Q0 0 48 0Q100 0 100 32Q96 100 50 100Q5 100 0 30Z"],
    ["威灵顿框",.32,.75,.72,.8,.58,.72,.28,.75,"M0 4Q50 -3 100 7L93 73Q90 100 48 100Q14 100 10 73Z"],
    ["飞行员框",.68,.86,.84,.55,.68,.25,.12,.48,"M2 24Q7 0 58 0Q102 0 99 27Q86 94 38 100Q-7 100 2 24Z"],
    ["眉框",.46,.72,.62,1,.14,.52,.28,.6,"M0 6Q45 -6 100 12L94 62Q88 100 49 100Q6 100 3 54Z"],
    ["猫眼框",.58,.69,1,.86,.3,.63,1,.72,"M0 0Q90 5 100 32Q100 98 55 100Q11 100 0 0Z"],
    ["多边形框",.22,.8,.59,.44,.44,.26,.18,.4,"M21 0H77L100 24V72L78 100H23L0 72V25Z"],
    ["无框眼镜",.6,.63,.35,.05,.05,0,.05,.05,"M0 12Q43 -7 100 8V58Q98 100 51 100Q1 99 0 69Z"]
  ].map(([name,curve,aspect,flare,top,bottom,rim,lift,weight,path]) =>
    ({name,curve,aspect,flare,top,bottom,rim,lift,weight,path}));

  // Intersect the original ARKit topology with a face-local horizontal plane.
  function section({vertices,triangles},y) {
    const row = [];
    for (let i=0; i<2304*3; i+=3) {
      for (let j=0; j<3; j++) {
        const a = triangles[i+j]*3, b = triangles[i+(j+1)%3]*3;
        const ay = vertices[a+1]*1000, by = vertices[b+1]*1000;
        if ((ay > y) === (by > y)) continue;
        const t = (y-ay)/(by-ay);
        const at = k => (vertices[a+k]*(1-t)+vertices[b+k]*t)*1000;
        row.push({x:at(0),z:at(2)});
      }
    }
    return row.sort((a,b) => a.x-b.x);
  }

  function measure(scan,offline) {
    const {points,measureForehead} = offline.prepareFaceScan(scan);
    if (!points) throw new Error("无法定位面部轮廓");
    const center = scan.hairlineCenter;
    if (Array.isArray(center) && center.length === 3 && center.every(Number.isFinite)) {
      const sides = measureForehead(center,points);
      if (sides) Object.assign(points,sides,{forehead_top:center});
    }
    const result = offline.analyze({mode:"mesh",unit:"m",points});
    return {result, metrics:measureOptics(scan,points), skinTone:scan.skinTone};
  }

  function measureOptics(scan,points) {
    const metrics = {...scan.opticalMetrics};
    if (!valid(metrics.eyeLevel,-80,80) || !valid(metrics.eyeSpan,40,85)) return metrics;
    const widths = [-3,0,3].map(offset => {
      const row = section(scan,metrics.eyeLevel+offset);
      const left = row[0]?.x, right = row.at(-1)?.x;
      if (row.length >= 12 && left < -45 && right > 45 && Math.abs(left+right) < 12)
        return right-left;
    });
    if (widths.every(w => valid(w,105,185)) && Math.max(...widths)-Math.min(...widths) < 6)
      metrics.width = widths.sort((a,b) => a-b)[1];

    const mid = points.bridge[0]*1000;
    const nose = section(scan,metrics.eyeLevel-5).filter(p => Math.abs(p.x-mid) <= 19);
    const peak = Math.max(...nose.filter(p => Math.abs(p.x-mid)<4).map(p => p.z));
    const sides = [-1,1].map(sign => nose.filter(p => (p.x-mid)*sign > 0)
      .sort((a,b) => sign*(a.x-b.x)));
    const edges = sides.map(side => side.find(p => peak-p.z >= 4));
    if (edges.every(Boolean)) {
      const span = edges[1].x-edges[0].x;
      const rise = peak - Math.max(...sides.map(side => side.at(-1).z));
      if (valid(span,6,32) && valid(rise,4,28)) {
        metrics.noseSpan = span;
        metrics.rise = rise;
      }
    }
    return metrics;
  }

  function dimensions(frame,metrics) {
    if (!valid(metrics.width,105,185)) return null;
    const width = Math.round(metrics.width);
    if (!valid(metrics.noseSpan,12,26)) return {width};
    const bridge = Math.round(metrics.noseSpan);
    const allowance = Math.round(9 + frame.rim*9 + frame.flare*4);
    const lens = Math.round((width-allowance-bridge)/2);
    const height = Math.round(lens*frame.aspect);
    const offset = valid(metrics.eyeSpan,40,85) ? (lens+bridge-metrics.eyeSpan)/2 : null;
    return {width,bridge,lens,height,offset};
  }

  const shapeTargets = {
    round:[.18,.64], square:[.9,.8], oval:[.5,.74],
    oblong:[.52,.93], heart:[.72,.74], diamond:[.65,.78]
  };
  const profiles = [{}, {curve:1,weight:.26}, {curve:.05,top:.72},
    {rim:.12,weight:.24}, {lift:1,flare:1}];

  function similarity(frame,target) {
    const keys = Object.keys(target);
    if (!keys.length) return null;
    return 1-keys.reduce((sum,key) => sum+Math.abs(frame[key]-target[key]),0)/keys.length;
  }

  function recommendEyewear({result,metrics = {}},style = 0) {
    if (!usable(result)) return [];
    const front = result.frontRatios;
    const jaw = front?.jaw_to_cheek ?? result.ratios.jaw;
    const sharp = result.depthFeatures?.jaw_sharpness;
    const cheek = result.depthFeatures?.cheek_prominence;
    const length = front?.length_to_width;
    const forehead = front?.forehead_to_cheek;
    const targets = {bottom:clamp(.5+(.85-jaw)*1.8)};
    if (valid(length,.7,2)) targets.aspect = .62+.29*clamp((length-1.08)/.48);
    if (valid(metrics.middle,.25,.7)) {
      const height = .62+.29*clamp((metrics.middle-.37)/.21);
      targets.aspect = targets.aspect == null ? height : .6*targets.aspect+.4*height;
    }
    if (valid(forehead,.4,1.4)) targets.top = clamp(.52+(.9-forehead)*2.4);
    if (valid(metrics.browGap,.03,.1)) targets.top = Math.min(targets.top ?? 1,.28);
    const contour = {};
    if (valid(sharp,0,1)) contour.curve = .15+.77*sharp;
    if (valid(cheek,0,1)) {
      contour.flare = .38+.32*cheek;
      contour.weight = .64-.39*cheek;
    }
    const shapes = result.faceShape;
    const votes = shapes?.source === "manual" ? {[shapes.label]:1} : shapes?.automatic?.scores || {};
    return frames.map(frame => {
      const size = dimensions(frame,metrics);
      const fit = size?.offset != null ? clamp(1-Math.abs(size.offset)/10) : null;
      let sum = 0, total = 0;
      for (const [name,[curve,aspect]] of Object.entries(shapeTargets)) {
        const vote = votes[name];
        if (!valid(vote,0,1)) continue;
        sum += vote*similarity(frame,{curve,aspect});
        total += vote;
      }
      const parts = [[30,similarity(frame,targets)],[25,similarity(frame,contour)],
        [20,fit],[15,total ? sum/total : null],[10,similarity(frame,profiles[style] || {})]];
      const active = parts.filter(([,value]) => Number.isFinite(value));
      const score = active.reduce((s,[w,v]) => s+w*v,0)/active.reduce((s,[w]) => s+w,0);
      const reasons = [];
      if (sharp >= .6 && frame.curve >= .55) reasons.push("下颌折角清晰，弧形边缘能柔化轮廓");
      if (valid(sharp,0,.4) && frame.curve < .5) reasons.push("下颌线偏柔和，直线框边能增加轮廓感");
      if (targets.aspect >= .8 && frame.aspect >= .76)
        reasons.push(length >= 1.36 ? "脸型偏长，较高的镜片能分割纵向留白" : "中庭占比较大，较高的镜片能减少留白");
      if (targets.aspect <= .71 && frame.aspect < .73) reasons.push("较浅的镜片为下半脸保留更多空间");
      if (targets.top <= .35 && frame.top < .5) reasons.push("轻薄上沿能减轻眉眼区域的视觉重量");
      if (targets.top >= .65 && frame.top > .6) reasons.push("额头相对较窄，清晰的上沿能增加横向延伸感");
      if (jaw < .82 && frame.bottom >= .5) reasons.push("下颌较窄，清晰的下沿能平衡上下轮廓");
      if (cheek > .6 && frame.weight < .5) reasons.push("颧部较突出，轻框能减少两侧的厚重感");
      if (!reasons.length) reasons.push(frame.curve >= .55 ? "圆润的边缘让轮廓更柔和" : "清晰的框线让轮廓更利落");
      return {frame,size,score,reasons:reasons.slice(0,2)};
    }).sort((a,b) => b.score-a.score);
  }
  function element(tag, text, className) {
    const el = document.createElement(tag);
    if (text) el.textContent = text;
    if (className) el.className = className;
    return el;
  }

  function drawing(frame) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg","svg");
    svg.setAttribute("viewBox","0 0 260 122");
    svg.setAttribute("aria-hidden","true");
    const h = frame.aspect;
    const y = 61-50*h;
    const join = y+33*h;
    const stroke = 1.3+frame.rim*7;
    const outline = frame.rim ? "currentColor" : "var(--hair-tertiary)";
    // Only static catalog paths and derived numeric coordinates enter this SVG.
    const lens = '<path d="'+frame.path+'" fill="var(--hair-accent-soft)" stroke="'+outline+'" stroke-width="'+stroke+'"/>';
    const brow = frame.name === "眉框" ? '<path d="M0 6Q45 -6 100 12" stroke="currentColor" stroke-width="11" fill="none"/>' : "";
    svg.innerHTML = '<g stroke-linejoin="round" stroke-linecap="round">'+
      '<g transform="translate(14 '+y+') scale(1 '+h+')">'+lens+brow+'</g>'+
      '<g transform="translate(246 '+y+') scale(-1 '+h+')">'+lens+brow+'</g>'+
      '<path d="M112 '+join+' q18 -13 36 0 M6 '+join+'h11 M243 '+join+'h11" fill="none" stroke="currentColor" stroke-width="'+Math.max(3,stroke)+'"/></g>';
    return svg;
  }

  function mount(panel, offline, native, saved) {
    let style = 0;
    const action = (title, name) => {
      const button = element("button",title,"opt-action");
      button.onclick = () => native.postMessage({action:name});
      return button;
    };
    function empty(message) {
      panel.replaceChildren(element("h1","扫描后选镜框"),element("p",message),
        action("开始扫描","scan"));
    }
    function render(data, live) {
      const {result,metrics = {},skinTone} = data;
      if (!usable(result)) return empty("这次测量没有完整的下颌与颧部数据，请重新扫描。");
      const picker = element("select");
      picker.setAttribute("aria-label","搭配风格");
      styles.forEach((name,index) => picker.add(new Option(name,index)));
      picker.value = String(style);
      const header = element("div",null,"opt-row");
      header.append(element("h1","适合你的镜框"),picker);
      const status = [live ? "本次扫描" : "最近的测量记录"];
      const shape = result.faceShape;
      if (shape?.name) status.push(shape.name + (shape.source !== "manual" && shape.automatic?.ambiguous
        ? " / "+shape.automatic.runnerUpName : ""));
      const ratio = result.frontRatios?.length_to_width;
      if (Number.isFinite(ratio)) status.push("脸长宽比 "+ratio.toFixed(2));
      const list = element("div");
      list.setAttribute("aria-live","polite");
      panel.replaceChildren(header,element("p",status.join(" · ")),list);
      function update() {
        const choices = recommendEyewear(data,style).slice(0,3);
        list.replaceChildren();
        for (const [index,{frame,size,score,reasons}] of choices.entries()) {
          const card = element("article");
          const row = element("div",null,"opt-row");
          row.append(element("h2",frame.name),element("strong",Math.round(score*100)+" 分"));
          card.append(row,drawing(frame),element("p",reasons.join("。")+"。"));
          const thickness = frame.rim === 0 ? "无框" : frame.rim <= .3 ? "细边" : frame.rim < .65 ? "中细边" : "粗边";
          const detail = element("details");
          detail.open = index === 0;
          detail.append(element("summary",thickness+" · 镜片高宽比 "+frame.aspect.toFixed(2)));
          const range = (value, margin) => (value-margin)+"–"+(value+margin)+" mm";
          const specs = element("dl");
          function spec(name,value) {
            specs.append(element("dt",name),element("dd",value));
          }
          if (size) spec("试戴总宽",range(size.width,3));
          if (size?.lens) {
            spec("单片宽 × 高",range(size.lens,1)+" × "+range(size.height,2));
            spec("鼻桥试戴宽度",range(size.bridge,2));
            spec("镜框几何中心距",size.lens+size.bridge+" mm 左右");
          }
          spec("鼻托",metrics.rise >= 9 ? "可试一体式鼻托" : "优先试可调鼻托");
          const colors = style === 4 ? "琥珀、深绿" : style === 2 ? "哑黑、枪灰"
            : style === 1 ? "浅茶、透明灰" : style === 3 ? "银色、钛灰"
            : skinTone?.[0]-skinTone?.[2] > .15 ? "茶棕、香槟金" : "枪灰、深棕";
          spec("建议颜色",colors);
          detail.append(specs);
          if (valid(metrics.rise,4,7) || result.depthFeatures?.cheek_prominence > .62)
            detail.append(element("p","试戴时微笑，检查下框是否顶到颧部。"));
          if (metrics.browGap < .1) detail.append(element("p","眉眼距离较近，留意上沿是否遮眉。"));
          card.append(detail);
          list.append(card);
        }
      }
      picker.onchange = () => { style = Number(picker.value); update(); };
      update();
      const info = element("section",null,"opt-note");
      info.append(element("h2","试戴参考"));
      if (metrics.width) {
        info.append(element("p","眼部高度的面宽约 "+Math.round(metrics.width)+" mm，双眼定位点间距约 "+
          Math.round(metrics.eyeSpan)+" mm。尺寸由面部网格和框形估算，请以实物试戴为准。"));
        const label = element("label","对比手上的镜框总宽（mm）");
        const input = element("input");
        input.type = "number";
        input.inputMode = "decimal";
        input.placeholder = "输入外沿到外沿的宽度";
        const verdict = element("p");
        verdict.setAttribute("role","status");
        input.oninput = () => {
          const width = input.valueAsNumber;
          if (!input.value) verdict.textContent = "";
          else if (!valid(width,80,220)) verdict.textContent = "请核对总宽和单位";
          else {
            const difference = width - Math.round(metrics.width);
            const fit = Math.abs(difference) <= 3 ? "接近建议范围" : difference < 0 ? "可能偏窄" : "可能偏宽";
            verdict.textContent = fit+"，相对目标总宽偏差 "+(difference/Math.round(metrics.width)*100).toFixed(1)+"%";
          }
        };
        label.append(input);
        info.append(label,verdict);
        if (!valid(metrics.noseSpan,12,26)) info.append(element("p","鼻梁截面不完整，仅提供总宽参考。"));
      } else info.append(element("p","缺少稳定的眼部或侧面测量，仅提供款式和比例建议。重新扫描时请平视并保持正脸。"));
      info.append(element("p","评分用于比较款式。眼部定位点间距不能代替验光瞳距。"));
      panel.append(info);
      if (live && !result.frontRatios) {
        info.append(element("p","当前按下颌和颧部推荐，补扫额头可加入全脸比例。"));
        panel.append(action("补扫额头","forehead"));
      }
      panel.append(action("重新扫描","scan"));
    }
    if (saved) render(saved,false);
    else empty("还没有可用的测量记录。扫描一次，即可比较框形、比例和试戴尺寸。");
    return scan => {
      try {
        render(measure(scan,offline),true);
        window.scrollTo(0,0);
        return true;
      } catch {
        empty("无法读取这次扫描，请重新测量。");
        return false;
      }
    };
  }

  return {mount,measure,measureOptics,recommendEyewear,usable};
})();
if (typeof module !== "undefined") module.exports = Eyewear;
