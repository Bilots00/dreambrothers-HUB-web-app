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
import { conScribe } from "./_core/dreammapTrascrivi";
import { inviaRispostaCliente } from "./careInvio";

const OWNER_USER_ID = 1;
const PERCORSO_WEBHOOK = "/api/telegram/lily";
/** Se Lily (VPS) non risponde entro questo tempo, Andrea lo sa invece di aspettare nel vuoto. */
const ATTESA_MASSIMA_MS = 90_000;
/** Una domanda presa dal VPS ma senza risposta torna in coda dopo questo tempo. */
const RIPROVA_DOPO_MS = 180_000; // claude -p sul VPS puo' metterci fino a 2 minuti: niente doppioni

/** vocale: file_id Telegram di un vocale, che il VPS scarica e trascrive con Whisper. */
export type DomandaAndrea = { id: number; testo: string; quando: number; presaIl?: number; vocale?: string };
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
 * Risposta a un cliente proposta da Lily: parte SOLO quando Andrea scrive "si'".
 * Lily la scrive tra [[INVIA c=ID]] e [[/INVIA]] (ID = conversazione del briefing).
 */
type Proposta = { conversazione: number; testo: string; quando: number };
let proposta: Proposta | null = null;
const PROPOSTA_VALE_MS = 30 * 60_000;

export function estraiProposta(testo: string): { pulito: string; proposta: { conversazione: number; testo: string } | null } {
  const m = testo.match(/\[\[INVIA c=(\d+)\]\]\s*([\s\S]*?)\s*\[\[\/INVIA\]\]/i);
  if (!m || !m[2].trim()) return { pulito: testo, proposta: null };
  const pulito = testo.replace(m[0], m[2].trim()).trim();
  return { pulito, proposta: { conversazione: Number(m[1]), testo: m[2].trim() } };
}

export const CONFERMA = new RegExp("^\\s*(s[iìí]|si+|ok(ay)?|invia(la)?|manda(la)?|vai|confermo|procedi)(?=[\\s!.,👍✅]|$)[\\s!.,👍✅]*(pure|ora|subito|grazie)?[\\s!.]*$", "iu");
const ANNULLA = /^\s*(no|annulla|lascia (stare|perdere)|non (inviare|mandare))\b/i;

/** Diario breve di Lily (in memoria): serve a capire dove si ferma un messaggio. */
const eventi: string[] = [];
function segna(e: string): void {
  eventi.push(`${new Date().toISOString().slice(11, 19)} ${e}`.slice(0, 300));
  if (eventi.length > 40) eventi.shift();
}

function entro<T>(p: Promise<T>, ms: number, cosa: string): Promise<T> {
  return Promise.race([p, new Promise<T>((_, no) => setTimeout(() => no(new Error(`${cosa}: nessuna risposta in ${ms / 1000}s`)), ms))]);
}

async function scaricaVocale(fileId: string): Promise<{ buf: Buffer; nome: string }> {
  const f = await tg("getFile", { file_id: fileId });
  const percorso = f.ok ? String(f.result?.file_path ?? "") : "";
  if (!percorso) throw new Error("vocale non trovato");
  const r = await fetch(`https://api.telegram.org/file/bot${token()}/${percorso}`, { signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error(`download ${r.status}`);
  return { buf: Buffer.from(await r.arrayBuffer()), nome: percorso.split("/").pop() || "vocale.oga" };
}

/** ElevenLabs Scribe: le ore di trascrizione sono comprese nel piano Starter gia' pagato. */
async function conElevenLabs(fileId: string): Promise<string> {
  const chiave = process.env.ELEVENLABS_API_KEY;
  if (!chiave) throw new Error("ELEVENLABS_API_KEY mancante");
  const { buf, nome } = await scaricaVocale(fileId);
  const mime = /\.(m4a|mp4)$/i.test(nome) ? "audio/mp4" : /\.mp3$/i.test(nome) ? "audio/mpeg" : "audio/ogg";
  const r = await entro(conScribe(chiave, buf, mime, "it", ["Lily", "Andrew", "DreamBrothers", "Shopify", "Zendrop", "Gelato"]), 25000, "ElevenLabs");
  if (!r.ok) throw new Error(`Scribe ${r.status} ${JSON.stringify(r.j?.detail ?? r.j ?? "").slice(0, 150)}`);
  return String(r.j?.text ?? "").trim();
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
    // Vocale: prima ElevenLabs Scribe (gia' pagato nell'abbonamento), se non va lo
    // trascrive il VPS con Whisper (la chiave OpenAI di Jordan) come riserva.
    const vocale = msg.voice ?? msg.audio ?? msg.video_note;
    let vocaleId = !testo && vocale?.file_id ? String(vocale.file_id) : "";
    if (vocaleId) {
      void tg("sendChatAction", { chat_id: process.env.TELEGRAM_CHAT_ID, action: "typing" });
      segna("vocale ricevuto");
      const sentito = await conElevenLabs(vocaleId).catch((err) => {
        console.warn("[lily] ElevenLabs non ha trascritto, passo a Whisper:", err);
        segna(`ElevenLabs fallito: ${String(err)}`);
        return "";
      });
      segna(sentito ? `ElevenLabs ok (${sentito.length} caratteri)` : "vocale passato al VPS (Whisper)");
      if (sentito) {
        testo = sentito;
        vocaleId = "";
        void scriviAdAndrea(`🎙️ Ho capito: "${sentito.slice(0, 500)}"`);
      } else {
        testo = "🎙️ (vocale)";
      }
    }
    if (!testo) {
      void scriviAdAndrea("Le foto ancora non le vedo 📷 Scrivimi o mandami un vocale!");
      return;
    }
    if (proposta && Date.now() - proposta.quando < PROPOSTA_VALE_MS && CONFERMA.test(testo)) {
      const p = proposta;
      proposta = null;
      storico = aggiungiAStorico(storico, { da: "andrea", testo });
      try {
        const r = await inviaRispostaCliente(p.conversazione, p.testo);
        segna(`risposta inviata a conversazione ${p.conversazione}: ${r.sent ? "ok" : "NON partita"}`);
        const esito = !r.sent
          ? `❗ Non sono riuscita a inviarla a ${r.nome || "questo cliente"}. Mandala tu dalla web app (Customer Care).`
          : r.canale === "email"
            ? `✅ Fatto! La mail a ${r.nome} parte da info@ entro 2 minuti e la trovi nella conversazione in web app.`
            : `✅ Fatto! Risposta inviata a ${r.nome} (${r.canale}).`;
        storico = aggiungiAStorico(storico, { da: "lily", testo: esito });
        void scriviAdAndrea(esito);
      } catch (err) {
        segna(`invio fallito: ${String(err)}`);
        void scriviAdAndrea("❗ Qualcosa e' andato storto con l'invio. Mandala tu dalla web app (Customer Care).");
      }
      return;
    }
    if (proposta && ANNULLA.test(testo)) {
      proposta = null;
      void scriviAdAndrea("Ok, non la invio 👍");
      return;
    }
    if (!vocaleId && /^\/start\b/.test(testo)) {
      void scriviAdAndrea("Ciao Andrea, sono Lily 👋\nChiedimi pure: \"mi sono perso qualcosa oggi?\", \"cosa ha scritto Rayvano?\", \"a chi devo ancora rispondere?\".\nGuardo la Inbox delle ultime 72 ore (email, live chat, WhatsApp, modulo contatti).");
      return;
    }
    if (!vocaleId && /^\/reset\b/.test(testo)) {
      storico = [];
      void scriviAdAndrea("Fatto, ricominciamo da capo 🙂");
      return;
    }
    // "Il codice non funziona": il codice Microsoft per far spedire le mail da info@
    // dura 15 minuti. Il VPS ne chiede uno nuovo al prossimo giro (entro 2 minuti).
    if (!vocaleId && (/^\/codice\b/.test(testo) || /\bcodice\b/i.test(testo))) {
      codiceChiesto = true;
      void scriviAdAndrea("Ok Andrea, ti mando un codice nuovo entro 2 minuti 🔑\nAppena arriva usalo subito: vale 15 minuti.");
      return;
    }
    if (/^\/oggi\b/.test(testo)) testo = "Chi mi ha scritto oggi e a chi devo ancora rispondere?";
    const d: DomandaAndrea = { id: prossimoId++, testo: testo.slice(0, 3000), quando: Date.now(), ...(vocaleId ? { vocale: vocaleId } : {}) };
    domande.set(d.id, d);
    storico = aggiungiAStorico(storico, { da: "andrea", testo: d.testo });
    void tg("sendChatAction", { chat_id: process.env.TELEGRAM_CHAT_ID, action: "typing" });
    segna(`domanda #${d.id} in coda${d.vocale ? " (vocale)" : ""}`);
    svegliaLily.emit("domanda");
    // Se Lily ci mette tanto, Andrea lo sa (niente riassunti della Inbox non richiesti):
    // la risposta vera arriva comunque appena il VPS ha finito.
    setTimeout(() => {
      if (domande.has(d.id)) void scriviAdAndrea("⏳ Ci sto mettendo più del solito, ti rispondo appena ho finito.");
    }, ATTESA_MASSIMA_MS).unref?.();
    setTimeout(() => {
      if (domande.has(d.id)) {
        domande.delete(d.id);
        segna(`domanda #${d.id} senza risposta dopo 5 minuti`);
        void scriviAdAndrea("Andrea, scusa: il mio cervello sul VPS non mi ha risposto 😕 Riprova tra poco, oppure chiedi a Jordan di controllare care-chat.");
      }
    }, 5 * 60_000).unref?.();
  });

  // Lily (VPS) -> la risposta per Andrea.
  app.post("/api/care/lily-risposta", async (req: Request, res: Response) => {
    if (!segretoOk(req, res)) return;
    const { id, text, trascrizione } = (req.body ?? {}) as Record<string, unknown>;
    const d = domande.get(Number(id));
    if (typeof trascrizione === "string" && trascrizione.trim()) {
      // Nello storico il vocale diventa quello che Andrea ha detto davvero.
      const t = trascrizione.trim().slice(0, 1500);
      for (let i = storico.length - 1; i >= 0; i--) {
        if (storico[i].da === "andrea" && storico[i].testo.startsWith("🎙️")) { storico[i] = { da: "andrea", testo: t }; break; }
      }
    }
    const testo = typeof text === "string" ? text.trim().slice(0, 12000) : "";
    if (!testo) {
      res.status(400).json({ error: "text richiesto" });
      return;
    }
    if (d) domande.delete(d.id);
    segna(`risposta dal VPS per #${String(id)}${d ? "" : " (gia' scaduta)"}`);
    const { pulito, proposta: p } = estraiProposta(testo);
    let messaggio = pulito;
    if (p) {
      proposta = { ...p, quando: Date.now() };
      messaggio += "\n\n📨 Scrivi SÌ e la invio io adesso. Scrivi NO per annullare.";
      segna(`proposta di risposta per conversazione ${p.conversazione}`);
    }
    storico = aggiungiAStorico(storico, { da: "lily", testo: messaggio });
    const ok = await scriviAdAndrea(messaggio);
    res.json({ success: ok, giaScaduta: !d });
  });

  // VPS (care-chat) -> scarica l'audio di un vocale di Andrea (il token del bot resta qui).
  app.get("/api/care/lily-vocale", async (req: Request, res: Response) => {
    if (!segretoOk(req, res)) return;
    try {
      const { buf, nome } = await scaricaVocale(String(req.query.f ?? ""));
      res.setHeader("content-type", "application/octet-stream");
      res.setHeader("x-nome-file", nome);
      res.send(buf);
    } catch (err) {
      res.status(502).json({ error: String(err).slice(0, 120) });
    }
  });

  app.get("/api/care/lily-eventi", (req: Request, res: Response) => {
    if (!segretoOk(req, res)) return;
    res.json({ eventi, inCoda: Array.from(domande.values()).map((d) => ({ id: d.id, vocale: !!d.vocale, presa: !!d.presaIl })) });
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
