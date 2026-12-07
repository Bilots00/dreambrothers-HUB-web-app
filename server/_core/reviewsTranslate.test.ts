import { describe, it, expect, vi } from "vitest";
import {
  baseLang, missingTargets, checkTranslation, translateReview, fillReviewTranslations, reviewsMissingTranslations,
  type Translator, type Field,
} from "./reviewsTranslate";

/* Traduttore finto: risponde con un testo segnato per lingua e tiene le righe e le emoji dell'originale. */
function fakeTranslator(over: Partial<Record<"en" | "it", string>> = {}) {
  const calls: Array<{ text: string; source: string; targets: string[] }> = [];
  const t: Translator = async (req) => {
    calls.push({ ...req, targets: [...req.targets] });
    const out: any = {};
    for (const k of req.targets) out[k] = over[k] ?? req.text.split("\n").map((l) => (l.trim() ? `${l} (${k})` : l)).join("\n");
    return out;
  };
  return { t, calls };
}
function fakeUpdate() {
  const writes: Array<{ id: string; fields: Field[] }> = [];
  return { writes, update: async (id: string, fields: Field[]) => { writes.push({ id, fields }); } };
}

describe("lingua e traduzioni mancanti", () => {
  it("riduce i codici alla lingua base", () => {
    expect(baseLang("en-GB")).toBe("en");
    expect(baseLang("IT")).toBe("it");
    expect(baseLang("pt_BR")).toBe("pt");
    expect(baseLang("")).toBe("");
    expect(baseLang("??")).toBe("");
  });
  it("chiede text_en se non e' inglese e text_it se non e' italiano", () => {
    expect(missingTargets({ language: "it" })).toEqual(["en"]);
    expect(missingTargets({ language: "en" })).toEqual(["it"]);
    expect(missingTargets({ language: "en-gb" })).toEqual(["it"]);
    expect(missingTargets({ language: "pt" })).toEqual(["en", "it"]);
    expect(missingTargets({ language: "" })).toEqual(["en", "it"]);
    expect(missingTargets({ language: "es", text_en: "Great", text_it: "Ottimo" })).toEqual([]);
    expect(missingTargets({ language: "es", text_en: "  ", text_it: "Ottimo" })).toEqual(["en"]);
  });
});

describe("controllo della traduzione (deve diventare rosso sui casi rotti)", () => {
  const src = "Bellissimo 😍\nArrivato in 3 giorni";
  it("accetta una traduzione buona", () => {
    expect(checkTranslation(src, "Gorgeous 😍\nArrived in 3 days")).toBeNull();
  });
  it("rifiuta emoji perse, righe diverse, vuoto, JSON e testi troppo lunghi o corti", () => {
    expect(checkTranslation(src, "Gorgeous\nArrived in 3 days")).toMatch(/emoji/);
    expect(checkTranslation(src, "Gorgeous 😍 Arrived in 3 days")).toMatch(/righe/);
    expect(checkTranslation("Muito bom, fácil de usar", "molto bello, facile da usare")).toMatch(/maiuscola/); // caso vero del 07/12 con Gemini
    expect(checkTranslation("ok, va bene", "ok, fine")).toBeNull(); // il cliente aveva scritto minuscolo: si tiene
    expect(checkTranslation(src, "   ")).toBe("vuota");
    expect(checkTranslation(src, undefined)).toBe("vuota");
    expect(checkTranslation(src, '{"en":"Gorgeous 😍"}')).toMatch(/JSON/);
    expect(checkTranslation("Ok", "x".repeat(200))).toMatch(/lunga/);
    expect(checkTranslation("a".repeat(100), "short")).toMatch(/corta/);
  });
});

describe("fillReviewTranslations con traduttore finto", () => {
  it("recensione italiana: scrive solo text_en, tiene emoji e a capo, non passa mai l'autore", async () => {
    const { t, calls } = fakeTranslator();
    const u = fakeUpdate();
    const r = await fillReviewTranslations("gid://shopify/Metaobject/1", { text: "Stupendo 😍\n\nLo consiglio", language: "it" }, { update: u.update, translator: t });
    expect(calls).toEqual([{ text: "Stupendo 😍\n\nLo consiglio", source: "it", targets: ["en"] }]);
    expect(Object.keys(calls[0]).sort()).toEqual(["source", "targets", "text"]);
    expect(u.writes).toEqual([{ id: "gid://shopify/Metaobject/1", fields: [{ key: "text_en", value: "Stupendo 😍 (en)\n\nLo consiglio (en)" }] }]);
    expect(r).toMatchObject({ filled: ["text_en"], failed: [] });
  });

  it("recensione inglese: scrive solo text_it", async () => {
    const { t, calls } = fakeTranslator();
    const u = fakeUpdate();
    await fillReviewTranslations("id2", { text: "Love it", language: "en-GB" }, { update: u.update, translator: t });
    expect(calls[0].targets).toEqual(["it"]);
    expect(u.writes[0].fields.map((f) => f.key)).toEqual(["text_it"]);
  });

  it("recensione portoghese: scrive text_en e text_it in una scrittura sola", async () => {
    const { t } = fakeTranslator();
    const u = fakeUpdate();
    await fillReviewTranslations("id3", { text: "Muito bom!", language: "pt" }, { update: u.update, translator: t });
    expect(u.writes).toHaveLength(1);
    expect(u.writes[0].fields.map((f) => f.key)).toEqual(["text_en", "text_it"]);
  });

  it("traduzioni gia' presenti: il traduttore non viene chiamato", async () => {
    const t = vi.fn();
    const u = fakeUpdate();
    const r = await fillReviewTranslations("id4", { text: "Ciao", language: "it", text_en: "Hi" }, { update: u.update, translator: t });
    expect(t).not.toHaveBeenCalled();
    expect(u.writes).toEqual([]);
    expect(r.skipped).toBeTruthy();
  });

  it("traduttore giu': nessuna scrittura, nessuna eccezione, lingue da rifare segnate", async () => {
    const t: Translator = async () => { throw new Error("503 overloaded"); };
    const u = fakeUpdate();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const r = await fillReviewTranslations("id5", { text: "Ottimo prodotto", language: "it" }, { update: u.update, translator: t });
    expect(u.writes).toEqual([]);
    expect(r.failed).toEqual(["en"]);
    expect(r.errors.join(" ")).toMatch(/503/);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it("una lingua venuta male si richiede da sola; la buona si salva subito", async () => {
    let giro = 0;
    const calls: string[][] = [];
    const t: Translator = async (req) => {
      calls.push([...req.targets]);
      giro++;
      if (giro === 1) return { en: "Muito bom", it: "Molto bello 👍" }; // en senza emoji: da rifare
      return { en: "Really good 👍" };
    };
    const u = fakeUpdate();
    const r = await fillReviewTranslations("id6", { text: "Muito bom 👍", language: "pt" }, { update: u.update, translator: t });
    expect(calls).toEqual([["en", "it"], ["en"]]);
    expect(u.writes[0].fields).toEqual([{ key: "text_it", value: "Molto bello 👍" }, { key: "text_en", value: "Really good 👍" }]);
    expect(r.failed).toEqual([]);
  });

  it("sempre male: salva quello che e' buono e segna il resto come fallito", async () => {
    const t: Translator = async (req) => (req.targets.includes("it") ? { en: "", it: "Molto bello" } : { en: "" });
    const u = fakeUpdate();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const r = await fillReviewTranslations("id7", { text: "Muito bom", language: "pt" }, { update: u.update, translator: t });
    expect(u.writes[0].fields).toEqual([{ key: "text_it", value: "Molto bello" }]);
    expect(r.failed).toEqual(["en"]);
    warn.mockRestore();
  });

  it("Shopify rifiuta la scrittura: non lancia, torna l'errore", async () => {
    const { t } = fakeTranslator();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const r = await fillReviewTranslations("id8", { text: "Bello", language: "it" }, { update: async () => { throw new Error("userErrors: field"); }, translator: t });
    expect(r.filled).toEqual([]);
    expect(r.failed).toEqual(["en"]);
    expect(r.errors[0]).toMatch(/userErrors/);
    warn.mockRestore();
  });
});

describe("translateReview", () => {
  it("lingua sconosciuta: passa source vuota e chiede entrambe", async () => {
    const { t, calls } = fakeTranslator();
    const r = await translateReview("Top!", "", ["en", "it"], t);
    expect(calls[0]).toEqual({ text: "Top!", source: "", targets: ["en", "it"] });
    expect(r.fields).toHaveLength(2);
  });
});

describe("reviewsMissingTranslations", () => {
  it("legge tutte le pagine e filtra per fonte e per traduzioni mancanti", async () => {
    const node = (id: string, source: string, language: string, en: string | null, it: string | null, text = "testo") => ({
      id, type: "reviews", text: { value: text }, language: { value: language }, en: { value: en }, it: { value: it },
      source: { value: source }, capabilities: { publishable: { status: "DRAFT" } },
    });
    const pages = [
      { nodes: [node("a", "Sito", "it", null, null), node("b", "Sito", "en", null, "Ciao"), node("c", "Etsy", "en", null, null)], pageInfo: { hasNextPage: true, endCursor: "p2" } },
      { nodes: [node("d", "Sito", "pt", "Hi", null), node("e", "Sito", "it", null, null, "  ")], pageInfo: { hasNextPage: false, endCursor: null } },
    ];
    const seen: any[] = [];
    const admin = (async (_q: string, v: any) => { seen.push(v.after); return { metaobjects: pages[seen.length - 1] }; }) as any;
    const sito = await reviewsMissingTranslations(admin, ["Sito"]);
    expect(seen).toEqual([null, "p2"]);
    expect(sito.map((r) => r.id)).toEqual(["a", "d"]); // b ha gia' text_it, e e' vuota
    seen.length = 0;
    const tutte = await reviewsMissingTranslations(admin, []);
    expect(tutte.map((r) => r.id)).toEqual(["a", "c", "d"]);
  });
});
