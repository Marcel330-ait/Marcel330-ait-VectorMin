(function (root, factory) {
  const api = factory(root);
  root.VectorMintTrace = api;
  if (typeof module === "object" && module.exports) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function (root) {
  "use strict";

  const ALPHA_THRESHOLD = 18;
  let clipSequence = 0;

  function validate(pixels, width, height, assignments) {
    if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 ||
        pixels.length !== width * height * 4 || (assignments && assignments.length !== width * height)) {
      throw new Error("Invalid tracing image dimensions.");
    }
  }

  function distance(a, b) {
    if (root.VectorMintColor && root.VectorMintColor.colorDistance) return root.VectorMintColor.colorDistance(a, b);
    return 0.3 * (a[0] - b[0]) ** 2 + 0.59 * (a[1] - b[1]) ** 2 + 0.11 * (a[2] - b[2]) ** 2;
  }

  // Reassign small color islands to a touching color. Deleting those islands used
  // to leave transparent pinholes in otherwise opaque artwork.
  function prepareAssignments(pixels, width, height, assignments, palette, settings = {}) {
    validate(pixels, width, height, assignments);
    const labels = new Int16Array(assignments);
    const length = labels.length;
    for (let i = 0; i < length; i++) {
      if (pixels[i * 4 + 3] <= ALPHA_THRESHOLD || labels[i] < 0 || labels[i] >= palette.length) labels[i] = -1;
    }
    const threshold = Math.max(0, Number(settings.denoise) || 0);
    if (threshold > 1) {
      const protectedMask = settings.edgeMask || createEdgeMask(pixels, width, height, settings.edgeAssist || "none");
      const visited = new Uint8Array(length);
      const queue = new Int32Array(length);
      for (let start = 0; start < length; start++) {
        if (labels[start] < 0 || visited[start]) continue;
        const label = labels[start];
        let head = 0;
        let tail = 1;
        let protectedRegion = false;
        const touching = new Map();
        queue[0] = start;
        visited[start] = 1;
        while (head < tail) {
          const index = queue[head++];
          if (protectedMask[index]) protectedRegion = true;
          const x = index % width;
          const visit = (next) => {
            if (labels[next] === label) {
              if (!visited[next]) {
                visited[next] = 1;
                queue[tail++] = next;
              }
            } else if (labels[next] >= 0) {
              touching.set(labels[next], (touching.get(labels[next]) || 0) + 1);
            }
          };
          if (x > 0) visit(index - 1);
          if (x + 1 < width) visit(index + 1);
          if (index >= width) visit(index - width);
          if (index + width < length) visit(index + width);
        }
        if (tail >= threshold || protectedRegion || !touching.size) continue;
        let replacement = -1;
        let bestBoundary = -1;
        let bestDistance = Infinity;
        for (const [neighbor, boundary] of touching) {
          const delta = distance(palette[label], palette[neighbor]);
          if (boundary > bestBoundary || (boundary === bestBoundary && delta < bestDistance)) {
            replacement = neighbor;
            bestBoundary = boundary;
            bestDistance = delta;
          }
        }
        for (let i = 0; i < tail; i++) labels[queue[i]] = replacement;
      }
    }
    if (settings.removeBackground) removeBoundaryBackground(labels, width, height);
    return labels;
  }

  // Only remove the winning border color where it is connected to the border.
  // A white eye, lettering, or other enclosed detail sharing that color survives.
  function removeBoundaryBackground(labels, width, height) {
    const counts = new Map();
    const border = [];
    const add = (index) => {
      border.push(index);
      if (labels[index] >= 0) counts.set(labels[index], (counts.get(labels[index]) || 0) + 1);
    };
    for (let x = 0; x < width; x++) {
      add(x);
      if (height > 1) add((height - 1) * width + x);
    }
    for (let y = 1; y + 1 < height; y++) {
      add(y * width);
      if (width > 1) add(y * width + width - 1);
    }
    let background = -1;
    let best = 0;
    for (const [label, count] of counts) {
      if (count > best) { background = label; best = count; }
    }
    // Transparent border pixels count against a candidate. A foreground stroke
    // touching an already transparent edge must not become the background, and
    // mixed-color corners are not evidence of a single removable background.
    if (background < 0 || best <= border.length / 2) return;
    const queue = new Int32Array(labels.length);
    let head = 0;
    let tail = 0;
    const addPixel = (index) => {
      if (labels[index] === background) {
        labels[index] = -1;
        queue[tail++] = index;
      }
    };
    for (const index of border) addPixel(index);
    while (head < tail) {
      const index = queue[head++];
      const x = index % width;
      if (x > 0) addPixel(index - 1);
      if (x + 1 < width) addPixel(index + 1);
      if (index >= width) addPixel(index - width);
      if (index + width < labels.length) addPixel(index + width);
    }
  }

  function createEdgeMask(pixels, width, height, mode = "none") {
    validate(pixels, width, height);
    const mask = new Uint8Array(width * height);
    if (mode === "none" || width < 3 || height < 3) return mask;
    const gray = new Float32Array(mask.length);
    for (let i = 0; i < gray.length; i++) {
      const offset = i * 4;
      gray[i] = pixels[offset + 3] <= ALPHA_THRESHOLD ? 255 :
        0.2126 * pixels[offset] + 0.7152 * pixels[offset + 1] + 0.0722 * pixels[offset + 2];
    }
    const outer = mode === "scharr" ? 3 : 1;
    const inner = mode === "scharr" ? 10 : mode === "prewitt" ? 1 : 2;
    const magnitude = new Float32Array(mask.length);
    const direction = mode === "canny" ? new Uint8Array(mask.length) : null;
    const histogram = new Uint32Array(1024);
    let nonzero = 0;
    const normalization = 1023 / ((outer * 2 + inner) * 255 * Math.SQRT2);
    for (let y = 1; y + 1 < height; y++) {
      for (let x = 1; x + 1 < width; x++) {
        const i = y * width + x;
        const gx = outer * (-gray[i - width - 1] + gray[i - width + 1] - gray[i + width - 1] + gray[i + width + 1]) +
          inner * (-gray[i - 1] + gray[i + 1]);
        const gy = outer * (-gray[i - width - 1] - gray[i - width + 1] + gray[i + width - 1] + gray[i + width + 1]) +
          inner * (-gray[i - width] + gray[i + width]);
        const value = Math.hypot(gx, gy) * normalization;
        magnitude[i] = value;
        if (value > 0.01) { histogram[Math.min(1023, Math.round(value))]++; nonzero++; }
        if (direction) {
          const angle = (Math.atan2(gy, gx) * 180 / Math.PI + 180) % 180;
          direction[i] = angle < 22.5 || angle >= 157.5 ? 0 : angle < 67.5 ? 1 : angle < 112.5 ? 2 : 3;
        }
      }
    }
    if (!nonzero) return mask;
    let threshold = 1;
    let accumulated = 0;
    for (; threshold < histogram.length - 1; threshold++) {
      accumulated += histogram[threshold];
      if (accumulated >= nonzero * 0.7) break;
    }
    const strong = [];
    const low = mode === "canny" ? threshold * 0.45 : threshold;
    for (let y = 1; y + 1 < height; y++) {
      for (let x = 1; x + 1 < width; x++) {
        const i = y * width + x;
        const value = magnitude[i];
        if (value < low || value < 0.01) continue;
        if (direction) {
          const delta = [1, width + 1, width, width - 1][direction[i]];
          if (value < magnitude[i - delta] || value < magnitude[i + delta]) continue;
        }
        if (value >= threshold) { mask[i] = 1; strong.push(i); }
        else mask[i] = 2;
      }
    }
    // Canny-lite hysteresis keeps weak edges only when attached to a strong edge.
    if (direction) {
      for (let head = 0; head < strong.length; head++) {
        const index = strong[head];
        const x = index % width;
        const y = Math.floor(index / width);
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue;
          const next = ny * width + nx;
          if (mask[next] === 2) { mask[next] = 1; strong.push(next); }
        }
      }
      for (let i = 0; i < mask.length; i++) if (mask[i] === 2) mask[i] = 0;
    }
    return mask;
  }

  // A numeric vertex map keeps tracing independent of palette size. At a
  // diagonal touch, prefer a right turn so distinct regions do not join.
  function collectContours(labels, width, height, paletteSize) {
    const maps = Array.from({ length: paletteSize }, () => new Map());
    const stride = width + 1;
    let edgeCount = 0;
    const add = (label, ax, ay, bx, by, direction) => {
      if (++edgeCount > 1_500_000) {
        throw new Error("Too many image boundaries. Lower detail or color count, or increase denoise, then try again.");
      }
      const key = ay * stride + ax;
      const map = maps[label];
      if (!map.has(key)) map.set(key, []);
      map.get(key).push({ ax, ay, bx, by, direction, used: false });
    };
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const index = y * width + x;
      const label = labels[index];
      if (label < 0 || label >= paletteSize) continue;
      if (y === 0 || labels[index - width] !== label) add(label, x, y, x + 1, y, 0);
      if (x + 1 === width || labels[index + 1] !== label) add(label, x + 1, y, x + 1, y + 1, 1);
      if (y + 1 === height || labels[index + width] !== label) add(label, x + 1, y + 1, x, y + 1, 2);
      if (x === 0 || labels[index - 1] !== label) add(label, x, y + 1, x, y, 3);
    }
    return maps.map((map) => {
      const contours = [];
      for (const edges of map.values()) for (const start of edges) {
        if (start.used) continue;
        const points = [[start.ax, start.ay]];
        let edge = start;
        let closed = false;
        while (edge && !edge.used) {
          edge.used = true;
          if (edge.bx === start.ax && edge.by === start.ay) { closed = true; break; }
          points.push([edge.bx, edge.by]);
          const candidates = map.get(edge.by * stride + edge.bx) || [];
          let next = null;
          let best = Infinity;
          for (const candidate of candidates) {
            if (candidate.used) continue;
            const turn = (candidate.direction - edge.direction + 4) % 4;
            const priority = turn === 1 ? 0 : turn === 0 ? 1 : turn === 3 ? 2 : 3;
            if (priority < best) { next = candidate; best = priority; }
          }
          edge = next;
        }
        if (!closed) throw new Error("Could not close an image contour.");
        if (points.length >= 3) contours.push(removeCollinear(points));
      }
      return contours;
    });
  }

  function removeCollinear(points) {
    if (points.length < 4) return points.slice();
    const result = [];
    for (let i = 0; i < points.length; i++) {
      const a = points[(i + points.length - 1) % points.length];
      const b = points[i];
      const c = points[(i + 1) % points.length];
      if ((b[0] - a[0]) * (c[1] - b[1]) !== (b[1] - a[1]) * (c[0] - b[0])) result.push(b);
    }
    return result.length >= 3 ? result : points.slice();
  }

  function area(points) {
    let sum = 0;
    for (let i = 0; i < points.length; i++) {
      const a = points[i];
      const b = points[(i + 1) % points.length];
      sum += a[0] * b[1] - b[0] * a[1];
    }
    return sum / 2;
  }

  function segmentDistanceSquared(point, start, end) {
    const dx = end[0] - start[0];
    const dy = end[1] - start[1];
    const squared = dx * dx + dy * dy;
    const t = squared ? Math.max(0, Math.min(1, ((point[0] - start[0]) * dx + (point[1] - start[1]) * dy) / squared)) : 0;
    return (point[0] - start[0] - t * dx) ** 2 + (point[1] - start[1] - t * dy) ** 2;
  }

  function rdp(points, epsilon) {
    if (points.length < 3) return points.slice();
    const keep = new Uint8Array(points.length);
    keep[0] = keep[points.length - 1] = 1;
    const stack = [[0, points.length - 1]];
    while (stack.length) {
      const [first, last] = stack.pop();
      let best = epsilon * epsilon;
      let split = -1;
      for (let i = first + 1; i < last; i++) {
        const delta = segmentDistanceSquared(points[i], points[first], points[last]);
        if (delta > best) { best = delta; split = i; }
      }
      if (split >= 0) { keep[split] = 1; stack.push([first, split], [split, last]); }
    }
    return points.filter((_, i) => keep[i]);
  }

  function radial(points, epsilon) {
    const result = [points[0]];
    let previous = points[0];
    for (let i = 1; i < points.length; i++) {
      const point = points[i];
      if ((point[0] - previous[0]) ** 2 + (point[1] - previous[1]) ** 2 >= epsilon * epsilon) {
        result.push(point);
        previous = point;
      }
    }
    return result;
  }

  function visvalingam(points, epsilon) {
    const length = points.length;
    const previous = Int32Array.from(points, (_, i) => (i + length - 1) % length);
    const next = Int32Array.from(points, (_, i) => (i + 1) % length);
    const versions = new Uint32Array(length);
    const alive = new Uint8Array(length).fill(1);
    const heap = [];
    const push = (item) => {
      heap.push(item);
      let index = heap.length - 1;
      while (index > 0) {
        const parent = (index - 1) >> 1;
        if (heap[parent].area <= item.area) break;
        heap[index] = heap[parent];
        index = parent;
      }
      heap[index] = item;
    };
    const pop = () => {
      const first = heap[0];
      const last = heap.pop();
      if (heap.length) {
        let index = 0;
        while (index * 2 + 1 < heap.length) {
          let child = index * 2 + 1;
          if (child + 1 < heap.length && heap[child + 1].area < heap[child].area) child++;
          if (heap[child].area >= last.area) break;
          heap[index] = heap[child];
          index = child;
        }
        heap[index] = last;
      }
      return first;
    };
    const update = (index) => {
      const a = points[previous[index]];
      const b = points[index];
      const c = points[next[index]];
      push({ index, version: ++versions[index], area: Math.abs((a[0] - c[0]) * (b[1] - c[1]) - (a[1] - c[1]) * (b[0] - c[0])) / 2 });
    };
    for (let i = 0; i < length; i++) update(i);
    let count = length;
    while (heap.length && count > 3) {
      const item = pop();
      const i = item.index;
      if (!alive[i] || item.version !== versions[i]) continue;
      if (item.area > epsilon * epsilon) break;
      alive[i] = 0;
      count--;
      const a = previous[i];
      const b = next[i];
      next[a] = b;
      previous[b] = a;
      update(a);
      update(b);
    }
    return points.filter((_, i) => alive[i]);
  }

  function simplifyClosed(points, epsilon = 0, method = "rdp", custom) {
    const original = removeCollinear(points);
    if (custom) {
      const result = custom(original.map((point) => point.slice()), epsilon);
      if (!Array.isArray(result) || result.length < 3 || !result.every((point) =>
        Array.isArray(point) && point.length === 2 && point.every(Number.isFinite))) {
        throw new Error("The simplifier add-on returned an invalid closed contour.");
      }
      return result;
    }
    if (epsilon <= 0 || method === "none" || original.length < 5) return original;
    let result;
    if (method === "visvalingam") result = visvalingam(original, epsilon);
    else if (method === "radial") result = radial(original, epsilon);
    else {
      let opposite = 1;
      let farthest = -1;
      for (let i = 1; i < original.length; i++) {
        const delta = (original[i][0] - original[0][0]) ** 2 + (original[i][1] - original[0][1]) ** 2;
        if (delta > farthest) { farthest = delta; opposite = i; }
      }
      result = rdp(original.slice(0, opposite + 1), epsilon).slice(0, -1)
        .concat(rdp(original.slice(opposite).concat([original[0]]), epsilon).slice(0, -1));
    }
    if (result.length < 3 || area(result) * area(original) <= 0) return original;
    return removeCollinear(result);
  }

  function fmt(value) {
    return Number.isInteger(value) ? String(value) : String(Math.round(value * 1000) / 1000);
  }

  function linePath(points) {
    return `M${fmt(points[0][0])} ${fmt(points[0][1])}${points.slice(1).map((point) => `L${fmt(point[0])} ${fmt(point[1])}`).join("")}Z`;
  }

  function pointsToPath(points, smoothness, curves) {
    if (!curves || smoothness < 0.2 || points.length < 5) return linePath(points);
    const midpoint = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    const initial = midpoint(points[points.length - 1], points[0]);
    let path = `M${fmt(initial[0])} ${fmt(initial[1])}`;
    for (let i = 0; i < points.length; i++) {
      const before = points[(i + points.length - 1) % points.length];
      const point = points[i];
      const after = points[(i + 1) % points.length];
      const mid = midpoint(point, after);
      const ax = before[0] - point[0];
      const ay = before[1] - point[1];
      const bx = after[0] - point[0];
      const by = after[1] - point[1];
      const dot = (ax * bx + ay * by) / (Math.hypot(ax, ay) * Math.hypot(bx, by) || 1);
      path += dot > -0.45 ? `L${fmt(point[0])} ${fmt(point[1])}L${fmt(mid[0])} ${fmt(mid[1])}` :
        `Q${fmt(point[0])} ${fmt(point[1])} ${fmt(mid[0])} ${fmt(mid[1])}`;
    }
    return path + "Z";
  }

  function hex(color) {
    return "#" + color.map((channel) => Math.round(Math.min(255, Math.max(0, channel))).toString(16).padStart(2, "0")).join("");
  }

  function monochromeLabels(pixels, width, height, settings) {
    const histogram = new Uint32Array(256);
    let count = 0;
    let total = 0;
    for (let i = 0; i < width * height; i++) {
      const offset = i * 4;
      if (pixels[offset + 3] <= ALPHA_THRESHOLD) continue;
      const value = Math.round(0.2126 * pixels[offset] + 0.7152 * pixels[offset + 1] + 0.0722 * pixels[offset + 2]);
      histogram[value]++;
      count++;
      total += value;
    }
    let threshold = 127;
    let leftCount = 0;
    let leftSum = 0;
    let bestVariance = 0;
    for (let i = 0; i < histogram.length; i++) {
      leftCount += histogram[i];
      leftSum += i * histogram[i];
      const rightCount = count - leftCount;
      if (!leftCount || !rightCount) continue;
      const variance = leftCount * rightCount * (leftSum / leftCount - (total - leftSum) / rightCount) ** 2;
      if (variance > bestVariance) { bestVariance = variance; threshold = i; }
    }
    const labels = new Int16Array(width * height).fill(-1);
    const edgeMask = settings.edgeMask || createEdgeMask(pixels, width, height, settings.edgeAssist || "none");
    for (let i = 0; i < labels.length; i++) {
      const offset = i * 4;
      const value = Math.round(0.2126 * pixels[offset] + 0.7152 * pixels[offset + 1] + 0.0722 * pixels[offset + 2]);
      if (pixels[offset + 3] <= ALPHA_THRESHOLD) continue;
      if (value <= threshold || edgeMask[i]) labels[i] = 0;
      else if (!settings.removeBackground) labels[i] = 1;
    }
    // In monochrome mode isolated ink returns to paper, which is white unless
    // background removal was explicitly requested. Source transparency stays.
    const thresholdArea = Number(settings.denoise) || 0;
    if (thresholdArea > 1) {
      const visited = new Uint8Array(labels.length);
      const queue = new Int32Array(labels.length);
      for (let start = 0; start < labels.length; start++) {
        if (labels[start] !== 0 || visited[start]) continue;
        let head = 0;
        let tail = 1;
        let protectedRegion = false;
        queue[0] = start;
        visited[start] = 1;
        while (head < tail) {
          const i = queue[head++];
          if (edgeMask[i]) protectedRegion = true;
          const x = i % width;
          const visit = (n) => { if (labels[n] === 0 && !visited[n]) { visited[n] = 1; queue[tail++] = n; } };
          if (x > 0) visit(i - 1);
          if (x + 1 < width) visit(i + 1);
          if (i >= width) visit(i - width);
          if (i + width < labels.length) visit(i + width);
        }
        if (tail < thresholdArea && !protectedRegion) {
          for (let i = 0; i < tail; i++) labels[queue[i]] = settings.removeBackground ? -1 : 1;
        }
      }
    }
    return labels;
  }

  function trace(pixels, width, height, settings = {}, palette = [], assignments) {
    validate(pixels, width, height, assignments);
    const mono = settings.mode === "mono";
    if (!mono && (!assignments || !palette.length)) throw new Error("A color palette and assignments are required.");
    const colors = mono ? [[28, 35, 33], [255, 255, 255]] : palette;
    const labels = mono ? monochromeLabels(pixels, width, height, settings) :
      prepareAssignments(pixels, width, height, assignments, colors, settings);
    const contours = collectContours(labels, width, height, colors.length);
    const smoothness = Math.max(0, Number(settings.smoothness) || 0);
    const simplifier = settings.simplifier || "rdp";
    const smoothed = smoothness > 0 && (simplifier !== "none" || settings.curves || settings.simplify);
    const pathElement = (color, data) => `<path fill="${hex(color)}" fill-rule="evenodd" d="${data}"/>`;
    let body = "";
    let paths = 0;
    if (smoothed) {
      // Exact vector paths underneath the fitted paths guarantee that separately
      // simplified neighboring colors cannot expose transparent white seams.
      body += '<g data-vector-role="coverage">';
      for (let i = 0; i < contours.length; i++) if (contours[i].length) {
        body += pathElement(colors[i], contours[i].map(linePath).join(""));
        paths += contours[i].length;
      }
      body += "</g>";
    }
    let clip = "";
    if (smoothed && labels.some((label) => label < 0)) {
      const mask = Int16Array.from(labels, (label) => label < 0 ? -1 : 0);
      const outline = collectContours(mask, width, height, 1)[0];
      const id = `vm-opaque-${++clipSequence}`;
      body = `<defs><clipPath id="${id}"><path clip-rule="evenodd" d="${outline.map(linePath).join("")}"/></clipPath></defs>` + body;
      clip = ` clip-path="url(#${id})"`;
    }
    body += `<g data-vector-role="tracing"${clip}>`;
    for (let i = 0; i < contours.length; i++) if (contours[i].length) {
      const data = contours[i].map((points) => pointsToPath(
        simplifyClosed(points, smoothness, simplifier, settings.simplify), smoothness, Boolean(settings.curves))).join("");
      body += pathElement(colors[i], data);
      paths += contours[i].length;
    }
    body += "</g>";
    return {
      svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" shape-rendering="geometricPrecision" role="img" aria-label="Vectorized image">${body}</svg>`,
      paths,
    };
  }

  function traceMask(mask, width, height, smoothness = 0, curves = false, simplifier = "rdp") {
    const labels = Int16Array.from(mask, (value) => value ? 0 : -1);
    return collectContours(labels, width, height, 1)[0].map((points) =>
      pointsToPath(simplifyClosed(points, smoothness, simplifier), smoothness, curves));
  }

  return { trace, prepareAssignments, createEdgeMask, collectContours, simplifyClosed, traceMask, monochromeLabels };
});
