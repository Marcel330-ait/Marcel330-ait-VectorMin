"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { chromium } = require("playwright");
const { createServer } = require("./serve.cjs");
const output = path.resolve(__dirname, "../test-results");

async function done(page) {
  await page.waitForFunction(() => {
    const text = document.getElementById("statusText").textContent;
    if (text.includes("Failed")) throw new Error(text);
    return text.includes("Done") && !document.getElementById("downloadButton").disabled;
  }, null, { timeout: 30000 });
  await page.locator("#svgPreview img").evaluate((img) => img.decode());
}

async function set(page, id, value) {
  await page.locator(`#${id}`).evaluate((input, next) => {
    if (input.type === "checkbox") input.checked = next;
    else input.value = next;
    input.dispatchEvent(new Event("input", { bubbles: true }));
  }, value);
  await done(page);
}

async function fixture(page, kind) {
  const dataUrl = await page.evaluate((type) => {
    const c = document.createElement("canvas");
    c.width = 256; c.height = 256;
    const ctx = c.getContext("2d");
    if (type === "swatches") {
      for (let i = 0; i < 64; i++) {
        ctx.fillStyle = `rgb(${(i % 4) * 85},${(Math.floor(i / 4) % 4) * 85},${Math.floor(i / 16) * 85})`;
        ctx.fillRect((i % 8) * 32, Math.floor(i / 8) * 32, 32, 32);
      }
    } else if (type === "transparent") {
      ctx.fillStyle = "#e24a37"; ctx.fillRect(32, 32, 192, 192);
      ctx.clearRect(96, 96, 64, 64);
      ctx.fillStyle = "#fff"; ctx.fillRect(48, 48, 24, 24);
    } else if (type === "denoise") {
      ctx.fillStyle = "#e24a37"; ctx.fillRect(0, 0, 256, 256);
      ctx.fillStyle = "#00ccff"; ctx.fillRect(120, 120, 1, 1);
    } else {
      ctx.fillStyle = "#fff4dd"; ctx.fillRect(0, 0, 256, 256);
      ctx.fillStyle = "#284c78"; ctx.fillRect(12, 12, 232, 155);
      ctx.fillStyle = "#e4b03d"; ctx.beginPath(); ctx.arc(200, 50, 27, 0, 7); ctx.fill();
      ctx.fillStyle = "#e24a37"; ctx.beginPath(); ctx.moveTo(20, 165); ctx.lineTo(95, 35); ctx.lineTo(175, 165); ctx.fill();
      ctx.fillStyle = "#55a490"; ctx.fillRect(151, 95, 76, 72);
      ctx.fillStyle = "#fff"; ctx.beginPath(); ctx.ellipse(94, 208, 70, 26, 0, 0, 7); ctx.fill();
      ctx.strokeStyle = "#151b28"; ctx.lineWidth = 4; ctx.stroke();
      ctx.fillStyle = "#151b28"; ctx.font = "bold 17px sans-serif"; ctx.fillText("Hello, color!", 45, 214);
    }
    return c.toDataURL("image/png");
  }, kind);
  await page.locator("#fileInput").setInputFiles({ name: `${kind}.png`, mimeType: "image/png", buffer: Buffer.from(dataUrl.split(",")[1], "base64") });
  await done(page);
}

async function raster(page) {
  return page.evaluate(async () => {
    const img = document.querySelector("#svgPreview img");
    await img.decode();
    const canvas = document.createElement("canvas");
    canvas.width = state.sourceWidth; canvas.height = state.sourceHeight;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    let transparent = 0;
    for (let i = 3; i < data.length; i += 4) if (data[i] === 0) transparent++;
    const at = (x, y) => [...data.slice((y * canvas.width + x) * 4, (y * canvas.width + x) * 4 + 4)];
    const centers = Array.from({ length: 64 }, (_, i) => at((i % 8) * 32 + 16, Math.floor(i / 8) * 32 + 16));
    return { transparent, centers, corner: at(0, 0), hole: at(128, 128), detail: at(60, 60), speckle: at(120, 120) };
  });
}

async function main() {
  await fs.mkdir(output, { recursive: true });
  const server = createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch();
  const errors = [];
  const remoteRequests = [];
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true,
    permissions: ["clipboard-read", "clipboard-write"] });
  let workerCount = 0;
  try {
    const page = await context.newPage();
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
    page.on("worker", () => workerCount++);
    page.on("request", (request) => {
      if (!request.url().startsWith(origin) && !/^(blob:|data:)/.test(request.url())) remoteRequests.push(request.url());
    });
    await page.goto(origin);
    await done(page);
    assert.equal(await page.locator("#backgroundToggle").isChecked(), false);
    assert.equal(await page.evaluate(() => state.workerAvailable), true);
    console.log("PASS: bundled app and worker render the sample without external services");

    await set(page, "presetSelect", "fidelity");
    await set(page, "smoothRange", "0");
    await fixture(page, "swatches");
    const expected = Array.from({ length: 64 }, (_, i) => [(i % 4) * 85, (Math.floor(i / 4) % 4) * 85, Math.floor(i / 16) * 85, 255]);
    for (const engine of ["native", "imagetracer"]) {
      await set(page, "engineSelect", engine);
      assert.equal(await page.locator("#paletteCount").innerText(), "64");
      const sampled = await raster(page);
      assert.deepEqual(sampled.centers, expected, `${engine}: 64 swatch colors`);
      assert.equal(sampled.transparent, 0, `${engine}: opaque swatches have no transparent pixels`);
    }
    await set(page, "engineSelect", "native");
    await set(page, "modeSelect", "logo");
    assert.equal(await page.locator("#paletteCount").innerText(), "64");
    assert.deepEqual((await raster(page)).centers, expected);
    console.log("PASS: both engines rasterize all 64 colors exactly; logo mode honors the chosen count");

    await set(page, "modeSelect", "color");
    await fixture(page, "denoise");
    await set(page, "edgeSelect", "none");
    await set(page, "denoiseRange", "8");
    await set(page, "smoothRange", "1.2");
    for (const engine of ["native", "imagetracer"]) {
      await set(page, "engineSelect", engine);
      const result = await raster(page);
      assert.deepEqual(result.speckle, [226, 74, 55, 255]);
      assert.equal(result.transparent, 0, `${engine}: denoise and fitting retain opaque coverage`);
    }
    console.log("PASS: denoise and smoothing merge a tiny color island without transparent holes");

    await fixture(page, "transparent");
    await set(page, "denoiseRange", "0");
    for (const engine of ["native", "imagetracer"]) {
      await set(page, "engineSelect", engine);
      const result = await raster(page);
      assert.equal(result.corner[3], 0);
      assert.equal(result.hole[3], 0);
      assert.deepEqual(result.detail, [255, 255, 255, 255]);
    }
    console.log("PASS: smoothing keeps transparent outside edges and holes, with enclosed white details intact");

    await fixture(page, "comic");
    await set(page, "presetSelect", "comic");
    await set(page, "engineSelect", "native");
    for (const method of ["oklab", "rgb", "median-cut", "octree", "popularity"]) {
      await set(page, "quantizerSelect", method);
      assert.ok(Number(await page.locator("#pathCount").innerText()) > 0);
    }
    for (const method of ["rdp", "visvalingam", "radial", "none"]) await set(page, "simplifierSelect", method);
    for (const method of ["sobel", "canny", "scharr", "prewitt"]) await set(page, "edgeSelect", method);
    for (const method of ["unsharp", "laplacian", "none"]) await set(page, "sharpenSelect", method);
    await set(page, "modeSelect", "mono");
    assert.equal(await page.locator("#engineSelect").isDisabled(), true);
    await set(page, "backgroundToggle", false);
    assert.equal((await raster(page)).corner[3], 255);
    await set(page, "modeSelect", "color");
    await set(page, "presetSelect", "comic");
    console.log("PASS: every quantizer, native simplifier, edge mask, sharpening filter and monochrome mode runs");

    const addon = (id, kind, run) => `const clamp=1; VectorMintPlugins.register({id:'${id}',label:'${id}',kind:'${kind}',run:${run}});`;
    await page.locator(".addon-panel summary").click();
    await page.locator("#addonInput").setInputFiles([
      { name: "palette.js", mimeType: "text/javascript", buffer: Buffer.from(addon("fixed-palette", "quantizer", "()=>[[17,34,51]]")) },
      { name: "copy.js", mimeType: "text/javascript", buffer: Buffer.from(addon("copy-filter", "sharpen", "({pixels})=>new Uint8ClampedArray(pixels)")) },
    ]);
    await page.waitForFunction(() => document.getElementById("addonCount").textContent === "2");
    await done(page);
    await set(page, "quantizerSelect", "plugin:fixed-palette");
    await set(page, "sharpenSelect", "plugin:copy-filter");
    assert.deepEqual((await raster(page)).centers[0], [17, 34, 51, 255]);
    assert.equal(await page.evaluate(() => state.workerAvailable), true);
    await page.evaluate(() => {
      window.pendingAddon = loadAddons([{ name: "slow.js", size: 100,
        text: () => new Promise((resolve) => { window.releaseAddonRead = resolve; }) }]);
    });
    await page.locator("#clearAddonsButton").click();
    await done(page);
    await page.evaluate(async () => {
      releaseAddonRead("VectorMintPlugins.register({id:'late-load',kind:'quantizer',label:'Late',run:()=>[[1,2,3]]});");
      await pendingAddon;
      delete window.pendingAddon; delete window.releaseAddonRead;
    });
    assert.equal(await page.locator("#addonCount").innerText(), "0");
    assert.equal(await page.evaluate(() => VectorMintPlugins.list().length), 0);
    console.log("PASS: local add-ons run together in the worker; removal cancels pending imports");

    await set(page, "presetSelect", "comic");
    await set(page, "engineSelect", "imagetracer");
    assert.equal(await page.locator("#simplifierSelect").isDisabled(), true);
    assert.equal(await page.locator("#curveToggle").isDisabled(), true);
    await page.locator(".controls").evaluate((panel) => { panel.scrollTop = 0; });
    await page.screenshot({ path: path.join(output, "vectormint-desktop.png") });
    const downloadPromise = page.waitForEvent("download");
    await page.locator("#downloadButton").click();
    const download = await downloadPromise;
    assert.equal(download.suggestedFilename(), "comic.svg");
    await download.saveAs(path.join(output, "comic.svg"));
    assert.equal(await fs.readFile(path.join(output, "comic.svg"), "utf8"), await page.evaluate(() => state.latestSvg));
    await page.locator("#copyButton").click();
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), await page.evaluate(() => state.latestSvg));
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    console.log("PASS: preview, downloaded SVG and clipboard contain the same vector result");

    const mobile = await context.newPage();
    await mobile.setViewportSize({ width: 390, height: 844 });
    await mobile.goto(origin); await done(mobile);
    assert.equal(await mobile.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    await mobile.screenshot({ path: path.join(output, "vectormint-mobile.png"), fullPage: true });
    await mobile.close();
    const offline = await context.newPage();
    await offline.goto(pathToFileURL(path.resolve(__dirname, "../index.html")).href);
    await done(offline);
    assert.equal(await offline.evaluate(() => state.workerAvailable), false);
    await set(offline, "engineSelect", "imagetracer");
    await offline.close();
    assert.ok(workerCount > 5);
    assert.deepEqual(remoteRequests, []);
    assert.deepEqual(errors, []);
    console.log("PASS: mobile layout, file:// fallback, no browser errors, and no external requests");
    console.log(`Browser verification complete. Screenshots and SVG: ${output}`);
  } finally {
    await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
