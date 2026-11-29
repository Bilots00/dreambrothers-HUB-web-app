/**
 * Notifiche sul telefono (Web Push della PWA "DB Hub").
 *
 * Telegram non basta: e' un'app sola, e se la notifica si perde fra le altre
 * chat il cliente aspetta (la mail di Rayvano dell'08/11 sull'ordine #1265 non
 * l'ha vista nessuno). Qui la web app installata sul telefono suona da sola,
 * come un'app vera, ogni volta che entra un messaggio di un cliente.
 *
 * Niente variabili da configurare su Railway: le chiavi VAPID si generano da
 * sole al primo uso e restano salvate nelle impostazioni del proprietario.
 * Gli iscritti (uno per telefono/browser) stanno nella stessa tabella, e chi
 * risponde 404/410 (app disinstallata, permesso revocato) viene tolto da solo.
 */
import webpush from "web-push";
import { getAllUserSettings, upsertUserSetting } from "./db";

const OWNER_USER_ID = 1;
const K_PUBBLICA = "push_vapid_public";
const K_PRIVATA = "push_vapid_private";
const K_ISCRITTI = "push_subscriptions";
const CONTATTO = "mailto:info@dreambrothers.it";

export type Iscrizione = {
  endpoint: string;
  keys: { p256dh: string; auth: string };
  /** Solo per riconoscerla nell'elenco: "Android Chrome", ecc. */
  etichetta?: string;
};

let chiaviInMemoria: { pubblica: string; privata: string } | null = null;

async function chiavi(): Promise<{ pubblica: string; privata: string }> {
  if (chiaviInMemoria) return chiaviInMemoria;
  const envPub = process.env.VAPID_PUBLIC_KEY;
  const envPriv = process.env.VAPID_PRIVATE_KEY;
  if (envPub && envPriv) {
    chiaviInMemoria = { pubblica: envPub, privata: envPriv };
    return chiaviInMemoria;
  }
  const s = await getAllUserSettings(OWNER_USER_ID);
  if (s[K_PUBBLICA] && s[K_PRIVATA]) {
    chiaviInMemoria = { pubblica: s[K_PUBBLICA], privata: s[K_PRIVATA] };
    return chiaviInMemoria;
  }
  const nuove = webpush.generateVAPIDKeys();
  await upsertUserSetting(OWNER_USER_ID, K_PUBBLICA, nuove.publicKey);
  await upsertUserSetting(OWNER_USER_ID, K_PRIVATA, nuove.privateKey);
  chiaviInMemoria = { pubblica: nuove.publicKey, privata: nuove.privateKey };
  return chiaviInMemoria;
}

export async function chiavePubblica(): Promise<string> {
  return (await chiavi()).pubblica;
}

export function leggiIscritti(raw: string | undefined): Iscrizione[] {
  if (!raw) return [];
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? v.filter((x) => x && typeof x.endpoint === "string" && x.keys?.p256dh && x.keys?.auth) : [];
  } catch {
    return [];
  }
}

async function iscritti(): Promise<Iscrizione[]> {
  const s = await getAllUserSettings(OWNER_USER_ID);
  return leggiIscritti(s[K_ISCRITTI]);
}

async function salvaIscritti(lista: Iscrizione[]): Promise<void> {
  await upsertUserSetting(OWNER_USER_ID, K_ISCRITTI, JSON.stringify(lista));
}

/** Aggiunge (o aggiorna) un telefono. Stesso endpoint = stesso telefono, niente doppioni. */
export function unisci(lista: Iscrizione[], nuova: Iscrizione): Iscrizione[] {
  return [...lista.filter((x) => x.endpoint !== nuova.endpoint), nuova];
}

export async function iscrivi(nuova: Iscrizione): Promise<number> {
  const lista = unisci(await iscritti(), nuova);
  await salvaIscritti(lista);
  return lista.length;
}

export async function quantiIscritti(): Promise<number> {
  return (await iscritti()).length;
}

/**
 * Manda la notifica a tutti i telefoni iscritti. Non lancia mai: una notifica
 * fallita non deve far fallire l'ingest di un messaggio cliente.
 */
export async function avvisaSulTelefono(p: { titolo: string; testo: string; url?: string; tag?: string }): Promise<{ inviate: number; tolte: number }> {
  try {
    const lista = await iscritti();
    if (!lista.length) return { inviate: 0, tolte: 0 };
    const { pubblica, privata } = await chiavi();
    webpush.setVapidDetails(CONTATTO, pubblica, privata);
    const payload = JSON.stringify({
      title: p.titolo,
      body: p.testo.slice(0, 300),
      url: p.url ?? "/care",
      tag: p.tag,
    });
    let inviate = 0;
    const morte: string[] = [];
    await Promise.all(
      lista.map(async (sub) => {
        try {
          await webpush.sendNotification(sub, payload, { TTL: 24 * 3600, urgency: "high" });
          inviate += 1;
        } catch (err) {
          const code = (err as { statusCode?: number }).statusCode;
          if (code === 404 || code === 410) morte.push(sub.endpoint);
          else console.warn("[push] invio fallito:", code ?? err);
        }
      }),
    );
    if (morte.length) await salvaIscritti(lista.filter((x) => !morte.includes(x.endpoint)));
    return { inviate, tolte: morte.length };
  } catch (err) {
    console.warn("[push] avviso non partito:", err);
    return { inviate: 0, tolte: 0 };
  }
}
