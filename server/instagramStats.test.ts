import { describe, expect, it } from "vitest";
import { leggiNumeriInstagram } from "./instagramStats";
import type { GraphClient } from "./socialPublish";

function finto(risposta: Record<string, unknown>, chiamate: string[]) {
  return (_t: string, host?: string): GraphClient => ({
    async get<T>(path: string) { chiamate.push(`${host ?? "graph.facebook.com"}${path}`); return risposta as T; },
    async post<T>() { return {} as T; },
  });
}

describe("leggiNumeriInstagram", () => {
  it("token Instagram Login: legge /me su graph.instagram.com", async () => {
    const c: string[] = [];
    const n = await leggiNumeriInstagram("IGAAxyz", null, finto({ username: "dreambrothers_", followers_count: 2, media_count: 0 }, c));
    expect(n).toEqual({ username: "dreambrothers_", followers: 2, posts: 0 });
    expect(c).toEqual(["graph.instagram.com/me"]);
  });

  it("token Facebook EAA: usa META_IG_USER_ID", async () => {
    const c: string[] = [];
    const n = await leggiNumeriInstagram("EAAxyz", "1784", finto({ followers_count: 60, media_count: 4 }, c));
    expect(n.followers).toBe(60);
    expect(c).toEqual(["graph.facebook.com/1784"]);
  });

  it("token EAA senza id: errore chiaro", async () => {
    await expect(leggiNumeriInstagram("EAAxyz", null, finto({}, []))).rejects.toThrow(/META_IG_USER_ID/);
  });

  it("risposta senza numeri: errore, mai zero inventato", async () => {
    await expect(leggiNumeriInstagram("IGAAxyz", null, finto({ username: "x" }, []))).rejects.toThrow(/follower e post/);
  });
});
