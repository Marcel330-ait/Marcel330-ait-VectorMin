"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { sharpen } = require("../core/filters.js");

const METHODS = ["unsharp", "laplacian"];

function rgba(values, alpha = 255) {
  return new Uint8ClampedArray(values.flatMap((value) => [value, value, value, alpha]));
}

test("disabled sharpening returns an independent unchanged buffer", () => {
  const pixels = rgba([20, 80, 160]);
  const result = sharpen(pixels, 3, 1);
  assert.deepEqual(result, pixels);
  assert.notEqual(result, pixels);
  result[0] = 255;
  assert.equal(pixels[0], 20);
  for (const method of METHODS) assert.deepEqual(sharpen(pixels, 3, 1, method, 0), pixels);
});

test("constant visible colors stay constant across alpha and image borders", () => {
  const pixels = new Uint8ClampedArray([
    83, 127, 201, 1, 83, 127, 201, 64,
    83, 127, 201, 128, 83, 127, 201, 255,
  ]);
  for (const method of METHODS) assert.deepEqual(sharpen(pixels, 2, 2, method, 2), pixels);
});

test("transparent hidden RGB cannot produce a color fringe", () => {
  const pixels = new Uint8ClampedArray([
    255, 0, 255, 0, 92, 131, 187, 255, 0, 255, 0, 0,
  ]);
  for (const method of METHODS) {
    assert.deepEqual(sharpen(pixels, 3, 1, method, 2), pixels);
  }
});

test("alpha and fully transparent pixels remain byte-for-byte unchanged", () => {
  const pixels = new Uint8ClampedArray([
    10, 100, 30, 255, 100, 30, 180, 128, 200, 200, 10, 0,
    90, 40, 20, 64, 70, 180, 90, 1, 150, 10, 30, 255,
  ]);
  const original = new Uint8ClampedArray(pixels);
  for (const method of METHODS) {
    const result = sharpen(pixels, 3, 2, method, 1.5);
    for (let offset = 0; offset < pixels.length; offset += 4) {
      assert.equal(result[offset + 3], pixels[offset + 3]);
      if (pixels[offset + 3] === 0) {
        assert.deepEqual(result.slice(offset, offset + 4), pixels.slice(offset, offset + 4));
      }
    }
  }
  assert.deepEqual(pixels, original);
});

test("both filters measurably sharpen a soft edge while clamping RGB", () => {
  const pixels = rgba([40, 40, 100, 180, 180]);
  for (const method of METHODS) {
    const result = sharpen(pixels, 5, 1, method, 1);
    assert.ok(result[4] < pixels[4], `${method}: dark side becomes darker`);
    assert.ok(result[12] > pixels[12], `${method}: light side becomes lighter`);
    const extreme = sharpen(rgba([0, 255, 0]), 3, 1, method, 2);
    assert.equal(extreme[4], 255);
    assert.equal(extreme[0], 0);
  }
});

test("Gaussian unsharp and four-neighbor Laplacian are distinct filters", () => {
  const pixels = rgba([20, 100, 20, 100, 100, 100, 20, 100, 20]);
  const unsharp = sharpen(pixels, 3, 3, "unsharp", 1);
  const laplacian = sharpen(pixels, 3, 3, "laplacian", 1);
  assert.ok(unsharp[16] > 100, "Gaussian blur includes diagonal neighbors");
  assert.equal(laplacian[16], 100, "Laplacian only considers cardinal neighbors");
  assert.notDeepEqual(unsharp, laplacian);
});

test("amount is bounded and invalid numeric amounts disable sharpening", () => {
  const pixels = rgba([70, 80, 110]);
  for (const method of METHODS) {
    assert.deepEqual(sharpen(pixels, 3, 1, method, 1000), sharpen(pixels, 3, 1, method, 2));
    assert.deepEqual(sharpen(pixels, 3, 1, method, Infinity), sharpen(pixels, 3, 1, method, 2));
    for (const amount of [-5, NaN, "invalid"]) {
      assert.deepEqual(sharpen(pixels, 3, 1, method, amount), pixels);
    }
  }
});

test("empty, one-pixel, and one-dimensional images are supported", () => {
  for (const method of METHODS) {
    assert.deepEqual(sharpen(new Uint8ClampedArray(), 0, 0, method, 1), new Uint8ClampedArray());
    assert.deepEqual(sharpen(rgba([113], 42), 1, 1, method, 2), rgba([113], 42));
    for (const [width, height] of [[1, 3], [3, 1]]) {
      const result = sharpen(rgba([20, 80, 120]), width, height, method, 1);
      assert.equal(result.length, 12);
      assert.ok(result[0] < 20);
    }
  }
});

test("malformed image dimensions and unknown filters fail clearly", () => {
  assert.throws(() => sharpen(rgba([1]), 2, 1), /length/);
  assert.throws(() => sharpen(rgba([1]), 1.5, 1), /dimensions/);
  assert.throws(() => sharpen(rgba([1]), 1, 1, "unknown", 1), /Unknown/);
});
