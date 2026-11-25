(function (root) {
  "use strict";

  function plugin(kind, value) {
    if (!value?.startsWith("plugin:")) return null;
    const item = root.VectorMintPlugins.get(kind, value.slice(7));
    if (!item) throw new Error(`Missing ${kind} add-on: ${value.slice(7)}`);
    return item;
  }

  function validatePalette(palette, count) {
    if (!Array.isArray(palette) || !palette.length || palette.length > count ||
        palette.some((color) => !Array.isArray(color) || color.length !== 3 ||
          color.some((channel) => !Number.isFinite(channel) || channel < 0 || channel > 255))) {
      throw new Error("The color algorithm returned an invalid palette.");
    }
    return palette.map((color) => color.map(Math.round));
  }

  function validatePixels(pixels, length) {
    if (!(pixels instanceof Uint8ClampedArray) || pixels.length !== length) {
      throw new Error("The sharpening algorithm returned invalid pixels.");
    }
    return pixels;
  }

  function traceImageTracer(pixels, width, height, settings, palette, assignments) {
    const labels = root.VectorMintTrace.prepareAssignments(pixels, width, height, assignments, palette, settings);
    const data = new Uint8ClampedArray(pixels.length);
    let hasTransparency = false;
    for (let i = 0; i < labels.length; i++) {
      const index = labels[i];
      if (index < 0) { hasTransparency = true; continue; }
      data.set(palette[index], i * 4);
      data[i * 4 + 3] = 255;
    }
    const pal = palette.map(([r, g, b]) => ({ r, g, b, a: 255 }));
    if (hasTransparency) pal.push({ r: 0, g: 0, b: 0, a: 0 });
    const fittedSvg = root.ImageTracer.imagedataToSVG({ width, height, data }, {
      pal, colorsampling: 0, numberofcolors: pal.length, colorquantcycles: 1,
      blurradius: 0, pathomit: 0, linefilter: false, strokewidth: 0,
      ltres: Math.max(0.01, settings.smoothness * 0.35),
      qtres: Math.max(0.01, settings.smoothness * 0.35),
      rightangleenhance: true, layering: 0, viewbox: true, scale: 1,
      roundcoords: 3, desc: false,
    });
    // Exact vector coverage prevents fitted curves exposing transparent pinholes.
    const coverage = root.VectorMintTrace.trace(pixels, width, height, {
      ...settings, mode: "color", denoise: 0, removeBackground: false,
      smoothness: 0, curves: false, simplifier: "none", simplify: undefined,
    }, palette, labels);
    const body = (svg) => svg.replace(/^<svg\b[^>]*>/, "").replace(/<\/svg>\s*$/, "");
    let clip = "";
    let defs = "";
    if (hasTransparency) {
      const mask = Uint8Array.from(labels, (label) => label >= 0 ? 1 : 0);
      const outline = root.VectorMintTrace.traceMask(mask, width, height).join("");
      defs = `<defs><clipPath id="vm-imagetracer-coverage"><path clip-rule="evenodd" d="${outline}"/></clipPath></defs>`;
      clip = ' clip-path="url(#vm-imagetracer-coverage)"';
    }
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${defs}${body(coverage.svg)}<g${clip}>${body(fittedSvg)}</g></svg>`;
    return { svg, paths: coverage.paths + (fittedSvg.match(/<path\b/g) || []).length };
  }

  function process({ pixels, width, height, settings }) {
    if (!(pixels instanceof Uint8ClampedArray) || pixels.length !== width * height * 4 ||
        !Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
      throw new Error("Invalid image dimensions or pixel data.");
    }
    settings = { mode: "color", colors: 16, quantizer: "oklab", engine: "native", smoothness: 0.4,
      denoise: 4, removeBackground: false, curves: true, edgeAssist: "none", simplifier: "rdp",
      sharpen: "none", sharpenAmount: 0, ...settings };
    settings.colors = Math.max(2, Math.min(64, Math.round(settings.colors) || 16));
    const sharpen = plugin("sharpen", settings.sharpen);
    pixels = validatePixels(sharpen
      ? sharpen.run({ pixels: pixels.slice(), width, height, amount: settings.sharpenAmount })
      : root.VectorMintFilters.sharpen(pixels, width, height, settings.sharpen, settings.sharpenAmount), pixels.length);
    const edge = plugin("edge", settings.edgeAssist);
    if (edge) {
      const mask = edge.run({ pixels, width, height });
      if (!(mask instanceof Uint8Array) || mask.length !== width * height) throw new Error("The edge add-on returned an invalid mask.");
      settings.edgeMask = mask;
    }
    const simplifier = plugin("simplifier", settings.simplifier);
    if (simplifier) settings.simplify = (points, epsilon) => simplifier.run({ points, epsilon });

    // Monochrome has its own threshold/contour path, with no color quantization.
    if (settings.mode === "mono") return { ...root.VectorMintTrace.trace(pixels, width, height, settings, [], null), colors: settings.removeBackground ? 1 : 2 };
    const quantizer = plugin("quantizer", settings.quantizer);
    const palette = validatePalette(quantizer
      ? quantizer.run({ pixels, width, height, colors: settings.colors })
      : root.VectorMintColor.quantize(pixels, width, height, settings.colors, settings.quantizer), settings.colors);
    const assignments = root.VectorMintColor.assign(pixels, palette);
    const tracer = plugin("tracer", settings.engine);
    const result = tracer ? tracer.run({ pixels, width, height, settings, palette, assignments,
      helpers: { trace: root.VectorMintTrace.trace, prepareAssignments: root.VectorMintTrace.prepareAssignments } })
      : settings.engine === "imagetracer" ? traceImageTracer(pixels, width, height, settings, palette, assignments)
      : root.VectorMintTrace.trace(pixels, width, height, settings, palette, assignments);
    if (!result || typeof result.svg !== "string" || !Number.isFinite(result.paths)) throw new Error("The tracing algorithm returned an invalid SVG result.");
    return { ...result, colors: palette.length };
  }

  root.VectorMintPipeline = { process };
  if (typeof module !== "undefined" && module.exports) module.exports = root.VectorMintPipeline;
})(globalThis);
