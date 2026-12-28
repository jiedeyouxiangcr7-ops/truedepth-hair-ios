// Styling priors are adjustable heuristics. Measurements are in mm. SVG coordinates are normalized.
const Eyewear = (() => {
  const english = () => globalThis.HairLocale?.language === "en";
  const t = (zh,en) => english() ? en : zh;
  const faceNames = {round:"Round",square:"Square",oval:"Oval",oblong:"Oblong",heart:"Heart",diamond:"Diamond"};
  const styles = ["自然协调", "柔和亲和", "利落干练", "斯文知性", "时尚个性"];
  const englishStyles = ["Balanced","Soft","Sharp","Refined","Bold"];
  const valid = (n,min,max) => Number.isFinite(n) && n >= min && n <= max;
  const clamp = n => Math.max(0,Math.min(1,n));
  const usable = r => valid(r?.frontRatios?.jaw_to_cheek ?? r?.ratios?.jaw,.35,1.35);
  // Paths are original normalized left lenses. Split at the hinges so a brow
  // or a semi-rim follows the actual lens edge. Mirror the whole lens at render.
  // id, family, Chinese and English names, curve, height/width, flare, upper
  // and lower emphasis, rim thickness, lift, visual weight, bilingual description,
  // upper/lower paths,
  // bridge construction, rim treatment. All styling traits are unitless.
  const frames = [
    ["round","round","圆框","Round",1,1,.2,.4,.4,.3,0,.4,
      "正圆轮廓让视线落在眼睛周围","A circular outline draws attention to your eyes",
      "M0 50A50 50 0 0 1 100 50","A50 50 0 0 1 0 50"],
    ["oval","oval","椭圆框","Oval",.98,.67,.35,.35,.35,.2,0,.25,
      "横向椭圆带来柔和的延伸感","A horizontal oval adds width with soft edges",
      "M0 50A50 50 0 0 1 100 50","A50 50 0 0 1 0 50"],
    ["square","square","正方框","Square",.1,.89,.65,.8,.8,.8,0,.88,
      "直角和粗边突出方正的轮廓","Bold corners give the frame a structured outline",
      "M0 32V8Q0 0 8 0H92Q100 0 100 8V32","V92Q100 100 92 100H8Q0 100 0 92Z","flat"],
    ["rectangle","rect","矩形框","Rectangle",.12,.59,.75,.55,.45,.43,0,.5,
      "平直的上下沿强调横向线条","Parallel rims emphasize horizontal lines",
      "M0 32V8Q0 0 8 0H92Q100 0 100 8V32","V92Q100 100 92 100H8Q0 100 0 92Z"],
    ["soft-square","square","圆角方框","Soft square",.55,.76,.5,.5,.5,.48,.1,.5,
      "圆角保留方框的清晰边界，又减弱了棱角感","Rounded corners soften a defined square outline",
      "M0 32Q0 0 26 0H74Q100 0 100 32","V70Q100 100 73 100H27Q0 100 0 70Z"],
    ["boston","panto","波士顿框","Boston",.82,.88,.4,.6,.42,.45,.18,.5,
      "略平的眉线与圆弧下沿形成对比","A flatter brow contrasts with the curved lower rim",
      "M0 32Q0 0 48 0Q100 0 100 32","Q96 100 50 100Q5 100 0 32"],
    ["wellington","trapezoid","威灵顿框","Wellington",.32,.75,.72,.8,.58,.72,.28,.75,
      "上宽下收的轮廓让重心靠近眉眼","The tapered outline draws attention to the brow",
      "M2 32L0 4Q50 -3 100 7L96 32","L93 73Q90 100 48 100Q14 100 10 73Z"],
    ["aviator","pilot","飞行员框","Aviator",.68,.86,.84,.55,.68,.25,.12,.48,
      "水滴形下沿把视线引向两侧","Drooping outer curves draw the eye outward",
      "M1 32Q1 0 58 0Q105 0 99 32","Q86 94 38 100Q-6 100 1 32","double"],
    ["browline","brow","眉框","Browline",.46,.72,.62,1,.14,.52,.28,.6,
      "厚眉线和细下沿把视觉重心上移","A strong brow and light lower rim draw attention upward",
      "M2 32L0 6Q45 -6 100 12L98 32","L94 62Q88 100 49 100Q6 100 3 54Z","arch","brow"],
    ["cat-eye","cat","猫眼框","Cat-eye",.58,.69,1,.86,.3,.63,1,.72,
      "尖翘外角顺着眉尾向外延伸","Pointed tips extend the line of the brows",
      "M5 32Q2 18 0 0Q90 5 100 32","Q100 98 55 100Q18 100 5 32"],
    ["polygon","geo","多边形框","Octagon",.22,.8,.59,.44,.44,.26,.18,.4,
      "八段折线给圆润的轮廓增添棱角","Eight short edges add subtle angles",
      "M0 32V25L21 0H77L100 24V32","V72L78 100H23L0 72Z"],
    ["rimless","rimless","无框眼镜","Rimless",.6,.63,.35,.05,.05,0,.05,.05,
      "无框设计让眉眼轮廓更清楚","The rimless edge leaves your features visible",
      "M0 32V12Q43 -7 100 8V32","V58Q98 100 51 100Q1 99 0 69Z"],

    // Wire rounds, panto and shallow ovals
    ["wire-round","round","细丝圆框","Wire round",.99,.94,.33,.18,.2,.09,.04,.13,
      "细线条减轻了正圆框的存在感","Fine rims keep the round silhouette light",
      "M1 40C8 -14 92 -14 99 40","C107 120 -7 120 1 40"],
    ["saddle-round","round","鞍桥厚圆框","Saddle round",.96,.91,.52,.88,.87,.98,.08,.98,
      "厚圆边和鞍形鼻桥连成柔和的曲线","A saddle bridge echoes the thick rounded rims",
      "M0 40C0 -14 100 -14 100 40","C100 120 0 120 0 40","saddle"],
    ["crown-panto","panto","皇冠潘托框","Crown panto",.63,.91,.52,.73,.43,.55,.34,.59,
      "多折上沿配圆底，眉线更有层次","A faceted crown defines the brow above a rounded base",
      "M0 32L15 5L50 0L85 5L100 32","C99 123 3 123 0 32","keyhole"],
    ["keyhole-panto","panto","锁孔梨形框","Keyhole pear",.87,.96,.56,.76,.61,.7,.17,.69,
      "锁孔桥和收窄的圆底呼应鼻梁曲线","A keyhole bridge echoes the tapered curves below",
      "M0 32C0 12 24 0 49 0S100 10 100 32","C100 67 80 100 48 100S3 61 0 32","keyhole"],
    ["flat-panto","panto","平顶波士顿框","Flat-top Boston",.58,.84,.45,.53,.28,.29,.09,.32,
      "平顶拉出横线，圆底保留柔和感","A flat brow adds width above a soft rounded base",
      "M0 32L3 13Q4 0 16 0H86Q100 0 100 32","C100 125 0 121 0 32","flat"],
    ["slim-oval","oval","复古窄椭圆框","Slim oval",.96,.49,.48,.31,.32,.23,.08,.26,
      "狭长的弧线把视觉重心留在眼周","A narrow oval keeps the focus close to your eyes",
      "M0 43C0 -11 98 -18 100 43","C102 118 0 120 0 43"],
    ["capsule","oval","胶囊框","Capsule",.76,.54,.66,.7,.67,.76,.02,.72,
      "两端的圆弧柔化了粗边的平直线条","Rounded ends soften the bold parallel rims",
      "M0 50Q0 0 27 0H73Q100 0 100 50","Q100 100 73 100H27Q0 100 0 50","saddle"],
    ["walnut","oval","胡桃形框","Walnut",.85,.74,.6,.48,.54,.43,.38,.44,
      "外角稍高，平缓下弧衬托眼尾","Raised corners and a soft lower arc accent the outer eyes",
      "M0 32Q0 0 40 0Q94 0 100 32","C101 117 11 132 0 32","keyhole"],
    ["egg","oval","水滴椭圆框","Drop oval",.94,.83,.28,.26,.56,.24,.04,.28,
      "下半圈更饱满，增加下沿的分量","A fuller lower curve adds weight below the eyes",
      "M4 32C18 -11 85 -11 96 32","C115 119 -19 128 4 32"],

    // Architectural rectangles, deep squares and tapered fronts
    ["micro-rect","rect","窄长方框","Slim rectangle",.06,.46,.86,.64,.61,.6,.04,.61,
      "极浅的直边保留较多面颊留白","A shallow cut leaves the cheeks open",
      "M0 32V6Q0 0 5 0H96Q100 0 100 6V32","L97 87Q96 100 90 100H10Q3 100 3 87Z","flat"],
    ["chamfer","rect","斜切矩形框","Cut-corner rectangle",.16,.63,.67,.31,.31,.17,.16,.21,
      "切去四角让直边更轻巧","Clipped corners lighten the straight edges",
      "M0 32V13L11 0H88L100 17V32","L97 83L82 100H14L2 84Z"],
    ["cushion","square","枕形框","Cushion",.69,.9,.53,.62,.68,.62,.04,.63,
      "饱满圆角使深框显得柔和","Generous corner curves soften the deep frame",
      "M1 32Q3 5 27 2Q50 -2 73 2Q98 4 99 32","Q102 69 94 84Q86 100 50 100Q15 100 7 84Q-2 68 1 32","saddle"],
    ["deep-square","square","宽边深方框","Bold deep square",.23,.98,.7,.95,.93,1,.12,.98,
      "深镜片和宽边让眼周轮廓更鲜明","Deep lenses and bold rims define the eye area",
      "M0 32V11Q0 4 9 3Q50 -3 92 3Q100 4 100 11V32","L98 79Q97 100 78 100H24Q3 100 2 79Z","keyhole"],
    ["flat-top","trapezoid","平顶梯形框","Flat-top trapezoid",.08,.72,.92,.95,.7,.85,.12,.86,
      "贯通的平顶突出眉线的横向跨度","A continuous top bar extends the brow line",
      "M4 32L0 0H100L96 32","L89 91Q88 100 81 100H19Q12 100 11 91Z","bar"],
    ["d-front","trapezoid","D 形框","D-frame",.44,.66,.76,.72,.48,.58,.23,.59,
      "平顶与圆底兼顾利落和柔和","A flat top balances a curved lower edge",
      "M0 32V5Q0 0 5 0H95Q100 0 100 5V32","Q100 100 50 100Q0 100 0 32","keyhole"],
    ["inverse-trapezoid","trapezoid","下展梯形框","Flared base",.34,.74,.32,.28,.74,.44,0,.49,
      "下缘比上缘更宽，视觉重心略向下移","A wider base shifts emphasis downward",
      "M6 32Q8 0 17 0H82Q93 0 94 32","L100 75Q102 100 86 100H13Q-1 100 0 75Z","arch","lower"],
    ["rounded-rect","rect","柔角长方框","Soft rectangle",.42,.58,.52,.41,.42,.33,.03,.36,
      "长直边两端的圆角减弱了锐利感","Small curves soften the ends of the long rims",
      "M0 32Q0 0 18 0H82Q100 0 100 32","V64Q100 100 82 100H18Q0 100 0 64Z","flat"],
    ["navigator","pilot","双梁领航框","Navigator",.24,.82,.83,.72,.41,.28,.08,.48,
      "双梁和深方轮廓突出眉眼的层次","A double bridge adds structure to deep square lenses",
      "M0 32V11Q0 0 12 0H88Q100 0 100 11V32","L95 78Q93 100 71 100H19Q0 100 0 79Z","double"],
    ["caravan","pilot","双梁窄方框","Slim double bridge",.18,.62,.69,.65,.27,.17,.02,.31,
      "纤细双梁给窄方框增加层次","Two fine bars add detail to a slim rectangular shape",
      "M0 32V16Q0 0 13 0H84Q100 0 100 16V32","V74Q100 100 80 100H15Q0 100 0 75Z","double"],
    ["pilot-drop","pilot","深水滴飞行框","Deep teardrop",.83,.98,.73,.42,.61,.18,.14,.34,
      "饱满的水滴弧线延伸到眼下","Deep teardrop curves extend below the eyes",
      "M2 32Q5 0 60 0Q110 0 98 32","C72 116 -11 131 2 32","double"],
    ["pilot-geo","pilot","切角飞行框","Faceted pilot",.29,.9,.74,.45,.5,.21,.22,.34,
      "斜切下角让飞行框线条更利落","Beveled lower corners sharpen the pilot silhouette",
      "M0 32L9 9L64 0L92 6L100 32","L74 79L38 100L9 90Z","double"],

    // Lifted ends and contrasting upper rims
    ["soft-cat","cat","微翘猫眼框","Soft cat-eye",.72,.72,.78,.55,.34,.34,.65,.39,
      "微翘的圆角轻轻抬高眼尾","Gently curved tips add a subtle lift",
      "M2 32L0 8Q0 3 8 2Q83 -8 100 32","C102 111 16 134 2 32"],
    ["slim-cat","cat","细长猫眼框","Slim cat-eye",.4,.51,.98,.74,.42,.53,.94,.55,
      "细长上沿把视线引向外角","Slim upper rims lead the eye toward the tips",
      "M6 32L0 0Q78 0 100 32","Q103 100 54 100Q22 100 6 32","flat"],
    ["butterfly","wing","蝶形框","Butterfly",.74,.89,.96,.72,.65,.6,.8,.74,
      "向两侧展开的弧线强调上半脸宽度","Sweeping curves add width around the eyes",
      "M0 32Q0 -30 100 32","C101 82 82 99 37 100Q0 100 0 32","saddle"],
    ["wing","wing","折翼上扬框","Angular wing",.2,.77,1,.84,.38,.56,.96,.62,
      "锋利的折角和粗上沿突出眉尾","Sharp wings and bold upper rims accent the brow ends",
      "M4 32L0 0L73 6L100 32","L91 78L70 100H31L14 78Z","arch","brow"],
    ["almond","cat","杏仁框","Almond",.91,.6,.8,.39,.42,.25,.56,.3,
      "两端渐收的曲线呼应眼形","Tapered curves echo the shape of the eyes",
      "M0 32Q30 -32 100 32","Q100 87 56 100Q18 100 0 32"],
    ["round-brow","brow","复古圆眉框","Round browline",.86,.9,.61,.94,.19,.36,.32,.5,
      "弧形眉线勾出圆框上缘","A rounded brow accent follows the circular rim",
      "M1 32Q2 0 49 0Q95 0 99 32","C107 122 -6 123 1 32","arch","brow"],
    ["straight-brow","brow","平眉半框","Straight brow",.15,.65,.68,.91,.08,.5,.04,.47,
      "平眉线下方留空，减轻面颊处的分量","An open lower edge keeps the cheeks clear",
      "M0 32V4H93Q100 4 100 17V32","L96 75Q94 100 75 100H20Q0 100 0 74Z","flat","semi"],
    ["arch-brow","brow","拱眉半框","Arched brow",.64,.77,.73,.8,.09,.35,.5,.36,
      "拱形上沿衬托眉弓，镜片下沿轻透","An arched rim accents the brows above an open base",
      "M0 32Q0 8 33 2Q78 -5 100 32","Q100 100 50 100Q6 100 0 32","arch","semi"],

    // Faceted and drilled silhouettes
    ["hex","geo","横六角框","Wide hexagon",.06,.68,.8,.37,.4,.19,.1,.23,
      "左右尖角把框形向两侧拉开","Side points extend the frame horizontally",
      "M0 47L22 0H78L100 47","L78 100H22Z","flat"],
    ["tall-hex","geo","纵六角框","Tall hexagon",.11,.96,.48,.42,.5,.25,.05,.31,
      "上下折角为眼下增加纵向覆盖","Upper and lower points give the lens extra depth",
      "M0 32V22L50 0L100 22V32","V78L50 100L0 78Z"],
    ["soft-hex","geo","圆角六边框","Soft hexagon",.5,.82,.59,.36,.34,.2,.21,.24,
      "圆角让六边形的转折更加平缓","Curved corners soften the six-sided silhouette",
      "M1 32L12 12Q17 0 32 0H70Q84 0 90 14L99 32","Q104 46 91 73Q80 100 50 100Q17 100 8 73Q-4 46 1 32"],
    ["pentagon","geo","五角框","Pentagon",.15,.85,.78,.67,.56,.48,.29,.52,
      "下沿的折线把视线带向镜片中心","Angled lower edges lead the eye toward each lens center",
      "M3 32L0 4Q50 -4 100 4L97 32","L91 76L50 100L9 76Z","keyhole"],
    ["oval-drill","rimless","无框小椭圆","Rimless oval",1,.58,.39,.04,.04,0,.07,.04,
      "浅椭圆和无框边缘减少眼下遮挡","A shallow rimless oval leaves the cheeks visible",
      "M1 40C8 -14 92 -14 99 40","C107 120 -7 120 1 40"],
    ["rect-drill","rimless","无框切角方镜","Rimless bevel",.12,.56,.62,.07,.05,0,.12,.06,
      "镜片切角保留线条感，又没有厚边","Beveled lenses add definition without a heavy rim",
      "M0 32V9L70 0L100 19V32","V77L84 100H17L0 87Z","flat"],
    ["wing-drill","rimless","无框蝶翼镜","Rimless wing",.67,.76,.9,.14,.09,0,.74,.1,
      "无框镜片轻轻上扬，保留眉尾的线条","Lifted rimless lenses leave the brow ends visible",
      "M0 32Q0 11 6 0Q68 0 100 32","Q100 82 69 96Q0 117 0 32"]
  ].map(([id,family,name,en,curve,aspect,flare,top,bottom,rim,lift,weight,note,noteEn,upper,lower,bridge="arch",edge="full"]) =>
    Object.freeze({id,family,name,en,curve,aspect,flare,top,bottom,rim,lift,weight,note,noteEn,upper,lower,bridge,edge,
      path:upper+lower+(lower.endsWith("Z") ? "" : "Z")}));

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
    if (!points) throw new Error(t("无法定位面部轮廓","Unable to locate your facial contours"));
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

  // Visual balance only. Aspect spans a much smaller range than curvature.
  // Each shape acts as a soft preference, never a filter on available frames.
  const shapeTargets = {
    round:   {curve:.15, aspect:.62, flare:.72},
    square:  {curve:.92, aspect:.71, weight:.34},
    oval:    {curve:.5,  aspect:.75},
    oblong:  {aspect:.95, top:.68, flare:.64},
    heart:   {curve:.75, aspect:.72, top:.26, weight:.32},
    diamond: {curve:.65, aspect:.77, lift:.66, top:.72}
  };
  // Bold styling can come from lifted corners, chunky rims or a narrow cut.
  // Compare against each silhouette independently instead of averaging them.
  const profiles = [null, [{curve:1,weight:.28}], [{curve:.05,top:.76}],
    [{rim:.04,weight:.09}], [{lift:1,flare:1},{rim:1,weight:1},{aspect:.47,flare:.82}]];

  function similarity(frame,target) {
    const keys = Object.keys(target);
    if (!keys.length) return null;
    const loss = keys.reduce((sum,key) => {
      const distance = Math.abs(frame[key]-target[key]);
      return sum+clamp(key === "aspect" ? distance*2 : distance);
    },0);
    return 1-loss/keys.length;
  }

  function shapePreferences(shape) {
    if (!shape) return [];
    const scores = shape.automatic?.scores;
    if (shape.source === "manual" || !scores)
      return Object.hasOwn(shapeTargets,shape.label) ? [[shapeTargets[shape.label],1]] : [];
    // Classifier scores overlap and need not sum to one. Keep close runners-up
    // influential without letting several weak matches overwhelm the best one.
    const votes = Object.entries(shapeTargets)
      .filter(([name]) => valid(scores[name],0,1) && scores[name]>0)
      .map(([name,target]) => [target,scores[name]**4]);
    const total = votes.reduce((sum,[,vote]) => sum+vote,0);
    return total ? votes.map(([target,vote]) => [target,vote/total]) : [];
  }

  function recommendEyewear({result,metrics},style = 0) {
    if (!usable(result)) return [];
    metrics ??= {};
    const front = result.frontRatios;
    const jaw = front?.jaw_to_cheek ?? result.ratios.jaw;
    const sharp = result.depthFeatures?.jaw_sharpness;
    const cheek = result.depthFeatures?.cheek_prominence;
    const length = front?.length_to_width;
    const forehead = front?.forehead_to_cheek;
    const targets = {bottom:clamp(.5+(.85-jaw)*1.8)};
    if (valid(length,.7,2)) targets.aspect = .51+.46*clamp((length-1.03)/.57);
    if (valid(metrics.middle,.25,.7)) {
      const height = .47+.5*clamp((metrics.middle-.34)/.24);
      targets.aspect = targets.aspect == null ? height : .6*targets.aspect+.4*height;
    }
    if (valid(forehead,.4,1.4)) targets.top = clamp(.52+(.9-forehead)*2.4);
    if (valid(metrics.browGap,.03,.1)) targets.top = Math.min(targets.top ?? 1,.24);
    const contour = {};
    if (valid(sharp,0,1)) contour.curve = .08+.88*sharp;
    if (valid(cheek,0,1)) {
      contour.flare = .36+.39*cheek;
      contour.weight = .87-.75*cheek;
    }
    const votes = shapePreferences(result.faceShape);
    const profile = Number.isInteger(style) ? profiles[style] : null;
    // Downweight a lone jaw ratio on legacy scans and favor balanced proportions.
    const sparse = Object.keys(targets).length === 1 && !Object.keys(contour).length && !votes.length;
    const ranked = frames.map(frame => {
      const size = dimensions(frame,metrics);
      const fit = size?.offset != null ? clamp(1-Math.abs(size.offset)/10) : null;
      const shape = votes.length ? votes.reduce((sum,[target,v]) => sum+v*similarity(frame,target),0) : null;
      const parts = [[sparse ? 12 : 30,similarity(frame,targets)],[25,similarity(frame,contour)],
        [15,fit],[20,shape],[32,profile ? Math.max(...profile.map(p => similarity(frame,p))) : null],
        [12,sparse ? similarity(frame,shapeTargets.oval) : null]];
      const active = parts.filter(([,value]) => Number.isFinite(value));
      const score = active.reduce((s,[w,v]) => s+w*v,0)/active.reduce((s,[w]) => s+w,0);
      return {frame,size,score,reasons:explain(frame,targets,sharp,cheek,jaw,length)};
    }).sort((a,b) => b.score-a.score);

    // A second nearly identical option adds less to a three-card comparison.
    // Keep the best match intact and allow a strong runner-up to survive.
    const seen = new Map();
    for (const item of ranked) {
      const family = item.frame.family;
      const count = seen.get(family) || 0;
      item.score = Math.max(0,item.score-.045*count);
      seen.set(family,count+1);
    }
    return ranked.sort((a,b) => b.score-a.score);
  }

  function explain(frame,targets,sharp,cheek,jaw,length) {
    const reasons = [];
    if (valid(sharp,.6,1) && frame.curve >= .55)
      reasons.push(t("下颌折角清晰，弧形边缘能柔化轮廓","Curved edges soften a defined jawline"));
    if (valid(sharp,0,.4) && frame.curve < .5)
      reasons.push(t("下颌线偏柔和，直线框边能增加轮廓感","Straight edges add definition to a soft jawline"));
    if (targets.aspect >= .8 && frame.aspect >= .76)
      reasons.push(valid(length,1.36,2)
        ? t("脸型偏长，较高的镜片能分割纵向留白","Deeper lenses balance a longer face")
        : t("中庭占比较大，较高的镜片能减少留白","Deeper lenses balance a longer midface"));
    if (targets.aspect <= .71 && frame.aspect < .73)
      reasons.push(t("较浅的镜片为下半脸保留更多空间","Shallow lenses leave more of the lower face visible"));
    if (targets.top <= .35 && frame.top < .5)
      reasons.push(t("轻薄上沿能减轻眉眼区域的视觉重量","A light top edge keeps the brow area open"));
    if (targets.top >= .65 && frame.top > .6)
      reasons.push(t("额头相对较窄，清晰的上沿能增加横向延伸感","A defined upper rim visually widens a narrow forehead"));
    if (jaw < .82 && frame.bottom >= .5)
      reasons.push(t("下颌较窄，清晰的下沿能平衡上下轮廓","A defined lower rim balances a narrow jaw"));
    if (valid(cheek,.6,1) && frame.weight < .5)
      reasons.push(t("颧部较突出，轻框能减少两侧的厚重感","Light frames keep prominent cheekbones in focus"));
    // Pair an observation about the wearer with one distinctive frame detail.
    return [...reasons.slice(0,1),t(frame.note,frame.noteEn)];
  }

  function element(tag, text, className) {
    const el = document.createElement(tag);
    if (text) el.textContent = text;
    if (className) el.className = className;
    return el;
  }

  function drawing(frame) {
    if (!frames.includes(frame)) throw new TypeError("Unknown eyewear frame");
    const svg = document.createElementNS("http://www.w3.org/2000/svg","svg");
    svg.setAttribute("viewBox","0 0 260 122");
    svg.setAttribute("aria-hidden","true");
    const h = frame.aspect;
    const y = 61-50*h;
    // Upper paths start at the outer hinge and end opposite at the same
    // height, either at an explicit x coordinate or down the x=100 edge.
    const coords = frame.upper.match(/-?[\d.]+/g).map(Number);
    const outer = 14+coords[0], join = y+coords[1]*h;
    const inner = 14+(/V\d+$/.test(frame.upper) ? 100 : coords.at(-2));
    const stroke = 1.3+frame.rim*7;
    const light = !frame.rim || frame.edge === "semi" || frame.edge === "lower";
    const color = "currentColor";
    const faint = "var(--hair-tertiary)";
    // Only catalog constants and numeric coordinates enter this markup.
    const line = (d,width,ink=color,fill="none") =>
      '<path d="'+d+'" fill="'+fill+'" stroke="'+ink+'" stroke-width="'+width+'"/>';
    let lens = line(frame.path,light ? 1.65 : frame.edge === "brow" ? 2 : stroke,
      light ? faint : color,"var(--hair-accent-soft)");
    if (frame.edge === "brow" || frame.edge === "semi")
      lens += line(frame.upper,frame.edge === "brow" ? stroke+5 : stroke+2);
    if (frame.edge === "lower") {
      const lower = frame.lower.replace(/Z$/, "L"+coords[0]+" "+coords[1]);
      lens += line("M"+(inner-14)+" "+coords[1]+lower,stroke+1);
    }
    const side = (x,dir) => '<g transform="translate('+x+' '+y+') scale('+dir+' '+h+')">'+lens+'</g>';
    const inset = frame.rim ? 0 : 6;
    const left = inner-inset, right = 260-left;
    const bridge = {
      flat:"H"+right,
      arch:"Q130 "+(join-14)+" "+right+" "+join,
      saddle:"C124 "+join+" 118 "+(join-13)+" 130 "+(join-13)+"S136 "+join+" "+right+" "+join,
      keyhole:"Q125 "+join+" 123 "+(join-5)+"C115 "+(join-23)+" 145 "+(join-23)+" 137 "+(join-5)+"Q135 "+join+" "+right+" "+join,
      bar:"H"+right+"M114 "+y+"H146",
      double:"Q130 "+(join-9)+" "+right+" "+join+"M93 "+(y+3)+"H167"
    };
    const linkWidth = Math.max(2.8,stroke*.88);
    let links = line("M"+left+" "+join+bridge[frame.bridge],linkWidth);
    links += line("M6 "+join+"H"+(outer+inset)+"M254 "+join+"H"+(260-outer-inset),Math.max(4,stroke));
    if (!frame.rim) {
      for (const x of [outer+inset,left,right,260-outer-inset])
        links += '<circle cx="'+x+'" cy="'+join+'" r="2.8" fill="currentColor"/>';
    }
    svg.innerHTML = '<g stroke-linejoin="round" stroke-linecap="round">'+
      (frame.rim ? links : "")+side(14,1)+side(246,-1)+(frame.rim ? "" : links)+'</g>';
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
      panel.replaceChildren(element("h1",t("扫描后选镜框","Scan to find frames")),element("p",message),
        action(t("开始扫描","Start scan"),"scan"));
    }
    function render(data, live) {
      const {result,skinTone} = data;
      const metrics = data.metrics ?? {};
      if (!usable(result)) return empty(t("这次测量没有完整的下颌与颧部数据，请重新扫描。","Jaw or cheekbone measurements are missing. Please scan again."));
      const picker = element("select");
      picker.setAttribute("aria-label",t("搭配风格","Frame style"));
      (english() ? englishStyles : styles).forEach((name,index) => picker.add(new Option(name,index)));
      picker.value = String(style);
      const header = element("div",null,"opt-row");
      header.append(element("h1",t("适合你的镜框","Frames for you")),picker);
      const status = [live ? t("本次扫描","Current scan") : t("最近的测量记录","Latest scan")];
      const shape = result.faceShape;
      if (shape?.name) {
        const primary = t(shape.name,faceNames[shape.label]);
        const runner = shape.automatic;
        const secondary = t(runner?.runnerUpName,faceNames[runner?.runnerUp]);
        if (primary) status.push(primary + (shape.source !== "manual" && runner?.ambiguous && secondary
          ? " / "+secondary : ""));
      }
      const ratio = result.frontRatios?.length_to_width;
      if (Number.isFinite(ratio)) status.push(t("脸长宽比 ","Face L/W ")+ratio.toFixed(2));
      const list = element("div");
      list.setAttribute("aria-live","polite");
      panel.replaceChildren(header,element("p",status.join(" · ")),list);
      function update() {
        const choices = recommendEyewear(data,style).slice(0,3);
        list.replaceChildren();
        for (const [index,{frame,size,score,reasons}] of choices.entries()) {
          const card = element("article");
          const row = element("div",null,"opt-row");
          row.append(element("h2",t(frame.name,frame.en)),element("strong",Math.round(score*100)+t(" 分"," / 100")));
          card.append(row,drawing(frame),element("p",reasons.join(t("。",". "))+t("。",".")));
          const thickness = frame.rim === 0 ? t("无框","Rimless")
            : frame.edge === "semi" ? t("半框","Semi-rimless")
            : frame.rim <= .3 ? t("细边","Thin rim")
            : frame.rim < .65 ? t("中细边","Medium rim") : t("粗边","Thick rim");
          const detail = element("details");
          detail.open = index === 0;
          detail.append(element("summary",thickness+t(" · 镜片高宽比 "," · Lens H/W ")+frame.aspect.toFixed(2)));
          const range = (value, margin) => (value-margin)+"–"+(value+margin)+" mm";
          const specs = element("dl");
          function spec(name,value) {
            specs.append(element("dt",name),element("dd",value));
          }
          if (size) spec(t("试戴总宽","Frame width"),range(size.width,3));
          if (size?.lens) {
            spec(t("单片宽 × 高","Lens W × H"),range(size.lens,1)+" × "+range(size.height,2));
            spec(t("鼻桥试戴宽度","Bridge width"),range(size.bridge,2));
            spec(t("镜框几何中心距","Center spacing"),size.lens+size.bridge+t(" mm 左右"," mm approx."));
          }
          spec(t("鼻托","Nose pads"),valid(metrics.rise,9,28) ? t("可试一体式鼻托","Try an integrated bridge") : t("优先试可调鼻托","Try adjustable pads"));
          const colors = style === 4 ? t("琥珀、深绿","Amber, forest green") : style === 2 ? t("哑黑、枪灰","Matte black, gunmetal")
            : style === 1 ? t("浅茶、透明灰","Light brown, clear gray") : style === 3 ? t("银色、钛灰","Silver, titanium gray")
            : skinTone?.[0]-skinTone?.[2] > .15 ? t("茶棕、香槟金","Brown, champagne") : t("枪灰、深棕","Gunmetal, dark brown");
          spec(t("建议颜色","Colors"),colors);
          detail.append(specs);
          if (valid(metrics.rise,4,7) || valid(result.depthFeatures?.cheek_prominence,.62,1))
            detail.append(element("p",t("试戴时微笑，检查下框是否顶到颧部。","Smile to check that the lower rims clear your cheeks.")));
          if (valid(metrics.browGap,.03,.1)) detail.append(element("p",t("眉眼距离较近，留意上沿是否遮眉。","Check that the upper rims leave your brows visible.")));
          card.append(detail);
          list.append(card);
        }
      }
      picker.onchange = () => { style = Number(picker.value); update(); };
      update();
      const info = element("section",null,"opt-note");
      info.append(element("h2",t("试戴参考","Fit guide")));
      if (valid(metrics.width,105,185)) {
        const widthLabel = Math.round(metrics.width)+" mm";
        const spanLabel = Math.round(metrics.eyeSpan)+" mm";
        const span = valid(metrics.eyeSpan,40,85)
          ? t("，双眼定位点间距约 "+spanLabel,". Eye landmark spacing is about "+spanLabel) : "";
        info.append(element("p",t("眼部高度的面宽约 "+widthLabel+span+"。尺寸由面部网格和框形估算，请以实物试戴为准。",
          "Face width at eye level is about "+widthLabel+span+". Sizes are estimates. Check the fit in person.")));
        const label = element("label",t("对比手上的镜框总宽（mm）","Compare your frame width (mm)"));
        const input = element("input");
        input.type = "number";
        input.inputMode = "decimal";
        input.placeholder = t("输入外沿到外沿的宽度","Outside edge to outside edge");
        const verdict = element("p");
        verdict.setAttribute("role","status");
        input.oninput = () => {
          const width = input.valueAsNumber;
          if (!input.value) verdict.textContent = "";
          else if (!valid(width,80,220)) verdict.textContent = t("请核对总宽和单位","Check the width and units");
          else {
            const difference = width - Math.round(metrics.width);
            const fit = Math.abs(difference) <= 3 ? t("接近建议范围","Close to the suggested width") : difference < 0 ? t("可能偏窄","May be too narrow") : t("可能偏宽","May be too wide");
            verdict.textContent = fit+t("，相对目标总宽偏差 ",". Difference from target width: ")+(difference/Math.round(metrics.width)*100).toFixed(1)+"%";
          }
        };
        label.append(input);
        info.append(label,verdict);
        if (!valid(metrics.noseSpan,12,26)) info.append(element("p",t("鼻梁截面不完整，仅提供总宽参考。","Only overall width is available without a reliable bridge measurement.")));
      } else info.append(element("p",t("缺少稳定的眼部或侧面测量，仅提供款式和比例建议。重新扫描时请平视并保持正脸。","Only style and proportions are available. For sizing, scan again facing forward and looking straight ahead.")));
      info.append(element("p",t("评分用于比较款式。眼部定位点间距不能代替验光瞳距。","Scores compare styles. Eye landmark spacing is not a prescription pupillary distance.")));
      panel.append(info);
      if (live && !result.frontRatios) {
        info.append(element("p",t("当前按下颌和颧部推荐，补扫额头可加入全脸比例。","Suggestions use your jaw and cheekbones. Scan your forehead to include full facial proportions.")));
        panel.append(action(t("补扫额头","Scan forehead"),"forehead"));
      }
      panel.append(action(t("重新扫描","Scan again"),"scan"));
    }
    if (saved) render(saved,false);
    else empty(t("还没有可用的测量记录。扫描一次，即可比较框形、比例和试戴尺寸。","No measurements yet. Scan once to compare frame shapes, proportions and sizes."));
    return scan => {
      try {
        render(measure(scan,offline),true);
        window.scrollTo(0,0);
        return true;
      } catch {
        empty(t("无法读取这次扫描，请重新测量。","Unable to read this scan. Please try again."));
        return false;
      }
    };
  }

  return {mount,measure,measureOptics,recommendEyewear,usable,drawing};
})();
if (typeof module !== "undefined") module.exports = Eyewear;
