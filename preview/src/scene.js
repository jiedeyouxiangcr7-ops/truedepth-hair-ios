import * as T from 'three'
import {loadActor} from './actor.js'
import {windows} from './panes.js'
import {cue,VIEW} from './motion.js'
import {scanEffect} from './scan.js'
import {galleryCue} from './frame-layout.js'
import {frameWall,galleryCamera} from './frame-wall.js'

const V=(...p)=>new T.Vector3(...p)
const width=402,height=451
// The sketch's +Y runs towards the viewer at lower right. The renderer
// uses a right-handed world. Convert both camera and world, once, at the root.
const fromDrawing=new T.Vector3(1,-1,1)
const eye=V(-VIEW.radius*Math.cos(VIEW.yaw),VIEW.radius*Math.sin(VIEW.yaw),VIEW.eye).multiply(fromDrawing)
const axis=eye.clone().sub(V(0,0,VIEW.aim)).normalize()

// Camera never orbits the model. Off-axis framing moves the optical centre
// of the image without changing the world-space eye or the view direction.
function compose(camera,state){
  const focus=V(...state.focus).multiply(fromDrawing)
  const distance=axis.dot(eye)-axis.dot(focus)
  camera.fov=T.MathUtils.radToDeg(2*Math.atan(state.span*height/(2*width*distance)))
  camera.updateProjectionMatrix()
  focus.project(camera)
  const projection=camera.projectionMatrix
  projection.elements[8]+=focus.x
  projection.elements[9]+=focus.y
  camera.projectionMatrixInverse.copy(projection).invert()
}

function lightStage(scene){
  const sky=new T.HemisphereLight(0xe7f0ff,0xa4c4ef,1.6)
  sky.position.set(0,0,1)
  scene.add(sky)
  function spot(x,y,z,c){
    const l=new T.DirectionalLight(c)
    l.position.set(x,y,z)
    scene.add(l)
    return l
  }
  const key=spot(-2,4,7,0xfff6ec),rim=spot(4,-4,2,0x97c5ff),fill=spot(-5,-4,3,0xe5efff)
  // Softboxes for metal and satin highlights, generated once, never fetched.
  const w=192,h=96,pixels=new Float32Array(w*h*4)
  const boxes=[[.7,.52,.25,.38,7,8,10],[-2.35,.37,.32,.8,4,7,12],
    [-1,.25,.07,.6,2.6,4.2,8],[2.4,.75,.065,.95,5,6,9],
    [.6,-.95,.9,.24,.44,.68,1.2],[-.5,1.32,1,.14,5,5,4.6]]
  for(let j=0;j<h;j++)for(let i=0;i<w;i++){
    const u=(i/w-.5)*Math.PI*2,v=(j/h-.5)*Math.PI,k=(j*w+i)*4
    pixels.set([.085,.12,.20,1],k)
    for(const [x,y,a,b,r,g,z] of boxes){
      const s=1/(1+((u-x)/a)**8+((v-y)/b)**8)
      pixels[k]+=r*s;pixels[k+1]+=g*s;pixels[k+2]+=z*s
    }
  }
  const env=new T.DataTexture(pixels,w,h,T.RGBAFormat,T.FloatType)
  env.mapping=T.EquirectangularReflectionMapping
  env.needsUpdate=true
  scene.environment=env
  scene.environmentRotation.x=Math.PI/2
  const shadows=[]
  function shade(x,y,w,h,angle,opacity){
    const mat=new T.ShaderMaterial({transparent:true,depthWrite:false,uniforms:{opacity:{value:opacity},night:{value:0}},
      vertexShader:`varying vec2 v;void main(){v=uv-.5;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
      fragmentShader:`varying vec2 v;uniform float night,opacity;
        void main(){gl_FragColor=vec4(mix(vec3(.12,.24,.48),vec3(.01,.03,.08),night),opacity*exp(-20.*dot(v,v)));}`})
    const patch=new T.Mesh(new T.PlaneGeometry(w,h),mat)
    patch.position.set(x,y,-.005)
    patch.rotation.z=angle
    patch.renderOrder=-3
    scene.add(patch)
    shadows.push(mat.uniforms.night)
  }
  shade(-.025,.01,1.08,.84,.25,.20)
  shade(.09,.12,.46,.16,.05,.72)
  shade(.05,-.12,.46,.16,.05,.72)
  shade(.02,.0,1.42,1.15,0,.11)
  return night=>{
    key.intensity=night?1.5:2.02
    rim.intensity=night?3.85:2.15
    fill.intensity=night?.36:.53
    sky.intensity=night?.82:1.32
    scene.environmentIntensity=night?.48:.63
    shadows.forEach(u=>u.value=+night)
  }
}

export async function createStage(canvas,assets) {
  const scene=new T.Scene()
  const stage=new T.Group()
  stage.scale.copy(fromDrawing)
  scene.add(stage)
  stage.updateMatrixWorld()
  const camera=new T.PerspectiveCamera(19,width/height,.2,40)
  camera.up.set(0,0,1)
  camera.position.copy(eye)
  camera.lookAt(0,0,VIEW.aim)
  camera.updateMatrixWorld()
  const renderer=new T.WebGLRenderer({
    canvas,alpha:true,antialias:true,powerPreference:'default',preserveDrawingBuffer:QA
  })
  renderer.setPixelRatio(Math.min(2.6,Math.max(1.5,window.devicePixelRatio)))
  renderer.setSize(width,height,false)
  renderer.setClearColor(0,0)
  renderer.toneMapping=T.ACESFilmicToneMapping
  renderer.toneMappingExposure=.96
  const light=lightStage(scene)
  const ribbon=new T.Group()
  stage.add(ribbon)
  const [actor,collection,frames]=await Promise.all([
    loadActor(stage,assets.model),windows(ribbon,assets.ids,assets.sheets),frameWall(stage,assets.frames)
  ])
  const gallery=galleryCamera(eye)
  const scan=scanEffect(stage,actor)
  function paint(t,night,optical=false){
    const state=optical?galleryCue(t):cue(t)
    const lens=optical?gallery:camera
    ribbon.visible=!optical
    frames.wall.visible=optical
    light(night)
    actor.pose(state)
    scan(state)
    if(optical)frames.paint(state,night)
    else {compose(camera,state);collection.paint(state,night)}
    renderer.render(scene,lens)
    if(!QA)return
    const project=o=>o.getWorldPosition(V()).project(lens).toArray().slice(0,2)
      .map((n,i)=>Math.round((1+(i?-1:1)*n)*(i?height:width)/2))
    return {t,head:project(actor.head),phone:project(actor.cell),
      origin:project(actor.origin),direction:lens.getWorldDirection(V()).multiply(fromDrawing).toArray(),
      panes:(optical?frames:collection).items.filter(x=>x.visible).map(w=>[w.name,project(w),w.position.toArray()]),
      calls:renderer.info.render.calls,triangles:renderer.info.render.triangles}
  }
  return {paint}
}
