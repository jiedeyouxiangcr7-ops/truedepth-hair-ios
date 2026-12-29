"use strict";
// Exercise the packaged scan-to-report bridge without a camera or DOM.
const assert=require("node:assert/strict"), fs=require("node:fs"),vm=require("node:vm");
const html=fs.readFileSync(__dirname+"/App/Offline.html","utf8").replaceAll("\r","");
function section(first,last){
  const i=html.indexOf(first),j=html.indexOf(last,i);
  assert.ok(i>=0 && j>i,first);
  return html.slice(i,j);
}
const context=vm.createContext({TextDecoder,HairLocale:{setCatalog(){}},console});
vm.runInContext(section("const OfflineCore =", 'if (typeof module!=="undefined" && module.exports) module.exports=OfflineCore;')+
  section("const bundledStyles =","globalThis.TrueDepthOffline =")+
  section("globalThis.TrueDepthOffline =","};")+"};",context);
vm.runInContext(`
const offline=TrueDepthOffline,tx=x=>x,viewer={load:()=>({vertices:1220,faces:2304})};
let layoutInput=null,regionInput=null,sourceRequest=0,analysisRequest=0,hairFlow=null,current;
const autoForeheadSides=new Set(),preferences={density:"density",hairType:"hair-type"};
const byId=id=>({value:({"hair-type":"straight",density:"medium",unit:"m"})[id]});
function status(msg,error){if(error)throw Error(msg)}
const noop=()=>{},updateResults=noop,draw=noop,setPanMode=noop,invalidateResult=noop,updateMarks=noop,marksReady=()=>true;
`+section("function setSource(","async function check(")+section("function updateForeheadSides(","if (native && offline)")+
  section("globalThis.receiveNativeScan = async","\n}\n\nasync function loadPhoto")+
  section("async function calculate()","function updateComparison(")+
  section("function trimResultForStorage(","function savedSummary(")+
  "globalThis.readReport=()=>trimResultForStorage(current);",context);
const vertices=Array(1220*3).fill(0),triangles=Array(2304*3).fill(0);
for(const [k,x,y,z] of [[1028,.075,0,0],[471,-.075,0,0],[1004,.064,-.06,.025],[927,-.064,-.06,-.025],
 [36,0,.028,.018],[1049,0,-.098,0],[765,.064,.080,.01],[330,-.064,.080,-.01],[10,.064,.04,.01],[11,-.064,.04,-.01]])
 vertices.splice(k*3,3,x,y,z);
triangles.splice(0,6,765,10,11,330,765,11);
const scan={vertices,triangles,hairlineCenter:[0,.108,0]};
const metrics={eyeChinMM:111,browRise:.19,noseDrop:.38,mouthDrop:.61,lipSpan:.34,
 band0:.2,band1:.2,band2:.2,band3:.2,band4:.2};
(async()=>{
 for (const [name,delta,version] of [["baseline",{},4],["lower nose",{noseDrop:.49},4],
    ["higher nose",{noseDrop:.31},4],["close eyes",{band0:.25,band2:.1,band4:.25},4],
    ["wide eyes",{band0:.15,band2:.3,band4:.15},4],["missing eye",{band2:null},3],
    ["legacy",null,3]]) {
   assert.ok(await context.receiveNativeScan({...scan,opticalMetrics:delta?{...metrics,...delta}:undefined}));
   const r=context.readReport();
   assert.equal(r.recommendationVersion,version);
   assert.equal(Boolean(r.layoutInput && r.featureLayout),version===4);
   assert.equal(r.recommendations.length,3);
   console.log(name,version,r.faceShape.label,r.recommendations.map(c=>c.name).join(" / "));
 }
 const templeLeft={mm:6,samples:4,spreadMM:.5};
 const cornerRight={mm:15,samples:3,spreadMM:1};
 for (const [regionInput,version] of [[{templeLeft,cornerRight},5],[{templeLeft},5],[{},4],[undefined,4]]) {
   assert.ok(await context.receiveNativeScan({...scan,opticalMetrics:metrics,regionInput}));
   const saved=context.readReport();
   assert.equal(saved.recommendationVersion,version);
   assert.deepEqual(JSON.parse(JSON.stringify(saved.regionInput || {})),regionInput || {});
   assert.ok(saved.featureLayout);
 }
 console.log("Partial readings, history and clearing between scans verified.");
})().catch(e=>{console.error(e);process.exitCode=1});
