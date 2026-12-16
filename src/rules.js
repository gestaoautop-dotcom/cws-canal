// Regras puras do CWS Media: links, descrição, travas e assinatura da aprovação. Sem acesso a banco ou rede.

export const PROGRAMS = {
  "Shopee": { hosts: ["s.shopee.com.br", "shope.ee"] },
  "Mercado Livre": { hosts: ["meli.la", "mercadolivre.com", "www.mercadolivre.com"], path: /^\/(sec\/|[\w-]+$)/ },
  "Amazon": { hosts: ["amzn.to", "link.amazon", "www.amazon.com.br", "amazon.com.br"], tagged: ["www.amazon.com.br", "amazon.com.br"], note: "Como associado da Amazon, ganho com compras qualificadas." },
  "Magalu": { hosts: ["www.magazinevoce.com.br", "magazinevoce.com.br", "divulgador.magalu.com"] },
  "Awin": { hosts: ["www.awin1.com", "awin1.com", "tidd.ly"] },
  "Hotmart": { hosts: ["go.hotmart.com"] },
  "Outro": { hosts: [] },
};
const FAKE = /SEU[-_ ]?(LINK|ASIN)|SUA[-_ ]?TAG|LINK[-_ ]?AQUI|EXEMPLO|EXAMPLE|X{4,}|\[|\]|<|>/i;

/** ok: domínio oficial reconhecido · warn: precisa de confirmação humana · bad: recusado */
export function checkLink(program, url) {
  const P = PROGRAMS[program];
  if (!P) return { level: "bad", code: "program" };
  let u;
  try { u = new URL(String(url).trim()); } catch { return { level: "bad", code: "url" }; }
  if (u.protocol !== "https:" || u.username || u.password) return { level: "bad", code: "https" };
  if (FAKE.test(decodeURIComponent(u.href.replace(/%(?![0-9a-f]{2})/gi, "")))) return { level: "bad", code: "placeholder" };
  if (u.pathname.length < 2 && !u.search) return { level: "bad", code: "home" };
  if (!P.hosts.length) return { level: "warn", code: "unknown" };
  if (!P.hosts.includes(u.hostname)) return { level: "bad", code: "host" };
  if (P.tagged?.includes(u.hostname) && !u.searchParams.get("tag")) return { level: "bad", code: "tag" };
  if (P.path && u.hostname !== "meli.la" && !P.path.test(u.pathname)) return { level: "warn", code: "unknown" };
  return { level: "ok", code: "ok" };
}

/** Link utilizável para um produto num canal: mesma entidade, ativo, e o do canal vence o geral. */
export function pickLink(links, productId, channel) {
  const l = links.filter(x => x.product_id === productId && x.status === "ATIVO" && x.org_id === channel.org_id && (!x.channel_id || x.channel_id === channel.id));
  return l.find(x => x.channel_id === channel.id) || l[0] || null;
}

const SYN = { voice: "Narração feita com voz sintética.", altered: "Este vídeo contém imagens geradas ou alteradas por IA, identificadas na tela." };

export function buildDescription(c, channel, products, links, parentUrl) {
  const short = c.format === "short", out = [];
  if (c.description) out.push(c.description.trim());
  const cta = c.cta || channel.cta;
  if (cta) out.push(short || !channel.cta_url ? cta : `${cta}: ${channel.cta_url}`);
  if (!short && parentUrl) out.push(`Assista também: ${parentUrl}`);
  const used = products.map(p => ({ p, l: pickLink(links, p.id, channel) })).filter(x => x.l);
  // Em Shorts, URL na descrição não é clicável: os links vão no vídeo longo relacionado.
  if (!short && used.length) {
    out.push("Produtos e ferramentas mostrados neste vídeo:\n" + used.map(x => `• ${x.p.name}: ${x.l.url}`).join("\n"));
    const notes = [...new Set(used.map(x => PROGRAMS[x.l.program]?.note).filter(Boolean))];
    out.push(["Publicidade: os links acima são de afiliado. Posso receber comissão por compras qualificadas.", ...notes].join(" "));
  }
  if (SYN[c.synthetic]) out.push(SYN[c.synthetic]);
  return out.join("\n\n");
}

const PENDING = /\(a verificar\)|\(a confirmar\)|\[[^\]]*\]|SEU-LINK|XXXX/i;
export const CHECKS = ["watched", "facts", "rights", "privacy"];

/** Travas da aprovação final. Todas precisam passar; nenhuma pode ser pulada pelo cliente. */
export function gates(c, ctx) {
  const { channel, products, links, parentPub, paused } = ctx, short = c.format === "short", k = c.checks || {};
  const missing = products.filter(p => !pickLink(links, p.id, channel));
  const g = [
    ["channel", !!channel.external_id],
    ["text", !!c.title && c.title.length <= 100 && !!(c.description || "").trim() && !PENDING.test(c.title + " " + c.description)],
    ["cta", !!(c.cta || channel.cta)],
    ["money", (products.length > 0 && !missing.length) || !!(c.no_link_reason || "").trim()],
    ["file", !!(c.file_ref || "").trim()],
  ];
  if (short) g.push(["route", !!parentPub]);
  for (const x of CHECKS) g.push([x, k[x] === true]);
  g.push(["synthetic", ["none", "voice", "altered"].includes(c.synthetic)]);
  g.push(["running", !paused]);
  return g.map(([id, ok]) => ({ id, ok }));
}

/** Assinatura do que foi aprovado: mudou qualquer item material, a aprovação perde a validade. */
export async function packHash(c, ctx, description) {
  const s = JSON.stringify([c.channel_id, c.title, c.format, description, c.tags || "", c.file_ref || "", c.file_hash || "", c.synthetic, c.parent_id || "", c.no_link_reason || "",
    ctx.products.map(p => [p.id, pickLink(ctx.links, p.id, ctx.channel)?.url || null]).sort()]);
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map(b => b.toString(16).padStart(2, "0")).join("");
}

export function videoId(url) {
  let u;
  try { u = new URL(String(url).trim()); } catch { return null; }
  const h = u.hostname.replace(/^(www|m)\./, "");
  const id = h === "youtu.be" ? u.pathname.slice(1) : h === "youtube.com" ? (u.searchParams.get("v") || (u.pathname.match(/^\/(?:shorts|live)\/([\w-]{11})/) || [])[1]) : null;
  return /^[\w-]{11}$/.test(id || "") ? id : null;
}

const unesc = s => s.replace(/&(amp|lt|gt|quot|#39);/g, (_, e) => ({ amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'" }[e]));
export function parseFeed(xml) {
  return xml.split("<entry>").slice(1).map(e => ({
    id: (e.match(/<yt:videoId>([\w-]{11})</) || [])[1], title: unesc((e.match(/<title>([^<]*)</) || [])[1] || ""), views: Number((e.match(/<media:statistics views="(\d+)"/) || [])[1] ?? NaN),
  })).filter(v => v.id && Number.isInteger(v.views));
}

// Etapas livres. PRONTO e PUBLICADO só acontecem pelas rotas de aprovação e publicação.
export const FREE = ["INBOX", "PAUTA", "APROVADA", "PRODUCAO", "REVISAO", "PAUSADO", "REJEITADO"];
const NEXT = { INBOX: ["PAUTA"], PAUTA: ["APROVADA"], APROVADA: ["PRODUCAO"], PRODUCAO: ["REVISAO"], REVISAO: ["PRODUCAO"], PRONTO: ["REVISAO"], PAUSADO: ["PAUTA"], REJEITADO: ["INBOX"], PUBLICADO: [] };
export function canMove(from, to) {
  if (!FREE.includes(to) || from === "PUBLICADO") return false;
  return to === "PAUSADO" || to === "REJEITADO" ? from !== to : (NEXT[from] || []).includes(to);
}

/** Visualizações novas entre leituras. A primeira leitura de cada canal é só a base: não conta como ganho. */
export function gains(rows) {
  const byDay = new Map(), last = new Map(), since = new Map(), out = [], video = {};
  for (const r of rows) byDay.set(r.day, [...(byDay.get(r.day) || []), r]);
  for (const day of [...byDay.keys()].sort()) {
    let sum = 0, from = null;
    const read = new Set();
    for (const r of byDay.get(day)) {
      read.add(r.channel_id);
      if (!since.has(r.channel_id)) continue;
      const g = r.views - (last.get(r.video_id) ?? 0);
      sum += g; video[r.video_id] = g;
      if (!from || since.get(r.channel_id) < from) from = since.get(r.channel_id);
    }
    if (from) out.push({ day, from, views: sum });
    for (const r of byDay.get(day)) last.set(r.video_id, r.views);
    for (const c of read) since.set(c, day);
  }
  return { days: out, video };
}
