// Cerca un creator, guarda i suoi numeri, aggiungilo alla watchlist.
import { useState } from "react";
import { BadgeCheck, Loader2, Lock, Plus, Search } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { trpc } from "@/lib/trpc";
import type { CreatorTrovato } from "../../../../server/creatorSearch";
import { immagine, numero, PIATTAFORME, Riquadro, type Piattaforma } from "./comuni";

const ORDINE: Piattaforma[] = ["instagram", "youtube", "tiktok"];

export function CercaCreator({ seguiti, onAggiunto }: { seguiti: Set<string>; onAggiunto: () => void }) {
  const [testo, setTesto] = useState("");
  const [dove, setDove] = useState<Piattaforma>("instagram");
  const cerca = trpc.watchlist.cerca.useMutation();
  const budget = trpc.watchlist.apifyBudget.useQuery();
  const avvia = () => {
    if (testo.trim().length >= 2 && !cerca.isPending) cerca.mutate({ testo: testo.trim(), platform: dove });
  };

  return (
    <div className="space-y-5 min-w-0">
      <Riquadro>
        <h2 className="text-lg font-extrabold">Cerca un creator</h2>
        <p className="text-sm text-muted-foreground mt-2.5">Scrivi un nome, una @ o un argomento.</p>
        <div className="flex gap-2 mt-5">
          <input
            value={testo} onChange={(e) => setTesto(e.target.value)} onKeyDown={(e) => e.key === "Enter" && avvia()}
            placeholder="storytelling" aria-label="Nome o argomento"
            className="flex-1 min-w-0 h-11 text-base rounded-xl px-4 bg-input border border-border"
          />
          <Button className="h-11 px-4" onClick={avvia} disabled={cerca.isPending || testo.trim().length < 2} aria-label="Cerca">
            {cerca.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
          </Button>
        </div>
        <div className="flex gap-1 mt-4" role="group" aria-label="Dove cercare">
          {ORDINE.map((p) => (
            <button
              key={p} onClick={() => { setDove(p); cerca.reset(); }} aria-pressed={dove === p}
              className={`h-11 px-4 rounded-full text-sm font-semibold ${dove === p ? "bg-secondary text-foreground" : "text-muted-foreground"}`}
            >
              {PIATTAFORME[p].label}
            </button>
          ))}
        </div>
        {dove !== "youtube" && budget.data?.blocked && (
          <p className="text-sm text-muted-foreground mt-4">La ricerca per argomento è in pausa: il credito gratuito di questo mese è finito.</p>
        )}
      </Riquadro>

      {cerca.error && <Riquadro><p className="text-sm">{cerca.error.message}</p></Riquadro>}
      {cerca.data?.avviso && <p className="text-sm text-muted-foreground px-1">{cerca.data.avviso}</p>}
      {cerca.data && cerca.data.risultati.length === 0 && (
        <Riquadro><p className="text-sm">Nessun creator trovato. Prova con una parola più semplice.</p></Riquadro>
      )}

      <div className="grid gap-4 md:grid-cols-2">
        {cerca.data?.risultati.map((c) => (
          <Risultato key={`${c.platform}/${c.handle}`} c={c} seguito={seguiti.has(`${c.platform}/${c.handle.toLowerCase()}`)} onAggiunto={onAggiunto} />
        ))}
      </div>
    </div>
  );
}



function Risultato({ c, seguito, onAggiunto }: { c: CreatorTrovato; seguito: boolean; onAggiunto: () => void }) {
  const numeri = trpc.watchlist.anteprima.useMutation({ onError: (e) => toast.error(e.message) });
  const aggiungi = trpc.watchlist.add.useMutation({
    onSuccess: (r) => {
      onAggiunto();
      const problema = r.refresh.fermo ?? r.refresh.error;
      if (problema) toast.warning(`@${r.handle} aggiunto. ${problema}`);
      else toast.success(`@${r.handle} aggiunto, ${r.refresh.videosStored} post letti`);
    },
    onError: (e) => toast.error(e.message),
  });
  const a = numeri.data;
  const fatto = seguito || aggiungi.isSuccess;
  return (
    <Riquadro className="flex flex-col">
      <div className="flex items-center gap-3">
        <div className="relative flex-none w-12 h-12 rounded-full overflow-hidden bg-secondary flex items-center justify-center text-sm font-bold">
          {c.handle.slice(0, 2).toUpperCase()}
          {c.avatar && (
            <img src={immagine(c.avatar)} alt="" className="absolute inset-0 w-full h-full object-cover" onError={(e) => { e.currentTarget.style.display = "none"; }} />
          )}
        </div>
        <div className="min-w-0">
          <p className="font-bold flex items-center gap-1.5">
            <span className="truncate">{c.nome}</span>
            {c.verificato && <BadgeCheck className="flex-none w-4 h-4 text-primary" aria-label="Verificato" />}
          </p>
          <p className="text-sm text-muted-foreground truncate">@{c.handle}{c.follower != null && <> · {numero(c.follower)} follower</>}</p>
        </div>
      </div>
      {c.bio && <p className="text-sm text-muted-foreground mt-4 line-clamp-2 break-words">{c.bio}</p>}

      {a && (
        <div className="mt-5">
          {a.migliori.length > 0
            ? <p className="text-sm"><b className="text-base">{numero(a.tipiche)}</b> {a.metrica} a post · {a.postMese} post in 30 giorni</p>
            : <p className="text-sm text-muted-foreground">Non ci sono post da leggere.</p>}
          <ul className="mt-4 space-y-3.5">
            {a.migliori.map((m) => (
              <li key={m.url} className="flex gap-3 text-sm">
                <b className="flex-none w-14">{m.outlier.toLocaleString("it-IT", { maximumFractionDigits: 1 })}x</b>
                <a href={m.url} target="_blank" rel="noreferrer" className="min-w-0 truncate text-muted-foreground hover:text-foreground">{m.titolo || "Senza titolo"}</a>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2 mt-auto pt-7">
        {c.privato ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground min-h-11"><Lock className="w-4 h-4" /> Profilo privato</p>
        ) : (
          <>
            <Button className="h-11" disabled={fatto || aggiungi.isPending} onClick={() => aggiungi.mutate({ input: `@${c.handle}`, platform: c.platform })}>
              {aggiungi.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : !fatto && <Plus className="w-4 h-4" />} {fatto ? "Lo segui già" : "Aggiungi"}
            </Button>
            {!a && (
              <Button variant="ghost" className="h-11" disabled={numeri.isPending} onClick={() => numeri.mutate({ handle: c.handle, platform: c.platform })}>
                {numeri.isPending && <Loader2 className="w-4 h-4 animate-spin" />} Guarda i numeri
              </Button>
            )}
          </>
        )}
      </div>
    </Riquadro>
  );
}
