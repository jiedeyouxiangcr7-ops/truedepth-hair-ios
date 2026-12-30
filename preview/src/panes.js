import * as T from 'three'
import {BAND,SHOTS,panelPose} from './motion.js'

// The photos use 2D UVs on contiguous sections of the same glass band.
// After selection the surviving section opens into a single flat window.
const vertexShader = /* glsl */`
  uniform float arc, unroll, detached, angle;
  varying vec2 coord;
  varying float phase;
  void main() {
    coord=(uv-.5)*(1.+.28*detached);
    float a=coord.x*arc;
    phase=angle+a;
    vec3 p=vec3(sin(a)/arc,coord.y,(cos(a)-1.)/arc);
    gl_Position=projectionMatrix*modelViewMatrix*vec4(mix(p,vec3(coord,0.),unroll),1.);
  }
`
const fragmentShader = /* glsl */`
  uniform sampler2D portrait;
  uniform vec2 size;
  uniform float fade, angle, night, opening, detached;
  varying vec2 coord;
  varying float phase;
  float rounded(vec2 p,vec2 ext,float r) {
    vec2 q=abs(p)-ext+r;
    return min(max(q.x,q.y),0.)+length(max(q,0.))-r;
  }
  void main(){
    vec2 p=coord*size;
    float m=min(size.x,size.y);
    float edge=(abs(p.y)-size.y*.5)/m;
    float d=mix(edge,rounded(p,size*.5,m*mix(.132,.093,opening))/m,detached);
    float px=max(fwidth(d),.0012);
    float outer=1.-smoothstep(-px*.64,px*.54,d);
    float bevel=mix(.044,.034,opening);
    float photo=rounded(p,size*.5-m*vec2(mix(.026,bevel,detached),bevel),
                        m*mix(.083,.059,opening))/m;
    float inside=1.-smoothstep(-.55*px,.55*px,photo);
    vec2 loc=p/(size-2.*m*bevel);
    loc.y=loc.y*mix(.745,.785,opening)+mix(.125,.105,opening);
    loc.x*=mix(1.12,1.38,opening);
    // Continue the studio background at the sides without stretching the face.
    vec2 photoUV=clamp(loc+.5,.006,.994);
    vec3 img=texture2D(portrait,photoUV).rgb;
    float margin=smoothstep(.42,.55,abs(loc.x));
    img=mix(img,texture2D(portrait,vec2(photoUV.x,.92)).rgb,margin*.95);
    // No camera-facing billboards. On the near arc the viewer looks through
    // the back of the glass at the (naturally reversed) translucent picture.
    float back=gl_FrontFacing?0.:1.;
    float lum=dot(img,vec3(.22,.69,.09));
    img=mix(img,vec3(lum),.10+.11*(1.-opening)+.38*back);
    vec3 sky=mix(vec3(.84,.91,1.),vec3(.3,.49,.79),night);
    float wash=mix(.035+.18*back,.008,opening);
    img=mix(img,sky,wash);
    img*=1.-night*(.08+.22*back)*(1.-opening);
    float diag=coord.x*.84+coord.y*.58;
    float gloss=pow(max(0.,1.-abs(diag-.48*sin(angle+1.3))*.94),8.);
    img+=vec3(.087,.095,.11)*gloss*(1.-opening*.76);
    float rim=mix(.5+.5*cos(phase*4.+coord.y*1.48),pow(.5+.5*cos(4.*atan(p.y,p.x)+angle*.9-.8),2.),detached);
    vec3 base=mix(vec3(.63,.74,.91),vec3(.22,.38,.59),night);
    vec3 glass=mix(base,vec3(.98,1.,1.),.12+.76*rim);
    glass+=vec3(.085)*gloss;
    float lip=1.-smoothstep(.003,.003+max(.006,px),abs(d+.008));
    float line=1.-smoothstep(.002,.003+px,abs(photo-.004));
    glass=mix(glass,vec3(1.),max(lip*(.67+.33*rim),line*.59));
    vec3 color=mix(glass,img,inside);
    float shade=rounded(p+vec2(.005,.034)*m,size*.5,m*.159)/m;
    float shadow=exp(-max(shade,0.)*25.)*.23*detached*(1.-smoothstep(.55,.64,max(abs(coord.x),abs(coord.y))));
    float opacity=mix(mix(.61,.91,rim),mix(.97,.64,back),inside);
    opacity=mix(opacity,.98,opening);
    opacity=max(opacity,lip*.94);
    color=mix(mix(vec3(.18,.32,.56),vec3(.0,.04,.13),night),color,outer);
    gl_FragColor=vec4(color,fade*mix(shadow,opacity,outer));
  }
`

async function getPhotos(ids,sheets) {
  const cache=new Map()
  function loadSheet(n){
    if(!cache.has(n)){
      const image=new Image()
      image.src='data:image/webp;base64,'+sheets[n]
      cache.set(n,image.decode().then(()=>image))
    }
    return cache.get(n)
  }
  return Promise.all(SHOTS.map(async (id,i)=>{
    const slot=ids.indexOf(id)
    if(slot<0) throw new Error('Missing Hair X portrait '+id)
    const sheet=await loadSheet(Math.floor(slot/4))
    const w=sheet.naturalWidth/2,h=sheet.naturalHeight/2
    const c=document.createElement('canvas')
    c.width=i===0?Math.floor(w-8):196
    c.height=i===0?Math.floor(h-8):245
    const ctx=c.getContext('2d',{alpha:false})
    ctx.imageSmoothingQuality='high'
    ctx.drawImage(sheet,slot%2*w+4,Math.floor(slot%4/2)*h+4,w-8,h-8,0,0,c.width,c.height)
    const tex=new T.CanvasTexture(c)
    tex.anisotropy=4
    return tex
  }))
}
export async function windows(scene,ids,sheets){
  const textures=await getPhotos(ids,sheets)
  const plane=new T.PlaneGeometry(1,1,24,1)
  // Reverse the winding so the textured front is physically on the inside.
  const ids3=plane.index.array
  for(let i=0;i<ids3.length;i+=3)[ids3[i],ids3[i+1]]=[ids3[i+1],ids3[i]]
  plane.computeVertexNormals()
  const items=textures.map((photo,i)=>{
    const material=new T.ShaderMaterial({
      transparent:true, depthWrite:false, side:T.DoubleSide, forceSinglePass:true,
      uniforms:{
        portrait:{value:photo},size:{value:new T.Vector2()},
        fade:{value:1},angle:{value:0},opening:{value:0},night:{value:0},
        arc:{value:BAND.arc},unroll:{value:0},detached:{value:0}
      },vertexShader,fragmentShader
    })
    const win=new T.Mesh(plane,material)
    win.name='Window.'+SHOTS[i]
    scene.add(win)
    return win
  })
  const tangent=new T.Vector3(),up=new T.Vector3(),back=new T.Vector3(),basis=new T.Matrix4()
  const straight=new T.Quaternion()
  function paint(state,night) {
    for(let i=0;i<items.length;i++){
      const win=items[i],p=panelPose(i,state)
      win.visible=p.visible
      if(!p.visible)continue
      tangent.fromArray(p.tangent)
      up.fromArray(p.up)
      back.fromArray(p.radial)
      win.quaternion.setFromRotationMatrix(basis.makeBasis(tangent,up,back))
      if(p.unroll>0){
        tangent.set(-back.y,back.x,0).normalize()
        up.crossVectors(back,tangent)
        straight.setFromRotationMatrix(basis.makeBasis(tangent,up,back))
        win.quaternion.slerp(straight,p.unroll)
        win.rotateZ(-.172*p.unroll)
      }
      win.position.fromArray(p.xyz)
      win.scale.set(p.width,p.height,p.width)
      const u=win.material.uniforms
      u.size.value.set(p.width,p.height)
      u.angle.value=p.angle;u.opening.value=p.open;u.fade.value=p.alpha
      u.detached.value=p.separate;u.unroll.value=p.unroll;u.night.value=Number(night)
    }
  }
  return {items,paint}
}
