"use strict";

// Original, fitted geometry for the US and international collections. In the
// local frame X is left, Y is up and Z is forward. Curve dimensions are in mm
// on a 144 mm-wide reference face and scaled with the current head.
const HairSculpt = (() => {
  const studio = typeof HairStudioCuts !== "undefined" ? HairStudioCuts : require("./studio_cuts.js");
  const ids = new Set([
    ...studio.ids,
    "blowout_taper", "burst_frohawk", "edgar_crop", "hockey_flow",
    "waves_360", "high_top_fade", "two_strand_twists", "rounded_afro",
    "straight_cornrows", "shoulder_locs", "curly_broccoli", "hard_part_fade",
    "seoul_two_block", "london_mod", "rio_jaca", "tokyo_topknot"
  ]);
  const {sin,cos,PI,abs,pow,max,min,hypot,sqrt} = Math;
  const TAU = PI * 2;
  const clamp = (x,a=0,b=1) => min(b,max(a,x));
  const mix = (a,b,t) => a + (b-a)*t;
  function smooth(a,b,x) { const t = clamp((x-a)/(b-a)); return t*t*(3-2*t); }
  const add = (a,b,k=1) => [a[0]+b[0]*k,a[1]+b[1]*k,a[2]+b[2]*k];
  const sub = (a,b) => add(a,b,-1);
  const dot = (a,b) => a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
  const cross = (a,b) => [a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
  function unit(a) { const l=hypot(...a)||1; return [a[0]/l,a[1]/l,a[2]/l]; }
  const blend = (a,b,t) => add(a,sub(b,a),t);

  // An azimuthal disk avoids a seam at the nape and a singularity at the
  // crown. Rasterize the fitted cranium into it once, then all hairline points
  // and braid roots sample this same surface. Exclude the ear helix.
  function scalp(frame,head) {
    const w = frame.cheekHalfW, scale = w/72;
    const center = [0,frame.bridgeY+.12*frame.chinToBridge,-.39*w];
    const axes = [w,frame.crownY-center[1],1.28*w];
    const half = 55, res = 2*half+1, pixels = 23;
    const depth = new Float32Array(res*res);
    const positions = head.positions, indices = head.indices;
    const disk=[];
    for (let i=0;i<positions.length;i+=3) {
      let x=positions[i]/axes[0],y=(positions[i+1]-center[1])/axes[1],z=(positions[i+2]-center[2])/axes[2];
      if (y<.12 && abs(z)<.53) x=clamp(x,-.994,.994);
      const d=hypot(x,z), ratio=Math.atan2(d,y)/(d || 1);
      disk.push([half+pixels*x*ratio,half+pixels*z*ratio,hypot(x,y,z),y]);
    }
    for(let i=0;i<indices.length;i+=3){
      const a=disk[indices[i]],b=disk[indices[i+1]],c=disk[indices[i+2]];
      if(max(a[3],b[3],c[3])<-.73) continue;
      const bx=b[0]-a[0],by=b[1]-a[1],cx=c[0]-a[0],cy=c[1]-a[1];
      const det=bx*cy-cx*by;
      if(abs(det)<1e-8)continue;
      const y0=max(0,Math.ceil(min(a[1],b[1],c[1]))), y1=min(res-1,max(a[1],b[1],c[1]));
      const x0=max(0,Math.ceil(min(a[0],b[0],c[0]))), x1=min(res-1,max(a[0],b[0],c[0]));
      for(let y=y0;y<=y1;y++) for(let x=x0;x<=x1;x++){
        const u=((x-a[0])*cy-(y-a[1])*cx)/det, v=((y-a[1])*bx-(x-a[0])*by)/det;
        if(u<-.0001 || v<-.0001 || u+v>1.0001)continue;
        const j=y*res+x;
        depth[j]=max(depth[j],a[2]*(1-u-v)+b[2]*u+c[2]*v);
      }
    }
    const read = i => clamp(depth[i] || 1,.78,1.26);
    function surface(a,t,offset=0){
      const s=sin(a),c=cos(a),theta=clamp(t,0,2.31);
      const x=half+pixels*theta*s,y=half+pixels*theta*c;
      const i=Math.floor(x),j=Math.floor(y),k=j*res+i;
      const r=mix(mix(read(k),read(k+1),x-i),mix(read(k+res),read(k+res+1),x-i),y-j);
      const d=[s*sin(theta),cos(theta),c*sin(theta)];
      return d.map((v,k)=>center[k]+v*(axes[k]*r+scale*offset));
    }
    function clear(p,gap=1.5) {
      const x=(p[0]-center[0])/axes[0],y=(p[1]-center[1])/axes[1],z=(p[2]-center[2])/axes[2];
      const foot=surface(Math.atan2(x,z),Math.atan2(hypot(x,z),y),gap);
      return dot(sub(p,foot),sub(foot,center))<0?foot:p;
    }
    return {center,scale,surface,clear};
  }

  function build(id,frame,head) {
    if(!ids.has(id)) return null;
    const {center,scale:m,surface:S,clear}=scalp(frame,head);
    let seed=127; for(const c of id) seed=(seed*33+c.charCodeAt(0))>>>0;
    const rand=()=> ((seed=(Math.imul(1664525,seed)+1013904223)>>>0) / 4294967296);
    const jitter=()=>2*rand()-1;
    const positions=[], tangents=[], uvs=[], indices=[], attribs=[];
    const vertex=(p,t,u,v,ao,kind,opacity=1)=>{
      positions.push(...p); tangents.push(...t); uvs.push(u,v);
      attribs.push(2,ao,-kind,opacity);
    };
    const move=(p,x,y,z)=>add(p,[x,y,z],m);
    const normal=p=>unit(sub(p,center));
    const radial=(p,h)=>add(p,normal(p),m*h);
    // Parallel-transported elliptical sections keep flat locks from flipping
    // around a bend. Use the same triangle winding in WebGL, AR and USDZ.
    function strand(path,width,{flat=1,sides=6,light=1,kind=2,direction=null,twist=0}={}){
      const first=positions.length/3;
      let u=direction;
      for(let i=0;i<path.length;i++){
        const p=path[i], t=i/(path.length-1);
        const tangent=unit(sub(path[min(i+1,path.length-1)],path[max(0,i-1)]));
        if(!u || abs(dot(tangent,u))>.985) {
          const ref=normal(p);
          u=unit(cross(abs(dot(ref,tangent))<.96 ? ref : abs(tangent[0])<.90 ? [1,0,0] : [0,0,1],tangent));
        }
        u=unit(add(u,tangent,-dot(u,tangent)));
        const v=cross(tangent,u), r=m*(typeof width==="function"?width(t):width);
        const start=first+i*sides;
        for(let j=0;j<sides;j++){
          const a=TAU*j/sides+twist*t;
          const pt=add(add(p,u,r*cos(a)),v,flat*r*sin(a));
          vertex(pt,tangent,j/sides,t,light*(.91+.09*sin(PI*t)),kind);
          if(i){
            const a=start+j,b=start+(j+1)%sides;
            indices.push(a-sides,b-sides,a, b-sides,b,a);
          }
        }
      }
      const end=positions.length/3-sides;
      for(let j=1;j<sides-1;j++)indices.push(first,first+j+1,first+j,end,end+j,end+j+1);
    }
    const path=(steps,point)=>Array.from({length:steps+1},(_,i)=>point(i/steps));
    const arc=(p,b,c,d,steps=9)=>path(steps,t=>{
      const l=blend(p,b,t),r=blend(b,c,t),s=blend(c,d,t);
      return blend(blend(l,r,t),blend(r,s,t),t);
    });
    function lock(points,r,flat=.39,variation=jitter()){
      strand(points,t=>r*(.5+.65*sin(PI*pow(t,.85)))*max(.028,1-pow(t,3.2)),{
        flat,light:.92+.15*variation,sides:7,twist:variation*.42
      });
    }

    const waves=id==="waves_360", hard=id==="hard_part_fade", bun=id==="tokyo_topknot";
    const afro=id==="rounded_afro", high=id==="high_top_fade", burst=id==="burst_frohawk";
    const flow=id==="hockey_flow", two=id==="seoul_two_block", mod=id==="london_mod";
    const edgar=id==="edgar_crop", broccoli=id==="curly_broccoli", locs=id==="shoulder_locs";
    const twists=id==="two_strand_twists", rows=id==="straight_cornrows", blow=id==="blowout_taper";
    const jaca=id==="rio_jaca";
    const cut=studio.profile(id);
    // Adapt the front boundary to the natural hairline without letting an
    // incomplete forehead sample displace the crown.
    const hairline = Math.acos(clamp((frame.hairAnchorY-center[1])/(frame.crownY-center[1]),.34,.7));
    const frontEdge=clamp(hairline+.075,.93,1.18);
    function edge(a){
      if(cut)return cut.edge(a,frontEdge);
      const angle=Math.acos(clamp(cos(a),-1,1));
      const side=smooth(.67,1.24,angle),back=smooth(1.77,2.70,angle);
      let front=frontEdge+.04*sin(a*4)**2;
      if(edgar)front=1.315-.035*pow(sin(a),2);
      if(two||mod||broccoli)front=1.29-.06*sin(a)**2;
      if(waves||high||hard||jaca)front=frontEdge+.045-.026*cos(a*3);
      const nape=burst?2.22:flow||locs||mod?2.19:afro?2.03:bun||high?1.78:2.02;
      const ear=high?1.26:burst?1.2:edgar||hard?1.39:1.53;
      return mix(mix(front,ear,side),nape,back)+.155*Math.exp(-(((angle-1.12)/.138)**2));
    }
    // Place the wave centre behind the vertex. Use geodesic distance so the
    // ridges turn around the whorl instead of forming horizontal stripes.
    function wavePhase(a,t) {
      const d=Math.acos(clamp(cos(t)*cos(.4)-cos(a)*sin(t)*sin(.4),-1,1));
      return 47*d+.52*sin(4*a+3*d)*sin(t)+.47*sin(13*d);
    }
    function loft(a,t,s){
      if(cut)return cut.loft(a,t,s);
      const top=1-smooth(.35,1.55,t), f=max(0,cos(a))*sin(t), rear=max(0,-cos(a))*sin(t);
      const crest=1-smooth(.58,1,s);
      let h=6;
      if(waves)h=2.8+.61*sin(wavePhase(a,t));
      if(high)h=10+27*top;
      if(afro)h=37+20*top+2*sin(13*a)*sin(17*t)*sin(t);
      if(burst)h=2+(22+7*top)*(1-smooth(.23,.74,abs(sin(a)*sin(t))));
      if(broccoli)h=4+21*top+18*f;
      if(jaca)h=4+9*top;
      if(twists||locs)h=6+4*top;
      if(rows)h=.5;
      if(bun)h=3+7*top;
      if(edgar)h=3+14*top+9*f;
      if(two)h=6+14*top+7*f;
      if(mod)h=11+10*top+6*rear;
      if(hard)h=3+13*top+5*f;
      if(flow)h=10+11*top+8*rear;
      if(blow)h=5+24*top+12*f;
      if(jaca||burst||broccoli||afro||high) {
        // Low relief covers the spaces between individual curly locks.
        const u=sin(t)*cos(a),v=sin(t)*sin(a),w=cos(t);
        const grain=sin(u*46+v*19)*cos(v*31-w*37)+.55*cos(u*36-w*37);
        h+=(jaca?1.2:2.3)*grain*(1-smooth(.65,.97,s));
      }
      const ramp=afro?.987:edgar?.99:.97;
      const weight=smooth(1,ramp-.18,s);
      return 1.1+h*max(weight,crest);
    }
    const surfacePoint=(a,s)=>{
      const t=edge(a)*s;
      let p=S(a,t,loft(a,t,s));
      if(high){
        const y=frame.crownY+42*m;
        const percent=smooth(1.01,.74,t);
        const ax=m*(71-5*smooth(.86,1.35,t));
        const z=m*(cos(a)<0?94:83);
        const v=sin(a),w=cos(a),power=.79;
        const b=[ax*Math.sign(v)*pow(abs(v),power), y, center[2]+z*Math.sign(w)*pow(abs(w),power)];
        const frac=clamp(t/.70);
        p[0]=mix(p[0],b[0]*frac,smooth(1,.58,s));
        p[2]=mix(p[2],center[2]+(b[2]-center[2])*frac,smooth(1,.58,s));
        p[1]=mix(p[1],y-6*m*frac**6,percent);
        p=clear(p,1.5+2.8*smooth(1,.70,s));
      }
      if(hard&&cos(a)*sin(t)>-.48) {
        const part=abs(sin(a)*sin(t)-.62);
        p=radial(p,-7*smooth(.045,.007,part));
      }
      return p;
    };
    // Closed scalp underlay. The row style intentionally leaves real partings
    // between braids. The remaining close cuts fade into the model at the edge.
    if(!rows) {
      const nA=hard?156:116,nS=waves?92:high||jaca||burst||hard?55:40;
      for(let i=0;i<=nS;i++) for(let j=0;j<nA;j++){
        const a=TAU*j/nA,s=max(.0005,i/nS);
        let p=surfacePoint(a,s);
        const angle=Math.acos(clamp(cos(a),-1,1));
        const shortSide=!(flow||afro||mod||locs);
        const fade=shortSide?smooth(.76,1.21,angle)*(1-(burst?1:.38)*smooth(1.83,2.6,angle)):0;
        const taper=waves?.21:high||jaca?.32:burst?.38:.25;
        let opacity=cut?cut.opacity(a,s,s*edge(a)):mix(1,smooth(1.025,1-taper,s),fade);
        if(hard && cos(a)*sin(s*edge(a))>-.48) {
          opacity*=smooth(.001,.034,abs(sin(a)*sin(s*edge(a))-.62));
        }
        if(i===nS)p=radial(p,-1.6);
        const t=unit(sub(p,surfacePoint(a,s-.005)));
        const occ=waves? .92+.10*sin(wavePhase(a,edge(a)*s)) :
          high||jaca||burst? .91+.13*jitter() : .86+.055*jitter();
        vertex(p,t,j/nA,s,occ,1,opacity);
        if(i){
          const k=i*nA+j,next=i*nA+(j+1)%nA;
          indices.push(k-nA,k,next-nA, next-nA,k,next);
        }
      }
    }

    // Curls are swept helices along two local tangent axes. The tips and
    // the spacing vary deterministically so turning the head never reshuffles them.
    function curl(root,radius,turns,thickness,steps,depth=1){
      const n=normal(root),u=unit(cross(n,abs(n[1])>.94?[0,0,1]:[0,1,0])),v=cross(n,u);
      const phase=rand()*TAU;
      const pts=path(steps,t=>{
        const a=phase+t*turns*TAU,dr=radius*(.57+.43*sin(t*PI))*m;
        const p=add(add(root,u,dr*cos(a)),v,dr*sin(a));
        return add(p,n,m*depth*(-thickness+sin(PI*t)*1.85*thickness+.25*radius*t));
      });
      strand(pts,t=>thickness*(.64+.4*sin(PI*t))*max(.08,1-t**8),{
        flat:.83,sides:5,light:.84+rand()*.28,kind:3
      });
    }
    if(cut) studio.dress(cut, {
      frame, center, m, S, clear, edge, surfacePoint, move, radial, blend, arc, lock,
      path, strand, curl, rand, jitter
    });
    if(afro || high || burst || broccoli || jaca){
      const target=afro?725:high?690:broccoli?330:burst?470:635;
      // Distribute samples across the entire usable surface. A narrow angular
      // cone would put too many roots together at the top and leave bald sides.
      for(let i=0;i<target;i++){
        let a=i*2.399963+.065*jitter();
        let s=sqrt((i+.6)/target);
        if(burst) {
          const q=(i+.5)/target*3.1-1.02;
          const w=(2*((i*.61803399)%1)-1)*(.62-.24*smooth(.3,1.9,q));
          const theta=Math.acos(clamp(cos(q)*cos(w),-1,1));
          a=Math.atan2(sin(w),-sin(q)*cos(w));
          s=theta/edge(a);
          if(s>.969)continue;
          const r=1-.44*smooth(.33,.63,abs(w));
          curl(surfacePoint(a,s),r*(4.8+rand()*3.6),1.24,r*(3.8+1.4*rand()),10,1.2);
          continue;
        }
        if(high){
          // Cover the upright walls as well as the flat top.
          const theta=.50*s+.52*s*s;
          s=min(theta/edge(a),.87);
          const root=surfacePoint(a,s);
          curl(radial(root,.7),2.6+rand()*2.4,1.14,2.0+rand()*1.2,7);
          continue;
        }
        if(jaca){
          s*=.97-.27*smooth(.62,1.29,Math.acos(cos(a)));
          const r=1-.70*smooth(.6,.84,s)*smooth(.5,1.2,Math.acos(cos(a)));
          curl(surfacePoint(a,s),r*(2.3+rand()*2.7),1.21,r*(1.7+rand()*1.2),7,.81);
          continue;
        }
        s*=broccoli?.855:.985;
        const root=surfacePoint(a,s);
        if(afro)curl(root,3.8+rand()*3.5,1.18,3+rand()*2.5,8);
        else curl(root,6.7+rand()*5.2,1.34+rand()*.45,3.6+rand()*2.6,13,1.13);
      }
      if(broccoli) {
        for(let j=0;j<30;j++){
          const a=mix(-1.05,1.05,j/29),p=surfacePoint(a,.83+rand()*.10);
          const phase=jitter()*PI,drop=min(24+12*rand()+6*cos(a),(p[1]-frame.bridgeY)/m-10);
          const pts=path(21,t=>{
            const curve=t*12+phase;
            return move(p,8*sin(curve)+7*t*sin(a), -t*drop+5*sin(curve*.85),
              11*sin(PI*t)+7*cos(curve)+3*t);
          });
          strand(pts,t=>4.8*(1-.94*t**6),{sides:6,kind:3,light:.82+.29*rand()});
        }
      }
    }

    if(rows){
      // Sweep each braid from the front toward the nape on an arch of
      // nearly constant lateral inclination. Three plaits interlock per row.
      for(let j=0;j<10;j++){
        const side=(j-4.5)/4.5;
        const phi=side*1.19;
        const front=frontEdge-.22*side*side, back=1.99-.21*side*side;
        // Gather the roots toward each braid, leaving a narrow strip of real
        // scalp visible between adjacent rows.
        const root=(along,across,offset)=>{
          const lng=mix(-front,back,along),lat=phi+.116*across;
          const x=sin(lat)*(.84+.12*cos(lng)),y=cos(lng)*cos(lat);
          const z=-sin(lng)*cos(lat);
          return S(Math.atan2(x,z),Math.atan2(hypot(x,z),y),offset);
        };
        const start=positions.length/3;
        const bands=8,steps=54;
        for(let i=0;i<=steps;i++){
          for(let k=0;k<=bands;k++){
            const t=i/steps,u=k/bands*2-1;
            const lift=(1-.90*u*u)*smooth(0,.04,t)*smooth(1,.96,t);
            const p=root(t,u,.54+3.7*lift);
            const tangent=unit(sub(root(t+.03,u*.7,1),root(t,u,1)));
            vertex(p,tangent,(t+.032*abs(u))*5,(u+1)/2,.68+.16*lift,2);
            if(i&&k) {
              const n=start+i*(bands+1)+k,w=bands+1;
              indices.push(n-w-1,n-w,n, n-w-1,n,n-1);
            }
          }
        }
        const braid=path(66,t=>{
          const p=root(min(t/.835,1),0,5.5);
          if(t<=.835)return p;
          const tail=(t-.835)/.165;
          return move(p,-side*tail*3,-tail*(44+8*cos(j*2.6)), -tail*(12+10*abs(side)));
        });
        for(let k=0;k<3;k++){
          const points=braid.map((p,i)=>{
            const t=i/66, w=smooth(0,.055,t)*(1-.54*smooth(.79,1,t));
            const tangent=unit(sub(braid[min(66,i+1)],braid[max(0,i-1)]));
            const u=unit(cross(normal(p),tangent)),v=cross(tangent,u);
            const angle=TAU*(k/3+10*t);
            return add(add(p,u,4.35*m*cos(angle)*w),v,2.15*m*sin(2*angle)*w);
          });
          strand(points,t=>3.68*(.65+.35*smooth(0,.08,t))*(1-.56*smooth(.82,1,t)),{
            sides:6,light:.83+.085*k,kind:2
          });
        }
      }
    }

    if(twists||locs){
      const count=locs?62:32;
      for(let j=0;j<count;j++){
        const row=locs?j%3:j%2;
        const a=locs?mix(.43,TAU-.43,(j+.44)/count)+.04*jitter():TAU*j/count+.047*jitter();
        const lengthVar=9*jitter(),drift=13*jitter(),sway=9*jitter();
        const front=max(0,cos(a)),back=max(0,-cos(a)),side=sin(a);
        const p=S(a,.17+row*.295+.08*rand(),8);
        const reach=locs?.98:.83;
        const route=path(locs?24:37,t=>{
          const u=clamp(t/(locs?.47:.56));
          const theta=mix(.17+row*.295,edge(a)*reach,u*(1.8-.8*u));
          let q=S(a,theta,8+sin(PI*u)*9+row*(locs?4:2)+2*sin(8*t+j));
          const d=max(0,(t-(locs?.47:.56))/(locs?.53:.44));
          if(locs){
            const x=(side>=0?1:-1)*(86+row*6+3*cos(13*t+j)+sway)*(.89+.13*sin(PI*d));
            const y=mix(q[1],frame.chinY-m*(12+lengthVar+15*cos(j*1.75)+23*back),d);
            const z=q[2]+m*(-9*sin(PI*d)+5*cos(11*t+j)+drift*d);
            q=[mix(q[0],x*m,d*smooth(-.4,.48,cos(a))),y,z];
          }else{
            q=move(q,side*8*sin(d*PI),-d*(27+14*front+10*sin(j*3.7)),10*sin(d*PI)*cos(a));
          }
          return move(q,1.8*sin(t*15+j),1.8*sin(t*11+j),1.7*cos(t*14+j));
        });
        route[0]=p;
        if(locs){
          const r=4.3+rand()*2.8;
          strand(route,t=>r*(.93+.07*sin(26*t+j))*(1-.71*t**14),{sides:7,kind:3,light:.78+rand()*.31});
        }else{
          const angle=jitter()*PI;
          for(const k of [0,PI]){
            const points=route.map((p,i)=>{
              const tangent=unit(sub(route[min(route.length-1,i+1)],route[max(0,i-1)]));
              const radial=normal(p),u=unit(cross(radial,tangent)),v=cross(tangent,u);
              const th=angle+k+TAU*i*6/(route.length-1);
              return add(add(p,u,3.05*m*cos(th)),v,3.05*m*sin(th));
            });
            strand(points,t=>3.6*(1-.72*t**7),{sides:6,kind:2,light:.83+.17*rand()});
          }
        }
      }
    }
    // A layer of fine, overlapping locks follows the fitted surface between
    // the crown and the hairline. The shifted whorl gives the styles a sweep
    // even on the back of the head.
    if(flow||blow||two||mod||edgar||bun){
      const n=flow||blow?114:132;
      for(let j=0;j<n;j++){
        const a=TAU*(j+.4*jitter())/n,f=cos(a),side=sin(a);
        const brow=smooth(.34,.86,f);
        const fall=bun?.71:flow?.51:blow?.24:two?.44:.32;
        const finish=bun?.77:edgar?.71+brow*.28:two?.77+.17*brow:mod?.95:flow?.94:.81;
        const from=.018+rand()*.20;
        const bend=.04*jitter()+.025;
        const h=(bun?1.5:edgar?2.3:blow?5.4:4.4)+rand()*1.7;
        const mid=(bun?-.69:two?.17:flow?.22:mod?-.13:.08);
        const pts=path(18,u=>{
          const v=mix(from,finish,u);
          const x=v*edge(a)*side+(1-v)*(bun?0:mid)+bend*sin(u*PI);
          const z=v*edge(a)*f-(1-v)*fall;
          const az=Math.atan2(x,z),s=hypot(x,z)/edge(az);
          const root=surfacePoint(az,s);
          const lift=h*(.88*sin(PI*u)+.23*sin(2.8*PI*u+j*4));
          return radial(root,lift-1.45+u*.52);
        });
        strand(pts,t=>(bun?3.7:5.2)*(.48+.55*sin(t*PI))*(1-.90*t**6),{
          flat:bun?.37:.50,sides:6,light:.91+.13*jitter(),twist:.18*jitter()
        });
      }
    }

    if(bun){
      const knot=move(S(PI,.76,5),0,6,-7);
      // Slicked hair gathers on a rear crown anchor. Wind and tuck the bundle.
      for(let j=0;j<60;j++){
        const a=j*TAU/60, from=S(a,edge(a)*.87,2);
        const mid=surfacePoint(a,.54);
        const b=move(mid,0,12,-5);
        const c=move(knot,13*sin(a),7,25*cos(a));
        lock(arc(from,b,c,knot,14),6.1,.46);
      }
      for(let j=0;j<24;j++){
        const angle=TAU*j/24;
        const pts=path(19,t=>{
          const a=angle+1.72*t,r=11+23*sin(PI*t);
          return move(knot,r*cos(a),r*sin(a)*.78+12*t,-t*35+5*sin(a));
        });
        strand(pts,t=>6.1+1.8*sin(t*PI),{sides:7,light:.85+rand()*.19});
      }
      const end=move(knot,0,11,-34);
      strand(path(24,t=>move(end,12*cos(TAU*t),10*sin(TAU*t),0)),7,{sides:8});
      strand([move(end,0,0,8),move(end,0,0,-1)],9,{sides:10});
    }

    if(blow || flow){
      for(let j=0;j<96;j++){
        const row=Math.floor(j/24),col=(j%24)/23, x=2*col-1;
        const a=x*1.04+.025*jitter();
        const topStart=1.03-row*.30;
        const p=S(a,topStart,6);
        const finish=S(PI-a,.49+row*.26,18);
        if(flow){
          const s=x<0?-1:1;
          const start=move(p,0,4,3);
          const b=move(p,s*28,44-20*abs(x),14);
          const c=move(finish,s*20,21,-4);
          const d=move(finish,s*23,-34,-22);
          lock(arc(start,b,c,d,14),10,.47);
        }else{
          const side=x<-.27?-1:1;
          const start=move(p,0,-4,2);
          const h=(45+11*rand())*(1-.46*abs(x));
          const b=move(p,side*10,h*.87,18);
          const c=move(p,side*25,h+4,3);
          const d=move(p,side*(22+15*rand()),h*.63,-30-15*rand());
          lock(arc(start,b,c,d,11),6.4+rand()*3.5,.51);
        }
      }
      if(blow||flow)for(let j=0;j<76;j++){
        const a=mix(-PI,PI,j/75),side=sin(a);
        const t=.38+rand()*.24;
        const p=surfacePoint(a,t);
        const back=max(0,-cos(a));
        if(cos(a)>.56)continue;
        const end=surfacePoint(a,.91+rand()*.08);
        if(flow){
          const d=move(end,side*(6+14*sin(j*9)), -26-back*21+14*jitter(), -21-14*back);
          lock(arc(p,move(p,side*34,11,-9),move(end,side*19,-23,-12),d,16),8.8,.52);
        } else {
          lock(arc(p,move(p,side*14,6,-8),move(end,side*16,41,-9),move(end,side*13,31,-18),11),8.9,.47);
        }
      }
    }

    if(edgar||two||mod){
      const count=edgar?87:122;
      for(let j=0;j<count;j++){
        const a=TAU*(j+rand()*.38)/count;
        const forward=cos(a),side=sin(a),brow=smooth(.42,.88,forward);
        if(edgar && forward<.55)continue;
        const q=surfacePoint(a,.42+.2*rand());
        const root=radial(q,-6);
        let end=surfacePoint(a,(two?.79+.16*brow:.93)+.051*rand());
        if(edgar && forward>.56) {
          const y=frame.bridgeY+(frame.hairAnchorY-frame.bridgeY)*.58;
          end[1]=mix(end[1],y+m*jitter()*.6,smooth(.56,.73,forward));
        }
        const drop=mod?mix(19+8*jitter(),12+6*jitter(),brow):two?mix(.35,15+7*jitter()-15*sin(a*2.3),brow):0;
        const d=move(end,(two?-14:3)*brow+side*(mod?8:2),-drop,forward*(mod?5:2)-(mod?8:0)*(1-brow));
        const b=move(root,side*8+(two?12*brow:0),13+5*jitter(),forward*14);
        const c=move(end,(two?7:2)*brow+side*8,16+rand()*10,forward*(edgar?8:14));
        const thickness=edgar?5.9:5.2+rand()*4;
        strand(arc(root,b,c,d,13),t=>thickness*(.58+.57*sin(t*PI))*(1-(edgar?.22:mod?.86:.72)*t**5),
          {flat:mod?.52:.39,light:.94+.13*jitter(),sides:7});
      }
      if(mod)for(const side of [-1,1]){
        for(let i=0;i<6;i++){
          const p=surfacePoint(1.1*side,.75);
          lock(arc(p,move(p,12*side,-19,6),move(p,11*side,-37,10),move(p,6*side,-66+3*i,6+i),10),6,.52);
        }
      }
    }

    if(hard){
      // The comb-over starts along an off-centre shaved part. Angular sampling
      // keeps the two sides rooted even when the user's face is wide.
      for(let j=0;j<98;j++){
        const short=j%3===0;
        const lng=mix(-1.33,1.06,(j+.48)/98);
        const reach=mix(1.25,.96,rand());
        const h=short?.8:(7+6*rand())*(.8+.24*sin(lng));
        const pts=path(21,t=>{
          const lat=short?mix(.719,1.14,t):mix(.622,-reach,t);
          const w=lng-.19*sin(t*PI);
          const a=Math.atan2(sin(lat),cos(lat)*sin(w));
          const s=Math.acos(clamp(cos(lat)*cos(w),-1,1))/edge(a);
          const p=surfacePoint(a,min(s,.94));
          return radial(p,h*sin(t*PI)+.7-6*t**4);
        });
        strand(pts,t=>(short?3.4:5.6)*(.61+.41*sin(PI*t))*(1-.92*t**5),
          {sides:7,flat:.48,light:.91+.13*jitter()});
      }
    }
    const vCount=positions.length/3;
    let top=frame.crownY,wide=0;
    for(let i=0;i<positions.length;i+=3){
      top=max(top,positions[i+1]);
      wide=max(wide,hypot(positions[i],positions[i+2]-center[2]));
    }
    return {positions:Float32Array.from(positions),indices:Uint32Array.from(indices),
      uvs:Float32Array.from(uvs),tangents:Float32Array.from(tangents),
      attributes:Float32Array.from(attribs),vCount,tex:null,hasAlpha:false,
      height:max(0,top-frame.crownY),width:wide*2};
  }

  return {build, supports: id=>ids.has(id)};
})();

if (typeof module !== "undefined" && module.exports) module.exports=HairSculpt;
