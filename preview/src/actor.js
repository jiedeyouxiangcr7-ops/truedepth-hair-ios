import * as T from 'three'
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js'
import {RoundedBoxGeometry} from 'three/addons/geometries/RoundedBoxGeometry.js'
import mount from '../assets/mount.json'
import scalp from '../assets/scalp.json'
import {mix,smooth} from './motion.js'
import {unpack} from './packed.js'

const {PI,sin,cos}=Math,TAU=2*PI
const V=(...args)=>new T.Vector3(...args)
function surface(color,metalness=.32,roughness=.35) {
  return new T.MeshStandardMaterial({color,roughness,metalness,side:T.DoubleSide})
}
function obj(parent,g,m,x=0,y=0,z=0) {
  const o=new T.Mesh(g,m)
  o.position.set(x,y,z)
  parent.add(o)
  return o
}
// Permanent, swept short cut fitted to the animated head. It never separates
// from the skull, and stays independent of the Lookbook photos on the panes.
function haircut(parent) {
  const positions=[],indices=[],colors=[]
  const rows=54,steps=172
  const deep=new T.Color(0x142442),lit=new T.Color(0x587eb7),temp=new T.Color()
  function radius(a,phi){
    const x=(a/TAU+2)*96,y=phi*62/2.73
    const i=Math.floor(x)%96,j=Math.floor(y)
    const a0=scalp[i],a1=scalp[(i+1)%96]
    return mix(mix(a0[j],a0[j+1],y-j),mix(a1[j],a1[j+1],y-j),x%1)
  }
  for(let k=0;k<steps;k++){
    const a=TAU*k/steps
    const c=cos(a),s=sin(a),side=Math.acos(c)
    const end=1.08+.43*smooth(.53,1.15,side)
      +.82*smooth(1.69,2.30,side)+.105*Math.cos(2*a)
      +.24*Math.exp(-(((side-1.09)/.13)**2))+.022*sin(7*a)+.018*sin(19*a)
    for(let j=0;j<=rows;j++){
      const w=j/rows,phi=.001+w*end,sp=sin(phi),cp=cos(phi)
      const groom=sin(a+.20+.43*cp)*sp +.23*cp+.15*c*sp*cp
      const t=25*groom+1.9*sin(groom*5.1+cp*1.4)+.48*sp*sin(phi*3-2*a)
      const rib=Math.abs(sin(t*.5))**.62
      const locks=(rib*.80+.14*Math.sin(2.1*t)+.06*Math.sin(t*4.07))
      const volume=.086+.093*smooth(-.65,.8,cp)+.19*smooth(.1,.85,c)*smooth(.1,.59,cp)
      const feather=1-smooth(.89,1,w),tip=smooth(.975,1,w)
      const r=radius(a,phi)+(volume+(.064+sp*.033)*locks)*feather-.084*tip
      positions.push(s*sp*r-.088*Math.max(0,cp)**3,cp*r+.54,c*sp*r)
      temp.copy(deep).lerp(lit,.13+.29*Math.max(0,cp)+.42*locks)
      colors.push(temp.r,temp.g,temp.b)
      if(j===0)continue
      const here=k*(rows+1)+j,next=(k+1)%steps*(rows+1)+j
      indices.push(here-1,here,next,here-1,next,next-1)
    }
  }
  const geo=new T.BufferGeometry()
  geo.setAttribute('position',new T.Float32BufferAttribute(positions,3))
  geo.setAttribute('color',new T.Float32BufferAttribute(colors,3))
  geo.setIndex(indices)
  geo.computeVertexNormals()
  const mat=surface(0xffffff,.38,.405)
  mat.vertexColors=true
  obj(parent,geo,mat).name='Groom'
}

function phone(parent) {
  const frame=surface(0x9bb6dc,.84,.27),black=surface(0x0c1224,.48,.23)
  const size=(w,h,d,r)=>new RoundedBoxGeometry(w,h,d,3,r)
  function shell(w,h,d,r,mat,z,x=0,y=0) {
    const path=new T.Shape(),a=w/2-r,b=h/2-r
    path.absarc(a,b,r,0,PI/2);path.absarc(-a,b,r,PI/2,PI)
    path.absarc(-a,-b,r,PI,PI*1.5);path.absarc(a,-b,r,PI*1.5,TAU)
    const geo=new T.ExtrudeGeometry(path,{depth:d,bevelThickness:.006,bevelSize:.006,bevelSegments:2,curveSegments:6})
    obj(parent,geo,mat,x,y,z-d*.5)
  }
  shell(.834,1.692,.088,.145,frame,0)
  shell(.82,1.676,.012,.141,black,-.053)
  shell(.746,.50,.045,.096,frame,.082,0,.541)
  for(const [x,y] of [[-.22,.655],[-.22,.426],[-.021,.544]]){
    obj(parent,new T.CylinderGeometry(.101,.101,.046,24),black,x,y,.123).rotation.x=PI/2
  }
  obj(parent,size(.014,.182,.04,.005),frame,.423,.22)
  const screenMat=new T.ShaderMaterial({
    uniforms:{scan:{value:0},progress:{value:0}},
    vertexShader:`varying vec2 vUv;void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader:`
      varying vec2 vUv;
      uniform float scan,progress;
      void main(){
        vec2 p=(vUv-.5)*vec2(1.,2.08);
        vec2 q=abs(p)-vec2(.341,.881);
        if(length(max(q,0.))>.159)discard;
        vec3 bg=mix(vec3(.02,.07,.19),vec3(.19,.51,.97),.38+p.y*.27);
        float r=length((p-vec2(0.,.07))*vec2(1.,.84));
        float ring=1.-smoothstep(.012,.052,abs(r-.306));
        bg+=ring*mix(vec3(.39,.64,.91),vec3(.31,.99,1.),scan);
        bg+=vec3(.13,.44,.63)*exp(-7.*r);
        bg+=scan*vec3(.31,.66,.95)*exp(-19.*abs(p.y-(.48-progress*.82)));
        if(length(vec2(max(abs(p.x)-.105,0.),p.y-.933))<.046)bg*=.025;
        if(length(vec2(max(abs(p.x)-.16,0.),p.y+.947))<.016)bg+=.75;
        gl_FragColor=vec4(bg,1.);
      }`
  })
  obj(parent,new T.PlaneGeometry(.763,1.607),screenMat,0,0,-.068).rotation.y=PI
  return screenMat.uniforms
}

function socket(body,name,turn) {
  const sk=body.getObjectsByProperty('isSkinnedMesh',true)[0].skeleton
  const i=sk.bones.findIndex(b=>b.name===name)
  const group=new T.Group()
  group.quaternion.setFromRotationMatrix(sk.boneInverses[i])
  if(turn)group.quaternion.multiply(new T.Quaternion().setFromRotationMatrix(
    new T.Matrix4().set(...turn[0],0,...turn[1],0,...turn[2],0,0,0,0,1).transpose()))
  sk.bones[i].add(group)
  return group
}

export async function loadActor(scene,data) {
  const bytes=unpack(data)
  const gltf=await new GLTFLoader().parseAsync(bytes.buffer,'')
  const body=gltf.scene
  // GLB is in decimetres, +Y up, +Z forward. Its right arm is local -X,
  // i.e. +Y on the drawing. The soles rest on Z=0.
  const origin=new T.Group()
  origin.name='Actor'
  origin.quaternion.setFromRotationMatrix(new T.Matrix4().makeBasis(V(0,1,0),V(0,0,1),V(1,0,0)))
  origin.scale.set(-.1,.1,.1)
  body.position.y=7.64
  origin.add(body)
  scene.add(origin)
  const colors={
    Ceramic:[0xb6cdec,.23,.36], Fleece:[0x97aed7,.21,.44], Sole:[0xcadaf4,.22,.36],
    Pants:[0x344562,.09,.5], Collar:[0x698bbd,.22,.41], Cuff:[0x607699,.22,.41],
    Porcelain:[0xe2efff,.21,.23], Iris:[0x224579,.19,.31], Brow:[0x39517f,.18,.49]
  }
  body.traverse(o=>{
    if(!o.isMesh) return
    const n=o.material.name
    o.material=surface(...(colors[n]||colors.Ceramic))
    o.material.name=n
    o.frustumCulled=false
  })
  const wrist=socket(body,'HandR',mount.palm),head=socket(body,'Head')
  const cell=new T.Group()
  cell.position.fromArray(mount.mount)
  cell.scale.setScalar(1.09)
  wrist.add(cell)
  const screen=phone(cell)
  haircut(head)
  const mixer=new T.AnimationMixer(body)
  const action=mixer.clipAction(gltf.animations[0])
  action.setLoop(T.LoopOnce,1)
  action.clampWhenFinished=true
  action.play()
  const base=body.getObjectByName('Base'),neck=body.getObjectByName('Neck')
  const shoulders=body.getObjectByName('Model')
  const origBase=base.position.clone(),origNeck=neck.position.clone()
  const pose=(state)=>{
    const {t,breath,scan,sweep}=state
    action.paused=false;action.enabled=true
    mixer.setTime(Math.min(t,4.43))
    base.position.copy(origBase)
    neck.position.copy(origNeck)
    neck.position.z+=breath*.036
    shoulders.scale.x=1+breath*.002
    screen.scan.value=scan
    screen.progress.value=sweep
    origin.updateMatrixWorld(true)
  }
  return {origin,body,cell,head,pose}
}
