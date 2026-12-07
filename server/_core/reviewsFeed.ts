/* DreamBrothers — stelle delle recensioni fuori dal sito.
 *
 * 1. Feed XML "Product reviews" per Google Merchant Center (schema 2.4,
 *    https://www.google.com/shopping/reviews/schema/product/2.4/product_reviews.xsd): da qui arrivano le stelle
 *    negli annunci Shopping. Google vuole il feed completo almeno una volta al mese e almeno 50 recensioni in tutto.
 * 2. Metafield standard del prodotto reviews.rating (tipo rating, 1-5) e reviews.rating_count: li leggono i filtri
 *    di Search & Discovery, le stelle nelle schede prodotto e il Shop app.
 *
 * Una recensione conta come la conta il tema (sections/db-reviews.liquid): metaobject "reviews" ACTIVE con
 * source e rating compilati; per il prodotto serve anche il campo product.
 *
 * Qui non c'e' accesso diretto a Shopify: chi chiama passa la funzione admin() (vedi reviewsRoutes.ts),
 * cosi' la logica si prova senza rete.
 */

export type AdminFn = <T>(query: string, variables?: Record<string, unknown>) => Promise<T>;

export type ReviewRow = {
  id: string;
  handle: string;
  status: string; // ACTIVE | DRAFT
  rating: number | null;
  source: string;
  author: string;
  date: string;
  text: string;
  language: string;
  verified: boolean | null;
  productId: string | null;
};

export type ProductInfo = {
  id: string;
  handle: string;
  title: string;
  status: string;
  vendor: string;
  published: boolean; // ha un indirizzo sul negozio online
  skus: string[];
  gtins: string[];
  variantIds: string[];
};

/* ---------- lettura da Shopify ---------- */

const REVIEWS_PAGE = `query($after: String){ metaobjects(type: "reviews", first: 100, after: $after){
  pageInfo { hasNextPage endCursor }
  nodes { id handle capabilities { publishable { status } }
    rating: field(key: "rating"){ value } source: field(key: "source"){ value } author: field(key: "author"){ value }
    date: field(key: "date"){ value } text: field(key: "text"){ value } language: field(key: "language"){ value }
    verified: field(key: "verified"){ value } product: field(key: "product"){ value } } } }`;

export async function loadReviews(admin: AdminFn): Promise<ReviewRow[]> {
  const out: ReviewRow[] = [];
  let after: string | null = null;
  for (let page = 0; page < 100; page++) { // 10.000 recensioni: oltre, meglio fermarsi che girare all'infinito
    const d: any = await admin<any>(REVIEWS_PAGE, { after });
    const conn = d?.metaobjects;
    for (const n of conn?.nodes || []) out.push(rowOf(n));
    if (!conn?.pageInfo?.hasNextPage) break;
    after = conn.pageInfo.endCursor;
  }
  return out;
}

function rowOf(n: any): ReviewRow {
  const r = parseInt(n?.rating?.value ?? "", 10);
  const v = n?.verified?.value;
  return {
    id: String(n.id),
    handle: String(n.handle),
    status: String(n?.capabilities?.publishable?.status || "ACTIVE"),
    rating: r >= 1 && r <= 5 ? r : null,
    source: String(n?.source?.value || "").trim(),
    author: String(n?.author?.value || "").trim(),
    date: String(n?.date?.value || "").trim(),
    text: String(n?.text?.value || "").trim(),
    language: String(n?.language?.value || "").trim(),
    verified: v === "true" ? true : v === "false" ? false : null,
    productId: /^gid:\/\/shopify\/Product\/\d+$/.test(String(n?.product?.value || "")) ? String(n.product.value) : null,
  };
}

const PRODUCTS = `query($ids: [ID!]!){ nodes(ids: $ids){ ... on Product { id handle title status vendor onlineStoreUrl
  variants(first: 30){ nodes { id sku barcode } } } } }`;

export async function loadProducts(admin: AdminFn, ids: string[]): Promise<Map<string, ProductInfo>> {
  const map = new Map<string, ProductInfo>();
  const uniq = Array.from(new Set(ids));
  for (let i = 0; i < uniq.length; i += 20) {
    const d: any = await admin<any>(PRODUCTS, { ids: uniq.slice(i, i + 20) });
    for (const p of d?.nodes || []) {
      if (!p?.id) continue; // prodotto eliminato: nodes() restituisce null
      const vs: any[] = p.variants?.nodes || [];
      map.set(p.id, {
        id: p.id,
        handle: p.handle,
        title: p.title || "",
        status: p.status || "",
        vendor: (p.vendor || "").trim(),
        published: !!p.onlineStoreUrl,
        skus: uniqStr(vs.map((v) => v.sku)),
        gtins: uniqStr(vs.map((v) => v.barcode)).filter(isGtin),
        variantIds: vs.map((v) => String(v.id).split("/").pop() || "").filter(Boolean),
      });
    }
  }
  return map;
}

const uniqStr = (a: unknown[]) => Array.from(new Set(a.map((x) => String(x ?? "").trim()).filter(Boolean)));
/* GTIN vero: 8, 12, 13 o 14 cifre con la cifra di controllo giusta (un barcode inventato non aiuta, confonde). */
export function isGtin(s: string): boolean {
  if (!/^(\d{8}|\d{12,14})$/.test(s)) return false;
  const d = s.split("").map(Number);
  const check = d.pop()!;
  const sum = d.reverse().reduce((acc, n, i) => acc + n * (i % 2 === 0 ? 3 : 1), 0);
  return (10 - (sum % 10)) % 10 === check;
}

/* ---------- regole comuni ---------- */

/* Come il tema: pubblicata, con fonte e voto. */
export const countsOnSite = (r: ReviewRow) => r.status === "ACTIVE" && !!r.source && r.rating !== null;

/* ---------- metafield reviews.rating / reviews.rating_count ---------- */

export type Aggregate = { count: number; average: number };

export function aggregateFor(reviews: ReviewRow[], productId: string): Aggregate {
  const mine = reviews.filter((r) => r.productId === productId && countsOnSite(r));
  const sum = mine.reduce((a, r) => a + (r.rating || 0), 0);
  return { count: mine.length, average: mine.length ? sum / mine.length : 0 };
}

/* Valore del metafield di tipo rating: stringa JSON con due decimali, scala 1-5. */
export function ratingValue(avg: number): string {
  const v = Math.min(5, Math.max(1, Math.round(avg * 100) / 100));
  return JSON.stringify({ value: v.toFixed(2), scale_min: "1.0", scale_max: "5.0" });
}

/* Cambio appena fatto (il listing di Shopify puo' arrivare con qualche secondo di ritardo): lo si applica a mano. */
export type Override = { id: string; status: "ACTIVE" | "DELETED" };
export function applyOverride(reviews: ReviewRow[], o?: Override): ReviewRow[] {
  if (!o) return reviews;
  if (o.status === "DELETED") return reviews.filter((r) => r.id !== o.id);
  return reviews.map((r) => (r.id === o.id ? { ...r, status: "ACTIVE" } : r));
}

export type RatingResult = { productId: string; count: number; rating: string | null; action: "set" | "cleared" };

/* Ricalcola e scrive i metafield dei prodotti indicati. Senza recensioni i metafield si tolgono (niente stelle vecchie). */
export async function recomputeRatings(admin: AdminFn, productIds: string[], override?: Override, preloaded?: ReviewRow[]): Promise<RatingResult[]> {
  const ids = Array.from(new Set(productIds.filter((p) => /^gid:\/\/shopify\/Product\/\d+$/.test(p))));
  if (!ids.length) return [];
  const reviews = applyOverride(preloaded || (await loadReviews(admin)), override);
  const results: RatingResult[] = [];
  const toSet: any[] = [];
  const toClear: any[] = [];
  for (const id of ids) {
    const a = aggregateFor(reviews, id);
    if (a.count > 0) {
      const rating = ratingValue(a.average);
      toSet.push(
        { ownerId: id, namespace: "reviews", key: "rating", type: "rating", value: rating },
        { ownerId: id, namespace: "reviews", key: "rating_count", type: "number_integer", value: String(a.count) },
      );
      results.push({ productId: id, count: a.count, rating, action: "set" });
    } else {
      toClear.push({ ownerId: id, namespace: "reviews", key: "rating" }, { ownerId: id, namespace: "reviews", key: "rating_count" });
      results.push({ productId: id, count: 0, rating: null, action: "cleared" });
    }
  }
  for (let i = 0; i < toSet.length; i += 24) { // metafieldsSet accetta al massimo 25 voci
    const d: any = await admin<any>(
      `mutation($m: [MetafieldsSetInput!]!){ metafieldsSet(metafields: $m){ metafields { id } userErrors { field message code } } }`,
      { m: toSet.slice(i, i + 24) },
    );
    const errs = d?.metafieldsSet?.userErrors || [];
    if (errs.length) throw new Error("metafieldsSet: " + errs.map((e: any) => e.message).join("; "));
  }
  for (let i = 0; i < toClear.length; i += 24) {
    const d: any = await admin<any>(
      `mutation($m: [MetafieldIdentifierInput!]!){ metafieldsDelete(metafields: $m){ deletedMetafields { key } userErrors { field message } } }`,
      { m: toClear.slice(i, i + 24) },
    );
    const errs = d?.metafieldsDelete?.userErrors || [];
    if (errs.length) throw new Error("metafieldsDelete: " + errs.map((e: any) => e.message).join("; "));
  }
  return results;
}

/* ---------- feed XML per Google Merchant Center ---------- */

export type FeedOptions = {
  storeUrl: string;             // https://dream-brothers.com
  publisher: string;            // DreamBrothers
  excludeSources: string[];     // in minuscolo; di default "etsy" (vedi sotto)
  offerCountries: string[];     // per gli id offerta del canale Google di Shopify: shopify_IT_<prodotto>_<variante>
};

export type FeedStats = {
  generatedAt: string;
  included: number;
  products: number;
  bySource: Record<string, number>;
  excluded: Record<string, number>;
};

/* Nome senza cognome intero (Google vieta i nomi completi): "Craig Pontius" -> "Craig P.". */
const ANON = /^(inactive .*member|sign in with apple user|utente d\.?|anonymous|anonimo|[a-z0-9]\*+[a-z0-9]?)$/i;
export function reviewerName(raw: string): { name: string; anonymous: boolean } {
  const s = raw.replace(/\s+/g, " ").trim();
  if (!s || ANON.test(s) || s.includes("@")) return { name: "Anonymous", anonymous: true };
  const parts = s.split(" ");
  if (parts.length === 1) return { name: parts[0], anonymous: false };
  const last = parts[parts.length - 1].replace(/\.$/, "");
  const initial = last.charAt(0).toUpperCase();
  return { name: `${parts[0]} ${initial}.`, anonymous: false };
}

const xml = (s: string) => s
  .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, "")
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/* xs:dateTime con fuso: le date del metaobject sono gia' ISO; se manca il fuso si assume UTC. */
export function toTimestamp(s: string): string | null {
  if (!s) return null;
  const t = Date.parse(/[zZ]|[+-]\d\d:?\d\d$/.test(s) || !/T/.test(s) ? s : s + "Z");
  if (isNaN(t)) return null;
  return new Date(t).toISOString().replace(/\.\d{3}Z$/, "Z");
}
const LANG = /^[a-z]{2,3}(-[A-Za-z]{2,4})?$/;

export function buildFeed(reviews: ReviewRow[], products: Map<string, ProductInfo>, o: FeedOptions): { xml: string; stats: FeedStats } {
  const base = o.storeUrl.replace(/\/+$/, "");
  const excluded: Record<string, number> = {};
  const bySource: Record<string, number> = {};
  const skip = (why: string) => { excluded[why] = (excluded[why] || 0) + 1; };
  const usedProducts = new Set<string>();
  const items: string[] = [];
  const seen = new Set<string>();

  for (const r of reviews) {
    if (r.status !== "ACTIVE") { skip("non_pubblicata"); continue; }
    if (!r.source) { skip("senza_fonte"); continue; }
    if (r.rating === null) { skip("senza_voto"); continue; }
    if (!r.productId) { skip("senza_prodotto"); continue; }
    if (o.excludeSources.includes(r.source.toLowerCase())) { skip(`fonte_esclusa_${r.source.toLowerCase()}`); continue; }
    const p = products.get(r.productId);
    if (!p) { skip("prodotto_eliminato"); continue; }
    if (p.status !== "ACTIVE" || !p.published) { skip("prodotto_non_in_vendita"); continue; }
    const ts = toTimestamp(r.date);
    if (!ts) { skip("senza_data"); continue; }
    if (!r.text) { skip("senza_testo"); continue; }
    if (seen.has(r.handle)) { skip("doppione"); continue; }
    seen.add(r.handle);

    const who = reviewerName(r.author);
    const url = `${base}/products/${encodeURIComponent(p.handle)}`;
    const ids: string[] = [];
    if (p.gtins.length) ids.push(`<gtins>${p.gtins.map((g) => `<gtin>${xml(g)}</gtin>`).join("")}</gtins>`);
    const skus = [
      ...p.skus,
      ...o.offerCountries.flatMap((c) => p.variantIds.map((v) => `shopify_${c}_${p.id.split("/").pop()}_${v}`)),
    ];
    if (skus.length) ids.push(`<skus>${skus.map((s) => `<sku>${xml(s)}</sku>`).join("")}</skus>`);
    if (p.vendor) ids.push(`<brands><brand>${xml(p.vendor)}</brand></brands>`);

    // ordine degli elementi = xs:sequence dello schema 2.4
    items.push(
      `<review>` +
      `<review_id>${xml(r.handle)}</review_id>` +
      `<reviewer><name${who.anonymous ? ` is_anonymous="true"` : ""}>${xml(who.name)}</name></reviewer>` +
      (LANG.test(r.language) ? `<review_language>${xml(r.language)}</review_language>` : "") +
      `<review_timestamp>${ts}</review_timestamp>` +
      `<content>${xml(r.text)}</content>` +
      `<review_url type="group">${xml(url)}</review_url>` +
      `<ratings><overall min="1" max="5">${r.rating}</overall></ratings>` +
      `<products><product>` +
      (ids.length ? `<product_ids>${ids.join("")}</product_ids>` : "") +
      (p.title ? `<product_name>${xml(p.title)}</product_name>` : "") +
      `<product_url>${xml(url)}</product_url>` +
      `</product></products>` +
      (r.verified === true ? `<is_verified_purchase>true</is_verified_purchase>` : "") +
      `</review>`,
    );
    usedProducts.add(p.id);
    bySource[r.source] = (bySource[r.source] || 0) + 1;
  }

  const generatedAt = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
  const out =
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<!-- ${items.length} recensioni, generato ${generatedAt} -->\n` +
    `<feed xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:noNamespaceSchemaLocation="http://www.google.com/shopping/reviews/schema/product/2.4/product_reviews.xsd">\n` +
    `<version>2.4</version>\n` +
    `<publisher><name>${xml(o.publisher)}</name></publisher>\n` +
    (items.length ? `<reviews>\n${items.join("\n")}\n</reviews>\n` : "") +
    `</feed>\n`;
  return { xml: out, stats: { generatedAt, included: items.length, products: usedProducts.size, bySource, excluded } };
}

export function feedOptionsFromEnv(): FeedOptions {
  const list = (v: string | undefined, def: string) => (v ?? def).split(",").map((s) => s.trim()).filter(Boolean);
  return {
    storeUrl: process.env.REVIEWS_FEED_STORE_URL || "https://dream-brothers.com",
    publisher: process.env.REVIEWS_FEED_PUBLISHER || "DreamBrothers",
    // Etsy fuori di default: Google non accetta recensioni raccolte da altri siti ("syndicated from other sources",
    // Product Ratings policies, support.google.com/merchants/answer/6098512). Per cambiare: REVIEWS_FEED_EXCLUDE_SOURCES.
    excludeSources: list(process.env.REVIEWS_FEED_EXCLUDE_SOURCES, "etsy").map((s) => s.toLowerCase()),
    offerCountries: list(process.env.REVIEWS_FEED_OFFER_COUNTRIES, "IT").map((s) => s.toUpperCase()).filter((s) => /^[A-Z]{2}$/.test(s)),
  };
}
