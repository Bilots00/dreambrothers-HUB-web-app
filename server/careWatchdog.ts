/**
 * Il cane da guardia del silenzio.
 *
 * I messaggi dei clienti entrano nella Inbox passando da n8n. Il 29 giugno il
 * workflow email si e' fermato (credenziale IMAP morta: Microsoft ha disattivato
 * l'autenticazione base) e quello WhatsApp ha smesso di ricevere chiamate da
 * Meta. Nessuno se ne e' accorto per due mesi, perche' una casella che non
 * riceve piu' niente e' identica a una casella dove nessuno scrive.
 *
 * Il 25 agosto una cliente ha scritto per un ordine mai arrivato. Quel messaggio
 * non e' mai comparso da nessuna parte. Quattro giorni dopo e' andata in banca.
 *
 * Questo modulo non trasporta messaggi: li conta. Gira dentro la web app e non
 * dentro n8n proprio perche' deve poter dire "n8n e' morto". Se un canale tace
 * oltre la sua soglia, o se il suo workflow risulta spento, alza l'allarme e
 * avvisa. Il silenzio smette di essere silenzioso.
 */
import { getUltimoMessaggioPerCanale, getAllUserSettings, upsertUserSetting } from "./db";
import { avvisaSuTelegram } from "./shopifyChargebacks";

const OWNER_USER_ID = 1;

export type Canale = {
  /** Chiave del canale come la scrive n8n in /api/care/ingest. */
  chiave: string;
  etichetta: string;
  /**
   * Dopo quante ore di silenzio il canale e' sospetto.
   *
   * Non e' "quanto spesso scrivono i clienti": e' quanto a lungo possiamo NON
   * ricevere niente senza che sia strano. Su un negozio con poche decine di
   * ordini al mese due giorni di posta muta sono plausibili, due settimane no.
   * Meglio una soglia larga che si accende di rado ma vera, che una stretta che
   * fa rumore e si impara a ignorare.
   */
  soglieOre: number;
  /** Workflow n8n che alimenta il canale, se ne esiste uno. */
  workflowId?: string;
};

/**
 * Gli id vanno tenuti allineati a mano ai workflow VIVI.
 *
 * Fino al 18/09/2026 qui c'erano h0HCZNFuq5mHKpj1 (email, IMAP morto dal 29
 * giugno) e tWTxka4DRaKSkQ27 (WhatsApp, trigger Meta perso): il cane da guardia
 * sorvegliava due workflow che non alimentavano piu' niente, mentre i due che
 * lavoravano davvero non li guardava nessuno.
 */
export const CANALI: Canale[] = [
  // 29/11/2026: le mail entrano dal ponte b1sGoeuDoYKQsSQo (Claude legge Gmail col
  // connettore e consegna qui). Il vecchio DPfqaBTN0WXvjEPi (Gmail OAuth, revocato) e'
  // spento apposta: se restasse qui il watchdog lo riaccenderebbe ogni ora.
  { chiave: "email", etichetta: "Email", soglieOre: 72, workflowId: "b1sGoeuDoYKQsSQo" },
  { chiave: "whatsapp", etichetta: "WhatsApp", soglieOre: 168, workflowId: "sjeSkS7Eh7jTZ1Iv" },
];

export type StatoCanale = {
  chiave: string;
  etichetta: string;
  ultimoMessaggio: string | null;
  oreDiSilenzio: number | null;
  soglieOre: number;
  workflowAttivo: boolean | null;
  /** Quante delle ultime esecuzioni sono fallite di fila. `null` = non lo sappiamo. */
  erroriConsecutivi: number | null;
  inAllarme: boolean;
  motivo: string;
};

/**
 * Quante esecuzioni fallite di fila bastano per gridare.
 *
 * Il workflow mail gira ogni 2 minuti: tre di fila sono sei minuti, abbastanza
 * per escludere un singolo intoppo di rete e abbastanza poco da accorgersene
 * mentre la giornata e' ancora utile.
 */
const ERRORI_PER_ALLARME = 3;

/* ------------------------------------------------------------------ */
/* n8n                                                                 */
/* ------------------------------------------------------------------ */

/**
 * Chiede a n8n se un workflow e' ancora attivo.
 *
 * Ritorna `null` quando non lo sappiamo (niente API key, n8n irraggiungibile).
 * `null` NON e' `false`: un workflow di cui non sappiamo nulla non deve far
 * scattare un allarme, altrimenti la prima volta che n8n riavvia arriva una
 * notifica falsa e il cane da guardia perde credibilita' al primo giorno.
 */
export async function workflowAttivo(workflowId: string): Promise<boolean | null> {
  const base = process.env.N8N_BASE_URL;
  const key = process.env.N8N_API_KEY;
  if (!base || !key) return null;
  try {
    const r = await fetch(`${base.replace(/\/+$/, "")}/api/v1/workflows/${workflowId}`, {
      headers: { "X-N8N-API-KEY": key, accept: "application/json" },
    });
    if (!r.ok) return null;
    const j = await r.json();
    return typeof j?.active === "boolean" ? j.active : null;
  } catch (err) {
    console.warn(`[watchdog] n8n non raggiungibile per ${workflowId}:`, err);
    return null;
  }
}

/**
 * Quante delle ultime esecuzioni sono fallite, contando dalla piu' recente
 * all'indietro e fermandosi al primo successo.
 *
 * Serve perche' "attivo" non vuol dire "funzionante", ed e' esattamente il buco
 * che ci e' costato il caso #1263: il 16 settembre alle 09:32 la credenziale
 * Gmail e' scaduta, il workflow e' rimasto attivo e ha fallito 2.826 volte di
 * fila. Il cane da guardia guardava solo il silenzio, con soglia 72 ore, quindi
 * avrebbe abbaiato il 19. Nel frattempo una cliente ha aspettato due giorni.
 *
 * Ritorna `null` se non lo sappiamo: niente API key, n8n irraggiungibile, o
 * nessuna esecuzione recente (normale per un webhook a cui non scrive nessuno).
 */
export async function erroriConsecutivi(workflowId: string, quante = 10): Promise<number | null> {
  const base = process.env.N8N_BASE_URL;
  const key = process.env.N8N_API_KEY;
  if (!base || !key) return null;
  try {
    const url = `${base.replace(/\/+$/, "")}/api/v1/executions?workflowId=${encodeURIComponent(workflowId)}&limit=${quante}`;
    const r = await fetch(url, { headers: { "X-N8N-API-KEY": key, accept: "application/json" } });
    if (!r.ok) return null;
    const j = await r.json();
    const righe: Array<{ status?: string; finished?: boolean }> = Array.isArray(j?.data) ? j.data : [];
    if (!righe.length) return null;
    let n = 0;
    for (const e of righe) {
      const fallita = e.status === "error" || e.status === "crashed";
      if (!fallita) break;
      n += 1;
    }
    return n;
  } catch (err) {
    console.warn(`[watchdog] esecuzioni non leggibili per ${workflowId}:`, err);
    return null;
  }
}

/**
 * Riaccende un workflow spento.
 *
 * E' la parte che rende il cane da guardia utile e non solo rumoroso: se il
 * workflow si e' disattivato da solo, la web app lo rimette in piedi senza
 * aspettare che qualcuno legga la notifica. Se n8n rifiuta (tipicamente perche'
 * una credenziale non e' piu' valida, che e' esattamente quello che e'
 * successo all'IMAP) ritorna il messaggio di errore, che vale piu' di un
 * semplice "non riuscito": dice cosa riparare.
 */
export async function riaccendiWorkflow(workflowId: string): Promise<{ ok: boolean; errore?: string }> {
  const base = process.env.N8N_BASE_URL;
  const key = process.env.N8N_API_KEY;
  if (!base || !key) return { ok: false, errore: "N8N_BASE_URL / N8N_API_KEY non configurate" };
  try {
    const r = await fetch(`${base.replace(/\/+$/, "")}/api/v1/workflows/${workflowId}/activate`, {
      method: "POST",
      headers: { "X-N8N-API-KEY": key, accept: "application/json" },
    });
    if (r.ok) return { ok: true };
    return { ok: false, errore: `${r.status} ${await r.text().catch(() => "")}`.slice(0, 300) };
  } catch (err) {
    return { ok: false, errore: err instanceof Error ? err.message : String(err) };
  }
}

/* ------------------------------------------------------------------ */
/* Diagnosi                                                            */
/* ------------------------------------------------------------------ */

/**
 * Decide se un canale e' in allarme. Funzione pura: e' il cuore del modulo e
 * l'unico pezzo che si puo' provare senza database ne' rete.
 *
 * Due motivi indipendenti, e basta uno solo:
 *  - il workflow risulta SPENTO (certezza, non indizio);
 *  - il canale tace da piu' della sua soglia (indizio forte).
 */
export function valuta(
  canale: Pick<Canale, "chiave" | "etichetta" | "soglieOre">,
  oreDiSilenzio: number | null,
  workflowAttivoOra: boolean | null,
  erroriDiFila: number | null = null,
): { inAllarme: boolean; motivo: string } {
  // Per primo il segnale piu' certo e piu' veloce: il workflow gira e fallisce.
  // Un canale che sbaglia da sei minuti e' rotto adesso, non fra tre giorni.
  if (erroriDiFila !== null && erroriDiFila >= ERRORI_PER_ALLARME) {
    return {
      inAllarme: true,
      motivo: `il workflow gira ma fallisce: ${erroriDiFila} esecuzioni fallite di fila`,
    };
  }
  if (workflowAttivoOra === false) {
    return { inAllarme: true, motivo: "il workflow n8n che alimenta questo canale e' spento" };
  }
  if (oreDiSilenzio === null) {
    // Mai ricevuto niente: non e' un guasto dimostrato, ma non e' nemmeno
    // normale per un canale che dovrebbe essere in ascolto.
    return { inAllarme: true, motivo: "nessun messaggio mai ricevuto su questo canale" };
  }
  if (oreDiSilenzio > canale.soglieOre) {
    const giorni = Math.floor(oreDiSilenzio / 24);
    return {
      inAllarme: true,
      motivo: `nessun messaggio da ${giorni > 0 ? `${giorni} giorni` : `${Math.round(oreDiSilenzio)} ore`}`,
    };
  }
  return { inAllarme: false, motivo: "" };
}

export async function controllaCanali(userId = OWNER_USER_ID): Promise<StatoCanale[]> {
  const ultimi = await getUltimoMessaggioPerCanale(userId);
  const adesso = Date.now();

  const stati: StatoCanale[] = [];
  for (const canale of CANALI) {
    const ultimo = ultimi[canale.chiave] ?? null;
    const oreDiSilenzio = ultimo ? (adesso - ultimo.getTime()) / 3_600_000 : null;
    const attivo = canale.workflowId ? await workflowAttivo(canale.workflowId) : null;
    const errori = canale.workflowId ? await erroriConsecutivi(canale.workflowId) : null;
    const { inAllarme, motivo } = valuta(canale, oreDiSilenzio, attivo, errori);
    stati.push({
      chiave: canale.chiave,
      etichetta: canale.etichetta,
      ultimoMessaggio: ultimo ? ultimo.toISOString() : null,
      oreDiSilenzio: oreDiSilenzio === null ? null : Math.round(oreDiSilenzio),
      soglieOre: canale.soglieOre,
      workflowAttivo: attivo,
      erroriConsecutivi: errori,
      inAllarme,
      motivo,
    });
  }
  return stati;
}

/* ------------------------------------------------------------------ */
/* Ciclo dello scheduler                                               */
/* ------------------------------------------------------------------ */

const chiaveAllarme = (canale: string) => `care_allarme_${canale}`;
const chiaveUltimoAvviso = (canale: string) => `care_allarme_${canale}_ultimo_avviso`;

/**
 * Ogni quanto si ripete l'avviso mentre un canale RESTA in allarme.
 *
 * Fino al 28/11/2026 l'avviso partiva solo sul fronte di salita: un messaggio,
 * una volta, poi silenzio per sempre. Se quell'unico messaggio si perdeva fra
 * le altre notifiche, il canale poteva restare rotto per settimane senza che
 * nessuno lo sapesse (la mail di Rayvano del 08/11, ordine #1265, e' rimasta
 * senza risposta e il pacco e' partito con la taglia sbagliata). Una volta al
 * giorno e' abbastanza raro da non diventare rumore e abbastanza spesso da non
 * far passare un'altra settimana.
 */
export const PROMEMORIA_ALLARME_MS = 24 * 60 * 60 * 1000;

/**
 * Decide se mandare l'avviso in questo giro. Funzione pura.
 *  - entra in allarme adesso -> si';
 *  - era gia' in allarme -> si' solo se l'ultimo avviso ha piu' di 24 ore
 *    (o non ne sappiamo la data, per gli allarmi nati prima di questa regola).
 */
export function deveAvvisare(
  inAllarme: boolean,
  eraInAllarme: boolean,
  ultimoAvvisoMs: number | null,
  adessoMs: number,
): boolean {
  if (!inAllarme) return false;
  if (!eraInAllarme) return true;
  if (ultimoAvvisoMs === null || !Number.isFinite(ultimoAvvisoMs)) return true;
  return adessoMs - ultimoAvvisoMs >= PROMEMORIA_ALLARME_MS;
}

/**
 * Un giro di controllo.
 *
 * Avvisa solo sul FRONTE di salita, cioe' quando un canale entra in allarme,
 * non a ogni giro. Un canale rotto resta rotto per giorni: se notificasse ogni
 * ora, la notifica diventerebbe rumore e verrebbe ignorata, che e' precisamente
 * il modo in cui questo problema e' rimasto invisibile due mesi.
 */
export async function giroWatchdog(userId = OWNER_USER_ID): Promise<{
  stati: StatoCanale[]; nuoviAllarmi: string[]; rientrati: string[]; riaccesi: string[];
}> {
  const stati = await controllaCanali(userId);
  const settings = await getAllUserSettings(userId);
  const nuoviAllarmi: string[] = [];
  const rientrati: string[] = [];
  const riaccesi: string[] = [];

  for (const s of stati) {
    const eraInAllarme = settings[chiaveAllarme(s.chiave)] === "true";

    // Se il workflow e' spento si prova a rialzarlo prima di disturbare Andrea:
    // se basta quello, il canale torna vivo da solo.
    if (s.workflowAttivo === false) {
      const canale = CANALI.find((c) => c.chiave === s.chiave);
      if (canale?.workflowId) {
        const r = await riaccendiWorkflow(canale.workflowId);
        if (r.ok) {
          riaccesi.push(s.etichetta);
          s.motivo = "workflow trovato spento e riacceso automaticamente";
        } else if (r.errore) {
          s.motivo = `workflow spento e NON riaccendibile: ${r.errore}`;
        }
      }
    }

    const ultimoAvvisoRaw = settings[chiaveUltimoAvviso(s.chiave)];
    const ultimoAvviso = ultimoAvvisoRaw ? Number(ultimoAvvisoRaw) : null;
    const adesso = Date.now();
    if (deveAvvisare(s.inAllarme, eraInAllarme, ultimoAvviso, adesso)) {
      if (!eraInAllarme) nuoviAllarmi.push(s.etichetta);
      const inviato = await avvisaSuTelegram(
        [
          eraInAllarme ? "🔕 <b>Canale clienti ANCORA muto</b> (promemoria giornaliero)" : "🔕 <b>Canale clienti muto</b>",
          `<b>${s.etichetta}</b>: ${s.motivo}`,
          s.ultimoMessaggio
            ? `Ultimo messaggio: ${new Date(s.ultimoMessaggio).toLocaleString("it-IT")}`
            : "Nessun messaggio mai ricevuto",
          "",
          "Un cliente potrebbe averti scritto senza che tu lo veda.",
        ].join("\n"),
      );
      // Si registra l'orario solo se Telegram ha accettato: se l'invio fallisce
      // si riprova al giro dopo invece di aspettare altre 24 ore.
      if (inviato) await upsertUserSetting(userId, chiaveUltimoAvviso(s.chiave), String(adesso));
    }
    if (!s.inAllarme && eraInAllarme) rientrati.push(s.etichetta);

    await upsertUserSetting(userId, chiaveAllarme(s.chiave), String(s.inAllarme));
  }

  return { stati, nuoviAllarmi, rientrati, riaccesi };
}
