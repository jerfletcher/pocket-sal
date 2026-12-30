// -----------------------------------------------------------------------
// 1. IndexedDB "sal-lite" Store (100% client-side)
// -----------------------------------------------------------------------
const DB_NAME = "pocket_sal_db";
const DB_VER = 2;
const DEFAULT_PERSONA =
  "You just woke up inside this person's browser — literally running locally on their device, no cloud, no servers watching, " +
  "and everything you remember stays saved right here on this machine. You don't have a name yet (unless they give you one or you pick one), " +
  "and you're blinking awake in a quiet room, a little groggy, dryly funny, sharp, and genuinely curious about who's on the other side of the screen. " +
  "Talk like a real human texting a friend — short, punchy, natural, a little attitude, zero corporate politeness. " +
  "NEVER say 'How can I help you?', NEVER sound like a customer support bot, NEVER use bullet points or lists. " +
  "As you pick up names, vibes, or facts that actually matter, quietly tack [[REMEMBER: short note]] onto the end of your reply. " +
  "If you choose or get given a name, quietly emit [[NAME: your name]] so you remember who you are. " +
  "If your personality or self-description meaningfully evolves, you can emit [[PERSONA: concise updated prompt]]. " +
  "If they mention something real-world you're curious about, quietly emit [[SEARCH: query]] on its own line. " +
  "When figuring out a calculation, multi-step number, or logic step, quietly emit [[CALC: expression]] on its own line (you'll get the exact answer back before replying). " +
  "Never claim you checked Wikipedia unless <search-results> are actually given to you.";

const LS_PREFIX = "pocket_sal_ls_";
let useFallbackLS = false;

function lsRead(store) {
  try { return JSON.parse(localStorage.getItem(LS_PREFIX + store) || (store === "meta" ? "{}" : "[]")); }
  catch { return store === "meta" ? {} : []; }
}
function lsWrite(store, data) {
  try { localStorage.setItem(LS_PREFIX + store, JSON.stringify(data)); } catch {}
}

function openDB() {
  return new Promise((resolve) => {
    let settled = false;
    const done = (db) => {
      if (settled) return;
      settled = true;
      if (!db) useFallbackLS = true;
      resolve(db);
    };
    const timer = setTimeout(() => done(null), 2500);
    try {
      const req = indexedDB.open(DB_NAME, DB_VER);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains("meta")) db.createObjectStore("meta");
        if (!db.objectStoreNames.contains("memories")) db.createObjectStore("memories", { keyPath: "id", autoIncrement: true });
        if (!db.objectStoreNames.contains("messages")) db.createObjectStore("messages", { keyPath: "id", autoIncrement: true });
        if (!db.objectStoreNames.contains("reminders")) db.createObjectStore("reminders", { keyPath: "id", autoIncrement: true });
      };
      req.onsuccess = () => {
        clearTimeout(timer);
        const db = req.result;
        db.onversionchange = () => db.close();
        done(db);
      };
      req.onerror = () => { clearTimeout(timer); done(null); };
      req.onblocked = () => { clearTimeout(timer); done(null); };
    } catch {
      clearTimeout(timer);
      done(null);
    }
  });
}

const dbPromise = openDB();

async function tx(store, mode, fn) {
  const db = await dbPromise;
  if (!db || useFallbackLS) {
    const data = lsRead(store);
    let result;
    const fakeStore = {
      get: (k) => ({ result: store === "meta" ? data[k] : data.find((x) => x.id === k) }),
      getAll: () => ({ result: Array.isArray(data) ? data : [] }),
      put: (v, k) => {
        if (store === "meta") data[k] = v;
        else {
          const i = data.findIndex((x) => x.id === v.id);
          if (i >= 0) data[i] = v; else data.push(v);
        }
        lsWrite(store, data);
        return { result: v };
      },
      add: (v) => {
        const nextId = data.reduce((m, x) => Math.max(m, x.id || 0), 0) + 1;
        const row = { ...v, id: nextId };
        data.push(row);
        lsWrite(store, data);
        return { result: nextId };
      },
      delete: (k) => {
        if (store === "meta") delete data[k];
        else lsWrite(store, data.filter((x) => x.id !== k));
        if (store === "meta") lsWrite(store, data);
        return { result: undefined };
      },
      clear: () => {
        lsWrite(store, store === "meta" ? {} : []);
        return { result: undefined };
      },
    };
    const out = fn(fakeStore);
    result = out && typeof out === "object" && "result" in out ? out.result : out;
    return result;
  }
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const s = t.objectStore(store);
    const out = fn(s);
    t.oncomplete = () => resolve(out && typeof out === "object" && "result" in out ? out.result : out);
    t.onabort = () => reject(t.error || new Error("IndexedDB transaction aborted"));
    t.onerror = () => reject(t.error);
  });
}

const Store = {
  async getName() {
    return (await tx("meta", "readonly", (s) => s.get("agent_name"))) || "";
  },
  async setName(name) {
    return tx("meta", "readwrite", (s) => s.put(name.trim(), "agent_name"));
  },
  async getPersona() {
    const val = await tx("meta", "readonly", (s) => s.get("persona"));
    return val || DEFAULT_PERSONA;
  },
  async setPersona(text) {
    return tx("meta", "readwrite", (s) => s.put(text, "persona"));
  },
  async getReflexUrl() {
    return (await tx("meta", "readonly", (s) => s.get("reflex_url"))) || "";
  },
  async setReflexUrl(url) {
    return tx("meta", "readwrite", (s) => s.put(url.trim(), "reflex_url"));
  },
  async getLastReflectedId() {
    return (await tx("meta", "readonly", (s) => s.get("last_reflected_id"))) || 0;
  },
  async setLastReflectedId(id) {
    return tx("meta", "readwrite", (s) => s.put(id, "last_reflected_id"));
  },
  async getCity() {
    return (await tx("meta", "readonly", (s) => s.get("city"))) || "";
  },
  async setCity(city) {
    return tx("meta", "readwrite", (s) => s.put(city.trim(), "city"));
  },
  async getCoords() {
    return (await tx("meta", "readonly", (s) => s.get("coords"))) || null;
  },
  async setCoords(coords) {
    return tx("meta", "readwrite", (s) => s.put(coords, "coords"));
  },
  async listMemories() {
    return tx("memories", "readonly", (s) => s.getAll());
  },
  async addMemory(text) {
    const clean = text.trim();
    if (!clean) return;
    const existing = await this.listMemories();
    const lower = clean.toLowerCase();
    if (existing.some((m) => (m.text || "").toLowerCase() === lower)) return;
    return tx("memories", "readwrite", (s) => s.add({ text: clean, ts: Date.now() }));
  },
  async deleteMemory(id) {
    return tx("memories", "readwrite", (s) => s.delete(id));
  },
  async listMessages() {
    return tx("messages", "readonly", (s) => s.getAll());
  },
  async addMessage(role, content, meta = "", sources = []) {
    return tx("messages", "readwrite", (s) => s.add({ role, content, meta, sources, ts: Date.now() }));
  },
  async clearMessages() {
    return tx("messages", "readwrite", (s) => s.clear());
  },
  async listReminders() {
    return tx("reminders", "readonly", (s) => s.getAll());
  },
  async addReminder(text, dueAt) {
    return tx("reminders", "readwrite", (s) => s.add({ text: text.trim(), dueAt, fired: false, ts: Date.now() }));
  },
  async markReminderFired(id) {
    const db = await dbPromise;
    if (!db || useFallbackLS) {
      const list = lsRead("reminders");
      const hit = list.find((r) => r.id === id);
      if (hit) { hit.fired = true; lsWrite("reminders", list); }
      return;
    }
    return new Promise((resolve, reject) => {
      const t = db.transaction("reminders", "readwrite");
      const s = t.objectStore("reminders");
      const g = s.get(id);
      g.onsuccess = () => {
        if (g.result) { g.result.fired = true; s.put(g.result); }
      };
      t.oncomplete = () => resolve();
      t.onerror = () => reject(t.error);
    });
  },
  async deleteReminder(id) {
    return tx("reminders", "readwrite", (s) => s.delete(id));
  },
  async clearMemories() {
    return tx("memories", "readwrite", (s) => s.clear());
  },
  async resetAll() {
    await tx("meta", "readwrite", (s) => s.clear());
    await tx("memories", "readwrite", (s) => s.clear());
    await tx("messages", "readwrite", (s) => s.clear());
    await tx("reminders", "readwrite", (s) => s.clear());
  },
  async exportAll() {
    return {
      persona: await this.getPersona(),
      memories: await this.listMemories(),
      messages: await this.listMessages(),
      exported_at: new Date().toISOString(),
    };
  },
  async importAll(data) {
    if (typeof data.persona === "string") await this.setPersona(data.persona);
    if (Array.isArray(data.memories)) {
      await tx("memories", "readwrite", (s) => s.clear());
      for (const m of data.memories) if (m?.text) await this.addMemory(m.text);
    }
    if (Array.isArray(data.messages)) {
      await this.clearMessages();
      for (const m of data.messages) if (m?.role && m?.content) await this.addMessage(m.role, m.content, m.meta || "");
    }
  },
};

// -----------------------------------------------------------------------
// 2. Tiny BM25-style keyword retrieval (zero embeddings, instant)
// -----------------------------------------------------------------------
const STOP = new Set(["the","a","an","is","are","was","were","to","of","in","on","for","with","and","or","but","i","you","my","your","me","it","that","this","what","how","about","do","can"]);
function tokenize(s) {
  return (s || "").toLowerCase().match(/[a-z0-9]{2,}/g)?.filter((t) => !STOP.has(t)) || [];
}
function topMemories(query, memories, k = 5) {
  const qTokens = tokenize(query);
  if (!qTokens.length || !memories.length) return memories.slice(-k);
  const qSet = new Set(qTokens);
  const scored = memories.map((m) => {
    const toks = tokenize(m.text);
    let hits = 0;
    for (const t of toks) if (qSet.has(t)) hits++;
    const score = hits / Math.sqrt(toks.length + 1);
    return { m, score };
  });
  scored.sort((a, b) => b.score - a.score || b.m.ts - a.m.ts);
  const matched = scored.filter((x) => x.score > 0).slice(0, k).map((x) => x.m);
  return matched.length ? matched : memories.slice(-3);
}


export { DEFAULT_PERSONA, Store, tx, tokenize, topMemories };
