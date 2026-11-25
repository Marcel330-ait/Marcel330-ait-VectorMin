const test = require("node:test");
const assert = require("node:assert/strict");
const trace = require("../core/trace.js");

const colors = [[255, 255, 255], [0, 0, 0], [230, 30, 20], [20, 50, 220]];
function pixels(labels, palette = colors) {
  return Uint8ClampedArray.from(Array.from(labels).flatMap((label) => label < 0 ? [0, 0, 0, 0] : [...palette[label], 255]));
}

test("color denoise reassigns a speckle without punching a transparent hole", () => {
  const labels = Int16Array.from([0, 0, 0, 0, 2, 0, 0, 0, 0]);
  const result = trace.prepareAssignments(pixels(labels), 3, 3, labels, colors, { denoise: 2 });
  assert.deepEqual(Array.from(result), Array(9).fill(0));
  assert.equal(labels[4], 2, "the input labels stay reusable by another engine");
});

test("edge-protected and isolated transparent-background details survive denoise", () => {
  const labels = Int16Array.from([-1, -1, -1, -1, 2, -1, -1, -1, -1]);
  const result = trace.prepareAssignments(pixels(labels), 3, 3, labels, colors, { denoise: 80 });
  assert.equal(result[4], 2);
  const opaque = Int16Array.from([0, 0, 0, 0, 2, 0, 0, 0, 0]);
  const protectedMask = new Uint8Array(9); protectedMask[4] = 1;
  assert.equal(trace.prepareAssignments(pixels(opaque), 3, 3, opaque, colors, { denoise: 80, edgeMask: protectedMask })[4], 2);
});

test("background removal preserves enclosed details of the same palette color", () => {
  const labels = Int16Array.from([
    0, 0, 0, 0, 0,
    0, 1, 1, 1, 0,
    0, 1, 0, 1, 0,
    0, 1, 1, 1, 0,
    0, 0, 0, 0, 0,
  ]);
  const result = trace.prepareAssignments(pixels(labels), 5, 5, labels, colors, { removeBackground: true });
  assert.equal(result[0], -1);
  assert.equal(result[12], 0, "enclosed white eye/lettering must stay white");
  assert.equal(result[6], 1);
});

test("background removal never infers an ink stroke against an already transparent border", () => {
  const labels = Int16Array.from([-1, -1, -1, -1, 1, -1, -1, 1, -1]);
  const result = trace.prepareAssignments(pixels(labels), 3, 3, labels, colors, { removeBackground: true });
  assert.deepEqual(result, labels);
});

test("background removal requires a strict majority of unique boundary pixels", () => {
  // No color covers more than half the perimeter, so a multicolor picture
  // retains its edge details instead of deleting a guessed foreground color.
  const labels = Int16Array.from([0, 1, 2, 0, 0, 2, 0, 1, 2]);
  assert.deepEqual(trace.prepareAssignments(pixels(labels), 3, 3, labels, colors, { removeBackground: true }), labels);
  const skinny = Int16Array.from([0, 1, 1, 0]);
  assert.deepEqual(trace.prepareAssignments(pixels(skinny), 1, 4, skinny, colors, { removeBackground: true }), skinny,
    "a one-pixel-wide boundary must count each source pixel once");
});

test("diagonally touching pixels remain two separate closed contours", () => {
  const result = trace.collectContours(Int16Array.from([0, -1, -1, 0]), 2, 2, 1)[0];
  assert.equal(result.length, 2);
  assert.deepEqual(result.map((contour) => contour.length), [4, 4]);
});

test("a real transparent hole remains an inner contour", () => {
  const contours = trace.collectContours(Int16Array.from([0, 0, 0, 0, -1, 0, 0, 0, 0]), 3, 3, 1)[0];
  assert.equal(contours.length, 2);
  const labels = Int16Array.from([0, 0, 0, 0, -1, 0, 0, 0, 0]);
  const result = trace.trace(pixels(labels), 3, 3, { smoothness: 3, curves: true }, colors, labels);
  assert.match(result.svg, /clip-rule="evenodd"/);
  assert.match(result.svg, /data-vector-role="coverage"/);
  assert.doesNotMatch(result.svg, /<image|NaN|Infinity/);
});

test("random region topology exactly covers every source pixel, including diagonal contacts", () => {
  let seed = 19;
  const random = () => ((seed = (1664525 * seed + 1013904223) >>> 0) / 4294967296);
  const inside = (point, contours) => {
    let fill = false;
    for (const contour of contours) for (let i = 0, j = contour.length - 1; i < contour.length; j = i++) {
      const a = contour[i]; const b = contour[j];
      if ((a[1] > point[1]) !== (b[1] > point[1]) &&
          point[0] < (b[0] - a[0]) * (point[1] - a[1]) / (b[1] - a[1]) + a[0]) fill = !fill;
    }
    return fill;
  };
  for (let sample = 0; sample < 80; sample++) {
    const width = 2 + Math.floor(random() * 7);
    const height = 2 + Math.floor(random() * 7);
    const labels = Int16Array.from({ length: width * height }, () => Math.floor(random() * 4) - 1);
    const contours = trace.collectContours(labels, width, height, 3);
    for (let i = 0; i < labels.length; i++) for (let label = 0; label < 3; label++) {
      assert.equal(inside([i % width + 0.5, Math.floor(i / width) + 0.5], contours[label]), labels[i] === label,
        `sample ${sample}, pixel ${i}, palette label ${label}`);
    }
  }
});

test("all simplifiers preserve tiny and skinny images with finite closed SVG paths", () => {
  for (const [width, height] of [[1, 1], [1, 7], [8, 1], [3, 3]]) {
    const labels = new Int16Array(width * height);
    for (const simplifier of ["none", "rdp", "radial", "visvalingam"]) {
      const result = trace.trace(pixels(labels), width, height, { simplifier, smoothness: 3, curves: true }, colors, labels);
      assert.match(result.svg, /<svg/);
      assert.match(result.svg, /Z/);
      assert.doesNotMatch(result.svg, /NaN|Infinity|undefined/);
      assert.ok(result.paths > 0);
    }
  }
});

test("color tracing retains all palette choices including indices above 32", () => {
  const palette = Array.from({ length: 64 }, (_, i) => [i * 4, 255 - i * 4, (i * 13) % 256]);
  const labels = Int16Array.from({ length: 64 }, (_, i) => i);
  const result = trace.trace(pixels(labels, palette), 8, 8, { mode: "logo", denoise: 0, smoothness: 0 }, palette, labels);
  assert.equal(result.paths, 64);
  assert.equal((result.svg.match(/<path /g) || []).length, 64);
});

test("all built-in edge detectors handle transparent and uniform inputs", () => {
  for (const method of ["none", "sobel", "canny", "prewitt", "scharr"]) {
    assert.deepEqual(Array.from(trace.createEdgeMask(new Uint8ClampedArray(4), 1, 1, method)), [0]);
    const uniform = pixels(new Int16Array(25));
    assert.ok(trace.createEdgeMask(uniform, 5, 5, method).every((value) => value === 0));
    const labels = Int16Array.from({ length: 25 }, (_, i) => i % 5 < 2 ? 0 : 1);
    const edges = trace.createEdgeMask(pixels(labels), 5, 5, method);
    if (method !== "none") assert.ok(edges.some((value) => value === 1));
    assert.ok(edges.every((value) => value === 0 || value === 1));
  }
});

test("monochrome preserves white paper by default and removes it only on request", () => {
  assert.equal(trace.trace(Uint8ClampedArray.from([0, 0, 0, 255]), 1, 1, { mode: "mono" }).paths, 1);
  const white = Uint8ClampedArray.from([255, 255, 255, 255]);
  const kept = trace.trace(white, 1, 1, { mode: "mono" });
  assert.equal(kept.paths, 1);
  assert.match(kept.svg, /fill="#ffffff"/);
  assert.equal(trace.trace(white, 1, 1, { mode: "mono", removeBackground: true }).paths, 0);
  assert.equal(trace.trace(new Uint8ClampedArray(4), 1, 1, { mode: "mono" }).paths, 0);
});

test("monochrome paper and denoise honor the source alpha mask", () => {
  const source = Uint8ClampedArray.from([
    0, 0, 0, 0, 255, 255, 255, 255, 255, 255, 255, 255,
    255, 255, 255, 255, 0, 0, 0, 255, 255, 255, 255, 255,
    255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 18,
  ]);
  const kept = trace.monochromeLabels(source, 3, 3, { denoise: 2, removeBackground: false });
  assert.deepEqual(Array.from(kept), [-1, 1, 1, 1, 1, 1, 1, 1, -1]);
  const removed = trace.monochromeLabels(source, 3, 3, { denoise: 2, removeBackground: true });
  assert.ok(removed.every((label) => label === -1));
});

test("custom simplifier receives a closed contour without repeated endpoint", () => {
  let calls = 0;
  const labels = new Int16Array(4);
  trace.trace(pixels(labels), 2, 2, { smoothness: 1, simplify(points, epsilon) {
    calls++; assert.equal(epsilon, 1); assert.notDeepEqual(points[0], points.at(-1)); return points;
  } }, colors, labels);
  assert.equal(calls, 1);
  assert.throws(() => trace.trace(pixels(labels), 2, 2, { simplify: () => [] }, colors, labels), /invalid closed contour/);
});

test("iterative simplification accepts long contours without stack overflow", () => {
  const points = [];
  for (let x = 0; x < 3000; x++) points.push([x, x % 2]);
  points.push([3000, 20], [0, 20]);
  for (const method of ["rdp", "radial", "visvalingam"]) {
    const result = trace.simplifyClosed(points, 1.1, method);
    assert.ok(result.length >= 3);
    assert.ok(result.flat().every(Number.isFinite));
  }
});
