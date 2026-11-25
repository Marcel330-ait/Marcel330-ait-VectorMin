const test = require("node:test");
const assert = require("node:assert/strict");

globalThis.ImageTracer = require("../vendor/imagetracer_v1.2.6.js");
const color = require("../core/color.js");
const trace = require("../core/trace.js");
require("../core/filters.js");
const plugins = require("../core/plugins.js");
const pipeline = require("../core/pipeline.js");

test.beforeEach(() => plugins.clear());

function imageFromLabels(labels, width, palette) {
  return {
    width,
    height: labels.length / width,
    pixels: Uint8ClampedArray.from(labels.flatMap((label) => label < 0
      ? [255, 0, 255, 0] : [...palette[label], 255])),
  };
}

function process(image, settings = {}) {
  return pipeline.process({ ...image, settings: {
    denoise: 0, smoothness: 0, curves: false, removeBackground: false, ...settings,
  } });
}

function visibleFills(svg) {
  const colors = new Set();
  for (const path of svg.match(/<path\b[^>]*>/g) || []) {
    if (/\bopacity="0(?:\.0+)?"/.test(path)) continue;
    const fill = /\bfill="([^"]+)"/.exec(path)?.[1];
    if (!fill || fill === "none") continue;
    if (fill.startsWith("#")) colors.add(fill.toLowerCase());
    else if (fill.startsWith("rgb(")) {
      const channels = fill.match(/\d+/g).map(Number);
      colors.add("#" + channels.map((value) => value.toString(16).padStart(2, "0")).join(""));
    }
  }
  return colors;
}

function rgbHex(rgb) {
  return "#" + rgb.map((value) => value.toString(16).padStart(2, "0")).join("");
}

const swatches = Array.from({ length: 64 }, (_, i) => [
  ((i >> 4) & 3) * 85, ((i >> 2) & 3) * 85, (i & 3) * 85,
]);
const swatchImage = imageFromLabels(Array.from({ length: 256 }, (_, i) =>
  Math.floor(Math.floor(i / 16) / 2) * 8 + Math.floor((i % 16) / 2)), 16, swatches);

for (const engine of ["native", "imagetracer"]) {
  test(`${engine}: complete pipeline keeps every one of 64 input colors`, () => {
    const result = process(swatchImage, { colors: 64, engine });
    assert.equal(result.colors, 64);
    assert.ok(result.paths >= 64);
    assert.deepEqual(visibleFills(result.svg), new Set(swatches.map(rgbHex)));
    assert.match(result.svg, /viewBox="0 0 16 16"/);
    assert.doesNotMatch(result.svg, /NaN|Infinity|undefined|<image\b/);
  });

  test(`${engine}: invisible RGB never becomes an opaque tracing color`, () => {
    const image = imageFromLabels([
      -1, -1, -1, -1, -1,
      -1, 0, 0, 0, -1,
      -1, 0, 1, 0, -1,
      -1, 0, 0, 0, -1,
      -1, -1, -1, -1, -1,
    ], 5, [[255, 0, 0], [0, 0, 255]]);
    const result = process(image, { colors: 64, engine });
    assert.equal(result.colors, 2);
    assert.deepEqual(visibleFills(result.svg), new Set(["#ff0000", "#0000ff"]));
    const palette = color.quantize(image.pixels, image.width, image.height, 64);
    const labels = trace.prepareAssignments(image.pixels, image.width, image.height,
      color.assign(image.pixels, palette), palette, { denoise: 80 });
    assert.equal(labels[0], -1);
    assert.ok(labels[6] >= 0, "an opaque foreground must remain opaque");
  });

  test(`${engine}: removing border white preserves an enclosed white detail`, () => {
    const image = imageFromLabels([
      0, 0, 0, 0, 0,
      0, 1, 1, 1, 0,
      0, 1, 0, 1, 0,
      0, 1, 1, 1, 0,
      0, 0, 0, 0, 0,
    ], 5, [[255, 255, 255], [0, 0, 0]]);
    const result = process(image, { engine, removeBackground: true });
    assert.deepEqual(visibleFills(result.svg), new Set(["#ffffff", "#000000"]));
    const palette = color.quantize(image.pixels, 5, 5, 16);
    const prepared = trace.prepareAssignments(image.pixels, 5, 5,
      color.assign(image.pixels, palette), palette, { removeBackground: true });
    assert.equal(prepared[0], -1);
    assert.deepEqual(palette[prepared[12]], [255, 255, 255]);
  });

  test(`${engine}: denoise replaces a color island instead of making a transparent hole`, () => {
    const image = imageFromLabels([0, 0, 0, 0, 1, 0, 0, 0, 0], 3,
      [[255, 255, 255], [255, 0, 0]]);
    const result = process(image, { engine, denoise: 2 });
    assert.deepEqual(visibleFills(result.svg), new Set(["#ffffff"]));
    const palette = color.quantize(image.pixels, 3, 3, 16);
    const prepared = trace.prepareAssignments(image.pixels, 3, 3,
      color.assign(image.pixels, palette), palette, { denoise: 2 });
    assert.ok(prepared.every((label) => label >= 0), "all nine opaque pixels retain coverage");
  });

  test(`${engine}: a completely transparent source produces no visible filled paths`, () => {
    const result = process(imageFromLabels(Array(16).fill(-1), 4, []), { engine });
    assert.deepEqual(visibleFills(result.svg), new Set());
    assert.match(result.svg, /<svg\b/);
    assert.doesNotMatch(result.svg, /NaN|Infinity|undefined/);
  });
}

function linearContours(data) {
  return (data.match(/M[^Z]+Z/g) || []).map((contour) =>
    Array.from(contour.matchAll(/[ML](-?[\d.]+)\s+(-?[\d.]+)/g), (match) =>
      [Number(match[1]), Number(match[2])]));
}

function pointInContours(point, contours) {
  let filled = false;
  for (const contour of contours) for (let i = 0, j = contour.length - 1; i < contour.length; j = i++) {
    const a = contour[i]; const b = contour[j];
    if ((a[1] > point[1]) !== (b[1] > point[1]) &&
        point[0] < (b[0] - a[0]) * (point[1] - a[1]) / (b[1] - a[1]) + a[0]) filled = !filled;
  }
  return filled;
}

test("imagetracer: a single opaque pixel has exact full-square coverage under fitted geometry", () => {
  const result = process(imageFromLabels([0], 1, [[255, 0, 0]]), {
    engine: "imagetracer", smoothness: 3, curves: true,
  });
  const coverage = /<g data-vector-role="tracing">([\s\S]*?)<\/g>/.exec(result.svg)?.[1];
  assert.ok(coverage, "a fitted 1x1 path must not be the sole source of pixel coverage");
  const path = /<path\b[^>]*\bfill="#ff0000"[^>]*\bd="([^"]+)"/.exec(coverage);
  assert.ok(path, "the exact coverage retains the source color");
  const contours = linearContours(path[1]);
  assert.equal(contours.length, 1);
  assert.deepEqual(new Set(contours[0].map((point) => point.join(","))),
    new Set(["0,0", "1,0", "1,1", "0,1"]));
  for (const point of [[0.05, 0.05], [0.95, 0.05], [0.95, 0.95], [0.05, 0.95]]) {
    assert.ok(pointInContours(point, contours), `the opaque corner near ${point} stays covered`);
  }
});

test("imagetracer: fitted curves are clipped to an exact even-odd transparent-hole mask", () => {
  const result = process(imageFromLabels([0, 0, 0, 0, -1, 0, 0, 0, 0], 3, [[255, 0, 0]]), {
    engine: "imagetracer", smoothness: 3, curves: true,
  });
  const clip = /<clipPath\b[^>]*\bid="([^"]+)"><path\b[^>]*\bclip-rule="evenodd"[^>]*\bd="([^"]*)"/.exec(result.svg);
  assert.ok(clip, "curve fitting must use the original opaque footprint as a clip");
  assert.ok(result.svg.includes(`<g clip-path="url(#${clip[1]})">`), "the fitted paths use that clip");
  const contours = linearContours(clip[2]);
  assert.equal(contours.length, 2, "both the outer silhouette and inner transparent hole are represented");
  for (let y = 0; y < 3; y++) for (let x = 0; x < 3; x++) {
    assert.equal(pointInContours([x + 0.5, y + 0.5], contours), x !== 1 || y !== 1,
      `clip coverage at source pixel ${x},${y}`);
  }
  assert.equal(pointInContours([-0.1, 1.5], contours), false);
  assert.equal(pointInContours([3.1, 1.5], contours), false);
});

test("imagetracer: exact coverage adds no visible body for an all-transparent source", () => {
  const result = process(imageFromLabels(Array(9).fill(-1), 3, []), {
    engine: "imagetracer", smoothness: 3, curves: true,
  });
  assert.deepEqual(visibleFills(result.svg), new Set());
  const coverage = /<g data-vector-role="tracing">([\s\S]*?)<\/g>/.exec(result.svg)?.[1];
  assert.equal(coverage, "", "the coverage body contains no opaque fallback rectangle");
  const clip = /<clipPath\b[^>]*><path\b[^>]*\bd="([^"]*)"/.exec(result.svg);
  assert.ok(clip);
  assert.equal(clip[1], "", "no fitted path can paint outside the empty opaque footprint");
});

test("logo mode honors the selected 64-color palette without a hidden cap or saturation boost", () => {
  const result = process(swatchImage, { mode: "logo", colors: 64 });
  assert.equal(result.colors, 64);
  assert.deepEqual(visibleFills(result.svg), new Set(swatches.map(rgbHex)));
});

let pluginSequence = 0;
function add(kind, run) {
  const id = `integration-${++pluginSequence}`;
  plugins.register({ kind, id, label: `Integration ${kind}`, run });
  return `plugin:${id}`;
}

test("a quantizer add-on supplies the palette used by the renderer", () => {
  const input = imageFromLabels([0, 1, 0, 1], 2, [[255, 0, 0], [0, 0, 255]]);
  let calls = 0;
  const quantizer = add("quantizer", ({ pixels, width, height, colors }) => {
    calls++;
    assert.ok(pixels instanceof Uint8ClampedArray);
    assert.equal(width, 2); assert.equal(height, 2); assert.equal(colors, 8);
    return [[255, 0, 0], [0, 0, 255]];
  });
  const result = process(input, { quantizer, colors: 8 });
  assert.equal(calls, 1);
  assert.deepEqual(visibleFills(result.svg), new Set(["#ff0000", "#0000ff"]));
});

test("a sharpening add-on transforms a copy before quantization", () => {
  const input = imageFromLabels([0, 0, 0, 0], 2, [[0, 0, 255]]);
  const original = input.pixels.slice();
  let calls = 0;
  const sharpen = add("sharpen", ({ pixels, width, height, amount }) => {
    calls++;
    assert.equal(width, 2); assert.equal(height, 2); assert.equal(amount, 0.8);
    for (let i = 0; i < pixels.length; i += 4) pixels.set([255, 0, 0, 255], i);
    return pixels;
  });
  const result = process(input, { sharpen, sharpenAmount: 0.8 });
  assert.equal(calls, 1);
  assert.deepEqual(input.pixels, original);
  assert.deepEqual(visibleFills(result.svg), new Set(["#ff0000"]));
});

test("a tracer add-on receives palette, labels, and reusable tracing helpers", () => {
  const input = imageFromLabels([0, 1, 0, 1], 2, [[255, 0, 0], [0, 0, 255]]);
  let calls = 0;
  const engine = add("tracer", ({ pixels, width, height, settings, palette, assignments, helpers }) => {
    calls++;
    assert.equal(palette.length, 2);
    assert.ok(assignments instanceof Int16Array);
    assert.equal(typeof helpers.prepareAssignments, "function");
    return helpers.trace(pixels, width, height, settings, palette, assignments);
  });
  const result = process(input, { engine });
  assert.equal(calls, 1);
  assert.deepEqual(visibleFills(result.svg), new Set(["#ff0000", "#0000ff"]));
});

test("an edge add-on protects a small colored detail during denoise", () => {
  const input = imageFromLabels([0, 0, 0, 0, 1, 0, 0, 0, 0], 3,
    [[255, 255, 255], [255, 0, 0]]);
  let calls = 0;
  const edgeAssist = add("edge", ({ pixels, width, height }) => {
    calls++;
    assert.equal(pixels.length, 36); assert.equal(width, 3); assert.equal(height, 3);
    const mask = new Uint8Array(9); mask[4] = 1; return mask;
  });
  const result = process(input, { edgeAssist, denoise: 2 });
  assert.equal(calls, 1);
  assert.deepEqual(visibleFills(result.svg), new Set(["#ffffff", "#ff0000"]));
});

test("a simplifier add-on receives finite closed-contour points", () => {
  const input = imageFromLabels([0, 0, 0, 0], 2, [[0, 0, 255]]);
  let calls = 0;
  const simplifier = add("simplifier", ({ points, epsilon }) => {
    calls++;
    assert.equal(epsilon, 0.7);
    assert.ok(points.length >= 3);
    assert.notDeepEqual(points[0], points.at(-1));
    assert.ok(points.flat().every(Number.isFinite));
    return points;
  });
  const result = process(input, { simplifier, smoothness: 0.7 });
  assert.equal(calls, 1);
  assert.match(result.svg, /data-vector-role="coverage"/);
  assert.deepEqual(visibleFills(result.svg), new Set(["#0000ff"]));
});

test("invalid add-on results fail clearly instead of entering tracing", () => {
  const image = imageFromLabels([0, 0, 0, 0], 2, [[255, 0, 0]]);
  for (const run of [() => [], () => [[256, 0, 0]], () => [[NaN, 0, 0]],
    () => [[0, 0]], () => Array.from({ length: 9 }, () => [0, 0, 0])]) {
    assert.throws(() => process(image, { colors: 8, quantizer: add("quantizer", run) }), /invalid palette/);
  }
  for (const run of [() => [], () => new Uint8Array(16), () => new Uint8ClampedArray(4)]) {
    assert.throws(() => process(image, { sharpen: add("sharpen", run) }), /invalid pixels/);
  }
  for (const run of [() => [], () => new Uint8Array(1)]) {
    assert.throws(() => process(image, { edgeAssist: add("edge", run) }), /invalid mask/);
  }
  for (const run of [() => [], () => [[0, 0], [1, 0], [NaN, 1]]]) {
    assert.throws(() => process(image, { simplifier: add("simplifier", run) }), /invalid closed contour/);
  }
  for (const run of [() => null, () => ({ svg: 3, paths: 1 }), () => ({ svg: "<svg/>", paths: NaN })]) {
    assert.throws(() => process(image, { engine: add("tracer", run) }), /invalid SVG result/);
  }
});

test("missing selected add-ons fail instead of silently switching algorithms", () => {
  const image = imageFromLabels([0], 1, [[255, 0, 0]]);
  for (const setting of ["quantizer", "engine", "sharpen", "simplifier", "edgeAssist"]) {
    assert.throws(() => process(image, { [setting]: "plugin:missing-addon" }), /Missing .* add-on/);
  }
});
