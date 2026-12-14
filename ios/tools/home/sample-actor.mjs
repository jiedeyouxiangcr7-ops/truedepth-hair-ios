// Art-source adapter. Run through export_actor.py, never at app startup.
// Sample the *assembled* web rig, including its groom and wrist socket.
import {createRequire} from 'node:module'
import {resolve,join} from 'node:path'
import {readFileSync,writeFileSync} from 'node:fs'
import {gzipSync} from 'node:zlib'
import assert from 'node:assert/strict'

const [root,destination]=process.argv.slice(2)
const requireWeb=createRequire(resolve(root,'package.json'))
const {build}=requireWeb('esbuild')
const bundle=await build({
  stdin:{resolveDir:resolve(root),contents:[
    "export * as T from 'three'",
    "export {loadActor} from './src/actor.js'",
    "export {cue} from './src/motion.js'",
    "export {default as mount} from './assets/mount.json'"
  ].join('\n')},
  platform:'node',format:'esm',bundle:true,write:false
})
const {T,loadActor,cue,mount}=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].contents).toString('base64'))
const raw=readFileSync(join(root,'assets','actor.glb'))
const actor=await loadActor(new T.Group(),gzipSync(raw).toString('base64'))
const {body,cell,head}=actor
actor.pose(cue(0))
const skin=body.getObjectsByProperty('isSkinnedMesh',true)[0].skeleton
const M=()=>new T.Matrix4()
const V=(...args)=>new T.Vector3(...args)
// Drawing (X forward, Z up) -> RealityKit (X forward, Y up). This reflection
// cancels the handedness flip in actor.origin. Keep bind matrices in metres.
const apple=M().set(1,0,0,0, 0,0,1,0, 0,1,0,0, 0,0,0,1)
const model=apple.clone().multiply(body.matrixWorld)
const metre=M().makeScale(10,10,10)
const joints=skin.bones.map(b=>b.name)
const parents=skin.bones.map(b=>skin.bones.indexOf(b.parent))
const bind=skin.boneInverses.map(m=>model.clone().multiply(m.clone().invert()).multiply(metre))
const parts=[]
function buffer(values,Type=Float32Array){
  return Buffer.from(Type.from(values).buffer).toString('base64')
}
function part(name,geometry,matrix,rigid){
  assert(matrix.determinant()>0)
  const g=geometry.clone().applyMatrix4(matrix)
  if(!g.attributes.normal)g.computeVertexNormals()
  const a=g.attributes, count=a.position.count
  const ids=rigid===undefined?a.skinIndex.array:new Uint16Array(count*4)
  const weights=rigid===undefined?a.skinWeight.array:new Float32Array(count*4)
  if(rigid!==undefined){
    for(let i=0;i<count;i++){ids[i*4]=rigid;weights[i*4]=1}
  }
  parts.push({name,positions:buffer(a.position.array),normals:buffer(a.normal.array),
    indices:buffer(g.index?.array??Array.from({length:count},(_,i)=>i),Uint32Array),
    ids:buffer(ids,Uint16Array),weights:buffer(weights)})
}
function attachment(node,index){
  return model.clone().multiply(skin.boneInverses[index].clone().invert())
    .multiply(skin.bones[index].matrixWorld.clone().invert()).multiply(node.matrixWorld)
}
const hand=joints.indexOf('HandR'), skull=joints.indexOf('Head')
body.traverse(o=>{
  if(o.isSkinnedMesh){
    part(o.material.name,o.geometry,model.clone().multiply(o.bindMatrix))
  }else if(o.isMesh&&o.name==='Groom'){
    part('Groom',o.geometry,attachment(o,skull),skull)
  }else if(o.isMesh&&!o.material.isShaderMaterial){
    const paint=o.material.color.getHex()===0x0c1224?'Obsidian':'Titanium'
    part(paint,o.geometry,attachment(o,hand),hand)
  }
})
// Replace the browser-only screen shader with an emissive inset display,
// sensor island and ring. Everything shares the hand bone, including the rim.
const screen=attachment(cell,hand).multiply(M().makeTranslation(0,0,-.069)).multiply(M().makeRotationY(Math.PI))
function rounded(w,h,r){
  const s=new T.Shape(),x=w/2-r,y=h/2-r
  for(let i=0;i<4;i++)s.absarc(i===0||i===3?x:-x,i<2?y:-y,r,i*Math.PI/2,(i+1)*Math.PI/2)
  return new T.ShapeGeometry(s,6)
}
part('Screen',rounded(.763,1.607,.121),screen,hand)
part('Sensor',new T.RingGeometry(.218,.246,48),screen.clone().multiply(M().makeTranslation(0,.055,.004)),hand)
part('Obsidian',rounded(.214,.064,.031),screen.clone().multiply(M().makeTranslation(0,.717,.004)),hand)
// Projector endpoints are animated joints. That keeps the light attached to
// the virtual phone and face even when playback is interrupted or scrubbed.
function effects(state){
  const map=(node,p)=>p.applyMatrix4(node.matrixWorld).applyMatrix4(apple)
  const edge=.92-state.sweep*1.64
  const from=map(cell,V(0,.72,-.08))
  const end=x=>from.clone().lerp(map(head,V(x,edge,.504)),state.scan)
  const cloud=apple.clone().multiply(head.matrixWorld).multiply(metre)
  // Collapse the points inside the skull outside the scan interval.
  cloud.scale(V(1,1,1).multiplyScalar(Math.max(.001,state.scan)))
  return [M().setPosition(from),M().setPosition(end(-.92)),M().setPosition(end(.92)),cloud]
}
const side=bind.length
actor.pose(cue(2.41))
bind.push(...effects(cue(2.41)))
joints.push('Emitter','SweepL','SweepR','FaceLights')
parents.push(0,0,0,0)
const p=bind.slice(side,side+3).map(m=>V().setFromMatrixPosition(m))
function fan(name,coords){
  const points=[],normals=[],ids=[],weights=[]
  for(const factors of coords){
    const v=V()
    factors.forEach((f,i)=>v.addScaledVector(p[i],f))
    points.push(...v.toArray())
    ids.push(side,side+1,side+2,0);weights.push(...factors,0)
  }
  const a=V().fromArray(points),b=V().fromArray(points,3),c=V().fromArray(points,6)
  const n=b.sub(a).cross(c.sub(a)).normalize()
  for(let i=0;i<3;i++)normals.push(...n.toArray())
  parts.push({name,positions:buffer(points),normals:buffer(normals),ids:buffer(ids,Uint16Array),
    weights:buffer(weights),indices:buffer([0,1,2],Uint32Array)})
}
fan('Scan',[[1,0,0],[0,1,0],[0,0,1]])
fan('Trace',[[1,0,0],[0,1,0],[0,.986,.014]])
fan('Trace',[[1,0,0],[0,.014,.986],[0,0,1]])
const face=body.getObjectByName('Model').children.find(m=>m.material.name==='Ceramic')
const pivot=V(...mount.head),v=V(),dots=[],triangles=[]
// A sparse constellation is enough at the hero's projected face size.
for(let i=0;i<face.geometry.attributes.position.count;i+=24){
  v.fromBufferAttribute(face.geometry.attributes.position,i).sub(pivot)
  if(v.z<.32||v.y<-.9||v.y>1||Math.abs(v.x)>.92)continue
  v.x*=1.025;v.z+=.016;v.multiplyScalar(.1)
  const k=dots.length/3,d=.00215
  for(const offset of [[d,0,0],[-d,0,0],[0,d,0],[0,-d,0],[0,0,d],[0,0,-d]]){
    dots.push(...v.clone().add(V(...offset)).toArray())
  }
  for(const n of [0,2,4,2,1,4,1,3,4,3,0,4,2,0,5,1,2,5,3,1,5,0,3,5])triangles.push(k+n)
}
const cloud=new T.BufferGeometry()
cloud.setAttribute('position',new T.Float32BufferAttribute(dots,3))
cloud.setIndex(triangles)
part('Sensor',cloud,bind[side+3],side+3)
const fps=30,frames=[]
for(let f=0;f<=4.5*fps;f++){
  const state=cue(f/fps)
  actor.pose(state)
  const world=skin.bones.map(b=>apple.clone().multiply(b.matrixWorld).multiply(metre))
  world.push(...effects(state))
  frames.push(world.map(m=>m.toArray()))
}
writeFileSync(destination,JSON.stringify({fps,joints,parents,parts,bind:bind.map(m=>m.toArray()),frames}))
