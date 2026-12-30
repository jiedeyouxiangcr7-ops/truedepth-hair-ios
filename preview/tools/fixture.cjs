// Synthetic grid with ARKit index landmarks, for flow validation only. No user data.
module.exports = function fixture() {
  let v=[],t=[], ids=Array.from({length:1220},(_,i)=>i);
  for (let row=0;row<37;row++) for(let col=0;col<33;col++){
    let y=0.092-row*.19/36,x=(col-16)/16;
    let width = .072*(1-.1*(Math.max(0,y)/.1)**1.3-.44*(Math.max(0,-y)/.098)**2);
    v.push([x*width,y,.026*(1-x*x)+.016*Math.exp(-(((y+.011)/.025)**2+(x/.15)**2))-.008*(y/.092)**2]);
    if(row&&col){let i=row*33+col;t.push(i-34,i-33,i,i-34,i,i-1)}
  }
  const targets={1028:17*33+32,471:17*33,1004:28*33+31,927:28*33+1,36:14*33+16,1049:36*33+16,765:32,330:0};
  for(let [id,idx] of Object.entries(targets)){let j=ids.indexOf(+id);[ids[idx],ids[j]]=[ids[j],ids[idx]]}
  let vertices=[];v.slice(0,1220).forEach((point,i)=>{vertices[ids[i]]=point});
  // Simulate only the eye landmarks normally sent by FaceCapture.swift.
  // Eyewear.measureOptics still computes frame and bridge widths from the mesh.
  const opticalMetrics={eyeLevel:14,eyeSpan:63,browGap:.11,middle:.44};
  return {vertices:vertices.flat(),triangles:t.map(i=>ids[i]??ids[1219]),depthViews:5,hairlineCenter:[0,.09,.021],opticalMetrics};
}
