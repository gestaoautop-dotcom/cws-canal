import test from "node:test";
import assert from "node:assert/strict";
import { start, yt } from "./harness.mjs";
import { checkLink, buildDescription, videoId, canMove, parseFeed, gains } from "../src/rules.js";

const E = await start(), { api, db } = E;
test.after(() => E.mf.dispose());
const item = (r, id) => r.j.content.find(c => c.id === id);
const full = { description: "Descrição real.", file_ref: "video.mp4", synthetic: "voice", checks: { watched: true, facts: true, rights: true, privacy: true } };
const SHOPEE = "https://s.shopee.com.br/abc123";

test("sem login nada é lido nem gravado; origem de fora é recusada", async () => {
  assert.equal((await api("state")).s, 401);
  assert.equal((await api("pause", { paused: true })).s, 401);
  assert.equal((await api("login", { password: "errada" })).j.error, "password");
  assert.equal((await api("state", null, { cookie: "__Host-cwsm=caroline.9999999999999.falsificado00" })).s, 401);
  assert.equal((await api("login", { password: "certa" })).s, 200);
  assert.equal((await api("state")).s, 200);
  assert.equal((await api("pause", { paused: true }, { origin: "https://mal.example" })).s, 403);
});
test("links: recusa modelo, domínio errado, Amazon sem tag e http", () => {
  for (const [p, u, l] of [["Mercado Livre", "https://SEU-LINK-ML-AQUI", "bad"], ["Amazon", "https://www.amazon.com.br/dp/SEU-ASIN?tag=SUA-TAG-20", "bad"], ["Amazon", "https://www.amazon.com.br/dp/B0ABCDEF12", "bad"], ["Amazon", "https://www.amazon.com.br/dp/B0ABCDEF12?tag=caroline-20", "ok"], ["Shopee", "http://s.shopee.com.br/abc", "bad"], ["Shopee", "https://s.shopee.com.br.golpe.com/abc", "bad"], ["Shopee", "https://user@s.shopee.com.br/abc", "bad"], ["Shopee", SHOPEE, "ok"], ["Mercado Livre", "https://meli.la/1AbC", "ok"], ["Outro", "https://parceiro.com/x", "warn"], ["Nada", SHOPEE, "bad"], ["Shopee", "https://s.shopee.com.br/", "bad"]]) assert.equal(checkLink(p, u).level, l, p + " " + u);
});
test("modelo não confirmado não recebe link; link exige confirmação e a conta certa", async () => {
  const l = { product_id: "air", program: "Shopee", url: SHOPEE, org_id: "gk" };
  assert.equal((await api("links", { ...l, product_id: "cam", org_id: "caroline", confirm: true })).j.error, "identity");
  assert.equal((await api("links", l)).j.error, "confirm");
  assert.equal((await api("links", { ...l, channel_id: "casa", confirm: true })).j.error, "entity");
  assert.equal((await api("links", { ...l, url: "https://SEU-LINK-SHOPEE-AQUI", confirm: true })).j.error, "link_placeholder");
  assert.equal((await api("links", { ...l, confirm: true })).s, 200);
});
test("link da Gesso Kist entra no canal dela e nunca no da Caroline", async () => {
  await api("content/l1/product", { product_id: "air", on: true });
  const r = await api("content/s1/product", { product_id: "air", on: true });
  assert.ok(item(r, "l1").full.includes(SHOPEE)); assert.match(item(r, "l1").full, /Publicidade: os links acima são de afiliado/);
  assert.ok(!item(r, "s1").full.includes("shopee")); assert.equal(item(r, "s1").gates.find(g => g.id === "money").ok, false);
  await api("content/s1/product", { product_id: "air", on: false });
});
test("aprovação final não pula trava e exige o pacote que está na tela", async () => {
  let c = item(await api("state"), "s1");
  const no = await api("content/s1/approve", { hash: c.hash });
  assert.equal(no.s, 422); assert.deepEqual(no.j.left, ["text", "money", "file", "route", "watched", "facts", "rights", "privacy", "synthetic"]);
  assert.equal((await api("content/s1/stage", { stage: "PRONTO" })).s, 409); assert.equal((await api("content/s1/stage", { stage: "PUBLICADO" })).s, 409);
  let r = await api("content/s1", { ...full, no_link_reason: "Nenhum produto em destaque", parent_id: "mae", revision: c.revision });
  assert.equal(r.s, 200); c = item(r, "s1"); assert.ok(c.gates.every(g => g.ok));
  assert.equal((await api("content/s1/approve", { hash: "velho" })).j.error, "conflict");
  r = await api("content/s1/approve", { hash: c.hash }); c = item(r, "s1");
  assert.equal(c.stage, "PRONTO"); assert.equal(c.approved, true);
});
test("editar depois de aprovado derruba a aprovação; tela velha não sobrescreve", async () => {
  let c = item(await api("state"), "s1");
  assert.equal((await api("content/s1", { title: "x", revision: c.revision - 1 })).j.error, "conflict");
  c = item(await api("content/s1", { title: "Outro título", revision: c.revision }), "s1");
  assert.equal(c.stage, "REVISAO"); assert.equal(c.approved, false);
  assert.equal((await api("content/s1/publish", { url: "https://youtu.be/BBBBBBBBBBB" })).j.error, "approval");
  c = item(await api("content/s1", { file_ref: "outro.mp4", revision: c.revision }), "s1"); assert.equal(c.checks.watched, false);
  c = item(await api("content/s1", { ...full, revision: c.revision }), "s1"); await api("content/s1/approve", { hash: c.hash });
});
test("trocar o link de afiliado também invalida a aprovação", async () => {
  let c = item(await api("state"), "l1"); c = item(await api("content/l1", { ...full, revision: c.revision }), "l1");
  c = item(await api("content/l1/approve", { hash: c.hash }), "l1"); assert.equal(c.approved, true);
  const r = await api("links", { product_id: "air", program: "Shopee", url: "https://s.shopee.com.br/novo999", org_id: "gk", confirm: true });
  c = item(r, "l1"); assert.equal(c.approved, false); assert.ok(r.j.todo.some(t => t.k === "reapprove" && t.id === "l1"));
  assert.equal((await api("content/l1/publish", { url: "https://youtu.be/CCCCCCCCCCC" })).j.error, "approval");
});
test("publicação: confere no YouTube o vídeo e o canal, não duplica e resiste a queda", async () => {
  const P = u => api("content/s1/publish", { url: u });
  assert.equal((await P("https://vimeo.com/1")).j.error, "video_url"); assert.equal((await P("https://youtu.be/BBBBBBBBBBB")).j.error, "not_public");
  yt.videos.BBBBBBBBBBB = { title: "T", author_url: "https://www.youtube.com/@obragk" }; assert.equal((await P("https://youtu.be/BBBBBBBBBBB")).j.error, "wrong_channel");
  yt.down = true; assert.equal((await P("https://youtu.be/BBBBBBBBBBB")).j.error, "youtube"); yt.down = false;
  assert.equal(item(await api("state"), "s1").stage, "PRONTO");
  yt.videos.BBBBBBBBBBB.author_url = "https://www.youtube.com/@Casa";
  const r = await P("https://www.youtube.com/shorts/BBBBBBBBBBB"); assert.equal(r.s, 200); assert.equal(item(r, "s1").publication.id, "BBBBBBBBBBB");
  assert.equal((await P("https://youtu.be/BBBBBBBBBBB")).s, 200);
  assert.equal((await db.prepare("SELECT COUNT(*) n FROM publications WHERE content_id='s1'").first()).n, 1);
  assert.equal((await api("content/s1", { title: "y", revision: item(r, "s1").revision })).j.error, "published");
});
test("pausa geral bloqueia aprovação e publicação", async () => {
  await api("pause", { paused: true });
  const c = item(await api("state"), "l1"); assert.equal((await api("content/l1/approve", { hash: c.hash })).s, 423); assert.equal((await api("content/l1/publish", { url: "https://youtu.be/CCCCCCCCCCC" })).s, 423);
  await api("pause", { paused: false });
});
test("canal sem ID confirmado não passa", async () => { assert.equal(item(await api("state"), "x1").gates.find(g => g.id === "channel").ok, false); });
test("receita: exige comprovante, não soma em dobro, estados separados", async () => {
  const t = { channel_id: "casa", kind: "COMISSAO", program: "Shopee", ref: "P-1", day: "2026-12-20", amount_cents: 1234, currency: "BRL", state: "PENDENTE", source: "relatório" };
  assert.equal((await api("money", { ...t, source: "" })).j.error, "proof"); assert.equal((await api("money", { ...t, amount_cents: 12.5 })).j.error, "amount");
  await api("money", t); const r = await api("money", { ...t, state: "PAGO" });
  assert.equal(r.j.transactions.length, 1); assert.equal(r.j.transactions[0].state, "PAGO"); assert.equal(r.j.transactions[0].org_id, "caroline");
});
test("métricas: guarda fonte e data; falha vira erro, nunca zero", async () => {
  yt.feed = '<feed><entry><yt:videoId>AAAAAAAAAAA</yt:videoId><title>Obra &amp; casa</title><media:statistics views="42441"/></entry></feed>';
  let r = await api("sync", {}); const m = r.j.metrics.find(x => x.video_id === "AAAAAAAAAAA"); assert.equal(m.views, 42441); assert.equal(m.title, "Obra & casa"); assert.ok(m.source && m.at);
  assert.equal((await api("sync", {})).s, 429);
  yt.down = true; await (await E.mf.getWorker()).scheduled({ cron: "17 10 * * *" }); await new Promise(x => setTimeout(x, 300)); yt.down = false;
  r = await api("state"); assert.equal(r.j.integrations[0].state, "ERRO"); assert.equal(r.j.metrics.find(x => x.video_id === "AAAAAAAAAAA").views, 42441);
});
test("produto volta a ser dúvida: links dele saem do ar", async () => {
  const r = await api("products/air", { name: "Airless", identity: "REVISAR", relation: "USADO_GESSOKIST", evidence: "vídeo" });
  assert.ok(r.j.links.every(l => l.status !== "ATIVO")); assert.ok(!item(r, "l1").full.includes("shopee"));
  assert.equal((await api("products", { name: "N", org_id: "caroline", relation: "USADO_CAROLINE" })).j.error, "evidence");
});
test("regras puras: Short sem link, IDs, etapas e feed", () => {
  const ch = { id: "a", org_id: "o", cta: "Veja", cta_url: "https://x.com/y" }, p = [{ id: "p", name: "P" }], l = [{ product_id: "p", org_id: "o", status: "ATIVO", program: "Amazon", url: "https://amzn.to/1" }];
  assert.ok(!/https/.test(buildDescription({ format: "short", description: "d" }, ch, p, l, "https://y.com"))); assert.match(buildDescription({ format: "long", description: "d" }, ch, p, l), /Como associado da Amazon/);
  assert.equal(videoId("https://youtube.com.mal.com/watch?v=AAAAAAAAAAA"), null); assert.equal(videoId("https://m.youtube.com/watch?v=AAAAAAAAAAA&t=3"), "AAAAAAAAAAA");
  assert.ok(canMove("PAUTA", "APROVADA")); assert.ok(!canMove("INBOX", "APROVADA")); assert.ok(!canMove("REVISAO", "PRONTO")); assert.deepEqual(parseFeed("<entry><yt:videoId>AAAAAAAAAAA</yt:videoId></entry>"), []);
});
test("toda ação fica registrada e as páginas têm cabeçalhos de segurança", async () => {
  assert.ok((await api("state")).j.audit.length > 10);
  const r = await fetch(E.url); assert.equal(r.status, 200); assert.match(r.headers.get("content-security-policy"), /frame-ancestors 'none'/);
});
test("ganhos: primeira leitura é base, vídeo novo conta, canal novo não infla", () => {
  const r = (day, channel_id, video_id, views) => ({ day, channel_id, video_id, views });
  const g = gains([r("2026-12-16", "a", "v1", 100), r("2026-12-17", "a", "v1", 130), r("2026-12-17", "a", "v2", 5), r("2026-12-17", "b", "w", 9000), r("2026-12-20", "a", "v1", 131), r("2026-12-20", "b", "w", 9010)]);
  assert.deepEqual(g.days, [{ day: "2026-12-17", from: "2026-12-16", views: 35 }, { day: "2026-12-20", from: "2026-12-17", views: 11 }]);
  assert.equal(g.video.v1, 1); assert.deepEqual(gains([r("2026-12-16", "a", "v1", 100)]).days, []);
});
