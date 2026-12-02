# Live chat del sito: replica del widget Tidio

Rilevato il 02/12/2026 sul widget Tidio attivo in `https://dream-brothers.it/pages/help-center`
(Tidio widget-v4 1.489.0, Shadow DOM aperto, nessun iframe). Fonti: stili calcolati letti dal
DOM nel browser reale, regole CSS dello Shadow DOM, bundle pubblico
`code.tidio.co/widget-v4/1_489_0/static/js/chunk-WidgetIframe-*.js` per la bolla del cliente.
La replica e' `client/public/chat-widget.js`; le rotte sono `server/_core/chatRoutes.ts`.

## Colori

| Cosa | Valore |
|---|---|
| Sfondo header, launcher, bolla del cliente | `#0075e3` (testo `#fff`) |
| Colore azione (icone attive, invio, home) | `#0566ff` |
| Sfondo hover azione | `color-mix(#0566ff, white 90%)` |
| Bolla operatore | `#f5f7f9`, testo `#06132b` |
| Bordi card | `#e2e8ef` |
| Testo principale | `#080f1a`; secondario `#4c596b`; grigio icone `#647491` / `#647495` |
| Badge non letti | `#e81332` |
| Immagine header | foto al 16% di opacita' sopra il blu, `background-size: cover` |

## Desktop (pannello flottante)

- Contenitore: fisso, `right: 24px`, `bottom: 52px`, `top: 24px`, larghezza 372, griglia
  `1fr 56px` con 12px di spazio tra pannello e launcher.
- Launcher 56x56, raggio 28, ombra `0 2px 8px rgba(8,15,26,.08), 0 2px 2px rgba(8,15,26,.12)`,
  hover `scale(1.1)`, click `scale(.9)`, transizione `.15s cubic-bezier(.4,0,.2,1)`. Icona fumetto
  24px (chiuso) / X 28px (aperto) con dissolvenza e `translateX(-10px)` in .2s.
- Pannello: raggio 12, ombra `0 8px 18px rgba(0,18,46,.16)`, entra con opacita' .01 e
  `translateX(8px)` in .3s. Home alta 500 (dal contenuto), chat alta 700.
- Home: header blu padding 20 (riga logo 32x32 raggio 4 + tre puntini 28x28), titolo "Ciao 👋"
  24/31 bold, sottotitolo 16/20; card sovrapposte di -30px; pulsanti rapidi 14/20 medio con
  chevron, padding 14x16; card "Chatta con noi" min 60, padding 16, icona invio `#0566ff`;
  barra in basso 12/16 medio ("Pagina iniziale" attiva, "Chat" grigia).
- Chat: barra alta 60 (indietro, titolo 14/20, espandi, opzioni; icone 20 in bottoni 28),
  messaggi in basso (spacer flessibile), bolle 14/20 padding 16 raggio 12 max 85%, campo
  "Inserisci il tuo messaggio..." 14/20 con linea `#dbdfe6`, invio grigio, emoji sotto.
- Il pulsante "Espandi" sparisce sotto i 900px di altezza della finestra.
- Cambio vista: dissolvenza incrociata .3s. Menu tre puntini: una voce "Disattivare le notifiche".
- Messaggio volante a chat chiusa (desktop): card 320 con il testo e un finto campo, badge "1".

## Mobile (schermo intero)

- Pannello `position: fixed; inset: 0`, raggio 0. Header padding `12px 16px 16px`, pulsanti
  44x44 con icone 24 (opzioni + X "Minimizza"), testi in basso nell'header (alto 226 su 393px).
- Card in fondo allo schermo, barra in basso padding `10px 20px`.
- Launcher nascosto finche' il visitatore non ha una conversazione (Tidio lo nasconde).

## Scelte nostre (non presenti in Tidio)

- Logo e marchio Dream Brothers, nessun "Powered by".
- Foto dell'header: escursionista sopra le nuvole di Alex Gruber su Unsplash (licenza Unsplash,
  https://unsplash.com/photos/ZOCb5G9tA7A), in `chat-widget/header-bg.jpg`, al posto della foto di
  serie di Tidio. Un'illustrazione disegnata a mano era stata scartata il 02/12: su mobile
  l'omino sembrava finto.
- Font Inter (OFL) servito da noi; emoji Twemoji (CC-BY 4.0) come in Tidio.
- Pulsanti rapidi con risposta del bot locale; anti-fantasma: dopo 2 minuti senza risposta
  umana chiede l'email (`/api/chat/contact`).
- Le bozze AI (sender `ai`) non arrivano mai al cliente: solo le risposte inviate da Andrea.
