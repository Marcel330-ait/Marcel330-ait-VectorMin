// Load this file from VectorMint's Add-ons menu. Runs locally for this session.
VectorMintPlugins.register({
  kind: "sharpen",
  id: "gentle-contrast",
  label: "柔和对比 / Gentle contrast (example)",
  run({ pixels, amount }) {
    const result = new Uint8ClampedArray(pixels);
    const gain = 1 + Math.max(0, Math.min(2, amount)) * 0.15;
    for (let i = 0; i < result.length; i += 4) {
      if (!result[i + 3]) continue;
      for (let channel = 0; channel < 3; channel++) result[i + channel] = 128 + (result[i + channel] - 128) * gain;
    }
    return result;
  },
});
