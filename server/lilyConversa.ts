/**
 * Andrea parla con Lily su Telegram (@DB_CustomerCare_bot).
 *
 * Fino al 04/12/2026 il bot di Lily sapeva solo AVVISARE: se Andrea le scriveva
 * "mi sono perso qualche messaggio oggi?" non rispondeva nessuno. Ora:
 *
 *   Telegram --webhook--> web app (qui, coda in memoria)
 *            --long-poll /api/care/chat-queue (campo "andrea")--> Lily sul VPS
 *            (claude -p, piano Max, zero costi API) --/api/care/lily-risposta--> Telegram
 *
 * Lily riceve insieme alla domanda il BRIEFING della Inbox (ultime 72 ore: chi ha
 * scritto, da quale canale, chi aspetta ancora una risposta) e lo storico breve
 * della chat con Andrea. Nessuna variabile nuova su Railway: usa il token del bot
 * gia' presente (TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID) e registra il webhook da sola.
 * Accetta messaggi SOLO dalla chat di Andrea.
 */
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import type { Express, Request, Response } from "express";
import { getCsConversationsForUser, getCsMessagesForConversation } from "./db";

const OWNER_USER_ID = 1;
const PERCORSO_WEBHOOK = "/api/telegram/lily";
/** Se Lily (VPS) non risponde entro questo tempo, Andrea lo sa invece di aspettare nel vuoto. */
const ATTESA_MASSIMA_MS = 60_000;
/** Una domanda presa dal VPS ma senza risposta torna in coda dopo questo tempo. */
const RIPROVA_DOPO_MS = 55_000;

export type DomandaAndrea = { id: number; testo: string; quando: number; presaIl?: number };
type Battuta = { da: "andrea" | "lily"; testo: string };

const domande = new Map<number, DomandaAndrea>();
let storico: Battuta[] = [];
let prossimoId = 1;

/** Sveglia il long-poll del VPS quando arriva una domanda di Andrea. */
export const svegliaLily = new EventEmitter();
svegliaLily.setMaxListeners(50);

export function segretoWebhook(segretoCare = process.env.CARE_WEBHOOK_SECRET ?? ""): string {
  return createHash("sha256").update(`${segretoCare}|lily-telegram`).digest("hex").slice(0, 48);
}

export function aggiungiAStorico(lista: Battuta[], b: Battuta, massimo = 16): Battuta[] {
  return [...lista, { da: b.da, testo: b.testo.slice(0, 1500) }].slice(-massimo);
}

/** Le domande da dare al VPS adesso: mai prese, o prese da troppo senza risposta. */
export function domandeAndreaDaServire(adesso = Date.now()): DomandaAndrea[] {
  return Array.from(domande.values()).filter((d) => !d.presaIl || adesso - d.presaIl > RIPROVA_DOPO_MS);
}

export function segnaDomandePrese(lista: DomandaAndrea[], adesso = Date.now()): void {
  for (const d of lista) {
    const x = domande.get(d.id);
    if (x) x.presaIl = adesso;
  }
}

export function storicoConAndrea(): Battuta[] {
  return storico.slice();
}

/* ---------------- briefing della Inbox ---------------- */

const CANALI: Record<string, string> = {
  email: "📧 Email", chat: "💬 Live chat", whatsapp: "🟢 WhatsApp", instagram: "📸 Instagram",
  facebook: "📘 Facebook", form: "📝 Modulo contatti", contact: "📝 Modulo contatti",
};

export type VoceBriefing = {
  conversazione: number;
  canale: string;
  cliente: string;
  stato: string;
  nonLetta: boolean;
  aspettaRisposta: boolean;
  ultimoMessaggio: string;
  quando: string;
  ultimi: { chi: string; testo: string; quando: string }[];
  link: string;
};

function ora(d: Date | string | null | undefined): string {
  if (!d) return "?";
  return new Date(d).toLocaleString("it-IT", { timeZone: "Europe/Rome", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
}

/** Le conversazioni delle ultime `ore` ore, piu' recenti prima, con gli ultimi messaggi. */
export async function briefingInbox(ore = 72, massimo = 30): Promise<VoceBriefing[]> {
  const limite = Date.now() - ore * 3600_000;
  const conv = (await getCsConversationsForUser(OWNER_USER_ID))
    .filter((c) => c.lastMessageAt && new Date(c.lastMessageAt).getTime() >= limite)
    .slice(0, massimo);
  const out: VoceBriefing[] = [];
  for (const c of conv) {
    const msg = await getCsMessagesForConversation(c.id);
    const ultimo = msg[msg.length - 1];
    out.push({
      conversazione: c.id,
      canale: CANALI[c.channel] ?? c.channel,
      cliente: c.customerName || c.customerHandle,
      stato: c.status === "archived" ? "archiviata" : c.status === "needs_human" ? "serve Andrea" : c.status === "ai_handled" ? "gestita da Lily" : "aperta",
      nonLetta: !!c.unread,
      aspettaRisposta: !!ultimo && ultimo.direction === "in" && c.status !== "archived",
      ultimoMessaggio: (ultimo?.text ?? "").replace(/\s+/g, " ").slice(0, 400),
      quando: ora(c.lastMessageAt),
      ultimi: msg.slice(-4).map((m) => ({
        chi: m.direction === "in" ? "cliente" : m.sender === "human" ? "Andrea" : "Lily",
        testo: m.text.replace(/\s+/g, " ").slice(0, 300),
        quando: ora(m.createdAt),
      })),
      link: `/care?c=${c.id}`,
    });
  }
  return out;
}

/**
 * Risposta "di riserva" senza intelligenza artificiale: se Lily sul VPS non
 * risponde, Andrea riceve comunque la cosa che conta (chi aspetta una risposta).
 */
export function riassuntoSenzaAi(voci: VoceBriefing[]): string {
  const aspettano = voci.filter((v) => v.aspettaRisposta);
  const nonLette = voci.filter((v) => v.nonLetta && !v.aspettaRisposta);
  const righe = ["Andrea, ecco la Inbox delle ultime 72 ore 👇", ""];
  if (!aspettano.length) righe.push("✅ Nessun cliente aspetta una tua risposta.");
  else {
    righe.push(`⏳ Aspettano una risposta: ${aspettano.length}`);
    for (const v of aspettano.slice().reverse().slice(0, 12)) {
      righe.push("", `${v.canale} · 👤 ${v.cliente} · ${v.quando}`, `💬 ${v.ultimoMessaggio.slice(0, 160)}`, `👉 ${v.link}`);
    }
  }
  if (nonLette.length) righe.push("", `📩 Altre non lette: ${nonLette.length} (${nonLette.slice(0, 5).map((v) => v.cliente).join(", ")})`);
  righe.push("", "(Risposta rapida: per domande più precise riprova tra poco.)");
  return righe.join("\n");
}

/* ---------------- Telegram ---------------- */

function token(): string | undefined {
  return process.env.TELEGRAM_BOT_TOKEN;
}

async function tg(metodo: string, corpo: Record<string, unknown>): Promise<{ ok: boolean; result?: any; description?: string }> {
  const t = token();
  if (!t) return { ok: false, description: "TELEGRAM_BOT_TOKEN mancante" };
  try {
    const r = await fetch(`https://api.telegram.org/bot${t}/${metodo}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(corpo),
    });
    return (await r.json()) as { ok: boolean; result?: any; description?: string };
  } catch (err) {
    return { ok: false, description: String(err) };
  }
}

/** Testo semplice (niente HTML: una risposta con "<" non deve far fallire l'invio), a pezzi da 4000. */
export function pezziTelegram(testo: string, max = 4000): string[] {
  const out: string[] = [];
  let resto = testo.trim();
  while (resto.length > max) {
    let taglio = resto.lastIndexOf("\n", max);
    if (taglio < max / 2) taglio = max;
    out.push(resto.slice(0, taglio).trim());
    resto = resto.slice(taglio).trim();
  }
  if (resto) out.push(resto);
  return out;
}

export async function scriviAdAndrea(testo: string): Promise<boolean> {
  const chat = process.env.TELEGRAM_CHAT_ID;
  if (!chat) return false;
  let ok = true;
  for (const p of pezziTelegram(testo)) {
    const r = await tg("sendMessage", { chat_id: chat, text: p, disable_web_page_preview: true });
    if (!r.ok) {
      console.warn("[lily-conversa] Telegram ha rifiutato:", r.description);
      ok = false;
    }
  }
  return ok;
}

export async function attivaWebhookLily(): Promise<string> {
  const segretoCare = process.env.CARE_WEBHOOK_SECRET;
  const dominio = process.env.PUBLIC_BASE_URL?.replace(/\/$/, "")
    || (process.env.RAILWAY_PUBLIC_DOMAIN ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}` : "")
    || (process.env.RAILWAY_ENVIRONMENT_NAME === "production" ? "https://meta-ai-media-buyer-production.up.railway.app" : "");
  if (!token() || !process.env.TELEGRAM_CHAT_ID || !segretoCare || !dominio) return "saltato: mancano token, chat, segreto o dominio";
  const me = await tg("getMe", {});
  const username = String(me.result?.username ?? "");
  // Solo il bot di Lily: se un giorno TELEGRAM_BOT_TOKEN fosse un altro bot, non gli rubiamo i messaggi.
  if (!me.ok || !/care/i.test(username)) return `saltato: il bot e' @${username || "?"}, non quello di Lily`;
  const url = `${dominio}${PERCORSO_WEBHOOK}`;
  const info = await tg("getWebhookInfo", {});
  if (info.ok && info.result?.url === url) return `gia' attivo su @${username}`;
  const r = await tg("setWebhook", { url, secret_token: segretoWebhook(segretoCare), allowed_updates: ["message"], drop_pending_updates: false });
  if (r.ok) {
    void tg("setMyCommands", { commands: [
      { command: "oggi", description: "Chi mi ha scritto oggi e a chi devo rispondere" },
      { command: "reset", description: "Ricomincia la conversazione con Lily" },
      { command: "codice", description: "Nuovo codice Microsoft per spedire le mail da info@" },
    ] });
  }
  return r.ok ? `attivato su @${username}` : `errore: ${r.description}`;
}

/**
 * Vocali di Andrea: scarica l'audio da Telegram e lo trascrive con la chiave Gemini
 * GRATUITA di Google AI Studio (GEMINI_API_KEY, gia' su Railway). Niente ElevenLabs:
 * quello e' solo per l'app DreamMap (Andrea, 15/12/2026).
 */
export async function trascriviVocale(fileId: string): Promise<string> {
  const f = await tg("getFile", { file_id: fileId });
  const percorso = f.ok ? String(f.result?.file_path ?? "") : "";
  if (!percorso) throw new Error("file Telegram non trovato");
  const r = await fetch(`https://api.telegram.org/file/bot${token()}/${percorso}`);
  if (!r.ok) throw new Error(`download ${r.status}`);
  const buf = Buffer.from(await r.arrayBuffer());
  const mime = /\.(m4a|mp4)$/i.test(percorso) ? "audio/mp4" : /\.mp3$/i.test(percorso) ? "audio/mpeg" : "audio/ogg";
  return chiediGemini([
    { inlineData: { mimeType: mime, data: buf.toString("base64") } },
    { text: "Trascrivi questo vocale parola per parola (di solito in italiano), con la punteggiatura giusta. Solo il testo, niente commenti." },
  ]);
}

/** Chiavi Gemini gratuite (AI Studio) gia' su Railway: mai quella di DreamMap. */
function chiaviGemini(): { nome: string; chiave: string }[] {
  const out: { nome: string; chiave: string }[] = [];
  for (const nome of ["GEMINI_API_KEY", "AGENT_GEMINI_KEY", "TEE_AI_GEMINI_KEY"]) {
    const chiave = process.env[nome];
    if (chiave && !out.some((x) => x.chiave === chiave)) out.push({ nome, chiave });
  }
  return out;
}
const MODELLI_GEMINI = ["gemini-2.5-flash", "gemini-2.5-flash-lite", "gemini-2.0-flash"];

async function chiediGemini(parts: unknown[], diag?: string[]): Promise<string> {
  const errori: string[] = [];
  for (const { nome, chiave } of chiaviGemini()) {
    for (const modello of MODELLI_GEMINI) {
      try {
        const g = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${modello}:generateContent`, {
          method: "POST",
          headers: { "x-goog-api-key": chiave, "content-type": "application/json" },
          body: JSON.stringify({ contents: [{ role: "user", parts }], generationConfig: { temperature: 0, maxOutputTokens: 2000 } }),
        });
        const j: any = await g.json().catch(() => ({}));
        const testo = (j?.candidates?.[0]?.content?.parts ?? []).map((p: any) => p.text ?? "").join("").trim();
        const riga = `${nome} ${modello}: ${g.status} ${g.ok ? "ok" : String(j?.error?.message ?? "").slice(0, 140)}`;
        diag?.push(riga);
        if (g.ok && testo) return testo;
        errori.push(riga);
        if (g.status === 400 && /api key/i.test(String(j?.error?.message))) break; // chiave non valida: inutile provare altri modelli
      } catch (err) {
        errori.push(`${nome} ${modello}: ${String(err).slice(0, 100)}`);
      }
    }
  }
  throw new Error(errori.join(" | ") || "nessuna chiave Gemini");
}

/* ---------------- rotte ---------------- */

function segretoOk(req: Request, res: Response): boolean {
  const atteso = process.env.CARE_WEBHOOK_SECRET;
  if (!atteso || req.headers["x-care-secret"] !== atteso) {
    res.status(401).json({ error: "Unauthorized" });
    return false;
  }
  return true;
}

let codiceChiesto = false;

export function registerLilyConversa(app: Express): void {
  // VPS (care-mail) -> Andrea ha chiesto un nuovo codice Microsoft? (si legge una volta)
  app.get("/api/care/lily-codice", (req: Request, res: Response) => {
    if (!segretoOk(req, res)) return;
    res.json({ chiesto: codiceChiesto });
    codiceChiesto = false;
  });

  app.post(PERCORSO_WEBHOOK, async (req: Request, res: Response) => {
    if (req.headers["x-telegram-bot-api-secret-token"] !== segretoWebhook()) {
      res.status(401).end();
      return;
    }
    res.json({ ok: true }); // Telegram vuole un 200 subito, il resto va avanti da solo
    const msg = (req.body ?? {}).message;
    if (!msg || String(msg.chat?.id) !== String(process.env.TELEGRAM_CHAT_ID)) return;
    let testo = String(msg.text ?? msg.caption ?? "").trim();
    const vocale = msg.voice ?? msg.audio ?? msg.video_note;
    let erroreVocale = "";
    if (!testo && vocale?.file_id) {
      void tg("sendChatAction", { chat_id: process.env.TELEGRAM_CHAT_ID, action: "typing" });
      try {
        testo = await trascriviVocale(String(vocale.file_id));
      } catch (err) {
        console.warn("[lily] vocale non trascritto:", err);
        erroreVocale = String(err).slice(0, 200);
      }
      if (!testo) {
        void scriviAdAndrea("Andrea, non sono riuscita a capire il vocale 🎙️ Me lo riscrivi in due parole?");
        return;
      }
      void scriviAdAndrea(`🎙️ Ho capito: "${testo.slice(0, 600)}"`);
    }
    if (!testo) {
      void scriviAdAndrea("Le foto ancora non le vedo 📷 Scrivimi o mandami un vocale!");
      return;
    }
    if (/^\/start\b/.test(testo)) {
      void scriviAdAndrea("Ciao Andrea, sono Lily 👋\nChiedimi pure: \"mi sono perso qualcosa oggi?\", \"cosa ha scritto Rayvano?\", \"a chi devo ancora rispondere?\".\nGuardo la Inbox delle ultime 72 ore (email, live chat, WhatsApp, modulo contatti).");
      return;
    }
    if (/^\/reset\b/.test(testo)) {
      storico = [];
      void scriviAdAndrea("Fatto, ricominciamo da capo 🙂");
      return;
    }
    // "Il codice non funziona": il codice Microsoft per far spedire le mail da info@
    // dura 15 minuti. Il VPS ne chiede uno nuovo al prossimo giro (entro 2 minuti).
    if (/^\/codice\b/.test(testo) || /\bcodice\b/i.test(testo)) {
      codiceChiesto = true;
      void scriviAdAndrea("Ok Andrea, ti mando un codice nuovo entro 2 minuti 🔑\nAppena arriva usalo subito: vale 15 minuti.");
      return;
    }
    if (/^\/oggi\b/.test(testo)) testo = "Chi mi ha scritto oggi e a chi devo ancora rispondere?";
    const d: DomandaAndrea = { id: prossimoId++, testo: testo.slice(0, 3000), quando: Date.now() };
    domande.set(d.id, d);
    storico = aggiungiAStorico(storico, { da: "andrea", testo: d.testo });
    void tg("sendChatAction", { chat_id: process.env.TELEGRAM_CHAT_ID, action: "typing" });
    svegliaLily.emit("domanda");
    setTimeout(() => {
      if (domande.has(d.id)) {
        domande.delete(d.id);
        briefingInbox()
          .then((voci) => scriviAdAndrea(riassuntoSenzaAi(voci)))
          .catch(() => scriviAdAndrea("Andrea, ora non riesco a leggere la Inbox. Le notifiche dei clienti arrivano comunque normalmente."));
      }
    }, ATTESA_MASSIMA_MS).unref?.();
  });

  // Lily (VPS) -> la risposta per Andrea.
  app.post("/api/care/lily-risposta", async (req: Request, res: Response) => {
    if (!segretoOk(req, res)) return;
    const { id, text } = (req.body ?? {}) as Record<string, unknown>;
    const d = domande.get(Number(id));
    const testo = typeof text === "string" ? text.trim().slice(0, 12000) : "";
    if (!testo) {
      res.status(400).json({ error: "text richiesto" });
      return;
    }
    if (d) domande.delete(d.id);
    storico = aggiungiAStorico(storico, { da: "lily", testo });
    const ok = await scriviAdAndrea(testo);
    res.json({ success: ok, giaScaduta: !d });
  });

  // Diagnosi: quali chiavi/modelli Gemini rispondono (nessuna chiave mostrata).
  app.get("/api/care/lily-gemini", async (req: Request, res: Response) => {
    if (!segretoOk(req, res)) return;
    const diag: string[] = [];
    try {
      await chiediGemini([{ text: "Rispondi solo: ok" }], diag);
    } catch { /* il dettaglio e' in diag */ }
    res.json({ diag });
  });

  // Prova a mano / diagnosi: rimette il webhook e dice com'e' andata.
  app.post("/api/care/lily-webhook", async (req: Request, res: Response) => {
    if (!segretoOk(req, res)) return;
    res.json({ success: true, esito: await attivaWebhookLily() });
  });

  // Il briefing anche fuori dal long-poll (test, altri agenti).
  app.get("/api/care/lily-briefing", async (req: Request, res: Response) => {
    if (!segretoOk(req, res)) return;
    try {
      res.json({ success: true, conversazioni: await briefingInbox() });
    } catch (err) {
      console.warn("[lily-briefing] error:", err);
      res.status(500).json({ error: "briefing non disponibile" });
    }
  });

  setTimeout(() => {
    attivaWebhookLily()
      .then((esito) => console.log(`[lily-conversa] webhook Telegram: ${esito}`))
      .catch((err) => console.warn("[lily-conversa] webhook non attivato:", err));
  }, 15_000).unref?.();
}
