/**
 * Ricerca di creator da aggiungere alla watchlist.
 *
 * | Dove      | Nome esatto                  | Per parola                          |
 * |-----------|------------------------------|-------------------------------------|
 * | Instagram | Meta, gratis (non personali) | Apify, 0,0027 $ a risultato         |
 * | YouTube   | pagina pubblica, gratis      | pagina pubblica, gratis             |
 * | TikTok    | Apify                        | Apify, 0,006 $ a risultato          |
 *
 * Prezzi del piano gratuito Apify (5 $ al mese) letti il 2026-12-19. Con 10
 * risultati a volta: circa 185 ricerche Instagram, oppure circa 83 TikTok.
 * La ricerca per parola trova anche gli account personali.
 */
import { AXIOS_TIMEOUT_MS } from "@shared/const";
import { leggiInstagramViaMeta, traduciErroreMeta } from "./instagramMeta";
import {
  apifyRunSync, fetchChannel, fetchInstagramViaApify, fetchTikTokViaApify, hasApifyToken, median, outlierCanale,
  parseAbbreviatedCount, parseChannelInput, type FetchedChannel, type WatchPlatform,
} from "./watchlist";

const RISULTATI = 10;
const CACHE_MS = 24 * 3_600_000; // la stessa parola non si paga due volte nello stesso giorno
const CACHE_MAX = 200;

export interface CreatorTrovato {
  platform: WatchPlatform;
  handle: string;
  nome: string;
  avatar: string | null;
  follower: number | null;
  post: number | null;
  bio: string | null;
  verificato: boolean;
  privato: boolean;
}

export interface EsitoRicerca {
  risultati: CreatorTrovato[];
  avviso: string | null; // qualcosa non ha risposto, ma il resto c'e'
}

const cache = new Map<string, { fino: number; risultati: CreatorTrovato[] }>();

async function conCache(chiave: string, cerca: () => Promise<CreatorTrovato[]>): Promise<CreatorTrovato[]> {
  const c = cache.get(chiave);
  if (c && c.fino > Date.now()) return c.risultati;
  const risultati = await cerca();
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value as string);
  cache.set(chiave, { fino: Date.now() + CACHE_MS, risultati });
  return risultati;
}

export function leggiCanaliYouTube(html: string): CreatorTrovato[] {
  const inizio = html.indexOf("var ytInitialData = ");
  const fine = html.indexOf(";</script>", inizio);
  if (inizio < 0 || fine < 0) throw new Error("YouTube ha cambiato la pagina dei risultati.");
  const dati = JSON.parse(html.slice(html.indexOf("{", inizio), fine)) as unknown;
  const out: CreatorTrovato[] = [];
  type Testo = { simpleText?: string; runs?: { text: string }[] };
  const t = (x?: Testo) => x?.simpleText ?? x?.runs?.map((r) => r.text).join("") ?? "";
  const visita = (n: unknown): void => {
    if (!n || typeof n !== "object") return;
    if (Array.isArray(n)) { n.forEach(visita); return; }
    const c = (n as { channelRenderer?: Record<string, any> }).channelRenderer;
    if (c?.channelId) {
      // Da quando esistono gli @, YouTube mette il nome in subscriberCountText e gli iscritti in videoCountText.
      const campi = [t(c.subscriberCountText), t(c.videoCountText)];
      const nome = campi.find((x) => x.startsWith("@"));
      const iscritti = campi.find((x) => /subscriber|iscritt/i.test(x));
      const foto = c.thumbnail?.thumbnails?.at(-1)?.url as string | undefined;
      out.push({
        platform: "youtube", handle: nome?.slice(1) ?? c.channelId, nome: t(c.title),
        avatar: foto ? (foto.startsWith("//") ? `https:${foto}` : foto) : null,
        follower: iscritti ? parseAbbreviatedCount(iscritti) : null,
        post: null, bio: t(c.descriptionSnippet) || null,
        verificato: JSON.stringify(c.ownerBadges ?? []).includes("VERIFIED"), privato: false,
      });
      return;
    }
    Object.values(n).forEach(visita);
  };
  visita(dati);
  return out;
}

async function cercaYouTube(parola: string): Promise<CreatorTrovato[]> {
  const url = `https://www.youtube.com/results?${new URLSearchParams({ search_query: parola, sp: "EgIQAg==" })}`;
  const res = await fetch(url, {
    headers: {
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
      "Accept-Language": "en-US,en;q=0.9", Cookie: "CONSENT=YES+1",
    },
    signal: AbortSignal.timeout(AXIOS_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`YouTube non ha risposto (HTTP ${res.status}).`);
  return leggiCanaliYouTube(await res.text()).slice(0, 2 * RISULTATI);
}

async function cercaInstagram(parola: string): Promise<CreatorTrovato[]> {
  type Riga = {
    username?: string; fullName?: string; followersCount?: number; postsCount?: number; biography?: string;
    profilePicUrl?: string; private?: boolean; verified?: boolean;
  };
  // La virgola per l'Actor separa due ricerche diverse: qui e' sempre una sola.
  const righe = await apifyRunSync<Riga>(
    "apify~instagram-search-scraper",
    { search: parola.replace(/,/g, " "), searchType: "user", searchLimit: RISULTATI },
    RISULTATI * 0.0027,
  );
  return righe.filter((r) => r.username).map((r) => ({
    platform: "instagram", handle: r.username as string, nome: r.fullName || (r.username as string), avatar: r.profilePicUrl ?? null,
    follower: r.followersCount ?? null, post: r.postsCount ?? null, bio: r.biography || null,
    verificato: Boolean(r.verified), privato: Boolean(r.private),
  }));
}

async function cercaTikTok(parola: string): Promise<CreatorTrovato[]> {
  type Riga = {
    name?: string; nickName?: string; fans?: number; video?: number; signature?: string; avatar?: string;
    verified?: boolean; privateAccount?: boolean;
  };
  const righe = await apifyRunSync<Riga>(
    "clockworks~tiktok-user-search-scraper", { searchQueries: [parola], maxProfilesPerQuery: RISULTATI }, RISULTATI * 0.006,
  );
  return righe.filter((r) => r.name).map((r) => ({
    platform: "tiktok", handle: r.name as string, nome: r.nickName || (r.name as string), avatar: r.avatar ?? null,
    follower: r.fans ?? null, post: r.video ?? null, bio: r.signature || null,
    verificato: Boolean(r.verified), privato: Boolean(r.privateAccount),
  }));
}

/** Il nome dentro a un link o dopo una @: in quel caso si cerca solo quello, gratis. */
function nomeEsatto(testo: string, platform: WatchPlatform): string | null {
  if (!/^@|instagram\.com|youtube\.com|tiktok\.com/i.test(testo)) return null;
  const p = parseChannelInput(testo, platform);
  return p.platform === platform ? p.handle : null;
}

export async function cercaCreator(testo: string, platform: WatchPlatform): Promise<EsitoRicerca> {
  const parola = testo.trim();
  if (!parola) return { risultati: [], avviso: null };
  const esatto = nomeEsatto(parola, platform);

  if (platform === "instagram") {
    const candidato = esatto ?? (/^[\w.]{1,30}$/.test(parola) ? parola : null);
    let trovato: CreatorTrovato | null = null;
    let avviso: string | null = null;
    if (candidato) {
      try {
        const p = await leggiInstagramViaMeta(candidato);
        trovato = {
          platform, handle: candidato, nome: p.displayName ?? candidato, avatar: p.avatarUrl ?? null, follower: p.followers ?? null,
          post: p.mediaCount ?? null, bio: p.bio || null, verificato: false, privato: false,
        };
      } catch (e) {
        const err = traduciErroreMeta(e);
        if (err.motivo !== "non-visibile") avviso = err.message;
      }
    }
    if (esatto && trovato) return { risultati: [trovato], avviso: null };
    try {
      const altri = await conCache(`instagram:${parola.toLowerCase()}`, () => cercaInstagram(esatto ?? parola));
      const gia = trovato?.handle.toLowerCase();
      return { risultati: [...(trovato ? [trovato] : []), ...altri.filter((a) => a.handle.toLowerCase() !== gia)], avviso: null };
    } catch (e) {
      const perche = e instanceof Error ? e.message : String(e);
      if (trovato) return { risultati: [trovato], avviso: perche };
      throw new Error([avviso, perche].filter(Boolean).join(" "));
    }
  }
  const cerca = platform === "youtube" ? cercaYouTube : cercaTikTok;
  return { risultati: await conCache(`${platform}:${parola.toLowerCase()}`, () => cerca(esatto ?? parola)), avviso: null };
}

export interface Anteprima {
  follower: number | null;
  postMese: number;
  metrica: "visualizzazioni" | "mi piace";
  tipiche: number; // mediana
  migliori: { titolo: string | null; url: string; valore: number; outlier: number }[];
}

/** Numeri di un creator prima di seguirlo. Non salva niente. */
export function riassumi(c: FetchedChannel, ora = Date.now()): Anteprima {
  const posts = c.videos.map((v, i) => ({ id: i, views: v.views, likes: v.likes ?? 0, v }));
  const conViews = posts.filter((p) => p.views > 0);
  const suViews = conViews.length >= 3;
  const valori = suViews ? conViews : posts.filter((p) => p.likes > 0);
  const punti = outlierCanale(suViews ? conViews : posts);
  return {
    follower: c.followers ?? null,
    postMese: c.videos.filter((v) => v.publishedAt && ora - v.publishedAt.getTime() <= 30 * 86_400_000).length,
    metrica: suViews ? "visualizzazioni" : "mi piace",
    tipiche: Math.round(median(valori.map((p) => (suViews ? p.views : p.likes)))),
    migliori: valori
      .map((p) => ({ titolo: p.v.title ?? null, url: p.v.url, valore: suViews ? p.views : p.likes, outlier: punti.get(p.id) ?? 1 }))
      .sort((a, b) => b.outlier - a.outlier).slice(0, 3),
  };
}

export async function anteprimaCreator(platform: WatchPlatform, handle: string): Promise<Anteprima> {
  const pulito = parseChannelInput(`@${handle}`, platform).handle;
  if (platform === "youtube") return riassumi(await fetchChannel("youtube", pulito));
  if (platform === "tiktok") {
    const c = await fetchChannel("tiktok", pulito).catch(() => null);
    return riassumi(c && c.videos.length > 0 ? c : await fetchTikTokViaApify(pulito));
  }
  try {
    return riassumi(await leggiInstagramViaMeta(pulito));
  } catch (e) {
    if (!hasApifyToken()) throw e;
    return riassumi(await fetchInstagramViaApify(pulito));
  }
}
