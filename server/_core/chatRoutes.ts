import type { Express, NextFunction, Request, Response } from "express";
import {
  upsertCsConversation,
  insertCsMessage,
  getCsConversationByHandle,
  getCsMessagesForConversation,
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
  nomeVisitatore,
} from "../liveChat";

// Live chat del sito (client/public/chat-widget.js). Rotte PUBBLICHE: le chiama il
// browser del cliente da dream-brothers.it, quindi niente segreto, ma CORS stretto,
// limite di messaggi e nessun dato di altri visitatori.
//
//   POST /api/chat/send      -> messaggio del visitatore: Inbox + notifica
//   GET  /api/chat/messages  -> i messaggi di QUEL visitatore (polling del widget)
//   POST /api/chat/contact   -> email per rispondere se chiude la pagina
const OWNER_USER_ID = 1;
const CANALE = "chat";

// 20 messaggi ogni 10 minuti per visitatore+IP: una persona vera non ci arriva.
const limiteInvio = new LimiteMessaggi(20, 10 * 60_000);
// Il polling e' ogni 4 secondi a chat aperta: 300 letture in 10 minuti lasciano margine.
const limiteLettura = new LimiteMessaggi(300, 10 * 60_000);

const sviluppo = process.env.NODE_ENV === "development";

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
    testoNotifica({ channel: CANALE, handle: p.handle, nome: p.nome, testo: corpo, conversationId: p.conversationId }),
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

  app.post("/api/chat/send", async (req: Request, res: Response) => {
    try {
      const { visitorId, text, name, email, page } = (req.body ?? {}) as Record<string, unknown>;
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
      const nome = nomeVisitatore({ nome: campoCorto(name, 120), email: mail, visitorId });
      const pagina = campoCorto(page, 500);
      const handle = handleVisitatore(visitorId);

      const conversationId = await upsertCsConversation({
        userId: OWNER_USER_ID,
        channel: CANALE,
        customerName: nome,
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

      // In chat c'e' sempre una persona: si notifica sempre (vedi CANALI_UMANI).
      void notifica({ conversationId, nome, handle: mail ?? handle, testo, pagina });

      res.json({ success: true, messageId });
    } catch (err) {
      console.warn("[chat/send] error:", err);
      res.status(500).json({ error: "invio non riuscito" });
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
      const nome = nomeVisitatore({ nome: campoCorto(name, 120), email: mail, visitorId });
      const pagina = campoCorto(page, 500);
      const conversationId = await upsertCsConversation({
        userId: OWNER_USER_ID,
        channel: CANALE,
        customerName: nome,
        customerHandle: handleVisitatore(visitorId),
        channelUrl: pagina,
      });
      const testo = `📧 Email per la risposta: ${mail}`;
      const messageId = await insertCsMessage({ conversationId, direction: "in", sender: "customer", text: testo, status: "new" });
      void notifica({ conversationId, nome, handle: mail, testo, pagina });
      res.json({ success: true, messageId });
    } catch (err) {
      console.warn("[chat/contact] error:", err);
      res.status(500).json({ error: "salvataggio non riuscito" });
    }
  });
}
