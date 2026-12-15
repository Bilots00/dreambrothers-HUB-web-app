import { getCsConversationById, recordCsReply, EMAIL_DA_INVIARE } from "./db";

/**
 * Manda una risposta a un cliente, come il tasto Invia della web app.
 * - live chat: la risposta salvata e' quella che il widget mostra al cliente;
 * - email: la spedisce il VPS da info@ (Microsoft Graph) entro ~2 minuti;
 * - WhatsApp / Instagram / Facebook: webhook CS Send su n8n.
 * Usata dalla web app e da Lily su Telegram (solo dopo il "si'" di Andrea).
 */
export async function inviaRispostaCliente(conversationId: number, text: string): Promise<{ sent: boolean; canale: string; nome: string }> {
  const convo = await getCsConversationById(conversationId);
  if (!convo) return { sent: false, canale: "", nome: "" };
  const nome = convo.customerName || convo.customerHandle || "cliente";
  if (convo.channel === "email") {
    await recordCsReply({ conversationId, text, sender: "human", handledBy: "human", reason: EMAIL_DA_INVIARE });
    return { sent: true, canale: "email", nome };
  }
  let sent = false;
  if (convo.channel === "chat") {
    sent = true;
  } else {
    const sendUrl = process.env.CS_SEND_URL || "https://primary-production-19a9c.up.railway.app/webhook/cs-send-db";
    try {
      const r = await fetch(sendUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-care-secret": process.env.CARE_WEBHOOK_SECRET ?? "" },
        body: JSON.stringify({ channel: convo.channel, to: convo.customerHandle, text }),
      });
      sent = r.ok;
    } catch {
      sent = false;
    }
  }
  await recordCsReply({ conversationId, text, sender: "human", handledBy: "human" });
  return { sent, canale: convo.channel, nome };
}
