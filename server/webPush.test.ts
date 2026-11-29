import { describe, it, expect } from "vitest";
import { leggiIscritti, unisci } from "./webPush";

describe("webPush: elenco dei telefoni iscritti", () => {
  const a = { endpoint: "https://fcm.googleapis.com/a", keys: { p256dh: "p256dh-aaaaaaaa", auth: "auth-a" } };
  const b = { endpoint: "https://fcm.googleapis.com/b", keys: { p256dh: "p256dh-bbbbbbbb", auth: "auth-b" } };

  it("legge un JSON valido e scarta le voci rotte", () => {
    expect(leggiIscritti(JSON.stringify([a, { endpoint: "x" }, null]))).toEqual([a]);
    expect(leggiIscritti("non json")).toEqual([]);
    expect(leggiIscritti(undefined)).toEqual([]);
  });

  it("lo stesso telefono non si duplica, uno nuovo si aggiunge", () => {
    const nuovaA = { ...a, keys: { p256dh: "p256dh-cambiata", auth: "auth-a2" } };
    expect(unisci([a, b], nuovaA)).toEqual([b, nuovaA]);
    expect(unisci([a], b)).toEqual([a, b]);
  });
});
