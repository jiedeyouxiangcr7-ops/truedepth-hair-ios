import * as T from 'three'
import mount from '../assets/mount.json'

// Emit the scan from the handset's front sensor. Points are on the head skin,
// so the back of the skull occludes them in this over-the-shoulder view.
export function scanEffect(scene,{cell,head,body}){
  const mesh=body.getObjectByName('Model').children.find(m=>m.material.name==='Ceramic')
  const points=[]
  const pos=mesh.geometry.attributes.position
  const v=new T.Vector3(),pivot=new T.Vector3().fromArray(mount.head)
  for(let i=0;i<pos.count;i+=4){
    v.fromBufferAttribute(pos,i).sub(pivot)
    if(v.z<.32 || v.y<-.9 || v.y>1 || Math.abs(v.x)>.92)continue
    points.push(v.x*1.025,v.y,v.z+.016)
  }
  const mask=new T.BufferGeometry()
  mask.setAttribute('position',new T.Float32BufferAttribute(points,3))
  const dots=new T.Points(mask,new T.ShaderMaterial({
    uniforms:{edge:{value:1},power:{value:0}},
    transparent:true,depthWrite:false,
    vertexShader:`varying float a;uniform float edge,power;
      void main(){
        a=power*(.2+.8*exp(-abs(position.y-edge)*2.));
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
        gl_PointSize=1.4+a*2.6;
      }`,
    fragmentShader:`varying float a;
      void main(){gl_FragColor=vec4(.16,.91,1.,a*(1.-smoothstep(.26,.49,length(gl_PointCoord-.5))));}`
  }))
  head.add(dots)
  const beam=new T.BufferGeometry()
  const strip=new T.BufferAttribute(new Float32Array(9),3)
  beam.setAttribute('position',strip)
  beam.setAttribute('uv',new T.Float32BufferAttribute([.5,0,0,1,1,1],2))
  const fan=new T.Mesh(beam,new T.ShaderMaterial({uniforms:{alpha:{value:0}},
    transparent:true,side:T.DoubleSide,forceSinglePass:true,depthWrite:false,
    vertexShader:`varying vec2 v;void main(){v=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader:`varying vec2 v;uniform float alpha;void main(){
      float fade=abs((v.x-.5)/max(.01,v.y)*2.);
      gl_FragColor=vec4(.05,.63,1.,alpha*(.21+.44*pow(fade,7.)+.2*pow(v.y,5.)));
    }`}))
  fan.frustumCulled=false
  scene.add(fan)
  const fill=new T.PointLight(0x1eaaff,0,.72,1.55)
  scene.add(fill)
  const local=new T.Matrix4().copy(scene.matrixWorld).invert()
  return ({scan,sweep})=>{
    fan.visible=dots.visible=scan>0
    fill.intensity=scan*.24
    if(!fan.visible)return
    const edge=.92-sweep*1.64
    dots.material.uniforms.power.value=scan
    dots.material.uniforms.edge.value=edge
    fan.material.uniforms.alpha.value=scan
    v.set(0,.72,-.08).applyMatrix4(cell.matrixWorld).applyMatrix4(local)
    strip.setXYZ(0,v.x,v.y,v.z)
    for(let i=1;i<3;i++){
      v.set(i===1?-.92:.92,edge,.504).applyMatrix4(head.matrixWorld).applyMatrix4(local)
      strip.setXYZ(i,v.x,v.y,v.z)
    }
    strip.needsUpdate=true
    fill.position.set(.20,edge,.91).applyMatrix4(head.matrixWorld).applyMatrix4(local)
  }
}
