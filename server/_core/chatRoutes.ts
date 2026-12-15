import type { Express, NextFunction, Request, Response } from "express";
import { EventEmitter } from "node:events";
import {
  upsertCsConversation,
  insertCsMessage,
  getCsConversationByHandle,
  updateCsConversation,
  getCsMessagesForConversation,
  getCsConversationById,
  getPendingCsMessages,
  getAllUserSettings,
  conversationHasPending,
  recordChatAutoReply,
} from "../db";
import { testoNotifica } from "../careClienti";
import { avvisaSuTelegram } from "../shopifyChargebacks";
import { avvisaSulTelefono } from "../webPush";
import {
  origineAmmessa,
  visitorIdValido,
  pulisciTesto,
  emailValida,
  campoCorto,
  LimiteMessaggi,
  messaggiPerIlWidget,
  handleVisitatore,
  sceltaNome,
  nomeNoto,
  nomePersona,
  etichettaCliente,
  MOTIVO_INVIATA_CHAT,
  eRispostaLilyInviata,
  rispostaAutomaticaAccesa,
  LILY_PRESENTE_MS,
  testoAvvisoLily,
  linkConversazione,
} from "../liveChat";
import { messaggioRicerca, messaggioArtFinder } from "../tracciaSito";
import { RaccoltaRicerche, tipoRicerca, messaggioRicerche, type TipoRicerca } from "../ricercheSito";
import { domandeAndreaDaServire, segnaDomandePrese, svegliaLily, briefingInbox, storicoConAndrea } from "../lilyConversa";
import { statoOrdine, numeroOrdine } from "../ordiniPerLily";

// Live chat del sito (client/public/chat-widget.js). Rotte PUBBLICHE: le chiama il
// browser del cliente da dream-brothers.it, quindi niente segreto, ma CORS stretto,
// limite di messaggi e nessun dato di altri visitatori.
//
//   POST /api/chat/send      -> messaggio del visitatore: Inbox + notifica
//   GET  /api/chat/messages  -> i messaggi di QUEL visitatore (polling del widget)
//   POST /api/chat/contact   -> email per rispondere se chiude la pagina
//   GET  /api/chat/config    -> il widget sa se Lily risponde da sola
//
// E per Lily sul VPS (care-chat, header x-care-secret):
//   GET  /api/care/chat-queue    -> long-poll: le chat con messaggi in attesa
//   POST /api/care/chat-reply    -> la risposta di Lily, MANDATA al cliente
//   GET  /api/care/order-status  -> stato di un ordine senza dati personali
const OWNER_USER_ID = 1;
const CANALE = "chat";

// 20 messaggi ogni 10 minuti per visitatore+IP: una persona vera non ci arriva.
const limiteInvio = new LimiteMessaggi(20, 10 * 60_000);
// Il polling e' ogni 4 secondi a chat aperta: 300 letture in 10 minuti lasciano margine.
const limiteLettura = new LimiteMessaggi(300, 10 * 60_000);

// Avvisi dal sito (ricerche, quiz): limiti per IP, piu' larghi per le ricerche.
// Il tema manda la ricerca mentre il cliente scrive: tante chiamate, ma ora NON
// diventano notifiche (le fonde RaccoltaRicerche), quindi il limite e' largo.
const limiteRicerche = new LimiteMessaggi(200, 10 * 60_000);
const limiteQuiz = new LimiteMessaggi(5, 10 * 60_000);

const sviluppo = process.env.NODE_ENV === "development";

/* ---------------- Lily in live chat ---------------- */

// Ultima volta che il servizio di Lily sul VPS ha chiesto la coda.
let lilyUltimoContatto = 0;
// Conversazioni gia' passate a Lily e non ancora risposte: niente doppioni.
const prese = new Map<number, number>();
// Col "ritmo umano" Lily puo' metterci fino a ~2 minuti: la presa deve durare di piu'.
const PRESA_MS = 240_000;
// Sveglia il long-poll appena entra un messaggio, invece di aspettare il giro dopo.
const campanello = new EventEmitter();
campanello.setMaxListeners(50);
// Se Lily non risponde entro questo tempo, parte l'avviso normale ad Andrea.
const RETE_DI_SICUREZZA_MS = 75_000;
const RETE_DI_SICUREZZA_UMANA_MS = 180_000;

/**
 * Modalita' della chat scelta nell'editor del tema (il widget la manda con ogni
 * messaggio): "ai" risponde in pochi secondi e si presenta come assistente
 * virtuale; "human" ha il ritmo di una persona e l'avviso AI sta fisso nel widget.
 * In memoria: dopo un riavvio vale l'ultima vista, o "ai".
 */
type ModoChat = "ai" | "human";
const modoPerChat = new Map<number, ModoChat>();
let ultimoModo: ModoChat = "ai";
function modoDi(v: unknown): ModoChat {
  return v === "human" ? "human" : "ai";
}

async function rispostaAutomaticaOra(): Promise<{ accesa: boolean; lilyPresente: boolean }> {
  const impostazioni = await getAllUserSettings(OWNER_USER_ID).catch(() => ({} as Record<string, string>));
  return {
    accesa: rispostaAutomaticaAccesa(impostazioni as Record<string, string | undefined>),
    lilyPresente: Date.now() - lilyUltimoContatto < LILY_PRESENTE_MS,
  };
}

function segretoOk(req: Request, res: Response): boolean {
  const atteso = process.env.CARE_WEBHOOK_SECRET;
  if (!atteso) {
    res.status(503).json({ error: "CARE_WEBHOOK_SECRET non configurato" });
    return false;
  }
  if (req.headers["x-care-secret"] !== atteso) {
    res.status(401).json({ error: "Unauthorized" });
    return false;
  }
  return true;
}

type ChatInAttesa = {
  conversationId: number;
  /** Il nome vero del cliente, o null: allora Lily lo chiede (una volta sola). */
  nome: string | null;
  modo: ModoChat;
  pagina: string | null;
  messaggi: { da: "cliente" | "lily" | "andrea"; testo: string; quando: string | null }[];
};

/** Le chat con messaggi del cliente ancora senza risposta, non gia' prese da Lily. */
async function chatInAttesa(): Promise<ChatInAttesa[]> {
  const adesso = Date.now();
  for (const [id, t] of Array.from(prese.entries())) if (adesso - t > PRESA_MS) prese.delete(id);
  const pendenti = (await getPendingCsMessages(200)).filter((m) => m.channel === CANALE);
  const ids = Array.from(new Set(pendenti.map((m) => m.conversationId))).filter((id) => !prese.has(id));
  const out: ChatInAttesa[] = [];
  for (const id of ids.slice(0, 5)) {
    const convo = await getCsConversationById(id);
    if (!convo) continue;
    const righe = await getCsMessagesForConversation(id);
    const messaggi = righe
      .filter((m) => m.direction === "in" || m.sender === "human" || eRispostaLilyInviata(m))
      // Il messaggio tecnico "Email per la risposta" lo vede Andrea, Lily no.
      .filter((m) => !(m.direction === "in" && m.text.startsWith("📧 Email per la risposta:")))
      .slice(-20)
      .map((m) => ({
        da: (m.direction === "in" ? "cliente" : m.sender === "human" ? "andrea" : "lily") as "cliente" | "lily" | "andrea",
        testo: m.text,
        quando: m.createdAt ? new Date(m.createdAt).toISOString() : null,
      }));
    out.push({ conversationId: id, nome: nomeNoto(convo.customerName), modo: modoPerChat.get(id) ?? ultimoModo, pagina: convo.channelUrl ?? null, messaggi });
  }
  return out;
}

/**
 * Ricerche e quiz vanno sul bot "del sito" se su Railway ci sono
 * TELEGRAM_SITE_BOT_TOKEN e TELEGRAM_SITE_CHAT_ID; altrimenti sul bot di Lily,
 * cosi' nessun avviso si perde mentre il bot vecchio viene rigenerato.
 */
async function avvisaSito(testo: string): Promise<void> {
  const token = process.env.TELEGRAM_SITE_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_SITE_CHAT_ID;
  if (token && chatId) {
    try {
      const r = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chat_id: chatId, text: testo, parse_mode: "HTML", disable_web_page_preview: true }),
      });
      if (r.ok) return;
      console.warn("[track] Telegram (bot del sito) ha rifiutato:", r.status);
    } catch (err) {
      console.warn("[track] Telegram (bot del sito) irraggiungibile:", err);
    }
  }
  await avvisaSuTelegram(testo).catch((err) => console.warn("[track] avviso non partito:", err));
}

/**
 * Ricerche: centro assistenza -> Lily; prodotti -> SOLO il bot del sito
 * (Wishlist Notifier, variabili TELEGRAM_SITE_*). Senza quelle variabili le
 * ricerche prodotti restano nel log: mai piu' sul bot di Lily.
 */
async function inviaRicerche(tipo: TipoRicerca, query: string[], pagina: string): Promise<void> {
  const testo = messaggioRicerche(tipo, query, pagina);
  if (tipo === "assistenza") {
    await avvisaSuTelegram(testo).catch((err) => console.warn("[track] avviso assistenza non partito:", err));
    return;
  }
  const token = process.env.TELEGRAM_SITE_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_SITE_CHAT_ID;
  if (!token || !chatId) {
    // Nessuna variabile nuova: le manda il VPS col bot che ha gia' (Jordan,
    // TELEGRAM_BOT_TOKEN in ~/.bot.env), ritirandole dalla coda di Lily.
    avvisiProdotti.push(testo);
    if (avvisiProdotti.length > 50) avvisiProdotti.splice(0, avvisiProdotti.length - 50);
    return;
  }
  try {
    const r = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: chatId, text: testo, parse_mode: "HTML", disable_web_page_preview: true }),
    });
    if (!r.ok) console.warn("[track] Telegram (bot del sito) ha rifiutato:", r.status);
  } catch (err) {
    console.warn("[track] Telegram (bot del sito) irraggiungibile:", err);
  }
}

/** Ricerche prodotti in attesa che il VPS le inoltri (campo avvisiProdotti di chat-queue). */
const avvisiProdotti: string[] = [];

const raccoltaRicerche = new RaccoltaRicerche((tipo, query, pagina) => void inviaRicerche(tipo, query, pagina));

function ipDi(req: Request): string {
  const xff = String(req.headers["x-forwarded-for"] ?? "").split(",")[0].trim();
  return xff || req.socket.remoteAddress || "?";
}

export function corsLiveChat(req: Request, res: Response, next: NextFunction) {
  const origin = req.headers.origin;
  if (origin && origineAmmessa(origin, { sviluppo })) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");
    res.setHeader("Access-Control-Max-Age", "86400");
  } else if (origin) {
    // Un sito che non e' il nostro: niente intestazioni, il browser blocca la
    // lettura. Per le richieste non semplici rispondiamo subito 403.
    if (req.method === "OPTIONS") {
      res.status(403).end();
      return;
    }
    res.status(403).json({ error: "origin not allowed" });
    return;
  }
  if (req.method === "OPTIONS") {
    res.status(204).end();
    return;
  }
  next();
}

async function notifica(p: { conversationId: number; nome: string; handle: string; testo: string; pagina: string | null }) {
  const corpo = p.pagina ? `${p.testo}\n\n(pagina: ${p.pagina})` : p.testo;
  // Un guasto di Telegram non deve far fallire l'invio: il messaggio e' gia' salvato.
  avvisaSuTelegram(
    // Niente "chat:uuid" nel messaggio: se l'etichetta contiene gia' l'email, basta quella.
    testoNotifica({ channel: CANALE, handle: p.nome.includes(p.handle) ? p.nome : p.handle, nome: p.nome, testo: corpo, conversationId: p.conversationId }),
  ).catch((err) => console.warn("[chat] notifica Telegram non partita:", err));
  void avvisaSulTelefono({
    titolo: `💬 Live chat: ${p.nome}`,
    testo: p.testo.replace(/\s+/g, " ").trim(),
    url: "/care",
    tag: `care-${p.conversationId}`,
  });
}

export function registerChatRoutes(app: Express) {
  // Gli asset del widget (font, immagini) vengono caricati dentro lo Shadow DOM da
  // un altro dominio: i font cross-origin vogliono l'intestazione CORS, altrimenti
  // il browser li scarta e il testo cade su un font di sistema.
  app.use("/chat-widget", (_req, res, next) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
    next();
  });
  app.use("/chat-widget.js", (_req, res, next) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
    res.setHeader("Cache-Control", "public, max-age=300");
    next();
  });

  app.use("/api/chat", corsLiveChat);
  app.use("/api/track", corsLiveChat);

  // Ricerca fatta nella barra del sito (prima la mandava il browser a Telegram col token in chiaro).
  app.post("/api/track/search", (req: Request, res: Response) => {
    const testo = messaggioRicerca(req.body);
    if (!testo) {
      res.status(400).json({ error: "ricerca vuota" });
      return;
    }
    if (!limiteRicerche.consenti(ipDi(req))) {
      res.status(429).json({ error: "troppe richieste" });
      return;
    }
    const b = (req.body ?? {}) as Record<string, unknown>;
    const visitatore = typeof b.visitorId === "string" && b.visitorId.length <= 100 ? `v:${b.visitorId}` : `ip:${ipDi(req)}`;
    raccoltaRicerche.aggiungi(visitatore, tipoRicerca(b), String(b.q ?? "").trim().slice(0, 200), campoCorto(b.page, 300) ?? "");
    res.json({ success: true });
  });

  // Quiz Art Finder completato (stesso motivo: il token stava nella pagina del quiz).
  app.post("/api/track/art-finder", (req: Request, res: Response) => {
    const testo = messaggioArtFinder(req.body);
    if (!testo) {
      res.status(400).json({ error: "quiz vuoto" });
      return;
    }
    if (!limiteQuiz.consenti(ipDi(req))) {
      res.status(429).json({ error: "troppe richieste" });
      return;
    }
    void avvisaSito(testo);
    res.json({ success: true });
  });

  app.post("/api/chat/send", async (req: Request, res: Response) => {
    try {
      const { visitorId, text, name, email, page, mode } = (req.body ?? {}) as Record<string, unknown>;
      if (!visitorIdValido(visitorId)) {
        res.status(400).json({ error: "visitorId non valido" });
        return;
      }
      const testo = pulisciTesto(text);
      if (!testo) {
        res.status(400).json({ error: "testo vuoto o troppo lungo" });
        return;
      }
      if (!limiteInvio.consenti(`${visitorId}|${ipDi(req)}`)) {
        res.status(429).json({ error: "troppi messaggi, riprova tra qualche minuto" });
        return;
      }
      const mail = emailValida(email) ? String(email).trim().toLowerCase() : null;
      const pagina = campoCorto(page, 500);
      const handle = handleVisitatore(visitorId);
      const esistente = await getCsConversationByHandle(CANALE, handle);
      const nomeSalvato = sceltaNome({ attuale: esistente?.customerName, nuovo: name, email: mail, visitorId });
      const nome = etichettaCliente(nomeSalvato);

      const conversationId = await upsertCsConversation({
        userId: OWNER_USER_ID,
        channel: CANALE,
        customerName: nomeSalvato,
        customerHandle: handle,
        channelUrl: pagina,
      });
      const messageId = await insertCsMessage({
        conversationId,
        direction: "in",
        sender: "customer",
        text: testo,
        status: "new",
      });
      const modo = modoDi(mode);
      modoPerChat.set(conversationId, modo);
      ultimoModo = modo;
      if (modoPerChat.size > 2000) modoPerChat.clear();

      // In chat c'e' sempre una persona. Se Lily risponde da sola l'avviso parte
      // DOPO, con la sua risposta (vedi /api/care/chat-reply); se entro 75 secondi
      // non ha risposto, o se e' spenta, parte subito l'avviso normale.
      const { accesa, lilyPresente } = await rispostaAutomaticaOra();
      if (accesa && lilyPresente) {
        campanello.emit("nuovo");
        setTimeout(() => {
          conversationHasPending(conversationId)
            .then((ancora) => { if (ancora) void notifica({ conversationId, nome, handle: mail ?? nome, testo, pagina }); })
            .catch(() => void notifica({ conversationId, nome, handle: mail ?? nome, testo, pagina }));
        }, modo === "human" ? RETE_DI_SICUREZZA_UMANA_MS : RETE_DI_SICUREZZA_MS).unref?.();
      } else {
        void notifica({ conversationId, nome, handle: mail ?? nome, testo, pagina });
      }

      res.json({ success: true, messageId });
    } catch (err) {
      console.warn("[chat/send] error:", err);
      res.status(500).json({ error: "invio non riuscito" });
    }
  });

  app.get("/api/chat/config", async (_req: Request, res: Response) => {
    const { accesa, lilyPresente } = await rispostaAutomaticaOra();
    res.setHeader("Cache-Control", "no-store");
    res.json({ success: true, autoreply: accesa && lilyPresente });
  });

  // Lily (VPS) -> long-poll: risponde appena c'e' una chat da gestire, o dopo ~25s a vuoto.
  app.get("/api/care/chat-queue", async (req: Request, res: Response) => {
    if (!segretoOk(req, res)) return;
    lilyUltimoContatto = Date.now();
    try {
      // Le domande di Andrea su Telegram passano SEMPRE, anche in modalita' risparmio:
      // e' lui che chiede, non un cliente (vedi server/lilyConversa.ts).
      const leggi = async () => {
        const { accesa } = await rispostaAutomaticaOra();
        return { accesa, chat: accesa ? await chatInAttesa() : [], andrea: domandeAndreaDaServire() };
      };
      let stato = await leggi();
      if (!stato.chat.length && !stato.andrea.length) {
        const attesaMs = Math.min(Math.max(parseInt(String(req.query.wait ?? "25"), 10) || 25, 1), 25) * 1000;
        await new Promise<void>((fine) => {
          const sveglia = () => { clearTimeout(t); campanello.off("nuovo", sveglia); svegliaLily.off("domanda", sveglia); setTimeout(fine, 300); };
          const t = setTimeout(() => { campanello.off("nuovo", sveglia); svegliaLily.off("domanda", sveglia); fine(); }, attesaMs);
          campanello.once("nuovo", sveglia);
          svegliaLily.once("domanda", sveglia);
          req.on("close", () => { clearTimeout(t); campanello.off("nuovo", sveglia); svegliaLily.off("domanda", sveglia); fine(); });
        });
        lilyUltimoContatto = Date.now();
        stato = await leggi();
      }
      for (const c of stato.chat) prese.set(c.conversationId, Date.now());
      let andrea: Array<{ id: number; testo: string; vocale?: string; storico: ReturnType<typeof storicoConAndrea>; briefing: Awaited<ReturnType<typeof briefingInbox>> }> = [];
      if (stato.andrea.length) {
        segnaDomandePrese(stato.andrea);
        const briefing = await briefingInbox().catch(() => []);
        const storicoChat = storicoConAndrea();
        andrea = stato.andrea.map((d) => ({ id: d.id, testo: d.testo, vocale: d.vocale, storico: storicoChat, briefing }));
      }
      const daInoltrare = avvisiProdotti.splice(0, avvisiProdotti.length);
      res.json({ success: true, risparmio: !stato.accesa, chat: stato.chat, andrea, avvisiProdotti: daInoltrare });
    } catch (err) {
      console.warn("[care/chat-queue] error:", err);
      res.status(500).json({ error: "coda non disponibile" });
    }
  });

  // Lily (VPS) -> la risposta, gia' mandata al cliente (il widget la vede al prossimo polling).
  app.post("/api/care/chat-reply", async (req: Request, res: Response) => {
    if (!segretoOk(req, res)) return;
    try {
      const { conversationId, text, needsHuman, reason, customerName } = (req.body ?? {}) as Record<string, unknown>;
      const id = Number(conversationId);
      const testo = pulisciTesto(text);
      if (!id || !testo) {
        res.status(400).json({ error: "conversationId e text richiesti" });
        return;
      }
      const convo = await getCsConversationById(id);
      if (!convo || convo.channel !== CANALE) {
        res.status(404).json({ error: "conversazione chat non trovata" });
        return;
      }
      const prima = await getCsMessagesForConversation(id);
      const domande = prima.filter((m) => m.direction === "in" && m.status === "new").map((m) => m.text);
      const serveAndrea = needsHuman === true || String(needsHuman).toLowerCase() === "true";
      const messageId = await recordChatAutoReply({
        conversationId: id, text: testo, motivoInviata: MOTIVO_INVIATA_CHAT, serveAndrea, motivo: campoCorto(reason, 300),
      });
      prese.delete(id);
      // Il nome che il cliente ha detto a Lily in chat: si salva solo se non lo sapevamo gia'.
      let nomeAttuale = convo.customerName;
      const nomeDetto = nomePersona(customerName);
      if (nomeDetto && !nomeNoto(nomeAttuale)) {
        await updateCsConversation(id, { customerName: nomeDetto });
        nomeAttuale = nomeDetto;
      }
      const nome = etichettaCliente(nomeAttuale);
      avvisaSuTelegram(testoAvvisoLily({
        nome,
        domanda: domande.join("\n") || "(messaggio precedente)",
        risposta: testo,
        link: linkConversazione(id),
        serveAndrea,
        motivo: campoCorto(reason, 300),
      })).catch((err) => console.warn("[care/chat-reply] avviso non partito:", err));
      void avvisaSulTelefono({
        titolo: serveAndrea ? `⚠️ Live chat: serve te (${nome})` : `🤖 Lily ha risposto a ${nome}`,
        testo: testo.replace(/\s+/g, " ").trim(),
        url: `/care?c=${id}`,
        tag: `care-${id}`,
      });
      res.json({ success: true, messageId });
    } catch (err) {
      console.warn("[care/chat-reply] error:", err);
      res.status(500).json({ error: "risposta non salvata" });
    }
  });

  // Lily (VPS) -> stato di un ordine citato in chat, senza dati personali.
  app.get("/api/care/order-status", async (req: Request, res: Response) => {
    if (!segretoOk(req, res)) return;
    const numero = numeroOrdine(req.query.number);
    if (!numero) {
      res.status(400).json({ error: "numero d'ordine non valido" });
      return;
    }
    try {
      res.json({ success: true, riassunto: await statoOrdine(numero) });
    } catch (err) {
      console.warn("[care/order-status] error:", err);
      res.json({ success: true, riassunto: `Ordine #${numero}: non riesco a controllarlo ora.` });
    }
  });

  app.get("/api/chat/messages", async (req: Request, res: Response) => {
    try {
      const visitorId = req.query.visitorId;
      if (!visitorIdValido(visitorId)) {
        res.status(400).json({ error: "visitorId non valido" });
        return;
      }
      if (!limiteLettura.consenti(`${visitorId}|${ipDi(req)}`)) {
        res.status(429).json({ error: "troppe richieste" });
        return;
      }
      const dopo = Math.max(0, parseInt(String(req.query.after ?? "0"), 10) || 0);
      const convo = await getCsConversationByHandle(CANALE, handleVisitatore(visitorId));
      if (!convo) {
        res.json({ success: true, messages: [] });
        return;
      }
      const righe = await getCsMessagesForConversation(convo.id);
      res.setHeader("Cache-Control", "no-store");
      res.json({ success: true, messages: messaggiPerIlWidget(righe, dopo) });
    } catch (err) {
      console.warn("[chat/messages] error:", err);
      res.status(500).json({ error: "lettura non riuscita" });
    }
  });

  app.post("/api/chat/contact", async (req: Request, res: Response) => {
    try {
      const { visitorId, email, name, page } = (req.body ?? {}) as Record<string, unknown>;
      if (!visitorIdValido(visitorId)) {
        res.status(400).json({ error: "visitorId non valido" });
        return;
      }
      if (!emailValida(email)) {
        res.status(400).json({ error: "email non valida" });
        return;
      }
      if (!limiteInvio.consenti(`${visitorId}|${ipDi(req)}`)) {
        res.status(429).json({ error: "troppi messaggi, riprova tra qualche minuto" });
        return;
      }
      const mail = String(email).trim().toLowerCase();
      const pagina = campoCorto(page, 500);
      const esistente = await getCsConversationByHandle(CANALE, handleVisitatore(visitorId));
      const nomeSalvato = sceltaNome({ attuale: esistente?.customerName, nuovo: name, email: mail, visitorId });
      const nome = etichettaCliente(nomeSalvato);
      const conversationId = await upsertCsConversation({
        userId: OWNER_USER_ID,
        channel: CANALE,
        customerName: nomeSalvato,
        customerHandle: handleVisitatore(visitorId),
        channelUrl: pagina,
      });
      const nomeDetto = nomePersona(name);
      const testo = `📧 Email per la risposta: ${mail}${nomeDetto ? ` (nome: ${nomeDetto})` : ""}`;
      const messageId = await insertCsMessage({ conversationId, direction: "in", sender: "customer", text: testo, status: "new" });
      void notifica({ conversationId, nome, handle: mail, testo, pagina });
      res.json({ success: true, messageId });
    } catch (err) {
      console.warn("[chat/contact] error:", err);
      res.status(500).json({ error: "salvataggio non riuscito" });
    }
  });
}
