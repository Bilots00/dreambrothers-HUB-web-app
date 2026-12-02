/**
 * Stato di un ordine per Lily in live chat.
 *
 * Solo dati che non identificano nessuno: niente nome, email, indirizzo, niente
 * numero di tracking. I numeri d'ordine sono in sequenza, quindi chiunque puo'
 * scriverne uno a caso in chat: deve poter sapere al massimo "pagato, spedito il
 * 18/11, in transito con ParcelsApp". (Il piano Shopify Base blocca comunque i
 * dati del cliente: vedi eMuroPII in shopifyChargebacks.ts.)
 */

const API_VERSION = process.env.SHOPIFY_API_VERSION || "2026-04";

export type OrdineShopify = {
  name: string;
  createdAt: string;
  cancelledAt: string | null;
  displayFinancialStatus: string | null;
  displayFulfillmentStatus: string | null;
  fulfillments: {
    createdAt: string;
    displayStatus: string | null;
    estimatedDeliveryAt: string | null;
    deliveredAt: string | null;
    trackingInfo: { company: string | null }[];
  }[];
};

/** "#1264", "1264", "ordine 1264" -> "1264" (3-6 cifre), altrimenti null. */
export function numeroOrdine(v: unknown): string | null {
  const m = String(v ?? "").match(/#?\s*(\d{3,6})\b/);
  return m ? m[1] : null;
}

const giorno = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString("it-IT", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "Europe/Rome" }) : null;

/** Il riassunto che finisce nel prompt di Lily (in italiano: Lily risponde poi nella lingua del cliente). */
export function riassuntoOrdine(o: OrdineShopify | null, numero: string): string {
  if (!o) return `Ordine #${numero}: NON TROVATO nel negozio (forse il numero e' sbagliato: chiedi di ricontrollarlo, oppure l'email usata).`;
  const righe = [`Ordine ${o.name}: creato il ${giorno(o.createdAt)}.`];
  if (o.cancelledAt) righe.push(`ANNULLATO il ${giorno(o.cancelledAt)}.`);
  if (o.displayFinancialStatus) righe.push(`Pagamento: ${o.displayFinancialStatus}.`);
  if (o.displayFulfillmentStatus) righe.push(`Evasione: ${o.displayFulfillmentStatus}.`);
  o.fulfillments.slice(0, 3).forEach((f, i) => {
    const corriere = f.trackingInfo?.[0]?.company;
    const pezzi = [`Spedizione ${i + 1}: partita il ${giorno(f.createdAt)}`];
    if (f.displayStatus) pezzi.push(`stato ${f.displayStatus}`);
    if (corriere) pezzi.push(`corriere ${corriere}`);
    if (f.deliveredAt) pezzi.push(`CONSEGNATA il ${giorno(f.deliveredAt)}`);
    else if (f.estimatedDeliveryAt) pezzi.push(`consegna stimata ${giorno(f.estimatedDeliveryAt)}`);
    righe.push(pezzi.join(", ") + ".");
  });
  if (!o.fulfillments.length && !o.cancelledAt) righe.push("Non ancora spedito (in produzione o in controllo qualita').");
  return righe.join(" ");
}

export async function statoOrdine(numero: string): Promise<string> {
  const shop = process.env.SHOPIFY_SHOP;
  const token = process.env.SHOPIFY_ADMIN_TOKEN;
  if (!shop || !token) return `Ordine #${numero}: non posso controllarlo ora (negozio non collegato).`;
  const query = `query($q: String!) { orders(first: 1, query: $q) { nodes { name createdAt cancelledAt displayFinancialStatus displayFulfillmentStatus fulfillments(first: 5) { createdAt displayStatus estimatedDeliveryAt deliveredAt trackingInfo(first: 1) { company } } } } }`;
  const r = await fetch(`https://${shop}/admin/api/${API_VERSION}/graphql.json`, {
    method: "POST",
    headers: { "X-Shopify-Access-Token": token, "Content-Type": "application/json" },
    body: JSON.stringify({ query, variables: { q: `name:#${numero}` } }),
  });
  const j = (await r.json()) as { data?: { orders?: { nodes?: OrdineShopify[] } }; errors?: unknown };
  if (j.errors) return `Ordine #${numero}: non riesco a controllarlo ora.`;
  const o = j.data?.orders?.nodes?.[0] ?? null;
  // La ricerca di Shopify e' per prefisso: #126 troverebbe #1264. Si accetta solo il numero esatto.
  return riassuntoOrdine(o && o.name === `#${numero}` ? o : null, numero);
}
