/**
 * Avvisi su Telegram per la pubblicazione automatica su Instagram.
 *
 * Quando il token non funziona piu' (password cambiata, app tolta da
 * Instagram, rinnovo fallito) o un post non riesce a uscire, l'Hub lo dice
 * sul telefono invece di aspettare che Andrea apra la pagina Bozze.
 *
 * Bot usato: quello del social media manager (db_smm_bot) se su Railway ci
 * sono SMM_TELEGRAM_BOT_TOKEN e TELEGRAM_OWNER_ID; altrimenti il bot generale
 * dell'Hub (TELEGRAM_BOT_TOKEN + TELEGRAM_CHAT_ID). Senza nessuno dei due la
 * funzione non fa nulla e non rompe niente.
 *
 * Lo stesso avviso non parte piu' di una volta ogni 24 ore.
 */

import type { StatoToken } from "./socialPublish";

const UN_GIORNO_MS = 86_400_000;
const PREAVVISO_SCADENZA_MS = 10 * UN_GIORNO_MS;
export const LINK_TOKEN =
  "https://developers.facebook.com/apps/2183211695883573/use_cases/customize/?use_case_enum=INSTAGRAM_BUSINESS&product_route=instagram-business&selected_tab=Unified-Login-API-Setup&business_id=381348982370113";

type Env = Record<string, string | undefined>;
type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body: string }) => Promise<{ ok: boolean; status: number }>;

export function credenzialiTelegram(env: Env = process.env): { token: string; chatId: string; bot: "smm" | "hub" } | null {
  const smm = (env.SMM_TELEGRAM_BOT_TOKEN || "").trim();
  const owner = (env.TELEGRAM_OWNER_ID || "").trim();
  if (smm && owner) return { token: smm, chatId: owner, bot: "smm" };
  const token = (env.TELEGRAM_BOT_TOKEN || "").trim();
  const chatId = (env.TELEGRAM_CHAT_ID || "").trim();
  return token && chatId ? { token, chatId, bot: "hub" } : null;
}

const ultimoInvio = new Map<string, number>();

/** Solo per i test. */
export function _azzeraAvvisi(): void {
  ultimoInvio.clear();
}

/**
 * Manda un avviso. `chiave` identifica il problema: lo stesso problema non
 * riparte prima di 24 ore. Ritorna true solo se Telegram l'ha accettato.
 */
export async function avvisaSocial(
  chiave: string,
  testo: string,
  deps: { env?: Env; fetch?: FetchLike; ora?: () => number } = {},
): Promise<boolean> {
  const ora = deps.ora?.() ?? Date.now();
  const prima = ultimoInvio.get(chiave);
  if (prima !== undefined && ora - prima < UN_GIORNO_MS) return false;
  const cred = credenzialiTelegram(deps.env);
  if (!cred) return false;
  const f = deps.fetch ?? (globalThis.fetch as unknown as FetchLike);
  try {
    const r = await f(`https://api.telegram.org/bot${cred.token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: cred.chatId, text: testo, disable_web_page_preview: true }),
    });
    if (!r.ok) {
      console.warn(`[social-avvisi] Telegram ha rifiutato l'avviso (HTTP ${r.status})`);
      return false;
    }
    ultimoInvio.set(chiave, ora);
    return true;
  } catch {
    console.warn("[social-avvisi] Telegram irraggiungibile");
    return false;
  }
}

/**
 * Il controllo giornaliero: c'e' qualcosa che fermera' la pubblicazione?
 * Ritorna il testo dell'avviso, o null se va tutto bene.
 */
export function problemaInstagram(stato: StatoToken, ora = Date.now()): string | null {
  if (stato.modo !== "instagram-login") return null;
  const su = stato.igUsername ? `su @${stato.igUsername}` : "sul profilo Instagram";
  const di = stato.igUsername ? `di @${stato.igUsername}` : "del profilo Instagram";
  const rigenera =
    `Rigenera il token qui (riga del profilo, "Genera token"):\n${LINK_TOKEN}\n` +
    "poi incollalo su Railway nella variabile META_IG_ACCESS_TOKEN.";
  if (!stato.valido) {
    const motivo = stato.problemi[0] ? `\nMotivo: ${stato.problemi[0]}` : "";
    return `Instagram: l'Hub non riesce piu' a pubblicare ${su}. Il token non funziona.${motivo}\n\n${rigenera}`;
  }
  if (stato.permessiMancanti.length) {
    return `Instagram: il token ${di} non ha il permesso di pubblicare (${stato.permessiMancanti.join(", ")}).\n\n${rigenera}`;
  }
  if (stato.scadeIl) {
    const resta = new Date(stato.scadeIl).getTime() - ora;
    if (resta < PREAVVISO_SCADENZA_MS) {
      const giorni = Math.max(0, Math.ceil(resta / UN_GIORNO_MS));
      return `Instagram: il token ${di} scade fra ${giorni} giorn${giorni === 1 ? "o" : "i"} e il rinnovo automatico non sta funzionando.\n\n${rigenera}`;
    }
  }
  return null;
}

export function testoRinnovoFallito(messaggio: string): string {
  return `Instagram: il rinnovo automatico del token non e' riuscito.\nMotivo: ${messaggio}\n\n` +
    "L'Hub riprova domani notte. Se l'avviso torna, rigenera il token:\n" +
    `${LINK_TOKEN}\npoi incollalo su Railway nella variabile META_IG_ACCESS_TOKEN.`;
}

export function testoPostNonUscito(id: number, platform: string, messaggio: string): string {
  const dove = platform === "facebook" ? "sulla Pagina Facebook" : "su Instagram";
  return `La bozza #${id} non e' uscita ${dove}.\nMotivo: ${messaggio}\n\nApri Bozze nell'Hub per controllare e ripianificarla.`;
}
