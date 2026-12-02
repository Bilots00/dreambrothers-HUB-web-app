/**
 * Live chat del sito (il widget che sostituisce Tidio).
 *
 * Perche' esiste: Tidio non ha mai mandato una notifica. Se Andrea non aveva l'app
 * Tidio aperta, chi scriveva in chat parlava al vuoto, e una chat promessa che non
 * risponde e' peggio di nessuna chat ("sembriamo fantasmi, il cliente non si fida e
 * non compra"). Il widget nostro scrive nella stessa Inbox di email e WhatsApp e
 * passa dalla stessa notifica Telegram + telefono.
 *
 * Questo modulo e' volutamente PURO (niente rete, niente database): le regole che
 * decidono chi puo' chiamare, quanto spesso e cosa vede il cliente si provano una
 * per una in liveChat.test.ts.
 */

/* ------------------------------------------------------------------ */
/* Chi puo' chiamare (CORS)                                            */
/* ------------------------------------------------------------------ */

const ORIGINI_FISSE = new Set([
  "https://dream-brothers.it",
  "https://www.dream-brothers.it",
  "https://dream-brothers.com",
  "https://www.dream-brothers.com",
]);

/**
 * Le anteprime dei temi non pubblicati girano su <negozio>.myshopify.com (e su
 * <id>.shopifypreview.com quando si condivide il link di anteprima): servono per
 * provare la chat su una copia del tema prima di toccare quello live.
 */
const ANTEPRIME = /^https:\/\/[a-z0-9-]+\.(myshopify\.com|shopifypreview\.com)$/i;

/** In sviluppo la pagina demo gira su localhost. */
const LOCALE = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i;

export function origineAmmessa(origin: string | undefined | null, opts: { sviluppo?: boolean } = {}): boolean {
  if (!origin) return false;
  const o = origin.trim().replace(/\/+$/, "");
  if (ORIGINI_FISSE.has(o.toLowerCase())) return true;
  if (ANTEPRIME.test(o)) return true;
  if (opts.sviluppo && LOCALE.test(o)) return true;
  return false;
}

/* ------------------------------------------------------------------ */
/* Validazione                                                          */
/* ------------------------------------------------------------------ */

/** Il visitorId e' un UUID generato dal widget e tenuto in localStorage. */
export function visitorIdValido(v: unknown): v is string {
  return typeof v === "string" && /^[A-Za-z0-9-]{16,64}$/.test(v);
}

export const TESTO_MAX = 2000;

export function pulisciTesto(v: unknown): string | null {
  if (typeof v !== "string") return null;
  // Niente caratteri di controllo (tranne a capo e tab): arrivano da copia-incolla
  // strani e rompono la notifica Telegram in HTML.
  const t = v.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").trim();
  if (t.length < 1 || t.length > TESTO_MAX) return null;
  return t;
}

export function emailValida(v: unknown): v is string {
  return typeof v === "string" && v.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v.trim());
}

/** Campo opzionale corto (nome, pagina): tagliato, mai rifiutato. */
export function campoCorto(v: unknown, max: number): string | null {
  if (typeof v !== "string") return null;
  const t = v.replace(/[\u0000-\u001F\u007F]/g, " ").trim();
  return t ? t.slice(0, max) : null;
}

/* ------------------------------------------------------------------ */
/* Limite di messaggi                                                   */
/* ------------------------------------------------------------------ */

/**
 * Finestra scorrevole in memoria. Basta cosi': c'e' un solo processo su Railway e,
 * se riparte, il peggio che succede e' che uno spammer ricomincia da zero.
 */
export class LimiteMessaggi {
  private colpi = new Map<string, number[]>();

  constructor(
    private readonly massimo: number,
    private readonly finestraMs: number,
  ) {}

  /** true = il messaggio passa (e viene contato). */
  consenti(chiave: string, adesso: number = Date.now()): boolean {
    const da = adesso - this.finestraMs;
    const lista = (this.colpi.get(chiave) ?? []).filter((t) => t > da);
    if (lista.length >= this.massimo) {
      this.colpi.set(chiave, lista);
      return false;
    }
    lista.push(adesso);
    this.colpi.set(chiave, lista);
    // Pulizia occasionale: senza, la mappa crescerebbe per sempre.
    if (this.colpi.size > 5000) this.pulisci(adesso);
    return true;
  }

  pulisci(adesso: number = Date.now()): void {
    const da = adesso - this.finestraMs;
    for (const [k, v] of Array.from(this.colpi.entries())) {
      const vivi = v.filter((t) => t > da);
      if (vivi.length) this.colpi.set(k, vivi);
      else this.colpi.delete(k);
    }
  }
}

/* ------------------------------------------------------------------ */
/* Cosa vede il cliente                                                 */
/* ------------------------------------------------------------------ */

export type MessaggioDb = {
  id: number;
  direction: "in" | "out";
  sender: "customer" | "ai" | "human";
  text: string;
  createdAt: Date | string | null;
};

export type MessaggioWidget = {
  id: number;
  da: "cliente" | "operatore";
  testo: string;
  quando: string | null;
};

/**
 * I messaggi di QUESTO visitatore che il widget puo' mostrare: i suoi e le risposte
 * scritte da una persona. Le bozze dell'AI (sender "ai") restano nella Inbox in
 * attesa che Andrea le approvi: mostrarle al cliente vorrebbe dire mandare una
 * risposta che nessuno ha letto.
 */
export function messaggiPerIlWidget(righe: MessaggioDb[], dopoId = 0): MessaggioWidget[] {
  return righe
    .filter((m) => m.id > dopoId)
    .filter((m) => (m.direction === "in" && m.sender === "customer") || (m.direction === "out" && m.sender === "human"))
    .map((m) => ({
      id: m.id,
      da: m.direction === "in" ? "cliente" : "operatore",
      testo: m.text,
      quando: m.createdAt ? new Date(m.createdAt).toISOString() : null,
    }));
}

/** La conversazione di un visitatore nella Inbox. */
export function handleVisitatore(visitorId: string): string {
  return `chat:${visitorId}`;
}

/** Il nome con cui compare nella Inbox finche' non lascia nome o email. */
export function nomeVisitatore(p: { nome?: string | null; email?: string | null; visitorId: string }): string {
  return p.nome || p.email || `Visitatore chat ${p.visitorId.replace(/-/g, "").slice(0, 6)}`;
}
