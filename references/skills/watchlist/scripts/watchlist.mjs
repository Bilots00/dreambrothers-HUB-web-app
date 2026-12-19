// Interroga la watchlist della web app. Il segreto arriva da `railway run`, non si scrive da nessuna parte.
// Uso, dalla cartella collegata a Railway:  railway run node watchlist.mjs <comando> [chiave=valore ...]
//   channels | videos | dashboard | search | preview | report   (letture)
//   add input=@nome platform=instagram | refresh channelId=12    (scritture)
//   save-report file=rapporto.json [channel_id=12]
import { readFileSync } from "node:fs";

const BASE = process.env.WATCHLIST_URL ?? "https://meta-ai-media-buyer-production.up.railway.app";
const [comando, ...resto] = process.argv.slice(2);
const p = Object.fromEntries(resto.map((r) => [r.slice(0, r.indexOf("=")), r.slice(r.indexOf("=") + 1)]));
const LETTURE = ["channels", "videos", "dashboard", "search", "preview", "report"];
const numero = (v) => (v ? Number(v) : undefined);
const SCRITTURE = {
  add: () => ["channels", { input: p.input, platform: p.platform }],
  refresh: () => ["refresh", { channelId: numero(p.channelId) }],
  "save-report": () => ["report", { channel_id: numero(p.channel_id) ?? null, report: JSON.parse(readFileSync(p.file, "utf8")) }],
};
if (!LETTURE.includes(comando) && !SCRITTURE[comando]) {
  console.error(`Comandi: ${[...LETTURE, ...Object.keys(SCRITTURE)].join(", ")}`);
  process.exit(1);
}
const segreto = process.env.CARE_WEBHOOK_SECRET;
if (!segreto) { console.error("Manca CARE_WEBHOOK_SECRET: lancia il comando con `railway run`."); process.exit(1); }

const scrive = SCRITTURE[comando]?.();
const url = `${BASE}/api/social/watchlist/${scrive ? scrive[0] : comando}${scrive ? "" : `?${new URLSearchParams(p)}`}`;
const res = await fetch(url, {
  method: scrive ? "POST" : "GET",
  headers: { "x-care-secret": segreto, "content-type": "application/json" },
  body: scrive ? JSON.stringify(scrive[1]) : undefined,
  signal: AbortSignal.timeout(90_000),
});
const testo = await res.text();
// exitCode e non exit(): su Windows uscire subito dopo una richiesta fa cadere node.
if (testo.startsWith("{")) {
  console.log(JSON.stringify(JSON.parse(testo), null, 1));
  if (!res.ok) process.exitCode = 1;
} else {
  console.error(`La web app non conosce "${comando}" (HTTP ${res.status}): la versione nuova non e' ancora pubblicata.`);
  process.exitCode = 1;
}
