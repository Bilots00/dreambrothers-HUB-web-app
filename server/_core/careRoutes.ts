import type { Express, Request, Response } from "express";
import {
  upsertCsConversation,
  insertCsMessage,
  getPendingCsMessages,
  recordCsReply,
  getAllUserSettings,
  upsertUserSetting,
  conversationHasPending,
  getCsConversationsForUser,
  deleteCsConversation,
  getCsMessagesForConversation,
  updateCsConversation,
  getCsConversationByHandle,
  recordSentEmail,
  emailInUscita,
  segnaEmailUscita,
} from "../db";
import { classifica, estraiDalModuloShopify, testoNotifica } from "../careClienti";
import { avvisaSuTelegram, shopify } from "../shopifyChargebacks";
import { avvisaSulTelefono, quantiIscritti } from "../webPush";

// The local Claude agent is considered "online" if it pinged the heartbeat within this window.
const LOCAL_AGENT_ONLINE_MS = 120_000;

// Customer Care server-to-server endpoints, used by the n8n workflow (the always-on
// "ear" + OpenAI fallback) and by the local Claude CS agent. Protected by a shared
// secret header so they bypass the single-user web session safely.
//
//   POST /api/care/ingest   -> n8n writes every inbound customer message
//   GET  /api/care/pending  -> the Claude agent reads messages still "new" to handle
//   POST /api/care/reply    -> records a reply + marks the conversation handled
//
// The owner is always user id 1 (single-user app).
const OWNER_USER_ID = 1;

function checkSecret(req: Request, res: Response): boolean {
  const expected = process.env.CARE_WEBHOOK_SECRET;
  if (!expected) {
    res.status(503).json({ error: "CARE_WEBHOOK_SECRET not configured on the server" });
    return false;
  }
  const provided = req.headers["x-care-secret"];
  if (provided !== expected) {
    res.status(401).json({ error: "Unauthorized" });
    return false;
  }
  return true;
}

export function registerCareRoutes(app: Express) {
  // n8n -> ingest an inbound customer message
  app.post("/api/care/ingest", async (req: Request, res: Response) => {
    if (!checkSecret(req, res)) return;
    try {
      const { channel, customerName, customerHandle, text, channelUrl } = req.body ?? {};
      if (!customerHandle || !text) {
        res.status(400).json({ error: "customerHandle and text are required" });
        return;
      }
      const canale = typeof channel === "string" && channel ? channel : "whatsapp";

      // Le mail del modulo contatti arrivano DA mailer@shopify.com: senza questa
      // riattribuzione ogni cliente che scrive dal sito finisce nella stessa
      // conversazione intestata "Shopify", indistinguibile dalle notifiche di
      // sistema. E' il motivo per cui il reso di Naomi (#1263) sarebbe stato
      // invisibile anche se fosse entrato.
      const modulo = estraiDalModuloShopify(String(text));
      const nome = modulo?.nome ?? customerName ?? null;
      const handle = modulo ? modulo.email : String(customerHandle);
      const corpo = modulo
        ? `${modulo.categoria ? `[${modulo.categoria}] ` : ""}${modulo.corpo}`
        : String(text);

      const conversationId = await upsertCsConversation({
        userId: OWNER_USER_ID,
        channel: canale,
        customerName: nome,
        customerHandle: handle,
        channelUrl: channelUrl ?? null,
      });
      const messageId = await insertCsMessage({
        conversationId,
        direction: "in",
        sender: "customer",
        text: corpo,
        status: "new",
      });

      // La notifica sta QUI e non dentro n8n di proposito: e' l'unico punto da
      // cui passano tutti i canali, e regge anche quando un workflow muore. Fino
      // al 18/09/2026 questa rotta scriveva a database e basta, quindi i
      // messaggi entravano in silenzio e nessuno li vedeva.
      const verdetto = classifica({
        channel: canale,
        handle,
        nome,
        testo: corpo,
        daModuloContatti: Boolean(modulo),
      });
      if (verdetto.cliente) {
        // Un guasto di Telegram non deve far fallire l'ingest: il messaggio e'
        // gia' salvato, e perderlo per colpa di una notifica sarebbe peggio.
        avvisaSuTelegram(
          testoNotifica({ channel: canale, handle, nome, testo: corpo, conversationId }),
        ).catch((err) => console.warn("[care/ingest] notifica non partita:", err));
        // Stessa notifica anche sul telefono, dalla PWA installata (Web Push).
        const etichetta: Record<string, string> = { email: "Email", whatsapp: "WhatsApp", instagram: "Instagram", facebook: "Facebook" };
        void avvisaSulTelefono({
          titolo: `💬 ${etichetta[canale] ?? canale}: ${nome || handle}`,
          testo: corpo.replace(/\s+/g, " ").trim(),
          url: "/care",
          tag: `care-${conversationId}`,
        });
      } else {
        console.log(`[care/ingest] non notificato (${verdetto.motivo}): ${handle}`);
      }

      res.json({ success: true, conversationId, messageId, notificato: verdetto.cliente, motivo: verdetto.motivo });
    } catch (err) {
      console.warn("[care/ingest] error:", err);
      res.status(500).json({ error: "ingest failed" });
    }
  });

  // VPS (care-mail) -> una mail che abbiamo MANDATO noi da info@ (Posta inviata).
  // Va nel thread del cliente come risposta inviata; se il cliente non ha una
  // conversazione in Inbox (fornitori, fisco...) si ignora.
  app.post("/api/care/ingest-sent", async (req: Request, res: Response) => {
    if (!checkSecret(req, res)) return;
    try {
      const { to, text, sentAt } = (req.body ?? {}) as Record<string, unknown>;
      const destinatario = String(to ?? "").trim().toLowerCase();
      const testo = String(text ?? "").trim().slice(0, 8000);
      const quando = new Date(String(sentAt ?? ""));
      if (!destinatario || !testo || isNaN(quando.getTime())) {
        res.status(400).json({ error: "to, text e sentAt richiesti" });
        return;
      }
      const convo = await getCsConversationByHandle("email", destinatario);
      if (!convo) {
        res.json({ success: true, saltata: "nessuna conversazione con questo cliente" });
        return;
      }
      const r = await recordSentEmail({ conversationId: convo.id, text: testo, sentAt: quando });
      res.json({ success: true, conversationId: convo.id, ...r });
    } catch (err) {
      console.warn("[care/ingest-sent] error:", err);
      res.status(500).json({ error: "ingest-sent failed" });
    }
  });

  // VPS (care-mail) -> le risposte email scritte in web app da spedire da info@.
  app.get("/api/care/email-uscita", async (req: Request, res: Response) => {
    if (!checkSecret(req, res)) return;
    try {
      res.json({ success: true, email: await emailInUscita() });
    } catch (err) {
      console.warn("[care/email-uscita] error:", err);
      res.status(500).json({ error: "email-uscita failed" });
    }
  });

  app.post("/api/care/email-uscita/fatto", async (req: Request, res: Response) => {
    if (!checkSecret(req, res)) return;
    const { id, ok } = (req.body ?? {}) as Record<string, unknown>;
    if (!Number(id)) {
      res.status(400).json({ error: "id richiesto" });
      return;
    }
    try {
      await segnaEmailUscita(Number(id), ok === true);
      res.json({ success: true });
    } catch (err) {
      console.warn("[care/email-uscita/fatto] error:", err);
      res.status(500).json({ error: "fatto failed" });
    }
  });

  // Map a raw channel name (or a group name) to one of the 4 config groups.
  function channelGroup(raw: unknown): "whatsapp" | "email" | "instagram" | "facebook" | "" {
    const c = String(raw ?? "").toLowerCase();
    if (!c) return "";
    if (c.startsWith("ig") || c.includes("instagram")) return "instagram";
    if (c.startsWith("fb") || c.includes("facebook") || c.includes("messenger")) return "facebook";
    if (c.includes("mail")) return "email";
    if (c.includes("whats") || c.includes("wa")) return "whatsapp";
    return "";
  }

  // n8n / agent -> read runtime config (autopilot + human-delay). Per-channel when
  // ?channel= is passed, otherwise the global default (back-compat). Per-channel keys
  // (cs_autopilot_<group>, cs_delay_seconds_<group>) fall back to the global keys.
  app.get("/api/care/config", async (req: Request, res: Response) => {
    if (!checkSecret(req, res)) return;
    try {
      const settings = await getAllUserSettings(OWNER_USER_ID);
      const group = channelGroup(req.query.channel);

      const globalAuto = settings.cs_autopilot === "true";
      const globalDelay = Number(settings.cs_delay_seconds ?? 90) || 90;

      let autopilot = globalAuto;
      let delaySeconds = globalDelay;
      if (group) {
        const a = settings[`cs_autopilot_${group}`];
        const d = settings[`cs_delay_seconds_${group}`];
        if (a != null) autopilot = a === "true";
        if (d != null) delaySeconds = Number(d) || globalDelay;
      }

      const lastSeen = Number(settings.cs_local_agent_last_seen ?? 0);
      const localAgentOnline = lastSeen > 0 && Date.now() - lastSeen < LOCAL_AGENT_ONLINE_MS;

      res.json({ success: true, channel: group || null, autopilot, delaySeconds, localAgentOnline });
    } catch (err) {
      console.warn("[care/config] error:", err);
      res.status(500).json({ error: "config failed" });
    }
  });

  // Local Claude agent -> heartbeat so the server (and the n8n fallback) know the PC is on
  app.post("/api/care/heartbeat", async (req: Request, res: Response) => {
    if (!checkSecret(req, res)) return;
    try {
      await upsertUserSetting(OWNER_USER_ID, "cs_local_agent_last_seen", String(Date.now()));
      res.json({ success: true });
    } catch (err) {
      console.warn("[care/heartbeat] error:", err);
      res.status(500).json({ error: "heartbeat failed" });
    }
  });

  // Admin: list conversations (id/channel/name/handle/status) for cleanup.
  app.get("/api/care/admin/conversations", async (req: Request, res: Response) => {
    if (!checkSecret(req, res)) return;
    try {
      const rows = await getCsConversationsForUser(OWNER_USER_ID);
      res.json({ success: true, conversations: rows.map((c) => ({ id: c.id, channel: c.channel, customerName: c.customerName, customerHandle: c.customerHandle, status: c.status })) });
    } catch (err) {
      console.warn("[care/admin/conversations] error:", err);
      res.status(500).json({ error: "list failed" });
    }
  });

  // Contesto per le bozze di Lily: ordini del cliente con stato, articoli, tracking
  // e soprattutto le NOTE interne di Andrea (es. #1265: decisioni gia' prese). Senza
  // questo la bozza ignorava la storia del cliente. Niente campi Customer: il piano
  // Shopify li blocca (vedi shopifyChargebacks.ts), si filtra per email lato query.
  app.get("/api/care/contesto", async (req: Request, res: Response) => {
    if (!checkSecret(req, res)) return;
    const email = String(req.query.email ?? "").trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      res.status(400).json({ error: "email non valida" });
      return;
    }
    try {
      type O = { name: string; createdAt: string; displayFinancialStatus: string; displayFulfillmentStatus: string;
        note: string | null; tags: string[]; totalPriceSet: { shopMoney: { amount: string; currencyCode: string } };
        lineItems: { nodes: { title: string; variantTitle: string | null; quantity: number }[] };
        fulfillments: { createdAt: string; displayStatus: string | null; trackingInfo: { number: string | null }[] }[] };
      const d = await shopify<{ orders: { nodes: O[] } }>(
        `query($q: String!) { orders(first: 5, query: $q, sortKey: CREATED_AT, reverse: true) { nodes {
          name createdAt displayFinancialStatus displayFulfillmentStatus note tags
          totalPriceSet { shopMoney { amount currencyCode } }
          lineItems(first: 10) { nodes { title variantTitle quantity } }
          fulfillments { createdAt displayStatus trackingInfo { number } } } } }`,
        { q: `email:${email}` },
      );
      const ordini = d.orders.nodes.map((o) => ({
        ordine: o.name,
        data: o.createdAt.slice(0, 10),
        totale: `${o.totalPriceSet.shopMoney.amount} ${o.totalPriceSet.shopMoney.currencyCode}`,
        pagamento: o.displayFinancialStatus,
        evasione: o.displayFulfillmentStatus,
        articoli: o.lineItems.nodes.map((l) => `${l.quantity}x ${l.title}${l.variantTitle ? ` (${l.variantTitle})` : ""}`),
        spedizioni: o.fulfillments.map((f) => `${f.createdAt.slice(0, 10)} ${f.displayStatus ?? ""} ${f.trackingInfo.map((t) => t.number).filter(Boolean).join(",")}`.trim()),
        note: o.note ?? "",
        tag: o.tags,
      }));
      res.json({ success: true, ordini });
    } catch (err) {
      console.warn("[care/contesto] error:", err);
      res.json({ success: false, ordini: [], errore: String(err).slice(0, 200) });
    }
  });

  // Diagnosi notifiche telefono/PC: quanti dispositivi iscritti e invio di una notifica di prova.
  app.post("/api/push/prova", async (req: Request, res: Response) => {
    if (!checkSecret(req, res)) return;
    const iscritti = await quantiIscritti();
    const r = await avvisaSulTelefono({ titolo: "🔔 DB Hub", testo: "Notifica di prova: se la vedi, le notifiche funzionano.", url: "/care", tag: "prova" });
    res.json({ success: true, iscritti, ...r });
  });

  // Pulizia: archivia (non cancella) le conversazioni che il classificatore oggi
  // riconosce come rumore (newsletter, notifiche di servizio). Restano in "Archiviati".
  app.post("/api/care/admin/archivia-rumore", async (req: Request, res: Response) => {
    if (!checkSecret(req, res)) return;
    try {
      const convos = await getCsConversationsForUser(OWNER_USER_ID);
      const archiviate: string[] = [];
      for (const c of convos) {
        if (c.status === "archived") continue;
        const msgs = await getCsMessagesForConversation(c.id);
        const ultimo = [...msgs].reverse().find((m) => m.direction === "in");
        if (!ultimo) continue;
        const v = classifica({ channel: c.channel, handle: c.customerHandle, nome: c.customerName, testo: String(ultimo.text ?? "") });
        if (!v.cliente) {
          await updateCsConversation(c.id, { status: "archived", unread: false });
          archiviate.push(`${c.customerName ?? c.customerHandle}: ${v.motivo}`);
        }
      }
      res.json({ success: true, archiviate });
    } catch (err) {
      console.warn("[care/admin/archivia-rumore] error:", err);
      res.status(500).json({ error: "archivia failed" });
    }
  });

  // Admin: delete a conversation and its messages (cleanup of test data).
  app.post("/api/care/admin/delete-conversation", async (req: Request, res: Response) => {
    if (!checkSecret(req, res)) return;
    try {
      const conversationId = Number((req.body ?? {}).conversationId);
      if (!conversationId) {
        res.status(400).json({ error: "conversationId required" });
        return;
      }
      await deleteCsConversation(conversationId);
      res.json({ success: true, deleted: conversationId });
    } catch (err) {
      console.warn("[care/admin/delete-conversation] error:", err);
      res.status(500).json({ error: "delete failed" });
    }
  });

  // Set a Customer Care setting (owner-scoped, secret-protected). Used to flip per-channel
  // autopilot (e.g. cs_autopilot_whatsapp=false = draft-only) without the UI.
  app.post("/api/care/setting", async (req: Request, res: Response) => {
    if (!checkSecret(req, res)) return;
    try {
      const { key, value } = (req.body ?? {}) as { key?: string; value?: unknown };
      if (!key || !/^cs_[a-z0-9_]+$/i.test(key)) {
        res.status(400).json({ error: "valid cs_* key required" });
        return;
      }
      await upsertUserSetting(OWNER_USER_ID, key, String(value));
      res.json({ success: true, key, value: String(value) });
    } catch (err) {
      console.warn("[care/setting] error:", err);
      res.status(500).json({ error: "setting failed" });
    }
  });

  // n8n fallback -> is this conversation still unhandled? (so n8n only runs OpenAI if Claude didn't)
  app.get("/api/care/status", async (req: Request, res: Response) => {
    if (!checkSecret(req, res)) return;
    try {
      const conversationId = Number(req.query.conversationId);
      if (!conversationId) {
        res.status(400).json({ error: "conversationId is required" });
        return;
      }
      const pending = await conversationHasPending(conversationId);
      res.json({ success: true, conversationId, pending, handled: !pending });
    } catch (err) {
      console.warn("[care/status] error:", err);
      res.status(500).json({ error: "status failed" });
    }
  });

  // Claude agent -> read messages still pending (not yet handled)
  app.get("/api/care/pending", async (req: Request, res: Response) => {
    if (!checkSecret(req, res)) return;
    try {
      const limit = Math.min(parseInt(String(req.query.limit ?? "50"), 10) || 50, 200);
      const pending = await getPendingCsMessages(limit);
      res.json({ success: true, count: pending.length, messages: pending });
    } catch (err) {
      console.warn("[care/pending] error:", err);
      res.status(500).json({ error: "pending failed" });
    }
  });

  // Claude agent / n8n fallback -> record the reply + mark the conversation handled
  app.post("/api/care/reply", async (req: Request, res: Response) => {
    if (!checkSecret(req, res)) return;
    try {
      const { conversationId, text, handledBy, needsHuman, reason } = req.body ?? {};
      if (!conversationId) {
        res.status(400).json({ error: "conversationId is required" });
        return;
      }
      const by: "claude" | "openai" | "human" =
        handledBy === "openai" ? "openai" : handledBy === "human" ? "human" : "claude";
      const sender: "ai" | "human" = by === "human" ? "human" : "ai";
      if (needsHuman) {
        void avvisaSulTelefono({
          titolo: "⚠️ Da decidere tu (Customer Care)",
          testo: String(reason ?? "Un cliente aspetta una tua decisione"),
          url: "/care/urgent",
          tag: `care-${conversationId}`,
        });
      }
      const messageId = await recordCsReply({
        conversationId: Number(conversationId),
        text: text ?? null,
        sender,
        handledBy: by,
        needsHuman: Boolean(needsHuman),
        reason: reason ?? null,
      });
      res.json({ success: true, messageId });
    } catch (err) {
      console.warn("[care/reply] error:", err);
      res.status(500).json({ error: "reply failed" });
    }
  });
}
