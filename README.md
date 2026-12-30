# Pocket SAL

Single-file, zero-backend **WebGPU character chat** with **on-device `sal`-lite memory (IndexedDB + BM25)** and **keyless Wikipedia search** — runs completely in your browser on GitHub Pages.

## Features
- **100% local:** personas, memories, and chat history live in IndexedDB (JSON export/import included). Zero backend, zero accounts, zero tracking.
- **Swappable model adapter:** `window.PocketAdapter` exposes `{ ready, load(modelId, onProgress), generate(messages, { onToken, signal }) }`. Ships with `@mlc-ai/web-llm` so you can test today (`SmolLM2 360M`, `Llama 3.2 1B`, `Qwen 2.5 1.5B`) and swap in a custom runtime later (e.g., `Olmicro-1.4B-1.58bit` WebGPU/WASM).
- **`sal`-lite memory:** pinned character persona + BM25 keyword retrieval (top 5 memories injected per turn) + `[[REMEMBER: fact]]` auto-save.
- **Zero-backend search:** handles `[[SEARCH: query]]` via the CORS-enabled Wikipedia API (no iframes, no API keys).

## Local dev
Any static server works:
```bash
python3 -m http.server 8000
```
Then open `http://localhost:8000` in a WebGPU-capable browser (Chrome/Edge desktop or recent Android Chrome).
