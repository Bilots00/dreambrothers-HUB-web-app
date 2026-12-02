/*!
 * Dream Brothers — live chat del sito.
 *
 * Sostituisce il widget Tidio con uno nostro, identico nell'aspetto, che scrive
 * nella Inbox di DB Hub (/care) e fa suonare Telegram + telefono a ogni messaggio.
 * Misure, colori, icone e animazioni sono rilevati dal widget Tidio attivo sulla
 * pagina help-center il 02/12/2026 (vedi docs/live-chat-replica-tidio.md).
 *
 * Uso:
 *   <script src="https://meta-ai-media-buyer-production.up.railway.app/chat-widget.js"
 *           data-lang="it" data-open-selector="#open-chat" defer></script>
 *
 * Attributi data-* opzionali: api, lang (it|en), color, action-color, logo,
 * header-image, open-selector, fly (on|off), mobile-launcher (auto|on|off),
 * offset-right, offset-bottom.
 *
 * Emoji nelle bolle: grafica Twemoji (c) Twitter, CC-BY 4.0.
 */
(function () {
  "use strict";
  if (window.__dbLiveChat) return;
  window.__dbLiveChat = true;

  /* ───────────────────────── configurazione ───────────────────────── */
  var script = document.currentScript || (function () {
    var s = document.querySelectorAll("script[src*='chat-widget.js']");
    return s[s.length - 1];
  })();
  var ds = (script && script.dataset) || {};
  var scriptOrigin = (function () {
    try { return new URL(script.src, location.href).origin; } catch (e) { return location.origin; }
  })();
  var API = (ds.api || scriptOrigin).replace(/\/+$/, "");
  var langRaw = (ds.lang || document.documentElement.lang || "it").slice(0, 2).toLowerCase();
  var LANG = langRaw === "it" ? "it" : "en";
  var CFG = {
    color: ds.color || "#0075e3",
    action: ds.actionColor || "#0566ff",
    logo: ds.logo || API + "/chat-widget/logo-dreambrothers.png",
    // Foto di Alex Gruber su Unsplash (licenza Unsplash, uso commerciale libero):
    // https://unsplash.com/photos/ZOCb5G9tA7A
    header: ds.headerImage || API + "/chat-widget/header-bg.jpg",
    font: API + "/chat-widget/inter-latin.woff2",
    openSelector: ds.openSelector || "#open-chat",
    // Il nome del cliente con account, passato dal tema ({{ customer.first_name }}):
    // Lily lo saluta per nome senza chiedere niente.
    customerName: String(ds.customerName || "").trim().slice(0, 60),
    fly: ds.fly !== "off",
    mobileLauncher: ds.mobileLauncher || "auto",
    offsetRight: parseInt(ds.offsetRight || "24", 10),
    offsetBottom: parseInt(ds.offsetBottom || "52", 10),
    // Modalita' scelta dall'editor del tema: "ai" (Lily risponde in pochi secondi e si
    // presenta come assistente virtuale) o "human" (ritmo di una persona; Lily non lo
    // ripete nei messaggi, ma l'avviso fisso qui sotto resta: AI Act art. 50).
    mode: ds.mode === "human" ? "human" : "ai",
  };
  // Senza risposta umana: dopo 2 minuti si chiede l'email (modalita' risparmio).
  var ANTI_FANTASMA_MS = 2 * 60 * 1000;
  // Con Lily accesa la risposta arriva in pochi secondi: se dopo 1 minuto non c'e',
  // qualcosa non va e si chiede l'email lo stesso.
  var ATTESA_LILY_MS = (CFG.mode === "human" ? 3 : 1) * 60 * 1000;
  var autoreply = false;   // dal server: Lily risponde da sola?
  var aspettoLily = false; // puntini "sta scrivendo" mentre Lily prepara la risposta
  var STORE_KEY = "db-live-chat-v1";

  /* ───────────────────────── testi ───────────────────────── */
  var T = {
    it: {
      region: "Widget della chat",
      hello: "Ciao 👋",
      welcome: "Benvenuto sul nostro sito. Chiedici tutto quello che vuoi 🎉",
      starterProduct: "Ho una domanda sul prodotto",
      starterOrder: "Qual è lo stato del mio ordine?",
      chatWithUs: "Chatta con noi",
      replyFast: "Rispondiamo immediatamente",
      navHome: "Pagina iniziale",
      navChat: "Chat",
      opMsg: "Ciao 👋 Se hai bisogno di assistenza, sono sempre qui.",
      aiNote: "Chat assistita dall'intelligenza artificiale · il team legge ogni conversazione",
      placeholder: "Inserisci il tuo messaggio...",
      back: "Torna indietro",
      options: "Apri le opzioni",
      expand: "Espandi",
      collapse: "Riduci",
      minimize: "Minimizza",
      emoji: "Emoji",
      send: "Invia",
      shortcut: "Scorciatoia",
      muteOn: "Disattivare le notifiche",
      muteOff: "Attivare le notifiche",
      openWidget: "Apri il widget della chat",
      closeWidget: "Chiudi il widget della chat",
      unread: "Messaggi non letti",
      botProduct: "Certo! Scrivimi pure la tua domanda sul prodotto: ti rispondiamo qui in pochi minuti.",
      botOrder: "Scrivimi il numero d'ordine (es. #1264) e l'email usata per l'acquisto: controllo subito.",
      askEmail: "Lasciaci la tua email: se chiudi la pagina ti rispondiamo lì, di solito entro poche ore.",
      emailPh: "La tua email",
      namePh: "Il tuo nome (facoltativo)",
      emailThanks: "Perfetto! Ti scriviamo a {email} appena rispondiamo. Puoi chiudere la pagina tranquillamente.",
      notDelivered: "Non consegnato. Tocca per riprovare.",
      tooMany: "Hai scritto molti messaggi di fila: riprova tra qualche minuto.",
      newMessage: "Nuovo messaggio",
    },
    en: {
      region: "Chat widget",
      hello: "Hi there 👋",
      welcome: "Welcome to our website. Ask us anything 🎉",
      starterProduct: "I have a question about a product",
      starterOrder: "What's the status of my order?",
      chatWithUs: "Chat with us",
      replyFast: "We reply immediately",
      navHome: "Home",
      navChat: "Chat",
      opMsg: "Hi 👋 If you need any help, I'm always here.",
      aiNote: "AI-assisted chat · our team reads every conversation",
      placeholder: "Enter your message...",
      back: "Go back",
      options: "Open options",
      expand: "Expand",
      collapse: "Collapse",
      minimize: "Minimize",
      emoji: "Emoji",
      send: "Send",
      shortcut: "Shortcut",
      muteOn: "Turn off notifications",
      muteOff: "Turn on notifications",
      openWidget: "Open chat widget",
      closeWidget: "Close chat widget",
      unread: "Unread messages",
      botProduct: "Of course! Type your question about the product: we'll reply right here in a few minutes.",
      botOrder: "Send me your order number (e.g. #1264) and the email you used to buy: I'll check right away.",
      askEmail: "Leave us your email: if you close the page we'll reply there, usually within a few hours.",
      emailPh: "Your email",
      namePh: "Your name (optional)",
      emailThanks: "Perfect! We'll write to {email} as soon as we reply. You can close the page.",
      notDelivered: "Not delivered. Tap to retry.",
      tooMany: "You've sent a lot of messages in a row: please try again in a few minutes.",
      newMessage: "New message",
    },
  }[LANG];

  /* ───────────────────────── icone (SVG rilevate dal widget) ───────────────────────── */
  var I = {
    bubble: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 2H4c-1.1 0-2 .9-2 2v18l4-4h14c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2z"/></svg>',
    close: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5.275 16L4 14.725L8.725 10L4 5.275L5.275 4L10 8.725L14.725 4L16 5.275L11.275 10L16 14.725L14.725 16L10 11.275L5.275 16Z"/></svg>',
    options: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M11.5 4C11.5 4.82843 10.8284 5.5 10 5.5C9.17157 5.5 8.5 4.82843 8.5 4C8.5 3.17157 9.17157 2.5 10 2.5C10.8284 2.5 11.5 3.17157 11.5 4Z"/><path d="M11.5 10C11.5 10.8284 10.8284 11.5 10 11.5C9.17157 11.5 8.5 10.8284 8.5 10C8.5 9.17157 9.17157 8.5 10 8.5C10.8284 8.5 11.5 9.17157 11.5 10Z"/><path d="M10 17.5C10.8284 17.5 11.5 16.8284 11.5 16C11.5 15.1716 10.8284 14.5 10 14.5C9.17157 14.5 8.5 15.1716 8.5 16C8.5 16.8284 9.17157 17.5 10 17.5Z"/></svg>',
    chevron: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M7.5 6.175L8.675 5L13.675 10L8.675 15L7.5 13.825L11.3167 10L7.5 6.175Z"/></svg>',
    send: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5.78393 10.7733L3.47785 6.16113C2.36853 3.9425 1.81387 2.83318 2.32353 2.32353C2.83318 1.81387 3.9425 2.36853 6.16113 3.47785L19.5769 10.1857C21.138 10.9663 21.9185 11.3566 21.9185 11.9746C21.9185 12.5926 21.138 12.9829 19.5769 13.7634L6.16113 20.4713C3.9425 21.5806 2.83318 22.1353 2.32353 21.6256C1.81387 21.116 2.36853 20.0067 3.47785 17.788L5.78522 13.1733H12.6367C13.2995 13.1733 13.8367 12.636 13.8367 11.9733C13.8367 11.3105 13.2995 10.7733 12.6367 10.7733H5.78393Z"/></svg>',
    home: '<svg viewBox="0 0 28 28" aria-hidden="true"><path class="fill-on" d="M4.66663 24.5V10.5L14 3.5L23.3333 10.5V24.5H16.3333V16.3333H11.6666V24.5H4.66663Z"/></svg>',
    chat: '<svg viewBox="0 0 24 24" aria-hidden="true"><path class="outline" d="M3.6001 20.3996V5.17461C3.6001 4.74148 3.75432 4.3707 4.06275 4.06227C4.37119 3.75383 4.74197 3.59961 5.1751 3.59961H18.8251C19.2582 3.59961 19.629 3.75383 19.9374 4.06227C20.2459 4.3707 20.4001 4.74148 20.4001 5.17461V15.6746C20.4001 16.1077 20.2459 16.4785 19.9374 16.787C19.629 17.0954 19.2582 17.2496 18.8251 17.2496H6.7501L3.6001 20.3996ZM6.09385 15.6746H18.8251V5.17461H5.1751V16.5934L6.09385 15.6746Z"/><path class="fill" d="M3.6001 20.3996V5.1223C3.6001 4.69595 3.74356 4.33558 4.03048 4.04119C4.31741 3.7468 4.66864 3.59961 5.08417 3.59961H18.916C19.3316 3.59961 19.6828 3.7468 19.9697 4.04119C20.2566 4.33558 20.4001 4.69595 20.4001 5.1223V15.9045C20.4001 16.3308 20.2566 16.6912 19.9697 16.9856C19.6828 17.28 19.3316 17.4272 18.916 17.4272H6.49717L3.6001 20.3996Z"/></svg>',
    back: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M12.9995 17.7115L5.28809 10L12.9995 2.28857L14.1198 3.40878L7.52829 10L14.1198 16.5913L12.9995 17.7115Z"/></svg>',
    expand: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 18.3103L6.05199 14.3623L6.81802 13.5962L9.45832 16.2365V3.76353L6.81802 6.40384L6.05199 5.6378L10 1.68979L13.948 5.6378L13.182 6.40384L10.5417 3.76353L10.5417 16.2365L13.182 13.5962L13.948 14.3623L10 18.3103Z"/></svg>',
    emoji: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M11.99 2C6.47 2 2 6.48 2 12s4.47 10 9.99 10C17.52 22 22 17.52 22 12S17.52 2 11.99 2zM12 20c-4.42 0-8-3.58-8-8s3.58-8 8-8 8 3.58 8 8-3.58 8-8 8zm3.5-9c.83 0 1.5-.67 1.5-1.5S16.33 8 15.5 8 14 8.67 14 9.5s.67 1.5 1.5 1.5zm-7 0c.83 0 1.5-.67 1.5-1.5S9.33 8 8.5 8 7 8.67 7 9.5 7.67 11 8.5 11zm3.5 6.5c2.33 0 4.31-1.46 5.11-3.5H6.89c.8 2.04 2.78 3.5 5.11 3.5z"/></svg>',
    enter: '<svg viewBox="0 0 11 10" aria-hidden="true"><path d="M2.1665 6.25033L4.6665 8.75033L5.25817 8.15866L3.76234 6.66699H8.4165V1.66699H7.58317V5.83366H3.76234L5.25817 4.34199L4.6665 3.75033L2.1665 6.25033Z"/></svg>',
    bellOff: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 15.5V14H5V9C5 8.43056 5.09375 7.88542 5.28125 7.36458C5.46875 6.84375 5.72222 6.35417 6.04167 5.89583L7.14583 7C6.9375 7.29167 6.77778 7.60938 6.66667 7.95312C6.55556 8.29688 6.5 8.64583 6.5 9V14H12L1.875 3.875L2.9375 2.79167L17.0625 16.9375L16 18L13.5 15.5H4ZM15 12.75L13.5 11.25V9C13.5 8.02778 13.1597 7.20139 12.4792 6.52083C11.7986 5.84028 10.9722 5.5 10 5.5C9.68278 5.5 9.37778 5.54167 9.085 5.625C8.79222 5.70833 8.50694 5.82639 8.22917 5.97917L7.14583 4.88521C7.42361 4.68396 7.71875 4.52083 8.03125 4.39583C8.34375 4.27083 8.66667 4.17361 9 4.10417V3C9 2.72222 9.09722 2.48611 9.29167 2.29167C9.48611 2.09722 9.72222 2 10 2C10.2778 2 10.5139 2.09722 10.7083 2.29167C10.9028 2.48611 11 2.72222 11 3V4.10417C12.1806 4.32639 13.1424 4.89583 13.8854 5.8125C14.6285 6.72917 15 7.79167 15 9V12.75ZM9.99563 18C9.58188 18 9.22917 17.8531 8.9375 17.5594C8.64583 17.2656 8.5 16.9125 8.5 16.5H11.5C11.5 16.9167 11.3527 17.2708 11.0581 17.5625C10.7635 17.8542 10.4094 18 9.99563 18Z"/></svg>',
    bell: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 15.5V14H5V9C5 7.79 5.37 6.73 6.11 5.81C6.86 4.9 7.82 4.33 9 4.1V3C9 2.72 9.1 2.49 9.29 2.29C9.49 2.1 9.72 2 10 2C10.28 2 10.51 2.1 10.71 2.29C10.9 2.49 11 2.72 11 3V4.1C12.18 4.33 13.14 4.9 13.89 5.81C14.63 6.73 15 7.79 15 9V14H16V15.5H4ZM10 18C9.58 18 9.23 17.85 8.94 17.56C8.65 17.27 8.5 16.91 8.5 16.5H11.5C11.5 16.92 11.35 17.27 11.06 17.56C10.76 17.85 10.41 18 10 18ZM6.5 14H13.5V9C13.5 8.03 13.16 7.2 12.48 6.52C11.8 5.84 10.97 5.5 10 5.5C9.03 5.5 8.2 5.84 7.52 6.52C6.84 7.2 6.5 8.03 6.5 9V14Z"/></svg>',
    arrow: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4l-1.41 1.41L16.17 11H4v2h12.17l-5.58 5.59L12 20l8-8z"/></svg>',
  };

  /* ───────────────────────── stato ───────────────────────── */
  function uuid() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, function (c) {
      var r = (Math.random() * 16) | 0;
      return (c === "x" ? r : (r & 0x3) | 0x8).toString(16);
    });
  }
  function load() {
    try { return JSON.parse(localStorage.getItem(STORE_KEY) || "null") || {}; } catch (e) { return {}; }
  }
  var S = load();
  S.visitorId = S.visitorId || uuid();
  S.msgs = S.msgs || [];          // { k, kind: "vis"|"op"|"bot"|"email-form", text, id, t, status }
  S.lastId = S.lastId || 0;       // ultimo id del server gia' visto
  S.hidden = S.hidden || [];      // id del server da non mostrare (es. il messaggio "📧 Email per la risposta")
  S.unread = S.unread || 0;
  S.muted = !!S.muted;
  S.view = S.view || "home";
  function save() {
    try {
      S.msgs = S.msgs.slice(-150);
      localStorage.setItem(STORE_KEY, JSON.stringify(S));
    } catch (e) { /* storage pieno o bloccato: la chat funziona lo stesso */ }
  }
  var session = (function () {
    try { return JSON.parse(sessionStorage.getItem(STORE_KEY) || "{}"); } catch (e) { return {}; }
  })();
  function saveSession() {
    try { sessionStorage.setItem(STORE_KEY, JSON.stringify(session)); } catch (e) { /* ignora */ }
  }
  var open = !!session.open;
  var expanded = false;
  var starterContext = null; // testo del pulsante rapido, unito al primo messaggio vero
  var mq = window.matchMedia("(max-width: 768px)");
  function isMobile() { return mq.matches; }
  function hasConversation() { return S.msgs.some(function (m) { return m.kind === "vis" && m.id; }); }

  /* ───────────────────────── utilita' ───────────────────────── */
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  var EMOJI_RE = /(?:\p{Regional_Indicator}{2})|(?:\p{Extended_Pictographic}(?:️|\p{Emoji_Modifier})?(?:‍\p{Extended_Pictographic}(?:️|\p{Emoji_Modifier})?)*)/gu;
  function twemojiSrc(e) {
    var s = e.indexOf("‍") < 0 ? e.replace(/️/g, "") : e;
    var cps = [];
    for (var i = 0; i < s.length; ) {
      var cp = s.codePointAt(i);
      cps.push(cp.toString(16));
      i += cp > 0xffff ? 2 : 1;
    }
    return "https://cdnjs.cloudflare.com/ajax/libs/twemoji/12.1.1/72x72/" + cps.join("-") + ".png";
  }
  function emojify(html) {
    return html.replace(EMOJI_RE, function (e) {
      return '<img class="emoji" alt="' + e + '" src="' + twemojiSrc(e) + '" draggable="false">';
    });
  }
  function linkify(html) {
    return html.replace(/(https?:\/\/[^\s<]+[^\s<.,;:!?)\]'"])/g, '<a href="$1" target="_blank" rel="noopener noreferrer">$1</a>');
  }
  function rich(text) { return emojify(linkify(esc(text))); }
  function fmtTime(t) {
    try {
      return new Date(t).toLocaleTimeString(LANG === "it" ? "it-IT" : "en-GB", { hour: "2-digit", minute: "2-digit" });
    } catch (e) { return ""; }
  }
  function api(path, body) {
    var opts = body
      ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }
      : { method: "GET" };
    return fetch(API + path, opts).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) { j.__status = r.status; return j; });
    });
  }
  function leggiConfig() {
    return api("/api/chat/config").then(function (r) {
      autoreply = !!(r && r.success && r.autoreply);
      return autoreply;
    }).catch(function () { autoreply = false; return false; });
  }
  function ding() {
    if (S.muted) return;
    try {
      var Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      var ctx = ding.ctx || (ding.ctx = new Ctx());
      [[880, 0], [1318.5, 0.11]].forEach(function (n) {
        var o = ctx.createOscillator(), g = ctx.createGain();
        o.type = "sine"; o.frequency.value = n[0];
        g.gain.setValueAtTime(0.0001, ctx.currentTime + n[1]);
        g.gain.exponentialRampToValueAtTime(0.12, ctx.currentTime + n[1] + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + n[1] + 0.25);
        o.connect(g); g.connect(ctx.destination);
        o.start(ctx.currentTime + n[1]); o.stop(ctx.currentTime + n[1] + 0.3);
      });
    } catch (e) { /* audio non disponibile */ }
  }

  /* ───────────────────────── font ───────────────────────── */
  // I @font-face dentro uno Shadow DOM non vengono caricati: va dichiarato nella pagina.
  if (!document.getElementById("db-live-chat-font")) {
    var fs = document.createElement("style");
    fs.id = "db-live-chat-font";
    fs.textContent = "@font-face{font-family:'DBChatInter';font-style:normal;font-weight:400 700;font-display:swap;src:url(" + CFG.font + ") format('woff2');unicode-range:U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD;}";
    document.head.appendChild(fs);
  }

  /* ───────────────────────── stile ───────────────────────── */
  var CSS = [
    ":host{all:initial;color-scheme:light;}",
    "*{box-sizing:border-box;margin:0;padding:0;}",
    "button{background:none;border:0;font:inherit;color:inherit;cursor:pointer;text-align:center;-webkit-tap-highlight-color:transparent;}",
    "button:focus{outline:none;}button:focus-visible{outline:2px solid var(--action);outline-offset:var(--focus-offset,2px);}textarea:focus,input:focus{outline:none;}",
    "svg{display:block;fill:currentColor;}",
    "#root,#root *{font-family:'DBChatInter',Inter,-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;-webkit-font-smoothing:antialiased;letter-spacing:normal;}",
    "#root{--bg:" + CFG.color + ";--text:#fff;--action:" + CFG.action + ";--action-bg:color-mix(in srgb,var(--action),white 90%);--border:#e2e8ef;--op:#f5f7f9;",
    "  position:fixed;z-index:2147483000;right:" + CFG.offsetRight + "px;bottom:" + CFG.offsetBottom + "px;top:24px;width:372px;display:grid;grid-template-rows:1fr 56px;grid-template-areas:'content' 'bubble';row-gap:12px;pointer-events:none;color:#080f1a;font-size:16px;line-height:normal;}",
    "#root.mobile{right:0;bottom:0;top:0;left:0;width:auto;grid-template-columns:1fr;}",
    "#root.mobile.no-launcher #button{display:none;}",
    "#root.mobile #button{position:fixed;right:12px;bottom:12px;}",

    /* launcher */
    "#button{grid-area:bubble;justify-self:end;position:relative;width:56px;height:56px;pointer-events:auto;transform-origin:right bottom;}",
    "#button-body{width:56px;height:56px;border-radius:28px;background:var(--bg);color:var(--text);display:flex;align-items:center;justify-content:center;position:relative;box-shadow:0 2px 8px 0 rgba(8,15,26,.08),0 2px 2px 0 rgba(8,15,26,.12);transition:all .15s cubic-bezier(.4,0,.2,1);}",
    "@media (hover:hover){#button-body:hover{transform:scale(1.1);}}#button-body:active{transform:scale(.9);}",
    "#button-body i{position:absolute;display:flex;align-items:center;justify-content:center;transition:all .2s ease-in-out;opacity:0;}",
    "#button-body i.for-closed{inset:15px;transform:translateX(-10px);}#button-body i.for-closed svg{width:24px;height:24px;}",
    "#button-body i.for-opened{inset:14px;transform:translateX(-10px);}#button-body i.for-opened svg{width:28px;height:28px;}",
    "#button-body i.active{opacity:1;transform:translateX(0);}",
    "#new-message{position:absolute;top:-4px;right:-4px;min-width:20px;height:20px;border-radius:10px;background:#e81332;color:#fff;font-size:12px;font-weight:700;line-height:16px;padding:2px 4px;display:flex;align-items:center;justify-content:center;pointer-events:none;z-index:2;animation:shake .82s cubic-bezier(.36,.07,.19,.97) both;}",
    "@keyframes shake{10%,90%{transform:translateX(1px)}20%,80%{transform:translateX(-1px)}30%,50%,70%{transform:translateX(2px)}40%,60%{transform:translateX(-2px)}}",

    /* pannello */
    ".chat{grid-area:content;align-self:end;position:relative;width:372px;max-height:100%;background:#fff;border-radius:12px;box-shadow:0 8px 18px 0 rgba(0,18,46,.16);overflow:hidden;display:flex;flex-direction:column;pointer-events:auto;transition:height .2s ease-in-out,opacity .3s,transform .3s;}",
    ".chat.view-chat{height:700px;}.chat.view-chat.expanded{height:100%;}",
    ".chat.enter{opacity:.01;transform:translateX(8px);}",
    "#root.mobile .chat{position:fixed;inset:0;width:100%;height:100%;max-height:none;border-radius:0;}",
    ".view{display:flex;flex-direction:column;min-height:0;flex:1 1 auto;transition:opacity .3s;}",
    ".view.leaving{position:absolute;inset:0;opacity:0;pointer-events:none;}",
    ".view.entering{opacity:.01;}",

    /* bottoni-icona (28 desktop, 44 mobile) */
    ".ib{position:relative;width:28px;height:28px;display:flex;align-items:center;justify-content:center;color:currentColor;flex:0 0 auto;--focus-offset:-2px;}",
    ".ib svg{width:20px;height:20px;transition:all .16s ease-in-out;}",
    ".ib::before{content:'';position:absolute;inset:0;border-radius:8px;background:var(--action-bg);opacity:0;transition:all .16s ease-in-out;z-index:-1;}",
    "@media (hover:hover){.ib:hover{color:var(--action);}.ib:hover::before{opacity:1;}.ib:hover .tip{opacity:1;transform:translate(0,-50%);}}",
    ".on-blue .ib::before{background:rgba(8,15,26,.16);}@media (hover:hover){.on-blue .ib:hover{color:var(--text);}}",
    "#root.mobile .ib{width:44px;height:44px;}#root.mobile .ib svg{width:24px;height:24px;}#root.mobile .ib::before{display:none;}",
    ".tip{position:absolute;top:50%;right:100%;margin-right:10px;transform:translate(5px,-50%);background:#fff;color:#06132b;font-size:13px;line-height:normal;font-weight:400;padding:6px 8px;border-radius:4px;box-shadow:0 8px 20px 0 rgba(0,27,71,.24);white-space:nowrap;opacity:0;pointer-events:none;transition:all .16s ease-in-out;z-index:1;}",
    ".tip.right{right:auto;left:calc(100% + 4px);margin-right:0;transform:translate(-5px,-50%);}",
    "#root.mobile .tip{display:none;}",

    /* home: header blu */
    ".chat-header{position:relative;z-index:4;background:var(--bg);color:var(--text);padding:20px;display:flex;flex-direction:column;flex:0 0 auto;}",
    ".chat-header .bgimg{position:absolute;inset:0;background-image:url(" + CFG.header + ");background-size:cover;background-position:center 35%;opacity:.16;overflow:hidden;pointer-events:none;}",
    ".hrow{position:relative;display:flex;align-items:center;gap:8px;height:40px;}",
    ".ava{width:32px;height:32px;border-radius:4px;background-color:var(--bg);background-image:url(" + CFG.logo + ");background-size:cover;background-position:center;flex:0 0 auto;}",
    ".hbtns{margin-left:auto;margin-right:-2px;display:flex;flex-direction:row-reverse;align-items:center;}",
    ".htexts{position:relative;margin-top:85px;padding-bottom:28px;display:flex;flex-direction:column;gap:12px;line-height:20px;}",
    ".htexts h2{font-size:24px;font-weight:700;line-height:31px;margin-top:4px;white-space:nowrap;overflow:hidden;max-width:100%;}",
    ".htexts h2 img.emoji{width:31px;height:31px;}",
    ".htexts .sub{padding-bottom:2px;overflow:hidden;font-size:16px;}",
    "img.emoji{display:inline;width:1.25em;height:1.25em;margin:0 2px -5px;vertical-align:baseline;}",
    "#root.mobile .chat-header{padding:12px 16px 16px;}",
    "#root.mobile .hbtns{margin-right:-12px;}",
    "#root.mobile .htexts{margin-top:43px;padding:12px 0;}",

    /* home: card */
    ".starters{position:relative;z-index:9;margin-top:-30px;padding:0 20px;display:flex;flex-direction:column;overflow:auto;flex:0 1 auto;}",
    "#root.mobile .starters{margin-top:12px;padding:0 16px;flex:1 1 auto;}#root.mobile .starters::before{content:'';flex:1 1 auto;}",
    ".card{border:1px solid var(--border);border-radius:12px;margin-bottom:8px;overflow:hidden;background:#fff;flex:0 0 auto;}",
    ".starter{display:flex;width:100%;align-items:center;justify-content:space-between;gap:8px;padding:14px 16px;background:transparent;--focus-offset:-4px;}",
    ".starter span{font-size:14px;font-weight:500;line-height:20px;color:#06132b;text-align:left;overflow:hidden;}",
    ".starter svg{width:20px;height:20px;flex-shrink:0;fill:#080f1a;transition:all .2s ease-in-out;}",
    ".starter:hover{background:var(--action-bg);outline:1px solid var(--border);}",
    ".divider{border-bottom:1px solid var(--border);margin:0 16px;}",
    ".startchat{display:flex;width:100%;min-height:60px;align-items:center;gap:8px;padding:16px;border:1px solid var(--border);border-radius:12px;background:#fff;flex:0 0 auto;--focus-offset:-4px;}",
    ".startchat:hover{background:var(--action-bg);}",
    ".startchat .tx{display:flex;flex-direction:column;align-items:flex-start;gap:2px;flex:1 1 auto;min-width:0;}",
    ".startchat .t1{font-size:14px;font-weight:500;line-height:20px;color:#080f1a;}",
    ".startchat .t2{font-size:12px;line-height:16px;color:#4c596b;text-align:left;}",
    ".startchat svg{width:20px;height:20px;flex-shrink:0;fill:var(--action);}",

    /* home: barra in basso */
    ".nav-wrap{background:#fff;padding:0 20px;flex:0 0 auto;}",
    ".nav{display:flex;justify-content:center;align-items:flex-start;gap:4px;padding:12px 20px;border-top:1px solid transparent;}",
    "#root.mobile .nav-wrap{padding:0 16px;}#root.mobile .nav{padding:10px 20px;}",
    ".navbtn{flex:1 1 0;display:flex;flex-direction:column;align-items:center;gap:2px;font-size:12px;font-weight:500;line-height:16px;color:#080f1a;}",
    ".navbtn svg{width:24px;height:24px;}",
    ".navbtn .fill-on{fill:var(--action);}",
    ".navbtn.chat-tab{color:#647491;}.navbtn.chat-tab .outline{fill:#647491;}.navbtn.chat-tab .fill{fill:var(--action);opacity:0;}",
    "@media (hover:hover){.navbtn.chat-tab:hover{color:#080f1a;}.navbtn.chat-tab:hover .outline{opacity:0;}.navbtn.chat-tab:hover .fill{opacity:1;}}",

    /* vista chat */
    ".topbar{padding:20px 20px 16px;color:#647495;flex:0 0 auto;}",
    ".topbar .row{display:flex;align-items:center;gap:12px;}",
    ".topbar .back{margin:0 -2px;}",
    ".topbar .title{font-size:14px;font-weight:500;line-height:20px;color:#080f1a;white-space:nowrap;overflow:hidden;flex:1 1 auto;min-width:0;}",
    ".topbar .title img.emoji{width:20px;height:20px;}",
    ".topbar .hbtns{margin-right:-2px;}",
    "#root.mobile .topbar .back{margin:0 -12px;}#root.mobile .topbar .hbtns{margin-right:-12px;}",
    "@media (max-height:899px){.ib.expand{display:none;}}#root.mobile .ib.expand{display:none;}",
    "#conversation-group{flex:1 1 auto;min-height:160px;overflow:hidden auto;padding:0 20px;display:flex;flex-direction:column;scrollbar-width:none;}",
    "#conversation-group::-webkit-scrollbar{display:none;}",
    "#conversation-group::before{content:'';display:block;flex:1 1 0%;}",
    "#messages{margin-top:10px;padding-bottom:16px;}",
    "#messages::after{content:'';display:block;clear:both;}",
    ".message{display:inline-block;clear:both;position:relative;max-width:85%;margin:2px 0;padding:16px;border-radius:12px;font-size:14px;line-height:20px;overflow-wrap:break-word;white-space:break-spaces;transition:margin .28s ease-in-out;}",
    ".message img.emoji{width:20px;height:20px;margin:0 1px 0 2px;vertical-align:-5px;}",
    ".message a{color:inherit;text-decoration:underline;}",
    ".message-operator{float:left;background:var(--op);color:#06132b;}",
    ".message-visitor{float:right;background:var(--bg);color:var(--text);}",
    ".message-operator+.message-visitor,.message-visitor+.message-operator{margin-top:9px;}",
    ".message-visitor.not-delivered{outline:1px solid var(--border);background:#fff;color:#647491;margin-bottom:22px;cursor:pointer;}",
    ".resend{position:absolute;bottom:-22px;right:0;font-size:12px;color:#e81332;white-space:nowrap;}",
    ".message.timestamp-visible{margin-bottom:26px;}",
    ".stamp{position:absolute;top:calc(100% + 4px);font-size:12px;color:#647491;white-space:nowrap;}",
    ".message-operator .stamp{left:12px;}.message-visitor .stamp{right:12px;}",
    ".message.appear{animation:msgIn .3s ease both;}",
    "@keyframes msgIn{from{opacity:.01;transform:translateY(10px)}to{opacity:1;transform:none}}",
    ".typing span{display:inline-block;width:4px;height:4px;margin:11px 1px 0;border-radius:50%;background:#000;opacity:.4;animation:blink 1.3s linear infinite;}",
    ".typing span:first-child{margin-left:4px;}.typing span:nth-child(2){animation-delay:-1.1s;}.typing span:nth-child(3){animation-delay:-.9s;}",
    "@keyframes blink{0%,60%,100%{transform:initial}30%{transform:translateY(-5px)}}",
    ".email-form{margin-top:10px;position:relative;}",
    ".email-form .ef-row{position:relative;}",
    ".email-form input.ef-name{padding-right:16px;margin-bottom:8px;}",
    ".email-form input{display:block;width:100%;font:inherit;font-size:16px;line-height:normal;padding:12px 44px 12px 16px;border-radius:12px;border:1px solid rgba(108,125,159,.24);background:#fff;color:#080f1a;outline:none;}",
    ".email-form input::placeholder{color:#647491;opacity:1;}",
    ".email-form button{position:absolute;right:6px;top:50%;transform:translateY(-50%);width:32px;height:32px;display:flex;align-items:center;justify-content:center;border-radius:8px;color:var(--action);}",
    ".email-form button svg{width:22px;height:22px;transform:rotate(0deg);}",
    ".email-form button:hover{background:var(--action-bg);}",
    ".email-form.error input{border-color:#f6303a;}",
    ".shake{animation:shake .82s cubic-bezier(.36,.07,.19,.97) both;}",

    /* campo messaggio */
    ".input-group{position:relative;z-index:3;background:#fff;padding:0 20px 16px;flex:0 0 auto;}",
    ".input-group hr{border:0;border-bottom:1px solid #dbdfe6;height:0;}",
    ".irow{display:flex;align-items:center;gap:12px;}",
    ".ainote{margin:6px 0 0;font-size:11px;line-height:1.35;color:#647491;text-align:center;}",
    "textarea{flex:1 1 auto;border:0;resize:none;font:inherit;font-size:14px;line-height:20px;padding:16px 0;height:52px;max-height:132px;overflow:hidden auto;background:#fff;color:#080f1a;outline:none;white-space:pre-wrap;scrollbar-width:none;}",
    "textarea::placeholder{color:#647491;opacity:1;}",
    ".sendbtn{position:relative;width:24px;height:24px;flex:0 0 24px;display:flex;align-items:center;justify-content:center;color:rgba(100,116,145,.5);--focus-offset:2px;}",
    ".sendbtn svg{width:20px;height:20px;transition:all .16s ease-in-out;}",
    ".sendbtn::before{content:'';position:absolute;width:28px;height:28px;top:calc(50% - 14px);left:calc(50% - 14px);border-radius:8px;background:var(--action-bg);opacity:0;z-index:-1;transition:all .16s ease-in-out;}",
    ".sendbtn:disabled{cursor:default;}.sendbtn:disabled svg{fill:#c9cbd8;}",
    "@media (hover:hover){.sendbtn:not(:disabled):hover{color:var(--action);}.sendbtn:not(:disabled):hover::before{opacity:1;}.sendbtn:not(:disabled):hover .tooltip{opacity:1;transform:translate(-50%,-10px);}}",
    ".tooltip{position:absolute;bottom:calc(100% + 4px);left:50%;transform:translate(-50%,0);display:flex;flex-direction:column;align-items:center;gap:8px;background:#fff;color:#080f1a;font-size:14px;line-height:18px;padding:5px 8px;border-radius:4px;box-shadow:0 8px 20px 0 rgba(0,27,71,.24);white-space:nowrap;opacity:0;pointer-events:none;z-index:10;transition:opacity .16s ease-in-out,transform .16s ease-in-out;}",
    ".tooltip .sc{display:flex;align-items:center;gap:4px;font-size:12px;color:#647491;}.tooltip .sc svg{width:20px;height:20px;fill:#647491;}",
    ".ficons{display:flex;justify-content:space-between;align-items:center;color:#647491;}",
    ".emojibtn{width:24px;height:24px;margin:3px 0;}",
    ".emojibtn::before{width:28px;height:28px;inset:auto;top:calc(50% - 14px);left:calc(50% - 14px);}",
    "#root.mobile textarea{font-size:16px;}",
    "#root.mobile .sendbtn{width:44px;height:44px;flex:0 0 44px;transform:translateX(10px);}#root.mobile .sendbtn svg{width:22px;height:22px;}",
    "#root.mobile .emojibtn{width:44px;height:44px;margin-left:-8px;margin-top:0;margin-bottom:0;}",
    ".picker{position:absolute;bottom:100%;left:20px;right:20px;background:#fff;border-radius:12px;box-shadow:0 6px 32px 0 rgba(0,18,46,.16);padding:10px;display:grid;grid-template-columns:repeat(8,1fr);gap:2px;z-index:11;transition:opacity .3s,bottom .3s;}",
    ".picker button{height:34px;border-radius:6px;display:flex;align-items:center;justify-content:center;}",
    ".picker button:hover{background:#eff2f6;}.picker img.emoji{width:22px;height:22px;margin:0;}",

    /* menu opzioni */
    ".menu{position:absolute;right:18px;top:64px;background:#fff;border-radius:8px;padding:4px;z-index:12;box-shadow:0 2px 2px 0 rgba(8,15,26,.12),0 2px 8px 0 rgba(8,15,26,.08);transition:opacity .2s,transform .2s;}",
    ".menu button{display:flex;align-items:center;width:100%;padding:8px;border-radius:6px;color:#647495;}",
    ".menu button:hover{background:#eff2f6;}",
    ".menu svg{width:20px;height:20px;fill:#8894ab;}",
    ".menu span{margin-left:8px;font-size:14px;line-height:20px;color:#06132b;white-space:nowrap;}",

    /* messaggio volante (desktop, a chat chiusa) */
    ".fly{grid-area:content;align-self:end;justify-self:end;position:relative;min-width:220px;max-width:320px;padding:10px;background:#fff;border-radius:12px;box-shadow:0 12px 32px 0 rgba(8,15,26,.12);pointer-events:auto;display:flex;flex-direction:column;transition:opacity .3s,transform .3s;}",
    ".fly.enter{opacity:.01;transform:translateX(8px);}",
    ".fly .mc{padding:10px 10px 1px;font-size:14px;line-height:18px;overflow-wrap:break-word;white-space:pre-line;max-width:320px;cursor:pointer;}",
    ".fly .mc img.emoji{width:18px;height:18px;margin:0 2px -4px;}",
    ".fly .ig{display:flex;padding:20px 10px 10px;}",
    ".fly .ig button{flex:1 1 0%;padding:12px 16px;border-radius:12px;border:1px solid #d3dbe5;font-size:14px;line-height:18px;color:#647491;text-align:left;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}",
    ".fly .cw{position:absolute;bottom:100%;left:0;width:100%;height:45px;opacity:0;transform:translate(12px,33px);transition:opacity .3s;}",
    ".fly:hover .cw{opacity:1;}",
    ".fly .x{position:absolute;top:0;right:0;width:28px;height:28px;border-radius:50%;background:#fff;box-shadow:0 2px 8px 0 rgba(8,15,26,.08);display:flex;align-items:center;justify-content:center;}",
    ".fly .x svg{width:20px;height:20px;fill:#8894ab;}.fly .x:hover{background:var(--action-bg);}.fly .x:hover svg{fill:var(--action);}",
    "@media (prefers-reduced-motion:reduce){*{transition-duration:0s!important;animation-duration:0s!important;}}",
  ].join("\n");

  /* ───────────────────────── montaggio ───────────────────────── */
  var host = document.createElement("div");
  host.id = "db-live-chat";
  host.setAttribute("style", "all:initial;position:fixed;z-index:2147483000;inset:auto;width:0;height:0;");
  var shadow = host.attachShadow({ mode: "open" });
  shadow.innerHTML = "<style>" + CSS + "</style>" +
    '<div id="root" role="region" aria-label="' + esc(T.region) + '"></div>';
  var root = shadow.getElementById("root");
  function mount() { (document.body || document.documentElement).appendChild(host); render(); startPolling(); bindOpeners(); maybeFly(); leggiConfig(); }

  /* ───────────────────────── pezzi di interfaccia ───────────────────────── */
  function ib(cls, icon, label, tipRight) {
    return '<button type="button" class="ib ' + cls + '" aria-label="' + esc(label) + '">' + icon +
      '<span class="tip' + (tipRight ? " right" : "") + '">' + esc(label) + "</span></button>";
  }
  function homeHTML() {
    var m = isMobile();
    return '<div class="view view-home">' +
      '<div class="chat-header on-blue"><div class="bgimg"></div>' +
        '<div class="hrow"><div class="ava" role="img" aria-label="Dream Brothers"></div>' +
          '<div class="hbtns">' + (m ? ib("minimize", I.close, T.minimize) : "") + ib("options", I.options, T.options) + "</div></div>" +
        '<div class="htexts"><h2>' + rich(T.hello) + '</h2><div class="sub">' + rich(T.welcome) + "</div></div>" +
      "</div>" +
      '<div class="starters">' +
        '<div class="card">' +
          '<button type="button" class="starter" data-starter="product"><span>' + esc(T.starterProduct) + "</span>" + I.chevron + "</button>" +
          '<div class="divider"></div>' +
          '<button type="button" class="starter" data-starter="order"><span>' + esc(T.starterOrder) + "</span>" + I.chevron + "</button>" +
        "</div>" +
        '<button type="button" class="startchat"><span class="tx"><span class="t1">' + esc(T.chatWithUs) + '</span><span class="t2">' + esc(T.replyFast) + "</span></span>" + I.send + "</button>" +
      "</div>" +
      '<div class="nav-wrap"><div class="nav">' +
        '<button type="button" class="navbtn home-tab" aria-current="page">' + I.home + esc(T.navHome) + "</button>" +
        '<button type="button" class="navbtn chat-tab">' + I.chat + esc(T.navChat) + "</button>" +
      "</div></div>" +
    "</div>";
  }
  function chatHTML() {
    var m = isMobile();
    return '<div class="view view-chat">' +
      '<div class="topbar"><div class="row">' +
        ib("back", I.back, T.back, true) +
        '<div class="title">' + rich(T.hello) + "</div>" +
        '<div class="hbtns">' + (m ? ib("minimize", I.close, T.minimize) : "") + ib("options", I.options, T.options) +
          (m ? "" : ib("expand", I.expand, expanded ? T.collapse : T.expand)) + "</div>" +
      "</div></div>" +
      '<div id="conversation-group"><div id="messages" aria-live="polite"></div></div>' +
      '<div class="input-group"><hr>' +
        '<div class="irow"><textarea id="new-message-textarea" rows="1" aria-label="' + esc(T.placeholder) + '" placeholder="' + esc(T.placeholder) + '"></textarea>' +
          '<button type="button" class="sendbtn" disabled aria-label="' + esc(T.send) + '">' + I.send +
            '<span class="tooltip">' + esc(T.send) + '<span class="sc">' + esc(T.shortcut) + " " + I.enter + "</span></span></button></div>" +
        '<div class="ficons"><button type="button" class="ib emojibtn" aria-label="' + esc(T.emoji) + '">' + I.emoji + "</button></div>" +
        (CFG.mode === "human" ? '<p class="ainote">' + esc(T.aiNote) + "</p>" : "") +
      "</div>" +
    "</div>";
  }
  function messageHTML(m) {
    if (m.kind === "email-form") {
      return '<div class="message message-operator" data-k="' + m.k + '">' + rich(T.askEmail) +
        '<form class="email-form" novalidate>' +
        (nomeCliente() ? "" : '<input class="ef-name" type="text" name="nome" autocomplete="given-name" maxlength="40" placeholder="' + esc(T.namePh) + '" aria-label="' + esc(T.namePh) + '">') +
        '<div class="ef-row"><input type="email" autocomplete="email" inputmode="email" placeholder="' + esc(T.emailPh) + '" aria-label="' + esc(T.emailPh) + '">' +
        '<button type="submit" aria-label="' + esc(T.send) + '">' + I.arrow + "</button></div></form></div>";
    }
    if (m.kind === "typing") return '<div class="message message-operator typing" data-k="' + m.k + '"><span></span><span></span><span></span></div>';
    var cls = m.kind === "vis" || m.kind === "vis-local" ? "message-visitor" : "message-operator";
    if (m.status === "failed") cls += " not-delivered";
    return '<div class="message ' + cls + '" data-k="' + m.k + '"><span class="message-content">' + rich(m.text) + "</span>" +
      (m.status === "failed" ? '<span class="resend">' + esc(T.notDelivered) + "</span>" : "") + "</div>";
  }

  /* ───────────────────────── rendering ───────────────────────── */
  var els = {};
  function render() {
    root.classList.toggle("mobile", isMobile());
    var showMobileLauncher = CFG.mobileLauncher === "on" || (CFG.mobileLauncher === "auto" && (hasConversation() || S.unread > 0));
    root.classList.toggle("no-launcher", isMobile() && (!showMobileLauncher || open));
    root.innerHTML = "";
    if (open) {
      var chat = document.createElement("div");
      chat.className = "chat" + (S.view === "chat" ? " view-chat" : "") + (expanded ? " expanded" : "");
      chat.innerHTML = S.view === "chat" ? chatHTML() : homeHTML();
      root.appendChild(chat);
      els.chat = chat;
      wireView(chat.firstChild);
      if (isMobile()) lockScroll(true);
    } else {
      lockScroll(false);
      if (flyVisible) root.appendChild(flyEl());
    }
    root.appendChild(buttonEl());
  }
  function buttonEl() {
    var b = document.createElement("div");
    b.id = "button";
    b.innerHTML = '<button type="button" id="button-body" aria-label="' + esc((open ? T.closeWidget : T.openWidget) + (S.unread ? ", " + T.unread + ": " + S.unread : "")) + '">' +
      '<i class="for-closed' + (open ? "" : " active") + '">' + I.bubble + "</i>" +
      '<i class="for-opened' + (open ? " active" : "") + '">' + I.close + "</i></button>" +
      (S.unread && !open ? '<div id="new-message" aria-hidden="true">' + S.unread + "</div>" : "");
    b.firstChild.addEventListener("click", function () { open ? closeChat() : openChat(); });
    return b;
  }
  var flyVisible = false;
  var flyText = T.opMsg;
  function flyEl() {
    var f = document.createElement("div");
    f.className = "fly enter";
    f.setAttribute("data-testid", "flyMessage");
    f.innerHTML = '<div class="mc">' + rich(flyText) + "</div>" +
      '<div class="ig"><button type="button">' + esc(T.placeholder) + "</button></div>" +
      '<div class="cw"><button type="button" class="x" aria-label="' + esc(T.closeWidget) + '">' + I.close + "</button></div>";
    f.querySelector(".mc").addEventListener("click", function () { openChat("chat"); });
    f.querySelector(".ig button").addEventListener("click", function () { openChat("chat", true); });
    f.querySelector(".x").addEventListener("click", function (e) {
      e.stopPropagation();
      flyVisible = false; session.flyDismissed = true; saveSession();
      S.unread = 0; save(); render();
    });
    requestAnimationFrame(function () { requestAnimationFrame(function () { f.classList.remove("enter"); }); });
    return f;
  }

  function wireView(v) {
    v.querySelectorAll(".options").forEach(function (b) { b.addEventListener("click", function (e) { e.stopPropagation(); toggleMenu(b); }); });
    v.querySelectorAll(".minimize").forEach(function (b) { b.addEventListener("click", closeChat); });
    if (v.classList.contains("view-home")) {
      v.querySelectorAll(".starter").forEach(function (b) {
        b.addEventListener("click", function () { useStarter(b.getAttribute("data-starter")); });
      });
      v.querySelector(".startchat").addEventListener("click", function () { switchView("chat", true); });
      v.querySelector(".chat-tab").addEventListener("click", function () { switchView("chat", true); });
      return;
    }
    v.querySelector(".back").addEventListener("click", function () { switchView("home"); });
    var ex = v.querySelector(".expand");
    if (ex) ex.addEventListener("click", function () {
      expanded = !expanded;
      els.chat.classList.toggle("expanded", expanded);
      ex.setAttribute("aria-label", expanded ? T.collapse : T.expand);
      ex.querySelector(".tip").textContent = expanded ? T.collapse : T.expand;
    });
    els.list = v.querySelector("#messages");
    els.scroll = v.querySelector("#conversation-group");
    els.ta = v.querySelector("textarea");
    els.send = v.querySelector(".sendbtn");
    renderMessages();
    els.ta.addEventListener("input", function () { autosize(); els.send.disabled = !els.ta.value.trim(); });
    els.ta.addEventListener("keydown", function (e) {
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); sendFromInput(); }
    });
    els.send.addEventListener("click", sendFromInput);
    v.querySelector(".emojibtn").addEventListener("click", function (e) { e.stopPropagation(); togglePicker(v); });
    els.list.addEventListener("click", onMessageClick);
  }
  function autosize() {
    var ta = els.ta;
    ta.style.height = "52px";
    ta.style.height = Math.min(ta.scrollHeight, 132) + "px";
  }
  function renderMessages() {
    if (!els.list) return;
    var all = [{ k: "welcome", kind: "op", text: T.opMsg }].concat(S.msgs);
    if (typingOn || aspettoLily) all.push({ k: "typing", kind: "typing" });
    els.list.innerHTML = all.map(messageHTML).join("");
    var form = els.list.querySelector(".email-form");
    if (form) form.addEventListener("submit", submitEmail);
    scrollDown();
  }
  function appendMessage(m) {
    if (!els.list || !els.list.isConnected) return;
    var t = els.list.querySelector('[data-k="typing"]');
    if (t) t.remove();
    var wrap = document.createElement("div");
    wrap.innerHTML = messageHTML(m);
    var node = wrap.firstChild;
    node.classList.add("appear");
    els.list.appendChild(node);
    var form = node.querySelector && node.querySelector(".email-form");
    if (form) form.addEventListener("submit", submitEmail);
    if (aspettoLily && m.kind !== "typing") mostraPuntini();
    scrollDown();
  }
  function mostraPuntini() {
    if (!els.list || !els.list.isConnected || els.list.querySelector('[data-k="typing"]')) return;
    var w = document.createElement("div");
    w.innerHTML = messageHTML({ k: "typing", kind: "typing" });
    els.list.appendChild(w.firstChild);
    scrollDown();
  }
  function togliPuntini() {
    aspettoLily = false;
    var t = els.list && els.list.querySelector('[data-k="typing"]');
    if (t) t.remove();
  }
  function scrollDown() {
    if (!els.scroll) return;
    requestAnimationFrame(function () { els.scroll.scrollTop = els.scroll.scrollHeight; });
  }
  function onMessageClick(e) {
    var el = e.target.closest(".message");
    if (!el || e.target.closest("a,form")) return;
    var k = el.getAttribute("data-k");
    var m = S.msgs.find(function (x) { return x.k === k; });
    if (m && m.status === "failed") { retry(m); return; }
    var stamp = el.querySelector(".stamp");
    if (stamp) { stamp.remove(); el.classList.remove("timestamp-visible"); return; }
    if (!m || !m.t) return;
    var s = document.createElement("span");
    s.className = "stamp";
    s.textContent = fmtTime(m.t);
    el.appendChild(s);
    el.classList.add("timestamp-visible");
  }

  /* ───────────────────────── azioni ───────────────────────── */
  function openChat(view, focus) {
    open = true; session.open = true; flyVisible = false; session.flyDismissed = true; saveSession();
    if (view) S.view = view;
    S.unread = 0; save();
    render();
    var c = els.chat;
    if (c) {
      c.classList.add("enter");
      requestAnimationFrame(function () { requestAnimationFrame(function () { c.classList.remove("enter"); }); });
    }
    if (focus && els.ta) setTimeout(function () { els.ta.focus({ preventScroll: true }); }, 50);
    leggiConfig();
    schedulePoll(0);
  }
  function closeChat() {
    var c = els.chat;
    open = false; session.open = false; saveSession();
    closeMenus();
    if (c && c.isConnected) {
      c.classList.add("enter");
      setTimeout(render, 300);
      var bb = shadow.getElementById("button-body");
      if (bb) {
        bb.querySelector(".for-closed").classList.add("active");
        bb.querySelector(".for-opened").classList.remove("active");
      }
    } else render();
  }
  function switchView(view, focus) {
    closeMenus();
    if (S.view === view || !els.chat) return;
    S.view = view; save();
    var c = els.chat;
    var old = c.firstChild;
    old.classList.add("leaving");
    var wrap = document.createElement("div");
    wrap.innerHTML = view === "chat" ? chatHTML() : homeHTML();
    var nv = wrap.firstChild;
    nv.classList.add("entering");
    c.appendChild(nv);
    c.classList.toggle("view-chat", view === "chat");
    wireView(nv);
    requestAnimationFrame(function () { requestAnimationFrame(function () { nv.classList.remove("entering"); }); });
    setTimeout(function () { if (old.parentNode) old.parentNode.removeChild(old); }, 300);
    if (focus && els.ta) setTimeout(function () { els.ta.focus({ preventScroll: true }); }, 60);
  }
  function key() { return "m" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
  function push(m) {
    m.k = m.k || key();
    m.t = m.t || Date.now();
    S.msgs.push(m);
    save();
    appendMessage(m);
    return m;
  }
  var typingOn = false;
  function botSay(text, delay) {
    typingOn = true;
    appendMessage({ k: "typing", kind: "typing" });
    setTimeout(function () {
      typingOn = false;
      push({ kind: "bot", text: text });
    }, delay || 900);
  }
  function useStarter(which) {
    var text = which === "order" ? T.starterOrder : T.starterProduct;
    starterContext = text;
    switchView("chat");
    setTimeout(function () {
      push({ kind: "vis-local", text: text });
      botSay(which === "order" ? T.botOrder : T.botProduct);
      setTimeout(function () { if (els.ta) els.ta.focus({ preventScroll: true }); }, 1000);
    }, 320);
  }
  function sendFromInput() {
    var text = els.ta.value.trim();
    if (!text) return;
    els.ta.value = "";
    autosize();
    els.send.disabled = true;
    var m = push({ kind: "vis", text: text, status: "sending" });
    leggiConfig().then(function () { deliver(m); });
  }
  function deliver(m) {
    var body = { visitorId: S.visitorId, text: m.text, page: location.href, email: S.email || undefined, name: nomeCliente() || undefined, mode: CFG.mode };
    if (starterContext && !hasConversation()) body.text = starterContext + "\n" + m.text;
    api("/api/chat/send", body).then(function (r) {
      if (r && r.success) {
        m.id = r.messageId; m.status = "sent";
        if (r.messageId > S.lastId) S.lastId = r.messageId;
        starterContext = null;
        if (!S.pendingSince) S.pendingSince = Date.now();
        save();
        if (autoreply) {
          aspettoLily = true;
          S.aspettoLilyDa = Date.now();
          // Ritmo umano: i puntini partono dopo, come chi legge prima di scrivere.
          setTimeout(mostraPuntini, CFG.mode === "human" ? 9000 : 700);
          schedulePoll(2000);
        } else {
          schedulePoll(4000);
        }
      } else {
        m.status = "failed"; save(); renderMessages();
        if (r && r.__status === 429) botSay(T.tooMany, 300);
      }
    }).catch(function () { m.status = "failed"; save(); renderMessages(); });
  }
  function retry(m) { m.status = "sending"; save(); renderMessages(); deliver(m); }
  /** Il nome se lo sappiamo: detto nel modulo, oppure dall'account del negozio. */
  function nomeCliente() { return S.name || CFG.customerName || ""; }
  function submitEmail(e) {
    e.preventDefault();
    var form = e.currentTarget;
    var input = form.querySelector('input[type="email"]');
    var nomeInput = form.querySelector('input[name="nome"]');
    var nome = nomeInput ? nomeInput.value.trim().slice(0, 40) : "";
    var email = input.value.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
      form.classList.remove("shake"); void form.offsetWidth;
      form.classList.add("error", "shake");
      return;
    }
    form.classList.remove("error");
    input.disabled = true;
    api("/api/chat/contact", { visitorId: S.visitorId, email: email, name: nome || nomeCliente() || undefined, page: location.href }).then(function (r) {
      if (!r || !r.success) { input.disabled = false; form.classList.add("error", "shake"); return; }
      S.email = email.toLowerCase();
      if (nome) S.name = nome.split(/\s+/).map(function (p) {
        return p === p.toLowerCase() || p === p.toUpperCase() ? p.charAt(0).toUpperCase() + p.slice(1).toLowerCase() : p;
      }).join(" ");
      if (r.messageId) { S.hidden.push(r.messageId); if (r.messageId > S.lastId) S.lastId = r.messageId; }
      S.msgs = S.msgs.filter(function (x) { return x.kind !== "email-form"; });
      save();
      renderMessages();
      var grazie = T.emailThanks.replace("{email}", S.email);
      if (nomeCliente()) grazie = grazie.replace(/^(Perfetto|Perfect)!/, "$1, " + nomeCliente() + "!");
      push({ kind: "bot", text: grazie });
    }).catch(function () { input.disabled = false; form.classList.add("error", "shake"); });
  }
  function antiFantasma() {
    // Nessuna risposta umana entro 2 minuti: chiediamo l'email, cosi' se chiude la
    // pagina la risposta non si perde. Una volta sola per conversazione.
    if (!S.pendingSince || S.askedEmail || S.email) return;
    if (Date.now() - S.pendingSince < (autoreply ? ATTESA_LILY_MS : ANTI_FANTASMA_MS)) return;
    togliPuntini();
    S.askedEmail = true;
    var m = { kind: "email-form", k: key(), t: Date.now() };
    S.msgs.push(m); save();
    if (open && S.view === "chat") appendMessage(m);
    else { S.unread += 1; save(); if (!open) { flyText = T.askEmail; showFly(); } }
  }

  /* menu opzioni ed emoji */
  function closeMenus() { shadow.querySelectorAll(".menu,.picker").forEach(function (n) { n.remove(); }); }
  function toggleMenu(btn) {
    var existing = shadow.querySelector(".menu");
    closeMenus();
    if (existing) return;
    var menu = document.createElement("div");
    menu.className = "menu";
    menu.innerHTML = '<ul style="list-style:none"><li><button type="button">' + (S.muted ? I.bell : I.bellOff) +
      "<span>" + esc(S.muted ? T.muteOff : T.muteOn) + "</span></button></li></ul>";
    var top = btn.getBoundingClientRect().bottom - els.chat.getBoundingClientRect().top + (isMobile() ? 0 : 10);
    menu.style.top = Math.round(top) + "px";
    menu.querySelector("button").addEventListener("click", function () { S.muted = !S.muted; save(); closeMenus(); });
    els.chat.appendChild(menu);
  }
  var EMOJIS = "😀 😂 😊 😍 🥰 😘 😉 😎 🤔 😅 😢 😭 😡 😮 🙏 👍 👎 👋 👏 🙌 💪 ❤️ 💙 🔥 ✨ 🎉 🎁 📦 🚚 ✅ ❌ ⭐ 💬 📧 🛍️ 💸 ⏰ 🖼️ 🏔️ 🌙".split(" ");
  function togglePicker(v) {
    var existing = shadow.querySelector(".picker");
    closeMenus();
    if (existing) return;
    var p = document.createElement("div");
    p.className = "picker";
    p.innerHTML = EMOJIS.map(function (e) { return '<button type="button" data-e="' + e + '" aria-label="' + e + '">' + emojify(e) + "</button>"; }).join("");
    p.addEventListener("click", function (e) {
      var b = e.target.closest("button");
      if (!b) return;
      e.stopPropagation();
      var ta = els.ta, s = ta.selectionStart || ta.value.length, en = ta.selectionEnd || ta.value.length;
      ta.value = ta.value.slice(0, s) + b.getAttribute("data-e") + ta.value.slice(en);
      ta.focus();
      ta.selectionStart = ta.selectionEnd = s + b.getAttribute("data-e").length;
      els.send.disabled = !ta.value.trim();
      autosize();
    });
    v.querySelector(".input-group").appendChild(p);
  }
  shadow.addEventListener("click", function (e) {
    if (!e.target.closest(".menu,.options,.picker,.emojibtn")) closeMenus();
  });

  /* messaggio volante */
  function maybeFly() {
    if (!CFG.fly || open || session.flyDismissed || isMobile()) return;
    setTimeout(function () {
      if (open || session.flyDismissed) return;
      if (!S.unread) { S.unread = 1; save(); }
      showFly();
    }, 3000);
  }
  function showFly() {
    if (isMobile() || open) { render(); return; }
    flyVisible = true;
    render();
  }

  /* blocco dello scroll della pagina con la chat a tutto schermo */
  var lockedPrev = null;
  function lockScroll(on) {
    var de = document.documentElement;
    if (on && lockedPrev === null) { lockedPrev = de.style.overflow; de.style.overflow = "hidden"; }
    else if (!on && lockedPrev !== null) { de.style.overflow = lockedPrev; lockedPrev = null; }
  }

  /* ───────────────────────── polling ───────────────────────── */
  var pollTimer = null;
  function schedulePoll(ms) {
    clearTimeout(pollTimer);
    pollTimer = setTimeout(poll, ms);
  }
  function startPolling() { schedulePoll(hasConversation() ? 500 : 20000); }
  function poll() {
    antiFantasma();
    // Chi non ha mai scritto non interroga il server: niente traffico inutile per
    // ogni visitatore della pagina.
    if (!hasConversation() || document.hidden) { schedulePoll(open ? 4000 : 20000); return; }
    api("/api/chat/messages?visitorId=" + encodeURIComponent(S.visitorId) + "&after=" + S.lastId).then(function (r) {
      if (r && r.success && r.messages && r.messages.length) {
        var nuoviOperatore = 0;
        r.messages.forEach(function (sm) {
          if (sm.id > S.lastId) S.lastId = sm.id;
          if (S.hidden.indexOf(sm.id) >= 0) return;
          if (S.msgs.some(function (x) { return x.id === sm.id; })) return;
          if (sm.da === "operatore") {
            nuoviOperatore++;
            S.pendingSince = null;
            togliPuntini();
            var m = { kind: "op", text: sm.testo, id: sm.id, t: sm.quando ? Date.parse(sm.quando) : Date.now() };
            m.k = key(); S.msgs.push(m);
            if (open && S.view === "chat") appendMessage(m);
            flyText = sm.testo;
          } else {
            var v = { kind: "vis", text: sm.testo, id: sm.id, status: "sent", t: sm.quando ? Date.parse(sm.quando) : Date.now() };
            v.k = key(); S.msgs.push(v);
            if (open && S.view === "chat") appendMessage(v);
          }
        });
        if (nuoviOperatore) {
          ding();
          if (!open || S.view !== "chat") { S.unread += nuoviOperatore; showFly(); }
        }
        save();
      }
    }).catch(function () { /* rete assente: si riprova al giro dopo */ }).then(function () {
      schedulePoll(aspettoLily ? 2000 : open ? 4000 : 20000);
    });
  }
  document.addEventListener("visibilitychange", function () { if (!document.hidden) schedulePoll(200); });

  /* ───────────────────────── aperture dall'esterno ───────────────────────── */
  function bindOpeners() {
    document.addEventListener("click", function (e) {
      var t = e.target && e.target.closest && e.target.closest(CFG.openSelector + ",[data-db-chat-open]");
      if (!t) return;
      e.preventDefault();
      openChat(open ? null : (hasConversation() ? "chat" : "home"));
    }, true);
  }
  var apiPub = {
    open: function () { if (!open) openChat(hasConversation() ? "chat" : null); },
    close: function () { if (open) closeChat(); },
    toggle: function () { open ? closeChat() : openChat(); },
  };
  window.DBLiveChat = apiPub;
  // Il tema chiama ancora window.tidioChatApi.open() dal pulsante "Avvia la live
  // chat": se Tidio non c'e' piu', quelle chiamate arrivano qui.
  if (!window.tidioChatApi) {
    window.tidioChatApi = { open: apiPub.open, close: apiPub.close, focus: function () {}, show: function () {}, hide: function () {}, display: function () {}, on: function () {} };
  }

  var lastMobile = isMobile();
  mq.addEventListener ? mq.addEventListener("change", onMq) : mq.addListener(onMq);
  function onMq() { if (isMobile() !== lastMobile) { lastMobile = isMobile(); flyVisible = false; render(); } }
  document.addEventListener("keydown", function (e) { if (e.key === "Escape" && open && isMobile()) closeChat(); });

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mount);
  else mount();
})();
