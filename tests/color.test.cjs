const test = require("node:test");
const assert = require("node:assert/strict");
const color = require("../core/color.js");

function rgba(colors) {
  return Uint8ClampedArray.from(colors.flatMap((entry) => [...entry.slice(0, 3), entry[3] ?? 255]));
}

const swatches = Array.from({ length: 64 }, (_, i) => [
  ((i >> 4) & 3) * 85,
  ((i >> 2) & 3) * 85,
  (i & 3) * 85,
]);

for (const method of color.methods) {
  test(`${method}: all 64 flat colors are retained exactly, including rare colors`, () => {
    const input = [...Array.from({ length: 100 }, () => swatches[0]), ...swatches];
    const pixels = rgba(input);
    const palette = color.quantize(pixels, input.length, 1, 64, method);
    assert.equal(palette.length, 64);
    assert.deepEqual(new Set(palette.map(String)), new Set(swatches.map(String)));
    const assignments = color.assign(pixels, palette);
    input.forEach((rgb, index) => assert.deepEqual(palette[assignments[index]], rgb));
  });

  test(`${method}: reducing a gradient is deterministic, finite, and bounded`, () => {
    const gradient = Array.from({ length: 512 }, (_, i) => [i % 256, (i * 13) % 256, (i * 37) % 256]);
    const pixels = rgba(gradient);
    const palette = color.quantize(pixels, gradient.length, 1, 8, method);
    assert.ok(palette.length > 0 && palette.length <= 8);
    for (const entry of palette) {
      assert.equal(entry.length, 3);
      assert.ok(entry.every((value) => Number.isInteger(value) && value >= 0 && value <= 255));
    }
    assert.deepEqual(color.quantize(pixels, gradient.length, 1, 8, method), palette);
    for (const index of color.assign(pixels, palette)) assert.ok(index >= 0 && index < palette.length);
  });

  test(`${method}: invisible RGB does not influence the palette`, () => {
    const pixels = rgba([[255, 0, 0, 0], [0, 255, 0, 18], [0, 0, 255, 255]]);
    assert.deepEqual(color.quantize(pixels, 3, 1, 8, method), [[0, 0, 255]]);
    assert.deepEqual([...color.assign(pixels, [[0, 0, 255]])], [-1, -1, 0]);
    assert.deepEqual(color.quantize(rgba([[255, 0, 0, 0]]), 1, 1, 64, method), [[0, 0, 0]]);
    assert.deepEqual(color.quantize(rgba([[2, 3, 4]]), 1, 1, 64, method), [[2, 3, 4]]);
  });
}

test("nearest assignment retains saturated red, green, blue, black, and white", () => {
  const palette = [[0, 0, 0], [255, 255, 255], [255, 0, 0], [0, 255, 0], [0, 0, 255]];
  const pixels = rgba([[1, 1, 1], [254, 254, 254], [250, 3, 1], [3, 250, 1], [1, 3, 250]]);
  assert.deepEqual([...color.assign(pixels, palette)], [0, 1, 2, 3, 4]);
  assert.equal(color.colorDistance([255, 0, 0], [255, 0, 0]), 0);
  assert.ok(color.colorDistance([255, 0, 0], [254, 1, 0]) < color.colorDistance([255, 0, 0], [0, 255, 255]));
});

test("empty palette leaves every assignment transparent", () => {
  assert.deepEqual([...color.assign(rgba([[255, 0, 0]]), [])], [-1]);
});

test("palette size and image validation reject invalid requests", () => {
  const pixels = rgba([[255, 0, 0]]);
  assert.throws(() => color.quantize(pixels, 2, 1, 8), /complete RGBA/);
  assert.throws(() => color.quantize(pixels, 1, 1, Infinity), /finite/);
  assert.throws(() => color.quantize(pixels, 1, 1, 8, "imaginary"), /Unknown/);
});

test("every algorithm respects non-power-of-two palette limits on a full RGB histogram", () => {
  const pixels = new Uint8ClampedArray(4096 * 4);
  for (let i = 0; i < 4096; i++) {
    pixels[i * 4] = ((i >> 8) & 15) * 17;
    pixels[i * 4 + 1] = ((i >> 4) & 15) * 17;
    pixels[i * 4 + 2] = (i & 15) * 17;
    pixels[i * 4 + 3] = 255;
  }
  for (const method of color.methods) {
    for (const count of [1, 3, 7, 24, 42, 52, 64]) {
      const palette = color.quantize(pixels, 64, 64, count, method);
      assert.ok(palette.length >= 1 && palette.length <= count, `${method}: ${palette.length} > ${count}`);
    }
  }
});
