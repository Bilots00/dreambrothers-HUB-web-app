/** Dashboard social: dal database ai calcoli, piu' il rapporto scritto da Claude. */
import { z } from "zod";
import {
  getWatchlistChannelById, getWatchlistDashboardData, getWatchlistReport, insertSocialChatMessage, insertWatchlistReport,
} from "./db";
import { componiDashboard, type Dashboard } from "./socialDashboard";

/** Quanto indietro leggere: il periodo, quello prima, e almeno 120 giorni per gli insight. */
export function inizioLettura(giorni: number, ora: Date): Date | null {
  return giorni > 0 ? new Date(ora.getTime() - Math.max(giorni * 2 + 60, 120) * 86_400_000) : null;
}

export async function dashboardSocial(userId: number, channelId: number | undefined, giorni: number): Promise<Dashboard> {
  const ora = new Date();
  const d = await getWatchlistDashboardData(userId, channelId, inizioLettura(giorni, ora));
  return componiDashboard({
    ...d,
    video: d.video.map((v) => ({ ...v, outlierScore: v.outlierScore != null ? Number(v.outlierScore) : null })),
    giorni,
    ora,
  });
}

const punto = z.object({ titolo: z.string().min(1).max(160), perche: z.string().max(600).default(""), url: z.string().regex(/^https:\/\//).max(500).optional() });

/** Le sei parti del rapporto. Ogni punto: cosa, perche', e il video che lo prova. */
export const schemaRapporto = z.object({
  riassunto: z.string().min(1).max(600),
  argomenti: z.array(punto).max(8).default([]),
  hook: z.array(punto).max(8).default([]),
  formati: z.array(punto).max(8).default([]),
  scrittura: z.array(punto).max(8).default([]),
  formula: z.string().max(1200).default(""),
  esecuzione: z.array(punto).max(8).default([]),
  videoLetti: z.number().int().min(0).default(0),
});
export type Rapporto = z.infer<typeof schemaRapporto>;

async function canaleMio(userId: number, channelId: number | null) {
  if (!channelId) return null;
  const c = await getWatchlistChannelById(channelId);
  if (!c || c.userId !== userId) throw new Error("Canale non trovato");
  return c;
}

export async function salvaRapporto(userId: number, channelId: number | null, contenuto: unknown): Promise<void> {
  await canaleMio(userId, channelId);
  await insertWatchlistReport(userId, channelId, schemaRapporto.parse(contenuto));
}

export async function ultimoRapporto(userId: number, channelId: number | null): Promise<{ creato: Date; contenuto: Rapporto } | null> {
  const r = await getWatchlistReport(userId, channelId);
  const letto = r && schemaRapporto.safeParse(typeof r.contentJson === "string" ? JSON.parse(r.contentJson) : r.contentJson);
  return r && letto?.success ? { creato: r.createdAt, contenuto: letto.data } : null;
}

/** Una volta al mese il rapporto si chiede da solo, se c'e' abbastanza da leggere. */
export async function rapportoMensile(userId: number): Promise<boolean> {
  const [d, ultimo] = await Promise.all([dashboardSocial(userId, undefined, 90), ultimoRapporto(userId, null)]);
  const vecchio = !ultimo || Date.now() - ultimo.creato.getTime() > 30 * 86_400_000;
  if (!vecchio || d.insight.postLetti < 15) return false;
  await chiediRapporto(userId, null);
  return true;
}

/** Chiede il rapporto al Social Media Manager, sul ponte chat che gia' esiste. */
export async function chiediRapporto(userId: number, channelId: number | null): Promise<void> {
  const c = await canaleMio(userId, channelId);
  const chi = c ? `@${c.handle} (${c.platform}, channel_id ${c.id})` : "tutta la watchlist";
  const filtro = c ? `&channel_id=${c.id}` : "";
  await insertSocialChatMessage({
    userId, role: "user", status: "new", source: "web",
    text: `[DASHBOARD → RAPPORTO] Scrivi il rapporto sui contenuti di ${chi}. Segui il Task 5 della skill smm-watchlist.
1) Dati: GET $SOCIAL_BASE_URL/api/social/watchlist/dashboard?giorni=90${filtro} e GET $SOCIAL_BASE_URL/api/social/watchlist/videos?lookback_days=90&limit=50&sort=outlier&include_analysis=1${filtro}
2) Confronta i 7-8 video migliori con gli altri. Analizza a fondo quelli non ancora analizzati (Task 4).
3) Salva con POST $SOCIAL_BASE_URL/api/social/watchlist/report body {"channel_id": ${c?.id ?? null}, "report": {...}}.
Ogni punto ha un video che lo prova. Se i dati non bastano scrivilo, non inventare. Rispondi in chat con 2 righe.`,
  });
}
