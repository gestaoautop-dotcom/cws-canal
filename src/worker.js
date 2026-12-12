// CWS · Estúdio — API de aprovação de ideias (Cloudflare Worker + D1)
import SEED from "./seed.json";

const json = (d, s = 200) => new Response(JSON.stringify(d), { status: s, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
const STATUS = { approve: "approved", reject: "rejected", fix: "fix", refine: "refine" };
const ADJUST = new Set(["fix", "refine", "note"]);

// CAROLINE_EDITORIAL — o mesmo pedido que o app manda ao Claude
function buildPrompt(it, kind, note, prefs) {
  const cur = { title: it.title, thumb: it.thumb, format: it.format, duration: it.duration, summary: it.summary, sections: it.sections };
  return `Você é a direção editorial do canal de YouTube CWS, um canal de curiosidade autoral da Caroline. Aplique o pedido dela à proposta editorial abaixo e devolva a proposta revisada.

Regras:
- Faça exatamente o que ela pediu e preserve o resto. Não reescreva o que não foi pedido.
- Não invente opiniões, experiências ou características pessoais da Caroline.
- Não invente fatos, datas ou números. Se o pedido exigir um fato que você não pode confirmar, escreva "(a verificar)" ao lado.
- Tom natural, inteligente, curioso, sem frases genéricas, sensacionalismo ou linguagem artificial. Português do Brasil.
- "thumb" é o texto da miniatura: curto (até 30 caracteres), impactante, em maiúsculas.

Tipo de pedido: ${kind === "refine" ? "refinar (melhorar/aprofundar)" : kind === "fix" ? "corrigir" : "observação"}
Pedido da Caroline: ${note}
Nota que ela deu à proposta (1 a 5): ${it.rating || "sem nota"}
Pedidos anteriores dela, para respeitar o estilo:
${prefs || "(nenhum ainda)"}

Proposta atual (JSON):
${JSON.stringify(cur)}

Responda somente com um objeto JSON com as chaves: title, thumb, format, duration, summary, sections (lista de {"h","t"}), changes (uma frase curta dizendo o que você mudou).`;
}

async function revise(env, it, kind, note, prefs) {
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "content-type": "application/json", "x-api-key": env.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01" },
    body: JSON.stringify({ model: env.CLAUDE_MODEL || "claude-sonnet-5-5", max_tokens: 8000, messages: [{ role: "user", content: buildPrompt(it, kind, note, prefs) }] }),
  });
  if (!r.ok) throw new Error("claude " + r.status);
  const d = await r.json();
  const text = (d.content || []).filter(c => c.type === "text").map(c => c.text).join("");
  const m = text.match(/\{[\s\S]*\}/);
  const v = JSON.parse(m ? m[0] : text);
  const str = (x, def, n) => (typeof x === "string" && x.trim() ? x.trim().slice(0, n) : def);
  const sec = Array.isArray(v.sections) ? v.sections.filter(x => x && x.h && x.t).slice(0, 20).map(x => ({ h: String(x.h).slice(0, 120), t: String(x.t).slice(0, 6000) })) : [];
  return { title: str(v.title, it.title, 200), thumb: str(v.thumb, it.thumb, 40), format: str(v.format, it.format, 60), duration: str(v.duration, it.duration, 30),
    summary: str(v.summary, it.summary, 2000), sections: sec.length ? sec : it.sections, changes: str(v.changes, "", 400) };
}

async function init(db) {
  await db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS ideas (id TEXT PRIMARY KEY, data TEXT NOT NULL, status TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL, updated_at INTEGER)`),
    db.prepare(`CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY AUTOINCREMENT, idea_id TEXT NOT NULL, action TEXT NOT NULL, note TEXT, version INTEGER NOT NULL, created_at INTEGER NOT NULL, value INTEGER, prev TEXT)`),
    db.prepare(`CREATE INDEX IF NOT EXISTS ev_idea ON events(idea_id, created_at)`),
  ]);
  const { n } = await db.prepare("SELECT COUNT(*) n FROM ideas").first();
  if (!n) {
    const now = Date.now();
    await db.batch(SEED.map((x, i) => {
      const { status, ...data } = x;
      return db.prepare("INSERT INTO ideas (id,data,status,version,created_at) VALUES (?,?,?,1,?)").bind(x.id, JSON.stringify(data), status, now - i * 3600e3);
    }));
  }
}

async function all(db) {
  const [i, e] = await db.batch([
    db.prepare("SELECT * FROM ideas ORDER BY COALESCE(updated_at, created_at) DESC"),
    db.prepare("SELECT * FROM events ORDER BY created_at DESC LIMIT 500"),
  ]);
  return {
    ideas: i.results.map(r => ({ ...JSON.parse(r.data), id: r.id, status: r.status, version: r.version, created_at: r.created_at, updated_at: r.updated_at })),
    events: e.results,
  };
}

let ready = false;

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(req);
    if (url.pathname === "/api/ping") return json({ ok: true });

    const auth = req.headers.get("authorization") || "";
    if (!env.STUDIO_TOKEN || auth !== "Bearer " + env.STUDIO_TOKEN) return json({ error: "unauthorized" }, 401);

    const db = env.DB;
    if (!ready) { await init(db); ready = true; }

    const parts = url.pathname.split("/").filter(Boolean); // api, ideas, :id, events
    try {
      if (parts[1] === "ideas" && parts.length === 2) {
        if (req.method === "GET") return json(await all(db));
        if (req.method === "POST") {
          const b = await req.json();
          const title = String(b.title || "").trim().slice(0, 200);
          if (!title) return json({ error: "title" }, 400);
          const id = "i" + Date.now().toString(36);
          const origin = String(b.origin || "").slice(0, 4000), link = String(b.link || "").slice(0, 500);
          const data = { title, thumb: title.slice(0, 28).toUpperCase(), hue: Math.floor(Math.random() * 360), format: "—", duration: "—",
            category: String(b.category || "Curiosidades").slice(0, 60), source: "Caroline", summary: origin,
            sections: [{ h: "Origem da curiosidade", t: origin + (link ? "\n" + link : "") }] };
          await db.prepare("INSERT INTO ideas (id,data,status,version,created_at) VALUES (?,?,'pending',1,?)").bind(id, JSON.stringify(data), Date.now()).run();
          return json(await all(db));
        }
      }
      if (parts[1] === "ideas" && parts[3] === "events" && req.method === "POST") {
        const id = decodeURIComponent(parts[2]);
        const b = await req.json();
        const action = String(b.action || "");
        if (!(action in STATUS) && action !== "note" && action !== "rate") return json({ error: "action" }, 400);
        const row = await db.prepare("SELECT * FROM ideas WHERE id=?").bind(id).first();
        if (!row) return json({ error: "not found" }, 404);
        const it = { ...JSON.parse(row.data), version: row.version };
        const now = Date.now(), note = String(b.note || "").slice(0, 8000);
        if (action === "rate") {
          const v = Math.max(0, Math.min(5, parseInt(b.value) || 0));
          it.rating = v;
          await db.batch([
            db.prepare("UPDATE ideas SET data=?, updated_at=? WHERE id=?").bind(JSON.stringify({ ...JSON.parse(row.data), rating: v }), now, id),
            db.prepare("INSERT INTO events (idea_id,action,note,value,version,created_at) VALUES (?,?,?,?,?,?)").bind(id, "rate", "", v, row.version, now),
          ]);
          return json(await all(db));
        }
        const stmts = [db.prepare("INSERT INTO events (idea_id,action,note,version,created_at) VALUES (?,?,?,?,?)").bind(id, action, note, row.version, now)];
        if (STATUS[action]) stmts.push(db.prepare("UPDATE ideas SET status=?, updated_at=? WHERE id=?").bind(STATUS[action], now, id));
        await db.batch(stmts);
        let revised = false;
        if (ADJUST.has(action) && note && env.ANTHROPIC_API_KEY) {
          const { results } = await db.prepare("SELECT note FROM events WHERE note<>'' AND action IN ('fix','refine','note') ORDER BY created_at DESC LIMIT 12").all();
          const v = await revise(env, it, action, note, results.map(r => "- " + r.note).join("\n"));
          const { changes, ...fields } = v;
          const nv = row.version + 1, t = Date.now();
          const prev = JSON.stringify({ title: it.title, thumb: it.thumb, summary: it.summary, sections: it.sections });
          await db.batch([
            db.prepare("UPDATE ideas SET data=?, status='pending', version=?, updated_at=? WHERE id=?").bind(JSON.stringify({ ...JSON.parse(row.data), ...fields }), nv, t, id),
            db.prepare("INSERT INTO events (idea_id,action,note,version,created_at,prev) VALUES (?,?,?,?,?,?)").bind(id, "revision", changes, nv, t, prev),
          ]);
          revised = true;
        }
        return json({ ...(await all(db)), revised });
      }
      return json({ error: "not found" }, 404);
    } catch (e) {
      return json({ error: String(e.message || e) }, 500);
    }
  },
};
