"use strict";

// Run with node ios/check_eyewear.cjs. Synthetic styling checks, not fit validation.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const eyewear = require("./eyewear.js");
const core = require("./offline_core.js");
const cuts = require("../hairstyles.json");

const examples = {
  // length, jaw and forehead relative to cheek width, jaw sharpness, cheek prominence
  round: [1.08,.90,.90,.15,.40],
  square: [1.18,.96,.91,.92,.40],
  oval: [1.36,.82,.88,.48,.40],
  oblong: [1.62,.86,.90,.55,.40],
  heart: [1.27,.72,.99,.60,.47],
  diamond: [1.35,.74,.74,.59,.90]
};
function example(label) {
  const [length_to_width,jaw_to_cheek,forehead_to_cheek,jaw_sharpness,cheek_prominence] = examples[label];
  return {result:{
    faceShape:{label,source:"manual"},
    frontRatios:{length_to_width,jaw_to_cheek,forehead_to_cheek},
    depthFeatures:{jaw_sharpness,cheek_prominence}
  }};
}
const rank = eyewear.recommendEyewear;
const list = rank(example("oval"));
assert.ok(list.length >= 48);
const distinct = fn => new Set(list.map(({frame}) => fn(frame))).size;
for (const field of ["id","name","en","note","noteEn"])
  assert.equal(distinct(f => f[field]),list.length,field);
assert.equal(distinct(f => f.path+"/"+f.aspect),list.length);
assert.ok(distinct(f => f.family) >= 12);
for (const {frame:f} of list) {
  for (const key of ["curve","aspect","flare","top","bottom","rim","lift","weight"])
    assert.ok(f[key] >= 0 && f[key] <= 1,f.id+" "+key);
  assert.match(f.path,/^M[MLHQAVCSZ0-9 .-]+Z$/);
  assert.match(f.en,/^[a-zA-Z -]+$/);
}
assert.match(fs.readFileSync(path.join(__dirname,"App","HomeMotion.swift"),"utf8"),
  /struct FrameMotion\s*\{[^}]*static let count = 12\b/);
assert.deepEqual(rank({result:{}}),[]);
assert.deepEqual(rank({result:{ratios:{jaw:NaN}}}),[]);
const legacy = {result:{ratios:{jaw:.84}},metrics:null};
assert.equal(rank(legacy).length,list.length);
assert.equal(rank(legacy)[0].size,null);
assert.deepEqual(rank({...legacy,metrics:{width:143,noseSpan:6}})[0].size,{width:143});
assert.equal(rank({...legacy,metrics:{width:Infinity}})[0].size,null);
const sized = rank({...legacy,metrics:{width:143,noseSpan:18,eyeSpan:63}});
for (const {frame,size} of sized) {
  assert.equal(size.height,Math.round(size.lens*frame.aspect));
  assert.equal(size.offset,(size.lens+size.bridge-63)/2);
}
const top = label => rank(example(label))[0].frame;
assert.ok(top("round").curve < top("square").curve);
assert.ok(top("oblong").aspect > top("round").aspect);
assert.ok(top("heart").top < top("diamond").top);
const mixed = example("round");
mixed.result.faceShape.automatic = {scores:{square:1,round:.01}};
assert.deepEqual(rank(mixed),rank(example("round")));
const english = example("oval");
globalThis.HairLocale = {language:"en"};
const translated = rank(english);
assert.ok(translated.every(x => !/[\u4e00-\u9fff]/.test(x.reasons.join(""))));
delete globalThis.HairLocale;
assert.deepEqual(translated.map(x=>[x.frame.id,x.score]),list.map(x=>[x.frame.id,x.score]));

// Exercise the actual classifier and overlapping automatic shape votes.
// Seed the variations so changes to ranking and reachability are reproducible.
let seed = 123;
const random = () => ((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/2**32-.5);
const reached = new Set(), labels = new Set();
let total = 0, diverse = 0;
for (const values of Object.values(examples)) {
  for (let sample=0; sample<600; sample++) {
    const [l,j,f,s] = values.slice(0,4).map((v,i) => v+(i>2 ? .45 : i>0 ? .16 : .25)*(sample ? random() : 0));
    const z = -5+random()*35, y = -50-(s-.5)*40+random()*25;
    const result = core.analyze({mode:"mesh",unit:"mm",points:{
      cheek_l:[-70,0,0], cheek_r:[70,0,0], jaw_l:[-70*j,y,z], jaw_r:[70*j,y,z],
      forehead_l:[-70*f,58,4], forehead_r:[70*f,58,4], forehead_top:[0,l*140-90,12],
      bridge:[0,10,26],chin:[0,-90,12]
    }},cuts);
    labels.add(result.faceShape.label);
    const metrics = sample ? {middle:.45+(l-1.3)*.18+random()*.18,browGap:.133+random()*.18,
      width:141+random()*27,eyeSpan:64+random()*10,noseSpan:18+random()*8} : {};
    for (let style=0; style<5; style++) {
      const rows = rank({result,metrics},style);
      assert.equal(rows.length,list.length);
      assert.ok(rows.every((row,i) => row.score>=0 && row.score<=1 && row.reasons.length &&
        (!i || row.score<=rows[i-1].score)));
      const picks = rows.slice(0,3).map(row=>row.frame);
      picks.forEach(f=>reached.add(f.id));
      const families = new Set(picks.map(f=>f.family));
      assert.ok(families.size>=2);
      if (families.size===3) diverse++;
      total++;
    }
  }
}
assert.equal(labels.size,6);
assert.deepEqual(reached,new Set(list.map(row=>row.frame.id)));
console.log("Frames in top three: "+reached.size+"/"+list.length+
  ". Three different families: "+diverse+"/"+total+". Six face shapes, five styles. Entry count: 12.");
