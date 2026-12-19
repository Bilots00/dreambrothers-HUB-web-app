/**
 * Lettura dei profili Instagram con l'app Meta, senza cookie e senza estensioni.
 *
 * Si usa Business Discovery, la funzione ufficiale che legge i numeri pubblici
 * di altri account. Costo: zero.
 * Fonte (letta il 2026-12-19):
 * developers.facebook.com/docs/instagram-platform/instagram-api-with-facebook-login/business-discovery
 *
 * Cosa NON puo' fare, con nessun permesso: gli account personali, la ricerca per
 * parola (serve il nome esatto), TikTok. Per quelli c'e' creatorSearch.ts.
 */
import { createGraphClient, ErrorePubblicazione, eTokenFacebook, type GraphClient } from "./socialPublish";
import { tokenInstagramAttuale } from "./socialPublishStore";
import type { FetchedChannel, TipoContenuto } from "./watchlist";

export type MotivoMeta =
  | "non-configurato" // manca il token o l'id su Railway
  | "permesso" // il token c'e' ma non ha instagram_manage_insights
  | "token" // token scaduto, revocato o del tipo sbagliato
  | "non-visibile" // account personale, inesistente o con limite d'eta'
  | "limite" // troppe richieste, si riprova dopo
  | "altro";

export class ErroreInstagramMeta extends Error {
  constructor(readonly motivo: MotivoMeta, messaggio: string) {
    super(messaggio);
    this.name = "ErroreInstagramMeta";
  }
}

export const MESSAGGI_META: Record<MotivoMeta, string> = {
  "non-configurato": "Su Railway manca il token Instagram.",
  permesso: "Il token su Railway non ha il permesso instagram_manage_insights. Va generato un token nuovo.",
  token: "Il token Instagram su Railway non è valido. Va generato un token nuovo.",
  "non-visibile": "Meta non mostra questo account: è personale, oppure il nome è sbagliato.",
  limite: "Meta ha ricevuto troppe richieste. Si riprova da solo più tardi.",
  altro: "Meta ha risposto con un errore.",
};

const POST_LETTI = 50;
const CAMPI_POST =
  "id,caption,like_count,comments_count,view_count,permalink,timestamp,media_type,media_product_type,thumbnail_url,media_url";

interface MediaMeta {
  id: string;
  caption?: string;
  like_count?: number;
  comments_count?: number;
  view_count?: number;
  permalink?: string;
  timestamp?: string;
  media_type?: string;
  media_product_type?: string;
  thumbnail_url?: string;
  media_url?: string;
}

interface ProfiloMeta {
  id: string;
  username?: string;
  name?: string;
  biography?: string;
  website?: string;
  followers_count?: number;
  media_count?: number;
  profile_picture_url?: string;
  media?: { data?: MediaMeta[] };
}

/** Il codice del post sta nel link: e' lo stesso id usato finora in tabella, cosi' non nascono doppioni. */
export function codiceDaPermalink(permalink: string | undefined): string | null {
  return permalink?.match(/instagram\.com\/(?:[\w.]+\/)?(?:p|reel|reels|tv)\/([\w-]+)/i)?.[1] ?? null;
}

export function tipoDaMeta(m: Pick<MediaMeta, "media_type" | "media_product_type">): TipoContenuto {
  if (m.media_product_type === "REELS") return "reel";
  if (m.media_type === "CAROUSEL_ALBUM") return "carosello";
  if (m.media_type === "VIDEO") return "video";
  return "foto";
}

export function traduciErroreMeta(e: unknown): ErroreInstagramMeta {
  if (e instanceof ErroreInstagramMeta) return e;
  const codice = e instanceof ErrorePubblicazione ? e.codiceMeta : undefined;
  const testo = e instanceof Error ? e.message : String(e);
  let motivo: MotivoMeta = "altro";
  if (codice === 110 || /cannot be found|cannot find user|invalid user id/i.test(testo)) motivo = "non-visibile";
  else if (codice === 10 || codice === 200) motivo = "permesso";
  else if (codice === 190) motivo = "token";
  else if ([4, 9, 17, 32, 613].includes(codice ?? 0)) motivo = "limite";
  return new ErroreInstagramMeta(motivo, motivo === "altro" ? `${MESSAGGI_META.altro} ${testo}` : MESSAGGI_META[motivo]);
}

export interface AccessoMeta {
  graph: GraphClient;
  igUserId: string;
}

async function accessoDaRailway(): Promise<AccessoMeta> {
  const token = await tokenInstagramAttuale();
  const igUserId = (process.env.META_IG_USER_ID || "").trim();
  if (!token || !igUserId) throw new ErroreInstagramMeta("non-configurato", MESSAGGI_META["non-configurato"]);
  // Business Discovery esiste solo con i token di Facebook (EAA...), non con quelli di Instagram Login.
  if (!eTokenFacebook(token)) throw new ErroreInstagramMeta("token", MESSAGGI_META.token);
  return { graph: createGraphClient(token), igUserId };
}

export interface ProfiloInstagram extends FetchedChannel {
  bio?: string;
  sito?: string;
}

/** Legge follower e ultimi 50 post di un account business o creator. Lancia ErroreInstagramMeta. */
export async function leggiInstagramViaMeta(handle: string, accesso?: AccessoMeta): Promise<ProfiloInstagram> {
  // Il nome finisce dentro l'espressione dei campi: si accettano solo i caratteri che Instagram permette.
  if (!/^[\w.]{1,30}$/.test(handle)) throw new ErroreInstagramMeta("non-visibile", MESSAGGI_META["non-visibile"]);
  try {
    const { graph, igUserId } = accesso ?? (await accessoDaRailway());
    const r = await graph.get<{ business_discovery?: ProfiloMeta }>(`/${igUserId}`, {
      fields: `business_discovery.username(${handle}){id,username,name,biography,website,followers_count,media_count,profile_picture_url,media.limit(${POST_LETTI}){${CAMPI_POST}}}`,
    });
    const p = r.business_discovery;
    if (!p) throw new ErroreInstagramMeta("non-visibile", MESSAGGI_META["non-visibile"]);
    return {
      handle,
      displayName: p.name || handle,
      avatarUrl: p.profile_picture_url,
      followers: p.followers_count,
      mediaCount: p.media_count,
      platformChannelId: p.id,
      bio: p.biography,
      sito: p.website,
      videos: (p.media?.data ?? []).flatMap((m) => {
        const codice = codiceDaPermalink(m.permalink);
        if (!codice) return [];
        const tipo = tipoDaMeta(m);
        return [{
          platformVideoId: codice,
          url: m.permalink as string,
          // media_url di un video e' un mp4: come copertina vale solo per le foto
          thumbnailUrl: m.thumbnail_url ?? (tipo === "foto" || tipo === "carosello" ? m.media_url : undefined)
            ?? `https://www.instagram.com/p/${codice}/media/?size=l`,
          title: m.caption?.slice(0, 500),
          publishedAt: m.timestamp ? new Date(m.timestamp) : undefined,
          views: m.view_count ?? 0, // Meta le da' solo per i reel
          likes: m.like_count ?? 0, // manca se l'autore nasconde i mi piace
          comments: m.comments_count ?? 0,
          mediaType: tipo,
        }];
      }),
    };
  } catch (e) {
    throw traduciErroreMeta(e);
  }
}

export interface StatoInstagram {
  ok: boolean;
  motivo: MotivoMeta | null;
  messaggio: string | null;
}

let cacheStato: { fino: number; stato: StatoInstagram } | null = null;

/** Prova vera di lettura su un account sempre presente. Serve all'avviso in pagina. */
export async function statoInstagram(
  prova: () => Promise<unknown> = () => leggiInstagramViaMeta("instagram"),
  ora = Date.now(),
): Promise<StatoInstagram> {
  if (cacheStato && cacheStato.fino > ora) return cacheStato.stato;
  let stato: StatoInstagram;
  try {
    await prova();
    stato = { ok: true, motivo: null, messaggio: null };
  } catch (e) {
    const err = traduciErroreMeta(e);
    stato = { ok: false, motivo: err.motivo, messaggio: err.message };
  }
  cacheStato = { fino: ora + (stato.ok ? 30 : 2) * 60_000, stato };
  return stato;
}

export function azzeraStatoInstagram(): void {
  cacheStato = null;
}
