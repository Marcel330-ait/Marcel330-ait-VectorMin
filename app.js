const $ = (id) => document.getElementById(id);

const state = {
  sourceImage: null,
  sourceName: "",
  sourceWidth: 0,
  sourceHeight: 0,
  latestSvg: "",
  latestFileName: "vectormint.svg",
  renderToken: 0,
  loadToken: 0,
  applyingPreset: false,
  worker: null,
  workerAvailable: location.protocol !== "file:",
  previewUrl: "",
  pluginUrls: [],
  addonGeneration: 0,
};

const PRESETS = {
  fast: { colors: 8, detail: 400, smooth: 0.8, denoise: 12, curves: true, edge: "none" },
  balanced: { colors: 16, detail: 640, smooth: 0.4, denoise: 4, curves: true, edge: "none" },
  high: { colors: 24, detail: 920, smooth: 0.4, denoise: 4, curves: true, edge: "sobel" },
  ultra: { colors: 32, detail: 1200, smooth: 0.2, denoise: 2, curves: true, edge: "sobel" },
  fidelity: { colors: 64, detail: 1400, smooth: 0.2, denoise: 0, curves: true, edge: "canny" },
  comic: { colors: 64, detail: 1200, smooth: 0.2, denoise: 2, curves: true, edge: "scharr" },
};

const LIMITS = {
  maxFileBytes: 750 * 1024 * 1024,
  maxPixels: 80_000_000,
};

const elements = {
  fileInput: $("fileInput"),
  dropZone: $("dropZone"),
  sourceCanvas: $("sourceCanvas"),
  svgPreview: $("svgPreview"),
  statusText: $("statusText"),
  sourceMeta: $("sourceMeta"),
  pathCount: $("pathCount"),
  svgSize: $("svgSize"),
  downloadButton: $("downloadButton"),
  copyButton: $("copyButton"),
  sampleButton: $("sampleButton"),
  modeSelect: $("modeSelect"),
  presetSelect: $("presetSelect"),
  edgeSelect: $("edgeSelect"),
  engineSelect: $("engineSelect"),
  quantizerSelect: $("quantizerSelect"),
  simplifierSelect: $("simplifierSelect"),
  sharpenSelect: $("sharpenSelect"),
  sharpenRange: $("sharpenRange"),
  sharpenOutput: $("sharpenOutput"),
  paletteCount: $("paletteCount"),
  elapsedTime: $("elapsedTime"),
  addonInput: $("addonInput"),
  addonList: $("addonList"),
  addonStatus: $("addonStatus"),
  addonCount: $("addonCount"),
  clearAddonsButton: $("clearAddonsButton"),
  colorsRange: $("colorsRange"),
  detailRange: $("detailRange"),
  smoothRange: $("smoothRange"),
  denoiseRange: $("denoiseRange"),
  backgroundToggle: $("backgroundToggle"),
  curveToggle: $("curveToggle"),
  colorsOutput: $("colorsOutput"),
  detailOutput: $("detailOutput"),
  smoothOutput: $("smoothOutput"),
  denoiseOutput: $("denoiseOutput"),
};

function syncOutputs() {
  elements.colorsOutput.value = elements.colorsRange.value;
  elements.detailOutput.value = elements.detailRange.value;
  elements.smoothOutput.value = Number(elements.smoothRange.value).toFixed(1);
  elements.denoiseOutput.value = elements.denoiseRange.value;
  elements.sharpenOutput.value = Number(elements.sharpenRange.value).toFixed(1);
  const mono = elements.modeSelect.value === "mono";
  elements.colorsRange.disabled = mono;
  elements.quantizerSelect.disabled = mono;
  elements.engineSelect.disabled = mono;
  elements.simplifierSelect.disabled = !mono && elements.engineSelect.value !== "native";
  elements.curveToggle.disabled = !mono && elements.engineSelect.value !== "native";
  elements.sharpenRange.disabled = elements.sharpenSelect.value === "none";
  for (const button of document.querySelectorAll("[data-colors]")) {
    button.disabled = mono;
    button.setAttribute("aria-pressed", String(button.dataset.colors === elements.colorsRange.value));
  }
}

function setStatus(text) {
  elements.statusText.textContent = text;
}

function resetOutput(message) {
  cancelRender();
  state.latestSvg = "";
  elements.svgPreview.innerHTML = `<div class="empty-state"><strong>${message}</strong><span>请换一张更小的图片，或先把原图缩放后再导入。Use a smaller image or resize it first.</span></div>`;
  elements.pathCount.textContent = "0";
  elements.svgSize.textContent = "0 KB";
  elements.paletteCount.textContent = "0";
  elements.elapsedTime.textContent = "—";
  elements.svgPreview.setAttribute("aria-busy", "false");
  elements.downloadButton.disabled = true;
  elements.copyButton.disabled = true;
}

function formatBytes(bytes) {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function formatPixels(pixels) {
  return pixels >= 1_000_000 ? `${(pixels / 1_000_000).toFixed(1)} MP` : String(pixels);
}

function applyPreset(name) {
  const preset = PRESETS[name];
  if (!preset) return;
  state.applyingPreset = true;
  elements.colorsRange.value = preset.colors;
  elements.detailRange.value = preset.detail;
  elements.smoothRange.value = preset.smooth;
  elements.denoiseRange.value = preset.denoise;
  elements.curveToggle.checked = preset.curves;
  elements.edgeSelect.value = preset.edge;
  elements.quantizerSelect.value = "oklab";
  elements.sharpenSelect.value = "none";
  elements.backgroundToggle.checked = false;
  state.applyingPreset = false;
  scheduleVectorize();
}

function sanitizeFileName(name) {
  return name.replace(/\.[^.]+$/, "").replace(/[^a-z0-9_-]+/gi, "-").replace(/^-|-$/g, "") || "vectormint";
}

function fitCanvas(canvas, width, height) {
  const box = canvas.getBoundingClientRect();
  const ratio = window.devicePixelRatio || 1;
  canvas.width = Math.max(1, Math.floor(box.width * ratio));
  canvas.height = Math.max(1, Math.floor(box.height * ratio));
  const ctx = canvas.getContext("2d");
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.clearRect(0, 0, box.width, box.height);

  if (!state.sourceImage) return;

  const scale = Math.min(box.width / width, box.height / height) * 0.88;
  const drawWidth = width * scale;
  const drawHeight = height * scale;
  const x = (box.width - drawWidth) / 2;
  const y = (box.height - drawHeight) / 2;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(state.sourceImage, x, y, drawWidth, drawHeight);
}

function drawSourcePreview() {
  fitCanvas(elements.sourceCanvas, state.sourceWidth, state.sourceHeight);
}

function clearSourcePreview() {
  state.sourceImage = null;
  state.sourceName = "";
  state.sourceWidth = 0;
  state.sourceHeight = 0;
  const ctx = elements.sourceCanvas.getContext("2d");
  ctx.clearRect(0, 0, elements.sourceCanvas.width, elements.sourceCanvas.height);
}

async function loadFile(file) {
  if (!file || !file.type.startsWith("image/")) return;
  const loadToken = ++state.loadToken;
  cancelRender();
  state.latestSvg = "";
  elements.downloadButton.disabled = true;
  elements.copyButton.disabled = true;
  if (file.size > LIMITS.maxFileBytes) {
    setStatus("图片过大 / File too large");
    elements.sourceMeta.textContent = `${formatBytes(file.size)} / 上限 Limit ${formatBytes(LIMITS.maxFileBytes)}`;
    clearSourcePreview();
    resetOutput("文件超过保护限制 / File exceeds safety limit");
    return;
  }

  const headerSize = await readImageSize(file);
  if (loadToken !== state.loadToken) return;
  if (headerSize) {
    const pixels = headerSize.width * headerSize.height;
    if (pixels > LIMITS.maxPixels) {
      setStatus("像素过大 / Too many pixels");
      elements.sourceMeta.textContent = `${headerSize.width} × ${headerSize.height} / 上限 Limit ${formatPixels(LIMITS.maxPixels)}`;
      clearSourcePreview();
      resetOutput("图片像素超过保护限制 / Image exceeds pixel limit");
      return;
    }
  }

  setStatus("读取图片 / Loading");
  const url = URL.createObjectURL(file);
  const image = new Image();
  image.onload = () => {
    URL.revokeObjectURL(url);
    if (loadToken !== state.loadToken) return;
    const pixels = image.naturalWidth * image.naturalHeight;
    if (pixels > LIMITS.maxPixels) {
      setStatus("像素过大 / Too many pixels");
      elements.sourceMeta.textContent = `${formatPixels(pixels)} / 上限 Limit ${formatPixels(LIMITS.maxPixels)}`;
      clearSourcePreview();
      resetOutput("图片像素超过保护限制 / Image exceeds pixel limit");
      return;
    }

    state.sourceImage = image;
    state.sourceName = file.name;
    state.sourceWidth = image.naturalWidth;
    state.sourceHeight = image.naturalHeight;
    state.latestFileName = `${sanitizeFileName(file.name)}.svg`;
    elements.sourceMeta.textContent = `${image.naturalWidth} × ${image.naturalHeight}`;
    drawSourcePreview();
    scheduleVectorize();
  };
  image.onerror = () => {
    URL.revokeObjectURL(url);
    if (loadToken !== state.loadToken) return;
    clearSourcePreview();
    resetOutput("无法读取图片 / Could not decode image");
    setStatus("读取失败 / Load failed");
  };
  image.src = url;
}

async function readImageSize(file) {
  if (file.type === "image/png") return readPngSize(file);
  if (file.type === "image/jpeg") return readJpegSize(file);
  if (file.type === "image/webp") return readWebpSize(file);
  return null;
}

async function readBytes(file, start, end) {
  return new Uint8Array(await file.slice(start, end).arrayBuffer());
}

async function readPngSize(file) {
  const bytes = await readBytes(file, 0, 24);
  if (bytes.length < 24 || bytes[0] !== 0x89 || bytes[1] !== 0x50 || bytes[2] !== 0x4e || bytes[3] !== 0x47) return null;
  const view = new DataView(bytes.buffer);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

async function readJpegSize(file) {
  const bytes = await readBytes(file, 0, Math.min(file.size, 1024 * 1024));
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;

  let offset = 2;
  while (offset + 9 < bytes.length) {
    while (bytes[offset] === 0xff) offset++;
    const marker = bytes[offset++];
    const length = (bytes[offset] << 8) | bytes[offset + 1];
    if (!length || offset + length > bytes.length) return null;

    if (
      marker === 0xc0 ||
      marker === 0xc1 ||
      marker === 0xc2 ||
      marker === 0xc3 ||
      marker === 0xc5 ||
      marker === 0xc6 ||
      marker === 0xc7 ||
      marker === 0xc9 ||
      marker === 0xca ||
      marker === 0xcb ||
      marker === 0xcd ||
      marker === 0xce ||
      marker === 0xcf
    ) {
      return {
        width: (bytes[offset + 5] << 8) | bytes[offset + 6],
        height: (bytes[offset + 3] << 8) | bytes[offset + 4],
      };
    }
    offset += length;
  }
  return null;
}

async function readWebpSize(file) {
  const bytes = await readBytes(file, 0, 64);
  if (
    bytes.length < 30 ||
    bytes[0] !== 0x52 ||
    bytes[1] !== 0x49 ||
    bytes[2] !== 0x46 ||
    bytes[3] !== 0x46 ||
    bytes[8] !== 0x57 ||
    bytes[9] !== 0x45 ||
    bytes[10] !== 0x42 ||
    bytes[11] !== 0x50
  ) {
    return null;
  }

  const chunk = String.fromCharCode(bytes[12], bytes[13], bytes[14], bytes[15]);
  if (chunk === "VP8X" && bytes.length >= 30) {
    return {
      width: 1 + bytes[24] + (bytes[25] << 8) + (bytes[26] << 16),
      height: 1 + bytes[27] + (bytes[28] << 8) + (bytes[29] << 16),
    };
  }

  if (chunk === "VP8 " && bytes.length >= 30) {
    return {
      width: ((bytes[27] << 8) | bytes[26]) & 0x3fff,
      height: ((bytes[29] << 8) | bytes[28]) & 0x3fff,
    };
  }

  if (chunk === "VP8L" && bytes.length >= 25) {
    const b0 = bytes[21];
    const b1 = bytes[22];
    const b2 = bytes[23];
    const b3 = bytes[24];
    return {
      width: 1 + (((b1 & 0x3f) << 8) | b0),
      height: 1 + (((b3 & 0x0f) << 10) | (b2 << 2) | ((b1 & 0xc0) >> 6)),
    };
  }

  return null;
}

function loadSample() {
  const loadToken = ++state.loadToken;
  cancelRender();
  const canvas = document.createElement("canvas");
  canvas.width = 900;
  canvas.height = 620;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#f7f2e9";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = "#0f766e";
  roundRect(ctx, 155, 105, 590, 400, 66);
  ctx.fill();
  ctx.fillStyle = "#fffdf8";
  ctx.beginPath();
  ctx.arc(445, 305, 148, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#d65a31";
  ctx.beginPath();
  ctx.moveTo(440, 165);
  ctx.lineTo(567, 384);
  ctx.lineTo(316, 384);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = "#315f8f";
  ctx.beginPath();
  ctx.arc(575, 210, 58, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#1c2321";
  ctx.font = "700 58px system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.fillText("VectorMint", 450, 560);

  const image = new Image();
  image.onload = () => {
    if (loadToken !== state.loadToken) return;
    state.sourceImage = image;
    state.sourceName = "vectormint-sample.png";
    state.sourceWidth = image.naturalWidth;
    state.sourceHeight = image.naturalHeight;
    state.latestFileName = "vectormint-sample.svg";
    elements.sourceMeta.textContent = `${image.naturalWidth} × ${image.naturalHeight}`;
    drawSourcePreview();
    scheduleVectorize();
  };
  image.src = canvas.toDataURL("image/png");
}

function roundRect(ctx, x, y, width, height, radius) {
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + width, y, x + width, y + height, radius);
  ctx.arcTo(x + width, y + height, x, y + height, radius);
  ctx.arcTo(x, y + height, x, y, radius);
  ctx.arcTo(x, y, x + width, y, radius);
  ctx.closePath();
}
