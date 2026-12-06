import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  _azzeraAvvisi, avvisaSocial, credenzialiTelegram, problemaInstagram, testoPostNonUscito,
} from "./socialAvvisi";
import type { StatoToken } from "./socialPublish";

const GIORNO = 86_400_000;
const ENV_HUB = { TELEGRAM_BOT_TOKEN: "HUBTOK", TELEGRAM_CHAT_ID: "42" };
const ENV_SMM = { ...ENV_HUB, SMM_TELEGRAM_BOT_TOKEN: "SMMTOK", TELEGRAM_OWNER_ID: "7" };

function statoOk(over: Partial<StatoToken> = {}): StatoToken {
  return {
    configurato: true, valido: true, pagina: null, pageId: null, igUserId: "1784", igUsername: "dreambrothers_",
    permessiMancanti: [], scadeIl: new Date(Date.now() + 50 * GIORNO).toISOString(), problemi: [],
    modo: "instagram-login", facebookAttivo: false, ...over,
  } as StatoToken;
}

describe("avvisi Telegram della pubblicazione social", () => {
  beforeEach(() => _azzeraAvvisi());

  it("usa il bot del social media manager se c'e', altrimenti quello dell'Hub", () => {
    expect(credenzialiTelegram(ENV_SMM)).toEqual({ token: "SMMTOK", chatId: "7", bot: "smm" });
    expect(credenzialiTelegram(ENV_HUB)).toEqual({ token: "HUBTOK", chatId: "42", bot: "hub" });
    expect(credenzialiTelegram({ SMM_TELEGRAM_BOT_TOKEN: "SMMTOK" })).toBeNull();
    expect(credenzialiTelegram({})).toBeNull();
  });

  it("manda il messaggio alla chat giusta", async () => {
    const fetch = vi.fn(async () => ({ ok: true, status: 200 }));
    expect(await avvisaSocial("x", "ciao", { env: ENV_SMM, fetch })).toBe(true);
    const [url, init] = fetch.mock.calls[0] as unknown as [string, { body: string }];
    expect(url).toBe("https://api.telegram.org/botSMMTOK/sendMessage");
    expect(JSON.parse(init.body)).toMatchObject({ chat_id: "7", text: "ciao" });
  });

  it("lo stesso avviso non riparte prima di 24 ore", async () => {
    const fetch = vi.fn(async () => ({ ok: true, status: 200 }));
    let ora = 1_000_000;
    const deps = { env: ENV_HUB, fetch, ora: () => ora };
    expect(await avvisaSocial("ig-token-stato", "a", deps)).toBe(true);
    ora += 23 * 3_600_000;
    expect(await avvisaSocial("ig-token-stato", "a", deps)).toBe(false);
    expect(await avvisaSocial("bozza-9", "b", deps)).toBe(true); // altro problema: parte
    ora += 2 * 3_600_000;
    expect(await avvisaSocial("ig-token-stato", "a", deps)).toBe(true);
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it("se Telegram rifiuta, riprova al giro dopo invece di tacere per 24 ore", async () => {
    const fetch = vi.fn().mockResolvedValueOnce({ ok: false, status: 500 }).mockResolvedValueOnce({ ok: true, status: 200 });
    expect(await avvisaSocial("k", "t", { env: ENV_HUB, fetch })).toBe(false);
    expect(await avvisaSocial("k", "t", { env: ENV_HUB, fetch })).toBe(true);
  });

  it("senza bot configurato non fa nulla e non lancia", async () => {
    const fetch = vi.fn();
    expect(await avvisaSocial("k", "t", { env: {}, fetch })).toBe(false);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("problemaInstagram: tutto ok = nessun avviso", () => {
    expect(problemaInstagram(statoOk())).toBeNull();
  });

  it("problemaInstagram: token non valido", () => {
    const t = problemaInstagram(statoOk({ valido: false, problemi: ["Error validating access token"] }));
    expect(t).toContain("su @dreambrothers_");
    expect(problemaInstagram(statoOk({ valido: false, igUsername: null }))).toContain("sul profilo Instagram");
    expect(t).toContain("Error validating access token");
    expect(t).toContain("META_IG_ACCESS_TOKEN");
  });

  it("problemaInstagram: permesso di pubblicare perso", () => {
    const t = problemaInstagram(statoOk({ permessiMancanti: ["instagram_business_content_publish"] }));
    expect(t).toContain("instagram_business_content_publish");
  });

  it("problemaInstagram: scadenza vicina (rinnovo fermo)", () => {
    const ora = Date.now();
    const t = problemaInstagram(statoOk({ scadeIl: new Date(ora + 3 * GIORNO).toISOString() }), ora);
    expect(t).toContain("scade fra 3 giorni");
    expect(problemaInstagram(statoOk({ scadeIl: new Date(ora + 20 * GIORNO).toISOString() }), ora)).toBeNull();
  });

  it("problemaInstagram: col solo token di Pagina non si occupa di Instagram Login", () => {
    expect(problemaInstagram(statoOk({ modo: "pagina", valido: false }))).toBeNull();
  });

  it("testoPostNonUscito dice quale bozza e perche'", () => {
    const t = testoPostNonUscito(12, "instagram", "caption oltre 2200 caratteri");
    expect(t).toContain("#12");
    expect(t).toContain("su Instagram");
    expect(t).toContain("caption oltre 2200 caratteri");
  });
});

describe("rinnovo del token: un token appena incollato aspetta un giorno", () => {
  it("decisioneRinnovo", async () => {
    const { decisioneRinnovo } = await import("./socialPublishStore");
    const { createHash } = await import("node:crypto");
    const h = (t: string) => createHash("sha256").update(t).digest("hex");
    const ora = Date.parse("2026-12-07T04:10:00Z");
    // Mai visto: niente rinnovo oggi (Meta rifiuta token con meno di 24 ore).
    expect(decisioneRinnovo("ENV1", null, ora)).toBe("nuovo-token");
    // Su Railway c'e' un token diverso da quello annotato: e' nuovo.
    expect(decisioneRinnovo("ENV2", { token: "R", sourceHash: h("ENV1"), expiresAt: null, refreshedAt: new Date(ora) }, ora)).toBe("nuovo-token");
    // Annotato come "rinnovato 6 giorni fa": dopo 24 ore si rinnova davvero.
    const annotato = { token: "ENV1", sourceHash: h("ENV1"), expiresAt: null, refreshedAt: new Date(ora - 6 * GIORNO) };
    expect(decisioneRinnovo("ENV1", annotato, ora)).toBe("non-serve");
    expect(decisioneRinnovo("ENV1", annotato, ora + GIORNO)).toBe("rinnova");
  });
});

describe("ciclo di pubblicazione: avviso quando una bozza non uscira' piu'", () => {
  function deps(errore: Error, tentativiPrima = 0) {
    const avvisa = vi.fn(async () => true);
    return {
      avvisa,
      d: {
        now: () => new Date("2026-12-07T10:00:00Z"),
        inCoda: async () => [{ id: 5, platform: "instagram", publishAttempts: tentativiPrima, publishLastAttemptAt: null, publishingStartedAt: null }],
        prenota: async () => true,
        pubblica: async () => { throw errore; },
        segnaPubblicata: async () => {},
        segnaErrore: async () => {},
        avvisa,
      },
    };
  }

  it("errore definitivo: avvisa subito", async () => {
    const { cicloPubblicazione } = await import("./socialPublishStore");
    const { ErrorePubblicazione } = await import("./socialPublish");
    const { d, avvisa } = deps(new ErrorePubblicazione("permesso mancante", true));
    await cicloPubblicazione(d as never);
    expect(avvisa).toHaveBeenCalledWith(5, "instagram", "permesso mancante");
  });

  it("primo tentativo fallito per la rete: niente avviso, riprova da solo", async () => {
    const { cicloPubblicazione } = await import("./socialPublishStore");
    const { d, avvisa } = deps(new Error("ECONNRESET"));
    await cicloPubblicazione(d as never);
    expect(avvisa).not.toHaveBeenCalled();
  });

  it("terzo tentativo fallito: avvisa", async () => {
    const { cicloPubblicazione } = await import("./socialPublishStore");
    const { d, avvisa } = deps(new Error("ECONNRESET"), 2);
    await cicloPubblicazione(d as never);
    expect(avvisa).toHaveBeenCalledTimes(1);
  });
});
