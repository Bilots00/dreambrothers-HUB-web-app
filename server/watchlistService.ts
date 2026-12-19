/**
 * Orchestrazione Watchlist: aggiunta canali, refresh dati, ricalcolo outlier.
 * Usato sia dal router tRPC (web app) sia dalle route REST (agente VPS / n8n).
 */
import {
  findWatchlistChannel, insertWatchlistChannel, updateWatchlistChannel,
  getWatchlistChannelById, getWatchlistChannels, upsertWatchlistVideo,
  getWatchlistVideoViews, setWatchlistVideoOutlier, saveWatchlistDay, lastWatchlistFetch,
} from "./db";
import { leggiInstagramViaMeta, traduciErroreMeta, type ErroreInstagramMeta } from "./instagramMeta";
import { giornoDi, spostaGiorno } from "./socialDashboard";
import {
  parseChannelInput, fetchChannel, outlierCanale, computeEngagementRate, tipoDaUrl,
  fetchInstagramViaApify, fetchTikTokViaApify, hasApifyToken,
  type WatchPlatform, type FetchedChannel, type FetchedVideo,
} from "./watchlist";

const OUTLIER_WINDOW_DAYS = 90;
const REFRESH_CONCURRENCY = 3;
// Gli account che passano da Apify costano: da soli si aggiornano una volta a settimana.
const GIORNI_FRA_LETTURE_A_PAGAMENTO = 7;

/** Normalizzazione handle unica per add e ingest (evita canali duplicati). */
function cleanHandle(raw: string): string {
  return raw.replace(/^@+/, "").replace(/[/?#].*$/, "").trim();
}

async function getOrCreateChannel(userId: number, platform: WatchPlatform, handle: string): Promise<number> {
  const existing = await findWatchlistChannel(userId, platform, handle);
  if (existing) return existing.id;
  return insertWatchlistChannel({ userId, platform, handle, status: "pending" });
}

/** Ricalcola l'outlier score di tutti i video del canale (mediana ultimi 90gg). */
export async function recomputeChannelOutliers(channelId: number): Promise<void> {
  const since = new Date(Date.now() - OUTLIER_WINDOW_DAYS * 86_400_000);
  let vids = await getWatchlistVideoViews(channelId, since);
  // canali con pochi post recenti: usa tutto lo storico come baseline
  if (vids.filter((v) => v.views > 0).length < 3) vids = await getWatchlistVideoViews(channelId);
  const entries = Array.from(outlierCanale(vids).entries());
  for (const [id, score] of entries) await setWatchlistVideoOutlier(id, score);
}

/** Scrive canale + video arrivati da un fetch (o dall'ingest dell'agente VPS). */
export async function storeFetchedChannel(
  userId: number,
  channelId: number,
  platform: WatchPlatform,
  fetched: FetchedChannel
): Promise<{ videosStored: number }> {
  let stored = 0;
  const inizio = new Date(Date.now() - 2_000); // la colonna ha i secondi, non i millesimi
  for (const v of fetched.videos) {
    if (!v.platformVideoId) continue;
    const engagement = computeEngagementRate(v);
    await upsertWatchlistVideo({
      userId,
      channelId,
      platform,
      platformVideoId: v.platformVideoId,
      url: v.url,
      thumbnailUrl: v.thumbnailUrl ?? null,
      title: v.title ?? null,
      publishedAt: v.publishedAt ?? null,
      views: v.views ?? 0,
      likes: v.likes ?? 0,
      comments: v.comments ?? 0,
      shares: v.shares ?? 0,
      durationSec: v.durationSec ?? null,
      mediaType: v.mediaType ?? tipoDaUrl(platform, v.url),
      engagementRate: engagement != null ? engagement.toFixed(4) : null,
    });
    stored++;
  }
  await updateWatchlistChannel(channelId, {
    displayName: fetched.displayName ?? undefined,
    avatarUrl: fetched.avatarUrl ?? undefined,
    followers: fetched.followers || undefined, // uno 0 e' una lettura mancata, non sostituisce il dato buono
    platformChannelId: fetched.platformChannelId ?? undefined,
    status: "active",
    lastError: null,
    lastRefreshAt: new Date(),
  });
  await recomputeChannelOutliers(channelId);
  await saveWatchlistDay(channelId, giornoDi(new Date()), fetched.followers, inizio);
  return { videosStored: stored };
}

export type EsitoLettura =
  | { tipo: "dati"; dati: FetchedChannel }
  | { tipo: "aspetta" } // account a pagamento letto da poco: restano i dati che ci sono
  | { tipo: "fermo"; perche: string }; // manca qualcosa che deve sistemare Andrea

interface Lettori {
  meta: (handle: string) => Promise<FetchedChannel>;
  apify: ((handle: string) => Promise<FetchedChannel>) | null;
  ultimaLettura: () => Promise<string | null>;
  oggi: string;
}

async function lettoDaPoco(l: Pick<Lettori, "ultimaLettura" | "oggi">): Promise<boolean> {
  const ultima = await l.ultimaLettura();
  return Boolean(ultima && ultima > spostaGiorno(l.oggi, -GIORNI_FRA_LETTURE_A_PAGAMENTO));
}

/**
 * Instagram: prima Meta (gratis, account business e creator). Apify solo se
 * l'account e' personale, oppure se lo chiede una persona con un clic.
 * Se al token manca un permesso non si ripiega su Apify in automatico: con 22
 * canali finirebbe il credito del mese in pochi giorni.
 */
export async function leggiInstagram(handle: string, manuale: boolean, l: Lettori): Promise<EsitoLettura> {
  let err: ErroreInstagramMeta;
  try {
    return { tipo: "dati", dati: await l.meta(handle) };
  } catch (e) {
    err = traduciErroreMeta(e);
  }
  const personale = err.motivo === "non-visibile";
  if (!l.apify || (!personale && !manuale)) return { tipo: "fermo", perche: err.message };
  if (!manuale && (await lettoDaPoco(l))) return { tipo: "aspetta" };
  try {
    return { tipo: "dati", dati: await l.apify(handle) };
  } catch (e) {
    return { tipo: "fermo", perche: `${err.message} ${e instanceof Error ? e.message : String(e)}` };
  }
}

async function leggiTikTok(handle: string, manuale: boolean, l: Omit<Lettori, "meta">): Promise<EsitoLettura> {
  const gratis = await fetchChannel("tiktok", handle).catch(() => null);
  // La pagina pubblica spesso da' i follower ma non i video: senza video non serve.
  if (gratis && gratis.videos.length > 0) return { tipo: "dati", dati: gratis };
  if (!l.apify) return { tipo: "fermo", perche: "TikTok non si legge dal server e manca Apify." };
  if (!manuale && (await lettoDaPoco(l))) return { tipo: "aspetta" };
  return { tipo: "dati", dati: await l.apify(handle) };
}

/** Aggiorna un canale. `manuale` = lo ha chiesto una persona per questo canale. */
export async function refreshWatchlistChannel(
  channelId: number,
  { manuale = false }: { manuale?: boolean } = {},
): Promise<{ ok: boolean; videosStored: number; fermo?: string; error?: string }> {
  const channel = await getWatchlistChannelById(channelId);
  if (!channel) return { ok: false, videosStored: 0, error: "Canale non trovato" };
  const platform = channel.platform as WatchPlatform;
  const comuni = {
    oggi: giornoDi(new Date()),
    ultimaLettura: async () => {
      const d = await lastWatchlistFetch(channelId);
      return d && giornoDi(d);
    },
  };
  try {
    const esito: EsitoLettura =
      platform === "youtube" ? { tipo: "dati", dati: await fetchChannel("youtube", channel.handle) }
      : platform === "tiktok" ? await leggiTikTok(channel.handle, manuale, { ...comuni, apify: hasApifyToken() ? fetchTikTokViaApify : null })
      : await leggiInstagram(channel.handle, manuale, { ...comuni, meta: leggiInstagramViaMeta, apify: hasApifyToken() ? fetchInstagramViaApify : null });

    if (esito.tipo === "aspetta") return { ok: true, videosStored: 0 };
    if (esito.tipo === "fermo") {
      await updateWatchlistChannel(channelId, { status: "pending", lastError: esito.perche, lastRefreshAt: new Date() });
      return { ok: true, videosStored: 0, fermo: esito.perche };
    }
    const { videosStored } = await storeFetchedChannel(channel.userId, channel.id, platform, esito.dati);
    return { ok: true, videosStored };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await updateWatchlistChannel(channelId, { status: "error", lastError: message, lastRefreshAt: new Date() });
    return { ok: false, videosStored: 0, error: message };
  }
}

/** Aggiunge un canale (da URL o handle+piattaforma) e fa subito il primo refresh. */
export async function addWatchlistChannel(
  userId: number,
  rawInput: string,
  platformHint?: WatchPlatform
): Promise<{ channelId: number; platform: WatchPlatform; handle: string; refresh: { ok: boolean; videosStored: number; fermo?: string; error?: string } }> {
  const { platform, handle } = parseChannelInput(rawInput, platformHint);
  const channelId = await getOrCreateChannel(userId, platform, handle);
  const refresh = await refreshWatchlistChannel(channelId, { manuale: true });
  return { channelId, platform, handle, refresh };
}

/** Aggiorna tutti i canali, a piccoli gruppi. Non spende: Apify parte solo per gli account personali, una volta a settimana. */
export async function refreshAllWatchlistChannels(userId: number): Promise<{ refreshed: number; fermi: number; errors: { handle: string; error: string }[] }> {
  const channels = await getWatchlistChannels(userId);
  let refreshed = 0;
  let fermi = 0;
  const errors: { handle: string; error: string }[] = [];
  for (let i = 0; i < channels.length; i += REFRESH_CONCURRENCY) {
    const batch = channels.slice(i, i + REFRESH_CONCURRENCY);
    const results = await Promise.all(batch.map((ch) => refreshWatchlistChannel(ch.id)));
    results.forEach((r, j) => {
      if (r.fermo) fermi++;
      else if (r.ok) refreshed++;
      else errors.push({ handle: `${batch[j].platform}/@${batch[j].handle}`, error: r.error ?? "sconosciuto" });
    });
  }
  return { refreshed, fermi, errors };
}

/** Ingest dall'agente VPS: upsert canale per handle + video già scrapeati. */
export async function ingestWatchlistData(
  userId: number,
  payload: {
    platform: WatchPlatform;
    handle: string;
    displayName?: string;
    avatarUrl?: string;
    followers?: number;
    platformChannelId?: string;
    videos?: Array<Partial<FetchedVideo> & { platformVideoId?: string; url?: string; publishedAt?: string | Date }>;
  }
): Promise<{ channelId: number; videosStored: number }> {
  const handle = cleanHandle(payload.handle);
  if (!handle) throw new Error("handle mancante");
  const channelId = await getOrCreateChannel(userId, payload.platform, handle);

  // url obbligatorio (è il link cliccabile della UI); id ricavabile dall'url ma
  // troncato a 191 char (VARCHAR + chiave unica)
  const videos: FetchedVideo[] = (payload.videos ?? [])
    .filter((v) => v.url)
    .map((v) => ({
      platformVideoId: String(v.platformVideoId ?? v.url).slice(0, 191),
      url: String(v.url),
      thumbnailUrl: v.thumbnailUrl,
      title: v.title,
      publishedAt: v.publishedAt ? new Date(v.publishedAt) : undefined,
      views: Number(v.views ?? 0),
      likes: Number(v.likes ?? 0),
      comments: Number(v.comments ?? 0),
      shares: Number(v.shares ?? 0),
      durationSec: v.durationSec != null ? Number(v.durationSec) : undefined,
    }));

  const { videosStored } = await storeFetchedChannel(userId, channelId, payload.platform, {
    handle,
    displayName: payload.displayName,
    avatarUrl: payload.avatarUrl,
    followers: payload.followers != null ? Number(payload.followers) : undefined,
    platformChannelId: payload.platformChannelId,
    videos,
  });
  return { channelId, videosStored };
}
