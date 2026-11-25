(function (root, factory) {
  "use strict";
  const filters = factory();
  if (typeof module === "object" && module.exports) module.exports = filters;
  root.VectorMintFilters = filters;
})(typeof globalThis !== "undefined" ? globalThis : self, function () {
  "use strict";

  const METHODS = new Set(["none", "unsharp", "laplacian"]);
  const GAUSSIAN = [1, 2, 1, 2, 4, 2, 1, 2, 1];
  const CARDINAL = [[0, -1], [-1, 0], [1, 0], [0, 1]];

  /**
   * Sharpen straight RGBA bytes without changing alpha or the input buffer.
   * Amount is limited to 0..2. Fully transparent samples never contribute
   * their hidden RGB to visible neighbors; transparent output stays untouched.
   */
  function sharpen(pixels, width, height, method = "none", amount = 0) {
    if (!Number.isInteger(width) || !Number.isInteger(height) || width < 0 || height < 0) {
      throw new RangeError("Image dimensions must be non-negative integers.");
    }
    if (!pixels || pixels.length !== width * height * 4) {
      throw new RangeError("RGBA data length must match the image dimensions.");
    }
    if (!METHODS.has(method)) throw new RangeError(`Unknown sharpen method: ${method}`);

    const source = new Uint8ClampedArray(pixels);
    const result = new Uint8ClampedArray(source);
    const numericAmount = Number(amount);
    const strength = Number.isNaN(numericAmount) ? 0 : Math.max(0, Math.min(2, numericAmount));
    if (method === "none" || strength === 0 || width === 0 || height === 0) return result;

    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const offset = (y * width + x) * 4;
        if (source[offset + 3] === 0) continue;
        if (method === "unsharp") {
          unsharpPixel(source, result, width, height, x, y, offset, strength);
        } else {
          laplacianPixel(source, result, width, height, x, y, offset, strength);
        }
      }
    }
    return result;
  }

  function unsharpPixel(source, result, width, height, x, y, offset, strength) {
    let weightSum = 0;
    let red = 0;
    let green = 0;
    let blue = 0;
    // A 3x3 Gaussian blur, normalized by visible alpha. Clamped borders
    // preserve a constant field even at one-pixel-wide image boundaries.
    for (let dy = -1; dy <= 1; dy++) {
      const sy = Math.max(0, Math.min(height - 1, y + dy));
      for (let dx = -1; dx <= 1; dx++) {
        const sx = Math.max(0, Math.min(width - 1, x + dx));
        const neighbor = (sy * width + sx) * 4;
        const weight = GAUSSIAN[(dy + 1) * 3 + dx + 1] * source[neighbor + 3];
        weightSum += weight;
        red += source[neighbor] * weight;
        green += source[neighbor + 1] * weight;
        blue += source[neighbor + 2] * weight;
      }
    }
    result[offset] = source[offset] + strength * (source[offset] - red / weightSum);
    result[offset + 1] = source[offset + 1] + strength * (source[offset + 1] - green / weightSum);
    result[offset + 2] = source[offset + 2] + strength * (source[offset + 2] - blue / weightSum);
  }

  function laplacianPixel(source, result, width, height, x, y, offset, strength) {
    let red = 0;
    let green = 0;
    let blue = 0;
    // The four-neighbor discrete Laplacian, scaled by 1/4 so its gain
    // remains useful on the same amount range as the unsharp mask.
    for (const [dx, dy] of CARDINAL) {
      const sx = x + dx;
      const sy = y + dy;
      if (sx < 0 || sx >= width || sy < 0 || sy >= height) continue;
      const neighbor = (sy * width + sx) * 4;
      const coverage = source[neighbor + 3] / 255;
      red += (source[offset] - source[neighbor]) * coverage;
      green += (source[offset + 1] - source[neighbor + 1]) * coverage;
      blue += (source[offset + 2] - source[neighbor + 2]) * coverage;
    }
    result[offset] = source[offset] + strength * red / 4;
    result[offset + 1] = source[offset + 1] + strength * green / 4;
    result[offset + 2] = source[offset + 2] + strength * blue / 4;
  }

  return Object.freeze({ sharpen });
});
