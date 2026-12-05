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
