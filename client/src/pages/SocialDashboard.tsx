import { useState } from "react";
import { Bar, BarChart, CartesianGrid, ComposedChart, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Download, Loader2, RefreshCw, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { trpc } from "@/lib/trpc";
import type { Dashboard } from "../../../server/socialDashboard";
import { AvvisoInstagram, dataBreve, immagine, numero, PIATTAFORME, Riquadro } from "@/components/social/comuni";

// Palette controllata su fondo scuro con il validatore (contrasto e daltonismo).
const BLU = "#338ced";
const VERDE = "#00a888";
const CHIARO = "oklch(0.78 0.015 260)"; // il periodo prima: una linea, cosi' le barre restano leggibili
const RIGA = "oklch(0.22 0.015 260)";
const ASSE = { fontSize: 12, fill: "oklch(0.65 0.02 260)" };

const PERIODI = [["7", "7 giorni"], ["30", "30 giorni"], ["90", "90 giorni"], ["365", "Un anno"], ["0", "Sempre"]] as const;

const segno = (n: number) => `${n > 0 ? "+" : ""}${numero(n)}`;
const giornoBreve = (g: string) => dataBreve(`${g}T12:00:00Z`);
const volte = (n: number | null) => (n == null ? "–" : `${n.toLocaleString("it-IT", { maximumFractionDigits: 1 })}x`);

type Dati = Dashboard;

export default function SocialDashboard() {
  const utils = trpc.useUtils();
  const [canale, setCanale] = useState("tutti");
  const [giorni, setGiorni] = useState("30");
  const channelId = canale === "tutti" ? undefined : Number(canale);
  const canali = trpc.watchlist.list.useQuery();
  const q = trpc.watchlist.dashboard.useQuery({ channelId, giorni: Number(giorni) }, { placeholderData: (p) => p });
  const aggiorna = trpc.watchlist.refresh.useMutation({
    onSuccess: (r) => {
      utils.watchlist.invalidate();
      if ("refreshed" in r) toast.success(`${r.refreshed} canali aggiornati${r.fermi ? `, ${r.fermi} fermi` : ""}`);
      else if (r.fermo || r.error) toast.warning(r.fermo ?? r.error);
      else toast.success(`${r.videosStored} post aggiornati`);
    },
    onError: (e) => toast.error(e.message),
  });
  const d = q.data;

  const scarica = () => {
    if (!d) return;
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([JSON.stringify(d, null, 2)], { type: "application/json" }));
    a.download = `dashboard-social-${d.periodo.a}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <div className="space-y-6 max-w-6xl mx-auto">
      <header className="flex flex-wrap items-center gap-5">
        <h1 className="hidden sm:block text-2xl font-extrabold mr-auto">Dashboard social</h1>
        <div className="flex gap-2 w-full sm:w-auto">
          <Select value={canale} onValueChange={setCanale}>
            <SelectTrigger className="flex-1 sm:w-56 min-w-0 !h-11" aria-label="Canale"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="tutti">Tutti i canali</SelectItem>
              {canali.data?.map((c) => <SelectItem key={c.id} value={String(c.id)}><span className="block max-w-[60vw] sm:max-w-72 truncate">{PIATTAFORME[c.platform]?.label} · @{c.handle}</span></SelectItem>)}
            </SelectContent>
          </Select>
          <Select value={giorni} onValueChange={setGiorni}>
            <SelectTrigger className="w-32 !h-11" aria-label="Periodo"><SelectValue /></SelectTrigger>
            <SelectContent>{PERIODI.map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}</SelectContent>
          </Select>
        </div>
      </header>

      <AvvisoInstagram />

      {q.error && <Riquadro><p className="text-sm">I numeri non sono arrivati. Riprova fra poco.</p></Riquadro>}
      {!d && !q.error && (
        <div className="h-40 flex items-center justify-center"><Loader2 className="w-6 h-6 animate-spin text-muted-foreground" aria-label="Sto leggendo i numeri" /></div>
      )}

      {d && (
        <>
          <Numeri d={d} />
          <GraficoViste d={d} />
          <GraficoFollower d={d} />
          {channelId && <Recenti d={d} />}
          <Migliori d={d} />
          <CosaFunziona d={d} />
          <RapportoAi key={canale} channelId={channelId ?? null} />
          <div className="flex flex-wrap justify-center gap-2 pb-4">
            <Button variant="ghost" className="h-11" disabled={aggiorna.isPending} onClick={() => aggiorna.mutate(channelId ? { id: channelId } : {})}>
              <RefreshCw className={`w-4 h-4 ${aggiorna.isPending ? "animate-spin" : ""}`} /> Aggiorna i numeri
            </Button>
            <Button variant="ghost" className="h-11" onClick={scarica}><Download className="w-4 h-4" /> Scarica i dati</Button>
          </div>
        </>
      )}
    </div>
  );
}

function Nota({ children }: { children: React.ReactNode }) {
  return <p className="text-xs text-muted-foreground mt-2">{children}</p>;
}

function Variazione({ ora, prima }: { ora: number; prima: number | null | undefined }) {
  if (prima == null) return null;
  const diff = ora - prima;
  if (diff === 0) return <Nota>come nel periodo prima</Nota>;
  return <Nota><b style={diff > 0 ? { color: VERDE } : undefined}>{segno(diff)}</b> sul periodo prima</Nota>;
}

function Numeri({ d }: { d: Dati }) {
  const f = d.card.followerGuadagnati;
  const guadagnate = d.modoViste === "guadagnate";
  const voci = [
    { nome: "Follower", valore: numero(d.card.follower) },
    {
      nome: "Follower guadagnati",
      valore: f ? segno(f.ora) : "–",
      sotto: !f ? <Nota>arriva dopo due giorni</Nota>
        : f.parziale ? <Nota>conteggio parziale</Nota>
        : <Variazione ora={f.ora} prima={f.prima} />,
    },
    {
      nome: "Visualizzazioni",
      valore: numero(d.card.viste.ora),
      sotto: guadagnate ? <Variazione {...d.card.viste} /> : <Nota>dei post usciti nel periodo</Nota>,
    },
    { nome: "Post usciti", valore: numero(d.card.post.ora), sotto: <Variazione {...d.card.post} /> },
  ];
  return (
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
      {voci.map((v) => (
        <Riquadro key={v.nome} className="!p-4 sm:!p-5">
          <p className="text-xs text-muted-foreground">{v.nome}</p>
          <p className="text-2xl sm:text-3xl font-extrabold mt-2.5">{v.valore}</p>
          {v.sotto}
        </Riquadro>
      ))}
    </div>
  );
}

function Scelta({ valore, onCambia }: { valore: boolean; onCambia: (v: boolean) => void }) {
  return (
    <div className="flex rounded-full bg-secondary p-1 flex-none" role="group" aria-label="Come leggere il grafico">
      {([[false, "Al giorno"], [true, "Totale"]] as const).map(([v, l]) => (
        <button
          key={l} aria-pressed={valore === v} onClick={() => onCambia(v)}
          className={`h-9 px-3.5 rounded-full text-xs font-semibold whitespace-nowrap ${valore === v ? "bg-background text-foreground" : "text-muted-foreground"}`}
        >
          {l}
        </button>
      ))}
    </div>
  );
}

function Testata({ titolo, sotto, totale, onTotale }: { titolo: string; sotto: string; totale: boolean; onTotale: (v: boolean) => void }) {
  return (
    <div className="flex flex-wrap items-start gap-4">
      <div className="min-w-0 mr-auto">
        <h2 className="text-lg font-extrabold">{titolo}</h2>
        <p className="text-sm text-muted-foreground mt-2.5">{sotto}</p>
      </div>
      <Scelta valore={totale} onCambia={onTotale} />
    </div>
  );
}

type Riga = Dati["serie"][number];
type Chiave = "viste" | "vistePrima" | "follower";

function cumula(righe: Riga[], chiavi: Chiave[]): Riga[] {
  const somme: Partial<Record<Chiave, number>> = {};
  return righe.map((r) => {
    const nuova = { ...r };
    for (const k of chiavi) {
      const v = r[k];
      if (v == null) continue;
      somme[k] = (somme[k] ?? 0) + v;
      nuova[k] = somme[k] as number;
    }
    return nuova;
  });
}

function Nuvoletta({ active, payload, label }: { active?: boolean; payload?: { name: string; value: number; dataKey: string }[]; label?: string }) {
  if (!active || !payload?.length || !label) return null;
  return (
    <div className="rounded-xl border border-border bg-popover px-3.5 py-2.5 text-sm shadow-lg">
      <p className="text-xs text-muted-foreground">{giornoBreve(label)}</p>
      {payload.map((p) => (
        <p key={p.dataKey} className="mt-1"><b>{p.value.toLocaleString("it-IT")}</b> <span className="text-muted-foreground">{p.name}</span></p>
      ))}
    </div>
  );
}

// Recharts riconosce gli assi solo come figli diretti del grafico: per questo e' una funzione e non un componente.
const assi = () => [
  <CartesianGrid key="g" vertical={false} stroke={RIGA} />,
  <XAxis key="x" dataKey="giorno" tick={ASSE} tickFormatter={giornoBreve} axisLine={false} tickLine={false} minTickGap={36} />,
  <YAxis key="y" tick={ASSE} tickFormatter={numero} axisLine={false} tickLine={false} width={52} />,
  <Tooltip key="t" content={<Nuvoletta />} cursor={{ fill: "oklch(1 0 0 / 0.05)", stroke: "oklch(1 0 0 / 0.15)" }} />,
];
const MARGINI = { top: 4, right: 8, left: 0, bottom: 0 };

function Numerini({ righe, nome, chiave }: { righe: Riga[]; nome: string; chiave: "viste" | "follower" }) {
  return (
    <details className="mt-4 text-sm">
      <summary className="cursor-pointer text-muted-foreground min-h-11 flex items-center w-fit">Vedi i numeri</summary>
      <div className="max-h-56 overflow-y-auto mt-2">
        <table className="w-full">
          <thead>
            <tr className="text-left text-xs text-muted-foreground"><th className="py-2 font-normal">Giorno</th><th className="py-2 font-normal text-right">{nome}</th></tr>
          </thead>
          <tbody>
            {[...righe].reverse().map((r) => (
              <tr key={r.giorno} className="border-t border-border">
                <td className="py-2">{giornoBreve(r.giorno)}</td>
                <td className="py-2 text-right tabular-nums">{(r[chiave] ?? 0).toLocaleString("it-IT")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

function GraficoViste({ d }: { d: Dati }) {
  const [totale, setTotale] = useState(false);
  const guadagnate = d.modoViste === "guadagnate";
  const conPrima = d.serie.some((r) => r.vistePrima != null);
  return (
    <Riquadro>
      <Testata titolo="Visualizzazioni" sotto={guadagnate ? "Quante ne sono arrivate ogni giorno." : "Contate nel giorno in cui è uscito il post."} totale={totale} onTotale={setTotale} />
      {conPrima && (
        <div className="flex gap-5 mt-5 text-xs text-muted-foreground">
          <span className="flex items-center gap-2"><i className="flex-none w-2.5 h-2.5 rounded-full" style={{ background: BLU }} />Adesso</span>
          <span className="flex items-center gap-2"><i className="flex-none w-2.5 h-2.5 rounded-full" style={{ background: CHIARO }} />Periodo prima</span>
        </div>
      )}
      <div className="h-64 mt-6">
        <ResponsiveContainer width="100%" height="100%">
          {totale ? (
            <LineChart data={cumula(d.serie, ["viste", "vistePrima"])} margin={MARGINI}>
              {assi()}
              {conPrima && <Line dataKey="vistePrima" name="periodo prima" stroke={CHIARO} strokeWidth={2} dot={false} isAnimationActive={false} />}
              <Line dataKey="viste" name="visualizzazioni" stroke={BLU} strokeWidth={2} dot={false} isAnimationActive={false} />
            </LineChart>
          ) : (
            <ComposedChart data={d.serie} margin={MARGINI}>
              {assi()}
              <Bar dataKey="viste" name="visualizzazioni" fill={BLU} radius={[4, 4, 0, 0]} maxBarSize={20} isAnimationActive={false} />
              {conPrima && <Line dataKey="vistePrima" name="periodo prima" stroke={CHIARO} strokeWidth={2} dot={false} isAnimationActive={false} />}
            </ComposedChart>
          )}
        </ResponsiveContainer>
      </div>
      <Numerini righe={d.serie} nome="Visualizzazioni" chiave="viste" />
    </Riquadro>
  );
}

function GraficoFollower({ d }: { d: Dati }) {
  const [totale, setTotale] = useState(false);
  const letti = d.serie.filter((r) => r.follower != null);
  if (letti.length < 2) {
    return (
      <Riquadro>
        <h2 className="text-lg font-extrabold">Follower guadagnati</h2>
        <p className="text-sm text-muted-foreground mt-2.5">
          {d.monitoraggio.dal
            ? `Il conteggio è partito il ${giornoBreve(d.monitoraggio.dal)}. Il grafico compare dopo tre giorni.`
            : "Il conteggio parte dal prossimo aggiornamento dei canali."}
        </p>
      </Riquadro>
    );
  }
  return (
    <Riquadro>
      <Testata titolo="Follower guadagnati" sotto="Chi arriva meno chi se ne va." totale={totale} onTotale={setTotale} />
      <div className="h-56 mt-6">
        <ResponsiveContainer width="100%" height="100%">
          {totale ? (
            <LineChart data={cumula(letti, ["follower"])} margin={MARGINI}>
              {assi()}
              <ReferenceLine y={0} stroke="oklch(0.4 0.015 260)" />
              <Line dataKey="follower" name="follower" stroke={VERDE} strokeWidth={2} dot={false} isAnimationActive={false} />
            </LineChart>
          ) : (
            <BarChart data={letti} margin={MARGINI}>
              {assi()}
              <ReferenceLine y={0} stroke="oklch(0.4 0.015 260)" />
              <Bar dataKey="follower" name="follower" fill={VERDE} radius={[4, 4, 0, 0]} maxBarSize={20} isAnimationActive={false} />
            </BarChart>
          )}
        </ResponsiveContainer>
      </div>
      <Numerini righe={letti} nome="Follower" chiave="follower" />
    </Riquadro>
  );
}

function Copertina({ url }: { url: string | null }) {
  return (
    <div className="flex-none w-12 h-16 rounded-lg bg-secondary overflow-hidden">
      {url && <img src={immagine(url)} alt="" loading="lazy" className="w-full h-full object-cover" onError={(e) => { e.currentTarget.style.display = "none"; }} />}
    </div>
  );
}

function Recenti({ d }: { d: Dati }) {
  if (d.recenti.length === 0) return null;
  const ore = d.etaPiuNuovoOre;
  const eta = ore < 48 ? `${Math.max(ore, 1)} ore` : `${Math.round(ore / 24)} giorni`;
  return (
    <Riquadro>
      <h2 className="text-lg font-extrabold">Ultimi post, alla stessa età</h2>
      <p className="text-sm text-muted-foreground mt-2.5">Le visualizzazioni di ognuno dopo {eta} dall'uscita.</p>
      <ul className="mt-6 space-y-5">
        {d.recenti.map((v) => (
          <li key={v.id}>
            <a href={v.url} target="_blank" rel="noreferrer" className="flex items-center gap-4">
              <Copertina url={v.copertina} />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold line-clamp-2 break-words">{v.titolo || "Senza titolo"}</p>
                <Nota>{v.pubblicato && dataBreve(v.pubblicato)}{v.piuNuovo && <b className="text-foreground"> · il più nuovo</b>}</Nota>
              </div>
              <div className="flex-none text-right w-20">
                {v.visteAPariEta != null ? <p className="font-extrabold">{numero(v.visteAPariEta)}</p> : <p className="text-xs text-muted-foreground">non misurato</p>}
              </div>
            </a>
          </li>
        ))}
      </ul>
    </Riquadro>
  );
}

function Migliori({ d }: { d: Dati }) {
  return (
    <Riquadro>
      <h2 className="text-lg font-extrabold">I post più forti del periodo</h2>
      <p className="text-sm text-muted-foreground mt-2.5">3x vuol dire tre volte il solito di quel canale.</p>
      {d.migliori.length === 0 && <p className="text-sm mt-6">Nessun post in questo periodo. Prova con un periodo più lungo.</p>}
      <ul className="mt-6 grid gap-x-10 gap-y-5 lg:grid-cols-2">
        {d.migliori.map((v) => (
          <li key={v.id} className="min-w-0">
            <a href={v.url} target="_blank" rel="noreferrer" className="flex items-center gap-4">
              <Copertina url={v.copertina} />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold line-clamp-2 break-words">{v.titolo || "Senza titolo"}</p>
                <p className="text-xs text-muted-foreground mt-2 truncate">@{v.canale}{v.viste > 0 && <> · {numero(v.viste)} visualizzazioni</>}</p>
              </div>
              <p className="flex-none font-extrabold">{volte(v.outlier)}</p>
            </a>
          </li>
        ))}
      </ul>
    </Riquadro>
  );
}

function CosaFunziona({ d }: { d: Dati }) {
  const i = d.insight;
  const gruppi = [
    { titolo: "Formati", righe: i.tipi },
    { titolo: "Giorni di uscita", righe: i.giorni },
    { titolo: "Argomenti", righe: i.argomenti },
    { titolo: "Tipi di hook", righe: i.hook },
    { titolo: "Modi di raccontare", righe: i.narrazione },
  ].filter((g) => g.righe.length > 0);
  return (
    <Riquadro>
      <h2 className="text-lg font-extrabold">Cosa funziona</h2>
      <p className="text-sm text-muted-foreground mt-2.5">Il risultato tipico di ogni gruppo, ultimi 90 giorni.</p>
      {gruppi.length === 0 && <p className="text-sm mt-6">Servono almeno tre post dello stesso tipo.</p>}
      <div className="grid gap-x-12 gap-y-10 md:grid-cols-2 mt-7">
        {gruppi.map((g) => {
          const righe = g.righe.slice(0, 7);
          const max = Math.max(...righe.map((r) => r.outlier), 1);
          return (
            <div key={g.titolo} className="min-w-0">
              <h3 className="text-sm font-bold">{g.titolo}</h3>
              <ul className="mt-4 space-y-4">
                {righe.map((r) => (
                  <li key={r.nome}>
                    <div className="flex items-baseline gap-3 text-sm">
                      <span className="min-w-0 truncate">{r.nome}</span>
                      <span className="flex-none text-xs text-muted-foreground">{r.post} post</span>
                      <b className="flex-none ml-auto">{volte(r.outlier)}</b>
                    </div>
                    <div className="h-2 mt-2 rounded-full bg-secondary">
                      <div className="h-full rounded-full" style={{ width: `${Math.max((r.outlier / max) * 100, 2)}%`, background: BLU }} />
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
      </div>
      {i.postAnalizzati < 5 && i.postLetti > 0 && (
        <p className="text-sm text-muted-foreground mt-8">Argomenti e hook compaiono quando Claude ha analizzato i post. Finora: {i.postAnalizzati} su {i.postLetti}.</p>
      )}
    </Riquadro>
  );
}

function RapportoAi({ channelId }: { channelId: number | null }) {
  const q = trpc.watchlist.rapporto.useQuery({ channelId });
  const chiedi = trpc.watchlist.chiediRapporto.useMutation({
    onSuccess: () => toast.success("Richiesta inviata al Social Media Manager"),
    onError: (e) => toast.error(e.message),
  });
  const r = q.data?.contenuto;
  const parti = r
    ? ([["Argomenti", r.argomenti], ["Hook", r.hook], ["Formati", r.formati], ["Scrittura", r.scrittura], ["Cosa sistemare", r.esecuzione]] as const).filter(([, p]) => p.length > 0)
    : [];
  return (
    <Riquadro>
      <h2 className="text-lg font-extrabold">Rapporto di Claude</h2>
      {!r && <p className="text-sm text-muted-foreground mt-2.5">Legge i post migliori e spiega perché hanno funzionato.</p>}
      {r && q.data && (
        <>
          <p className="text-xs text-muted-foreground mt-2.5">{dataBreve(q.data.creato)} · {r.videoLetti} post letti</p>
          <p className="mt-5 text-base max-w-[65ch]">{r.riassunto}</p>
          {r.formula && (
            <div className="mt-7 rounded-xl bg-secondary p-5">
              <h3 className="text-sm font-bold">La formula</h3>
              <p className="text-sm mt-2.5 max-w-[65ch]">{r.formula}</p>
            </div>
          )}
          <div className="grid gap-x-12 gap-y-10 md:grid-cols-2 mt-8">
            {parti.map(([titolo, punti]) => (
              <div key={titolo} className="min-w-0">
                <h3 className="text-sm font-bold">{titolo}</h3>
                <ul className="mt-4 space-y-4">
                  {punti.map((p) => (
                    <li key={p.titolo} className="text-sm">
                      {p.url
                        ? <a href={p.url} target="_blank" rel="noreferrer" className="font-semibold underline underline-offset-4">{p.titolo}</a>
                        : <b className="font-semibold">{p.titolo}</b>}
                      {p.perche && <p className="text-muted-foreground mt-1.5">{p.perche}</p>}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </>
      )}
      <Button className="h-11 mt-8" variant={r ? "ghost" : "default"} disabled={chiedi.isPending || chiedi.isSuccess} onClick={() => chiedi.mutate({ channelId })}>
        {chiedi.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />} {chiedi.isSuccess ? "Richiesta inviata" : r ? "Chiedine uno nuovo" : "Chiedi il rapporto"}
      </Button>
    </Riquadro>
  );
}
