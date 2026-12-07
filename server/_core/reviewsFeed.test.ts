import { describe, it, expect } from "vitest";
import {
  buildFeed, aggregateFor, ratingValue, applyOverride, reviewerName, isGtin, toTimestamp, recomputeRatings,
  type ReviewRow, type ProductInfo, type FeedOptions,
} from "./reviewsFeed";

const P1 = "gid://shopify/Product/9739970937157";
const P2 = "gid://shopify/Product/111";
const rev = (o: Partial<ReviewRow>): ReviewRow => ({
  id: "gid://shopify/Metaobject/" + Math.random().toString().slice(2, 10), handle: "h-" + Math.random().toString(36).slice(2, 8),
  status: "ACTIVE", rating: 5, source: "Trustoo", author: "Alessandro Rossi", date: "2025-03-01T10:00:00Z",
  text: "Bellissima", language: "it", verified: null, productId: P1, ...o,
});
const products = new Map<string, ProductInfo>([
  [P1, { id: P1, handle: "dreamlamp", title: "DREAMLAMP™ | Vinyl & Aurora", status: "ACTIVE", vendor: "DreamBrothers", published: true, skus: ["sku_1"], gtins: [], variantIds: ["501"] }],
  [P2, { id: P2, handle: "old", title: "Old", status: "ARCHIVED", vendor: "DreamBrothers", published: false, skus: [], gtins: [], variantIds: [] }],
]);
const opts: FeedOptions = { storeUrl: "https://dream-brothers.com/", publisher: "DreamBrothers", excludeSources: ["etsy"], offerCountries: ["IT"] };

describe("feed Merchant Center", () => {
  it("tiene solo recensioni pubblicate, con fonte, voto, prodotto in vendita, e lascia fuori Etsy", () => {
    const reviews = [
      rev({ handle: "ok-1" }),
      rev({ handle: "draft", status: "DRAFT" }),
      rev({ handle: "nosource", source: "" }),
      rev({ handle: "norating", rating: null }),
      rev({ handle: "noproduct", productId: null }),
      rev({ handle: "etsy", source: "Etsy" }),
      rev({ handle: "archived", productId: P2 }),
      rev({ handle: "notext", text: "" }),
      rev({ handle: "ok-2", source: "Sito", rating: 3, author: "N***R", verified: true }),
    ];
    const { xml, stats } = buildFeed(reviews, products, opts);
    expect(stats.included).toBe(2);
    expect(stats.excluded).toMatchObject({ non_pubblicata: 1, senza_fonte: 1, senza_voto: 1, senza_prodotto: 1, fonte_esclusa_etsy: 1, prodotto_non_in_vendita: 1, senza_testo: 1 });
    expect(xml).toContain("<review_id>ok-1</review_id>");
    expect(xml).not.toContain("<review_id>etsy</review_id>");
    expect(xml).toContain('<name is_anonymous="true">Anonymous</name>');
    expect(xml).toContain("<is_verified_purchase>true</is_verified_purchase>");
    expect(xml).toContain("<product_url>https://dream-brothers.com/products/dreamlamp</product_url>");
    expect(xml).toContain("<sku>shopify_IT_9739970937157_501</sku>");
    expect(xml).toContain("<brand>DreamBrothers</brand>");
  });

  it("niente email e niente cognome intero; testo con caratteri speciali escapato", () => {
    const { xml } = buildFeed([rev({ author: "Mario Rossi", text: 'A&B <b>"top"</b>' })], products, opts);
    expect(xml).toContain("<name>Mario R.</name>");
    expect(xml).not.toContain("Rossi");
    expect(xml).toContain("A&amp;B &lt;b&gt;&quot;top&quot;&lt;/b&gt;");
    expect(reviewerName("x@y.com").anonymous).toBe(true);
    expect(reviewerName("Inactive Etsy Member").anonymous).toBe(true);
    expect(reviewerName("Giulia V.").name).toBe("Giulia V.");
  });

  it("ordine degli elementi come lo schema 2.4", () => {
    const { xml } = buildFeed([rev({})], products, opts);
    const order = ["review_id", "reviewer", "review_language", "review_timestamp", "content", "review_url", "ratings", "products"];
    const pos = order.map((t) => xml.indexOf(`<${t}`));
    expect(pos.every((p, i) => p > 0 && (i === 0 || p > pos[i - 1]))).toBe(true);
  });

  it("date e GTIN", () => {
    expect(toTimestamp("2024-08-17T08:00:00Z")).toBe("2024-08-17T08:00:00Z");
    expect(toTimestamp("2024-08-17T08:00:00")).toBe("2024-08-17T08:00:00Z");
    expect(toTimestamp("boh")).toBeNull();
    expect(isGtin("4006381333931")).toBe(true);
    expect(isGtin("4006381333932")).toBe(false);
    expect(isGtin("sku_3f48")).toBe(false);
  });
});

describe("metafield reviews.rating", () => {
  it("conta come il tema (pubblicate, con fonte e voto) e Etsy compreso", () => {
    const reviews = [rev({ rating: 5 }), rev({ rating: 4, source: "Etsy" }), rev({ rating: 1, status: "DRAFT" }), rev({ rating: 3, source: "" }), rev({ productId: P2 })];
    expect(aggregateFor(reviews, P1)).toEqual({ count: 2, average: 4.5 });
    expect(JSON.parse(ratingValue(4.5))).toEqual({ value: "4.50", scale_min: "1.0", scale_max: "5.0" });
  });

  it("applica il cambio appena fatto anche se il listing e' indietro", () => {
    const draft = rev({ status: "DRAFT", rating: 1 });
    const reviews = [rev({ rating: 5 }), draft];
    expect(aggregateFor(applyOverride(reviews, { id: draft.id, status: "ACTIVE" }), P1).count).toBe(2);
    expect(aggregateFor(applyOverride(reviews, { id: reviews[0].id, status: "DELETED" }), P1).count).toBe(0);
  });

  it("scrive i due metafield, o li toglie se non restano recensioni", async () => {
    const calls: Array<{ q: string; v: any }> = [];
    const admin = async (q: string, v: any = {}) => { calls.push({ q, v }); return (q.includes("metafieldsSet") ? { metafieldsSet: { userErrors: [] } } : { metafieldsDelete: { userErrors: [] } }) as any; };
    const res = await recomputeRatings(admin, [P1, P2], undefined, [rev({ rating: 5 }), rev({ rating: 4 })]);
    expect(res).toEqual([
      { productId: P1, count: 2, rating: ratingValue(4.5), action: "set" },
      { productId: P2, count: 0, rating: null, action: "cleared" },
    ]);
    const set = calls.find((c) => c.q.includes("metafieldsSet"))!.v.m;
    expect(set).toContainEqual({ ownerId: P1, namespace: "reviews", key: "rating_count", type: "number_integer", value: "2" });
    expect(calls.find((c) => c.q.includes("metafieldsDelete"))!.v.m).toContainEqual({ ownerId: P2, namespace: "reviews", key: "rating" });
  });
});
