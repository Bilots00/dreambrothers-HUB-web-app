import { useEffect, useState } from "react";
import { Bell, BellRing } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { toast } from "sonner";

// Chiave VAPID (base64url) -> Uint8Array, come la vuole pushManager.subscribe.
function chiaveInBytes(b64: string): ArrayBuffer {
  const pad = "=".repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out.buffer;
}

type Stato = "non-supportato" | "da-attivare" | "bloccato" | "attivo";

/**
 * Un tasto: "Attiva notifiche sul telefono". Chiede il permesso, iscrive questo
 * telefono al Web Push e manda subito una notifica di prova. Dopo resta verde.
 */
export function PhoneNotifications({ banner = false }: { banner?: boolean } = {}) {
  const statoQ = trpc.push.stato.useQuery(undefined, { refetchOnWindowFocus: false });
  const iscriviM = trpc.push.iscrivi.useMutation();
  const provaM = trpc.push.prova.useMutation();
  const [stato, setStato] = useState<Stato>("da-attivare");
  const [lavoro, setLavoro] = useState(false);

  useEffect(() => {
    if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
      setStato("non-supportato");
      return;
    }
    if (Notification.permission === "denied") {
      setStato("bloccato");
      return;
    }
    navigator.serviceWorker.ready
      .then((reg) => reg.pushManager.getSubscription())
      .then((sub) => setStato(sub && Notification.permission === "granted" ? "attivo" : "da-attivare"))
      .catch(() => {});
  }, []);

  async function attiva() {
    if (!statoQ.data?.chiave) return;
    setLavoro(true);
    try {
      const permesso = await Notification.requestPermission();
      if (permesso !== "granted") {
        setStato(permesso === "denied" ? "bloccato" : "da-attivare");
        toast.error("Permesso negato: senza il permesso il telefono non puo' avvisarti.");
        return;
      }
      const reg = await navigator.serviceWorker.ready;
      const sub =
        (await reg.pushManager.getSubscription()) ??
        (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: chiaveInBytes(statoQ.data.chiave) }));
      const j = sub.toJSON() as { endpoint: string; keys: { p256dh: string; auth: string } };
      await iscriviM.mutateAsync({ endpoint: j.endpoint, keys: j.keys, etichetta: navigator.userAgent.slice(0, 80) });
      await provaM.mutateAsync();
      setStato("attivo");
      toast.success("Fatto: ti e' appena arrivata una notifica di prova.");
    } catch (err) {
      console.warn("[push] attivazione fallita:", err);
      toast.error("Attivazione non riuscita. Apri il DB Hub dall'icona installata e riprova.");
    } finally {
      setLavoro(false);
    }
  }

  const attivo = stato === "attivo";

  // Barra in cima a ogni pagina finche' le notifiche non sono attive: impossibile non vederla.
  if (banner) {
    if (attivo) return null;
    const testo =
      stato === "non-supportato"
        ? "Questa app non puo' mandarti notifiche. Apri il DB Hub da Google Chrome e installalo da li': menu ⋮ > Installa app."
        : stato === "bloccato"
        ? "Notifiche bloccate: Impostazioni del telefono > App > DB Hub > Notifiche > Attiva."
        : "Vuoi sul telefono ogni messaggio dei clienti (email, modulo contatti, WhatsApp)?";
    return (
      <div className="mb-4 rounded-xl px-4 py-3 flex items-center gap-3 flex-wrap"
        style={{ background: "oklch(0.72 0.18 60 / 0.15)", border: "1px solid oklch(0.72 0.18 60 / 0.5)" }}>
        <Bell className="w-4 h-4 shrink-0" style={{ color: "oklch(0.8 0.15 70)" }} />
        <span className="text-sm flex-1 min-w-[180px]">{testo}</span>
        {stato === "da-attivare" && (
          <button onClick={attiva} disabled={lavoro}
            className="text-sm font-semibold px-4 py-2 rounded-lg"
            style={{ background: "oklch(0.72 0.18 60)", color: "#111" }}>
            {lavoro ? "Attivo..." : "ATTIVA NOTIFICHE"}
          </button>
        )}
      </div>
    );
  }

  if (stato === "non-supportato") return null;
  return (
    <button
      onClick={attivo ? () => provaM.mutate(undefined, { onSuccess: () => toast.success("Notifica di prova inviata.") }) : attiva}
      disabled={lavoro || stato === "bloccato"}
      title={
        stato === "bloccato"
          ? "Le notifiche sono bloccate: sbloccale dalle impostazioni del telefono (App > DB Hub > Notifiche)."
          : attivo
          ? "Notifiche attive su questo telefono. Tocca per riceverne una di prova."
          : "Ricevi sul telefono ogni messaggio dei clienti (email, WhatsApp, modulo contatti)."
      }
      className="flex items-center gap-2 text-xs px-3 py-2 rounded-xl transition-colors"
      style={{
        background: attivo ? "oklch(0.6 0.18 145 / 0.12)" : "oklch(0.72 0.18 60 / 0.15)",
        border: attivo ? "1px solid oklch(0.6 0.18 145 / 0.3)" : "1px solid oklch(0.72 0.18 60 / 0.4)",
        color: attivo ? "oklch(0.7 0.16 145)" : "oklch(0.8 0.15 70)",
      }}
    >
      {attivo ? <BellRing className="w-3.5 h-3.5" /> : <Bell className="w-3.5 h-3.5" />}
      <span>
        {stato === "bloccato" ? "Notifiche bloccate" : attivo ? "Notifiche telefono: ON" : lavoro ? "Attivo..." : "Attiva notifiche sul telefono"}
      </span>
    </button>
  );
}
