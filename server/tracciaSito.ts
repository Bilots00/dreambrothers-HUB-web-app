/**
 * Avvisi dal sito verso Telegram (ricerche e quiz Art Finder).
 *
 * Fino al 02/12/2026 il tema li mandava DAL BROWSER chiamando direttamente
 * api.telegram.org, con il token del bot scritto in chiaro nell'HTML di ogni
 * pagina: chiunque apriva il sorgente poteva usare il bot. Ora il browser chiama
 * la web app e il token sta solo nelle variabili di Railway.
 *
 * Qui solo regole pure (validazione e testo del messaggio), provate in
 * tracciaSito.test.ts. Le rotte sono in _core/chatRoutes.ts.
 */

function escapeHtml(s: string): string {
  return String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function corto(v: unknown, max: number): string {
  if (typeof v !== "string") return "";
  return v.replace(/[\u0000-\u001F\u007F]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}

/** La ricerca fatta sul sito, o null se non vale un avviso (vuota, una lettera). */
export function messaggioRicerca(body: unknown): string | null {
  const b = (body ?? {}) as Record<string, unknown>;
  const q = corto(b.q, 200);
  if (q.length < 2) return null;
  const pagina = corto(b.page, 300);
  const righe = ["🔍 <b>Nuova ricerca (sito)</b>", "", `🔑 Query: <i>${escapeHtml(q)}</i>`];
  if (pagina) righe.push(`📄 ${escapeHtml(pagina)}`);
  return righe.join("\n");
}

/** Il riepilogo del quiz Art Finder completato, o null se manca tutto. */
export function messaggioArtFinder(body: unknown): string | null {
  const b = (body ?? {}) as Record<string, unknown>;
  const motivo = corto(b.reason, 80) || "-";
  const nome = corto(b.name, 120) || "-";
  const email = corto(b.email, 254) || "-";
  const pagina = corto(b.page, 300);
  const risposte = Array.isArray(b.answers) ? b.answers.slice(0, 12) : [];
  const tags = Array.isArray(b.tags) ? b.tags.slice(0, 30).map((t) => corto(t, 60)).filter(Boolean) : [];
  const righeRisposte = risposte
    .map((r, i) => {
      const x = (r ?? {}) as Record<string, unknown>;
      const titolo = corto(x.q, 120) || `Domanda ${i + 1}`;
      const valore = Array.isArray(x.a) ? x.a.slice(0, 10).map((v) => corto(v, 80)).filter(Boolean).join(", ") : corto(x.a, 300);
      return `${i + 1}) ${escapeHtml(titolo)}: ${escapeHtml(valore || "-")}`;
    });
  if (nome === "-" && email === "-" && !righeRisposte.length) return null;
  const righe = [
    "⭐️ <b>Art Finder Quiz completato</b>",
    "",
    `✅ Flow: ${escapeHtml(motivo)}`,
    `👤 Nome: ${escapeHtml(nome)}`,
    `📧 Email: ${escapeHtml(email)}`,
  ];
  if (pagina) righe.push(`🔗 ${escapeHtml(pagina)}`);
  if (righeRisposte.length) righe.push("", ...righeRisposte);
  if (tags.length) righe.push("", `🏷️ Tag: ${escapeHtml(tags.join(", "))}`);
  return righe.join("\n").slice(0, 3800); // Telegram taglia a 4096 caratteri
}
