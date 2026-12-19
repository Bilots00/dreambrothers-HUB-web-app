import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createGraphClient } from "./socialPublish";
import { azzeraStatoInstagram, codiceDaPermalink, ErroreInstagramMeta, leggiInstagramViaMeta, MESSAGGI_META, statoInstagram, type MotivoMeta } from "./instagramMeta";
import { leggiInstagram } from "./watchlistService";
import { assertAndChargeApify, azzeraLetturaApify, getApifyBudget, leggiConsumo } from "./apifyBudget";
import { outlierCanale, unisciPostApify } from "./watchlist";
import { leggiCanaliYouTube, riassumi } from "./creatorSearch";

const TOKEN = "EAAtokendiprova";
function accesso(risposta: unknown, visti: string[] = []) {
  const graph = createGraphClient(TOKEN, {
    fetchImpl: async (url) => { visti.push(url); return { ok: true, status: 200, json: async () => risposta }; },
  });
  return { graph, igUserId: "178" };
}
const errore = (code: number, message = "x", extra = {}) => ({ error: { code, message, ...extra } });

describe("lettura di Instagram con Meta", () => {
  it("chiede le visualizzazioni e usa il codice del link come id, cosi' non nascono doppioni", async () => {
    const visti: string[] = [];
    const c = await leggiInstagramViaMeta("kallaway", accesso({
      business_discovery: {
        id: "1", name: "Kallaway", followers_count: 1000, media_count: 7, biography: "bio",
        media: { data: [
          { id: "9001", permalink: "https://www.instagram.com/reel/DaiCxAkOpNb/", media_type: "VIDEO", media_product_type: "REELS", view_count: 1326552, like_count: 5, media_url: "https://x/v.mp4", timestamp: "2026-07-08T10:00:00+0000" },
          { id: "9002", permalink: "https://www.instagram.com/p/ABC_-1/", media_type: "CAROUSEL_ALBUM", media_url: "https://x/a.jpg", comments_count: 2 },
          { id: "9003" },
        ] },
      },
    }, visti));
    expect(decodeURIComponent(visti[0])).toContain("business_discovery.username(kallaway)");
    expect(decodeURIComponent(visti[0])).toContain("view_count");
    expect(visti[0]).not.toContain(TOKEN);
    expect(c).toMatchObject({ followers: 1000, mediaCount: 7, bio: "bio" });
    expect(c.videos).toHaveLength(2);
    expect(c.videos[0]).toMatchObject({ platformVideoId: "DaiCxAkOpNb", views: 1326552, mediaType: "reel" });
    expect(c.videos[0].thumbnailUrl).not.toContain(".mp4");
    expect(c.videos[1]).toMatchObject({ platformVideoId: "ABC_-1", views: 0, likes: 0, mediaType: "carosello", thumbnailUrl: "https://x/a.jpg" });
  });

  it.each<[number, string, MotivoMeta]>([
    [10, "(#10) Application does not have permission for this action", "permesso"],
    [190, "Error validating access token", "token"],
    [110, "Un testo che Meta puo' cambiare", "non-visibile"],
    [100, "The user with username: tizio cannot be found.", "non-visibile"],
    [4, "Application request limit reached", "limite"],
    [2, "boh", "altro"],
  ])("errore %i di Meta diventa un motivo chiaro", async (code, message, motivo) => {
    await expect(leggiInstagramViaMeta("tizio", accesso(errore(code, message)))).rejects.toMatchObject({ motivo });
  });

  it("un nome che prova a entrare nell'espressione dei campi non arriva a Meta", async () => {
    const visti: string[] = [];
    await expect(leggiInstagramViaMeta("a){id}", accesso({}, visti))).rejects.toMatchObject({ motivo: "non-visibile" });
    expect(visti).toHaveLength(0);
  });

  it("legge il codice da tutti i tipi di link", () => {
    expect(codiceDaPermalink("https://www.instagram.com/kallaway/reel/AbC/")).toBe("AbC");
    expect(codiceDaPermalink("https://www.instagram.com/tv/AbC/")).toBe("AbC");
    expect(codiceDaPermalink("https://www.instagram.com/kallaway/")).toBeNull();
  });

  it("lo stato dice cosa manca", async () => {
    azzeraStatoInstagram();
    const s = await statoInstagram(() => leggiInstagramViaMeta("instagram", accesso(errore(10))));
    expect(s).toEqual({ ok: false, motivo: "permesso", messaggio: MESSAGGI_META.permesso });
    azzeraStatoInstagram();
  });
});

describe("da dove si legge un canale Instagram", () => {
  const dati = { handle: "x", videos: [] };
  const no = (m: MotivoMeta) => async () => { throw new ErroreInstagramMeta(m, MESSAGGI_META[m]); };
  const base = { oggi: "2026-12-19", ultimaLettura: async () => null as string | null };

  it("se Meta risponde, Apify non si tocca", async () => {
    const apify = vi.fn();
    expect(await leggiInstagram("x", true, { ...base, meta: async () => dati, apify })).toEqual({ tipo: "dati", dati });
    expect(apify).not.toHaveBeenCalled();
  });
  it("account personale: Apify, ma in automatico solo dopo 7 giorni", async () => {
    const apify = vi.fn(async () => dati);
    const l = { ...base, meta: no("non-visibile"), apify };
    expect((await leggiInstagram("x", false, l)).tipo).toBe("dati");
    expect((await leggiInstagram("x", false, { ...l, ultimaLettura: async () => "2026-12-13" })).tipo).toBe("aspetta");
    expect((await leggiInstagram("x", false, { ...l, ultimaLettura: async () => "2026-12-12" })).tipo).toBe("dati");
    expect((await leggiInstagram("x", true, { ...l, ultimaLettura: async () => "2026-12-19" })).tipo).toBe("dati");
    expect(apify).toHaveBeenCalledTimes(3);
  });
  it("se al token manca il permesso, da solo non spende credito Apify", async () => {
    const apify = vi.fn(async () => dati);
    const l = { ...base, meta: no("permesso"), apify };
    expect(await leggiInstagram("x", false, l)).toEqual({ tipo: "fermo", perche: MESSAGGI_META.permesso });
    expect(apify).not.toHaveBeenCalled();
    expect((await leggiInstagram("x", true, l)).tipo).toBe("dati");
  });
});

describe("credito Apify", () => {
  const limiti = (usato: number) => ({ data: { current: { monthlyUsageUsd: usato }, limits: { maxMonthlyUsageUsd: 5 }, monthlyUsageCycle: { endAt: "2027-01-13T23:59:59.999Z" } } });
  beforeEach(() => { azzeraLetturaApify(); vi.stubEnv("APIFY_TOKEN", "t"); });
  afterEach(() => { azzeraLetturaApify(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

  it("usa il consumo vero e somma quello appena lanciato", async () => {
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify(limiti(0.06))));
    expect(await getApifyBudget()).toMatchObject({ spentUsd: 0.06, capUsd: 5, blocked: false, reale: true });
    await assertAndChargeApify("apify~instagram-search-scraper", 0.5);
    expect((await getApifyBudget()).spentUsd).toBe(0.56);
  });
  it("si ferma prima di superare il credito e dice quando riparte", async () => {
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify(limiti(4.99))));
    await expect(assertAndChargeApify("x", 0.03)).rejects.toThrow(/14 gennaio/);
  });
  it("una risposta strana non passa per zero", () => {
    expect(leggiConsumo({ data: {} })).toBeNull();
    expect(leggiConsumo(null)).toBeNull();
  });
});

describe("outlier e unione dei post", () => {
  it("foto e caroselli, senza views, si misurano sui mi piace e non prendono 0x", () => {
    const m = outlierCanale([
      { id: 1, views: 1000, likes: 100 }, { id: 2, views: 2000, likes: 100 }, { id: 3, views: 3000, likes: 100 },
      { id: 4, views: 0, likes: 500 }, { id: 5, views: 0, likes: 0 },
    ]);
    expect(m.get(3)).toBe(1.5);
    expect(m.get(4)).toBe(5);
    expect(m.has(5)).toBe(false);
  });
  it("lo stesso reel nei due Actor resta uno solo, con le views", () => {
    const v = unisciPostApify(
      [{ shortCode: "A", type: "Video", likesCount: -1 }, { shortCode: "B", type: "Sidecar", likesCount: 3 }, { shortCode: "C", type: "Image", likesCount: -1 }],
      [{ shortCode: "A", videoPlayCount: 900, likesCount: 9 }],
    );
    expect(v.map((x) => [x.platformVideoId, x.views, x.likes, x.mediaType])).toEqual([["A", 900, 9, "reel"], ["B", 0, 3, "carosello"], ["C", 0, 0, "foto"]]);
  });
});

describe("ricerca creator", () => {
  it("legge nome e iscritti dalla pagina di YouTube", () => {
    const dati = { x: [{ channelRenderer: {
      channelId: "UC1", title: { simpleText: "Michelle Knight" }, subscriberCountText: { simpleText: "@Brandmerry" },
      videoCountText: { simpleText: "3.77K subscribers" }, thumbnail: { thumbnails: [{ url: "//yt3.ggpht.com/a" }] },
      descriptionSnippet: { runs: [{ text: "I teach " }, { text: "storytelling" }] },
    } }] };
    expect(leggiCanaliYouTube(`<script>var ytInitialData = ${JSON.stringify(dati)};</script>`)[0]).toMatchObject({
      handle: "Brandmerry", nome: "Michelle Knight", follower: 3770, avatar: "https://yt3.ggpht.com/a", bio: "I teach storytelling",
    });
    expect(() => leggiCanaliYouTube("<html></html>")).toThrow(/cambiato/);
  });
  it("l'anteprima passa ai mi piace se mancano le views, e lo dice", () => {
    const ora = Date.parse("2026-12-19T12:00:00Z");
    const p = (views: number, likes: number, g: number) => ({ platformVideoId: `${views}${likes}`, url: "u", views, likes, publishedAt: new Date(ora - g * 86_400_000) });
    expect(riassumi({ handle: "x", followers: 10, videos: [p(100, 1, 1), p(200, 1, 2), p(900, 1, 40)] }, ora))
      .toMatchObject({ metrica: "visualizzazioni", tipiche: 200, postMese: 2, migliori: [{ valore: 900, outlier: 4.5 }, {}, {}] });
    expect(riassumi({ handle: "x", videos: [p(0, 10, 1), p(0, 20, 1), p(0, 60, 1)] }, ora)).toMatchObject({ metrica: "mi piace", tipiche: 20 });
  });
});
