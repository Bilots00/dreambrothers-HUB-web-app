// Numeri pubblici del profilo Instagram del brand (follower e post), per il VPS.
//
// Perche' qui: il token Instagram vive solo nelle variabili Railway
// (META_IG_ACCESS_TOKEN / META_IG_USER_ID). Il Visual Merchandiser sul VPS deve
// sapere quando @dreambrothers_ arriva a 50 follower E 3 post per aggiornare il
// pulsante "Seguici su Instagram". Invece di copiare il token sul VPS, il VPS
// chiede qui i due numeri: il token non esce mai da Railway.
//
// GET /api/dreamteam/instagram-stats  (header x-care-secret, come il resto del ponte)
// -> { username, followers, posts, letto_alle }
import type { Express, Request, Response } from "express";
import { createGraphClient, eTokenFacebook, IG_HOST, type GraphClient } from "./socialPublish";
import { tokenInstagramAttuale } from "./socialPublishStore";

export interface NumeriInstagram {
  username: string | null;
  followers: number;
  posts: number;
}

type Campi = { username?: string; followers_count?: number; media_count?: number };

export async function leggiNumeriInstagram(
  token: string,
  igUserId: string | null,
  graphPer: (token: string, host?: string) => GraphClient = (t, h) => createGraphClient(t, h ? { host: h } : {}),
): Promise<NumeriInstagram> {
  const fields = "username,followers_count,media_count";
  let r: Campi;
  if (eTokenFacebook(token)) {
    // Token Facebook (EAA...): serve l'id dell'account Instagram business.
    if (!igUserId) throw new Error("Manca META_IG_USER_ID nelle variabili Railway (serve con il token EAA...).");
    r = await graphPer(token).get<Campi>(`/${igUserId}`, { fields });
  } else {
    // Token di Instagram Login: /me e' l'account stesso.
    r = await graphPer(token, IG_HOST).get<Campi>("/me", { fields });
  }
  if (typeof r.followers_count !== "number" || typeof r.media_count !== "number") {
    throw new Error("Meta non ha restituito follower e post (permessi del token?).");
  }
  return { username: r.username ?? null, followers: r.followers_count, posts: r.media_count };
}

export function registerInstagramStatsRoute(app: Express) {
  app.get("/api/dreamteam/instagram-stats", async (req: Request, res: Response) => {
    const atteso = process.env.CARE_WEBHOOK_SECRET;
    if (!atteso) return res.status(503).json({ error: "CARE_WEBHOOK_SECRET not configured on the server" });
    if (req.headers["x-care-secret"] !== atteso) return res.status(401).json({ error: "Unauthorized" });
    try {
      const token = await tokenInstagramAttuale();
      if (!token) return res.status(503).json({ error: "Manca META_IG_ACCESS_TOKEN su Railway" });
      const n = await leggiNumeriInstagram(token, (process.env.META_IG_USER_ID || "").trim() || null);
      return res.json({ ...n, letto_alle: new Date().toISOString() });
    } catch (e) {
      // Il messaggio di Meta passa gia' ripulito dal token (createGraphClient).
      return res.status(502).json({ error: e instanceof Error ? e.message : String(e) });
    }
  });
}
