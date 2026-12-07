import type { Express, Request, Response, NextFunction } from "express";
import express from "express";
import crypto from "crypto";
import { sql } from "drizzle-orm";
import { getDb } from "../db";
import { loadReviews, loadProducts, buildFeed, feedOptionsFromEnv, recomputeRatings, type FeedStats, type Override } from "./reviewsFeed";

/* DreamBrothers — scritture della sezione Recensioni del tema (sections/db-reviews.liquid + assets/db-reviews.js).
 *
 * Il tema chiama {api_url}/submit|question|reply|vote appena l'impostazione "api_url" della sezione e' piena.
 * Base da incollare nel tema: https://<dominio railway>/api/reviews
 *
 * - POST /submit   -> metaobject "reviews" in BOZZA (moderazione), avviso Telegram con link "Pubblica".
 * - POST /question -> metaobject "product_questions" in BOZZA, avviso Telegram (la risposta si scrive in admin).
 * - POST /reply    -> NON si pubblica: resta in tabella, Telegram con link firmati Approva / Scarta;
 *                     approvando si aggiunge {"id","author","text","date","brand":false} al campo json "replies".
 * - POST /vote     -> arriva come text/plain da navigator.sendBeacon; +1 su helpful_yes, una volta per visitatore+recensione.
 * - GET  /feed.xml -> feed "Product reviews" per Google Merchant Center (stelle negli annunci Shopping), in cache 6 ore.
 *   GET  /feed/stats -> quante recensioni sono nel feed e perche' le altre restano fuori.
 * - Pubblica / Elimina da Telegram ricalcolano i metafield reviews.rating e reviews.rating_count del prodotto.
 *   POST /recompute (chiave) li ricalcola per tutti i prodotti con recensioni, o per ?product=<id>.
 *
 * Le email NON vanno mai nei metaobject (sono pubblici sullo storefront): restano nella tabella privata
 * review_submissions / review_replies_pending e nel messaggio Telegram ad Andrea.
 */

const ORIGINS = /^https:\/\/([a-z0-9-]+\.)*(dream-brothers\.com|dream-brothers\.it|dreambrothers\.it|myshopify\.com|shopifypreview\.com)$/i;
const BASE = "/api/reviews";
const QUESTIONS_TYPE = "product_questions";

function cors(req: Request, res: Response, next: NextFunction) {
  const o = String(req.headers.origin || "");
  if (ORIGINS.test(o)) {
    res.setHeader("Access-Control-Allow-Origin", o);
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");
    res.setHeader("Access-Control-Max-Age", "86400");
  }
  if (req.method === "OPTIONS") { res.status(204).end(); return; }
  next();
}

async function admin<T>(query: string, variables: Record<string, unknown> = {}): Promise<T> {
  const shop = process.env.SHOPIFY_SHOP;
  const token = process.env.SHOPIFY_ADMIN_TOKEN;
  if (!shop || !token) throw new Error("Mancano SHOPIFY_SHOP / SHOPIFY_ADMIN_TOKEN");
  const url = `https://${String(shop).replace(/^https?:\/\//, "").replace(/\/$/, "")}`
    + `/admin/api/${process.env.SHOPIFY_API_VERSION || "2026-04"}/graphql.json`;
  const r = await fetch(url, {
    method: "POST",
    headers: { "X-Shopify-Access-Token": token, "Content-Type": "application/json" },
    body: JSON.stringify({ query, variables }),
  });
  const j: any = await r.json();
  if (j.errors) throw new Error(JSON.stringify(j.errors).slice(0, 300));
  return j.data as T;
}

/* ---------- utilita' ---------- */

const ipOf = (req: Request) => String(req.headers["x-forwarded-for"] || req.socket.remoteAddress || "").split(",")[0].trim();
const hits = new Map<string, number[]>();
function tooMany(key: string, max: number, windowMs = 60 * 60 * 1000): boolean {
  const now = Date.now();
  const h = (hits.get(key) || []).filter((t) => now - t < windowMs);
  if (h.length >= max) { hits.set(key, h); return true; }
  h.push(now); hits.set(key, h);
  if (hits.size > 20000) hits.clear(); // tetto di memoria: meglio dimenticare che crescere senza fine
  return false;
}

/* Testo pulito: niente caratteri di controllo, spazi compressi ai bordi. */
function clean(v: unknown, max: number, multiline = false): string {
  if (typeof v !== "string" && typeof v !== "number") return "";
  let s = String(v).replace(/\r\n?/g, "\n");
  s = multiline ? s.replace(/[\u0000-\u0009\u000B-\u001F\u007F]/g, "") : s.replace(/[\u0000-\u001F\u007F]/g, " ");
  s = s.replace(/\n{3,}/g, "\n\n").trim();
  return s.length > max ? "" : s; // troppo lungo = rifiutato, non tagliato in silenzio
}
const EMAIL_RE = /^[^\s@<>()]{1,64}@[^\s@<>()]{1,190}\.[a-z]{2,24}$/i;
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const HONEYPOTS = ["website", "hp", "honeypot", "company", "url", "_gotcha", "fax"];
const isBot = (b: any) => HONEYPOTS.some((k) => b && typeof b[k] === "string" && b[k].trim() !== "");
const productGid = (v: unknown) => {
  const id = String(v ?? "").replace(/^gid:\/\/shopify\/Product\//, "");
  return /^\d{1,20}$/.test(id) ? `gid://shopify/Product/${id}` : null;
};
const handleOk = (v: unknown) => {
  const h = String(v ?? "").trim();
  return /^[a-z0-9][a-z0-9_-]{0,254}$/i.test(h) ? h : "";
};
const nowIso = () => new Date().toISOString().replace(/\.\d{3}Z$/, "Z");

/* Il corpo puo' arrivare come JSON vero o come text/plain (sendBeacon): si accettano entrambi. */
function bodyOf(req: Request): any {
  const b: any = req.body;
  if (typeof b === "string") { try { return JSON.parse(b); } catch { return {}; } }
  if (b && typeof b === "object" && !Buffer.isBuffer(b)) return b;
  return {};
}

function signSecret(): string {
  const adminTok = process.env.SHOPIFY_ADMIN_TOKEN || "";
  return process.env.REVIEWS_SECRET || (adminTok ? crypto.createHash("sha256").update("db-reviews-moderation:" + adminTok).digest("hex") : "");
}
function sign(payload: string): string {
  const s = signSecret();
  return s ? crypto.createHmac("sha256", s).update(payload).digest("hex").slice(0, 32) : "";
}
function sigOk(payload: string, sig: unknown): boolean {
  const exp = sign(payload);
  const got = String(sig || "");
  if (!exp || got.length !== exp.length) return false;
  return crypto.timingSafeEqual(Buffer.from(exp), Buffer.from(got));
}
function publicBase(req: Request): string {
  const fixed = process.env.PUBLIC_BASE_URL || (process.env.RAILWAY_PUBLIC_DOMAIN ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}` : "");
  return (fixed || `https://${req.headers.host}`).replace(/\/+$/, "");
}
function adminUrl(type: string, gid: string): string {
  const shop = String(process.env.SHOPIFY_SHOP || "").replace(/^https?:\/\//, "").replace(/\.myshopify\.com.*$/, "").replace(/\/$/, "");
  return shop ? `https://admin.shopify.com/store/${shop}/content/metaobjects/entries/${type}/${gid.split("/").pop()}` : "";
}

async function telegram(text: string, buttons: Array<{ text: string; url: string }> = []): Promise<void> {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;
  if (!token || !chatId) return;
  try {
    const body: any = { chat_id: chatId, text, parse_mode: "HTML", disable_web_page_preview: true };
    const ok = buttons.filter((b) => /^https:\/\//.test(b.url));
    if (ok.length) body.reply_markup = { inline_keyboard: [ok.map((b) => ({ text: b.text, url: b.url }))] };
    const r = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
    if (!r.ok) console.warn("[reviews] Telegram ha rifiutato:", r.status, (await r.text().catch(() => "")).slice(0, 200));
  } catch (e) {
    console.warn("[reviews] Telegram irraggiungibile:", e);
  }
}

/* ---------- tabelle private (email, risposte in attesa, voti) ---------- */

let tablesReady: Promise<void> | null = null;
function ensureTables(): Promise<void> {
  if (!tablesReady) {
    tablesReady = (async () => {
      const db = await getDb();
      if (!db) throw new Error("database unavailable");
      await db.execute(sql`CREATE TABLE IF NOT EXISTS review_submissions (
        id INT AUTO_INCREMENT PRIMARY KEY,
        kind VARCHAR(16) NOT NULL,
        metaobjectId VARCHAR(80) NULL,
        productHandle VARCHAR(191) NULL,
        author VARCHAR(80) NULL,
        email VARCHAR(255) NULL,
        ip VARCHAR(64) NULL,
        createdAt TIMESTAMP NULL
      )`);
      await db.execute(sql`CREATE TABLE IF NOT EXISTS review_replies_pending (
        id VARCHAR(24) PRIMARY KEY,
        reviewHandle VARCHAR(255) NOT NULL,
        author VARCHAR(80) NOT NULL,
        email VARCHAR(255) NULL,
        text TEXT NOT NULL,
        locale VARCHAR(16) NULL,
        status VARCHAR(12) NOT NULL DEFAULT 'pending',
        ip VARCHAR(64) NULL,
        createdAt TIMESTAMP NULL,
        decidedAt TIMESTAMP NULL
      )`);
      await db.execute(sql`CREATE TABLE IF NOT EXISTS review_votes (
        id INT AUTO_INCREMENT PRIMARY KEY,
        reviewHandle VARCHAR(191) NOT NULL,
        voter VARCHAR(64) NOT NULL,
        vote VARCHAR(8) NOT NULL,
        createdAt TIMESTAMP NULL,
        UNIQUE KEY uniq_vote (reviewHandle, voter)
      )`);
    })().catch((e) => { tablesReady = null; throw e; });
  }
  return tablesReady;
}
async function db() { await ensureTables(); const d = await getDb(); if (!d) throw new Error("database unavailable"); return d; }
const rowsOf = (r: any): any[] => (Array.isArray(r) ? (Array.isArray(r[0]) ? r[0] : r) : r?.rows || []);

/* ---------- Shopify ---------- */

type Field = { key: string; value: string };
async function createDraft(type: string, fields: Field[]): Promise<{ id: string; handle: string }> {
  const d = await admin<any>(
    `mutation($m: MetaobjectCreateInput!){ metaobjectCreate(metaobject: $m){ metaobject { id handle } userErrors { field message code } } }`,
    { m: { type, fields, capabilities: { publishable: { status: "DRAFT" } } } },
  );
  const errs = d?.metaobjectCreate?.userErrors || [];
  if (errs.length) throw new Error(errs.map((e: any) => `${(e.field || []).join(".")}: ${e.message}`).join("; "));
  return d.metaobjectCreate.metaobject;
}
async function reviewByHandle(handle: string): Promise<any | null> {
  const d = await admin<any>(
    `query($h: MetaobjectHandleInput!){ metaobjectByHandle(handle: $h){ id handle capabilities { publishable { status } }
      replies: field(key: "replies"){ value } yes: field(key: "helpful_yes"){ value } author: field(key: "author"){ value }
      ph: field(key: "product_handle"){ value } } }`,
    { h: { type: "reviews", handle } },
  );
  return d?.metaobjectByHandle || null;
}
async function updateFields(id: string, fields: Field[]): Promise<void> {
  const d = await admin<any>(
    `mutation($id: ID!, $m: MetaobjectUpdateInput!){ metaobjectUpdate(id: $id, metaobject: $m){ metaobject { id } userErrors { field message } } }`,
    { id, m: { fields } },
  );
  const errs = d?.metaobjectUpdate?.userErrors || [];
  if (errs.length) throw new Error(errs.map((e: any) => e.message).join("; "));
}
async function setStatus(id: string, status: "ACTIVE" | "DRAFT"): Promise<void> {
  const d = await admin<any>(
    `mutation($id: ID!, $m: MetaobjectUpdateInput!){ metaobjectUpdate(id: $id, metaobject: $m){ metaobject { id } userErrors { field message } } }`,
    { id, m: { capabilities: { publishable: { status } } } },
  );
  const errs = d?.metaobjectUpdate?.userErrors || [];
  if (errs.length) throw new Error(errs.map((e: any) => e.message).join("; "));
}

/* Prodotto: dal riferimento se l'id e' buono, altrimenti nessun riferimento (la recensione non si perde). */
async function createWithProductFallback(type: string, fields: Field[]): Promise<{ id: string; handle: string }> {
  try {
    return await createDraft(type, fields);
  } catch (e: any) {
    if (!fields.some((f) => f.key === "product")) throw e;
    console.warn(`[reviews] ${type}: riprovo senza riferimento prodotto:`, e?.message);
    return await createDraft(type, fields.filter((f) => f.key !== "product"));
  }
}

/* ---------- pagine di moderazione (link dal messaggio Telegram) ---------- */

function page(res: Response, title: string, msg: string, status = 200) {
  res.status(status).type("html").send(`<!doctype html><html lang="it"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title><body style="font-family:system-ui,sans-serif;max-width:520px;margin:15vh auto;padding:0 20px;line-height:1.5">
<h1 style="font-size:28px;margin:0 0 12px">${esc(title)}</h1><p style="font-size:17px;color:#444">${msg}</p></body></html>`);
}

const fail = (res: Response, error: string, status = 400) => res.status(status).json({ success: false, error });

/* ---------- feed Merchant Center e stelle del prodotto ---------- */

const FEED_TTL = 6 * 60 * 60 * 1000;
let feedCache: { xml: string; stats: FeedStats; at: number } | null = null;
let feedBuilding: Promise<{ xml: string; stats: FeedStats; at: number }> | null = null;
function feed(fresh = false) {
  if (!fresh && feedCache && Date.now() - feedCache.at < FEED_TTL) return Promise.resolve(feedCache);
  if (!feedBuilding) {
    feedBuilding = (async () => {
      const reviews = await loadReviews(admin);
      const products = await loadProducts(admin, reviews.filter((r) => r.productId).map((r) => r.productId!));
      const built = buildFeed(reviews, products, feedOptionsFromEnv());
      feedCache = { ...built, at: Date.now() };
      return feedCache;
    })().finally(() => { feedBuilding = null; });
  }
  return feedBuilding;
}
/* Chiave per le operazioni protette: x-care-secret, oppure x-reviews-key = firma di "<azione>". */
function keyOk(req: Request, action: string): boolean {
  const care = process.env.CARE_WEBHOOK_SECRET;
  return (!!care && req.headers["x-care-secret"] === care) || sigOk(action, req.headers["x-reviews-key"]);
}
/* Prodotto della recensione (null per le domande o se non si riesce a leggerlo: la moderazione va avanti lo stesso). */
async function productOfReview(id: string): Promise<string | null> {
  try {
    const d = await admin<any>(`query($id: ID!){ metaobject(id: $id){ type product: field(key: "product"){ value } } }`, { id });
    const v = String(d?.metaobject?.product?.value || "");
    return d?.metaobject?.type === "reviews" && /^gid:\/\/shopify\/Product\/\d+$/.test(v) ? v : null;
  } catch (e: any) {
    console.warn("[reviews] prodotto della recensione non letto:", e?.message || e);
    return null;
  }
}
/* Dopo Pubblica/Elimina: stelle del prodotto aggiornate e feed da rifare. Un errore qui non annulla la moderazione. */
async function afterModeration(productId: string | null, o: Override): Promise<string> {
  feedCache = null;
  if (!productId) return "";
  try {
    const [r] = await recomputeRatings(admin, [productId], o);
    return r ? (r.count ? ` Stelle del prodotto aggiornate: ${r.count} recensioni.` : " Il prodotto non ha piu' recensioni: stelle tolte.") : "";
  } catch (e: any) {
    console.error("[reviews] ricalcolo stelle:", e?.message || e);
    return " (Stelle del prodotto non aggiornate: riprova con /recompute.)";
  }
}

export function registerReviewsRoutes(app: Express) {
  // sendBeacon manda text/plain: lo si legge come testo e si fa il parse in bodyOf()
  app.use(BASE, cors, express.text({ type: ["text/plain", "text/*"], limit: "32kb" }));

  app.get(BASE, (_req, res) => { res.json({ success: true, service: "db-reviews", endpoints: ["submit", "question", "reply", "vote", "feed.xml", "feed/stats"] }); });

  /* ---- feed recensioni per Google Merchant Center (pubblico: nomi gia' ridotti, nessuna email) ---- */
  app.get(`${BASE}/feed.xml`, async (req: Request, res: Response) => {
    try {
      const f = await feed(req.query.fresh === "1" && keyOk(req, "feed-fresh"));
      res.setHeader("Content-Type", "application/xml; charset=utf-8");
      res.setHeader("Cache-Control", "public, max-age=3600");
      res.setHeader("Last-Modified", new Date(f.at).toUTCString());
      res.setHeader("X-Reviews-Count", String(f.stats.included));
      res.send(f.xml);
    } catch (e: any) {
      console.error("[reviews] feed:", e?.message || e);
      res.status(503).type("text/plain").send("feed non disponibile, riprova tra poco");
    }
  });
  app.get(`${BASE}/feed/stats`, async (req: Request, res: Response) => {
    try {
      const f = await feed(req.query.fresh === "1" && keyOk(req, "feed-fresh"));
      res.json({ success: true, ...f.stats, minimum_google: 50, enough: f.stats.included >= 50, cached_at: new Date(f.at).toISOString() });
    } catch (e: any) {
      console.error("[reviews] feed stats:", e?.message || e);
      fail(res, "server_error", 500);
    }
  });

  /* ---- ricalcolo metafield reviews.rating / rating_count (tutti i prodotti con recensioni, o ?product=) ---- */
  app.post(`${BASE}/recompute`, async (req: Request, res: Response) => {
    if (!keyOk(req, "recompute")) { fail(res, "unauthorized", 401); return; }
    try {
      const reviews = await loadReviews(admin);
      const one = productGid(req.query.product);
      const ids = one ? [one] : Array.from(new Set(reviews.filter((r) => r.productId).map((r) => r.productId!)));
      const results = await recomputeRatings(admin, ids, undefined, reviews);
      feedCache = null;
      res.json({ success: true, products: results.length, results });
    } catch (e: any) {
      console.error("[reviews] recompute:", e?.message || e);
      fail(res, "server_error", 500);
    }
  });

  /* ---- nuova recensione ---- */
  app.post(`${BASE}/submit`, async (req: Request, res: Response) => {
    const ip = ipOf(req);
    if (tooMany(`submit:${ip}`, 5)) { fail(res, "too_many", 429); return; }
    const b = bodyOf(req);
    if (isBot(b)) { res.json({ success: true }); return; }
    const rating = Math.round(Number(b.rating));
    const author = clean(b.author, 60);
    const email = clean(b.email, 254).toLowerCase();
    const text = clean(b.text, 3000, true);
    const handle = handleOk(b.product_handle);
    const locale = clean(b.locale, 10).toLowerCase();
    if (!(rating >= 1 && rating <= 5)) { fail(res, "invalid_rating"); return; }
    if (author.length < 2) { fail(res, "invalid_author"); return; }
    if (email && !EMAIL_RE.test(email)) { fail(res, "invalid_email"); return; }
    if (text.length < 5) { fail(res, "invalid_text"); return; }
    try {
      const fields: Field[] = [
        { key: "rating", value: String(rating) },
        { key: "text", value: text },
        { key: "author", value: author },
        { key: "date", value: nowIso() },
        { key: "source", value: "Sito" },
        { key: "verified", value: "false" },
      ];
      if (locale) fields.push({ key: "language", value: locale });
      if (handle) fields.push({ key: "product_handle", value: handle });
      const pg = productGid(b.product_id);
      if (pg) fields.push({ key: "product", value: pg });
      const mo = await createWithProductFallback("reviews", fields);

      const d = await db();
      await d.execute(sql`INSERT INTO review_submissions (kind, metaobjectId, productHandle, author, email, ip, createdAt)
        VALUES ('review', ${mo.id}, ${handle || null}, ${author}, ${email || null}, ${ip.slice(0, 64)}, NOW())`);

      const pub = `${publicBase(req)}${BASE}/moderate?a=publish&id=${encodeURIComponent(mo.id)}&s=${sign("publish:" + mo.id)}`;
      const del = `${publicBase(req)}${BASE}/moderate?a=delete&id=${encodeURIComponent(mo.id)}&s=${sign("delete:" + mo.id)}`;
      await telegram(
        `⭐ <b>Nuova recensione (${rating}/5)</b> — in bozza\n` +
        `<b>${esc(clean(b.product_title, 200) || handle || "prodotto")}</b>\n` +
        `${esc(author)}${email ? ` · ${esc(email)}` : ""} · ${esc(locale || "?")}\n\n${esc(text.slice(0, 1500))}`,
        [{ text: "✅ Pubblica", url: pub }, { text: "🗑 Elimina", url: del }, { text: "Apri in admin", url: adminUrl("reviews", mo.id) }],
      );
      res.json({ success: true });
    } catch (e: any) {
      console.error("[reviews] submit:", e?.message || e);
      fail(res, "server_error", 500);
    }
  });

  /* ---- nuova domanda ---- */
  app.post(`${BASE}/question`, async (req: Request, res: Response) => {
    const ip = ipOf(req);
    if (tooMany(`question:${ip}`, 5)) { fail(res, "too_many", 429); return; }
    const b = bodyOf(req);
    if (isBot(b)) { res.json({ success: true }); return; }
    const author = clean(b.author, 60);
    const email = clean(b.email, 254).toLowerCase();
    const text = clean(b.text, 1500, true);
    const handle = handleOk(b.product_handle);
    const locale = clean(b.locale, 10).toLowerCase();
    if (author.length < 2) { fail(res, "invalid_author"); return; }
    if (email && !EMAIL_RE.test(email)) { fail(res, "invalid_email"); return; }
    if (text.length < 5) { fail(res, "invalid_text"); return; }
    try {
      const fields: Field[] = [
        { key: "question", value: text },
        { key: "author", value: author },
        { key: "date", value: nowIso() },
        { key: "helpful_yes", value: "0" },
      ];
      if (locale) fields.push({ key: "language", value: locale });
      const pg = productGid(b.product_id);
      if (pg) fields.push({ key: "product", value: pg });
      const mo = await createWithProductFallback(QUESTIONS_TYPE, fields);

      const d = await db();
      await d.execute(sql`INSERT INTO review_submissions (kind, metaobjectId, productHandle, author, email, ip, createdAt)
        VALUES ('question', ${mo.id}, ${handle || null}, ${author}, ${email || null}, ${ip.slice(0, 64)}, NOW())`);

      const del = `${publicBase(req)}${BASE}/moderate?a=delete&id=${encodeURIComponent(mo.id)}&s=${sign("delete:" + mo.id)}`;
      await telegram(
        `❓ <b>Nuova domanda</b> — in bozza, scrivi la risposta in admin e pubblica\n` +
        `<b>${esc(clean(b.product_title, 200) || handle || "prodotto")}</b>\n` +
        `${esc(author)}${email ? ` · ${esc(email)}` : ""} · ${esc(locale || "?")}\n\n${esc(text)}`,
        [{ text: "✍️ Rispondi in admin", url: adminUrl(QUESTIONS_TYPE, mo.id) }, { text: "🗑 Elimina", url: del }],
      );
      res.json({ success: true });
    } catch (e: any) {
      console.error("[reviews] question:", e?.message || e);
      fail(res, "server_error", 500);
    }
  });

  /* ---- risposta a una recensione: in attesa di approvazione ---- */
  app.post(`${BASE}/reply`, async (req: Request, res: Response) => {
    const ip = ipOf(req);
    if (tooMany(`reply:${ip}`, 8)) { fail(res, "too_many", 429); return; }
    const b = bodyOf(req);
    if (isBot(b)) { res.json({ success: true }); return; }
    const reviewHandle = handleOk(b.review);
    const author = clean(b.author, 60);
    const email = clean(b.email, 254).toLowerCase();
    const text = clean(b.text, 1500, true);
    const locale = clean(b.locale, 10).toLowerCase();
    if (!reviewHandle) { fail(res, "invalid_review"); return; }
    if (author.length < 2) { fail(res, "invalid_author"); return; }
    if (email && !EMAIL_RE.test(email)) { fail(res, "invalid_email"); return; }
    if (text.length < 2) { fail(res, "invalid_text"); return; }
    try {
      const review = await reviewByHandle(reviewHandle);
      if (!review) { fail(res, "review_not_found", 404); return; }
      const id = crypto.randomBytes(9).toString("base64url");
      const d = await db();
      await d.execute(sql`INSERT INTO review_replies_pending (id, reviewHandle, author, email, text, locale, status, ip, createdAt)
        VALUES (${id}, ${reviewHandle}, ${author}, ${email || null}, ${text}, ${locale || null}, 'pending', ${ip.slice(0, 64)}, NOW())`);
      const base = `${publicBase(req)}${BASE}/reply/decide?id=${id}`;
      await telegram(
        `💬 <b>Nuova risposta a una recensione</b> — non pubblicata\n` +
        `Recensione di ${esc(review.author?.value || "?")} (${esc(review.ph?.value || reviewHandle)})\n` +
        `${esc(author)}${email ? ` · ${esc(email)}` : ""}\n\n${esc(text)}`,
        [{ text: "✅ Approva", url: `${base}&a=approve&s=${sign("approve:" + id)}` }, { text: "🗑 Scarta", url: `${base}&a=reject&s=${sign("reject:" + id)}` }],
      );
      res.json({ success: true });
    } catch (e: any) {
      console.error("[reviews] reply:", e?.message || e);
      fail(res, "server_error", 500);
    }
  });

  /* ---- voto "Utile" (sendBeacon, text/plain) ---- */
  app.post(`${BASE}/vote`, async (req: Request, res: Response) => {
    const ip = ipOf(req);
    if (tooMany(`vote:${ip}`, 60)) { fail(res, "too_many", 429); return; }
    const b = bodyOf(req);
    const reviewHandle = handleOk(b.review);
    const visitor = clean(b.visitor, 64).replace(/[^\w.-]/g, "");
    if (!reviewHandle) { fail(res, "invalid_review"); return; }
    if (b.vote !== "yes") { fail(res, "invalid_vote"); return; }
    try {
      const d = await db();
      // un voto per visitatore e recensione; senza visitor id vale l'IP (anonimizzato). Il visitor id si puo' cambiare
      // a mano, quindi c'e' anche un tetto per IP sulla stessa recensione (largo: in 4G molti condividono un IP).
      if (tooMany(`vote:${ip}:${reviewHandle}`, 5, 24 * 60 * 60 * 1000)) { res.json({ success: true, duplicate: true }); return; }
      const voterIp = "ip:" + crypto.createHash("sha256").update(ip + ":" + signSecret().slice(0, 16)).digest("hex").slice(0, 40);
      const voters = [visitor ? "v:" + visitor : voterIp];
      const seen = rowsOf(await d.execute(sql`SELECT voter FROM review_votes WHERE reviewHandle = ${reviewHandle} AND voter IN (${sql.join(voters.map((v) => sql`${v}`), sql`, `)}) LIMIT 1`));
      if (seen.length) { res.json({ success: true, duplicate: true }); return; }

      const review = await reviewByHandle(reviewHandle);
      if (!review || review.capabilities?.publishable?.status !== "ACTIVE") { fail(res, "review_not_found", 404); return; }
      for (const v of voters) {
        await d.execute(sql`INSERT IGNORE INTO review_votes (reviewHandle, voter, vote, createdAt) VALUES (${reviewHandle}, ${v}, 'yes', NOW())`);
      }
      const yes = (parseInt(review.yes?.value || "0", 10) || 0) + 1;
      await updateFields(review.id, [{ key: "helpful_yes", value: String(yes) }]);
      res.json({ success: true, helpful_yes: yes });
    } catch (e: any) {
      console.error("[reviews] vote:", e?.message || e);
      fail(res, "server_error", 500);
    }
  });

  /* ---- moderazione dal telefono: link firmati nel messaggio Telegram ---- */
  app.get(`${BASE}/reply/decide`, async (req: Request, res: Response) => {
    const id = String(req.query.id || "");
    const a = req.query.a === "approve" ? "approve" : req.query.a === "reject" ? "reject" : "";
    if (!a || !/^[\w-]{6,24}$/.test(id) || !sigOk(`${a}:${id}`, req.query.s)) { page(res, "Link non valido", "Firma mancante o sbagliata.", 403); return; }
    try {
      const d = await db();
      const row = rowsOf(await d.execute(sql`SELECT * FROM review_replies_pending WHERE id = ${id} LIMIT 1`))[0];
      if (!row) { page(res, "Non trovata", "Questa risposta non esiste piu'.", 404); return; }
      if (row.status !== "pending") { page(res, "Gia' fatto", `Questa risposta e' gia' stata ${row.status === "approved" ? "pubblicata" : "scartata"}.`); return; }
      if (a === "reject") {
        await d.execute(sql`UPDATE review_replies_pending SET status = 'rejected', decidedAt = NOW() WHERE id = ${id}`);
        page(res, "Scartata", "La risposta non verra' pubblicata.");
        return;
      }
      const review = await reviewByHandle(row.reviewHandle);
      if (!review) { page(res, "Recensione sparita", "La recensione a cui rispondeva non esiste piu'.", 404); return; }
      let list: any[] = [];
      try { const p = JSON.parse(review.replies?.value || "[]"); if (Array.isArray(p)) list = p; } catch { /* campo vuoto o rotto: si riparte da zero */ }
      if (!list.some((r) => r && r.id === id)) {
        list.push({ id, author: row.author, text: row.text, date: nowIso(), brand: false });
        await updateFields(review.id, [{ key: "replies", value: JSON.stringify(list) }]);
      }
      await d.execute(sql`UPDATE review_replies_pending SET status = 'approved', decidedAt = NOW() WHERE id = ${id}`);
      page(res, "Pubblicata ✅", `La risposta di ${esc(row.author)} ora compare sotto la recensione.`);
    } catch (e: any) {
      console.error("[reviews] decide:", e?.message || e);
      page(res, "Errore", esc(e?.message || String(e)), 500);
    }
  });

  /* Risposte in attesa con i loro link (se un messaggio Telegram si perde). Chiave: x-care-secret, oppure
     x-reviews-key = firma di "list-pending" (si calcola solo conoscendo il token Admin). */
  app.get(`${BASE}/pending`, async (req: Request, res: Response) => {
    const care = process.env.CARE_WEBHOOK_SECRET;
    const okCare = !!care && req.headers["x-care-secret"] === care;
    if (!okCare && !sigOk("list-pending", req.headers["x-reviews-key"])) { fail(res, "unauthorized", 401); return; }
    try {
      const d = await db();
      const rows = rowsOf(await d.execute(sql`SELECT id, reviewHandle, author, email, text, locale, createdAt FROM review_replies_pending
        WHERE status = 'pending' ORDER BY createdAt DESC LIMIT 200`));
      const base = `${publicBase(req)}${BASE}/reply/decide`;
      res.json({
        success: true,
        pending: rows.map((r: any) => ({
          ...r,
          approve: `${base}?id=${r.id}&a=approve&s=${sign("approve:" + r.id)}`,
          reject: `${base}?id=${r.id}&a=reject&s=${sign("reject:" + r.id)}`,
        })),
      });
    } catch (e: any) {
      console.error("[reviews] pending:", e?.message || e);
      fail(res, "server_error", 500);
    }
  });

  app.get(`${BASE}/moderate`, async (req: Request, res: Response) => {
    const id = String(req.query.id || "");
    const a = req.query.a === "publish" ? "publish" : req.query.a === "delete" ? "delete" : "";
    if (!a || !/^gid:\/\/shopify\/Metaobject\/\d+$/.test(id) || !sigOk(`${a}:${id}`, req.query.s)) { page(res, "Link non valido", "Firma mancante o sbagliata.", 403); return; }
    try {
      // il prodotto si legge prima: dopo l'eliminazione la recensione non c'e' piu'. Le domande non hanno stelle.
      const product = await productOfReview(id);
      if (a === "publish") {
        await setStatus(id, "ACTIVE");
        const note = await afterModeration(product, { id, status: "ACTIVE" });
        page(res, "Pubblicata ✅", "La recensione ora e' visibile sul sito." + esc(note));
      } else {
        const d = await admin<any>(`mutation($id: ID!){ metaobjectDelete(id: $id){ deletedId userErrors { message } } }`, { id });
        const errs = d?.metaobjectDelete?.userErrors || [];
        if (errs.length) throw new Error(errs[0].message);
        const note = await afterModeration(product, { id, status: "DELETED" });
        page(res, "Eliminata", "Non comparira' sul sito." + esc(note));
      }
    } catch (e: any) {
      console.error("[reviews] moderate:", e?.message || e);
      page(res, "Errore", esc(e?.message || String(e)), 500);
    }
  });
}
