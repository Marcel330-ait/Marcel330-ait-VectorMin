(function (root) {
  "use strict";
  const kinds = new Set(["quantizer", "tracer", "simplifier", "sharpen", "edge"]);
  const algorithms = new Map();
  const api = {
    register(algorithm) {
      if (!algorithm || !kinds.has(algorithm.kind) || !/^[a-z][a-z0-9-]{1,47}$/.test(algorithm.id) ||
          typeof algorithm.label !== "string" || !algorithm.label.trim() || algorithm.label.length > 100 ||
          typeof algorithm.run !== "function") {
        throw new Error("Invalid add-on: provide kind, id, label, and run().");
      }
      const key = `${algorithm.kind}:${algorithm.id}`;
      if (algorithms.has(key)) throw new Error(`Add-on already registered: ${algorithm.id}`);
      algorithms.set(key, Object.freeze({ ...algorithm }));
    },
    get(kind, id) { return algorithms.get(`${kind}:${id}`); },
    list() { return [...algorithms.values()]; },
    clear() { algorithms.clear(); },
    restore(entries) {
      algorithms.clear();
      for (const entry of entries) api.register(entry);
    },
  };
  root.VectorMintPlugins = Object.freeze(api);
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(globalThis);
