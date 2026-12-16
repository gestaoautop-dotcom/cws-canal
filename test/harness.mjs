import { Miniflare, convertV4MiniflareOptions, Response } from "miniflare";
import { readFileSync } from "node:fs";
import { extname } from "node:path";
const root = new URL("..", import.meta.url).pathname, read = p => readFileSync(root + p, "utf8");
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".webmanifest": "application/manifest+json" };
export const yt = { videos: {}, feed: "", down: false, calls: [] };
export async function start(opts = {}) {
  const mf = new Miniflare(convertV4MiniflareOptions({ ...opts, modulesRoot: root, modules: [{ type: "ESModule", path: root + "src/media.js" }, { type: "ESModule", path: root + "src/rules.js" }], compatibilityDate: "2026-12-01", d1Databases: ["DB"],
    serviceBindings: {
      // Imita o cws-leonardo: senha certa devolve cookie; /api/estado só responde com ele.
      LEONARDO: async req => { const u = new URL(req.url);
        if (u.pathname === "/login") return (await req.json()).senha === "certa" ? new Response("{}", { headers: { "set-cookie": "cws_s=caroline.9999999999999.abc_DEF-123; Path=/; HttpOnly" } }) : new Response("{}", { status: 401 });
        return new Response("{}", { status: (req.headers.get("cookie") || "").includes("abc_DEF-123") ? 200 : 401 }); },
      ASSETS: req => { let p = new URL(req.url).pathname; if (p === "/") p = "/index.html"; try { return new Response(read("app" + p), { headers: { "content-type": MIME[extname(p)] } }); } catch { return new Response("", { status: 404 }); } },
    },
    outboundService: req => { const u = new URL(req.url); yt.calls.push(u.href); if (yt.down) return new Response("", { status: 503 });
      if (u.pathname === "/feeds/videos.xml") return new Response(yt.feed);
      if (u.pathname === "/oembed") { const v = yt.videos[new URL(u.searchParams.get("url")).searchParams.get("v")]; return v ? Response.json(v) : new Response("", { status: 404 }); }
      return new Response("", { status: 500 }); },
  }));
  const url = await mf.ready, db = await mf.getD1Database("DB");
  for (const s of read("migrations/0001_media.sql").replace(/^--.*$/gm, "").split(";").map(x => x.trim()).filter(Boolean)) await db.prepare(s).run();
  const t = "2026-12-16T12:00:00Z", run = (s, ...b) => db.prepare(s).bind(...b).run();
  await run("INSERT INTO organizations VALUES ('caroline','Caroline',NULL),('gk','Empresa GK',NULL)");
  await run("INSERT INTO channels (id,org_id,name,handle,external_id,cta,sort,promise,buyer,metric) VALUES ('casa','caroline','Casa','@casa','UC1','Acompanhe a obra',1,'Promessa','Quem constrói','Comissões'),('obra','gk','Obra GK','@obragk','UC2','Peça orçamento',2,'Promessa','Construtores','Orçamentos'),('cws','caroline','CWS',NULL,NULL,'Fale comigo',3,'Promessa','Empresas','Contratos')");
  await run("INSERT INTO integrations (id,name,state,sort) VALUES ('yt-feed','Números públicos','MANUAL',1)");
  await run("INSERT INTO content (id,channel_id,title,format,stage,created_at,updated_at) VALUES ('mae','casa','Vídeo longo','long','PUBLICADO',?1,?1),('s1','casa','Short da obra','short','REVISAO',?1,?1),('l1','obra','Airless na prática','long','REVISAO',?1,?1),('x1','cws','Case','long','REVISAO',?1,?1)", t);
  await run("INSERT INTO publications (id,content_id,channel_id,url,status,at) VALUES ('AAAAAAAAAAA','mae','casa','https://www.youtube.com/watch?v=AAAAAAAAAAA','CONFIRMADO',?)", t);
  await run("INSERT INTO products (id,org_id,name,identity,relation,evidence,created_at,updated_at) VALUES ('air','gk','Airless','CONFIRMADO','USADO_GESSOKIST','vídeo',?1,?1),('cam','caroline','Câmera','REVISAR','A_CONFIRMAR',NULL,?1,?1)", t);
  let cookie = "";
  const api = async (p, d, h = {}) => { const r = await fetch(new URL("/api/" + p, url), { method: d ? "POST" : "GET", headers: { ...(d ? { "content-type": "application/json", origin: url.origin } : {}), cookie, ...h }, body: d && JSON.stringify(d) }); const c = r.headers.get("set-cookie"); if (c) cookie = c.split(";")[0]; return { s: r.status, j: await r.json() }; };
  return { mf, url, db, api, logout: () => cookie = "" };
}
