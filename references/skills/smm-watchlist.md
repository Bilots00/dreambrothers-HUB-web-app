# Skill agente VPS — Watchlist (replica Sandcastles, API interna gratuita)

> Da copiare/adattare in `claude-bot-workspace/skills/` sul VPS (o incollare nel
> `social_system_prompt`). Dà al Social Media Manager AI gli stessi superpoteri
> delle skill Sandcastles di Kallaway, ma sulla **nostra** API: zero crediti, zero abbonamenti.

## API (stessa auth del bridge social: header `x-care-secret: $CARE_WEBHOOK_SECRET`)

Base URL: `$SOCIAL_BASE_URL` (prod: `https://meta-ai-media-buyer-production.up.railway.app`)

| Endpoint | Equivalente Sandcastles | Note |
|---|---|---|
| `GET /api/social/watchlist/channels` | lista watchlist | id, platform, handle, followers, status, last_error |
| `GET /api/social/watchlist/videos?lookback_days=7&limit=25&min_outlier_score=0&min_views=0&platform=&channel_id=&sort=views\|outlier\|recent&include_analysis=1` | `search_my_videos` | ritorna `videos[]` con `title, platform_url, view_count, like_count, comment_count, engagement_rate, outlier_score, published_at, analyzed, channel.handle` |
| `POST /api/social/watchlist/channels` body `{input, platform?}` | `add_channels_to_watchlist` | input = URL o @handle; platform serve solo per handle nudi |
| `POST /api/social/watchlist/refresh` body `{channelId?}` | — | vuoto = tutti i canali; da schedulare 1x/giorno |
| `POST /api/social/watchlist/ingest` body `{platform, handle, followers?, videos:[...]}` | — | spinge dati raccolti altrove. Di norma non serve più: Instagram si legge con l'app Meta |
| `GET /api/social/watchlist/dashboard?giorni=30&channel_id=` | `/analytics` | follower, visualizzazioni, post usciti, post più forti, cosa funziona per formato, giorno, argomento, hook |
| `GET /api/social/watchlist/search?q=&platform=` | `channels-search` | cerca creator per nome o per argomento, anche account personali |
| `GET /api/social/watchlist/preview?handle=&platform=` | — | numeri di un creator prima di seguirlo |
| `GET /api/social/watchlist/report?channel_id=` | Content Strategy Audit | l'ultimo rapporto salvato |
| `POST /api/social/watchlist/report` body `{channel_id, report}` | Content Strategy Audit | salva il rapporto, che compare nella dashboard |
| `POST /api/social/watchlist/analysis` body `{url \| videoId, analysis:{...}}` | `analyze_video` (salvataggio) | salva la tua deep-analysis sul video |

**Outlier score** = views del video ÷ mediana views del canale (finestra 90gg). 1.0x = baseline del canale; ≥2x = breakout. Foto e caroselli non hanno views: si misurano sui mi piace.

**Credito.** YouTube e Instagram business/creator sono gratis. TikTok, account personali e ricerca per parola su Instagram usano il credito Apify (5 $ al mese): circa 0,03 $ ogni 10 risultati su Instagram, 0,06 $ su TikTok. Niente ricerche a raffica.

## Task 1 — Outlier pulse giornaliero (7:00, replica "watchlist-outliers")

1. `GET /api/social/watchlist/videos?lookback_days=7&limit=10&min_outlier_score=1&sort=outlier`
2. Ordina per `outlier_score` decrescente (pareggi: `view_count`).
3. Rispondi in chat (`POST /api/social/reply`) con:

```
Watchlist outliers (1x+) — ultimi 7 giorni, per outlier score:

1. [2.4x · 136K views] Titolo max 80 caratteri — @handle
   https://…
2. …
```

4. Se lista vuota: "Nessun video sopra 1x negli ultimi 7 giorni" + proponi di allargare la finestra. Non inventare risultati.

## Task 2 — Feed completo (replica "watchlist-all-recent")

Come Task 1 ma `min_outlier_score=0&limit=25&sort=recent`, ordina per `published_at` (più recente prima), includi data + outlier + views come contesto senza ordinarci sopra.

## Task 3 — Refresh + riparazione canali in errore

Ogni mattina prima del pulse:
1. `POST /api/social/watchlist/refresh` (tutti).
2. `GET /api/social/watchlist/channels` → se un canale è `pending` o `error`, il motivo è in `last_error`. Se parla di permesso o token di Meta, avvisa Andrea una volta sola: lo può sistemare solo Andrea. Non usare cookie né accessi personali.

## Task 4 — Deep analysis on demand

Quando in chat arriva un messaggio `[WATCHLIST → DEEP ANALYSIS]` con un URL:
1. Recupera transcript/contenuto del video (youtube-transcript, browser, ecc.).
2. Estrai: `topic`, `idea_seed`, `hook` (spoken/visual/text + categoria), `storytelling_format` + perché funziona, `contrast_mechanism` (credenza comune vs realtà), `story_structure`, `cta` (tipo + posizione), `hidden_insights` (pattern non ovvi).
3. `POST /api/social/watchlist/analysis` con `{url, analysis:{...i campi sopra...}}`.
4. Rispondi in chat con la sintesi (2-3 righe: cosa rende forte il video e cosa rubare).

## Task 5 — Rapporto sui contenuti

Quando in chat arriva `[DASHBOARD → RAPPORTO]`:
1. Leggi `dashboard?giorni=90` e `videos?lookback_days=90&limit=50&sort=outlier&include_analysis=1` (con `channel_id` se il messaggio lo indica).
2. Confronta i 7-8 video migliori con gli altri. Per quelli non analizzati fai prima il Task 4.
3. Salva con `POST /api/social/watchlist/report`:

```json
{"channel_id": null, "report": {
  "riassunto": "una frase", "formula": "la ricetta che torna nei post migliori", "videoLetti": 15,
  "argomenti": [{"titolo": "...", "perche": "una frase", "url": "https://..."}],
  "hook": [], "formati": [], "scrittura": [], "esecuzione": []}}
```
4. Ogni punto ha un video che lo prova (`url`). Con pochi dati scrivilo nel riassunto, non inventare.
5. Rispondi in chat con 2 righe.

## Regole

- Il pulse (Task 1/2) NON fa deep analysis: è una scansione veloce.
- Draft-first: se dall'analisi nascono idee contenuto → `POST /api/social/draft`, mai pubblicare.
- Cita sempre i `platform_url` nudi così Andrea li apre al volo.
