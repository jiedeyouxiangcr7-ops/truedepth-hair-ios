"use strict";

// Cross-check the complete catalog, not a few hand-selected screenshots.
// This test uses synthetic coordinates only. Run from any working directory.
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const assert = require("node:assert/strict");
const core = require("./offline_core.js");
const cuts = require("../hairstyles.json");
const palette = require("./App/StudioPalette.json");
const sculpt = require("./style_mesh.js");
const byId = new Map(cuts.map(c => [c.id, c]));
const han = /[\u3400-\u9fff]/;
const catalog = collection => cuts.filter(c => c.collection === collection);
assert.equal(catalog("us").length, 12);
assert.equal(catalog("world").length, 4);
assert.equal(catalog("classic").length, 28);
assert.equal(catalog("studio").length, 12);
assert.equal(byId.size, 56);
assert.equal(cuts.length, byId.size);
assert.deepEqual(new Set(cuts.map(c => c.category)), new Set(["shortcuts","tailored","layers","curls","tied"]));
assert.equal(new Set(cuts.map(c => c.name)).size, cuts.length);
for (const cut of catalog("studio")) {
  assert.doesNotMatch(cut.name, /欧洲|意大利|西班牙|英伦/);
  assert.doesNotMatch(cut.en.name, /European|Italian|Spanish|British/);
}
const home = fs.readFileSync(path.join(__dirname, "App/HomeMotion.swift"), "utf8");
const portraits = JSON.parse(home.match(/static let portraits = (\[[\s\S]*?\n    \])/)[1]);
assert.equal(portraits.length, 12);
assert.equal(new Set(portraits).size, 12);
assert.deepEqual(new Set(portraits.map(id => byId.get(id).collection)), new Set(["classic", "us", "world", "studio"]));
assert.equal(new Set(cuts.map(c => c.en.name)).size, cuts.length);
assert.equal(palette.hair.length, 12);
assert.equal(palette.tones.length, 8);
for (const list of [palette.hair, palette.tones]) {
  assert.equal(new Set(list.map(c => c.base)).size, list.length);
  for (const c of list) {
    assert.match(c.base, /^[0-9a-f]{6}$/i);
    assert.ok(c.en && c.zh && !han.test(c.en));
  }
}
for (const c of palette.hair) {
  assert.match(c.sheen, /^[0-9a-f]{6}$/i);
  assert.ok(c.effect && c.effectEn && !han.test(c.effectEn));
}
const profiles = ["flat_back", "high_crown", "wide_sides"];
for (const c of cuts) {
  assert.ok(c.profiles.every(p => profiles.includes(p)));
  assert.equal(sculpt.supports(c.id), c.collection !== "classic", c.id);
  assert.ok(c.en.description && c.en.name && !han.test(JSON.stringify(c.en)),c.id);
  assert.ok(c.en.fit && c.fit, c.id + " missing fit guidance");
  for (const key of ["front", "top", "sides", "back", "styling"]) {
    assert.ok(c.brief[key] && c.en.brief[key], c.id + "." + key);
  }
}
const localeSource = fs.readFileSync(path.join(__dirname, "../locale.js"), "utf8");
function presentation(language) {
  const context = {
    HairLocale: {language}, navigator: {languages:["en-US"]},
    document: {title:"", body:{}, documentElement:{}, getElementById:()=>null,
      querySelectorAll:()=>[], createTreeWalker:()=>({nextNode:()=>null})},
    NodeFilter:{SHOW_TEXT:4},
  };
  vm.runInNewContext(localeSource,context);
  context.HairLocale.setCatalog(cuts);
  return context.HairLocale;
}
const english = presentation("en"), chinese = presentation("zh-Hans");
assert.equal(english.displayName({id:"guest_6183",displayName:"游客 6183"}),"Guest 6183");
assert.equal(chinese.displayName({id:"guest_6183",displayName:"Guest 6183"}),"游客 6183");
assert.equal(english.displayName({id:"guest_6183",displayName:"小林"}),"小林");
const sample = {mode:"mesh",unit:"m",points:{
  cheek_l:[.075,0,0],cheek_r:[-.075,0,0],jaw_l:[.064,-.060,.025],
  jaw_r:[-.064,-.060,-.025],bridge:[0,.028,.018],chin:[0,-.098,0],
  forehead_l:[.064,.064,.01],forehead_r:[-.064,.064,-.01],forehead_top:[0,.108,0]}};
const plain = core.analyze(sample,cuts);
assert.ok(plain.recommendations.every(c => !("head_profile" in c.breakdown)));
assert.deepEqual(plain, core.analyze({...sample,race:"unused",skinMode:7,hairColor:"rose"},cuts));
// Vary the measurements independently of preference and shape overrides.
function resized(width, length, jawWidth, foreheadWidth, depth) {
  return { ...sample, points: Object.fromEntries(Object.entries(sample.points).map(([id,[x,y,z]]) => {
    const factor = id.startsWith("jaw_") ? jawWidth : id.startsWith("forehead_") ? foreheadWidth : 1;
    return [id, [x * width * factor, y * length, z * depth]];
  }))};
}
const inputs = [sample, resized(1.08,.92,.79,.84,.55), resized(.94,1.12,1.12,1.14,1.18),
  resized(.98,1.07,.78,1.20,1.35), resized(1.04,.94,1.1,.86,.67)];
const fields="crown lift span fringe temple cheek ear jaw back nape edge texture asymmetry support".split(" ");
assert.equal(new Set(cuts.map(c=>fields.map(k=>c.silhouette[k]).join(","))).size,cuts.length);
for (const cut of cuts) {
  assert.deepEqual(Object.keys(cut.silhouette).sort(),fields.slice().sort(),cut.id);
  for (const x of Object.values(cut.silhouette)) assert.ok(Number.isInteger(x) && x>=0 && x<=10,cut.id);
}
// Hold everything else constant, including the original three traits.
function probe(input,field,x,prefs={}) {
  const silhouette=Object.fromEntries(fields.map(k=>[k,5]));
  silhouette[field]=x;
  return core.analyze({...input,...prefs},[{...cuts[0],silhouette}]).recommendations[0].breakdown;
}
for (const field of fields) {
  assert.ok(inputs.some(input=>{
    const prefs={density:"low",headProfile:"flat_back"};
    return JSON.stringify(probe(input,field,0,prefs))!==JSON.stringify(probe(input,field,10,prefs));
  }),field+" has no scoring effect");
}
assert.deepEqual(probe(sample,"back",0),probe(sample,"back",10));
assert.deepEqual(probe(sample,"support",0),probe(sample,"support",10));
const shortFace=resized(1,.82,1,1,1), longFace=resized(1,1.25,1,1,1);
assert.ok(probe(shortFace,"lift",9).top>probe(shortFace,"lift",1).top);
assert.ok(probe(longFace,"lift",9).top<probe(longFace,"lift",1).top);
assert.ok(probe(longFace,"ear",9).top>probe(longFace,"ear",1).top);
const diamondFace=resized(1,1,.8,.8,1), heartFace=resized(1,1,.8,1.15,1);
assert.ok(probe(diamondFace,"span",9).forehead>probe(diamondFace,"span",1).forehead);
assert.ok(probe(heartFace,"jaw",9).jaw>probe(heartFace,"jaw",1).jaw);

// Independently score each of the 56 silhouettes so a low-ranked cut cannot
// hide a missing contribution, an untranslated reason or a preference conflict.
const reading=mm=>({mm,samples:6,spreadMM:0});
const regionInput={templeLeft:reading(7),templeRight:reading(7),
                   cornerLeft:reading(18),cornerRight:reading(18)};
for (const side of ["Left","Right"]) {
  const regionInput={["temple"+side]:reading(7),["corner"+side]:reading(18)};
  const notes=english.report(core.analyze({...sample,regionInput},cuts)).tips;
  assert.equal(notes.length,2);
  assert.ok(notes.every(tip=>!han.test(tip) && tip.includes(side.toLowerCase())));
}
for (const cut of cuts) {
  const rank=(prefs={})=>core.analyze({...sample,regionInput,...prefs},[cut]);
  const measured=rank(), b=measured.recommendations[0].breakdown;
  const open=rank({fringe:"open"}).recommendations[0].breakdown;
  const short=rank({sides:"short"}).recommendations[0].breakdown;
  assert.equal(measured.recommendationVersion,5);
  assert.ok(b.temple_balance>=0 && b.temple_balance<=6);
  assert.ok(b.corner_balance>=0 && b.corner_balance<=5);
  assert.equal(b.temple_balance,open.temple_balance);
  assert.equal(b.corner_balance,short.corner_balance);
  assert.ok(Math.abs(short.temple_balance*2-b.temple_balance)<.016);
  assert.ok(Math.abs(open.corner_balance*2-b.corner_balance)<.016);
  assert.ok(!han.test(JSON.stringify(english.report(measured).recommendations)),cut.id);
}
console.log("Regional score caps, preference adjustments and English checked for "+cuts.length+" cuts.");

const reached = new Set();
let count = 0;
for (const input of inputs) for (const shapeOverride of ["round","oval","oblong","heart","diamond","square"]) {
  for (const length of ["short","medium","long"]) {
    for (const hairType of ["straight","wavy","curly","coily"]) {
      const matched = c => c.textures.includes(hairType) || c.textures.includes("all");
      const available = cuts.filter(c => c.length === length && matched(c));

      for (const headProfile of profiles) for (const fringe of ["open","partial","covered"]) {
        for (const sides of ["short","keep","soft"]) for (const care of ["any","low"]) {
          const density = ["low","medium","high"][count%3];
          const prefs = {shapeOverride, length, hairType, headProfile, fringe, sides, care, density};
          const payload = {...input,...prefs};
          const result = core.analyze(payload,cuts);
          const top = result.recommendations;
          const tier = c => (matched(c) ? 0 : 2) + (c.densities.includes(density) ? 0 : 1);
          const expected = cuts.filter(c=>c.length===length).map(tier).sort().slice(0,3);
          assert.deepEqual(top.map(c=>tier(byId.get(c.id))),expected);
          // Independently remove winners to recover the un-diversified runners-up.
          const remaining = cuts.filter(c=>c.id!==top[0].id);
          assert.equal(core.analyze(payload,remaining).recommendations[0].id,top[1].id);
          const third = core.analyze(payload,remaining.filter(c=>c.id!==top[1].id)).recommendations[0];
          assert.ok(Math.round((third.rawScore-top[2].rawScore)*100)<=200);
          if (third.id!==top[2].id) {
            assert.ok(expected[0]!==expected[2] || Math.round((top[0].rawScore-third.rawScore)*100)>50);
            assert.ok(top.slice(0,2).some(c=>c.family===third.family));
            assert.ok(top.slice(0,2).every(c=>c.family!==top[2].family));
          }
          const restored = english.report(result);
          assert.equal(top.length,3);
          assert.equal(new Set(top.map(c => c.id)).size,3);
          for (const [i,c] of top.entries()) {
            const source = byId.get(c.id);
            assert.equal(Math.round(c.rawScore*100),Math.round(Object.values(c.breakdown).reduce((a,b)=>a+b,0)*100));
            if (i) assert.ok(top[i-1].score-c.score >= (expected[i-1]===expected[i] ? 0 : 2.99));
            reached.add(c.id);
            assert.equal(source.length, length);
            const v=source.silhouette;
            const relief={flat_back:v.back, wide_sides:10-v.ear, high_crown:10-.7*v.crown-.3*v.lift}[headProfile];
            assert.equal(c.breakdown.head_profile, Number(((source.profiles.includes(headProfile)?5:0)+.4*relief).toFixed(2)));
            if (i < available.length) assert.ok(matched(source),c.id);
            const display = restored.recommendations[i];
            assert.equal(display.name, source.en.name);
            assert.equal(display.score, c.score);
            assert.ok(!han.test(JSON.stringify(display)), c.id + " translation");
            for (const s of c.reason.slice(source.description.length).split(/(?<=。)/).filter(Boolean)) {
              assert.ok(!han.test(english.text(s)), "Missing explanation: " + s);
              assert.ok(display.reason.includes(english.text(s)));
            }
          }
          assert.ok(restored.tips.every(t => !han.test(t)),JSON.stringify(restored.tips));
          assert.strictEqual(chinese.report(result),result);
          count++;
        }
      }
    }
  }
}
const misses = cuts.filter(c => !reached.has(c.id)).map(c => c.id);
console.log(count + " synthetic profiles, " + reached.size + "/" + cuts.length + " styles reached the top three.");
assert.deepEqual(misses,[]);
console.log("Both languages, textures, head profiles and palettes verified.");
