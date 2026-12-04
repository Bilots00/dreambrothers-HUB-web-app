/**
 * Ricerche fatte sul sito: DUE barre diverse, DUE destinatari diversi.
 *
 * Fino al 04/12/2026 ogni ricerca diventava un messaggio sul bot di Lily, e il
 * tema la mandava a ogni lettera: "Dr", "Dre", "poster", "poster"... centinaia
 * di notifiche, e i messaggi veri dei clienti ci affogavano dentro.
 *
 *  - Barra del CENTRO ASSISTENZA (/pages/help-center, faq, contatti, resi...):
 *    il cliente sta cercando aiuto -> avviso a Lily (customer care).
 *  - Barra PRODOTTI (predictive search drawer, /search, home, collezioni):
 *    e' interesse commerciale -> bot del sito (Wishlist Notifier), mai Lily.
 *
 * E in entrambi i casi: UNA notifica per visitatore, quando ha smesso di
 * scrivere, con le query finali (le lettere intermedie si fondono).
 */

export type TipoRicerca = "assistenza" | "prodotti";

const PAGINE_ASSISTENZA =
  /\/pages\/[^?#]*(help|faq|support|contact|contatt|assistenza|customer|care|track|traccia|spedizion|shipping|return|resi|reso|refund|rimbors|order-status)/i;

/** Da quale barra arriva la ricerca. Il tema puo' dirlo (source: "help"), altrimenti decide la pagina. */
export function tipoRicerca(body: unknown): TipoRicerca {
  const b = (body ?? {}) as Record<string, unknown>;
  const fonte = String(b.source ?? b.fonte ?? "").toLowerCase();
  if (/help|assist|support|care|faq/.test(fonte)) return "assistenza";
  if (/product|prodott|drawer|predictive|catalog/.test(fonte)) return "prodotti";
  const pagina = String(b.page ?? "");
  return PAGINE_ASSISTENZA.test(pagina) ? "assistenza" : "prodotti";
}

function escapeHtml(s: string): string {
  return String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/**
 * Aggiunge una query alla lista di quel visitatore. Se la nuova continua (o
 * accorcia) l'ultima, e' la stessa ricerca mentre la scrive: la sostituisce.
 */
export function unisciQuery(lista: string[], nuova: string): string[] {
  const n = nuova.trim();
  if (!n) return lista;
  const ultima = lista[lista.length - 1];
  if (ultima !== undefined) {
    const a = ultima.toLowerCase();
    const b = n.toLowerCase();
    if (a === b || b.startsWith(a) || a.startsWith(b)) return [...lista.slice(0, -1), n];
  }
  return [...lista.filter((x) => x.toLowerCase() !== n.toLowerCase()), n].slice(-10);
}

export function messaggioRicerche(tipo: TipoRicerca, query: string[], pagina: string): string {
  const titolo = tipo === "assistenza"
    ? "🆘 <b>Un cliente cerca aiuto nel Centro assistenza</b>"
    : "🔍 <b>Ricerca prodotti sul sito</b>";
  const righe = [titolo, ""];
  for (const q of query) righe.push(`🔑 <i>${escapeHtml(q)}</i>`);
  if (pagina) righe.push("", `📄 ${escapeHtml(pagina.slice(0, 300))}`);
  if (tipo === "assistenza") righe.push("", "👉 Se non trova la risposta, potrebbe scriverti a breve.");
  return righe.join("\n");
}

type InSospeso = { tipo: TipoRicerca; query: string[]; pagina: string; primaVolta: number; timer: ReturnType<typeof setTimeout> | null };

/**
 * Tiene le ricerche di ogni visitatore finche' non smette di scrivere, poi
 * chiama `invia` UNA volta. `silenzioMs` = quanto aspettare dopo l'ultima
 * lettera; `massimoMs` = oltre questo parte comunque (chi cerca per 10 minuti).
 */
export class RaccoltaRicerche {
  private aperte = new Map<string, InSospeso>();
  constructor(
    private invia: (tipo: TipoRicerca, query: string[], pagina: string) => void,
    private silenzioMs: Record<TipoRicerca, number> = { assistenza: 20_000, prodotti: 60_000 },
    private massimoMs = 5 * 60_000,
  ) {}

  aggiungi(visitatore: string, tipo: TipoRicerca, q: string, pagina: string, adesso = Date.now()): void {
    const chiave = `${tipo}|${visitatore}`;
    const s = this.aperte.get(chiave) ?? { tipo, query: [], pagina, primaVolta: adesso, timer: null };
    s.query = unisciQuery(s.query, q);
    if (pagina) s.pagina = pagina;
    if (s.timer) clearTimeout(s.timer);
    const attesa = Math.max(0, Math.min(this.silenzioMs[tipo], s.primaVolta + this.massimoMs - adesso));
    s.timer = setTimeout(() => this.chiudi(chiave), attesa);
    (s.timer as { unref?: () => void }).unref?.();
    this.aperte.set(chiave, s);
    if (this.aperte.size > 5000) this.svuotaTutto();
  }

  private chiudi(chiave: string): void {
    const s = this.aperte.get(chiave);
    this.aperte.delete(chiave);
    if (!s || !s.query.length) return;
    try {
      this.invia(s.tipo, s.query, s.pagina);
    } catch (err) {
      console.warn("[ricerche] invio fallito:", err);
    }
  }

  svuotaTutto(): void {
    for (const chiave of Array.from(this.aperte.keys())) {
      const s = this.aperte.get(chiave);
      if (s?.timer) clearTimeout(s.timer);
      this.chiudi(chiave);
    }
  }

  get inAttesa(): number {
    return this.aperte.size;
  }
}
