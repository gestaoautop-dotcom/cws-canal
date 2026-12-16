// CWS Media — API, login e rotina diária (Cloudflare Worker + D1 cws-canal).
// Login: a mesma senha do app CWS, conferida pelo Worker cws-leonardo via service binding. Nenhum segredo mora aqui.
import { PROGRAMS, CHECKS, checkLink, pickLink, buildDescription, gates, packHash, videoId, parseFeed, canMove, gains } from "./rules.js";

const STUDIO = "https://claude.ai/artifact/EPzaKXKuRLzwCWiDR8mMMc";
const SEC = { "x-content-type-options": "nosniff", "x-frame-options": "DENY", "referrer-policy": "no-referrer", "strict-transport-security": "max-age=31536000", "permissions-policy": "camera=(), microphone=(), geolocation=()",
  "content-security-policy": "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; manifest-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'" };
const json = (d, status = 200, h = {}) => new Response(JSON.stringify(d), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...SEC, ...h } });
class Err extends Error { constructor(code, status = 400, extra) { super(code); this.code = code; this.status = status; this.extra = extra; } }
const now = () => new Date().toISOString();
const uid = p => p + crypto.randomUUID().replace(/-/g, "").slice(0, 12);
const str = (v, n) => (typeof v === "string" ? v.trim().slice(0, n) : "");
const spDay = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());

/* ---------- sessão ---------- */
const COOKIE = "__Host-cwsm", seen = new Map();
const setCookie = (v, age) => `${COOKIE}=${v}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${age}`;
const readCookie = r => ((r.headers.get("cookie") || "").match(/(?:^|;\s*)__Host-cwsm=([\w.~-]{20,400})/) || [])[1];
async function authed(req, env) {
  const t = readCookie(req);
  if (!t) return false;
  if ((seen.get(t) || 0) > Date.now()) return true;
  const r = await env.LEONARDO.fetch("https://app.interno/api/estado", { headers: { cookie: `cws_s=${t}` } });
  await r.body?.cancel();
  if (r.status !== 200) { seen.delete(t); return false; }
  if (seen.size > 50) seen.clear();
  seen.set(t, Date.now() + 5 * 60e3);
  return true;
}
async function login(req, env) {
  const { password } = await body(req);
  const r = await env.LEONARDO.fetch("https://app.interno/login", { method: "POST", headers: { "content-type": "application/json", "cf-connecting-ip": req.headers.get("cf-connecting-ip") || "?" }, body: JSON.stringify({ senha: str(password, 200) }) });
  const t = ((r.headers.get("set-cookie") || "").match(/cws_s=([\w.~-]{20,400})/) || [])[1];
  await r.body?.cancel();
  if (r.status !== 200 || !t) throw new Err(r.status === 429 ? "wait" : r.status === 503 ? "setup" : "password", r.status === 429 ? 429 : r.status === 503 ? 503 : 401);
  return json({ ok: true }, 200, { "set-cookie": setCookie(t, 30 * 86400) });
}

/* ---------- dados ---------- */
async function body(req) {
  if (!(req.headers.get("content-type") || "").startsWith("application/json")) throw new Err("type");
  const s = await req.text();
  if (s.length > 60000) throw new Err("size", 413);
  try { const v = JSON.parse(s); if (v && typeof v === "object" && !Array.isArray(v)) return v; } catch {}
  throw new Err("json");
}
const audit = (db, action, entity, detail, actor = "Caroline") => db.prepare("INSERT INTO audit (at,actor,action,entity,detail) VALUES (?,?,?,?,?)").bind(now(), actor, action, entity, detail ? String(detail).slice(0, 500) : null);

async function load(db) {
  const q = ["SELECT * FROM organizations", "SELECT * FROM channels ORDER BY sort", "SELECT * FROM content ORDER BY updated_at DESC", "SELECT * FROM products ORDER BY name", "SELECT * FROM content_products", "SELECT * FROM links ORDER BY created_at DESC",
    "SELECT a.* FROM approvals a JOIN (SELECT content_id, MAX(id) m FROM approvals GROUP BY content_id) x ON x.m=a.id", "SELECT * FROM publications ORDER BY at DESC", "SELECT m.* FROM metrics m JOIN (SELECT video_id, MAX(day) d FROM metrics GROUP BY video_id) x ON x.video_id=m.video_id AND x.d=m.day ORDER BY m.views DESC",
    "SELECT * FROM transactions ORDER BY day DESC LIMIT 500", "SELECT * FROM integrations ORDER BY sort", "SELECT * FROM control", "SELECT * FROM audit ORDER BY id DESC LIMIT 60", "SELECT * FROM sources ORDER BY id",
    "SELECT day, channel_id, video_id, views FROM metrics WHERE day >= date('now','-90 day') ORDER BY day"];
  const k = ["orgs", "channels", "content", "products", "cp", "links", "approvals", "publications", "metrics", "transactions", "integrations", "control", "audit", "sources", "readings"];
  const r = await db.batch(q.map(x => db.prepare(x))), s = Object.fromEntries(k.map((n, i) => [n, r[i].results]));
  for (const c of s.content) { try { c.checks = JSON.parse(c.checks) } catch { c.checks = {} } }
  s.paused = s.control.find(x => x.key === "paused")?.value === "1";
  return s;
}
function context(s, c) {
  const ids = s.cp.filter(x => x.content_id === c.id).map(x => x.product_id);
  const parentPub = c.parent_id ? s.publications.find(p => p.content_id === c.parent_id) : null;
  return { channel: s.channels.find(x => x.id === c.channel_id), products: s.products.filter(p => ids.includes(p.id)), links: s.links, parentPub, paused: s.paused };
}
async function derive(s, c) {
  const x = context(s, c), full = buildDescription(c, x.channel, x.products, x.links, x.parentPub?.url), hash = await packHash(c, x, full), a = s.approvals.find(v => v.content_id === c.id);
  return { full, hash, gates: gates(c, x), product_ids: x.products.map(p => p.id), approved: !!a && a.hash === hash, approval: a || null, publication: s.publications.find(p => p.content_id === c.id) || null, sources: s.sources.filter(v => v.content_id === c.id) };
}
async function state(db) {
  const s = await load(db);
  for (const c of s.content) Object.assign(c, await derive(s, c));
  // Fila "o que fazer agora": do mais perto do dinheiro para o mais longe.
  const todo = [], RANK = { VENDER_AGORA: 0, VALIDAR: 1, AUTORIDADE: 2, PAUSAR: 9 };
  for (const c of s.content) {
    const r = RANK[c.priority];
    if (c.stage === "PRONTO") todo.push({ k: c.approved ? "publish" : "reapprove", w: 0 + r / 10, id: c.id });
    else if (c.stage === "REVISAO") todo.push({ k: "finish", w: 1 + r / 10, id: c.id, left: c.gates.filter(g => !g.ok).length });
    else if (c.stage === "PAUTA") todo.push({ k: "decide", w: 3 + r / 10, id: c.id });
    else if (c.stage === "APROVADA") todo.push({ k: "produce", w: 4 + r / 10, id: c.id });
  }
  const usedIds = new Set(s.cp.map(x => x.product_id));
  for (const l of s.links) if (l.status === "PENDENTE") todo.push({ k: "link_confirm", w: 1.5, product: l.product_id });
  for (const p of s.products) {
    if (!usedIds.has(p.id)) continue;
    if (p.identity === "REVISAR") todo.push({ k: "identify", w: 2, product: p.id });
    else if (p.relation !== "PESQUISADO" && !s.links.some(l => l.product_id === p.id && l.status !== "SUSPENSO")) todo.push({ k: "link_new", w: 2.2, product: p.id });
  }
  s.todo = todo.sort((a, b) => a.w - b.w);
  s.gains = gains(s.readings);
  s.programs = Object.keys(PROGRAMS); s.studio = STUDIO;
  delete s.cp; delete s.control; delete s.approvals; delete s.sources; delete s.readings;
  return s;
}
const one = async (db, t, id) => { const r = await db.prepare(`SELECT * FROM ${t} WHERE id=?`).bind(id).first(); if (!r) throw new Err("not_found", 404); return r; };
const notPaused = async db => { if ((await db.prepare("SELECT value FROM control WHERE key='paused'").first())?.value === "1") throw new Err("paused", 423); };

/* ---------- rotas ---------- */
const TEXT = { title: 100, reason: 600, buyer: 300, goal: 300, cta: 200, summary: 4000, script: 30000, description: 4000, tags: 400, file_ref: 300, no_link_reason: 300 };
const MATERIAL = ["title", "format", "channel_id", "description", "cta", "tags", "file_ref", "synthetic", "no_link_reason", "parent_id", "script"];
async function editContent(db, id, b) {
  const c = await one(db, "content", id);
  if (c.stage === "PUBLICADO") throw new Err("published", 409);
  if (b.revision !== c.revision) throw new Err("conflict", 409);
  const set = {};
  for (const [k, n] of Object.entries(TEXT)) if (k in b) set[k] = str(b[k], n) || null;
  if ("title" in b && !set.title) throw new Err("title");
  if ("format" in b) { if (!["long", "short"].includes(b.format)) throw new Err("format"); set.format = b.format; }
  if ("priority" in b) { if (!["VENDER_AGORA", "VALIDAR", "AUTORIDADE", "PAUSAR"].includes(b.priority)) throw new Err("priority"); set.priority = b.priority; }
  if ("synthetic" in b) { if (!["", "none", "voice", "altered"].includes(b.synthetic)) throw new Err("synthetic"); set.synthetic = b.synthetic || null; }
  if ("channel_id" in b) { await one(db, "channels", b.channel_id); set.channel_id = b.channel_id; }
  if ("parent_id" in b) { if (b.parent_id) { if (b.parent_id === id) throw new Err("parent"); await one(db, "content", b.parent_id); } set.parent_id = b.parent_id || null; }
  if (b.checks && typeof b.checks === "object") set.checks = JSON.stringify(Object.fromEntries(CHECKS.map(k => [k, b.checks[k] === true])));
  // Trocar o arquivo ou o texto desfaz as conferências que dependiam dele.
  const changed = k => k in set && (set[k] ?? "") !== (c[k] ?? "");
  if (changed("file_ref")) { set.file_hash = null; set.duration_s = null; if (JSON.parse(c.checks).watched) set.checks = JSON.stringify({ ...JSON.parse(set.checks || c.checks), watched: false }); }
  if (c.stage === "PRONTO" && (MATERIAL.some(changed) || changed("checks"))) set.stage = "REVISAO";
  const ks = Object.keys(set);
  if (!ks.length) return;
  const r = await db.prepare(`UPDATE content SET ${ks.map(k => k + "=?").join(",")}, revision=revision+1, updated_at=? WHERE id=? AND revision=?`).bind(...ks.map(k => set[k]), now(), id, c.revision).run();
  if (!r.meta.changes) throw new Err("conflict", 409);
  await audit(db, set.stage ? "edit_reopen" : "edit", id, ks.filter(changed).join(", ")).run();
}
async function approve(db, id, b) {
  await notPaused(db);
  const s = await load(db), c = s.content.find(x => x.id === id);
  if (!c) throw new Err("not_found", 404);
  if (!["REVISAO", "PRONTO"].includes(c.stage)) throw new Err("stage", 409);
  const d = await derive(s, c);
  if (b.hash !== d.hash) throw new Err("conflict", 409);
  const left = d.gates.filter(g => !g.ok).map(g => g.id);
  if (left.length) throw new Err("gates", 422, { left });
  const r = await db.batch([
    db.prepare("UPDATE content SET stage='PRONTO', updated_at=? WHERE id=? AND revision=?").bind(now(), id, c.revision),
    db.prepare("INSERT INTO approvals (content_id,revision,hash,actor,at) SELECT id,revision,?,'Caroline',? FROM content WHERE id=? AND revision=? AND stage='PRONTO'").bind(d.hash, now(), id, c.revision),
    audit(db, "approve", id, d.hash.slice(0, 12))]);
  if (!r[1].meta.changes) throw new Err("conflict", 409);
}
/** Confirma no próprio YouTube que o vídeo existe e de que canal ele é. */
async function remote(env, id) {
  const r = await (env.YT_FETCH || fetch)(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent("https://www.youtube.com/watch?v=" + id)}`, { signal: AbortSignal.timeout(8000) });
  if (!r.ok) { await r.body?.cancel(); return { ok: false, status: r.status }; }
  const j = await r.json();
  return { ok: true, title: str(j.title, 200), handle: (String(j.author_url).match(/\/(@[^/?]+)/) || [])[1]?.toLowerCase() || "" };
}
async function publish(db, env, id, b) {
  await notPaused(db);
  const v = videoId(b.url);
  if (!v) throw new Err("video_url");
  const s = await load(db), c = s.content.find(x => x.id === id);
  if (!c) throw new Err("not_found", 404);
  const dup = s.publications.find(p => p.id === v);
  if (dup) { if (dup.content_id === id) return; throw new Err("duplicate", 409); }
  if (s.publications.some(p => p.content_id === id)) throw new Err("already", 409);
  const d = await derive(s, c);
  if (c.stage !== "PRONTO" || !d.approved) throw new Err("approval", 409);
  let r;
  try { r = await remote(env, v); } catch { throw new Err("youtube", 502); }
  if (!r.ok) throw new Err(r.status >= 500 || r.status === 429 ? "youtube" : "not_public", r.status >= 500 || r.status === 429 ? 502 : 422);
  const ch = s.channels.find(x => x.id === c.channel_id);
  if (!ch.handle || r.handle !== ch.handle.toLowerCase()) throw new Err("wrong_channel", 422, { found: r.handle, expected: ch.handle });
  await db.batch([
    db.prepare("INSERT INTO publications (id,content_id,channel_id,url,remote_title,status,approval_id,at,checked_at) VALUES (?,?,?,?,?,'CONFIRMADO',?,?,?)").bind(v, id, ch.id, c.format === "short" ? `https://www.youtube.com/shorts/${v}` : `https://www.youtube.com/watch?v=${v}`, r.title, d.approval.id, now(), now()),
    db.prepare("UPDATE content SET stage='PUBLICADO', updated_at=? WHERE id=?").bind(now(), id), audit(db, "publish", id, v)]);
}
async function productRoute(db, id, b) {
  const set = { name: str(b.name, 160), brand: str(b.brand, 80) || null, model: str(b.model, 80) || null, category: str(b.category, 80) || null, evidence: str(b.evidence, 400) || null, identity: b.identity || "REVISAR", relation: b.relation || "A_CONFIRMAR" };
  if (!set.name) throw new Err("title");
  if (!["REVISAR", "CONFIRMADO"].includes(set.identity) || !["USADO_CAROLINE", "USADO_GESSOKIST", "RECOMENDADO", "PESQUISADO", "A_CONFIRMAR"].includes(set.relation)) throw new Err("value");
  if (set.relation.startsWith("USADO") && !set.evidence) throw new Err("evidence", 422);
  const ks = Object.keys(set);
  if (id) {
    const old = await one(db, "products", id), st = [db.prepare(`UPDATE products SET ${ks.map(k => k + "=?").join(",")}, updated_at=? WHERE id=?`).bind(...ks.map(k => set[k]), now(), id), audit(db, "product", id, `${set.identity} ${set.relation}`)];
    // Identidade voltou a ser dúvida ou mudou de modelo: os links deixam de valer até nova conferência.
    if (set.identity === "REVISAR" || (old.model || "") !== (set.model || "")) st.push(db.prepare("UPDATE links SET status='PENDENTE' WHERE product_id=? AND status='ATIVO'").bind(id));
    await db.batch(st);
  } else {
    await one(db, "organizations", b.org_id); id = uid("p");
    await db.batch([db.prepare(`INSERT INTO products (id,org_id,${ks.join(",")},created_at,updated_at) VALUES (?,?,${ks.map(() => "?").join(",")},?,?)`).bind(id, b.org_id, ...ks.map(k => set[k]), now(), now()), audit(db, "product", id, set.name)]);
  }
}
async function linkNew(db, b) {
  const p = await one(db, "products", str(b.product_id, 60));
  if (p.identity !== "CONFIRMADO") throw new Err("identity", 422);
  await one(db, "organizations", str(b.org_id, 60));
  if (b.channel_id) { const ch = await one(db, "channels", b.channel_id); if (ch.org_id !== b.org_id) throw new Err("entity", 422); }
  const url = str(b.url, 600), v = checkLink(b.program, url);
  if (v.level === "bad") throw new Err("link_" + v.code, 422);
  if (b.confirm !== true) throw new Err("confirm", 422);
  if (await db.prepare("SELECT 1 FROM links WHERE url=? AND product_id<>? AND status<>'SUSPENSO'").bind(url, p.id).first()) throw new Err("link_other", 409);
  const id = uid("l");
  await db.batch([
    db.prepare("UPDATE links SET status='SUSPENSO' WHERE product_id=? AND org_id=? AND COALESCE(channel_id,'')=? AND status<>'SUSPENSO'").bind(p.id, b.org_id, b.channel_id || ""),
    db.prepare("INSERT INTO links (id,org_id,product_id,program,url,channel_id,status,origin,verified_at,created_at) VALUES (?,?,?,?,?,?,'ATIVO','painel oficial, colado por Caroline',?,?)").bind(id, b.org_id, p.id, b.program, url, b.channel_id || null, now(), now()),
    audit(db, "link", p.id, `${b.program} ${b.org_id}`)]);
}
async function linkStatus(db, id, b) {
  const l = await one(db, "links", id);
  if (b.status === "ATIVO") {
    if (b.confirm !== true) throw new Err("confirm", 422);
    if ((await one(db, "products", l.product_id)).identity !== "CONFIRMADO") throw new Err("identity", 422);
    if (checkLink(l.program, l.url).level === "bad") throw new Err("link_host", 422);
  } else if (b.status !== "SUSPENSO") throw new Err("value");
  await db.batch([db.prepare("UPDATE links SET status=?, verified_at=? WHERE id=?").bind(b.status, b.status === "ATIVO" ? now() : l.verified_at, id), audit(db, "link_" + b.status.toLowerCase(), l.product_id, l.program)]);
}
async function money(db, b) {
  const ch = await one(db, "channels", str(b.channel_id, 60)), cents = b.amount_cents;
  if (!Number.isSafeInteger(cents) || cents <= 0) throw new Err("amount");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(b.day || "") || !["BRL", "USD", "EUR"].includes(b.currency) || !["COMISSAO", "SERVICO", "PATROCINIO", "PRODUTO", "ANUNCIOS"].includes(b.kind) || !["PENDENTE", "CONFIRMADO", "PAGO", "ESTORNADO"].includes(b.state)) throw new Err("value");
  const ref = str(b.ref, 120), source = str(b.source, 200), program = str(b.program, 60);
  if (!ref || !source) throw new Err("proof", 422);
  // Mesma referência = mesma transação: atualiza o estado em vez de somar duas vezes.
  const id = [ch.org_id, b.kind, program, ref].join("|").toLowerCase();
  await db.batch([db.prepare("INSERT INTO transactions (id,org_id,channel_id,kind,program,ref,day,amount_cents,currency,state,source,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET state=excluded.state, amount_cents=excluded.amount_cents, currency=excluded.currency, day=excluded.day, source=excluded.source")
    .bind(id, ch.org_id, ch.id, b.kind, program || null, ref, b.day, cents, b.currency, b.state, source, now()), audit(db, "money", id, `${b.state} ${b.currency} ${cents}`)]);
}

/** Números públicos do YouTube (feed oficial do canal), sem chave de API. Erro é registrado, nunca vira zero. */
export async function sync(env, actor) {
  const db = env.DB, { results } = await db.prepare("SELECT * FROM channels WHERE external_id IS NOT NULL").all();
  let n = 0; const errors = [];
  for (const ch of results) {
    try {
      const r = await (env.YT_FETCH || fetch)(`https://www.youtube.com/feeds/videos.xml?channel_id=${encodeURIComponent(ch.external_id)}`, { signal: AbortSignal.timeout(10000) });
      if (!r.ok) throw new Error("HTTP " + r.status);
      const v = parseFeed(await r.text());
      if (!v.length) throw new Error("feed vazio");
      await db.batch(v.map(x => db.prepare("INSERT INTO metrics (day,channel_id,video_id,title,views,source,at) VALUES (?,?,?,?,?,'Feed público do YouTube',?) ON CONFLICT(day,video_id) DO UPDATE SET views=excluded.views,title=excluded.title,at=excluded.at").bind(spDay(), ch.id, x.id, x.title, x.views, now())));
      n += v.length;
    } catch (e) { errors.push(`${ch.name}: ${e.message}`); }
  }
  await db.batch([db.prepare("UPDATE integrations SET state=?, note=?, checked_at=? WHERE id='yt-feed'").bind(errors.length ? "ERRO" : "CONECTADO", errors.length ? errors.join("; ").slice(0, 300) : `${n} vídeos lidos`, now()), audit(db, "sync", "youtube", errors.join("; ") || `${n} vídeos`, actor)]);
  return { n, errors };
}

async function api(req, env, p) {
  const db = env.DB, m = req.method;
  if (p[0] === "state" && m === "GET") return json(await state(db));
  if (m !== "POST") throw new Err("method", 405);
  const b = await body(req);
  if (p[0] === "content" && p.length === 1) {
    const title = str(b.title, 100), ch = await one(db, "channels", str(b.channel_id, 60)), id = uid("c");
    if (!title) throw new Err("title");
    await db.batch([db.prepare("INSERT INTO content (id,channel_id,title,format,summary,stage,created_at,updated_at) VALUES (?,?,?,?,?,'INBOX',?,?)").bind(id, ch.id, title, b.format === "short" ? "short" : "long", str(b.summary, 4000) || null, now(), now()), audit(db, "idea", id, title)]);
  } else if (p[0] === "content" && p.length === 2) await editContent(db, p[1], b);
  else if (p[0] === "content" && p[2] === "stage") {
    const c = await one(db, "content", p[1]);
    if (!canMove(c.stage, b.stage)) throw new Err("stage", 409);
    if (b.stage === "PRODUCAO" && c.stage !== "REVISAO") await notPaused(db);
    const r = await db.prepare("UPDATE content SET stage=?, revision=revision+1, updated_at=? WHERE id=? AND stage=?").bind(b.stage, now(), c.id, c.stage).run();
    if (!r.meta.changes) throw new Err("conflict", 409);
    await audit(db, "stage", c.id, `${c.stage} → ${b.stage}${b.note ? ": " + str(b.note, 300) : ""}`).run();
  } else if (p[0] === "content" && p[2] === "product") {
    const c = await one(db, "content", p[1]); await one(db, "products", str(b.product_id, 60));
    if (c.stage === "PUBLICADO") throw new Err("published", 409);
    await db.batch([b.on ? db.prepare("INSERT OR IGNORE INTO content_products VALUES (?,?)").bind(c.id, b.product_id) : db.prepare("DELETE FROM content_products WHERE content_id=? AND product_id=?").bind(c.id, b.product_id),
      db.prepare("UPDATE content SET stage=CASE WHEN stage='PRONTO' THEN 'REVISAO' ELSE stage END, revision=revision+1, updated_at=? WHERE id=?").bind(now(), c.id), audit(db, b.on ? "product_on" : "product_off", c.id, b.product_id)]);
  } else if (p[0] === "content" && p[2] === "approve") await approve(db, p[1], b);
  else if (p[0] === "content" && p[2] === "publish") await publish(db, env, p[1], b);
  else if (p[0] === "products") await productRoute(db, p[1], b);
  else if (p[0] === "links") await (p[1] ? linkStatus(db, p[1], b) : linkNew(db, b));
  else if (p[0] === "money") await money(db, b);
  else if (p[0] === "channels" && p[1]) {
    const ch = await one(db, "channels", p[1]), cta = str(b.cta, 200), url = str(b.cta_url, 300);
    if (url && !/^https:\/\/[^\s]+\.[^\s]+$/.test(url)) throw new Err("url");
    await db.batch([db.prepare("UPDATE channels SET cta=?, cta_url=? WHERE id=?").bind(cta || null, url || null, ch.id), audit(db, "channel", ch.id, "cta")]);
  } else if (p[0] === "pause") await db.batch([db.prepare("INSERT INTO control VALUES ('paused',?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, at=excluded.at").bind(b.paused ? "1" : "0", now()), audit(db, b.paused ? "pause" : "resume", "geral")]);
  else if (p[0] === "sync") {
    const last = await db.prepare("SELECT checked_at FROM integrations WHERE id='yt-feed'").first();
    if (last?.checked_at && Date.now() - Date.parse(last.checked_at) < 60e3) throw new Err("wait", 429);
    await sync(env, "Caroline");
  } else throw new Err("not_found", 404);
  return json(await state(db));
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url), p = url.pathname;
    try {
      if (p === "/estudio") return Response.redirect(STUDIO, 302);
      if (!p.startsWith("/api/")) {
        const r = await env.ASSETS.fetch(req), h = new Headers(r.headers);
        for (const [k, v] of Object.entries(SEC)) h.set(k, v);
        h.set("x-robots-tag", "noindex"); h.set("cache-control", "no-cache");
        return new Response(r.body, { status: r.status, headers: h });
      }
      if (req.method !== "GET" && req.headers.get("origin") !== url.origin) throw new Err("origin", 403);
      if (p === "/api/login" && req.method === "POST") return await login(req, env);
      if (p === "/api/logout" && req.method === "POST") { seen.delete(readCookie(req)); return json({ ok: true }, 200, { "set-cookie": setCookie("", 0) }); }
      if (!await authed(req, env)) throw new Err("login", 401);
      return await api(req, env, p.split("/").slice(2).map(decodeURIComponent));
    } catch (e) {
      if (e instanceof Err) return json({ error: e.code, ...e.extra }, e.status);
      console.error(JSON.stringify({ path: p, error: String(e?.message || e) }));
      return json({ error: "server" }, 500);
    }
  },
  async scheduled(_c, env, ctx) { ctx.waitUntil(sync(env, "Rotina diária")); },
};
