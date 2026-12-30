# Pocket SAL

[![Live Demo](https://img.shields.io/badge/demo-GitHub%20Pages-1a73e8?style=flat-square&logo=github)](https://jerfletcher.github.io/pocket-sal/)
[![Deploy Pages](https://github.com/jerfletcher/pocket-sal/actions/workflows/pages.yml/badge.svg)](https://github.com/jerfletcher/pocket-sal/actions/workflows/pages.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-green?style=flat-square)](./LICENSE)
[![WebGPU](https://img.shields.io/badge/runtime-WebGPU%20%2B%20WASM-7c3aed?style=flat-square)](https://webgpu.io/)
[![Zero Backend](https://img.shields.io/badge/backend-none%20(100%25%20local)-0f172a?style=flat-square)](#)

A **zero-backend, browser-native AI companion PWA** that pairs a small local **WebGPU LLM** (`Llama-3.2-1B-Instruct` by default, plus `Qwen3.5-0.8B`, `LFM2.5-1.2B-Instruct`, and `gemma-4-E2B-it`) with a separate **23 MB WASM System 0 neural decision router** (`all-MiniLM-L6-v2`), concurrent live CORS tools, deterministic math, and persistent on-device memory.

Everything runs on your device and deploys as a static site via Vite + GitHub Pages. No server, no API keys, no accounts, no telemetry.

**[Try the live demo →](https://jerfletcher.github.io/pocket-sal/)**

---

## Why This Is Novel

Most browser-LLM demos are a bare chat box wrapping WebLLM. **Pocket SAL** explores what happens when you give a tiny 1B on-device model the *harness* of a real agent — entirely inside static browser APIs:

1. **Dual-model System 0 + System 1 in one static tab:**
   - **System 0 (Decision Router):** `Xenova/all-MiniLM-L6-v2` (`q8`, ~23 MB WASM) scores every tool independently against plain chat (`score >= 0.35 && margin >= 0.18`). Multi-label overlay means combined prompts like *"weather in Seattle and latest world news"* fire **both** tools concurrently — zero regex intent fallback.
   - **System 1 (Chat Model):** `@mlc-ai/web-llm` on WebGPU (auto-falls back from `q4f16_1` → `q4f32_1` when `shader-f16` isn't supported).
2. **Concurrent live tool fan-out (`Promise.allSettled`):**
   - Declarative `TOOLS` registry in [`tools.js`](./tools.js) — add one object to register a new source with both the neural router and parallel runner.
   - Built-in keyless CORS tools: **Weather** (Open-Meteo + optional GPS), **Hacker News** (Algolia), **World News** (BBC World via rss2json), **TV Shows** (TVMaze), **Wikipedia**, and **deterministic math** (`safeCalc`, pure JS, no `eval`).
3. **Bounded 2-step reasoning loop without a thinking model:**
   - A 1B instruct model can emit `[[CALC: ...]]` and/or `[[SEARCH: ...]]` up to 2 extra steps, getting exact answers back before replying.
4. **Living on-device memory & self-naming (`sal`-lite):**
   - IndexedDB store (with automatic 2.5s timeout → `localStorage` fallback so wedged mobile WebViews never hang on boot).
   - BM25 keyword retrieval (top 5 memories injected per turn), `[[REMEMBER: fact]]`, background reflection journaling, `[[NAME: ...]]` / `[[PERSONA: ...]]` self-updates, and local reminders + notifications.
5. **In-browser A/B benchmark:**
   - Open `⋯` → **Run A/B Eval (raw vs me)** to benchmark your loaded WebGPU model *against itself* (bare chat prompt vs full Pocket SAL loop) on 20 non-coding questions right on your phone or laptop.
6. **Swappable runtime adapter:**
   - `window.PocketAdapter` (`{ ready, load(modelId, onProgress), generate(messages, { onToken, signal }) }`) makes it easy to swap WebLLM for a future custom runtime (e.g., `Olmicro-1.4B-1.58bit` WebGPU/WASM).

---

## Architecture

```text
User message
   │
   ├──► Exact math / reminder check
   ├──► Optional remote reflex endpoint (clef-flash, if configured)
   └──► MiniLM-L6-v2 WASM router (multi-label, margin vs chat)
            │
            ▼ (Promise.allSettled — concurrent)
   [weather | hacker_news | world_news | tv_show | wiki_search | safeCalc]
            │
            ▼
   WebGPU LLM (Llama-3.2-1B-Instruct / SmolLM2-360M / Qwen2.5-1.5B)
   + BM25 top-5 memories + ambient <now> block
            │
            ▼ (bounded max 2 steps)
   [[CALC: ...]] / [[SEARCH: ...]]  ──►  final reply
   [[NAME: ...]] / [[PERSONA: ...]] / [[REMEMBER: ...]]  ──►  local store
```

---

## Measured Evaluation (Early Baseline)

Tested via [`eval_ab.py`](./eval_ab.py) in headless Chrome exercising the real `router.js`, `tools.js`, and `app.js` pipeline against local model **`think`** (30B baseline — larger than the browser 1B default):

| Slice | RAW | Pocket SAL | Delta |
| :--- | :---: | :---: | :---: |
| Trivia (TriviaQA-style) | 5/5 | 5/5 | +0 |
| Math (GSM8K-style) | 5/5 | 4/5 | -1 |
| Live / FreshQA | 0/5 | 5/5 | **+5** |
| Abstention / Idioms | 5/5 | 5/5 | +0 |
| **Total** | **15/20** | **19/20** | **+4** |

- **Routing intent accuracy:** 20/20 (including multi-label `hacker_news + world_news` overlay, Seattle weather city extraction, and 0 false positives on `"under the weather"` / `"2020-2024 tires"`).
- **Note:** true `Llama-3.2-1B-Instruct` raw vs Pocket SAL numbers can be measured directly on your own GPU via **`⋯` → `Run A/B Eval (raw vs me)`** (and PRs with real phone/laptop benchmark tables are welcome).

---

## Privacy & Data

- All personas, memories, chat history, and reminders stay **100% on-device** (IndexedDB with `localStorage` fallback).
- Model weights cache locally in browser storage.
- External requests are only made directly from your browser to keyless public APIs when you enable/trigger them (Open-Meteo, Algolia HN, rss2json/BBC World, TVMaze, Wikipedia, and CDN model downloads).
- **`Reset Everything`** wipes IndexedDB, Cache Storage, service workers, and reloads fresh.

---

## Project Layout

| File | Purpose |
| :--- | :--- |
| `index.html` | Minimal texting-first PWA shell |
| `styles.css` | Material-inspired light/dark theme with responsive touch controls |
| `store.js` | IndexedDB v2 + `localStorage` fallback, BM25 retrieval, `DEFAULT_PERSONA`, export/import |
| `tools.js` | Declarative `TOOLS` registry, `safeCalc`, ambient `<now>` context, CORS API helpers |
| `router.js` | Multi-label `MiniLM-L6-v2` WASM router + swappable `window.PocketAdapter` (`@mlc-ai/web-llm`, `f16` → `f32` fallback) |
| `app.js` | UI wiring, concurrent runner, bounded 2-step tool loop, reminders, reflection, self-naming |
| `eval_browser.js` | Zero-backend in-browser A/B benchmark (`raw` vs `Pocket SAL`) |
| `eval_ab.py` | Headless/headed Playwright A/B harness against any OpenAI-compatible endpoint |
| `public/` | `manifest.json`, `icon.svg`, `sw.js` |

---

## Local Development & Build

Requires Node.js 20+.

```bash
npm install
npm run dev       # local Vite dev server
npm run build     # outputs content-hashed static bundle to dist/
npm run preview   # preview dist/ locally
```

Deployments run automatically on push to `main` via [`.github/workflows/pages.yml`](./.github/workflows/pages.yml) — every build emits content-hashed assets so mobile browsers never serve mismatched cached modules.

---

## Roadmap

- Swap in a tiny custom ternary/BitNet decision engine (15–30 MB WASM) and `Olmicro-1.4B-1.58bit` chat runtime.
- Optional LAN/remote `sal reflex` / `clef-flash` bridge for heavier reasoning while keeping local-first UX.
- Additional keyless CORS tools and community-submitted `1B` in-browser A/B benchmark results.

## License

[MIT](./LICENSE) © 2026 Jeremy Fletcher
