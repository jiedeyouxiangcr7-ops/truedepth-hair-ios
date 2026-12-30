import test from 'node:test'
import assert from 'node:assert/strict'
import {Vector3} from 'three'
import {SHOTS,VIEW,BAND,orbit,cue,panelPose} from '../src/motion.js'
import {GRID,FRAME_COUNT,FRAME_END,PHOTO_SCALE,framePose,galleryCue,right,up,outward,W,H} from '../src/frame-layout.js'

const v=a=>new Vector3().fromArray(a)
const at=t=>SHOTS.map((_,i)=>panelPose(i,cue(t)))
function checkClose(a,b,epsilon=1e-8){
  assert.ok(a.distanceTo(b)<epsilon,'Expected matching 3D points')
}
test('Eyewear: a single plane normal to the gaze, 3 rows and 4 columns of detached glass',()=>{
  assert.equal(FRAME_COUNT,12)
  assert.equal(PHOTO_SCALE,1.045)
  const positions=Array.from({length:12},(_,i)=>v(framePose(i,FRAME_END).xyz))
  const center=positions.reduce((sum,x)=>sum.add(x),new Vector3()).divideScalar(12)
  checkClose(center.clone().sub(new Vector3(0,0,GRID.eyes)).normalize(),v(outward))
  checkClose(v(right).cross(v(up)),v(outward))
  assert.ok(GRID.pitchX>W && GRID.pitchY>H)
  positions.forEach((p,i)=>{
    assert.ok(Math.abs(v(outward).dot(p.clone().sub(center)))<1e-6)
    if(i%4)checkClose(p.clone().sub(positions[i-1]),v(right).multiplyScalar(GRID.pitchX))
    if(i>=4)checkClose(p.clone().sub(positions[i-4]),v(up).multiplyScalar(-GRID.pitchY))
  })
})
test('Eyewear: staggered row-major entry, twelve permanent photos, no scanning',()=>{
  for(let i=0;i<12;i++){
    const at=GRID.delay*i
    assert.equal(framePose(i,at),null)
    assert.ok(framePose(i,at+.04).alpha>0)
    assert.equal(framePose(i,FRAME_END).alpha,1)
    assert.deepEqual(framePose(i,FRAME_END+60),framePose(i,FRAME_END+1))
  }
  for(const t of [0,.2,1,FRAME_END,60]){
    assert.equal(galleryCue(t).scan,0)
    assert.ok(Math.abs(galleryCue(t).lift)<=.01101)
  }
})
// Match the exact cylindrical parametrization in the vertex shader.
function corner(p,left,top){
  const a=(left?-.5:.5)*BAND.arc
  return v(p.xyz).addScaledVector(v(p.tangent),Math.sin(a)*BAND.radius)
    .addScaledVector(v(p.radial),(Math.cos(a)-1)*BAND.radius)
    .addScaledVector(v(p.up),p.height*(top?.5:-.5))
}
test('A low shoulder-height eye with a level optical axis',()=>{
  assert.ok(VIEW.eye>=1.26 && VIEW.eye<=1.49)
  assert.ok(Math.abs(Math.atan2(VIEW.eye-VIEW.aim,VIEW.radius))<.09)
})
test('Every face looks inward. Both rims meet at all 12 seams, including the wrap',()=>{
  assert.equal(SHOTS.length,12)
  assert.equal(new Set(SHOTS).size,12)
  for(let i=0;i<=180;i++){
    const panes=at(i/60)
    assert.ok(panes.every(p=>p.visible&&p.alpha===1))
    panes.forEach((p,j)=>{
      const next=panes[(j+1)%panes.length]
      const inward=v(p.up).cross(v(p.tangent)).normalize()
      checkClose(inward,v(p.centre).sub(v(p.xyz)).normalize())
      for(const high of [true,false]) checkClose(corner(p,false,high),corner(next,true,high))
    })
  }
})
test('No reverse, snap, or residual orbit. All timing boundaries are continuous',()=>{
  for(let i=0;i<245;i++)assert.ok(orbit(i/60)<=orbit((i+1)/60))
  for(const t of [1.5,3,4]){
    const h=1e-5
    assert.ok(Math.abs(orbit(t+h)+orbit(t-h)-2*orbit(t))<1e-8)
  }
  assert.ok(orbit(2.99)-orbit(2.98)>5*(orbit(.1)-orbit(.09)))
  assert.equal(orbit(4),0)
  assert.equal(orbit(40),0)
  assert.equal(cue(0).scan,0)
  assert.equal(cue(2.41).scan,1)
  assert.equal(cue(3.2).scan,0)
})
test('One flat panel straight ahead after 4 s, then no repetition',()=>{
  const first=at(4)[0],last=at(4.5)[0]
  assert.ok(first.width*2.3<last.width)
  assert.ok(first.height*1.9<last.height)
  for(const t of [4,4.1,4.43,4.5,7,13,30,120]){
    const shown=at(t).filter(p=>p.visible)
    assert.equal(shown.length,1)
    const [p]=shown
    assert.equal(p.unroll,1)
    assert.ok(Math.abs(p.xyz[1])<1e-8 && p.xyz[0]>1)
    if(t>=4.5){
      assert.equal(p.open,1)
      assert.equal(p.width,last.width)
      assert.ok(Math.abs(p.xyz[2]-last.xyz[2])<=.01201)
    }
  }
})
