import { describe, expect, it, vi } from "vitest";

// Il modulo delle rotte importa db/webPush/Telegram: qui servono solo le regole,
// quindi le dipendenze con la rete vengono sostituite da finti.
vi.mock("./db", () => ({}));
vi.mock("./webPush", () => ({ avvisaSulTelefono: vi.fn() }));
vi.mock("./shopifyChargebacks", () => ({ avvisaSuTelegram: vi.fn(async () => true) }));

import {
  origineAmmessa,
  visitorIdValido,
  pulisciTesto,
  emailValida,
  LimiteMessaggi,
  messaggiPerIlWidget,
  sceltaNome,
  nomePersona,
  nomeDaEmail,
  nomeNoto,
  etichettaCliente,
  type MessaggioDb,
} from "./liveChat";
import { corsLiveChat } from "./_core/chatRoutes";
import { classifica, testoNotifica } from "./careClienti";

describe("origineAmmessa (CORS)", () => {
  it("lascia passare i domini del negozio", () => {
    for (const o of [
      "https://dream-brothers.it",
      "https://www.dream-brothers.it",
      "https://dream-brothers.com",
      "https://www.dream-brothers.com",
    ]) {
      expect(origineAmmessa(o)).toBe(true);
    }
  });

  it("lascia passare le anteprime dei temi non pubblicati", () => {
    expect(origineAmmessa("https://dream-brothers-it.myshopify.com")).toBe(true);
    expect(origineAmmessa("https://abc123xyz.shopifypreview.com")).toBe(true);
  });

  it("blocca chiunque altro, anche i domini che ci somigliano", () => {
    expect(origineAmmessa("https://evil.com")).toBe(false);
    expect(origineAmmessa("https://dream-brothers.it.evil.com")).toBe(false);
    expect(origineAmmessa("https://evil-dream-brothers.it")).toBe(false);
    expect(origineAmmessa("http://dream-brothers.it")).toBe(false); // niente http in chiaro
    expect(origineAmmessa("https://myshopify.com.evil.com")).toBe(false);
    expect(origineAmmessa("https://dream-brothers-it.myshopify.com.evil.com")).toBe(false);
    expect(origineAmmessa(undefined)).toBe(false);
  });

  it("localhost solo in sviluppo", () => {
    expect(origineAmmessa("http://localhost:3000")).toBe(false);
    expect(origineAmmessa("http://localhost:3000", { sviluppo: true })).toBe(true);
  });
});

describe("corsLiveChat (middleware)", () => {
  const finto = (method: string, origin?: string) => {
    const headers: Record<string, string> = {};
    const res = {
      statusCode: 200,
      body: undefined as unknown,
      setHeader: (k: string, v: string) => { headers[k] = v; },
      status(c: number) { this.statusCode = c; return this; },
      json(b: unknown) { this.body = b; return this; },
      end() { return this; },
    };
    const req = { method, headers: origin ? { origin } : {} };
    const next = vi.fn();
    return { req, res, next, headers };
  };

  it("risponde al preflight del nostro sito con le intestazioni giuste", () => {
    const t = finto("OPTIONS", "https://www.dream-brothers.it");
    corsLiveChat(t.req as never, t.res as never, t.next);
    expect(t.res.statusCode).toBe(204);
    expect(t.headers["Access-Control-Allow-Origin"]).toBe("https://www.dream-brothers.it");
    expect(t.next).not.toHaveBeenCalled();
  });

  it("rifiuta un sito estraneo senza toccare il database", () => {
    const t = finto("POST", "https://evil.com");
    corsLiveChat(t.req as never, t.res as never, t.next);
    expect(t.res.statusCode).toBe(403);
    expect(t.headers["Access-Control-Allow-Origin"]).toBeUndefined();
    expect(t.next).not.toHaveBeenCalled();
  });

  it("fa passare la richiesta vera del nostro sito", () => {
    const t = finto("POST", "https://dream-brothers.it");
    corsLiveChat(t.req as never, t.res as never, t.next);
    expect(t.next).toHaveBeenCalledOnce();
  });
});

describe("validazione", () => {
  it("visitorId: UUID si, robe corte o con caratteri strani no", () => {
    expect(visitorIdValido("3f1c2a9e-4b7d-4e2a-9c1f-0a1b2c3d4e5f")).toBe(true);
    expect(visitorIdValido("corto")).toBe(false);
    expect(visitorIdValido("chat:../../etc/passwd-aaaaaaaa")).toBe(false);
    expect(visitorIdValido(12345678901234567)).toBe(false);
  });

  it("testo: tra 1 e 2000 caratteri, senza caratteri di controllo", () => {
    expect(pulisciTesto("  ciao  ")).toBe("ciao");
    expect(pulisciTesto("   ")).toBeNull();
    expect(pulisciTesto("a".repeat(2001))).toBeNull();
    expect(pulisciTesto("a".repeat(2000))).toHaveLength(2000);
    expect(pulisciTesto("ok\u0007")).toBe("ok");
    expect(pulisciTesto("riga 1\nriga 2")).toBe("riga 1\nriga 2");
  });

  it("email", () => {
    expect(emailValida("mario.rossi@gmail.com")).toBe(true);
    expect(emailValida("mario@")).toBe(false);
    expect(emailValida("non è una mail")).toBe(false);
  });
});

describe("LimiteMessaggi", () => {
  it("ferma il ventunesimo messaggio in 10 minuti e riapre dopo", () => {
    const l = new LimiteMessaggi(20, 10 * 60_000);
    const t0 = 1_000_000;
    for (let i = 0; i < 20; i++) expect(l.consenti("v|ip", t0 + i)).toBe(true);
    expect(l.consenti("v|ip", t0 + 100)).toBe(false);
    // Un altro visitatore non paga per il primo.
    expect(l.consenti("altro|ip", t0 + 100)).toBe(true);
    // Passata la finestra si riparte.
    expect(l.consenti("v|ip", t0 + 10 * 60_000 + 50)).toBe(true);
  });
});

describe("messaggiPerIlWidget", () => {
  const righe: MessaggioDb[] = [
    { id: 1, direction: "in", sender: "customer", text: "Dov'e' il mio ordine #1264?", createdAt: new Date("2026-12-02T10:00:00Z") },
    { id: 2, direction: "out", sender: "ai", text: "BOZZA di Lily non ancora approvata", createdAt: new Date("2026-12-02T10:00:30Z") },
    { id: 3, direction: "out", sender: "human", text: "Ciao! E' partito ieri, ecco il tracking.", createdAt: new Date("2026-12-02T10:02:00Z") },
  ];

  it("non mostra MAI al cliente le bozze dell'AI", () => {
    const m = messaggiPerIlWidget(righe);
    expect(m.map((x) => x.id)).toEqual([1, 3]);
    expect(m.some((x) => x.testo.includes("BOZZA"))).toBe(false);
  });

  it("restituisce solo i messaggi dopo l'ultimo gia' visto", () => {
    expect(messaggiPerIlWidget(righe, 1).map((x) => x.id)).toEqual([3]);
    expect(messaggiPerIlWidget(righe, 3)).toEqual([]);
  });

  it("dice chi ha scritto", () => {
    const m = messaggiPerIlWidget(righe);
    expect(m[0].da).toBe("cliente");
    expect(m[1].da).toBe("operatore");
  });
});

describe("nome del cliente", () => {
  const v = "abcdef12-3456-7890-abcd-ef1234567890";
  it("accetta solo nomi di persona plausibili", () => {
    expect(nomePersona("mario")).toBe("Mario");
    expect(nomePersona("  ANNA maria ")).toBe("Anna Maria");
    expect(nomePersona("Zoë D'Angelo")).toBe("Zoë D'Angelo");
    expect(nomePersona("m@x.it")).toBeNull();
    expect(nomePersona("1264")).toBeNull();
    expect(nomePersona("http://spam.com")).toBeNull();
    expect(nomePersona("a")).toBeNull();
    expect(nomePersona(42)).toBeNull();
  });
  it("dall'email ricava il nome solo se evidente", () => {
    expect(nomeDaEmail("mario.rossi@gmail.com")).toBe("Mario");
    expect(nomeDaEmail("giulia_bianchi92@libero.it")).toBe("Giulia");
    expect(nomeDaEmail("rossi@gmail.com")).toBeNull();
    expect(nomeDaEmail("xx123.ab@gmail.com")).toBeNull();
    expect(nomeDaEmail("info.shop@negozio.it")).toBeNull();
  });
  it("il nome detto vince, quello noto non si perde, poi email e segnaposto", () => {
    expect(sceltaNome({ nuovo: "Melanie", email: "m@x.it", visitorId: v })).toBe("Melanie");
    expect(sceltaNome({ attuale: "Melanie", email: "m@x.it", visitorId: v })).toBe("Melanie");
    expect(sceltaNome({ attuale: "Melanie", visitorId: v })).toBe("Melanie");
    expect(sceltaNome({ attuale: "Visitatore senza nome (abcd)", email: "mario.rossi@x.it", visitorId: v })).toBe("Mario");
    expect(sceltaNome({ email: "m@x.it", visitorId: v })).toBe("m@x.it");
    expect(sceltaNome({ attuale: "m@x.it", visitorId: v })).toBe("m@x.it");
    expect(sceltaNome({ visitorId: v })).toBe("Visitatore senza nome (abcd)");
    expect(sceltaNome({ attuale: "Visitatore chat abcdef", visitorId: v })).toBe("Visitatore senza nome (abcd)");
  });
  it("su Telegram il cliente non e' mai un numero", () => {
    expect(nomeNoto("Visitatore chat 344334")).toBeNull();
    expect(etichettaCliente("Visitatore chat 344334")).toBe("Nuovo visitatore (non ha ancora detto il nome)");
    expect(etichettaCliente("Visitatore chat 344334")).not.toMatch(/\d/);
    expect(etichettaCliente("m@x.it")).toBe("m@x.it (non ha ancora detto il nome)");
    expect(etichettaCliente("Melanie")).toBe("Melanie");
  });
});

describe("classificatore e notifica per la live chat", () => {
  it("un messaggio in live chat notifica sempre, anche se sembra una newsletter", () => {
    const v = classifica({ channel: "chat", handle: "chat:abc", testo: "unsubscribe" });
    expect(v.cliente).toBe(true);
  });

  it("la notifica dice Live chat", () => {
    const t = testoNotifica({ channel: "chat", handle: "chat:abc", nome: "Visitatore chat abc", testo: "Ordine #1264?" });
    expect(t).toContain("<b>Live chat</b>");
    expect(t).toContain("#1264");
  });

  it("non allarga i canali umani per sbaglio (chatbot@ via email resta email)", () => {
    const v = classifica({ channel: "chatbot", handle: "noreply@x.com", testo: "ciao" });
    expect(v.cliente).toBe(false);
  });
});

describe("Lily risponde da sola in live chat", () => {
  it("il cliente vede le risposte che Lily ha MANDATO, mai le bozze", async () => {
    const { MOTIVO_INVIATA_CHAT } = await import("./liveChat");
    const righe: MessaggioDb[] = [
      { id: 10, direction: "in", sender: "customer", text: "Dov'e' il mio quadro?", createdAt: null },
      { id: 11, direction: "out", sender: "ai", text: "Risposta di Lily gia' inviata", createdAt: null, reason: MOTIVO_INVIATA_CHAT },
      { id: 12, direction: "out", sender: "ai", text: "[BOZZA DA RIVEDERE, NON INVIATA] rimborso?", createdAt: null, reason: "rimborso da decidere" },
      { id: 13, direction: "out", sender: "ai", text: "bozza email senza marca", createdAt: null },
    ];
    const m = messaggiPerIlWidget(righe);
    expect(m.map((x) => x.id)).toEqual([10, 11]);
    expect(m[1].da).toBe("operatore");
  });

  it("la risposta automatica e' accesa di default e si spegne solo con la modalita' risparmio", async () => {
    const { rispostaAutomaticaAccesa } = await import("./liveChat");
    expect(rispostaAutomaticaAccesa({})).toBe(true);
    expect(rispostaAutomaticaAccesa({ cs_chat_risparmio: "false" })).toBe(true);
    expect(rispostaAutomaticaAccesa({ cs_chat_risparmio: "true" })).toBe(false);
  });

  it("l'avviso Telegram ha domanda, risposta e link alla conversazione", async () => {
    const { testoAvvisoLily, linkConversazione } = await import("./liveChat");
    const link = linkConversazione(42);
    expect(link).toBe("https://meta-ai-media-buyer-production.up.railway.app/care?c=42");
    const t = testoAvvisoLily({ nome: "Visitatore chat ab12cd", domanda: "Ordine #1264 <b>?</b>", risposta: "E' in viaggio!", link });
    expect(t).toContain("Lily ha risposto");
    expect(t).toContain("Ordine #1264 &lt;b&gt;?&lt;/b&gt;");
    expect(t).toContain("E' in viaggio!");
    expect(t).toContain('href="https://meta-ai-media-buyer-production.up.railway.app/care?c=42"');
    const urgente = testoAvvisoLily({ nome: "x", domanda: "voglio il rimborso", risposta: "Ho passato la richiesta", link, serveAndrea: true, motivo: "rimborso" });
    expect(urgente).toContain("serve te");
    expect(urgente).toContain("rimborso");
  });
});
