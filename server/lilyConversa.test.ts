import { describe, expect, it, vi } from "vitest";
vi.mock("./db", () => ({ getCsConversationsForUser: async () => [], getCsMessagesForConversation: async () => [] }));
import { pezziTelegram, aggiungiAStorico, segretoWebhook } from "./lilyConversa";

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
});
