/* VectorMint color quantization. No network or runtime dependencies.
 * Oklab matrices: Bjorn Ottosson, public-domain implementation:
 * https://bottosson.github.io/posts/oklab/
 */
(function (root) {
  "use strict";

  const METHODS = ["oklab", "rgb", "median-cut", "octree", "popularity"];
  const ALPHA_THRESHOLD = 18;
  const LINEAR = Float64Array.from({ length: 256 }, (_, value) => {
    const channel = value / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });

  function toOklab(color) {
    const r = LINEAR[Math.round(color[0])];
    const g = LINEAR[Math.round(color[1])];
    const b = LINEAR[Math.round(color[2])];
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
    const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
    const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    return [
      0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
      1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
      0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
    ];
  }

  function fromOklab(color) {
    const l = (color[0] + 0.3963377774 * color[1] + 0.2158037573 * color[2]) ** 3;
    const m = (color[0] - 0.1055613458 * color[1] - 0.0638541728 * color[2]) ** 3;
    const s = (color[0] - 0.0894841775 * color[1] - 1.291485548 * color[2]) ** 3;
    return [
      4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
      -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
      -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
    ].map((channel) => {
      const srgb = channel <= 0.0031308 ? channel * 12.92 : 1.055 * channel ** (1 / 2.4) - 0.055;
      return Math.max(0, Math.min(255, Math.round(srgb * 255)));
    });
  }

  function distance(a, b) {
    const x = a[0] - b[0];
    const y = a[1] - b[1];
    const z = a[2] - b[2];
    return x * x + y * y + z * z;
  }

  function colorDistance(a, b) {
    return distance(toOklab(a), toOklab(b));
  }

  function packed(color) {
    return (color[0] << 16) | (color[1] << 8) | color[2];
  }

  // A fixed 32^3 histogram bounds training cost even for photographic inputs.
  // A separate, capped exact-color table preserves flat art with <=64 colors.
  function histogram(pixels, pixelCount) {
    const weights = new Float64Array(32768);
    const red = new Float64Array(32768);
    const green = new Float64Array(32768);
    const blue = new Float64Array(32768);
    let exact = new Map();
    for (let i = 0; i < pixelCount * 4; i += 4) {
      const alpha = pixels[i + 3];
      if (alpha <= ALPHA_THRESHOLD) continue;
      const r = pixels[i];
      const g = pixels[i + 1];
      const b = pixels[i + 2];
      const index = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
      const weight = alpha / 255;
      weights[index] += weight;
      red[index] += r * weight;
      green[index] += g * weight;
      blue[index] += b * weight;
      if (exact) {
        exact.set((r << 16) | (g << 8) | b, [r, g, b]);
        if (exact.size > 64) exact = null;
      }
    }
    const samples = [];
    for (let i = 0; i < weights.length; i++) {
      const weight = weights[i];
      if (!weight) continue;
      samples.push({ rgb: [red[i] / weight, green[i] / weight, blue[i] / weight], weight, key: i });
    }
    return { samples, exact };
  }

  function weightedMean(samples) {
    const sum = [0, 0, 0];
    let weight = 0;
    for (const sample of samples) {
      weight += sample.weight;
      for (let channel = 0; channel < 3; channel++) sum[channel] += sample.rgb[channel] * sample.weight;
    }
    return sum.map((value) => Math.round(value / weight));
  }

  function kmeans(samples, count, perceptual) {
    const coords = samples.map((sample) => perceptual ? toOklab(sample.rgb) : sample.rgb);
    let first = 0;
    for (let i = 1; i < samples.length; i++) if (samples[i].weight > samples[first].weight) first = i;
    const centers = [coords[first].slice()];
    const nearest = new Float64Array(samples.length).fill(Infinity);
    while (centers.length < count) {
      const latest = centers[centers.length - 1];
      let best = -1;
      let bestScore = 0;
      for (let i = 0; i < samples.length; i++) {
        nearest[i] = Math.min(nearest[i], distance(coords[i], latest));
        const score = nearest[i] * Math.sqrt(samples[i].weight);
        if (score > bestScore) {
          bestScore = score;
          best = i;
        }
      }
      if (best < 0) break;
      centers.push(coords[best].slice());
    }
    const assignments = new Int16Array(samples.length).fill(-1);
    for (let iteration = 0; iteration < 10; iteration++) {
      const sums = centers.map(() => [0, 0, 0, 0]);
      let changed = false;
      for (let i = 0; i < samples.length; i++) {
        const index = nearestIndex(coords[i], centers);
        if (assignments[i] !== index) changed = true;
        assignments[i] = index;
        const weight = samples[i].weight;
        for (let channel = 0; channel < 3; channel++) sums[index][channel] += coords[i][channel] * weight;
        sums[index][3] += weight;
      }
      for (let i = 0; i < centers.length; i++) {
        if (!sums[i][3]) continue;
        centers[i] = sums[i].slice(0, 3).map((sum) => sum / sums[i][3]);
      }
      if (!changed) break;
    }
    return centers.map((center) => perceptual ? fromOklab(center) : center.map(Math.round));
  }

  function nearestIndex(color, palette) {
    let best = 0;
    let bestDistance = Infinity;
    for (let i = 0; i < palette.length; i++) {
      const d = distance(color, palette[i]);
      if (d < bestDistance) {
        bestDistance = d;
        best = i;
      }
    }
    return best;
  }

  function makeBox(samples) {
    const low = [Infinity, Infinity, Infinity];
    const high = [-Infinity, -Infinity, -Infinity];
    let weight = 0;
    for (const sample of samples) {
      weight += sample.weight;
      for (let c = 0; c < 3; c++) {
        low[c] = Math.min(low[c], sample.rgb[c]);
        high[c] = Math.max(high[c], sample.rgb[c]);
      }
    }
    let axis = 0;
    for (let c = 1; c < 3; c++) if (high[c] - low[c] > high[axis] - low[axis]) axis = c;
    return { samples, weight, axis, score: (high[axis] - low[axis]) ** 2 * weight };
  }

  function medianCut(samples, count) {
    const boxes = [makeBox(samples)];
    while (boxes.length < count) {
      let best = -1;
      for (let i = 0; i < boxes.length; i++) {
        if (boxes[i].samples.length > 1 && (best < 0 || boxes[i].score > boxes[best].score)) best = i;
      }
      if (best < 0) break;
      const box = boxes[best];
      const ordered = box.samples.slice().sort((a, b) => a.rgb[box.axis] - b.rgb[box.axis] || a.key - b.key);
      let total = 0;
      let split = 1;
      for (let i = 0; i < ordered.length - 1; i++) {
        total += ordered[i].weight;
        split = i + 1;
        if (total >= box.weight / 2) break;
      }
      boxes.splice(best, 1, makeBox(ordered.slice(0, split)), makeBox(ordered.slice(split)));
    }
    return boxes.map((box) => weightedMean(box.samples));
  }

  function octree(samples, count) {
    let serial = 0;
    const levels = Array.from({ length: 5 }, () => []);
    function node(depth) {
      const result = { depth, id: serial++, weight: 0, sum: [0, 0, 0], children: null };
      if (depth < 5) levels[depth].push(result);
      return result;
    }
    const tree = node(0);
    let leaves = 0;
    for (const sample of samples) {
      let current = tree;
      for (let depth = 0; depth <= 5; depth++) {
        current.weight += sample.weight;
        for (let c = 0; c < 3; c++) current.sum[c] += sample.rgb[c] * sample.weight;
        if (depth === 5) break;
        if (!current.children) current.children = new Array(8);
        const shift = 7 - depth;
        const branch = (((sample.rgb[0] | 0) >> shift) & 1) * 4
          + (((sample.rgb[1] | 0) >> shift) & 1) * 2
          + (((sample.rgb[2] | 0) >> shift) & 1);
        if (!current.children[branch]) {
          current.children[branch] = node(depth + 1);
          if (depth === 4) leaves++;
        }
        current = current.children[branch];
      }
    }
    for (let depth = 4; depth >= 0 && leaves > count; depth--) {
      levels[depth].sort((a, b) => a.weight - b.weight || a.id - b.id);
      for (const current of levels[depth]) {
        if (leaves <= count) break;
        if (!current.children) continue;
        let childLeaves = 0;
        const pending = current.children.filter(Boolean);
        while (pending.length) {
          const child = pending.pop();
          if (child.children) pending.push(...child.children.filter(Boolean));
          else childLeaves++;
        }
        current.children = null;
        leaves -= childLeaves - 1;
      }
    }
    const palette = [];
    const pending = [tree];
    while (pending.length) {
      const current = pending.pop();
      if (current.children) pending.push(...current.children.filter(Boolean).reverse());
      else palette.push(current.sum.map((value) => Math.round(value / current.weight)));
    }
    return palette;
  }

  function popularity(samples, count) {
    return samples.slice().sort((a, b) => b.weight - a.weight || a.key - b.key)
      .slice(0, count).map((sample) => sample.rgb.map(Math.round));
  }

  function quantize(pixels, width, height, count, method = "oklab") {
    if (!METHODS.includes(method)) throw new RangeError(`Unknown color quantizer: ${method}`);
    const pixelCount = width * height;
    if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || pixels.length < pixelCount * 4) {
      throw new RangeError("Color quantization requires a complete RGBA image.");
    }
    if (!Number.isFinite(count)) throw new RangeError("Palette size must be a finite number.");
    count = Math.max(1, Math.min(64, Math.floor(count)));
    const { samples, exact } = histogram(pixels, pixelCount);
    // A placeholder keeps downstream tracing contracts simple; assign() still
    // labels every transparent input pixel -1, so no visible path is emitted.
    if (!samples.length) return [[0, 0, 0]];
    if (exact && exact.size <= count) return [...exact.entries()].sort((a, b) => a[0] - b[0]).map((entry) => entry[1]);
    count = Math.min(count, samples.length);
    let palette;
    if (method === "oklab" || method === "rgb") palette = kmeans(samples, count, method === "oklab");
    else if (method === "median-cut") palette = medianCut(samples, count);
    else if (method === "octree") palette = octree(samples, count);
    else palette = popularity(samples, count);
    return [...new Map(palette.map((color) => [packed(color), color])).values()];
  }

  function assign(pixels, palette) {
    const result = new Int16Array(pixels.length / 4).fill(-1);
    if (!palette.length) return result;
    const coords = palette.map(toOklab);
    // Flat-color areas are looked up exactly; the cache remains bounded for photos.
    const cache = new Map();
    for (let i = 0; i < result.length; i++) {
      const offset = i * 4;
      if (pixels[offset + 3] <= ALPHA_THRESHOLD) continue;
      const key = (pixels[offset] << 16) | (pixels[offset + 1] << 8) | pixels[offset + 2];
      let index = cache.get(key);
      if (index === undefined) {
        index = nearestIndex(toOklab([pixels[offset], pixels[offset + 1], pixels[offset + 2]]), coords);
        if (cache.size < 65536) cache.set(key, index);
      }
      result[i] = index;
    }
    return result;
  }

  const api = { quantize, assign, colorDistance, methods: METHODS.slice(), alphaThreshold: ALPHA_THRESHOLD };
  root.VectorMintColor = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : self);
