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
assert.equal(byId.size, 44);
const home = fs.readFileSync(path.join(__dirname, "App/HomeMotion.swift"), "utf8");
const portraits = JSON.parse(home.match(/static let portraits = (\[[\s\S]*?\n    \])/)[1]);
assert.equal(portraits.length, 12);
assert.equal(new Set(portraits).size, 12);
assert.deepEqual(new Set(portraits.map(id => byId.get(id).collection)), new Set(["classic", "us", "world"]));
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
const reached = new Set();
let count = 0;
for (const input of inputs) for (const shapeOverride of ["round","oval","oblong","heart","diamond","square"]) {
  for (const length of ["short","medium","long"]) {
    for (const hairType of ["straight","wavy","curly","coily"]) {
      const matched = c => c.textures.includes(hairType) || c.textures.includes("all");
      const available = cuts.filter(c => c.length === length && matched(c));
      const families = new Set(available.map(c => c.family));
      for (const headProfile of profiles) for (const fringe of ["open","partial","covered"]) {
        for (const sides of ["short","keep","soft"]) for (const care of ["any","low"]) {
          const prefs = {shapeOverride, length, hairType, headProfile, fringe, sides, care};
          const result = core.analyze({...input,...prefs,density:["low","medium","high"][count%3]},cuts);
          const top = result.recommendations;
          const restored = english.report(result);
          assert.equal(top.length,3);
          assert.equal(new Set(top.map(c => c.id)).size,3);
          assert.equal(new Set(top.filter(c=>matched(byId.get(c.id))).map(c=>c.family)).size,
            Math.min(families.size,3));
          for (const [i,c] of top.entries()) {
            const source = byId.get(c.id);
            reached.add(c.id);
            assert.equal(source.length, length);
            assert.equal(c.breakdown.head_profile, source.profiles.includes(headProfile)?9:0);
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
console.log(count + " synthetic profiles, " + reached.size + "/44 styles reached the top three.");
assert.deepEqual(misses,[]);
console.log("All 16 new and 28 classic styles reached the top three. Both languages, textures, head profiles and palettes verified.");
