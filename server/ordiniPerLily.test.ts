import { describe, expect, it } from "vitest";
import { numeroOrdine, riassuntoOrdine, type OrdineShopify } from "./ordiniPerLily";

describe("numeroOrdine", () => {
  it("riconosce i modi in cui il cliente scrive il numero", () => {
    expect(numeroOrdine("#1264")).toBe("1264");
    expect(numeroOrdine("1264")).toBe("1264");
    expect(numeroOrdine("ordine # 1264")).toBe("1264");
    expect(numeroOrdine("12")).toBeNull();
    expect(numeroOrdine("ciao")).toBeNull();
  });
});

describe("riassuntoOrdine", () => {
  const spedito: OrdineShopify = {
    name: "#1264",
    createdAt: "2026-10-20T02:07:30Z",
    cancelledAt: null,
    displayFinancialStatus: "PAID",
    displayFulfillmentStatus: "FULFILLED",
    fulfillments: [{ createdAt: "2026-11-18T07:44:22Z", displayStatus: "IN_TRANSIT", estimatedDeliveryAt: null, deliveredAt: null, trackingInfo: [{ company: "ParcelsApp" }] }],
  };

  it("dice pagamento, spedizione, stato e corriere", () => {
    const t = riassuntoOrdine(spedito, "1264");
    expect(t).toContain("#1264");
    expect(t).toContain("PAID");
    expect(t).toContain("18/11/2026");
    expect(t).toContain("IN_TRANSIT");
    expect(t).toContain("ParcelsApp");
  });

  it("dice quando non e' ancora partito", () => {
    expect(riassuntoOrdine({ ...spedito, displayFulfillmentStatus: "UNFULFILLED", fulfillments: [] }, "1264")).toContain("Non ancora spedito");
  });

  it("dice quando non lo trova, senza inventare", () => {
    expect(riassuntoOrdine(null, "9999")).toContain("NON TROVATO");
  });
});
