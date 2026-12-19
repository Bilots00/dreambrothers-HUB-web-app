/**
 * Guardia del credito Apify (piano gratuito: 5 $ al mese).
 *
 * Legge il consumo VERO dall'account Apify. Prima sommava stime per mese di
 * calendario e contava anche le chiamate respinte: il 19/12/2026 segnava
 * 5 $ su 5 $ e bloccava tutto, mentre il consumo vero era 0,06 $.
 * La stima resta solo come riserva, se Apify non risponde.
 *
 * Al limite Apify ferma gli Actor, non addebita altro. Il tetto si abbassa con
 * APIFY_MONTHLY_CAP_USD.
 */
import { getAllUserSettings, upsertUserSetting } from "./db";

const OWNER_USER_ID = 1;
const CAP_RISERVA_USD = 5;
const VALIDITA_LETTURA_MS = 5 * 60_000;

// costo stimato per chiamata, quando chi chiama non lo passa
function estimatedCostUsd(actorId: string): number {
  const a = actorId.toLowerCase();
  if (a.includes("tiktok")) return 0.08;
  if (a.includes("pinterest")) return 0.04;
  if (a.includes("instagram")) return 0.01;
  return 0.03;
}

export interface ConsumoApify {
  usato: number;
  massimo: number;
  rinnovo: string | null; // data ISO in cui il credito riparte
}

export function leggiConsumo(json: unknown): ConsumoApify | null {
  const d = (json as { data?: { current?: { monthlyUsageUsd?: number }; limits?: { maxMonthlyUsageUsd?: number }; monthlyUsageCycle?: { endAt?: string } } })?.data;
  const usato = d?.current?.monthlyUsageUsd;
  const massimo = d?.limits?.maxMonthlyUsageUsd;
  if (typeof usato !== "number" || typeof massimo !== "number") return null;
  return { usato, massimo, rinnovo: d?.monthlyUsageCycle?.endAt ?? null };
}

// Ultima lettura vera + quanto abbiamo lanciato dopo (Apify aggiorna il totale con un po' di ritardo).
let lettura: { il: number; consumo: ConsumoApify } | null = null;
let lanciatoDopo = 0;

async function consumoVero(): Promise<ConsumoApify | null> {
  if (lettura && Date.now() - lettura.il < VALIDITA_LETTURA_MS) return lettura.consumo;
  const token = process.env.APIFY_TOKEN;
  if (!token) return null;
  try {
    const res = await fetch("https://api.apify.com/v2/users/me/limits", {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(8_000),
    });
    const consumo = res.ok ? leggiConsumo(await res.json()) : null;
    if (!consumo) return lettura?.consumo ?? null;
    lettura = { il: Date.now(), consumo };
    lanciatoDopo = 0;
    return consumo;
  } catch {
    return lettura?.consumo ?? null;
  }
}

function monthKey(): string {
  const d = new Date();
  return `apify_spend_${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

export interface BudgetApify {
  spentUsd: number;
  capUsd: number;
  blocked: boolean;
  renewsAt: string | null;
  reale: boolean; // false = stima, perche' Apify non ha risposto
}

export async function getApifyBudget(): Promise<BudgetApify> {
  const capEnv = Number(process.env.APIFY_MONTHLY_CAP_USD) || null;
  const vero = await consumoVero();
  if (vero) {
    const cap = Math.min(capEnv ?? vero.massimo, vero.massimo);
    const speso = vero.usato + lanciatoDopo;
    return { spentUsd: Math.round(speso * 100) / 100, capUsd: cap, blocked: speso >= cap, renewsAt: vero.rinnovo, reale: true };
  }
  const s = await getAllUserSettings(OWNER_USER_ID);
  const speso = Number(s[monthKey()] ?? 0) || 0;
  const cap = capEnv ?? CAP_RISERVA_USD;
  return { spentUsd: Math.round(speso * 100) / 100, capUsd: cap, blocked: speso >= cap, renewsAt: null, reale: false };
}

/** Lancia se il credito non basta; altrimenti prenota il costo della chiamata. */
export async function assertAndChargeApify(actorId: string, costoUsd = estimatedCostUsd(actorId)): Promise<void> {
  const b = await getApifyBudget();
  if (b.spentUsd + costoUsd > b.capUsd) {
    const riparte = b.renewsAt
      ? `Riparte il ${new Date(b.renewsAt).toLocaleDateString("it-IT", { day: "numeric", month: "long", timeZone: "Europe/Rome" })}.`
      : "Riparte il mese prossimo.";
    throw new Error(`Il credito gratuito di Apify è finito (${b.spentUsd.toFixed(2)} $ su ${b.capUsd} $). ${riparte}`);
  }
  lanciatoDopo += costoUsd;
  if (!b.reale) {
    await upsertUserSetting(OWNER_USER_ID, monthKey(), String(Math.round((b.spentUsd + costoUsd) * 1000) / 1000));
  }
}

/** Solo per i test. */
export function azzeraLetturaApify(): void {
  lettura = null;
  lanciatoDopo = 0;
}
