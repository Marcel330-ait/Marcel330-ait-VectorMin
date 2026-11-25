"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const ImageTracer = require("../vendor/imagetracer_v1.2.6.js");

function fixedOptions(palette) {
  return {
    pal: palette.map((color) => ({ ...color })),
    numberofcolors: palette.length,
    colorquantcycles: 1,
    colorsampling: 0,
    mincolorratio: 0,
    blurradius: 0,
    pathomit: 0,
    strokewidth: 0,
    roundcoords: 2,
    viewbox: true,
  };
}

test("ImageTracerJS loads locally and preserves a 64-color custom palette", () => {
  assert.equal(ImageTracer.versionnumber, "1.2.6");
  const palette = Array.from({ length: 64 }, (_, index) => ({
    r: (index % 4) * 85,
    g: (Math.floor(index / 4) % 4) * 85,
    b: Math.floor(index / 16) * 85,
    a: 255,
  }));
  const pixels = new Uint8ClampedArray(16 * 16 * 4);
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) {
      const color = palette[Math.floor(y / 2) * 8 + Math.floor(x / 2)];
      pixels.set([color.r, color.g, color.b, color.a], (y * 16 + x) * 4);
    }
  }
  const options = fixedOptions(palette);
  const traced = ImageTracer.imagedataToTracedata({ width: 16, height: 16, data: pixels }, options);
  assert.deepEqual(traced.palette, palette);
  assert.deepEqual(options.pal, palette, "one assignment cycle must not alter palette colors");
  const svg = ImageTracer.getsvgstring(traced, options);
  assert.match(svg, /viewBox="0 0 16 16"/);
  const fills = new Set(svg.match(/fill="rgb\(\d+,\d+,\d+\)"/g));
  assert.equal(fills.size, 64);
  assert.doesNotMatch(svg, /stroke-width="[1-9]/);
});

test("canonical transparent pixels stay on the transparent palette layer", () => {
  const palette = [{ r: 0, g: 0, b: 0, a: 0 }, { r: 255, g: 255, b: 255, a: 255 }];
  const pixels = new Uint8ClampedArray(4 * 4 * 4);
  for (const index of [5, 6, 9, 10]) pixels.set([255, 255, 255, 255], index * 4);
  const options = fixedOptions(palette);
  const indexed = ImageTracer.colorquantization({ width: 4, height: 4, data: pixels }, options);
  assert.equal(indexed.array[1][1], 0);
  assert.equal(indexed.array[2][2], 1);
  const svg = ImageTracer.imagedataToSVG({ width: 4, height: 4, data: pixels }, options);
  assert.match(svg, /opacity="0"/);
  assert.match(svg, /fill="rgb\(255,255,255\)"[^>]*opacity="1"/);
  assert.doesNotMatch(svg, /NaN|undefined|Infinity/);
});
