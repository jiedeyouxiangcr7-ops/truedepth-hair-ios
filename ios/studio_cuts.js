"use strict";

// Profiles set the fitted hairline and the volume beneath the visible locks.
// All dimensions use the same 144 mm reference width as style_mesh.js.
const HairStudioCuts = (() => {
  const {sin, cos, PI, abs, min, max, sqrt, hypot, atan2, acos, exp} = Math;
  const tau = 2 * PI;
  const mix = (a,b,t) => a+(b-a)*t;
  const clamp = (x,lo=0,hi=1) => min(hi,max(lo,x));
  function smooth(a,b,x) {
    const t=clamp((x-a)/(b-a));
    return t*t*(3-2*t);
  }
  const angle = a => acos(clamp(cos(a),-1,1));
  const bell = (x,w) => exp(-((x/w)**2));

  // The signed part offset is measured across the scalp disk. A missing part
  // means hair grows from the whorl, toward the front or into individual curls.
  const profiles = {
    tailored_sweep: {base:6, top:10, front:7, part:.48, nape:2.00},
    ringlet_crop:   {base:6, top:9, front:5, fringe:1.165, nape:2.01},
    fluid_waves:    {base:11, top:10, front:9, part:.21, nape:2.13},
    jawline_bob:    {base:8, top:5, front:3, part:.38, nape:2.12},
    v_nape_hawk:    {base:2, top:7, front:3, ear:1.40, nape:2.23, taper:.39},
    feather_mullet: {base:5, top:13, front:7, ear:1.36, fringe:1.21, nape:2.19, taper:.27},
    temple_coils:   {base:5, top:21, front:5, nape:2.02, taper:.22},
    surf_layers:    {base:10, top:9, front:5, part:.29, nape:2.16},
    offset_crop:    {base:1.8, top:13, front:7, ear:1.48, fringe:1.24, nape:1.95, taper:.36},
    teddy_quiff:    {base:5, top:11, front:14, nape:2.05},
    wing_curtains:  {base:10, top:7, front:8, part:0, nape:2.04},
    indie_shag:     {base:9, top:11, front:7, fringe:1.26, nape:2.14}
  };
  function profile(id) {
    if(!Object.hasOwn(profiles,id)) return null;
    const def=profiles[id];
    const hawk=id==="v_nape_hawk", crop=id==="offset_crop", mullet=id==="feather_mullet";
    const coils=id==="temple_coils", curls=id==="ringlet_crop";
    function edge(a,frontEdge) {
      const q=angle(a);
      let front=def.fringe ?? (frontEdge+.035*sin(3*a)**2);
      if(crop) front+=.095*sin(a);
      if(id==="wing_curtains") front+=.35*smooth(.01,.68,q);
      if(id==="fluid_waves") front+=.21*smooth(.07,.65,abs(atan2(sin(a),cos(a))-.21));
      if(id==="jawline_bob"||id==="surf_layers") front+=.12*smooth(.04,.69,abs(atan2(sin(a),cos(a))-def.part));
      const ears=mix(front,def.ear??1.59,smooth(.62,1.28,q));
      const temple=.19*bell(q-1.13,.134)-.056*bell(q-1.63,.24);
      // Two nearly straight lines meet at the occipital midline on the V cut.
      if(hawk) return ears+temple+max(0,q-1.79)*(def.nape-def.ear)/(PI-1.79);
      return mix(ears,def.nape,smooth(mullet?1.65:1.81,2.72,q))+temple;
    }
    function loft(a,t,s) {
      const x=sin(t)*sin(a), z=sin(t)*cos(a), top=1-smooth(.29,1.49,t);
      const side=smooth(.83,1.3,angle(a));
      let h=def.base+def.top*top+def.front*max(0,z);
      if(hawk) h+=11*bell(x,.37)*(1-smooth(1.25,2.06,t));
      if(crop) h*=mix(1,.075+.925*smooth(1.08,.88,t),side);
      if(mullet) h+=10*max(0,-z)-3*side*smooth(2.25,1.69,angle(a));
      if(coils||curls) {
        const k=coils?45:30;
        h+=(coils?2.4:1.8)*sin(k*x+4*cos(13*z))*cos(k*z+3*sin(10*x));
        if(coils) h+=5*smooth(.43,1.0,t)*smooth(1.32,.8,t);
      }
      if(def.part!==undefined) h-=min(h*.55,8)*bell(sin(a)*t-def.part,.09)*smooth(-.72,-.1,z);
      return 1.05+h*smooth(1,.80,s);
    }
    function opacity(a,s,t) {
      if(!def.taper)return 1-.43*smooth(.912,1,s);
      const q=angle(a);
      let strength=smooth(.73,1.25,q);
      if(crop) return 1-smooth(.62,1.17,q)*(.65+.32*smooth(.7,1.015,s))*smooth(.97,1.08,t);
      if(mullet) strength*=smooth(2.3,1.6,q);
      if(hawk) strength*=smooth(3.17,2.31,q);
      if(coils) strength*=.86;
      return 1-strength*smooth(1-def.taper,1.025,s);
    }
    return {id,def,edge,loft,opacity};
  }

  function dress({id,def},tools) {
    const {frame,center,m,S,clear,edge,surfacePoint:cap,move,radial,blend,arc,lock,
      path,strand,curl,rand,jitter}=tools;
    const bob=id==="jawline_bob", surf=id==="surf_layers", shag=id==="indie_shag";
    const wing=id==="wing_curtains", wave=id==="fluid_waves", sweep=id==="tailored_sweep";
    const teddy=id==="teddy_quiff", crop=id==="offset_crop", mullet=id==="feather_mullet";
    const hawk=id==="v_nape_hawk", coils=id==="temple_coils", ringlet=id==="ringlet_crop";

    function disk(x,z,lift=0) {
      const a=atan2(x,z);
      return radial(cap(a,min(.998,hypot(x,z)/edge(a))),lift);
    }
    // Each stroke starts within the underlying surface and narrows to a tip.
    // Transport the cross section with the path so a bend has no lighting seam.
    function stroke(points,r,flat=.44,end=.04,kind=2) {
      const tone=.94+.115*jitter();
      strand(points,t=>r*(.54+.52*sin(PI*t)+.21*t)*(1-(1-end)*t**4),{
        flat,sides:6,light:tone,twist:.22*jitter(),kind
      });
    }
    // Catmull-Rom interpolation matches the incoming and outgoing tangents at
    // each control point. Long layers can bend at the ears without a hard edge.
    function spline(knots,n=25) {
      const end=knots.length-1;
      return path(n,t=>{
        const j=min(end-1,Math.floor(t*end)), u=t*end-j;
        const a=knots[max(0,j-1)],b=knots[j],c=knots[j+1],d=knots[min(end,j+2)];
        return b.map((p,k)=>{
          const m0=(c[k]-a[k])*.5,m1=(d[k]-p)*.5;
          return p+u*(m0+u*(3*(c[k]-p)-2*m0-m1+u*(2*(p-c[k])+m0+m1)));
        });
      });
    }
    if(ringlet||coils) {
      // Pack smaller coils densely. A lower density of broader, hanging
      // ringlets leaves individual C shapes visible along the short fringe.
      const total=coils?485:335;
      for(let i=0;i<total;i++) {
        const a=2.399963*i+.055*jitter(), side=smooth(.58,1.39,angle(a));
        const s=sqrt((i+.45)/total)*(.944-side*(coils?.22:.10));
        const size=1-(coils?.42:.58)*side*smooth(.4,.91,s);
        const root=cap(a,s);
        const radius=size*(coils?3.1+2.9*rand():5.3+3.4*rand());
        curl(root,radius,1.1+.38*rand(),size*(coils?2.3+rand()*1.7:3.4+rand()*1.25),coils?10:13,1.2);
      }
      if(ringlet) for(let i=0;i<21;i++) {
        const a=mix(-.96,.96,(i+.5)/21);
        const root=radial(cap(a,.906+.036*jitter()),-.7), depth=15+rand()*14, phase=PI*jitter();
        const reach=clamp((root[1]-frame.bridgeY)/m-17,7,depth+5);
        const pts=path(19,t=>{
          const w=phase+(7.8+1.7*cos(i))*t;
          return move(root,5.6*sin(w)+2*t*sin(a),-reach*t+4.7*cos(w),6*sin(t*PI)+3.3*cos(w)+5*t);
        });
        stroke(pts,2.6+rand()*1.5,.76,.04,3);
      }
      return;
    }

    // Interpolate in the scalp's azimuthal disk, from a broken part or
    // displaced whorl to the combed perimeter. This covers the crown even on
    // non-spherical scans, without using one fixed, scaled wig.
    const total=crop?90:hawk?85:130;
    for(let i=0;i<total;i++) {
      const a=tau*(i+.34*jitter())/total;
      const f=cos(a),side=sin(a),q=angle(a);
      const face=smooth(.39,.86,f);
      const limit=crop?.48+.27*face:hawk?.68+.16*face:mullet?.81-.18*bell(q-1.47,.59):
        (bob||surf||shag)?.65:wing||wave?.90-.42*face:.95;
      const r=edge(a)*(limit+.035*jitter());
      const rootX=(def.part??.03)+.05*jitter();
      const rootZ=def.part!==undefined?f*.78-.1:-.31+.09*jitter();
      const bend=(shag||mullet||surf||wave?.13:.052)*jitter();
      const h=(surf||shag||mullet||wave?5.3:3.4)+2*rand();
      const pts=path(17,t=>{
        const v=sin(PI*t);
        const x=mix(rootX,side*r,t)+bend*v;
        const z=mix(rootZ,f*r,t)+(sweep||teddy?-.28:shag?.08:0)*v;
        return disk(x,z,h*v-1.6+.87*sin(8*t+i*.7));
      });
      stroke(pts,4.3+rand()*2.4,.44);
    }

    if(hawk) {
      // Stagger the tips in five ranks, narrowing the ridge towards the V.
      for(let i=0;i<146;i++) {
        const f=mix(1.02,-1.45,(i+rand())/146), x=.52*jitter();
        const raised=.12+.88*smooth(-1.23,.56,f);
        const rise=(10+12*rand())*raised*(1-.83*abs(x));
        const p=disk(x,f,-3);
        const q=disk(.57*x+.053*jitter(),f-.11,2+rise*.42);
        const d=move(q,-13*x+5*jitter(),rise*.60,6*jitter()-8*raised);
        lock(arc(p,move(p,-2*x,rise*.64,6),move(q,5*x,2,-3),d,9),4.1+3.1*rand(),.53);
      }
    }

    if(crop){
      // Sweep across the brow. The diagonal line curves back into the short
      // blunt lip above the ear, instead of ending in a vertical step.
      for(let i=0;i<152;i++){
        const a=tau*(i+.48*jitter())/152, q=angle(a), front=smooth(1.29,.54,q);
        const r=1.065+.023*jitter()+front*(.291+.118*sin(a)+.045*jitter());
        const offset=.29*front+.08*jitter();
        const height=(.7+.45*rand())*(3+front*3.9);
        const pts=path(16,t=>{
          const p=a-offset*(1-t);
          const x=mix(-.32,sin(p)*r,t);
          const z=mix(-.38,cos(p)*r,t);
          const a1=atan2(x,z);
          const v=hypot(x,z);
          const cut=S(a1,v,4.4+front*2+height*sin(PI*t)+2.4*sin(2.7*t));
          return blend(disk(x,z,4.7*sin(PI*t)-1.8),cut,smooth(.61,.99,t));
        });
        stroke(pts,5.3+rand()*2.5,.41,.28+.16*rand());
      }
    }
    if(mullet||shag) {
      const count=shag?62:48;
      for(let i=0;i<count;i++) {
        const x=2*(i+.5)/count-1, a=x*(shag?1.19:1.01);
        const deep=mullet?.40+.071*cos(10*a):.08+.079*cos(8*a);
        const noise=(shag?7:6)*jitter();
        const root=cap(a+.18*jitter(),.18+.28*rand());
        const brow=max(frame.bridgeY+9*m,frame.bridgeY+deep*(frame.hairAnchorY-frame.bridgeY)+m*(8+noise));
        const end=cap(a,.95);
        // Follow the forehead rather than a vertical plane across the eyes.
        const target=clear([end[0],brow,end[2]+m*(shag?8:3)*cos(a)],3);
        const shift=10*sin(a*9)+6*jitter();
        const pts=arc(radial(root,-4),move(root,-shift*.67,15+7*rand(),22),
          move(end,shift,24,24),move(target,-shift*.3,0,3.7),13);
        stroke(pts,4.9+rand()*4,shag?.49:.42,.06);
      }
      {
        // Vary the top layers independently from the fringe and neck.
        for(let i=0;i<78;i++){
          const a=tau*i/78, v=.49+.31*rand(), turn=.24*jitter();
          const p=cap(a,v*.4), q=cap(a+turn,v);
          const d=move(q,8*sin(a)+6*jitter(),-5+11*jitter(),cos(a)*12-6);
          lock(arc(p,move(p,13*sin(a),16,4*cos(a)),move(q,5*sin(a),16+8*jitter(),6),d,10),4.3+3.3*rand(),.43);
        }
      }
    }

    if(mullet){
      for(let i=0;i<75;i++){
        const a=mix(1.77,tau-1.77,(i+rand())/75), x=sin(a), z=cos(a);
        const p=cap(a,.32+.15*rand()),q=cap(a,.79+.075*jitter()), v=rand();
        const side=smooth(-.89,0,z);
        const length=(32+31*v)*(1-.48*side);
        const end=move(q,9*x+7*jitter(),-length,-16-11*rand());
        const pts=spline([p,move(q,13*x,29,3),move(q,11*x,-.15*length,-6),
          move(end,-4*x,-1-3*v,16),move(end,3*x,3+5*jitter(),-1)],17);
        stroke(pts,6.2+rand()*3,.52);
      }
    }

    if(sweep||teddy) {
      // A family of tilted arcs from the part or temple. On the quiff a
      // separate set of return curves rolls forward into a single forelock.
      for(let j=0;j<82;j++){
        const v=(j+rand())/82, front=1-v;
        const h=(sweep?13:20)*front+2*rand();
        const x0=sweep?.52:.89, r=1.18-.22*front;
        const pts=path(22,t=>{
          const x=mix(x0,-r,t), z=mix(.87,-1.21,v)+(sweep?.12:.18)*sin(PI*t)-.12*t;
          return disk(x,z,h*sin(PI*t)-2.3+1.1*sin(t*7+v*4));
        });
        stroke(pts,sweep?5.1:5.5,.45);
      }
      for(let j=0;j<45;j++) {
        const v=(j+.54)/45;
        const side=2*v-1;
        if(sweep){
          const start=cap(.56-.34*v,.84-.27*v);
          const crest=disk(-.30,.72+.18*v,19+6*v);
          const end=cap(-1.1-.45*v,.84+.065*v);
          const pts=arc(start,move(crest,15,21,19-8*v),move(end,-17,45+9*v,20),end,17);
          stroke(pts,4.5+2*rand(),.48);
        } else {
          const origin=cap(.83*side,.91);
          const hub=disk(.64*side,.8,12);
          const lift=(1-.58*side*side);
          const pts=path(23,t=>{
            const a=4.4*t;
            const offset=move(hub,9*t+4*side, lift*(13-19*cos(a)),lift*(26*sin(a)-3));
            return blend(origin,offset,smooth(0,.32,t));
          });
          stroke(pts,5.3,.66,.16);
        }
      }
      if(sweep)for(let i=0;i<33;i++){
        const v=i/32, a=mix(-.56,.48,v);
        const base=cap(a,.97);
        const mid=disk(a-.37,.87-.22*v,21+7*v);
        const end=cap(-1.26-.5*v,.75+.085*jitter());
        const pts=spline([base,move(base,-10,24,10),mid,
          move(end,3,29,12),end],20);
        stroke(pts,4+rand()*1.6,.46);
      }
      if(teddy){
        const tip=disk(.05,.73,14);
        const brow=S(0,1.45,6);
        for(let j=0;j<7;j++){
          const x=(j-3)*.91;
          const pts=spline([tip,move(tip,6+x,14,25),move(tip,1+x,1,39),
            move(brow,-9+x,32,9),move(brow,-5+x,8,1),
            move(brow,7,1+.44*x,0),move(brow,13,12,0)],25);
          lock(pts,2.75,.55);
        }
      }
    }

    if(wing||wave){
      // Shape a split curtain around the cheekbones or a longer S-wave over
      // one brow. Stagger the turns so the two sides do not form a shelf.
      for(const side of [-1,1])for(let j=0;j<50;j++){
        const v=(j+rand())/50, long=wave&&side<0;
        const a=side*(1.03+.91*v), swing=wave?3*sin(j*.39):1.6*jitter();
        const start=disk(def.part+side*.024,.87-.92*v,-3);
        const peak=disk(def.part+side*(.15+.21*v),.88-.58*v,8+6*(1-v)+swing);
        const midA=side*((wing?.35:long?.09:.62)+.86*v);
        const mid=S(midA,(wing?1.36:long?1.31:1.16)-.5*v,18+8*v+swing);
        const cheek=S(side*((long?.46:.78)+.83*v),(wing?1.68:long?1.55:1.34)-.24*v,11+8*v);
        const end=S(a+.19*side,(wing?1.79:1.56)-.18*v,10+4*jitter());
        const drop=(wing?10:long?4:-5)+5*jitter();
        const pts=spline([start,peak,move(mid,-4*side,4,8),
          move(cheek,-3*side,-drop,5),
          move(end,side*(4+v),-drop-6,0),move(end,side*(wave?11:1),-drop+2+5*jitter(),-22)],23);
        stroke(pts,5+2.5*rand(),.51);
      }
      for(let i=0;i<75;i++) {
        const a=mix(1.22,tau-1.22,i/74), side=sin(a);
        const p=cap(a,.22+.3*rand()), q=cap(a,.86), v=rand();
        const d=move(q,side*(4+9*rand()),wave?-20-21*v:-18-13*v,-14);
        const pts=spline([p,move(cap(a+.12,.67),side*10,6,0),
          move(q,side*4,-7,-1),move(d,side*3,-1,5),move(d,side*(wave?6:0),wave?-4+8*v:-10,wave?-8:4)],17);
        stroke(pts,6+rand()*3,.55);
      }
    }

    if(bob||surf||shag) {
      // The length anchors sit on a descending arc from the temple to the nape.
      // Their lower sections follow gravity without projecting back into the scalp.
      const count=bob?157:171;
      for(let i=0;i<count;i++){
        const gap=bob?.63:surf?.58:.78;
        const a=mix(gap,tau-gap,(i+.44*jitter())/count);
        const side=sin(a),f=cos(a), front=smooth(-.37,.74,f), back=max(0,-f);
        const near=side>0?1:-1, layer=(i%3)/2;
        const start=(shag?.06:def.part)+.047*jitter();
        const head=disk(start,.84*f+.12*front,-4);
        const apex=disk(mix(start,side*.95,.54),.85*f+.18*front,3+5*layer);
        const pivot=S(a,1.22+.07*back,11+6*layer);
        const radius=(bob?78:80)+layer*(bob?6:10);
        const x=mix(radius*side,near*(radius-16),front**3);
        const z=(bob?99:106)*f;
        const tip=bob?frame.jawY-m*(15+1.8*jitter()+back*2) :
          frame.chinY-m*((surf?51:26)+10*jitter()+10*back-(surf?32:54)*layer-(surf?30:48)*front);
        const base=frame.bridgeY+m*14, phase=6*a+1.4*layer;
        const fall=(v,w,dz=0)=>{
          const angle=v*8+phase;
          const dx=bob?-13*v**4+5*sin(PI*v):w*sin(angle);
          const drift=bob?-10*v**4:w*cos(angle);
          return [m*(x+near*dx*(1-.54*back)),mix(base,tip,v),
            center[2]+m*(z+drift*f+dz-7*back)];
        };
        const size=surf?9.5:5.7;
        const knots=[head,apex,move(pivot,near,0,7*front),fall(0,4),
          fall(.29,size,shag?-8:0),fall(.6,size,1),fall(.85,size,-3),fall(1,size,shag?-12:0)];
        if(shag) {
          knots[4]=move(knots[4],near*5,2,7);
          knots[5]=move(knots[5],near*5,4,-4);
          knots[7]=move(knots[7],near*(3+5*layer)*(.7+jitter()),2+8*jitter(),3*jitter());
        }
        // Let the leading locks follow a deeper side part into the temple.
        if(!shag){
          const u=smooth(.38,.76,f);
          knots[1]=move(knots[1],-near*u*17,-u*(9+7*layer),u*(12+6*layer));
          knots[2]=move(knots[2],-near*u*6,-u*3,u*10);
          if(surf){
            knots[1]=move(knots[1],near*6*sin(phase),6*sin(phase),6*cos(phase));
            knots[2]=move(knots[2],8*cos(phase),2,5*sin(phase));
          }
        }
        const pts=spline(knots,29);
        stroke(pts,bob?6+rand()*2.3:7.9+rand()*3.1,bob?.50:.56,bob?.79:surf?.26:.16);
      }
    }
  }
  return {ids:Object.keys(profiles),profile,dress};
})();
if(typeof module!=="undefined" && module.exports) module.exports=HairStudioCuts;
