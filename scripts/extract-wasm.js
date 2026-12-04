const fs = require('fs');
const path = require('path');

// 1. Extract RNNoise v0.2 WebAssembly binary
const srcPath = path.join(__dirname, '..', 'node_modules', '@jitsi', 'rnnoise-wasm', 'dist', 'rnnoise-sync.js');
const outDir = path.join(__dirname, '..', 'public', 'assets');
const outPath = path.join(outDir, 'rnnoise-v2.wasm');

if (!fs.existsSync(srcPath)) {
  console.error('[extract-wasm] Source not found:', srcPath);
  process.exit(1);
}

const content = fs.readFileSync(srcPath, 'utf8');
const match = content.match(/data:application\/octet-stream;base64,([A-Za-z0-9+/=]+)/);
if (!match) {
  console.error('[extract-wasm] Could not find embedded WASM base64 payload in rnnoise-sync.js');
  process.exit(1);
}

const wasmBuffer = Buffer.from(match[1], 'base64');
if (wasmBuffer.length < 8 || wasmBuffer[0] !== 0x00 || wasmBuffer[1] !== 0x61 || wasmBuffer[2] !== 0x73 || wasmBuffer[3] !== 0x6d) {
  console.error('[extract-wasm] Invalid WebAssembly binary header');
  process.exit(1);
}

fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(outPath, wasmBuffer);
console.log(`[extract-wasm] Extracted RNNoise v0.2 WASM (${(wasmBuffer.length / 1024).toFixed(1)} KB) -> ${outPath}`);

// 2. Vendor Leaflet 1.9.4 static assets for serverless GitHub Pages compatibility
const leafletSrc = path.join(__dirname, '..', 'node_modules', 'leaflet', 'dist');
const leafletDest = path.join(__dirname, '..', 'public', 'vendor', 'leaflet');
if (fs.existsSync(leafletSrc)) {
  fs.mkdirSync(leafletDest, { recursive: true });
  for (const file of ['leaflet.js', 'leaflet.css']) {
    const from = path.join(leafletSrc, file);
    const to = path.join(leafletDest, file);
    if (fs.existsSync(from)) fs.copyFileSync(from, to);
  }
  console.log(`[extract-wasm] Vendored Leaflet 1.9.4 -> ${leafletDest}`);
}
