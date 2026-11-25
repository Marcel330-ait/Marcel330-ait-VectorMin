"use strict";

function cancelRender() {
  state.renderToken++;
  window.clearTimeout(scheduleVectorize.timer);
  state.worker?.terminate();
  state.worker = null;
}

function readSettings() {
  return {
    mode: elements.modeSelect.value,
    colors: Number(elements.colorsRange.value),
    engine: elements.engineSelect.value,
    quantizer: elements.quantizerSelect.value,
    simplifier: elements.simplifierSelect.value,
    sharpen: elements.sharpenSelect.value,
    sharpenAmount: Number(elements.sharpenRange.value),
    maxDimension: Number(elements.detailRange.value),
    smoothness: Number(elements.smoothRange.value),
    denoise: Number(elements.denoiseRange.value),
    removeBackground: elements.backgroundToggle.checked,
    curves: elements.curveToggle.checked,
    edgeAssist: elements.edgeSelect.value,
  };
}

function getProcessingImage(settings) {
  const scale = Math.min(1, settings.maxDimension / Math.max(state.sourceWidth, state.sourceHeight));
  const width = Math.max(1, Math.round(state.sourceWidth * scale));
  const height = Math.max(1, Math.round(state.sourceHeight * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.imageSmoothingEnabled = settings.mode !== "logo";
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(state.sourceImage, 0, 0, width, height);
  return { pixels: ctx.getImageData(0, 0, width, height).data, width, height };
}

function safeSvg(svg) {
  const doc = new DOMParser().parseFromString(svg, "image/svg+xml");
  const root = doc.documentElement;
  if (doc.querySelector("parsererror") || root.localName !== "svg" || root.namespaceURI !== "http://www.w3.org/2000/svg") throw new Error("Invalid SVG output.");
  const allowed = new Set(["svg", "g", "path", "defs", "clipPath", "rect", "circle", "ellipse", "polygon", "polyline", "line", "title", "desc", "linearGradient", "radialGradient", "stop"]);
  for (const node of [root, ...root.querySelectorAll("*")]) {
    if (!allowed.has(node.localName)) throw new Error("Add-on SVG must contain vector shapes only.");
    for (const attr of [...node.attributes]) {
      if (/^on/i.test(attr.name) || /^(?:href|xlink:href|style)$/i.test(attr.name) || /url\(\s*['"]?(?!#)/i.test(attr.value)) node.removeAttributeNode(attr);
    }
  }
  root.setAttribute("role", "img");
  root.setAttribute("aria-label", "Vectorized image");
  return new XMLSerializer().serializeToString(root);
}

function showResult(result, token) {
  if (token !== state.renderToken) return;
  state.latestSvg = safeSvg(result.svg);
  if (state.previewUrl) URL.revokeObjectURL(state.previewUrl);
  state.previewUrl = URL.createObjectURL(new Blob([state.latestSvg], { type: "image/svg+xml" }));
  const img = new Image();
  img.alt = "矢量化结果 / Vectorized result";
  img.src = state.previewUrl;
  elements.svgPreview.replaceChildren(img);
  elements.svgPreview.setAttribute("aria-busy", "false");
  elements.paletteCount.textContent = String(result.colors);
  elements.elapsedTime.textContent = result.elapsed < 1000 ? `${Math.round(result.elapsed)} ms` : `${(result.elapsed / 1000).toFixed(1)} s`;
  elements.pathCount.textContent = String(result.paths);
  elements.svgSize.textContent = `${(new Blob([state.latestSvg]).size / 1024).toFixed(1)} KB`;
  elements.downloadButton.disabled = false;
  elements.copyButton.disabled = false;
  setStatus("完成 / Done");
  state.worker?.terminate();
  state.worker = null;
}

function showFailure(error, token) {
  if (token !== state.renderToken) return;
  console.error(error);
  elements.svgPreview.setAttribute("aria-busy", "false");
  resetOutput("处理失败 / Processing failed");
  setStatus(`失败 / Failed: ${error.message || error}`);
}

function runMainThread(payload) {
  // Keep double-click/file:// use working where browsers disallow workers.
  window.setTimeout(() => {
    if (payload.token !== state.renderToken) return;
    try {
      const start = performance.now();
      const result = VectorMintPipeline.process({ ...payload, ...getProcessingImage(payload.settings) });
      showResult({ ...result, elapsed: performance.now() - start }, payload.token);
    } catch (error) { showFailure(error, payload.token); }
  }, 0);
}

function scheduleVectorize() {
  syncOutputs();
  cancelRender();
  if (!state.sourceImage) return;
  const token = state.renderToken;
  state.latestSvg = "";
  elements.downloadButton.disabled = true;
  elements.copyButton.disabled = true;
  elements.svgPreview.setAttribute("aria-busy", "true");
  setStatus("矢量化中 / Vectorizing");
  scheduleVectorize.timer = window.setTimeout(() => {
    const payload = { token, settings: readSettings(), pluginUrls: state.pluginUrls };
    if (!state.workerAvailable) { runMainThread(payload); return; }
    try {
      const image = getProcessingImage(payload.settings);
      const worker = new Worker("./worker.js");
      state.worker = worker;
      worker.onmessage = ({ data }) => {
        if (data.token !== state.renderToken) return;
        try {
          if (data.error) showFailure(new Error(data.error), data.token);
          else showResult(data.result, data.token);
        } catch (error) { showFailure(error, data.token); }
      };
      worker.onerror = (event) => {
        event.preventDefault();
        if (token !== state.renderToken) return;
        worker.terminate();
        state.worker = null;
        state.workerAvailable = false;
        runMainThread(payload);
      };
      worker.postMessage({ ...payload, ...image }, [image.pixels.buffer]);
    } catch (error) { showFailure(error, token); }
  }, 180);
}

function downloadSvg() {
  if (!state.latestSvg) return;
  const url = URL.createObjectURL(new Blob([state.latestSvg], { type: "image/svg+xml" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = state.latestFileName;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function copySvg() {
  if (!state.latestSvg) return;
  try {
    if (navigator.clipboard && window.isSecureContext) await navigator.clipboard.writeText(state.latestSvg);
    else {
      const textarea = document.createElement("textarea");
      textarea.value = state.latestSvg;
      textarea.style.cssText = "position:fixed;left:-9999px";
      document.body.appendChild(textarea);
      textarea.select();
      const copied = document.execCommand("copy");
      textarea.remove();
      if (!copied) throw new Error("Copy unavailable");
    }
    setStatus("已复制 / Copied");
  } catch { setStatus("复制失败，请下载 SVG / Copy failed; download SVG instead"); }
}

const addonSelects = { tracer: elements.engineSelect, quantizer: elements.quantizerSelect,
  simplifier: elements.simplifierSelect, sharpen: elements.sharpenSelect, edge: elements.edgeSelect };

function syncAddons() {
  const selected = Object.fromEntries(Object.entries(addonSelects).map(([kind, select]) => [kind, select.value]));
  for (const select of Object.values(addonSelects)) {
    for (const option of [...select.options]) if (option.value.startsWith("plugin:")) option.remove();
  }
  const entries = VectorMintPlugins.list();
  for (const item of entries) {
    const option = document.createElement("option");
    option.value = `plugin:${item.id}`;
    option.textContent = `${item.label} · Add-on`;
    addonSelects[item.kind].appendChild(option);
  }
  for (const [kind, select] of Object.entries(addonSelects)) {
    if ([...select.options].some((option) => option.value === selected[kind])) select.value = selected[kind];
  }
  elements.addonList.replaceChildren(...entries.map((item) => {
    const li = document.createElement("li");
    li.textContent = `${item.label} · ${item.kind}`;
    return li;
  }));
  elements.addonCount.textContent = String(entries.length);
  elements.clearAddonsButton.disabled = !entries.length;
}

async function loadAddons(files) {
  const generation = ++state.addonGeneration;
  for (const file of files) {
    let before;
    try {
      if (!/\.js$/i.test(file.name) || file.size > 1024 * 1024) throw new Error("Choose a .js file smaller than 1 MB.");
      const code = await file.text();
      if (generation !== state.addonGeneration) return;
      before = VectorMintPlugins.list();
      // Explicitly selected trusted local code, registered in-page and in each worker.
      new Function("VectorMintPlugins", `"use strict";\n${code}`)(VectorMintPlugins);
      if (VectorMintPlugins.list().length === before.length) throw new Error("The file did not register any algorithms.");
      const wrapped = `(function(VectorMintPlugins){"use strict";\n${code}\n})(self.VectorMintPlugins);`;
      state.pluginUrls.push(URL.createObjectURL(new Blob([wrapped], { type: "text/javascript" })));
      elements.addonStatus.textContent = `已加载 / Loaded: ${file.name}`;
    } catch (error) {
      if (generation !== state.addonGeneration) return;
      if (before) VectorMintPlugins.restore(before);
      elements.addonStatus.textContent = `${file.name}: ${error.message}`;
    }
  }
  syncAddons();
  elements.addonInput.value = "";
  scheduleVectorize();
}

elements.fileInput.addEventListener("change", (event) => {
  loadFile(event.target.files[0]).catch((error) => showFailure(error, state.renderToken));
  event.target.value = "";
});
elements.sampleButton.addEventListener("click", loadSample);
elements.downloadButton.addEventListener("click", downloadSvg);
elements.copyButton.addEventListener("click", copySvg);
elements.presetSelect.addEventListener("input", (event) => applyPreset(event.target.value));
for (const control of [elements.modeSelect, elements.colorsRange, elements.edgeSelect, elements.engineSelect,
  elements.quantizerSelect, elements.simplifierSelect, elements.sharpenSelect, elements.sharpenRange,
  elements.detailRange, elements.smoothRange, elements.denoiseRange, elements.backgroundToggle, elements.curveToggle]) {
  control.addEventListener("input", () => {
    if (!state.applyingPreset) elements.presetSelect.value = "custom";
    scheduleVectorize();
  });
}
for (const button of document.querySelectorAll("[data-colors]")) {
  button.addEventListener("click", () => {
    elements.colorsRange.value = button.dataset.colors;
    elements.presetSelect.value = "custom";
    scheduleVectorize();
  });
}
for (const name of ["dragenter", "dragover"]) elements.dropZone.addEventListener(name, (event) => {
  event.preventDefault(); elements.dropZone.classList.add("dragging");
});
for (const name of ["dragleave", "drop"]) elements.dropZone.addEventListener(name, (event) => {
  event.preventDefault(); elements.dropZone.classList.remove("dragging");
});
elements.dropZone.addEventListener("drop", (event) => loadFile(event.dataTransfer.files[0]).catch((error) => showFailure(error, state.renderToken)));
$("previewBackground").addEventListener("input", (event) => { document.documentElement.dataset.preview = event.target.value; });
elements.addonInput.addEventListener("change", (event) => loadAddons([...event.target.files]));
elements.clearAddonsButton.addEventListener("click", () => {
  state.addonGeneration++;
  cancelRender();
  for (const url of state.pluginUrls) URL.revokeObjectURL(url);
  state.pluginUrls = [];
  VectorMintPlugins.clear();
  syncAddons();
  elements.addonStatus.textContent = "已移除 / Removed";
  scheduleVectorize();
});
window.addEventListener("resize", drawSourcePreview);
window.addEventListener("beforeunload", () => {
  state.worker?.terminate();
  if (state.previewUrl) URL.revokeObjectURL(state.previewUrl);
  for (const url of state.pluginUrls) URL.revokeObjectURL(url);
});
applyPreset("balanced");
loadSample();
