"use strict";

// Original, fitted geometry for the US and international collections. In the
// local frame X is left, Y is up and Z is forward. Curve dimensions are in mm
// on a 144 mm-wide reference face and scaled with the current head.
const HairSculpt = (() => {
  const ids = new Set([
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
    return {center,scale,surface};
  }

  function build(id,frame,head) {
    if(!ids.has(id)) return null;
    const {center,scale:m,surface:S}=scalp(frame,head);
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
    // Adapt the front boundary to the natural hairline without letting an
    // incomplete forehead sample displace the crown.
    const hairline = Math.acos(clamp((frame.hairAnchorY-center[1])/(frame.crownY-center[1]),.34,.7));
    const frontEdge=clamp(hairline+.075,.93,1.18);
    function edge(a){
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
    function loft(a,t,s){
      const top=1-smooth(.35,1.55,t), f=max(0,cos(a))*sin(t), rear=max(0,-cos(a))*sin(t);
      const crest=1-smooth(.58,1,s);
      let h=6;
      if(waves)h=3+1.15*sin(46*t+1.85*cos(a+1)*sin(t)+2.3*rear);
      if(high)h=10+27*top;
      if(afro)h=37+20*top+2*sin(13*a)*sin(17*t)*sin(t);
      if(burst)h=2+21*(1-smooth(.20,.82,abs(sin(a)*sin(t))));
      if(broccoli)h=4+21*top+18*f;
      if(jaca)h=4+9*top;
      if(twists||locs)h=6+4*top;
      if(rows)h=.5;
      if(bun)h=3+7*top;
      if(edgar)h=6+12*top+8*f;
      if(two)h=10+12*top+9*f;
      if(mod)h=11+10*top+6*rear;
      if(hard)h=3+13*top+5*f;
      if(flow)h=10+11*top+8*rear;
      if(blow)h=5+22*top+10*f;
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
        const ax=m*(72-4*smooth(.86,1.35,t));
        const z=m*86;
        const v=sin(a),w=cos(a),power=.54;
        const b=[ax*Math.sign(v)*pow(abs(v),power), y, center[2]+z*Math.sign(w)*pow(abs(w),power)];
        const frac=clamp(t/.70);
        p[0]=mix(p[0],b[0]*frac,smooth(1,.58,s));
        p[2]=mix(p[2],center[2]+(b[2]-center[2])*frac,smooth(1,.58,s));
        p[1]=mix(p[1],y-1.3*m*frac**4,percent);
      }
      if(hard&&a>=0&&a<PI&&s>.36) {
        const part=abs(sin(a)*sin(t)-.62);
        p=radial(p,-5*smooth(.048,.004,part));
      }
      return p;
    };
    // Closed scalp underlay. The row style intentionally leaves real partings
    // between braids. The remaining close cuts fade into the model at the edge.
    if(!rows) {
      const nA=96,nS=waves?84:high?50:38;
      for(let i=0;i<=nS;i++) for(let j=0;j<nA;j++){
        const a=TAU*j/nA,s=max(.0005,i/nS);
        let p=surfacePoint(a,s);
        const angle=Math.acos(clamp(cos(a),-1,1));
        const shortSide=!(flow||afro||mod||locs);
        const fade=shortSide?smooth(.76,1.21,angle)*(1-(burst?1:.38)*smooth(1.83,2.6,angle)):0;
        const taper=waves?.21:high||jaca?.32:burst?.38:.25;
        const opacity=mix(1,smooth(1.025,1-taper,s),fade);
        if(i===nS)p=radial(p,-1.6);
        const t=unit(sub(p,surfacePoint(a,s-.005)));
        const occ=waves? .87+.13*sin(46*edge(a)*s+1.85*cos(a+1)*sin(edge(a)*s)) : .89;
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
    if(afro || high || burst || broccoli || jaca){
      const target=afro?675:high?470:broccoli?265:burst?216:245;
      for(let i=0;i<target;i++){
        const a=i*2.399963+rand()*.08;
        let s=sqrt((i+.6)/target);
        if(burst) {
          const q=rand()*2.98-1.02,d=abs(q);
          const width=mix(.62,.38,d/2);
          const angle=q<0?jitter()*width:PI+jitter()*width;
          if(i%4!==0){
            const p=S(angle,d,loft(angle,d,d/edge(angle)));
            curl(p,4.7+rand()*3.8,1.28,3.0+rand()*1.6,11);
            continue;
          }
          s*=.53;
        }
        s*=jaca?.73:broccoli?.86:high?.75:.98;
        const root=surfacePoint(a,s);
        if(afro)curl(root,3.8+rand()*3.5,1.18,3+rand()*2.5,8);
        else if(high)curl(root,2.4+rand()*2.7,1.1,2.35,7);
        else if(jaca)curl(root,2.2+rand()*2.7,1.3,1.7+rand(),8);
        else curl(root,5.8+rand()*4.9,1.35+rand()*.4,3.3+rand()*2.4,13);
      }
      if(broccoli) {
        for(let j=0;j<27;j++){
          const a=mix(-1.04,1.04,j/26),p=surfacePoint(a,.81);
          const twist=jitter()*PI;
          const pts=path(17,t=>move(p,7*sin(t*9+twist)+7*t*sin(a),-t*(23+7*cos(j*2.2)),
            9*(sin(PI*t)+.68*cos(t*9+twist))));
          strand(pts,t=>4.8*(1-.97*t**4),{sides:6,kind:3,light:.88+.22*rand()});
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
        const braid=path(66,t=>{
          const v=mix(-front,back,min(t/.835,1));
          const x=sin(phi)*(.84+.12*cos(v)),y=cos(v)*cos(phi);
          const z=-sin(v)*cos(phi);
          const a=Math.atan2(x,z),theta=Math.atan2(hypot(x,z),y);
          const p=S(a,theta,4.8);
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
      const count=locs?53:30;
      for(let j=0;j<count;j++){
        const row=locs?j%3:j%2;
        let a=TAU*j/count+.055*jitter();
        if(locs && abs(sin(a))<.41 && cos(a)>0)a+=sin(a)<0?-.49:.49;
        const front=max(0,cos(a)),back=max(0,-cos(a)),side=sin(a);
        const p=S(a,.17+row*.295+.08*rand(),8);
        const reach=locs?.98:.83;
        const route=path(locs?24:37,t=>{
          const u=clamp(t/(locs?.47:.56));
          const theta=mix(.17+row*.295,edge(a)*reach,u*(1.8-.8*u));
          let q=S(a,theta,8+sin(PI*u)*11+row*4+3*sin(8*t+j));
          const d=max(0,(t-(locs?.47:.56))/(locs?.53:.44));
          if(locs){
            const x=(side>=0?1:-1)*(85+row*5+3*cos(13*t+j))*(.9+.11*sin(PI*d));
            const y=mix(q[1],frame.chinY-m*(7+18*cos(j*1.75)+23*back),d);
            const z=q[2]+m*(-12*sin(PI*d)+5*cos(11*t+j));
            q=[mix(q[0],x*m,d*smooth(-.4,.48,cos(a))),y,z];
          }else{
            q=move(q,side*8*sin(d*PI),-d*(27+14*front+10*sin(j*3.7)),10*sin(d*PI)*cos(a));
          }
          return move(q,1.8*sin(t*15+j),1.8*sin(t*11+j),1.7*cos(t*14+j));
        });
        route[0]=p;
        if(locs){
          const r=5.4+rand()*2.9;
          strand(route,t=>r*(.93+.07*sin(26*t+j))*(1-.53*t**12),{sides:7,kind:3,light:.78+rand()*.31});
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
    if(bun){
      const knot=move(S(PI,.72,5),0,12,-10);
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
          const a=angle+1.72*t,r=11+20*sin(PI*t);
          return move(knot,r*cos(a),r*sin(a)*.86+16*t,-t*34+5*sin(a));
        });
        strand(pts,t=>6.1+1.8*sin(t*PI),{sides:7,light:.85+rand()*.19});
      }
      const end=move(knot,0,13,-34);
      strand(path(24,t=>move(end,12*cos(TAU*t),10*sin(TAU*t),0)),7,{sides:8});
      strand([move(end,0,0,8),move(end,0,0,-1)],9,{sides:10});
    }

    if(blow || flow || hard){
      for(let j=0;j<72;j++){
        const row=Math.floor(j/18),col=(j%18)/17, x=2*col-1;
        const a=x*1.04+.025*jitter();
        const topStart=1.03-row*.30;
        const p=S(a,topStart,6);
        const finish=S(PI-a,.49+row*.26,18);
        if(hard){
          // A narrow part separates the comb-over from the close side.
          const v=mix(1.05,-.84,col),r=.63;
          const sample=(s,z,h)=>S(Math.atan2(s,z),Math.atan2(hypot(s,z),sqrt(max(.01,1-s*s-z*z))),h);
          const z=clamp(v*.74+.025*row,-.72,.72);
          const q=sample(r-.025*row,z,6+row*1.1);
          const end=sample(-.80,z*.68,6);
          const b=sample(.37,z,31+6*max(v,0));
          const c=sample(-.51,z-.09,28+8*max(v,0));
          lock(arc(q,b,c,end,14),6.8,.49);
        }else if(flow){
          const s=x<0?-1:1;
          const start=move(p,0,4,3);
          const b=move(p,s*28,44-20*abs(x),14);
          const c=move(finish,s*20,21,-4);
          const d=move(finish,s*23,-34,-22);
          lock(arc(start,b,c,d,14),10,.47);
        }else{
          const side=x<-.27?-1:1;
          const start=move(p,0,-4,2);
          const h=(44+9*rand())*(1-.36*abs(x));
          const b=move(p,side*10,h*.87,18);
          const c=move(p,side*25,h+4,3);
          const d=move(p,side*(32+12*rand()),h*.66,-31-10*rand());
          lock(arc(start,b,c,d,11),8.5+rand()*3,.51);
        }
      }
      if(blow||flow)for(let j=0;j<76;j++){
        const a=mix(-PI,PI,j/75),side=sin(a);
        const t=.44+rand()*.44;
        const p=surfacePoint(a,t);
        const back=max(0,-cos(a));
        if(cos(a)>.56)continue;
        const end=surfacePoint(a,.91+rand()*.08);
        if(flow){
          const d=move(end,side*(2+10*sin(j*9)), -38-back*21+10*jitter(), -23-16*back);
          lock(arc(p,move(p,side*34,11,-9),move(end,side*14,-28,4),d,14),10.4,.57);
        } else {
          lock(arc(p,move(p,side*18,13,-10),move(end,side*20,33,-9),move(end,side*20,27,-26),9),9.7,.44);
        }
      }
    }

    if(edgar||two||mod){
      const count=edgar?87:122;
      for(let j=0;j<count;j++){
        const a=TAU*(j+rand()*.38)/count;
        const forward=cos(a),side=sin(a),brow=smooth(.42,.88,forward);
        const q=surfacePoint(a,.5+.22*rand());
        const root=radial(q,-6);
        let end=surfacePoint(a,.91+.067*rand());
        if(edgar && forward>.56) {
          const y=frame.bridgeY+(frame.hairAnchorY-frame.bridgeY)*.58;
          end[1]=mix(end[1],y+m*jitter()*.6,smooth(.56,.73,forward));
        }
        const drop=mod?mix(23+8*jitter(),9+5*jitter(),brow):two?mix(1,21+5*jitter(),brow):0;
        const d=move(end,(two?-6:3)*brow+side*(mod?8:2),-drop,forward*5-(mod?8:0)*(1-brow));
        const b=move(root,side*8,18+6*jitter(),forward*17);
        const c=move(end,(two?13:2)*brow+side*10,18+rand()*11,forward*15);
        lock(arc(root,b,c,d,11),edgar?5.3:6.6+rand()*4,mod?.52:.36);
      }
      if(mod)for(const side of [-1,1]){
        for(let i=0;i<6;i++){
          const p=surfacePoint(1.1*side,.75);
          lock(arc(p,move(p,12*side,-19,6),move(p,11*side,-37,10),move(p,6*side,-66+3*i,6+i),10),6,.52);
        }
      }
    }

    if(hard)for(let j=0;j<21;j++){
      const a=1+2.75*j/21;
      const p=S(a,.84,6);
      const q=surfacePoint(a,.92);
      lock(arc(p,radial(p,8),move(q,3,17,4),q),4.3,.41);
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
