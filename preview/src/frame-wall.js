import * as T from 'three'
import {VIEW} from './motion.js'
import {GRID,FRAME_COUNT,FRAME_END,PHOTO_SCALE,W,H,framePose,right,up,outward} from './frame-layout.js'

// Each window is a planar mesh. The shared contact sheet has no frames or
// backing panel. UVs stay inside each slot, even with the smallest photo.
const vertexShader=/* glsl */`
  varying vec2 coord;
  void main(){
    coord=(uv-.5)*1.36;
    gl_Position=projectionMatrix*modelViewMatrix*vec4(coord,0.,1.);
  }
`
const fragmentShader=/* glsl */`
  uniform sampler2D atlas;
  uniform vec2 tile;
  uniform float alpha,night,zoom,glint,ratio;
  varying vec2 coord;
  float box(vec2 p,vec2 dim,float r){
    vec2 q=abs(p)-dim+r;
    return min(max(q.x,q.y),0.)+length(max(q,0.))-r;
  }
  void main(){
    vec2 dim=vec2(ratio,1.);
    vec2 p=coord*dim;
    float d=box(p,dim*.5,.158);
    float px=max(fwidth(d),.0012);
    float face=1.-smoothstep(-px*.63,px*.58,d);
    float inset=1.-smoothstep(-px*.6,px*.45,d+.041);
    vec2 cell=p/(dim.x-.082)*vec2(1.,-1.5)/zoom;
    cell+=vec2(.5,.55-.035*tile.y);
    vec2 uv=(tile+clamp(cell,.018,.982))/vec2(4.,3.);
    vec3 rgb=texture2D(atlas,uv).rgb;
    float lum=dot(rgb,vec3(.2126,.7152,.0722));
    float paper=smoothstep(.61,.913,lum);
    vec3 ice=mix(vec3(.936,.959,.994),vec3(.755,.831,.952),night);
    rgb=mix(rgb,ice+(rgb-.921)*.93,paper*.9);
    // Very pale, reflective rims would otherwise disappear at phone scale.
    rgb-=vec3(.084,.083,.074)*smoothstep(.12,.67,lum)*(1.-smoothstep(.72,.925,lum));
    rgb+=vec3(.024,.03,.039)*paper*(.27+coord.y);
    float sweep=pow(max(0.,1.-abs(coord.x-.49*coord.y+.29-.07*tile.x)),9.);
    float reflection=pow(.5+.5*cos(4.*atan(p.y,p.x)+tile.x*.34-1.03),2.);
    vec3 edge=mix(vec3(.63,.76,.926),vec3(.175,.34,.59),night);
    vec3 glass=mix(edge,vec3(.98,1.,1.),.19+.80*reflection);
    float rim=1.-smoothstep(.003,.006+px,abs(d+.011));
    glass=mix(glass,vec3(1.),.89*rim);
    vec3 color=mix(glass,rgb,inset);
    color+=vec3(.07,.083,.103)*sweep*(.19+glint*1.7+paper*.47);
    color+=glint*vec3(.075,.105,.13);
    float shade=box(p+vec2(.01,.058),dim*.5,.18);
    float shadow=exp(-max(shade,0.)*14.)*(.225+.16*night)*(1.-smoothstep(.57,.68,max(abs(coord.x),abs(coord.y))));
    vec3 back=mix(vec3(.13,.28,.51),vec3(.015,.069,.19),night);
    float opacity=mix(.78+.2*reflection,.995-.078*paper,inset);
    gl_FragColor=vec4(mix(back,color,face),alpha*mix(shadow,opacity,face));
  }
`

export function galleryCamera(eye){
  const target=new T.Vector3(...GRID.focus)
  const camera=new T.PerspectiveCamera(30,402/451,.2,40)
  camera.fov=T.MathUtils.radToDeg(2*Math.atan(GRID.span/(2*camera.aspect*eye.distanceTo(target))))
  camera.up.set(0,0,1)
  camera.position.copy(eye)
  camera.lookAt(target)
  camera.updateProjectionMatrix()
  camera.updateMatrixWorld()
  return camera
}

export async function frameWall(stage,image){
  await image.decode()
  const texture=new T.Texture(image)
  texture.flipY=false
  texture.anisotropy=4
  texture.needsUpdate=true
  const wall=new T.Group()
  wall.visible=false
  stage.add(wall)
  const plane=new T.PlaneGeometry(1,1)
  const axes=new T.Matrix4().makeBasis(...[right,up,outward].map(a=>new T.Vector3(...a)))
  const common={atlas:{value:texture},ratio:{value:W/H},night:{value:0},zoom:{value:PHOTO_SCALE}}
  const items=Array.from({length:FRAME_COUNT},(_,i)=>{
    const tile=new T.Vector2(i%GRID.columns,Math.floor(i/GRID.columns))
    const material=new T.ShaderMaterial({
      transparent:true,depthWrite:false,side:T.BackSide,
      uniforms:{...common,tile:{value:tile},alpha:{value:0},glint:{value:0}},
      vertexShader,fragmentShader
    })
    const pane=new T.Mesh(plane,material)
    pane.name='Frame.'+i
    pane.setRotationFromMatrix(axes)
    wall.add(pane)
    return pane
  })
  let settled=false
  function paint(state,night){
    common.night.value=Number(night)
    wall.position.z=state.lift
    if(settled&&state.time>=FRAME_END)return
    settled=state.time>=FRAME_END
    items.forEach((mesh,i)=>{
      const p=framePose(i,state.time)
      mesh.visible=Boolean(p)
      if(!p)return
      mesh.position.fromArray(p.xyz)
      mesh.scale.set(W*p.scale,H*p.scale,1)
      mesh.material.uniforms.alpha.value=p.alpha
      mesh.material.uniforms.glint.value=p.gleam
    })
  }
  return {wall,items,paint}
}

// Without a GPU keep twelve independent images in the same perspective.
// Project a local CSS plane through the very same lens as the live scene.
export function posterWall(parent,sheet){
  const camera=galleryCamera(new T.Vector3(-VIEW.radius*Math.cos(VIEW.yaw),-VIEW.radius*Math.sin(VIEW.yaw),VIEW.eye))
  const lens=new T.Matrix4().set(201,0,0,201, 0,-225.5,0,225.5, 0,0,1,0, 0,0,0,1)
    .multiply(camera.projectionMatrix).multiply(camera.matrixWorldInverse).scale(new T.Vector3(1,-1,1))
  const basis=new T.Matrix4().makeBasis(...[right,up,outward].map(a=>new T.Vector3(...a)))
  const sheetBox=document.createElement('span')
  sheetBox.className='frame-fallback'
  parent.append(sheetBox)
  const fit=()=>sheetBox.style.transform='scale('+Math.min(parent.clientWidth/402,parent.clientHeight/451)+')'
  new ResizeObserver(fit).observe(parent)
  fit()
  const windows=Array.from({length:FRAME_COUNT},(_,i)=>{
    const item=document.createElement('span')
    const image=document.createElement('span')
    image.style.transform='scale('+PHOTO_SCALE+')'
    image.style.backgroundImage='url('+sheet.src+')'
    image.style.backgroundPosition=(i%4*100/3)+'% '+(Math.floor(i/4)*50)+'%'
    item.append(image)
    sheetBox.append(item)
    return item
  })
  return t=>{
    for(const [i,item] of windows.entries()){
      const p=framePose(i,t)
      item.hidden=!p
      if(!p)continue
      const transform=lens.clone().multiply(basis.setPosition(...p.xyz))
        .scale(new T.Vector3(W*p.scale/150,-H*p.scale/110,1))
        .multiply(new T.Matrix4().makeTranslation(-75,-55,0))
      const m=transform.elements
      m[2]=m[6]=m[14]=0;m[10]=1
      item.style.transform='matrix3d('+m.join(',')+')'
      item.style.opacity=p.alpha
    }
  }
}
