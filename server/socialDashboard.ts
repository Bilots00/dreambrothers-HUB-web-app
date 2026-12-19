/**
 * Calcoli della dashboard social: solo funzioni pure, senza database.
 *
 * Due modi di contare le visualizzazioni, e la pagina dice sempre quale usa:
 *  - "guadagnate": differenza fra le letture di giorni diversi. E' il numero
 *    giusto, ma serve che il monitoraggio copra tutto il periodo;
 *  - "per-uscita": totale di oggi dei post usciti nel periodo. C'e' subito, ma
 *    un post vecchio ha avuto piu' tempo, quindi non si confronta con prima.
 */
import { median } from "./watchlist";

const GIORNO_MS = 86_400_000;
export const FUSO = "Europe/Rome";

const formatoGiorno = new Intl.DateTimeFormat("en-CA", { timeZone: FUSO, year: "numeric", month: "2-digit", day: "2-digit" });
/** Giorno di calendario italiano, "2026-12-19". */
export function giornoDi(d: Date): string {
  return formatoGiorno.format(d);
}
export function spostaGiorno(giorno: string, n: number): string {
  return new Date(Date.parse(`${giorno}T12:00:00Z`) + n * GIORNO_MS).toISOString().slice(0, 10);
}
function distanza(da: string, a: string): number {
  return Math.round((Date.parse(`${a}T12:00:00Z`) - Date.parse(`${da}T12:00:00Z`)) / GIORNO_MS);
}

export interface CanaleDash {
  id: number; platform: string; handle: string; displayName: string | null; avatarUrl: string | null;
  followers: number; status: string; lastError: string | null; lastRefreshAt: Date | null;
}
export interface VideoDash {
  id: number; channelId: number; platform: string; url: string; title: string | null; thumbnailUrl: string | null;
  publishedAt: Date | null; views: number; likes: number; comments: number; outlierScore: number | null;
  mediaType: string | null; analysis: unknown;
}
export interface GiornoCanale { channelId: number; day: string; followers: number }
export interface GiornoVideo { videoId: number; channelId: number; day: string; views: number; capturedAt: Date }

export interface AnalisiLetta { argomento: string | null; hook: string | null; categoriaHook: string | null; formato: string | null }

const testo = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);
const dentro = (v: unknown, ...chiavi: string[]): string | null => {
  if (typeof v === "string") return testo(v);
  if (!v || typeof v !== "object") return null;
  for (const k of chiavi) {
    const t = testo((v as Record<string, unknown>)[k]);
    if (t) return t;
  }
  return null;
};

/** L'analisi la scrive un agente: le chiavi cambiano un po' da una volta all'altra. */
export function leggiAnalisi(raw: unknown): AnalisiLetta {
  let a = raw;
  if (typeof a === "string") {
    try { a = JSON.parse(a); } catch { a = null; }
  }
  const o = (a && typeof a === "object" ? a : {}) as Record<string, unknown>;
  const hook = o.hook;
  return {
    argomento: dentro(o.topic ?? o.argomento, "name", "label"),
    hook: dentro(hook, "spoken", "parlato", "text", "testo", "visual"),
    categoriaHook: testo(o.hook_category) ?? (typeof hook === "object" ? dentro(hook, "category", "categoria") : null),
    formato: dentro(o.storytelling_format ?? o.formato ?? o.format, "name", "nome", "label"),
  };
}

/** Views di un video a una certa eta', fra due letture. null se il monitoraggio e' iniziato dopo. */
export function visteAEta(
  publishedAt: Date, etaMs: number, letture: { capturedAt: Date; views: number }[],
): number | null {
  const punti = letture
    .map((l) => ({ eta: l.capturedAt.getTime() - publishedAt.getTime(), v: l.views }))
    .filter((p) => p.eta >= 0)
    .sort((a, b) => a.eta - b.eta);
  if (punti.length === 0) return null;
  // Se la prima lettura e' entro due giorni dall'uscita, si parte da zero con buona approssimazione.
  if (punti[0].eta <= 2 * GIORNO_MS) punti.unshift({ eta: 0, v: 0 });
  if (etaMs < punti[0].eta) return null;
  for (let i = 1; i < punti.length; i++) {
    if (etaMs <= punti[i].eta) {
      const [a, b] = [punti[i - 1], punti[i]];
      const quota = b.eta === a.eta ? 1 : (etaMs - a.eta) / (b.eta - a.eta);
      return Math.round(a.v + (b.v - a.v) * quota);
    }
  }
  const ultimo = punti[punti.length - 1];
  // Oltre l'ultima lettura si accetta un giorno e mezzo di ritardo, poi il dato e' vecchio.
  return etaMs - ultimo.eta <= 1.5 * GIORNO_MS ? ultimo.v : null;
}

/** Guadagno al giorno da letture cumulative. Un buco di piu' giorni si divide in parti uguali. */
function guadagni(righe: { day: string; valore: number }[], primaVale: boolean, negativi: boolean): Map<string, number> {
  const out = new Map<string, number>();
  const aggiungi = (g: string, n: number) => out.set(g, (out.get(g) ?? 0) + n);
  const r = [...righe].sort((a, b) => (a.day < b.day ? -1 : 1));
  if (r.length && primaVale) aggiungi(r[0].day, r[0].valore);
  for (let i = 1; i < r.length; i++) {
    const n = distanza(r[i - 1].day, r[i].day);
    const diff = r[i].valore - r[i - 1].valore;
    if (n <= 0 || (diff < 0 && !negativi)) continue;
    for (let k = 0; k < n; k++) aggiungi(spostaGiorno(r[i].day, -k), diff / n);
  }
  return out;
}

function perChiave<T>(righe: T[], chiave: (t: T) => number): Map<number, T[]> {
  const m = new Map<number, T[]>();
  for (const r of righe) {
    const k = chiave(r);
    const l = m.get(k);
    if (l) l.push(r); else m.set(k, [r]);
  }
  return m;
}

export interface Gruppo { nome: string; post: number; outlier: number; esempio: { titolo: string | null; url: string; outlier: number } | null }

/** Raggruppa e ordina per outlier tipico. Sotto i 3 post un gruppo non dice niente e resta fuori. */
export function raggruppa(video: VideoDash[], nomeDi: (v: VideoDash) => string | null, minimo = 3): Gruppo[] {
  const m = new Map<string, { nome: string; v: VideoDash[] }>();
  for (const v of video) {
    const nome = nomeDi(v);
    if (!nome || v.outlierScore == null) continue;
    const k = nome.toLowerCase();
    const g = m.get(k) ?? { nome, v: [] };
    g.v.push(v);
    m.set(k, g);
  }
  return Array.from(m.values())
    .filter((g) => g.v.length >= minimo)
    .map((g) => {
      const top = [...g.v].sort((a, b) => (b.outlierScore ?? 0) - (a.outlierScore ?? 0))[0];
      return {
        nome: g.nome, post: g.v.length,
        outlier: Math.round(median(g.v.map((v) => v.outlierScore ?? 0)) * 100) / 100,
        esempio: { titolo: top.title, url: top.url, outlier: top.outlierScore ?? 0 },
      };
    })
    .sort((a, b) => b.outlier - a.outlier || b.post - a.post);
}

const NOMI_FORMATO: Record<string, string> = { reel: "Reel", carosello: "Carosello", foto: "Foto", video: "Video lungo", short: "Short" };
const GIORNI = ["Domenica", "Lunedì", "Martedì", "Mercoledì", "Giovedì", "Venerdì", "Sabato"];

export interface DatiDashboard {
  canali: CanaleDash[];
  video: VideoDash[];
  giorniCanale: GiornoCanale[];
  giorniVideo: GiornoVideo[];
  /** 7, 30, 90. 0 = sempre. */
  giorni: number;
  ora: Date;
}

export function componiDashboard({ canali, video, giorniCanale, giorniVideo, giorni, ora }: DatiDashboard) {
  const oggi = giornoDi(ora);
  const primoPost = video.reduce<string | null>((m, v) => {
    if (!v.publishedAt) return m;
    const g = giornoDi(v.publishedAt);
    return !m || g < m ? g : m;
  }, null);
  const inizio = giorni > 0 ? spostaGiorno(oggi, 1 - giorni) : (primoPost ?? oggi);
  const prima = giorni > 0 ? { da: spostaGiorno(inizio, -giorni), a: spostaGiorno(inizio, -1) } : null;

  const nelPeriodo = (g: string, da: string, a: string) => g >= da && g <= a;
  const usciti = (da: string, a: string) => video.filter((v) => v.publishedAt && nelPeriodo(giornoDi(v.publishedAt), da, a));

  // ── Letture giornaliere ──
  const letturePerCanale = perChiave(giorniCanale, (r) => r.channelId);
  const letturePerVideo = perChiave(giorniVideo, (r) => r.videoId);
  const primaLettura = giorniCanale.reduce<string | null>((m, r) => (!m || r.day < m ? r.day : m), null);
  // Il periodo e' coperto se TUTTI i canali hanno una lettura entro il giorno prima dell'inizio.
  const copre = (da: string) => canali.length > 0 && canali.every((c) =>
    (letturePerCanale.get(c.id) ?? []).some((r) => r.day <= spostaGiorno(da, -1) || (giorni === 0 && r.day <= da)));

  const followerAlGiorno = new Map<string, number>();
  letturePerCanale.forEach((righe) => {
    guadagni(righe.map((r) => ({ day: r.day, valore: r.followers })), false, true)
      .forEach((n, g) => followerAlGiorno.set(g, (followerAlGiorno.get(g) ?? 0) + n));
  });

  const inizioCanale = new Map<number, string>();
  letturePerCanale.forEach((righe, id) => inizioCanale.set(id, righe.reduce((m, r) => (r.day < m ? r.day : m), righe[0].day)));
  const videoPerId = new Map(video.map((v) => [v.id, v]));
  const visteAlGiorno = new Map<string, number>();
  letturePerVideo.forEach((righe, id) => {
    const v = videoPerId.get(id);
    const avvio = v && inizioCanale.get(v.channelId);
    // Le prime views contano solo se il post e' uscito a monitoraggio gia' acceso.
    const natoDopo = Boolean(v?.publishedAt && avvio && giornoDi(v.publishedAt) > avvio);
    guadagni(righe.map((r) => ({ day: r.day, valore: r.views })), natoDopo, false)
      .forEach((n, g) => visteAlGiorno.set(g, (visteAlGiorno.get(g) ?? 0) + n));
  });

  const somma = (m: Map<string, number>, da: string, a: string) => {
    let t = 0;
    m.forEach((n, g) => { if (nelPeriodo(g, da, a)) t += n; });
    return Math.round(t);
  };
  const giorniLetti = new Set(giorniCanale.map((r) => r.day)).size;
  const modo: "guadagnate" | "per-uscita" = copre(inizio) ? "guadagnate" : "per-uscita";
  const confrontabile = Boolean(prima && copre(prima.da));

  const postOra = usciti(inizio, oggi);
  // Il periodo prima e' affidabile solo se abbiamo post almeno fin li': si leggono gli ultimi 50.
  const postPrima = prima && canali.every((c) => {
    const date = video.filter((v) => v.channelId === c.id && v.publishedAt).map((v) => giornoDi(v.publishedAt as Date));
    return date.some((g) => g <= prima.da);
  }) ? usciti(prima.da, prima.a).length : null;

  const visteUscita = new Map<string, number>();
  for (const v of postOra) {
    const g = giornoDi(v.publishedAt as Date);
    visteUscita.set(g, (visteUscita.get(g) ?? 0) + v.views);
  }
  const sorgente = modo === "guadagnate" ? visteAlGiorno : visteUscita;
  const serie: { giorno: string; viste: number; vistePrima: number | null; follower: number | null }[] = [];
  const lunghezza = Math.min(distanza(inizio, oggi) + 1, 730);
  for (let i = 0; i < lunghezza; i++) {
    const g = spostaGiorno(oggi, i - lunghezza + 1);
    serie.push({
      giorno: g,
      viste: Math.round(sorgente.get(g) ?? 0),
      vistePrima: modo === "guadagnate" && confrontabile && giorni > 0 ? Math.round(visteAlGiorno.get(spostaGiorno(g, -giorni)) ?? 0) : null,
      follower: primaLettura && g > primaLettura ? Math.round(followerAlGiorno.get(g) ?? 0) : null,
    });
  }

  // ── Ultimi video a pari eta' (un canale solo: canali diversi non si confrontano cosi') ──
  const conData = video.filter((v) => v.publishedAt && v.views > 0).sort((a, b) => (b.publishedAt as Date).getTime() - (a.publishedAt as Date).getTime());
  const ultimi = conData.slice(0, 8);
  const eta = ultimi[0] ? ora.getTime() - (ultimi[0].publishedAt as Date).getTime() : 0;
  const recenti = canali.length === 1
    ? ultimi.map((v, i) => ({
        ...scheda(v),
        piuNuovo: i === 0,
        visteAPariEta: i === 0 ? v.views : visteAEta(v.publishedAt as Date, eta, letturePerVideo.get(v.id) ?? []),
      })).sort((a, b) => (b.visteAPariEta ?? -1) - (a.visteAPariEta ?? -1))
    : [];

  // ── Cosa funziona: sempre sugli ultimi 90 giorni, per avere abbastanza post ──
  const base = video.filter((v) => v.outlierScore != null && v.publishedAt && ora.getTime() - v.publishedAt.getTime() <= 90 * GIORNO_MS);
  const letti = new Map(base.map((v) => [v.id, leggiAnalisi(v.analysis)]));
  const migliori = [...postOra].filter((v) => v.outlierScore != null)
    .sort((a, b) => (b.outlierScore ?? 0) - (a.outlierScore ?? 0)).slice(0, 8)
    .map((v) => ({ ...scheda(v), ...leggiAnalisi(v.analysis) }));

  return {
    periodo: { da: inizio, a: oggi, giorni },
    monitoraggio: { dal: primaLettura, giorniLetti },
    modoViste: modo,
    card: {
      follower: canali.reduce((s, c) => s + c.followers, 0),
      followerGuadagnati: giorniLetti >= 2
        ? { ora: somma(followerAlGiorno, inizio, oggi), prima: confrontabile && prima ? somma(followerAlGiorno, prima.da, prima.a) : null, parziale: modo !== "guadagnate" }
        : null,
      viste: {
        ora: modo === "guadagnate" ? somma(visteAlGiorno, inizio, oggi) : postOra.reduce((s, v) => s + v.views, 0),
        prima: modo === "guadagnate" && confrontabile && prima ? somma(visteAlGiorno, prima.da, prima.a) : null,
      },
      post: { ora: postOra.length, prima: postPrima },
    },
    serie,
    recenti,
    etaPiuNuovoOre: Math.round(eta / 3_600_000),
    migliori,
    insight: {
      postLetti: base.length,
      postAnalizzati: base.filter((v) => { const a = letti.get(v.id); return a?.argomento || a?.hook || a?.formato; }).length,
      tipi: raggruppa(base, (v) => (v.mediaType ? NOMI_FORMATO[v.mediaType] ?? v.mediaType : null)),
      giorni: raggruppa(base, (v) => GIORNI[new Date(`${giornoDi(v.publishedAt as Date)}T12:00:00Z`).getUTCDay()]),
      argomenti: raggruppa(base, (v) => letti.get(v.id)?.argomento ?? null, 2),
      hook: raggruppa(base, (v) => letti.get(v.id)?.categoriaHook ?? null, 2),
      narrazione: raggruppa(base, (v) => letti.get(v.id)?.formato ?? null, 2),
    },
  };

  function scheda(v: VideoDash) {
    const c = canali.find((x) => x.id === v.channelId);
    return {
      id: v.id, url: v.url, titolo: v.title, copertina: v.thumbnailUrl, canale: c?.handle ?? "", piattaforma: v.platform,
      pubblicato: v.publishedAt, viste: v.views, like: v.likes, commenti: v.comments, outlier: v.outlierScore, tipo: v.mediaType,
      primaDelMonitoraggio: !v.publishedAt || !inizioCanale.get(v.channelId) || giornoDi(v.publishedAt) <= (inizioCanale.get(v.channelId) as string),
    };
  }
}

export type Dashboard = ReturnType<typeof componiDashboard>;
