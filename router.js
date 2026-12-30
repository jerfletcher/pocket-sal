import { CONFIG, CHAT_PROTOTYPES } from "./config.js";
import { Store, tx } from "./store.js";
import { TOOLS, TOOL_MAP, extractDurableFact, extractReminder } from "./tools.js";

const MODELS = [
  {
    id: "Llama-3.2-1B-Instruct-q4f16_1-MLC",
    name: "Llama 3.2 1B",
    desc: "non-thinking, best chat (default)",
    size: "~700 MB",
    thinking: false,
    default: true,
  },
  {
    id: "LFM2.5-1.2B-Instruct-q4f16_1-MLC",
    name: "LFM 2.5 1.2B",
    desc: "non-thinking, edge instruct",
    size: "~750 MB",
    thinking: false,
  },
  {
    id: "gemma-4-E2B-it-q4f16_1-MLC",
    name: "Gemma 4 E2B",
    desc: "non-thinking, flagship/laptop",
    size: "~1.2 GB",
    thinking: false,
  },
  {
    id: "Qwen3.5-0.8B-q4f16_1-MLC",
    name: "Qwen 3.5 0.8B",
    desc: "thinking, smallest",
    size: "~426 MB",
    thinking: true,
  },
];
const MODEL_MAP = Object.fromEntries(MODELS.map((m) => [m.id, m]));

const neuralRouter = {
  pipe: null,
  protoVecs: null,
  loading: false,
  ready: false,
  async load() {
    if (this.ready || this.loading) return;
    const enabled = (await tx("meta", "readonly", (s) => s.get("neural_router"))) !== false;
    if (!enabled) {
      document.getElementById("routerStatus").textContent = "Basic mode";
      return;
    }
    this.loading = true;
    document.getElementById("routerStatus").textContent = "Warming up…";
    try {
      const { pipeline } = await import("https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.4.0");
      this.pipe = await pipeline("feature-extraction", CONFIG.routerModelId, {
        dtype: "q8",
        device: "wasm",
      });
      this.protoVecs = {};
      const banks = [...TOOLS.map((t) => [t.id, t.prototypes]), ["chat", CHAT_PROTOTYPES]];
      for (const [intent, examples] of banks) {
        const vecs = [];
        for (const ex of examples) {
          const out = await this.pipe(ex, { pooling: "mean", normalize: true });
          vecs.push(Array.from(out.data));
        }
        this.protoVecs[intent] = vecs;
      }
      const stillOn = (await tx("meta", "readonly", (s) => s.get("neural_router"))) !== false;
      if (!stillOn) {
        document.getElementById("routerStatus").textContent = "Basic mode";
        return;
      }
      this.ready = true;
      document.getElementById("routerStatus").textContent = "Ready";
      document.getElementById("routerStatus").className = "badge ok";
    } catch {
      document.getElementById("routerStatus").textContent = "Basic mode";
    } finally {
      this.loading = false;
    }
  },
  async classify(text) {
    if (!this.ready || !this.pipe) return null;
    const out = await this.pipe(text, { pooling: "mean", normalize: true });
    const q = Array.from(out.data);
    let chatScore = -1;
    const raw = [];
    for (const [intent, vecs] of Object.entries(this.protoVecs)) {
      let maxSim = -1;
      for (const v of vecs) {
        let dot = 0;
        for (let i = 0; i < q.length; i++) dot += q[i] * v[i];
        if (dot > maxSim) maxSim = dot;
      }
      if (intent === "chat") chatScore = maxSim;
      else raw.push({ intent, score: maxSim });
    }
    const scores = raw
      .map((s) => ({ ...s, margin: s.score - chatScore }))
      .sort((a, b) => b.score - a.score);
    const best = scores[0] || { intent: "chat", score: chatScore, margin: 0 };
    const hits = scores.filter(
      (s) => s.intent !== "math" && s.score >= CONFIG.toolMinScore && s.margin >= CONFIG.toolMinMargin
    );
    // Avoid spurious wiki overlay when a dedicated live tool already matched unless wiki is clearly stronger
    const hasLive = hits.some((h) => h.intent !== "wiki_search");
    const selected = hasLive ? hits.filter((h) => h.intent !== "wiki_search") : hits;
    if (!selected.length) {
      return { intent: "chat", score: chatScore, chatScore, margin: best.margin, selected: [], scores };
    }
    return { ...selected[0], chatScore, selected, scores };
  },
  async similarity(a, b) {
    if (!this.ready || !this.pipe || !a || !b) return 1;
    const [va, vb] = await Promise.all([
      this.pipe(a, { pooling: "mean", normalize: true }),
      this.pipe(b, { pooling: "mean", normalize: true }),
    ]);
    let dot = 0;
    for (let i = 0; i < va.data.length; i++) dot += va.data[i] * vb.data[i];
    return dot;
  },
};
window.PocketNeuralRouter = neuralRouter;

window.PocketRouter = {
  async route(userText, allMsgs) {
    const result = {
      calls: [],
      fact: extractDurableFact(userText),
      reminder: extractReminder(userText),
      source: "neural",
    };

    // 1. Optional remote sal reflex / clef-flash endpoint (if configured)
    const reflexUrl = await Store.getReflexUrl();
    if (reflexUrl) {
      try {
        const r = await fetch(reflexUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text: userText }),
          signal: AbortSignal.timeout(CONFIG.reflexTimeoutMs),
        });
        if (r.ok) {
          const d = await r.json();
          let applied = false;
          if (Array.isArray(d?.calls)) { result.calls = d.calls; applied = true; }
          else if (d?.searchQuery) { result.calls.push({ id: "wiki_search", arg: String(d.searchQuery) }); applied = true; }
          if (d?.fact) { result.fact = String(d.fact); applied = true; }
          if (applied) result.source = "reflex";
        }
      } catch {
        // Silent fallback when offline/unreachable
      }
    }

    // 2. Exact structured tools first (reminder / pure math expression / explicit URL)
    if (!result.calls.length && !result.reminder) {
      const mathArg = TOOL_MAP.math?.match(userText, allMsgs);
      if (mathArg) {
        result.calls.push({ id: "math", arg: mathArg });
        result.source = "local:math";
      } else {
        const urlArg = TOOL_MAP.link_reader?.match(userText, allMsgs);
        if (urlArg) {
          result.calls.push({ id: "link_reader", arg: urlArg });
          result.source = "local:link_reader";
        }
      }
    }

    // 3. Neural MiniLM multi-label decision engine (overlays every passing tool vs chat)
    if (!result.calls.length && !result.reminder && neuralRouter.ready) {
      const decision = await neuralRouter.classify(userText);
      const picks = decision?.selected || [];
      const labels = [];
      for (const pick of picks) {
        const tool = TOOL_MAP[pick.intent];
        if (!tool) continue;
        const arg = tool.neuralQuery?.(userText, allMsgs) ?? tool.match(userText, allMsgs);
        if (arg !== null && arg !== undefined) {
          result.calls.push({ id: tool.id, arg });
          labels.push(`${pick.intent}(${pick.score.toFixed(2)},+${pick.margin.toFixed(2)})`);
        }
      }
      if (labels.length) {
        result.source = `neural:${labels.join("+")}`;
      } else {
        result.source = decision ? `neural:chat(${decision.chatScore.toFixed(2)})` : "router:offline";
      }
    } else if (!result.calls.length && !result.reminder && !neuralRouter.ready) {
      result.source = "router:offline";
    }

    // Dedupe calls by tool id
    const seen = new Set();
    result.calls = result.calls.filter((c) => c?.id && !seen.has(c.id) && TOOL_MAP[c.id] && seen.add(c.id));
    return result;
  },
};


// -----------------------------------------------------------------------
// 4. Swappable Model Adapter (WebLLM default; swap for Olmicro-1.4B-1.58bit later)
//    Contract: { ready, load(modelId, onProgress), generate(messages, { onToken, signal }) }
// -----------------------------------------------------------------------
const webllmAdapter = {
  engine: null,
  ready: false,
  async load(modelId, onProgress) {
    if (!("gpu" in navigator)) {
      throw new Error("WebGPU is not available in this browser. Try Chrome/Edge desktop or recent Android Chrome.");
    }
    const adapter = await navigator.gpu.requestAdapter();
    if (!adapter) {
      throw new Error("No WebGPU adapter found in this browser.");
    }
    this.modelId = modelId;
    const hasF16 = Boolean(adapter.features?.has("shader-f16"));
    const resolvedId = !hasF16 && modelId.includes("q4f16_1")
      ? modelId.replace("q4f16_1", "q4f32_1")
      : modelId;
    const { CreateMLCEngine } = await import("https://esm.run/@mlc-ai/web-llm");
    let lastErr;
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        this.engine = await CreateMLCEngine(resolvedId, {
          initProgressCallback: (p) => {
            const pct = typeof p.progress === "number" ? Math.round(p.progress * 100) : null;
            const shard = p.text?.match(/\[\d+\/\d+\]/)?.[0] || "";
            if (pct !== null && pct >= 0 && pct <= 100) {
              onProgress?.(`Downloading… ${pct}%${shard ? ` ${shard}` : ""}`);
            } else {
              onProgress?.(p.text || "Loading model…");
            }
          },
        });
        this.ready = true;
        return;
      } catch (err) {
        lastErr = err;
        const msg = String(err?.message || err);
        const transient = /Cache\.add|network|fetch|Failed to load|timeout/i.test(msg);
        if (!transient || attempt === 3) break;
        onProgress?.(`Network hiccup, retrying (${attempt + 1}/3)…`);
        await new Promise((r) => setTimeout(r, 1500 * attempt));
      }
    }
    throw lastErr;
  },
  async generate(messages, { onToken, signal } = {}) {
    const supportsThinking = Boolean(MODEL_MAP[this.modelId]?.thinking);
    const enableThinking = supportsThinking && localStorage.getItem("pocket_thinking") === "1";
    const opts = {
      messages,
      stream: true,
      temperature: CONFIG.temperature,
      max_tokens: enableThinking ? CONFIG.maxTokensThinking : CONFIG.maxTokens,
    };
    if (supportsThinking) opts.extra_body = { enable_thinking: enableThinking };
    const chunks = await this.engine.chat.completions.create(opts);
    let full = "";
    for await (const chunk of chunks) {
      if (signal?.aborted) break;
      const delta = chunk.choices?.[0]?.delta?.content || "";
      if (delta) {
        full += delta;
        onToken?.(delta, full);
      }
    }
    return full;
  },
};
window.PocketAdapter = webllmAdapter;


export { MODELS, MODEL_MAP, neuralRouter, webllmAdapter };
