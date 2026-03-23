# Bulk Background Remover

Remove backgrounds from multiple images at once — entirely in your browser. No uploads, no API keys, no server.

**Live:** https://bulk-background-remover.vercel.app

## Features

- Paste image URLs (separated by spaces or new lines)
- Processes images one at a time with real-time stage indicators
- Runs fully in-browser via WebAssembly (no data leaves your machine)
- Optimized PNG output using lossy quantization (~50% smaller)
- Download results individually or as a ZIP
- Side-by-side before/after preview

## Tech Stack

- React + Vite
- [`@imgly/background-removal`](https://github.com/imgly/background-removal-js) — WASM-based ML inference
- [`upng-js`](https://github.com/photopea/UPNG.js) — PNG quantization
- [`jszip`](https://stuk.github.io/jszip/) — ZIP bundling
- Web Worker for non-blocking UI during processing

## Development

```bash
npm install
npm run dev
```

## Deploy

```bash
npm run build
```

Deploy the `dist` folder to any static hosting provider (Vercel, Netlify, GitHub Pages, etc.).
