"use strict";
importScripts("vendor/imagetracer_v1.2.6.js", "core/color.js", "core/trace.js", "core/filters.js", "core/plugins.js", "core/pipeline.js");
self.onmessage = ({ data }) => {
  try {
    for (const url of data.pluginUrls || []) importScripts(url);
    const start = performance.now();
    const result = VectorMintPipeline.process(data);
    self.postMessage({ token: data.token, result: { ...result, elapsed: performance.now() - start } });
  } catch (error) {
    self.postMessage({ token: data.token, error: error.message || String(error) });
  }
};
