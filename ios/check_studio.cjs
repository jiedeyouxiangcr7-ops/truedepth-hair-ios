"use strict";

// Standalone, offline verification of the iPhone gallery and fitting-room presentation.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const hair = require("./hair3d.js");
const cuts = require("../hairstyles.json");
const app = path.join(__dirname, "App");
const images = path.join(app, "Assets.xcassets");
const load = file => fs.readFileSync(file, "utf8");

function checkImages(group) {
  const folder = path.join(images, group);
  const catalog = JSON.parse(load(path.join(folder, "Contents.json")));
  for (const item of catalog.images) {
    const bytes = fs.readFileSync(path.join(folder, item.filename));
    assert.equal(bytes.toString("ascii", 1, 4), "PNG");
    const width = bytes.readUInt32BE(16), height = bytes.readUInt32BE(20);
    if (item.size) {
      assert.equal(item.size, width + "x" + height, item.filename);
      assert.equal(bytes[25], 2, "App icon must be opaque RGB");
    } else {
      assert.ok(width >= 900 && height >= 1000, item.filename);
    }
  }
  return catalog.images;
}

const book = load(path.join(app, "Lookbook.swift"));
const slots = book.match(/static let sheets = (\[[\s\S]*?\n    \])/);
assert.ok(slots, "No gallery art mapping");
const sheets = JSON.parse(slots[1]);
assert.deepEqual(sheets.flat().sort(), cuts.map(item => item.id).sort());
assert.equal(new Set(cuts.map(item => item.id)).size, cuts.length);
sheets.forEach((row, index) => {
  assert.equal(row.length, 4);
  checkImages("Look" + (index + 1) + ".imageset");
});
for (const name of ["Contour", "Optics"]) {
  const variants = checkImages(name + ".imageset");
  assert.ok(variants.some(item => !item.appearances));
  assert.ok(variants.some(item => item.appearances?.some(a => a.value === "dark")));
}
const icon = load(path.join(__dirname, "Target.xcconfig"))
  .match(/^ASSETCATALOG_COMPILER_APPICON_NAME = (\S+)/m)[1];
checkImages(icon + ".appiconset");

function verifyScene(style, showHair) {
  const base = hair.buildScene({style, showHair});
  const room = hair.buildScene({style, showHair, studioPortrait: true});
  assert.deepEqual(room.parts, base.parts, "Presentation changed export geometry for " + style.id);
  assert.ok(room.positions.length > base.positions.length);
  assert.equal(room.stats.vertices * 3, room.positions.length);
  assert.equal(room.stats.faces * 3, room.indices.length);
  for (const key of ["positions", "normals", "uvs", "tangents", "attribs", "indices"]) {
    const values = room[key];
    assert.ok(values.every(Number.isFinite), style.id + " " + key);
    assert.deepEqual(values.subarray(0, base[key].length), base[key]);
  }
  assert.ok(room.indices.every(i => i < room.stats.vertices), style.id);
}

for (const cut of cuts) {
  for (const key of ["id", "name", "description", "length", "maintenance"]) {
    assert.equal(typeof cut[key], "string", cut.id + " " + key);
  }
  for (const key of ["front", "top", "sides", "back", "styling"]) {
    assert.equal(typeof cut.brief[key], "string", cut.id + " " + key);
  }
  verifyScene(cut, true);
}
verifyScene(cuts[0], false);
console.log("Verified " + cuts.length + " looks, portrait assets, bare head and unchanged AR/export parts.");
