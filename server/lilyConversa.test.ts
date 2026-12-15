import { describe, expect, it, vi } from "vitest";
vi.mock("./db", () => ({ getCsConversationsForUser: async () => [], getCsMessagesForConversation: async () => [] }));
import { pezziTelegram, aggiungiAStorico, segretoWebhook, riassuntoSenzaAi } from "./lilyConversa";

describe("lilyConversa", () => {
  it("divide i messaggi lunghi per Telegram", () => {
    const p = pezziTelegram(("riga\n").repeat(2000), 4000);
    expect(p.length).toBeGreaterThan(1);
    expect(p.every((x) => x.length <= 4000)).toBe(true);
  });
  it("storico corto", () => {
    let s: { da: "andrea" | "lily"; testo: string }[] = [];
    for (let i = 0; i < 30; i++) s = aggiungiAStorico(s, { da: "andrea", testo: String(i) });
    expect(s.length).toBe(16);
    expect(s[15].testo).toBe("29");
  });
  it("segreto del webhook stabile e diverso dal segreto care", () => {
    expect(segretoWebhook("abc")).toBe(segretoWebhook("abc"));
    expect(segretoWebhook("abc")).not.toContain("abc");
  });
  it("riserva senza AI: elenca chi aspetta", () => {
    const base = { conversazione: 55, canale: "📧 Email", stato: "aperta", nonLetta: true, ultimi: [], quando: "04/12 12:41", link: "/care?c=55" };
    const t = riassuntoSenzaAi([{ ...base, cliente: "Rayvano", aspettaRisposta: true, ultimoMessaggio: "I want option 2" }]);
    expect(t).toContain("Rayvano");
    expect(t).toContain("/care?c=55");
    expect(riassuntoSenzaAi([])).toContain("Nessun cliente");
  });
});

describe("risposta ai clienti da Telegram", () => {
  it("estrae la proposta e pulisce il testo", async () => {
    const { estraiProposta } = await import("./lilyConversa");
    const r = estraiProposta("Andrea, ecco la bozza:\n[[INVIA c=74]]\nHi Amelia,\nYes!\nAndrew\n[[/INVIA]]");
    expect(r.proposta).toEqual({ conversazione: 74, testo: "Hi Amelia,\nYes!\nAndrew" });
    expect(r.pulito).not.toContain("[[");
  });
  it("conferma solo con un si' chiaro", async () => {
    const { CONFERMA } = await import("./lilyConversa");
    for (const t of ["sì", "Si.", "ok", "invia", "mandala pure", "Sì!", "vai"]) expect(CONFERMA.test(t)).toBe(true);
    for (const t of ["si ma cambia la firma", "no", "ok ma prima dimmi una cosa", "sicuro?"]) expect(CONFERMA.test(t)).toBe(false);
  });
});
