import { describe, expect, it } from "vitest";
import { messaggioRicerca, messaggioArtFinder } from "./tracciaSito";

describe("messaggioRicerca", () => {
  it("compone l'avviso della ricerca", () => {
    const t = messaggioRicerca({ q: "quadro luna", page: "https://dream-brothers.it/search" })!;
    expect(t).toContain("Nuova ricerca");
    expect(t).toContain("quadro luna");
    expect(t).toContain("dream-brothers.it/search");
  });

  it("ignora ricerche vuote o di una lettera", () => {
    expect(messaggioRicerca({ q: "" })).toBeNull();
    expect(messaggioRicerca({ q: " a " })).toBeNull();
    expect(messaggioRicerca(undefined)).toBeNull();
    expect(messaggioRicerca({ q: 123 })).toBeNull();
  });

  it("non lascia passare HTML nel messaggio Telegram", () => {
    const t = messaggioRicerca({ q: "<b>ciao</b><a href=x>" })!;
    expect(t).not.toContain("<b>ciao");
    expect(t).toContain("&lt;b&gt;ciao");
  });

  it("taglia le query lunghissime", () => {
    const t = messaggioRicerca({ q: "x".repeat(5000) })!;
    expect(t.length).toBeLessThan(400);
  });
});

describe("messaggioArtFinder", () => {
  const quiz = {
    reason: "results",
    name: "Giulia",
    email: "giulia@example.com",
    page: "https://dream-brothers.it/pages/art-finder",
    answers: [
      { q: "Per chi e' il regalo?", a: ["Partner"] },
      { q: "Stile", a: ["Minimal", "Cielo"] },
    ],
    tags: ["AF-partner", "AF-minimal"],
  };

  it("compone il riepilogo con nome, email, risposte e tag", () => {
    const t = messaggioArtFinder(quiz)!;
    expect(t).toContain("Art Finder");
    expect(t).toContain("Giulia");
    expect(t).toContain("giulia@example.com");
    expect(t).toContain("1) Per chi e' il regalo?: Partner");
    expect(t).toContain("2) Stile: Minimal, Cielo");
    expect(t).toContain("AF-partner, AF-minimal");
  });

  it("rifiuta un quiz completamente vuoto", () => {
    expect(messaggioArtFinder({})).toBeNull();
  });

  it("scappa l'HTML e resta sotto il limite di Telegram", () => {
    const t = messaggioArtFinder({ ...quiz, name: "<script>", answers: Array.from({ length: 50 }, () => ({ q: "q".repeat(500), a: "a".repeat(500) })) })!;
    expect(t).not.toContain("<script>");
    expect(t.length).toBeLessThanOrEqual(3800);
  });
});
