// Pezzi condivisi fra Watchlist e Dashboard social.
import { useState, type ElementType, type ReactNode } from "react";
import { ChevronDown, Instagram, Music2, Youtube } from "lucide-react";
import { trpc } from "@/lib/trpc";

export type Piattaforma = "youtube" | "instagram" | "tiktok";

export const PIATTAFORME: Record<string, { label: string; icon: ElementType; color: string }> = {
  youtube: { label: "YouTube", icon: Youtube, color: "oklch(0.6 0.22 25)" },
  instagram: { label: "Instagram", icon: Instagram, color: "oklch(0.65 0.2 340)" },
  tiktok: { label: "TikTok", icon: Music2, color: "oklch(0.75 0.15 195)" },
};

// Instagram e TikTok rifiutano le immagini chieste da un altro sito: passano da /api/img.
export function immagine(url: string | null | undefined): string | undefined {
  if (!url) return undefined;
  if (/cdninstagram\.com|fbcdn\.net|instagram\.com|tiktokcdn|ttwstatic\.com/.test(url)) return `/api/img?url=${encodeURIComponent(url)}`;
  return url;
}

const compatto = new Intl.NumberFormat("it-IT", { notation: "compact", maximumFractionDigits: 1 });
export const numero = (n: number) => compatto.format(n);
export const dataBreve = (d: string | Date) => new Date(d).toLocaleDateString("it-IT", { day: "numeric", month: "short" });

export function Riquadro({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <section className={`rounded-2xl border border-border bg-card p-5 sm:p-6 min-w-0 ${className}`}>{children}</section>;
}

const RIFARE_TOKEN = [
  "Apri developers.facebook.com, entra nella tua app e scegli Casi d'uso.",
  "Su “Gestisci messaggi e contenuti su Instagram” premi Personalizza e aggiungi il permesso instagram_manage_insights.",
  "Nella stessa pagina premi Genera token e copialo. Meta lo mostra una volta sola.",
  "Su Railway apri Variables e incollalo in META_IG_ACCESS_TOKEN.",
];
const SI_RISOLVE_COL_TOKEN = ["permesso", "token", "non-configurato"];

/** Compare solo se Instagram non si legge. Una frase, e i passi a richiesta. */
export function AvvisoInstagram() {
  const stato = trpc.watchlist.statoInstagram.useQuery(undefined, { refetchInterval: 120_000 });
  const [aperto, setAperto] = useState(false);
  const s = stato.data;
  if (!s || s.ok || !s.messaggio) return null;
  const conPassi = SI_RISOLVE_COL_TOKEN.includes(s.motivo ?? "");
  return (
    <div className="rounded-2xl p-5" style={{ background: "oklch(0.75 0.15 80 / 0.1)", border: "1px solid oklch(0.75 0.15 80 / 0.35)" }}>
      <p className="text-base font-bold">Instagram è fermo</p>
      <p className="text-sm text-muted-foreground mt-2.5">{s.messaggio}</p>
      {conPassi && (
        <button onClick={() => setAperto(!aperto)} aria-expanded={aperto} className="mt-4 min-h-11 flex items-center gap-1.5 text-sm font-semibold">
          Come si sistema <ChevronDown className={`w-4 h-4 transition-transform ${aperto ? "rotate-180" : ""}`} />
        </button>
      )}
      {aperto && conPassi && (
        <ol className="mt-3 space-y-3.5">
          {RIFARE_TOKEN.map((p, i) => (
            <li key={p} className="flex gap-3 text-sm">
              <span className="flex-none w-6 h-6 rounded-full bg-secondary text-xs font-bold flex items-center justify-center">{i + 1}</span>
              <span className="min-w-0 break-words pt-0.5">{p}</span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
