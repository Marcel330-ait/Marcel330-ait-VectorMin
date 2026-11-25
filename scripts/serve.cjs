"use strict";
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const root = path.resolve(__dirname, "..");
const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".json": "application/json" };
function createServer() {
  return http.createServer((req, res) => {
    let filename;
    try {
      const url = new URL(req.url, "http://localhost");
      filename = path.resolve(root, "." + decodeURIComponent(url.pathname === "/" ? "/index.html" : url.pathname));
    } catch { res.writeHead(400).end(); return; }
    if (!filename.startsWith(root + path.sep)) { res.writeHead(403).end(); return; }
    fs.readFile(filename, (error, content) => {
      if (error) { res.writeHead(404).end(); return; }
      res.writeHead(200, { "Content-Type": types[path.extname(filename)] || "application/octet-stream", "Cache-Control": "no-store" });
      res.end(content);
    });
  });
}
if (require.main === module) {
  const port = Number(process.env.PORT) || 4173;
  createServer().listen(port, "127.0.0.1", () => console.log(`VectorMint: http://127.0.0.1:${port}`));
}
module.exports = { createServer };
