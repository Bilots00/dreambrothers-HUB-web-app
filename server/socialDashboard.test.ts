import { describe, expect, it } from "vitest";
import { componiDashboard, giornoDi, leggiAnalisi, raggruppa, spostaGiorno, visteAEta, type CanaleDash, type GiornoCanale, type GiornoVideo, type VideoDash } from "./socialDashboard";
import { inizioLettura, schemaRapporto } from "./socialDashboardService";

const ORA = new Date("2026-12-19T10:00:00Z");
const G = 86_400_000;
const canale = (id = 1, followers = 1000): CanaleDash => ({ id, platform: "instagram", handle: `c${id}`, displayName: null, avatarUrl: null, followers, status: "active", lastError: null, lastRefreshAt: null });
const video = (id: number, giorniFa: number, views: number, extra: Partial<VideoDash> = {}): VideoDash => ({
  id, channelId: 1, platform: "instagram", url: `https://x/${id}`, title: `v${id}`, thumbnailUrl: null, publishedAt: new Date(ORA.getTime() - giorniFa * G),
  views, likes: 0, comments: 0, outlierScore: 1, mediaType: "reel", analysis: null, ...extra,
});
const gc = (giorniFa: number, followers: number, channelId = 1): GiornoCanale => ({ channelId, day: spostaGiorno("2026-12-19", -giorniFa), followers });
const gv = (videoId: number, giorniFa: number, views: number): GiornoVideo => ({ videoId, channelId: 1, day: spostaGiorno("2026-12-19", -giorniFa), views, capturedAt: new Date(ORA.getTime() - giorniFa * G) });
const fai = (p: Partial<Parameters<typeof componiDashboard>[0]>) => componiDashboard({ canali: [canale()], video: [], giorniCanale: [], giorniVideo: [], giorni: 7, ora: ORA, ...p });

describe("giorni", () => {
  it("il giorno e' quello italiano anche dopo mezzanotte e al cambio dell'ora", () => {
    expect(giornoDi(new Date("2026-12-18T23:30:00Z"))).toBe("2026-12-19");
    expect(giornoDi(new Date("2026-07-18T22:30:00Z"))).toBe("2026-07-19");
    expect(spostaGiorno("2026-03-29", 1)).toBe("2026-03-30");
    expect(spostaGiorno("2026-03-01", -1)).toBe("2026-02-28");
  });
  it("si legge abbastanza indietro anche per 7 giorni", () => {
    expect(inizioLettura(7, ORA)?.toISOString().slice(0, 10)).toBe("2026-08-21");
    expect(inizioLettura(0, ORA)).toBeNull();
  });
});

describe("dashboard senza storia", () => {
  it("conta i post usciti nel periodo e non inventa follower ne' confronti", () => {
    const d = fai({ video: [video(1, 1, 500), video(2, 3, 300), video(3, 30, 9999)] });
    expect(d.modoViste).toBe("per-uscita");
    expect(d.card.viste).toEqual({ ora: 800, prima: null });
    expect(d.card.followerGuadagnati).toBeNull();
    expect(d.card.post).toEqual({ ora: 2, prima: 0 });
    expect(d.serie).toHaveLength(7);
    expect(d.serie.reduce((s, r) => s + r.viste, 0)).toBe(800);
    expect(d.serie.every((r) => r.follower === null)).toBe(true);
  });
  it("se i post letti non arrivano al periodo prima, il confronto manca invece di essere falso", () => {
    expect(fai({ video: [video(1, 1, 500)] }).card.post).toEqual({ ora: 1, prima: null });
  });
  it("senza canali non si rompe", () => {
    expect(fai({ canali: [] }).card).toMatchObject({ follower: 0, viste: { ora: 0 }, post: { ora: 0 } });
  });
});

describe("dashboard con la storia", () => {
  const giorniCanale = Array.from({ length: 16 }, (_, i) => gc(i, 1000 - i * 10));
  it("guadagni e confronto con i 7 giorni prima", () => {
    const giorniVideo = Array.from({ length: 16 }, (_, i) => gv(1, i, 5000 - i * 100));
    const d = fai({ giorniCanale, giorniVideo, video: [video(1, 40, 5000)] });
    expect(d.modoViste).toBe("guadagnate");
    expect(d.card.followerGuadagnati).toEqual({ ora: 70, prima: 70, parziale: false });
    expect(d.card.viste).toEqual({ ora: 700, prima: 700 });
    expect(d.serie[0]).toMatchObject({ viste: 100, vistePrima: 100, follower: 10 });
  });
  it("le views gia' fatte prima del monitoraggio non contano, quelle di un video nuovo si'", () => {
    const d = fai({ giorniCanale, video: [video(1, 60, 90000), video(2, 2, 400)], giorniVideo: [gv(1, 1, 90000), gv(1, 0, 90050), gv(2, 2, 300), gv(2, 0, 400)] });
    expect(d.card.viste.ora).toBe(450);
  });
  it("un buco di giorni si divide, una correzione al ribasso delle views non toglie", () => {
    const d = fai({ giorniCanale, video: [video(1, 60, 0)], giorniVideo: [gv(1, 3, 100), gv(1, 1, 300), gv(1, 0, 250)] });
    expect(d.serie.slice(-4).map((r) => r.viste)).toEqual([0, 100, 100, 0]);
  });
  it("i follower persi sono un numero negativo", () => {
    expect(fai({ giorniCanale: [gc(8, 500), gc(0, 420)] }).card.followerGuadagnati?.ora).toBe(-70);
  });
  it("un canale seguito da poco rende parziale il totale", () => {
    const d = fai({ canali: [canale(1), canale(2)], giorniCanale: [...giorniCanale, gc(1, 50, 2), gc(0, 60, 2)] });
    expect(d.modoViste).toBe("per-uscita");
    expect(d.card.followerGuadagnati).toEqual({ ora: 80, prima: null, parziale: true });
  });
});

describe("video a pari eta'", () => {
  const usc = new Date("2026-12-01T00:00:00Z");
  const l = (g: number, views: number) => ({ capturedAt: new Date(usc.getTime() + g * G), views });
  it("interpola fra due letture", () => {
    expect(visteAEta(usc, 1.5 * G, [l(1, 100), l(2, 200)])).toBe(150);
    expect(visteAEta(usc, 0.5 * G, [l(1, 100)])).toBe(50);
  });
  it("senza letture di quell'eta' dice che non lo sa", () => {
    expect(visteAEta(usc, 2 * G, [l(10, 1000), l(11, 1100)])).toBeNull();
    expect(visteAEta(usc, 9 * G, [l(1, 100)])).toBeNull();
    expect(visteAEta(usc, G, [])).toBeNull();
  });
  it("le foto, che non hanno views, non entrano con uno zero finto", () => {
    expect(fai({ video: [video(1, 1, 100), video(2, 2, 0, { mediaType: "foto" })] }).recenti.map((r) => r.id)).toEqual([1]);
  });
  it("ordina gli ultimi 8 e vale per un canale solo", () => {
    const v = [video(1, 1, 100), video(2, 5, 999), video(3, 9, 50)];
    const d = fai({ video: v, giorniCanale: [gc(6, 1)], giorniVideo: [gv(2, 4, 400)] });
    expect(d.recenti.map((r) => [r.id, r.visteAPariEta])).toEqual([[2, 400], [1, 100], [3, null]]);
    expect(d.recenti[2].primaDelMonitoraggio).toBe(true);
    expect(fai({ canali: [canale(1), canale(2)], video: v }).recenti).toEqual([]);
  });
});

describe("insight", () => {
  it("legge l'analisi scritta in modi diversi", () => {
    expect(leggiAnalisi('{"topic":"Focus","hook":{"spoken":"Ciao","category":"curiosità"},"storytelling_format":{"name":"Lista"}}'))
      .toEqual({ argomento: "Focus", hook: "Ciao", categoriaHook: "curiosità", formato: "Lista" });
    expect(leggiAnalisi("rotto")).toEqual({ argomento: null, hook: null, categoriaHook: null, formato: null });
    expect(leggiAnalisi({ hook: "Frase" }).hook).toBe("Frase");
  });
  it("un gruppo con pochi post resta fuori", () => {
    const v = [1, 2, 3].map((i) => video(i, i, 1, { outlierScore: i })).concat(video(4, 1, 1, { mediaType: "foto", outlierScore: 50 }));
    expect(raggruppa(v, (x) => x.mediaType)).toMatchObject([{ nome: "reel", post: 3, outlier: 2, esempio: { outlier: 3 } }]);
  });
  it("il rapporto senza riassunto o con un link falso non si salva", () => {
    expect(schemaRapporto.safeParse({ riassunto: "ok", hook: [{ titolo: "a", url: "https://x.y/z" }] }).success).toBe(true);
    expect(schemaRapporto.safeParse({ hook: [] }).success).toBe(false);
    expect(schemaRapporto.safeParse({ riassunto: "ok", hook: [{ titolo: "a", url: "javascript:alert(1)" }] }).success).toBe(false);
  });
});
