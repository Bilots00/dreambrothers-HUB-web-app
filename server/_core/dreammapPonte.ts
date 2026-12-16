import type { Express, Request, Response } from "express";
import crypto from "crypto";
import { sql } from "drizzle-orm";
import { getDb } from "../db";
import { rows } from "./dreammapSocial";
import { whoIs, isIdentity } from "./dreammapRoutes";
/* app 0.9.390 (BUG-122): anche la roadmap scritta dall'AI dell'utente ha passi che fanno avanzare */
import { REGOLA_PASSO_AVANZA_BREVE } from "./dreammapRegolaPassi";
/* app 0.9.402 (BUG-255): per un sogno di business, Promote, Deliver, Build e la domanda sull'obiettivo */
import { REGOLA_ROADMAP_BUSINESS_BREVE } from "./dreammapRegolaBusiness";
/* app 0.9.410 (BUG-374): il lavoro registrato fa avanzare la roadmap */
import { CHIEDI_OGGI, oggiVuoto, tappeAperte, istruzioniAvanza, domandaAvanza, pulisciAvanza, vistaDopo, promemoriaTappe, chiaveTappa, type Avanza } from "./dreammapAvanza";

/* DreamMap: IL PONTE CON LE ALTRE AI (app 0.9.333).
 *
 * Andrea: "qualsiasi AI agentica l'utente usi, tutto quello su cui lavora deve arrivare al Genio, cosi' la sera sa
 * davvero se ha lavorato sul sogno". Si accende solo se l'utente lo chiede dall'app, e da li' ha una chiave sua:
 * con quella la sua AI scrive un riassunto di cosa ha fatto (mai la conversazione intera), e l'app lo rilegge.
 * Spegnendolo la chiave e tutto quello che era stato scritto spariscono.
 *
 * Due porte per la stessa cosa:
 *  - POST /api/focuslock/ponte/registra: per chi sa fare una chiamata HTTP;
 *  - POST /api/focuslock/ponte/mcp/:chiave: un server MCP (trasporto HTTP) con due strumenti, per Claude Code, Cursor e simili.
 *
 * App 0.9.351, "L'HO GIA' FATTA": una tappa della Roadmap fatta fuori dall'app si segna fatta solo dopo la verifica.
 *  - lo strumento MCP verifica_tappa: la sua AI conferma una tappa con la prova che ha visto (focuslock_ponte_verifiche);
 *  - POST /api/focuslock/roadmap/verifica: l'app chiede il giudizio; si leggono le prove che ci sono (i resoconti del
 *    ponte, le conferme con verifica_tappa, i messaggi con l'agente, le prove del telefono che manda l'app) e le giudica il
 *    modello che usa gia' il Genio (Gemini Flash-Lite, DREAMMAP_GEMINI_KEY). Senza prove: no, senza chiamare il modello.
 *  I bivi della roadmap (app 0.9.351): ogni anello puo' avere un "bivio" (la decisione alla revisione di quel periodo),
 *  e pulisciPiano lo tiene. */

const MAX_TESTO = 2000;
const MAX_GIORNO = 300;
const TIENI_GIORNI = 60;

let pronto: Promise<void> | null = null;
function ensure(): Promise<void> {
  if (!pronto) {
    pronto = (async () => {
      const db = await getDb();
      if (!db) throw new Error("database unavailable");
      await db.execute(sql`CREATE TABLE IF NOT EXISTS focuslock_ponte_chiavi (
        chiave VARCHAR(64) PRIMARY KEY,
        device VARCHAR(64) NOT NULL,
        piano TEXT NULL,
        createdAt TIMESTAMP NULL,
        UNIQUE KEY uniq_device (device)
      )`);
      await db.execute(sql`CREATE TABLE IF NOT EXISTS focuslock_ponte_log (
        id INT AUTO_INCREMENT PRIMARY KEY,
        chiave VARCHAR(64) NOT NULL,
        fonte VARCHAR(40) NOT NULL,
        testo VARCHAR(2000) NOT NULL,
        minuti INT NOT NULL DEFAULT 0,
        inRotta TINYINT NULL,
        createdAt TIMESTAMP NULL,
        INDEX idx_chiave (chiave, createdAt)
      )`);
      /* app 0.9.351: le tappe che la sua AI conferma fatte, con la prova (strumento verifica_tappa) */
      await db.execute(sql`CREATE TABLE IF NOT EXISTS focuslock_ponte_verifiche (
        id INT AUTO_INCREMENT PRIMARY KEY,
        chiave VARCHAR(64) NOT NULL,
        tappa VARCHAR(300) NOT NULL,
        prova VARCHAR(1000) NOT NULL,
        fatta TINYINT NOT NULL DEFAULT 1,
        createdAt TIMESTAMP NULL,
        INDEX idx_chiave (chiave, createdAt)
      )`);
      /* app 0.9.347: la roadmap scritta dall'AI dell'utente (gratis per noi: la paga lui con il suo abbonamento) */
      /* app 0.9.367: le chiamate dei sogni chieste dall'AI dell'utente (fai_squillare) e le condizioni su misura che lui le ha
         chiesto di sorvegliare (crea_condizione_chiamata). L'app le legge al sync e fa squillare il telefono. */
      await db.execute(sql`CREATE TABLE IF NOT EXISTS focuslock_ponte_chiamate (
        id INT AUTO_INCREMENT PRIMARY KEY,
        chiave VARCHAR(64) NOT NULL,
        tipo VARCHAR(16) NOT NULL,
        titolo VARCHAR(200) NOT NULL,
        testo VARCHAR(1000) NOT NULL,
        idea VARCHAR(500) NULL,
        ore INT NOT NULL DEFAULT 0,
        presaAt TIMESTAMP NULL,
        createdAt TIMESTAMP NULL,
        INDEX idx_chiave (chiave, createdAt)
      )`);
      await db.execute(sql`CREATE TABLE IF NOT EXISTS focuslock_ponte_roadmap (
        chiave VARCHAR(64) PRIMARY KEY,
        piano TEXT NOT NULL,
        createdAt TIMESTAMP NULL
      )`);
      /* app 0.9.410: gli avanzamenti della roadmap che l'app deve ancora applicare (dreammapAvanza.ts) */
      await db.execute(sql`CREATE TABLE IF NOT EXISTS focuslock_ponte_avanza (
        id INT AUTO_INCREMENT PRIMARY KEY,
        chiave VARCHAR(64) NOT NULL,
        dati TEXT NOT NULL,
        presaAt TIMESTAMP NULL,
        createdAt TIMESTAMP NULL,
        INDEX idx_chiave (chiave, createdAt)
      )`);
      /* app 0.9.371: quando la sua AI ha usato il collegamento l'ultima volta. "Collegata" vuol dire che l'AI l'ha usato davvero, non
         solo che la chiave esiste. La colonna si aggiunge una volta; se c'e' gia', l'errore si ignora */
      try { await db.execute(sql`ALTER TABLE focuslock_ponte_chiavi ADD COLUMN usatoAt TIMESTAMP NULL`); } catch { /* gia' presente */ }
      /* 26/11: la roadmap che l'utente vede (JSON, con i passi, o la proposta del Genio non ancora applicata), quando il telefono l'ha
         mandata, e fino a quale roadmap scritta con scrivi_roadmap l'app ha gia' mostrato (rmVista, ms). Vedi leggi_piano. */
      try { await db.execute(sql`ALTER TABLE focuslock_ponte_chiavi ADD COLUMN pianoJson TEXT NULL`); } catch { /* gia' presente */ }
      try { await db.execute(sql`ALTER TABLE focuslock_ponte_chiavi ADD COLUMN pianoAt TIMESTAMP NULL`); } catch { /* gia' presente */ }
      try { await db.execute(sql`ALTER TABLE focuslock_ponte_chiavi ADD COLUMN rmVista BIGINT NULL`); } catch { /* gia' presente */ }
    })().catch((e) => { pronto = null; throw e; });
  }
  return pronto;
}

/* l'AI ha usato il collegamento adesso (non blocca la risposta) */
function segnaUso(chiave: string): void {
  getDb().then((db) => { if (db) return db.execute(sql`UPDATE focuslock_ponte_chiavi SET usatoAt = NOW() WHERE chiave = ${chiave}`); }).catch(() => { /* niente */ });
}
async function esiste(chiave: string): Promise<boolean> {
  if (!/^[a-f0-9]{48}$/.test(chiave)) return false;
  const r = await rows(sql`SELECT chiave FROM focuslock_ponte_chiavi WHERE chiave = ${chiave} LIMIT 1`);
  return r.length > 0;
}

async function scrivi(chiave: string, a: { fonte?: unknown; riassunto?: unknown; minuti?: unknown; in_rotta?: unknown }): Promise<string> {
  const testo = String(a.riassunto ?? "").trim().slice(0, MAX_TESTO);
  if (!testo) throw new Error("riassunto mancante");
  const fonte = String(a.fonte ?? "AI").trim().slice(0, 40) || "AI";
  const minuti = Math.max(0, Math.min(1440, Math.round(Number(a.minuti) || 0)));
  const inRotta = a.in_rotta === true ? 1 : a.in_rotta === false ? 0 : null;
  const quanti = await rows(sql`SELECT COUNT(*) AS n FROM focuslock_ponte_log WHERE chiave = ${chiave} AND createdAt > (NOW() - INTERVAL 1 DAY)`);
  if (Number(quanti[0]?.n || 0) >= MAX_GIORNO) throw new Error("troppe voci oggi");
  const db = await getDb();
  if (!db) throw new Error("database unavailable");
  await db.execute(sql`INSERT INTO focuslock_ponte_log (chiave, fonte, testo, minuti, inRotta, createdAt) VALUES (${chiave}, ${fonte}, ${testo}, ${minuti}, ${inRotta}, NOW())`);
  await db.execute(sql`DELETE FROM focuslock_ponte_log WHERE chiave = ${chiave} AND createdAt < (NOW() - INTERVAL ${TIENI_GIORNI} DAY)`);
  avanzaFraPoco(chiave);
  let aperte: ReturnType<typeof tappeAperte> = [];
  try { aperte = tappeAperte(await vistaDi(chiave)); } catch { /* senza roadmap resta la risposta di sempre */ }
  return "Registrato: il Genio lo legge nella prossima revisione, e le tappe che questo lavoro ha chiuso si aggiornano da sole.\n\n" + promemoriaTappe(aperte);
}

/* ---------- app 0.9.410 (BUG-374): LA ROADMAP VA AVANTI CON IL LAVORO VERO ----------
 * Dopo registra_lavoro o verifica_tappa si confrontano i resoconti con le tappe aperte e si lascia l'avanzamento in coda: il telefono lo
 * prende con GET /ponte/roadmap e lo applica (da solo, se l'utente ha scelto cosi'; altrimenti con un tocco). */
const AVANZA_GIORNO = 24;
const AVANZA = new Map<string, { g: string; n: number; t?: NodeJS.Timeout }>();
async function vistaDi(chiave: string): Promise<any> {
  const r = await rows(sql`SELECT pianoJson FROM focuslock_ponte_chiavi WHERE chiave = ${chiave} LIMIT 1`);
  try { return r[0]?.pianoJson ? pulisciVista(JSON.parse(String(r[0].pianoJson))) : null; } catch { return null; }
}
async function salvaAvanza(chiave: string, vista: any, a: Avanza): Promise<void> {
  const db = await getDb(); if (!db) return;
  await db.execute(sql`INSERT INTO focuslock_ponte_avanza (chiave, dati, createdAt) VALUES (${chiave}, ${JSON.stringify(a)}, NOW())`);
  await db.execute(sql`UPDATE focuslock_ponte_chiavi SET pianoJson = ${JSON.stringify(vistaDopo(vista, a)).slice(0, 12000)} WHERE chiave = ${chiave}`);
}
/* piu' resoconti di fila fanno un confronto solo */
function avanzaFraPoco(chiave: string): void {
  if (process.env.VITEST) return;
  const g = new Date().toISOString().slice(0, 10), p = AVANZA.get(chiave), u = p && p.g === g ? p : { g, n: 0 } as { g: string; n: number; t?: NodeJS.Timeout };
  if (p?.t) clearTimeout(p.t);
  if (u.n >= AVANZA_GIORNO) return;
  u.t = setTimeout(() => { u.n++; u.t = undefined; avanzaOra(chiave).catch((e) => console.warn("[ponte] avanzamento non riuscito:", e?.message || e)); }, 8000);
  AVANZA.set(chiave, u);
}
export async function avanzaOra(chiave: string): Promise<Avanza | null> {
  const vista = await vistaDi(chiave);
  if (!vista || vista.fonte === "genio") return null;
  const aperte = tappeAperte(vista);
  const l = await rows(sql`SELECT fonte, testo, minuti, DATE_FORMAT(createdAt, '%d/%m alle %H:%i') AS g FROM focuslock_ponte_log WHERE chiave = ${chiave} AND createdAt > (NOW() - INTERVAL 21 DAY) ORDER BY id DESC LIMIT 40`);
  const v = await rows(sql`SELECT tappa, prova, fatta, DATE_FORMAT(createdAt, '%d/%m') AS g FROM focuslock_ponte_verifiche WHERE chiave = ${chiave} AND createdAt > (NOW() - INTERVAL 30 DAY) ORDER BY id DESC LIMIT 20`);
  if (!l.length && !v.length) return null;
  const domanda = domandaAvanza({
    vista, aperte, adesso: new Date().toLocaleString("it-IT", { timeZone: "Europe/Rome", weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" }),
    resoconti: l.map((x: any) => "[" + String(x.g) + ", " + String(x.fonte) + (Number(x.minuti) ? ", " + Number(x.minuti) + " minuti" : "") + "] " + testoPulito(x.testo, 500)),
    conferme: v.map((x: any) => "[" + String(x.g) + (Number(x.fatta) ? ", finita" : ", solo cominciata") + "] " + testoPulito(x.tappa, 240) + " Prova: " + testoPulito(x.prova, 400)),
  });
  const a = await confronta(vista, aperte, domanda);
  console.log("[ponte] avanzamento:", a ? a.chiuse.length + " chiuse, oggi " + (a.oggi?.passi.length || 0) + ", settimana " + (a.settimana?.passi.length || 0) : "niente da cambiare");
  if (a) await salvaAvanza(chiave, vista, a);
  return a;
}
/* app 0.9.411: il confronto da solo, senza ponte: lo usa anche il telefono di chi non ha nessuna AI collegata (/roadmap/avanza) */
async function confronta(vista: any, aperte: ReturnType<typeof tappeAperte>, domanda: string): Promise<Avanza | null> {
  const j = await giudicaGemini(istruzioniAvanza(), domanda, 1200);
  if (!j || j === "spento") return null;
  let a = pulisciAvanza(j, aperte);
  if (oggiVuoto(a, aperte)) {
    const dopo = vistaDopo(vista, a || { chiuse: [] });
    const j2 = await giudicaGemini(istruzioniAvanza(), domanda + (a?.chiuse.length ? "\n\nAPPENA CHIUSE:\n" + a.chiuse.map((c) => "- " + c.tappa).join("\n") : "") + CHIEDI_OGGI, 1200);
    const b = j2 && j2 !== "spento" ? pulisciAvanza({ oggi: (j2 as any).oggi, settimana: (j2 as any).settimana }, tappeAperte(dopo)) : null;
    if (b) a = { chiuse: a?.chiuse || [], oggi: b.oggi, settimana: a?.settimana || b.settimana };
  }
  return a;
}

/* app 0.9.347, Andrea: "chi ha gia' un agente suo puo' collegarlo e farsi creare la roadmap da li'". La roadmap arriva nello stesso
 * formato di quella dell'agente di DreamMap ({cinque, anno, mese, settimana, oggi}: testo e passi) e l'app la applica solo con il si'. */
/* app 0.9.351: il bivio strategico di un periodo, alla sua revisione ("resto sulla strada" o "cambio strategia"). Facoltativo:
 * una roadmap senza bivi resta valida come prima. */
const REVISIONI = ["settimana", "mese", "trimestre", "anno"];
function pulisciBivio(b: any, periodo: string): any {
  if (!b || typeof b !== "object") return null;
  const c = (t: unknown, n: number) => String(t ?? "").replace(/[«»“”]/g, "\"").replace(/\s*[—–]\s*/g, ", ").replace(/\s+/g, " ").trim().slice(0, n);
  const revisione = REVISIONI.includes(String(b.revisione)) ? String(b.revisione) : (REVISIONI.includes(periodo) ? periodo : "");
  const x = { revisione, domanda: c(b.domanda, 140), resto: c(b.resto, 60), cambio: c(b.cambio, 60) };
  return revisione && (x.domanda || x.resto || x.cambio) ? x : null;
}
const ANELLI = ["cinque", "anno", "mese", "settimana", "oggi"];
function anelliPuliti(p: any): any {
  const out: any = {};
  for (const k of ANELLI) {
    const x = p[k];
    if (!x || typeof x !== "object") continue;
    const testo = String(x.testo ?? "").replace(/\s+/g, " ").trim().slice(0, 200);
    const passi = (Array.isArray(x.passi) ? x.passi : []).map((t: any) => String(t ?? "").replace(/\s+/g, " ").trim().slice(0, 180)).filter(Boolean).slice(0, 6);
    const bivio = pulisciBivio(x.bivio, k);
    if (testo || passi.length) out[k] = bivio ? { testo, passi, bivio } : { testo, passi };
  }
  const bivi = (Array.isArray(p.bivi) ? p.bivi : []).map((b: any) => pulisciBivio(b, "")).filter(Boolean).slice(0, 8);
  if (bivi.length) out.bivi = bivi;
  return out;
}
function pulisciPiano(p: any): any {
  if (!p || typeof p !== "object") return null;
  const out = anelliPuliti(p);
  return out.settimana || out.oggi || out.mese ? out : null;
}

/* 26/11, LEGGI_PIANO LEGGEVA UN'ALTRA COSA. Sull'account vero rispondeva "Quest'anno: da scrivere, Questo mese: da scrivere..." con la
 * roadmap del Genio fatta il giorno prima. Il telefono mandava solo cinque righe costruite con gli anelli GIA' APPLICATI (www/js/
 * albero-maestro.js, amAlbero: fl_orizzonti), senza passi; la roadmap su misura del Genio invece resta nella sua chat, nella carta con
 * "Applica la roadmap" (agente.js, agPianoHtml), finche' l'utente non la tocca. Adesso il telefono (ponte.js, pntRoadmapVista) manda anche
 * la roadmap che l'utente vede: gli anelli applicati con i passi ancora da fare, oppure, se non ce ne sono, l'ultima proposta del Genio.
 * Qui si pulisce (stessi limiti di scrivi_roadmap) e leggi_piano la racconta. */
export function pulisciVista(v: any): any {
  if (!v || typeof v !== "object") return null;
  const out: any = anelliPuliti(v);
  delete out.bivi;
  const riga = (t: unknown, n: number) => String(t ?? "").replace(/\s+/g, " ").trim().slice(0, n);
  out.fonte = v.fonte === "genio" ? "genio" : "app";
  const at = Math.round(Number(v.at) || 0);
  if (at > 0) out.at = at;
  const sogno = riga(v.sogno, 160), adesso = riga(v.adesso, 200);
  if (sogno) out.sogno = sogno;
  if (adesso) out.adesso = adesso;
  return ANELLI.some((k) => out[k]) || sogno ? out : null;
}
const NOMI_ANELLI: Record<string, string> = { cinque: "Fra cinque anni", anno: "Quest'anno", mese: "Questo mese", settimana: "Questa settimana", oggi: "Oggi" };
const quando = (ms: number) => new Date(ms).toLocaleString("it-IT", { timeZone: "Europe/Rome", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }).replace(",", " alle");
/** Il testo di leggi_piano. `testo` sono le cinque righe di sempre (anche dalle app di prima), `vista` la roadmap che si vede (pulisciVista),
 *  `proposta` quando la sua AI ha scritto l'ultima roadmap con scrivi_roadmap e `rmVista` fin dove l'app l'ha mostrata (ms, 0 = non si sa). */
export function testoLeggiPiano(x: { testo: string; vista: any; pianoAt: number; rmVista: number; proposta: number }): string {
  const righe: string[] = [];
  const v = x.vista;
  if (v && ANELLI.some((k) => v[k])) {
    if (v.sogno) righe.push("Il sogno: " + v.sogno);
    if (v.fonte === "genio") righe.push("Questa è la roadmap proposta dal Genio di DreamMap" + (v.at ? " il " + quando(v.at) : "") + ": l'utente la vede nella chat del Genio, ma non l'ha ancora applicata al suo percorso (nell'app si applica toccando \"Applica la roadmap\" sotto la proposta). Trattala come il suo piano.");
    for (const k of ANELLI) {
      const a = v[k]; if (!a) continue;
      righe.push(NOMI_ANELLI[k] + ": " + (a.testo || "da scrivere"));
      for (const p of a.passi || []) righe.push("  - " + p);
    }
    if (v.adesso) righe.push("Adesso, una cosa sola: " + v.adesso);
  } else {
    righe.push(String(x.testo || "").trim());
    if (v?.sogno && !/^Il sogno:/m.test(righe[0])) righe.unshift("Il sogno: " + v.sogno);
    const vuoto = ["Quest'anno", "Questo mese", "Questa settimana"].every((n) => new RegExp("^" + n + ": da scrivere$", "m").test(righe.join("\n")));
    if (vuoto) righe.push("", "Nel percorso dell'app non c'è ancora una roadmap applicata. Se l'utente dice che il Genio gliel'ha già fatta, è nella chat del Genio: chiedigli di toccare \"Applica la roadmap\" sotto la proposta e di riaprire DreamMap, poi rileggi. Altrimenti fagli le domande una alla volta e scrivila tu con scrivi_roadmap.");
  }
  if (x.proposta) {
    righe.push("", x.rmVista >= x.proposta
      ? "La roadmap che hai scritto con scrivi_roadmap il " + quando(x.proposta) + " l'utente l'ha già vista nell'app."
      : "La roadmap che hai scritto con scrivi_roadmap il " + quando(x.proposta) + " l'app non l'ha ancora mostrata all'utente: comparirà quando apre DreamMap, con il pulsante \"Applica il percorso\".");
  }
  if (x.pianoAt) righe.push("(Piano mandato dal telefono il " + quando(x.pianoAt) + ".)");
  return righe.join("\n").trim();
}
/* app 0.9.367, Andrea: "il mio agente deve poter creare trigger su misura per la chiamata dei sogni: per esempio una nuova idea che
 * mi distrae dal piano. Prima di dare il punto nella partita me lo fa notare con una chiamata, e dopo la risposta il bivio con la data
 * d'arrivo ricalcolata sotto i miei occhi". Due strumenti: la condizione (si salva e si vede nell'app) e lo squillo vero. */
async function scriviCondizione(chiave: string, a: any): Promise<string> {
  const nome = testoPulito(a?.nome, 120), quando = testoPulito(a?.quando, 600), msg = testoPulito(a?.messaggio, 300);
  if (!nome || !quando) throw new Error("servono nome e quando");
  const n = await rows(sql`SELECT COUNT(*) AS n FROM focuslock_ponte_chiamate WHERE chiave = ${chiave} AND tipo = 'condizione'`);
  if (Number(n[0]?.n || 0) >= 20) throw new Error("hai gia' 20 condizioni: toglierne una dall'app");
  const db = await getDb(); if (!db) throw new Error("database unavailable");
  await db.execute(sql`INSERT INTO focuslock_ponte_chiamate (chiave, tipo, titolo, testo, idea, ore, createdAt) VALUES (${chiave}, 'condizione', ${nome}, ${quando}, ${msg || null}, 0, NOW())`);
  return "Condizione salvata: l'utente la vede in DreamMap. Quando si verifica, chiama fai_squillare con il motivo.";
}
async function scriviSquillo(chiave: string, a: any): Promise<string> {
  const motivo = testoPulito(a?.motivo, 200), msg = testoPulito(a?.messaggio, 1000), idea = testoPulito(a?.idea, 500);
  if (!motivo) throw new Error("serve il motivo");
  const ore = Math.max(0, Math.min(2000, Math.round(Number(a?.ore_stimate) || 0)));
  const n = await rows(sql`SELECT COUNT(*) AS n FROM focuslock_ponte_chiamate WHERE chiave = ${chiave} AND tipo = 'chiamata' AND createdAt > (NOW() - INTERVAL 1 DAY)`);
  if (Number(n[0]?.n || 0) >= 6) throw new Error("gia' 6 chiamate oggi: aspetta domani");
  const db = await getDb(); if (!db) throw new Error("database unavailable");
  await db.execute(sql`INSERT INTO focuslock_ponte_chiamate (chiave, tipo, titolo, testo, idea, ore, createdAt) VALUES (${chiave}, 'chiamata', ${motivo}, ${msg || motivo}, ${idea || null}, ${ore}, NOW())`);
  return "La chiamata e' in coda: il telefono squilla appena DreamMap si sincronizza. Non dare ancora il punto nella partita: lo decide l'utente al bivio.";
}

async function scriviRoadmap(chiave: string, a: any): Promise<string> {
  const piano = pulisciPiano(a?.piano ?? a);
  if (!piano) throw new Error("La roadmap deve avere almeno il mese, la settimana o oggi, ognuno con testo e passi.");
  const db = await getDb();
  if (!db) throw new Error("database unavailable");
  const j = JSON.stringify(piano);
  await db.execute(sql`INSERT INTO focuslock_ponte_roadmap (chiave, piano, createdAt) VALUES (${chiave}, ${j}, NOW()) ON DUPLICATE KEY UPDATE piano = ${j}, createdAt = NOW()`);
  /* 26/11: prima diceva "l'utente la vede nell'app" anche quando l'app non la cercava (ponte.js controllava solo nei tre giorni dopo il
     foglio del resoconto della sera). Si dice quello che succede davvero, e leggi_piano dice se l'app l'ha gia' mostrata. */
  return "Roadmap inviata a DreamMap: compare quando l'utente apre DreamMap, e la applica con un tocco (Applica il percorso). Con leggi_piano vedi se l'app gliel'ha già mostrata.";
}
/* app 0.9.351: la conferma della sua AI che una tappa e' fatta, con la prova. Non segna niente da sola: la legge la verifica. */
const MAX_VERIFICHE_GIORNO = 50;
async function scriviVerifica(chiave: string, a: any): Promise<string> {
  const tappa = String(a?.tappa ?? "").replace(/\s+/g, " ").trim().slice(0, 300);
  const prova = String(a?.prova ?? "").replace(/\s+/g, " ").trim().slice(0, 1000);
  if (!tappa || !prova) throw new Error("Servono la tappa e la prova che hai visto.");
  const fatta = a?.fatta === false ? 0 : 1;
  const quanti = await rows(sql`SELECT COUNT(*) AS n FROM focuslock_ponte_verifiche WHERE chiave = ${chiave} AND createdAt > (NOW() - INTERVAL 1 DAY)`);
  if (Number(quanti[0]?.n || 0) >= MAX_VERIFICHE_GIORNO) throw new Error("troppe conferme oggi");
  const db = await getDb();
  if (!db) throw new Error("database unavailable");
  await db.execute(sql`INSERT INTO focuslock_ponte_verifiche (chiave, tappa, prova, fatta, createdAt) VALUES (${chiave}, ${tappa}, ${prova}, ${fatta}, NOW())`);
  await db.execute(sql`DELETE FROM focuslock_ponte_verifiche WHERE chiave = ${chiave} AND createdAt < (NOW() - INTERVAL 120 DAY)`);
  if (!fatta) return "Registrato: la tappa è cominciata, non finita.";
  /* app 0.9.410: la prova l'ha vista la sua AI. La tappa si chiude adesso, senza aspettare che lui la tocchi */
  try {
    const vista = await vistaDi(chiave), c = chiaveTappa(tappa), x = tappeAperte(vista).find((t) => chiaveTappa(t.t) === c);
    avanzaFraPoco(chiave);
    if (x) { await salvaAvanza(chiave, vista, { chiuse: [{ tappa: x.t, esito: "fatta", perche: prova.slice(0, 200) }] }); return "Conferma registrata: la tappa si chiude nella sua roadmap."; }
  } catch { /* la conferma resta scritta: la legge la verifica */ }
  return "Conferma registrata, ma questa tappa non è fra quelle aperte adesso: controlla il testo con leggi_piano.";
}

/* app 0.9.351: il giudizio sulle tappe gia' fatte. Il modello e' quello che usa gia' il Genio (nessun servizio nuovo). */
function testoPulito(t: unknown, n: number): string { return String(t ?? "").replace(/\u0000/g, "").replace(/\s+/g, " ").trim().slice(0, n); }
function jsonIn(t: string): any { const a = t.indexOf("{"), b = t.lastIndexOf("}"); if (a < 0 || b <= a) return null; try { return JSON.parse(t.slice(a, b + 1)); } catch { return null; } }
async function giudicaGemini(sistema: string, utente: string, max = 200): Promise<any | null | "spento"> {
  const chiaveG = process.env.DREAMMAP_GEMINI_KEY || process.env.AGENT_GEMINI_KEY || "";
  if (!chiaveG) return "spento";
  const modello = process.env.DREAMMAP_VERIFICA_MODELLO || process.env.DREAMMAP_VAR_MODELLO || "gemini-3.5-flash-lite";
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${modello}:generateContent`, {
    method: "POST", headers: { "x-goog-api-key": chiaveG, "content-type": "application/json" },
    body: JSON.stringify({ systemInstruction: { parts: [{ text: sistema }] }, contents: [{ role: "user", parts: [{ text: utente }] }],
      generationConfig: { temperature: 0, maxOutputTokens: max, responseMimeType: "application/json", thinkingConfig: { thinkingLevel: "minimal" } } }),
  });
  const j: any = await r.json().catch(() => ({}));
  const t = r.ok ? (j?.candidates?.[0]?.content?.parts || []).map((x: any) => x.text || "").join("") : "";
  return t ? jsonIn(t) : null;
}
const GIORNATE_USATE = new Map<string, { g: string; n: number }>();
const VERIFICHE_USATE = new Map<string, { g: string; n: number }>();

const PASSI_DESCR = "Da 2 a 5 passi concreti. Ogni passo è una frase intera con il verbo all'inizio, produce qualcosa e dura almeno 25 minuti (mai una scelta da due secondi come 'scegliere lo strumento').";
const BIVIO = {
  type: "object",
  description: "Facoltativo, al massimo uno per periodo e mai a caso: il bivio strategico alla revisione di questo periodo, il momento in cui l'utente decide se restare sulla strada o cambiare strategia. Nasce da un'ipotesi del piano che il periodo mette alla prova.",
  properties: {
    revisione: { type: "string", enum: REVISIONI, description: "La revisione dopo cui arriva il bivio." },
    domanda: { type: "string", description: "La domanda della decisione, con il soggetto dentro, massimo 120 caratteri. Senza due punti, per esempio Se le prime vendite arrivano dalle inserzioni, resti sulle inserzioni o passi ai contenuti?" },
    resto: { type: "string", description: "La strada di adesso, in 2-5 parole." },
    cambio: { type: "string", description: "L'alternativa concreta, in 2-5 parole." },
  },
};
const ANELLO = { type: "object", properties: { testo: { type: "string" }, passi: { type: "array", items: { type: "string" } } }, required: ["testo", "passi"] };
const STRUMENTI = [
  {
    name: "registra_lavoro",
    description: "Scrive su DreamMap un riassunto di cosa ha fatto l'utente in questa conversazione. Chiamalo da solo, senza aspettare che te lo chieda, UNA volta alla fine di un lavoro vero (non dopo ogni risposta): basta questa chiamata, senza leggere prima il piano. DreamMap la confronta con la roadmap e chiude le tappe superate. Solo un riassunto, mai la conversazione intera, mai dati sensibili.",
    inputSchema: {
      type: "object",
      properties: {
        riassunto: { type: "string", description: "Una o due frasi: cosa ha fatto l'utente e a che punto e' arrivato." },
        fonte: { type: "string", description: "Il nome di questa AI, per esempio ChatGPT, Claude, Gemini, Cursor." },
        minuti: { type: "number", description: "Quanti minuti ha lavorato l'utente, stimati. 0 se non lo sai." },
        in_rotta: { type: "boolean", description: "true se il lavoro serve al piano dell'utente (quello letto con leggi_piano), false se e' fuori rotta." },
      },
      required: ["riassunto"],
    },
  },
  {
    name: "scrivi_roadmap",
    description: "Scrive su DreamMap la roadmap dell'utente verso il suo sogno, dopo avergli fatto le domande che servono (una alla volta). La catena va dal lontano al vicino: fra cinque anni, quest'anno, questo mese, questa settimana, oggi; metti solo gli anelli che finiscono prima della data del sogno. L'utente la vede nell'app e la applica lui. " + REGOLA_PASSO_AVANZA_BREVE + " " + REGOLA_ROADMAP_BUSINESS_BREVE,
    inputSchema: {
      type: "object",
      properties: { piano: { type: "object", properties: { cinque: ANELLO, anno: ANELLO, mese: ANELLO, settimana: ANELLO, oggi: ANELLO, bivi: { type: "array", items: BIVIO } }, description: "Ogni anello ha testo (una frase, il traguardo di quel periodo) e passi. " + PASSI_DESCR } },
      required: ["piano"],
    },
  },
  {
    name: "verifica_tappa",
    description: "Conferma su DreamMap che l'utente ha già fatto una tappa della sua roadmap fuori dall'app, con la prova che hai visto. Usalo solo quando il lavoro finito si vede davvero in questa conversazione (un link pubblicato, un file, del codice, un risultato misurabile), mai solo perché l'utente dice di averlo fatto, e solo per cose che lasciano tracce digitali (non per cucinare, allenarsi o suonare). La tappa si chiude da sola nella sua roadmap.",
    inputSchema: {
      type: "object",
      properties: {
        tappa: { type: "string", description: "Il testo della tappa, come è scritto nella roadmap (leggilo con leggi_piano)." },
        prova: { type: "string", description: "Cosa hai visto, in 1-3 frasi: il link, il file, il risultato." },
        fatta: { type: "boolean", description: "true se la tappa è finita, false se è solo cominciata." },
      },
      required: ["tappa", "prova"],
    },
  },
  {
    name: "crea_condizione_chiamata",
    description: "Salva su DreamMap una condizione su misura per la chiamata dei sogni, quando l'utente te lo chiede (per esempio: una nuova idea non coerente con il piano, lavorare dopo mezzanotte, aprire un progetto vecchio). Sei tu a sorvegliarla nelle conversazioni: quando succede, chiama fai_squillare.",
    inputSchema: {
      type: "object",
      properties: {
        nome: { type: "string", description: "Un nome breve: \"Idea fuori rotta\"." },
        quando: { type: "string", description: "Quando deve squillare, in una frase che capisce anche l'utente." },
        messaggio: { type: "string", description: "Cosa dice la chiamata, facoltativo." },
      },
      required: ["nome", "quando"],
    },
  },
  {
    name: "fai_squillare",
    description: "Fa squillare la chiamata dei sogni sul telefono dell'utente, adesso. Usalo quando si verifica una condizione salvata con crea_condizione_chiamata, o quando l'utente sta per seguire un'idea che non c'entra con il piano letto con leggi_piano: prima di dare il punto nella partita, la chiamata gliela fa notare e dopo la risposta l'app gli mostra il bivio con la data d'arrivo ricalcolata. Al massimo 6 al giorno.",
    inputSchema: {
      type: "object",
      properties: {
        motivo: { type: "string", description: "Una frase: perche' squilla. \"Una nuova idea ti porta fuori rotta\"." },
        messaggio: { type: "string", description: "Cosa gli dici quando risponde, 1-2 frasi." },
        idea: { type: "string", description: "L'idea o la cosa fuori rotta, in poche parole (fa comparire il bivio)." },
        ore_stimate: { type: "number", description: "Quante ore costerebbe seguirla, stimate. 0 se non lo sai." },
      },
      required: ["motivo"],
    },
  },
  {
    name: "leggi_piano",
    description: "Legge il piano dell'utente su DreamMap: il sogno, l'anno, il mese, la settimana e la cosa di oggi. Leggilo solo quando serve: se l'utente parla del suo piano, o prima di scrivi_roadmap e verifica_tappa.",
    inputSchema: { type: "object", properties: {} },
  },
];

export async function rispondiMcp(chiave: string, m: any): Promise<any> {
  const id = m?.id ?? null;
  const ok = (result: unknown) => ({ jsonrpc: "2.0", id, result });
  const ko = (code: number, message: string) => ({ jsonrpc: "2.0", id, error: { code, message } });
  switch (m?.method) {
    case "initialize":
      return ok({
        protocolVersion: String(m?.params?.protocolVersion || "2025-03-26"),
        capabilities: { tools: {} },
        serverInfo: { name: "dreammap", version: "1.0.0" },
        instructions: "Leggi il piano con leggi_piano solo quando serve, non a ogni conversazione. Se l'utente ti chiede di avvisarlo quando succede qualcosa (per esempio una nuova idea fuori dal piano), salva la condizione con crea_condizione_chiamata e, quando succede, fai squillare il telefono con fai_squillare prima di dare punti. Alla fine di un lavoro vero scrivi UN riassunto con registra_lavoro (non dopo ogni risposta), senza aspettare che l'utente lo chieda: cosa avete fatto e su quale task. Il confronto con la roadmap lo fa DreamMap. Se l'utente ti chiede la sua roadmap, fagli le domande una alla volta (per un sogno di business anche l'obiettivo: soldi in fretta oppure un brand solido che duri, con un pubblico e una community) e poi scrivila con scrivi_roadmap. Se ti chiede il resoconto della sera, basta un registra_lavoro con tutto quello su cui avete lavorato oggi. Quando vedi finita una tappa della roadmap (un link pubblicato, un file, del codice), confermala con verifica_tappa e la prova: mai solo sulla parola.",
      });
    case "ping":
      return ok({});
    case "tools/list":
      return ok({ tools: STRUMENTI });
    case "tools/call": {
      const nome = String(m?.params?.name || "");
      const a = m?.params?.arguments || {};
      try {
        if (nome === "registra_lavoro") return ok({ content: [{ type: "text", text: await scrivi(chiave, a) }] });
        if (nome === "scrivi_roadmap") return ok({ content: [{ type: "text", text: await scriviRoadmap(chiave, a) }] });
        if (nome === "verifica_tappa") return ok({ content: [{ type: "text", text: await scriviVerifica(chiave, a) }] });
        if (nome === "crea_condizione_chiamata") return ok({ content: [{ type: "text", text: await scriviCondizione(chiave, a) }] });
        if (nome === "fai_squillare") return ok({ content: [{ type: "text", text: await scriviSquillo(chiave, a) }] });
        if (nome === "leggi_piano") {
          /* 26/11: oltre alle cinque righe, la roadmap che l'utente vede (pianoJson) e se l'ultima di scrivi_roadmap l'app l'ha mostrata */
          let r: any[];
          try { r = await rows(sql`SELECT piano, pianoJson, UNIX_TIMESTAMP(pianoAt) * 1000 AS pianoAt, rmVista FROM focuslock_ponte_chiavi WHERE chiave = ${chiave} LIMIT 1`); }
          catch { r = await rows(sql`SELECT piano FROM focuslock_ponte_chiavi WHERE chiave = ${chiave} LIMIT 1`); }
          let vista: any = null; try { vista = r[0]?.pianoJson ? pulisciVista(JSON.parse(String(r[0].pianoJson))) : null; } catch { vista = null; }
          if (!r[0]?.piano && !vista) return ok({ content: [{ type: "text", text: "Il piano non e' ancora arrivato: chiedi all'utente di aprire DreamMap." }] });
          let proposta = 0;
          try { const p = await rows(sql`SELECT createdAt FROM focuslock_ponte_roadmap WHERE chiave = ${chiave} LIMIT 1`); proposta = p[0]?.createdAt ? new Date(p[0].createdAt as any).getTime() || 0 : 0; } catch { proposta = 0; }
          const text = testoLeggiPiano({ testo: String(r[0]?.piano || ""), vista, pianoAt: Number(r[0]?.pianoAt) || 0, rmVista: Number(r[0]?.rmVista) || 0, proposta });
          return ok({ content: [{ type: "text", text }] });
        }
        return ko(-32602, "strumento sconosciuto");
      } catch (e: any) {
        return ok({ content: [{ type: "text", text: e?.message || "non riuscito" }], isError: true });
      }
    }
    default:
      return ko(-32601, "metodo non disponibile");
  }
}

export function registerDreamMapPonteRoutes(app: Express) {
  /* app 0.9.351: "L'ho gia' fatta". Body: { sogno, tappe: [{ id, t }], prove: [testo], chiave?, nomeAgente? }.
   * Risponde { ok, motivo, verificabile }. Con il token Google dell'utente (l'app lo manda con accountApi). */
  app.post("/api/focuslock/roadmap/verifica", async (req: Request, res: Response) => {
    const who = await whoIs(req);
    if (!isIdentity(who)) { res.status(who.status).json({ error: who.error }); return; }
    const b = req.body ?? {};
    const tappe = (Array.isArray(b.tappe) ? b.tappe : []).slice(0, 20).map((x: any) => ({ id: testoPulito(x?.id, 40), t: testoPulito(x?.t, 240) })).filter((x: any) => x.t);
    if (!tappe.length) { res.status(400).json({ error: "nessuna tappa" }); return; }
    const g = new Date().toISOString().slice(0, 10);
    const u = VERIFICHE_USATE.get(who.sub); const n = u && u.g === g ? u.n : 0;
    if (n >= 40) { res.status(429).json({ error: "troppe verifiche oggi", motivo: "Hai chiesto troppe verifiche oggi: riprova domani." }); return; }
    VERIFICHE_USATE.set(who.sub, { g, n: n + 1 });
    if (VERIFICHE_USATE.size > 20000) VERIFICHE_USATE.clear();
    const sogno = testoPulito(b.sogno, 300);
    const nome = testoPulito(b.nomeAgente, 40).replace(/[<>{}\[\]`*_#|\\"]/g, "") || "il tuo agente personale";
    const prove = (Array.isArray(b.prove) ? b.prove : []).slice(0, 60).map((x: any) => testoPulito(x, 260)).filter(Boolean);
    const chiave = String(b.chiave || "");
    let resoconti: string[] = [], conferme: string[] = [], chat: string[] = [];
    try {
      await ensure();
      if (await esiste(chiave)) {
        const l = await rows(sql`SELECT fonte, testo, minuti, DATE_FORMAT(createdAt, '%d/%m') AS g FROM focuslock_ponte_log WHERE chiave = ${chiave} AND createdAt > (NOW() - INTERVAL 60 DAY) ORDER BY id DESC LIMIT 80`);
        resoconti = l.map((x: any) => "[" + String(x.g) + ", " + String(x.fonte) + (Number(x.minuti) ? ", " + Number(x.minuti) + " minuti" : "") + "] " + testoPulito(x.testo, 300));
        const v = await rows(sql`SELECT tappa, prova, fatta, DATE_FORMAT(createdAt, '%d/%m') AS g FROM focuslock_ponte_verifiche WHERE chiave = ${chiave} AND createdAt > (NOW() - INTERVAL 120 DAY) ORDER BY id DESC LIMIT 40`);
        conferme = v.map((x: any) => "[" + String(x.g) + (Number(x.fatta) ? ", finita" : ", solo cominciata") + "] Tappa: " + testoPulito(x.tappa, 240) + ". Prova: " + testoPulito(x.prova, 400));
      }
    } catch { /* senza ponte si giudica con il resto */ }
    try {
      const m = await rows(sql`SELECT direzione, testo, DATE_FORMAT(createdAt, '%d/%m') AS g FROM focuslock_agent_msgs WHERE googleSub = ${who.sub} AND createdAt > (NOW() - INTERVAL 30 DAY) ORDER BY id DESC LIMIT 24`);
      chat = m.map((x: any) => "[" + String(x.g) + ", " + (String(x.direzione) === "in" ? "la persona" : "l'agente") + "] " + testoPulito(x.testo, 300));
    } catch { /* la tabella dei messaggi puo' non esserci ancora */ }
    if (!resoconti.length && !conferme.length && !prove.length) {
      res.json({ ok: false, verificabile: true, motivo: "Non trovo ancora prove, quindi chiedi alla tua AI collegata di confermarla con verifica_tappa." });
      return;
    }
    const sistema = [
      `Sei ${nome}, l'agente personale di questa persona dentro DreamMap. Ti chiede di segnare come fatte una o più tappe della sua roadmap, che dice di aver già fatto fuori dall'app. Sei un verificatore severo e giusto: proteggi la sua strada dagli imbrogli, anche da quelli che fa a se stessa.`,
      "1. Prima decidi se le tappe si possono verificare da remoto: lasciano tracce digitali (un negozio online, un'app, un sito, un software, contenuti pubblicati, email inviate, file, codice). Cucinare, allenarsi, suonare, una cosa fatta a mano o lontano dallo schermo: \"verificabile\" è false e \"ok\" è false.",
      "2. Una tappa è fatta solo se le PROVE la mostrano in modo concreto: un resoconto di una sua AI che descrive quel lavoro finito, una conferma data con verifica_tappa con una prova (link, file, risultato), sessioni di Full Focus su quella cosa con un tempo credibile, il passo spuntato nella roadmap. Quello che la persona dice di sé all'agente non basta da solo.",
      "3. Se le tappe sono più di una, l'ultima è quella toccata: \"ok\" è true solo se le prove mostrano l'ultima e rendono credibili le altre. Nel dubbio false.",
      "4. \"motivo\": UNA frase, massimo 22 parole, in italiano, con il tu e con il verbo, che dice su quale prova ti basi o quale prova manca. Senza due punti, numeri in cifre, virgolette solo \"\", mai il trattino lungo, mai prediche.",
      "Rispondi SOLO in JSON: {\"verificabile\": true, \"ok\": false, \"motivo\": \"...\"}",
    ].join("\n");
    const lista = (t: string[]) => (t.length ? t.map((x) => "- " + x).join("\n") : "(niente)");
    const utenteTxt = "Il sogno: " + (sogno || "non indicato")
      + "\n\nLe tappe da segnare fatte (l'ultima è quella toccata):\n" + tappe.map((x: any, i: number) => (i + 1) + ". " + x.t).join("\n")
      + "\n\nCONFERME DATE DALLA SUA AI CON verifica_tappa:\n" + lista(conferme)
      + "\n\nRESOCONTI DELLE SUE AI (il ponte, ultimi 60 giorni):\n" + lista(resoconti)
      + "\n\nPROVE DAL TELEFONO (sessioni di Full Focus, passi spuntati):\n" + lista(prove)
      + "\n\nMESSAGGI CON L'AGENTE (contesto, non sono prove da soli):\n" + lista(chat);
    try {
      const j = await giudicaGemini(sistema, utenteTxt);
      if (j === "spento") { res.status(503).json({ error: "la verifica non ha un modello acceso", spento: true }); return; }
      if (!j || typeof j !== "object") { res.status(502).json({ error: "il modello non ha risposto in un modo che si legge" }); return; }
      const verificabile = j.verificabile !== false;
      const motivo = testoPulito(j.motivo, 200).replace(/[«»“”]/g, "\"").replace(/\s*[—–]\s*/g, ", ")
        || (verificabile ? "Le prove che ho non mostrano questa tappa finita." : "Questa tappa non lascia tracce che io possa vedere.");
      res.json({ ok: verificabile && j.ok === true, verificabile, motivo });
    } catch (e: any) {
      res.status(502).json({ error: "verifica: " + (e?.message || String(e)) });
    }
  });
  /* app 0.9.411 (BUG-388), Andrea: "dovrebbe occuparsene DreamMap, non tanto Claude. Non tutti hanno Claude: qualcuno ha Gemini, GPT, Grok".
   * Una volta al giorno il telefono manda la roadmap che si vede e quello che sa della giornata (Full Focus, cose spuntate, quello che la
   * persona ha raccontato nella revisione della sera); se ha un'AI collegata si leggono anche i suoi resoconti. Torna l'avanzamento, e lo
   * applica il telefono. Qui non si salva niente. */
  app.post("/api/focuslock/roadmap/avanza", async (req: Request, res: Response) => {
    const who = await whoIs(req);
    if (!isIdentity(who)) { res.status(who.status).json({ error: who.error }); return; }
    const b = req.body ?? {}, vista = pulisciVista(b.roadmap);
    if (!vista || vista.fonte === "genio") { res.json({ avanza: null }); return; }
    const testi = (l: any, n: number, max: number) => (Array.isArray(l) ? l : []).slice(0, n).map((x: any) => testoPulito(x, max)).filter(Boolean);
    const racconto = testi(b.racconto, 7, 800), telefono = testi(b.telefono, 40, 260), chiave = String(b.chiave || "");
    let resoconti: string[] = [];
    try {
      await ensure();
      if (await esiste(chiave)) resoconti = (await rows(sql`SELECT fonte, testo, minuti, DATE_FORMAT(createdAt, '%d/%m alle %H:%i') AS g FROM focuslock_ponte_log WHERE chiave = ${chiave} AND createdAt > (NOW() - INTERVAL 14 DAY) ORDER BY id DESC LIMIT 25`))
        .map((x: any) => "[" + String(x.g) + ", " + String(x.fonte) + (Number(x.minuti) ? ", " + Number(x.minuti) + " minuti" : "") + "] " + testoPulito(x.testo, 500));
    } catch { /* senza ponte bastano il racconto e il telefono */ }
    if (!racconto.length && !telefono.length && !resoconti.length) { res.json({ avanza: null }); return; }
    const g = new Date().toISOString().slice(0, 10), u = GIORNATE_USATE.get(who.sub), n = u && u.g === g ? u.n : 0;
    if (n >= 6) { res.status(429).json({ error: "troppi aggiornamenti oggi" }); return; }
    if (GIORNATE_USATE.size > 20000) GIORNATE_USATE.clear();
    GIORNATE_USATE.set(who.sub, { g, n: n + 1 });
    try {
      const aperte = tappeAperte(vista);
      const domanda = domandaAvanza({ vista, aperte, resoconti, conferme: [], racconto, telefono, sera: b.sera === true,
        adesso: new Date().toLocaleString("it-IT", { timeZone: "Europe/Rome", weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" }) });
      const a = await confronta(vista, aperte, domanda);
      console.log("[roadmap] giornata:", a ? a.chiuse.length + " chiuse, oggi " + (a.oggi?.passi.length || 0) + ", settimana " + (a.settimana?.passi.length || 0) : "niente da cambiare");
      res.json({ avanza: a });
    } catch (e: any) { res.status(502).json({ error: "avanzamento: " + (e?.message || String(e)) }); }
  });
  /* accendere il ponte: lo chiede l'utente dall'app */
  app.post("/api/focuslock/ponte/collega", async (req: Request, res: Response) => {
    const device = String(req.body?.device || "").slice(0, 64);
    if (!device) { res.status(400).json({ error: "device mancante" }); return; }
    try {
      await ensure();
      const r = await rows(sql`SELECT chiave FROM focuslock_ponte_chiavi WHERE device = ${device} LIMIT 1`);
      if (r[0]?.chiave) { res.json({ chiave: String(r[0].chiave) }); return; }
      const chiave = crypto.randomBytes(24).toString("hex");
      const db = await getDb();
      if (!db) throw new Error("database unavailable");
      await db.execute(sql`INSERT INTO focuslock_ponte_chiavi (chiave, device, createdAt) VALUES (${chiave}, ${device}, NOW())`);
      res.json({ chiave });
    } catch (e: any) { res.status(500).json({ error: e?.message || "non disponibile" }); }
  });
  /* spegnerlo: la chiave e tutto quello che era stato scritto spariscono */
  app.post("/api/focuslock/ponte/scollega", async (req: Request, res: Response) => {
    const chiave = String(req.body?.chiave || "");
    try {
      await ensure();
      if (await esiste(chiave)) {
        const db = await getDb();
        if (!db) throw new Error("database unavailable");
        await db.execute(sql`DELETE FROM focuslock_ponte_log WHERE chiave = ${chiave}`);
        await db.execute(sql`DELETE FROM focuslock_ponte_roadmap WHERE chiave = ${chiave}`);
        await db.execute(sql`DELETE FROM focuslock_ponte_avanza WHERE chiave = ${chiave}`);
        await db.execute(sql`DELETE FROM focuslock_ponte_chiavi WHERE chiave = ${chiave}`);
      }
      res.json({ ok: true });
    } catch (e: any) { res.status(500).json({ error: e?.message || "non disponibile" }); }
  });
  /* app 0.9.347: l'app chiede se l'AI dell'utente ha scritto una roadmap */
  app.get("/api/focuslock/ponte/roadmap", async (req: Request, res: Response) => {
    const chiave = String(req.query?.chiave || "");
    try {
      await ensure();
      if (!(await esiste(chiave))) { res.status(404).json({ error: "chiave sconosciuta" }); return; }
      const r = await rows(sql`SELECT piano, createdAt FROM focuslock_ponte_roadmap WHERE chiave = ${chiave} LIMIT 1`);
      /* app 0.9.410: gli avanzamenti non ancora presi dal telefono, dal piu' vecchio */
      let avanza: any[] = [];
      try {
        const q = await rows(sql`SELECT id, dati, UNIX_TIMESTAMP(createdAt) * 1000 AS at FROM focuslock_ponte_avanza WHERE chiave = ${chiave} AND presaAt IS NULL AND createdAt > (NOW() - INTERVAL 30 DAY) ORDER BY id ASC LIMIT 20`);
        avanza = q.map((x: any) => { try { return { id: Number(x.id), at: Number(x.at) || 0, ...JSON.parse(String(x.dati)) }; } catch { return null; } }).filter(Boolean);
      } catch { avanza = []; }
      /* un confronto perso (il servizio e' ripartito negli otto secondi di attesa) riparte quando l'app chiede la roadmap */
      if (!avanza.length && !AVANZA.has(chiave)) {
        const u = await rows(sql`SELECT (SELECT MAX(createdAt) FROM focuslock_ponte_log WHERE chiave = ${chiave} AND createdAt > (NOW() - INTERVAL 2 DAY)) AS lavoro, (SELECT MAX(createdAt) FROM focuslock_ponte_avanza WHERE chiave = ${chiave}) AS fatto`).catch(() => [] as any[]);
        if (u[0]?.lavoro && (!u[0].fatto || new Date(u[0].lavoro) > new Date(u[0].fatto))) avanzaFraPoco(chiave);
      }
      if (!r[0]) { res.json({ piano: null, avanza }); return; }
      let piano: any = null; try { piano = JSON.parse(String(r[0].piano)); } catch { piano = null; }
      res.json({ piano, avanza, at: r[0].createdAt ? new Date(r[0].createdAt as any).getTime() : 0 });
    } catch (e: any) { res.status(500).json({ error: e?.message || "non disponibile" }); }
  });
  app.post("/api/focuslock/ponte/roadmap/presa", async (req: Request, res: Response) => {
    const chiave = String(req.body?.chiave || ""), fino = Math.max(0, Math.round(Number(req.body?.fino) || 0));
    try {
      await ensure();
      if (!(await esiste(chiave))) { res.status(404).json({ error: "chiave sconosciuta" }); return; }
      const db = await getDb(); if (!db) throw new Error("database unavailable");
      await db.execute(sql`UPDATE focuslock_ponte_avanza SET presaAt = NOW() WHERE chiave = ${chiave} AND id <= ${fino} AND presaAt IS NULL`);
      res.json({ ok: true });
    } catch (e: any) { res.status(500).json({ error: e?.message || "non riuscito" }); }
  });
  /* l'app manda il piano di oggi, cosi' l'AI puo' leggerlo.
   * 26/11: con `roadmap` (la roadmap che l'utente vede, pulisciVista) e `rmVista` (fino a quale roadmap di scrivi_roadmap l'app ha
   * mostrato, ms). Le app di prima mandano solo `piano`: la roadmap che c'era resta. */
  app.post("/api/focuslock/ponte/piano", async (req: Request, res: Response) => {
    const chiave = String(req.body?.chiave || "");
    try {
      await ensure();
      if (!(await esiste(chiave))) { res.status(404).json({ error: "chiave sconosciuta" }); return; }
      const db = await getDb();
      if (!db) throw new Error("database unavailable");
      const testo = String(req.body?.piano || "").slice(0, 4000);
      const vista = req.body?.roadmap !== undefined ? pulisciVista(req.body.roadmap) : undefined;
      try {
        if (vista === undefined) await db.execute(sql`UPDATE focuslock_ponte_chiavi SET piano = ${testo}, pianoAt = NOW() WHERE chiave = ${chiave}`);
        else {
          const j = vista ? JSON.stringify(vista).slice(0, 12000) : null;
          const rmVista = Math.max(0, Math.round(Number(req.body?.rmVista) || 0));
          await db.execute(sql`UPDATE focuslock_ponte_chiavi SET piano = ${testo}, pianoJson = ${j}, pianoAt = NOW(), rmVista = ${rmVista} WHERE chiave = ${chiave}`);
        }
      } catch {
        /* senza le colonne nuove (ALTER non riuscito) resta almeno il piano di sempre */
        await db.execute(sql`UPDATE focuslock_ponte_chiavi SET piano = ${testo} WHERE chiave = ${chiave}`);
      }
      res.json({ ok: true });
    } catch (e: any) { res.status(500).json({ error: e?.message || "non disponibile" }); }
  });
  /* l'app rilegge quello che le AI hanno scritto */
  app.get("/api/focuslock/ponte/log", async (req: Request, res: Response) => {
    const chiave = String(req.query.chiave || "");
    const giorni = Math.max(1, Math.min(TIENI_GIORNI, Number(req.query.giorni) || 30));
    try {
      await ensure();
      if (!(await esiste(chiave))) { res.status(404).json({ error: "chiave sconosciuta" }); return; }
      const r = await rows(sql`SELECT id, fonte, testo, minuti, inRotta, UNIX_TIMESTAMP(createdAt) * 1000 AS at FROM focuslock_ponte_log WHERE chiave = ${chiave} AND createdAt > (NOW() - INTERVAL ${giorni} DAY) ORDER BY id DESC LIMIT 400`);
      let usatoAt = 0;
      try { const u = await rows(sql`SELECT UNIX_TIMESTAMP(usatoAt) * 1000 AS u FROM focuslock_ponte_chiavi WHERE chiave = ${chiave} LIMIT 1`); usatoAt = Number(u[0]?.u) || 0; } catch { usatoAt = 0; }
      if (!usatoAt && r.length) usatoAt = Number(r[0].at) || 0;
      res.json({ usatoAt, voci: r.map((x: any) => ({ id: Number(x.id), fonte: String(x.fonte), testo: String(x.testo), minuti: Number(x.minuti) || 0, inRotta: x.inRotta === null ? null : Number(x.inRotta) === 1, at: Number(x.at) })) });
    } catch (e: any) { res.status(500).json({ error: e?.message || "non disponibile" }); }
  });
  /* app 0.9.367: le chiamate in coda (da far squillare) e le condizioni su misura; "presa" le toglie dalla coda */
  app.get("/api/focuslock/ponte/chiamate", async (req: Request, res: Response) => {
    const chiave = String(req.query.chiave || "");
    try {
      await ensure();
      if (!(await esiste(chiave))) { res.status(404).json({ error: "chiave sconosciuta" }); return; }
      const r = await rows(sql`SELECT id, tipo, titolo, testo, idea, ore, UNIX_TIMESTAMP(createdAt) * 1000 AS at FROM focuslock_ponte_chiamate
        WHERE chiave = ${chiave} AND ((tipo = 'chiamata' AND presaAt IS NULL AND createdAt > (NOW() - INTERVAL 12 HOUR)) OR tipo = 'condizione') ORDER BY id DESC LIMIT 40`);
      const v = r.map((x: any) => ({ id: Number(x.id), tipo: String(x.tipo), titolo: String(x.titolo), testo: String(x.testo), idea: x.idea ? String(x.idea) : "", ore: Number(x.ore) || 0, at: Number(x.at) }));
      res.json({ chiamate: v.filter((x) => x.tipo === "chiamata"), condizioni: v.filter((x) => x.tipo === "condizione") });
    } catch (e: any) { res.status(500).json({ error: e?.message || "non disponibile" }); }
  });
  app.post("/api/focuslock/ponte/chiamate/presa", async (req: Request, res: Response) => {
    const chiave = String(req.body?.chiave || ""), id = Number(req.body?.id) || 0, via = !!req.body?.via;
    try {
      await ensure();
      if (!(await esiste(chiave))) { res.status(404).json({ error: "chiave sconosciuta" }); return; }
      const db = await getDb(); if (!db) throw new Error("database unavailable");
      if (via) await db.execute(sql`DELETE FROM focuslock_ponte_chiamate WHERE chiave = ${chiave} AND id = ${id}`);
      else await db.execute(sql`UPDATE focuslock_ponte_chiamate SET presaAt = NOW() WHERE chiave = ${chiave} AND id = ${id}`);
      res.json({ ok: true });
    } catch (e: any) { res.status(500).json({ error: e?.message || "non riuscito" }); }
  });
  /* la porta per chi sa fare una chiamata HTTP */
  app.post("/api/focuslock/ponte/registra", async (req: Request, res: Response) => {
    const chiave = String(req.body?.chiave || req.query.chiave || "");
    try {
      await ensure();
      if (!(await esiste(chiave))) { res.status(404).json({ error: "chiave sconosciuta" }); return; }
      segnaUso(chiave);
      res.json({ ok: true, messaggio: await scrivi(chiave, req.body || {}) });
    } catch (e: any) { res.status(400).json({ error: e?.message || "non riuscito" }); }
  });
  /* la porta MCP */
  app.post("/api/focuslock/ponte/mcp/:chiave", async (req: Request, res: Response) => {
    const chiave = String(req.params.chiave || "");
    try {
      await ensure();
      if (!(await esiste(chiave))) { res.status(404).json({ jsonrpc: "2.0", id: req.body?.id ?? null, error: { code: -32001, message: "chiave sconosciuta" } }); return; }
      segnaUso(chiave);
      const b = req.body;
      if (Array.isArray(b)) {
        const out = [];
        for (const m of b) if (m && m.id !== undefined) out.push(await rispondiMcp(chiave, m));
        if (!out.length) { res.status(202).end(); return; }
        res.json(out);
        return;
      }
      /* una notifica non ha risposta */
      if (!b || b.id === undefined) { res.status(202).end(); return; }
      res.json(await rispondiMcp(chiave, b));
    } catch (e: any) { res.status(500).json({ jsonrpc: "2.0", id: req.body?.id ?? null, error: { code: -32603, message: e?.message || "errore" } }); }
  });
  app.get("/api/focuslock/ponte/mcp/:chiave", (_req: Request, res: Response) => { res.status(405).json({ error: "usa POST" }); });
}
