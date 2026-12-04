import { describe, expect, it, vi } from "vitest";
import { tipoRicerca, unisciQuery, messaggioRicerche, RaccoltaRicerche } from "./ricercheSito";

describe("tipoRicerca", () => {
  it("centro assistenza -> Lily", () => {
    expect(tipoRicerca({ q: "refund", page: "https://dream-brothers.it/pages/help-center" })).toBe("assistenza");
    expect(tipoRicerca({ q: "x", page: "https://dream-brothers.it/pages/faq?x=1" })).toBe("assistenza");
    expect(tipoRicerca({ q: "x", source: "help" })).toBe("assistenza");
  });
  it("barra prodotti -> mai Lily", () => {
    expect(tipoRicerca({ q: "poster", page: "https://dream-brothers.it/?nc=4466" })).toBe("prodotti");
    expect(tipoRicerca({ q: "Dre", page: "https://dream-brothers.it/collections/all-wall-art" })).toBe("prodotti");
    expect(tipoRicerca({ q: "x", page: "https://dream-brothers.it/pages/art-finder" })).toBe("prodotti");
    expect(tipoRicerca({ q: "x", page: "https://dream-brothers.it/pages/help-center", source: "predictive" })).toBe("prodotti");
  });
});

describe("unisciQuery", () => {
  it("fonde le lettere scritte una alla volta", () => {
    let l: string[] = [];
    for (const q of ["Dr", "Dre", "Drea", "Dream", "Dream"]) l = unisciQuery(l, q);
    expect(l).toEqual(["Dream"]);
  });
  it("tiene ricerche diverse", () => {
    let l: string[] = [];
    for (const q of ["po", "poster", "hoodie", "poster"]) l = unisciQuery(l, q);
    expect(l).toEqual(["hoodie", "poster"]);
  });
});

describe("RaccoltaRicerche", () => {
  it("una sola notifica per visitatore quando smette di scrivere", () => {
    vi.useFakeTimers();
    const inviate: Array<[string, string[]]> = [];
    const r = new RaccoltaRicerche((t, q) => inviate.push([t, q]), { assistenza: 20_000, prodotti: 60_000 });
    for (const q of ["p", "po", "pos", "poster"]) r.aggiungi("v1", "prodotti", q, "/");
    r.aggiungi("v2", "assistenza", "where is my order", "/pages/help-center");
    vi.advanceTimersByTime(21_000);
    expect(inviate).toEqual([["assistenza", ["where is my order"]]]);
    vi.advanceTimersByTime(40_000);
    expect(inviate).toEqual([["assistenza", ["where is my order"]], ["prodotti", ["poster"]]]);
    vi.useRealTimers();
  });
});

describe("messaggioRicerche", () => {
  it("niente HTML del visitatore nel messaggio", () => {
    const t = messaggioRicerche("assistenza", ["<b>x</b>"], "/pages/help-center");
    expect(t).toContain("Centro assistenza");
    expect(t).toContain("&lt;b&gt;");
  });
});
