import { describe, it, expect } from "vitest";
import { oggiVuoto, chiaveTappa, tappeAperte, pulisciAvanza, vistaDopo, promemoriaTappe, domandaAvanza, istruzioniAvanza } from "./dreammapAvanza";

/* BUG-374 (16/12/2026): la tappa "Creare la carta virtuale Revolut" restava aperta da venti giorni con le campagne gia' attive. */
const VISTA = {
  fonte: "app", sogno: "Far crescere il mio negozio online", adesso: "Creare la carta virtuale Revolut con limite 500 euro al mese (10 minuti)",
  mese: { testo: "Prime 10 vendite", passi: ["Accendere la campagna sulla gift card (30 minuti)"] },
  settimana: { testo: "L'esercizio del blocco", passi: [] },
  oggi: { testo: "Campagna pubblicata", passi: ["Creare la carta virtuale Revolut con limite 500 euro al mese (10 minuti)", "Creare la Campagna 1 dal kit e pubblicarla (60 minuti)"] },
};
const aperte = tappeAperte(VISTA);

describe("le tappe aperte", () => {
  it("la cosa di adesso non si conta due volte, e i minuti non cambiano la tappa", () => {
    expect(aperte.map((a) => a.anello)).toEqual(["oggi", "oggi", "mese"]);
    expect(chiaveTappa("Creare la carta (10 minuti)")).toBe(chiaveTappa("creare  la CARTA."));
  });
  it("una proposta del Genio non ancora applicata non si tocca", () => expect(tappeAperte({ ...VISTA, fonte: "genio" })).toEqual([]));
});
describe("quello che risponde il modello", () => {
  it("chiude le tappe e mette i passi di oggi solo se oggi e' rimasto vuoto", () => {
    const oggi = { testo: "Vendere", passi: ["Pubblicare 3 Pin delle mappe (30 minuti)", "Guardare le statistiche (5 minuti)"] };
    const una = pulisciAvanza({ chiuse: [{ n: 1, esito: "fatta", perche: "Le campagne spendono" }], oggi }, aperte)!;
    expect(una.chiuse[0].tappa).toContain("Revolut"); expect(una.oggi).toBeUndefined();
    const due = pulisciAvanza({ chiuse: [{ n: 1, esito: "fatta" }, { n: 2, esito: "superata" }], oggi }, aperte)!;
    expect(due.oggi!.passi).toEqual(["Pubblicare 3 Pin delle mappe (30 minuti)"]);   /* la raccolta dati non e' un passo */
  });
  it("i passi scritti come oggetti, o il traguardo con un altro nome, si leggono lo stesso", () => {
    const a = pulisciAvanza({ chiuse: [], oggi: { traguardo: "Vendere", passi: [{ testo: "Pubblicare 3 Pin delle mappe (30 minuti)" }] } }, [])!;
    expect(a.oggi).toEqual({ testo: "Vendere", passi: ["Pubblicare 3 Pin delle mappe (30 minuti)"] });
  });
  it("numeri inventati, esiti strani e doppioni non passano", () => {
    expect(pulisciAvanza({ chiuse: [{ n: 9, esito: "fatta" }, { n: 1, esito: "boh" }] }, aperte)).toBeNull();
    expect(pulisciAvanza({ chiuse: [{ n: 1, esito: "fatta" }, { n: 1, esito: "fatta" }] }, aperte)!.chiuse.length).toBe(1);
    expect(pulisciAvanza("testo", aperte)).toBeNull();
  });
});
describe("oggi non resta vuoto", () => {
  const l = [{ anello: "oggi", t: "Creare la carta Revolut (10 minuti)" }, { anello: "mese", t: "Accendere la campagna sulla gift card" }];
  it("un passo del mese puo' scendere a oggi", () => {
    const a = pulisciAvanza({ chiuse: [{ n: 1, esito: "fatta" }], oggi: { testo: "Gift card accesa", passi: ["Accendere la campagna sulla gift card (40 minuti)", "Creare la carta Revolut (10 minuti)"] } }, l)!;
    expect(a.oggi!.passi).toEqual(["Accendere la campagna sulla gift card (40 minuti)"]);
  });
  it("si accorge che manca il passo dopo", () => {
    expect(oggiVuoto(pulisciAvanza({ chiuse: [{ n: 1, esito: "fatta" }], oggi: null }, l), l)).toBe(true);
    expect(oggiVuoto(null, l)).toBe(false);
  });
});
describe("la roadmap dopo", () => {
  it("leggi_piano non racconta piu' la tappa chiusa, e adesso e' la prossima", () => {
    const v = vistaDopo(VISTA, { chiuse: [{ tappa: aperte[0].t, esito: "fatta", perche: "" }] });
    expect(JSON.stringify(v)).not.toContain("Revolut");
    expect(v.adesso).toContain("Campagna 1");
    expect(VISTA.oggi.passi.length).toBe(2);
  });
  it("la sua AI vede cosa resta aperto", () => {
    expect(promemoriaTappe(aperte)).toContain("Revolut"); expect(promemoriaTappe([])).toContain("scrivi_roadmap");
    expect(domandaAvanza({ vista: VISTA, aperte, resoconti: [], conferme: [], adesso: "oggi" })).toContain("1. [oggi] Creare la carta");
  });
});

describe("la giornata raccontata da DreamMap, senza AI collegate (app 0.9.411, BUG-388)", () => {
  const vista = { fonte: "app", sogno: "Un negozio che vende ogni giorno", mese: { testo: "Le prime 20 vendite", passi: [] }, oggi: { testo: "La scheda", passi: ["Scrivere la scheda della gift card (40 minuti)"] } };
  const base = { vista, aperte: tappeAperte(vista), resoconti: [], conferme: [], adesso: "mercoledì 16 dicembre 22:10" };
  it("il racconto e il telefono arrivano al modello, e la sera i passi sono per domani", () => {
    const d = domandaAvanza({ ...base, racconto: ["Ho finito la scheda"], telefono: ["Full Focus di 50 minuti su: la scheda"], sera: true });
    expect(d).toContain("QUELLO CHE RACCONTA LEI:\n- Ho finito la scheda");
    expect(d).toContain("DAL TELEFONO:\n- Full Focus di 50 minuti");
    expect(d).toContain("sono quelli di domani");
    expect(d).toContain("Traguardo della settimana: (manca)");
  });
  it("senza racconto e senza telefono la domanda resta quella di prima", () => {
    const d = domandaAvanza(base);
    expect(d).not.toContain("RACCONTA LEI"); expect(d).not.toContain("DAL TELEFONO"); expect(d).not.toContain("quelli di domani");
  });
  it("una sessione di Full Focus da sola non chiude una tappa", () => { expect(istruzioniAvanza()).toMatch(/da sola non chiude niente/); });
});
