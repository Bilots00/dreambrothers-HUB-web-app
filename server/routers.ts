import { z } from "zod";
import { COOKIE_NAME } from "@shared/const";
import { getSessionCookieOptions } from "./_core/cookies";
import { systemRouter } from "./_core/systemRouter";
import { protectedProcedure, publicProcedure, router } from "./_core/trpc";
import { linkVideo } from "./videoFiles";
import { leggiLibro, leggiTutti, sintesi, curvaUnita, etichettaCampione, statoCiclo, differenzaDalBenchmark, estremiTrade, verdetto, inviaComando } from "./finance";
import {
  getMetaAccountsByUserId, upsertMetaAccount, updateMetaAccountStatus,
  getCampaignsByUserId, getCampaignById, createCampaign, updateCampaign,
  getAdSetsByCampaignId, createAdSet, updateAdSet,
  getAdsByAdSetId, createAd, updateAdStatus,
  getKpiSnapshotsByUserId, getKpiSnapshotsByCampaign, insertKpiSnapshot,
  getGoalsByUserId, getGoalById, createGoal, updateGoal,
  getAgentLogsByUserId, insertAgentLog,
  getAbTestsByUserId, getAbTestById, createAbTest, updateAbTest,
  getAlertsByUserId, insertAlert, markAlertRead, resolveAlert,
  getCopyGenerationsByUserId, insertCopyGeneration, updateCopyGenerationSelection,
  getTrackingConfigByAccount, upsertTrackingConfig,
  getAllUserSettings, upsertUserSetting,
  getCsConversationsForUser, getCsMessagesForConversation, recordCsReply, EMAIL_DA_INVIARE, updateCsConversation, getCsConversationById,
  getSocialChatMessages, insertSocialChatMessage, getSocialDraftsForUser, getSocialDraftById, getSocialDraftAssets, updateSocialDraft, deleteSocialDraft,
  createClaudeSession, getClaudeSessionById, getClaudeSessions, getClaudeSessionMessages,
  insertClaudeMessage, updateClaudeSession, deleteClaudeSession,
  insertClaudeAttachment, getClaudeAttachmentsForSession, attachClaudeAttachmentsToMessage,
  getWatchlistChannels, deleteWatchlistChannel, getWatchlistVideos, getWatchlistChannelStats, getWatchlistChannelById, findWatchlistChannel,
  getWatchlistVideoById, setWatchlistVideoLiked,
  getResearchItems, getResearchItemById, updateResearchItem, getResearchCountries,
  getVideoDraftsForUser,
  getChargebacks, getChargebackById, updateChargeback, markAllChargebacksSeen,
  updateVideoDraft,
  deleteVideoDraft,
} from "./db";
import { inviaRispostaCliente } from "./careInvio";
import { addWatchlistChannel, refreshWatchlistChannel, refreshAllWatchlistChannels } from "./watchlistService";
import { sincronizzaChargebacks, eAperto } from "./shopifyChargebacks";
import { controllaCanali, giroWatchdog } from "./careWatchdog";
import { chiavePubblica, iscrivi, quantiIscritti, avvisaSulTelefono } from "./webPush";
import { dreamTeamStanza, dreamTeamAgenti, dreamTeamInvia } from "./dreamTeam";
import { musicRouter } from "./music/router";
import { statoPubblicazione, mettiInCoda, togliDallaCoda, eseguiCicloPubblicazione, statoToken, PIATTAFORME_PUBBLICABILI } from "./socialPublishStore";
import { getApifyBudget } from "./apifyBudget";
import { statoInstagram } from "./instagramMeta";
import { cercaCreator, anteprimaCreator } from "./creatorSearch";
import { dashboardSocial, ultimoRapporto, chiediRapporto } from "./socialDashboardService";
import {
  refreshResearch, enrichPendingResearch, generateContentFromResearch,
  getResearchConfig, saveResearchConfig,
} from "./researchService";
import {
  getAdAccountInfo, getMetaCampaigns, createMetaCampaign,
  getMetaAdSets, createMetaAdSet, getMetaAds,
  updateMetaAdStatus, getAccountInsights, getCampaignInsights,
  getPixels, createPixel, parseInsightKpis,
} from "./metaApi";
import {
  runAccountAudit, generateAdCopy, runOptimizationCycle,
  evaluateAbTest, triggerAlert,
} from "./aiAgent";
import {
  getMissionControlOverview, getCampaignDrawer, getAgentDrawer,
  pauseOrResumeCampaign, setCampaignManaged,
  aiManagerChatList, aiManagerSend, aiManagerConfirmAction, runAgentsCycle,
} from "./metaAgentsService";
import {
  addBrand as addAdBrand, removeBrand as removeAdBrand, listBrands as listAdBrands,
  refreshBrand as refreshAdBrand, refreshAllBrands as refreshAllAdBrands,
  listInspirations, toggleLike as toggleInspirationLike, cloneInspiration,
} from "./adsLibraryService";
import {
  addMarketStore, removeMarketStore, listMarketStores, updateMarketStore,
  getMarketChanges, updateMarketChange, getMarketStore, getMarketProducts,
  insertAdFinds, getLatestDailyPicks, setDailyPickChecked,
} from "./db";
import { scanMetaAdLibrary, scanTikTokTopAds } from "./adLibrary";
import { generateDailyPicks } from "./dailyPicksService";
import { listProposte, decidiProposta, getBacklog } from "./seoApprovals";
import {
  listaBatch,
  getBatch,
  getImmagine,
  decidiFronte,
  rigeneraFronte,
  aggiornaArtwork,
  decidiDesign,
  cambiaTipoDesign,
  decidiMolti,
  getFonte,
  setFonte,
  listaReference,
  caricaReference,
  caricaDesign,
  eliminaReference,
  pubblicaDesign,
  creaCreativeDesign,
  annullaCreative,
} from "./productArtistApprovals";
import {
  getFonteSocial,
  setFonteSocial,
  listaReferenceSocial,
  caricaReferenceSocial,
  eliminaReferenceSocial,
  immagineReferenceSocial,
  postDiRiferimento,
  normalizzaHandle,
  pianoNotte,
  listaLinkReference,
  aggiungiLinkReference,
  rimuoviLinkReference,
  esitoBozzaSuReference,
  manifestCartella,
  registroReference,
} from "./socialReferences";

function todayRome(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Rome", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}
import {
  runAllStoresCycle, runStoreMonitorCycle, getMarketConfig, saveMarketConfig, generateOpportunityBrief,
} from "./marketIntelService";
import { normalizeDomain, isShopifyStore } from "./marketIntel";
import { researchEtsyKeyword } from "./etsyIntel";
import {
  addEtsyWatchShop, removeEtsyWatchShop, listEtsyWatchShops, refreshEtsyShop,
  runAllEtsyShops, getEtsyShopDetail, analyzeEtsyShopLive,
} from "./etsyService";

/**
 * Normalizza l'orario dell'automazione notturna a "HH:MM" (24h).
 * Un valore assente o malformato non deve poter spegnere l'agente di fatto:
 * si ripiega sull'01:00, l'orario con cui la notte ha sempre girato.
 */
export function ORARIO_NOTTE(raw?: string | null): string {
  const m = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec((raw ?? "").trim());
  if (!m) return "01:00";
  return `${m[1].padStart(2, "0")}:${m[2]}`;
}

function fmtClock(d: Date | string): string {
  return new Date(d).toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Rome" });
}
function fmtWhen(d: Date | string): string {
  const dt = new Date(d);
  const now = new Date();
  const sameDay = dt.toDateString() === now.toDateString();
  return sameDay ? fmtClock(dt) : dt.toLocaleDateString("it-IT", { day: "2-digit", month: "2-digit", timeZone: "Europe/Rome" });
}

export const appRouter = router({
  system: systemRouter,
  music: musicRouter,
  auth: router({
    me: publicProcedure.query(opts => opts.ctx.user),
    logout: publicProcedure.mutation(({ ctx }) => {
      const cookieOptions = getSessionCookieOptions(ctx.req);
      ctx.res.clearCookie(COOKIE_NAME, { ...cookieOptions, maxAge: -1 });
      return { success: true } as const;
    }),
  }),

  // ─── User Settings (persistenza cloud) ──────────────────────────────────────
  settings: router({
    getAll: protectedProcedure.query(async ({ ctx }) => {
      return getAllUserSettings(ctx.user.id);
    }),
    set: protectedProcedure.input(z.object({ key: z.string(), value: z.string() })).mutation(async ({ ctx, input }) => {
      await upsertUserSetting(ctx.user.id, input.key, input.value);
      return { success: true } as const;
    }),
  }),

  // ─── Market Intelligence: Product Market FIT (monitor competitor Shopify) ────
  marketIntel: router({
    listStores: protectedProcedure.query(async ({ ctx }) => listMarketStores(ctx.user.id)),
    addStore: protectedProcedure
      .input(z.object({ label: z.string().min(1), domain: z.string().min(3), frequencyHours: z.number().min(1).max(168).optional(), collections: z.array(z.string()).optional() }))
      .mutation(async ({ ctx, input }) => {
        const domain = normalizeDomain(input.domain);
        const isShop = await isShopifyStore(domain);
        const id = await addMarketStore(ctx.user.id, {
          label: input.label, domain, frequencyHours: input.frequencyHours,
          collectionsFilter: input.collections?.length ? JSON.stringify(input.collections) : null, isShopify: isShop,
        });
        return { success: true, id, isShopify: isShop } as const;
      }),
    removeStore: protectedProcedure.input(z.object({ id: z.number() })).mutation(async ({ ctx, input }) => {
      await removeMarketStore(ctx.user.id, input.id); return { success: true } as const;
    }),
    updateStore: protectedProcedure
      .input(z.object({ id: z.number(), label: z.string().optional(), frequencyHours: z.number().min(1).max(168).optional(), status: z.enum(["active", "paused"]).optional() }))
      .mutation(async ({ input }) => {
        const patch: { label?: string; frequencyHours?: number; status?: "active" | "paused" } = {};
        if (input.label !== undefined) patch.label = input.label;
        if (input.frequencyHours !== undefined) patch.frequencyHours = input.frequencyHours;
        if (input.status !== undefined) patch.status = input.status;
        await updateMarketStore(input.id, patch); return { success: true } as const;
      }),
    runNow: protectedProcedure.input(z.object({ id: z.number().optional() })).mutation(async ({ ctx, input }) => {
      const r = input.id ? await runStoreMonitorCycle(ctx.user.id, input.id) : await runAllStoresCycle(ctx.user.id);
      return { success: true, ...r } as const;
    }),
    listChanges: protectedProcedure
      .input(z.object({ storeId: z.number().optional(), changeType: z.string().optional(), status: z.string().optional(), minScore: z.number().optional(), hours: z.number().optional(), limit: z.number().optional() }))
      .query(async ({ ctx, input }) => getMarketChanges(ctx.user.id, input)),
    setChangeStatus: protectedProcedure.input(z.object({ id: z.number(), status: z.enum(["nuovo", "letto", "archiviato"]) }))
      .mutation(async ({ input }) => { await updateMarketChange(input.id, { status: input.status }); return { success: true } as const; }),
    getConfig: protectedProcedure.query(async ({ ctx }) => getMarketConfig(ctx.user.id)),
    setConfig: protectedProcedure.input(z.object({ brandContext: z.string().optional(), autopilot: z.boolean().optional(), minScore: z.number().optional(), reviewRate: z.number().optional() }))
      .mutation(async ({ ctx, input }) => { await saveMarketConfig(ctx.user.id, input); return { success: true } as const; }),
    brief: protectedProcedure.input(z.object({ hours: z.number().optional() })).query(async ({ ctx, input }) => ({ brief: await generateOpportunityBrief(ctx.user.id, input.hours) })),
    // Etsy Product Research (metodo Alura calibrato via Firecrawl)
    etsyKeyword: protectedProcedure.input(z.object({ query: z.string().min(2), limit: z.number().min(1).max(60).optional() }))
      .mutation(async ({ input }) => researchEtsyKeyword(input.query, { limit: input.limit })),
    // Analizzatore shop stile Alura (live): stats + top prodotti con vendite per-prodotto
    etsyAnalyze: protectedProcedure.input(z.object({ shop: z.string().min(3), topN: z.number().min(1).max(24).optional() }))
      .mutation(async ({ input }) => analyzeEtsyShopLive(input.shop, input.topN)),
    // Watchlist shop Etsy (monitor automatico dell'AI agent)
    etsyWatchList: protectedProcedure.query(async ({ ctx }) => listEtsyWatchShops(ctx.user.id)),
    etsyWatchAdd: protectedProcedure.input(z.object({ shop: z.string().min(2) })).mutation(async ({ ctx, input }) => {
      const r = await addEtsyWatchShop(ctx.user.id, input.shop); return { success: true, ...r } as const;
    }),
    etsyWatchRemove: protectedProcedure.input(z.object({ id: z.number() })).mutation(async ({ ctx, input }) => {
      await removeEtsyWatchShop(ctx.user.id, input.id); return { success: true } as const;
    }),
    etsyWatchRefresh: protectedProcedure.input(z.object({ id: z.number().optional() })).mutation(async ({ ctx, input }) => {
      const r = input.id ? await refreshEtsyShop(ctx.user.id, input.id) : await runAllEtsyShops(ctx.user.id);
      return { success: true, ...r } as const;
    }),
    etsyShopDetail: protectedProcedure.input(z.object({ id: z.number() })).query(async ({ ctx, input }) => getEtsyShopDetail(ctx.user.id, input.id)),
    // Shopify store detail (riapertura: prodotti tracciati di uno store salvato)
    storeDetail: protectedProcedure.input(z.object({ id: z.number() })).query(async ({ ctx, input }) => {
      const store = await getMarketStore(ctx.user.id, input.id);
      if (!store) return null;
      return { store, products: await getMarketProducts(input.id) };
    }),
    // Ad Library scanner (metodo Kalodata/PiPiads/Minea/Winning Hunter)
    metaAdsScan: protectedProcedure.input(z.object({ keyword: z.string().min(2), country: z.string().optional(), minAds: z.number().min(1).max(100).optional(), shopifyOnly: z.boolean().optional() }))
      .mutation(async ({ ctx, input }) => {
        const r = await scanMetaAdLibrary(input);
        await insertAdFinds(r.advertisers.map((a) => ({ userId: ctx.user.id, source: "meta", title: a.advertiser, domain: a.domain, url: a.destinationUrl ?? a.adLibraryUrl, imageUrl: a.imageUrl, adCount: a.adCount, isShopify: a.isShopify, keyword: input.keyword.slice(0, 191) }))).catch(() => {});
        return r;
      }),
    tiktokScan: protectedProcedure.input(z.object({ keyword: z.string().optional(), region: z.string().optional() }))
      .mutation(async ({ ctx, input }) => {
        const r = await scanTikTokTopAds(input);
        await insertAdFinds(r.items.map((t) => ({ userId: ctx.user.id, source: "tiktok", title: t.title, url: t.url, imageUrl: t.imageUrl, views: t.views ?? undefined, likes: t.likes ?? undefined, keyword: (input.keyword ?? "").slice(0, 191) }))).catch(() => {});
        return r;
      }),
    // Prodotti in evidenza del giorno (l'agente fuso incrocia i dati)
    dailyPicks: protectedProcedure.query(async ({ ctx }) => getLatestDailyPicks(ctx.user.id)),
    generatePicks: protectedProcedure.mutation(async ({ ctx }) => generateDailyPicks(ctx.user.id, todayRome())),
    pickChecked: protectedProcedure.input(z.object({ id: z.number(), checked: z.boolean() })).mutation(async ({ ctx, input }) => {
      await setDailyPickChecked(ctx.user.id, input.id, input.checked); return { success: true } as const;
    }),
    // GLITCH Scanner: Meta Ad Library → solo store Shopify → (opz.) aggiungi a watchlist
    glitchScan: protectedProcedure.input(z.object({ keyword: z.string().min(2), country: z.string().optional(), minAds: z.number().min(1).max(100).optional(), addToWatchlist: z.boolean().optional() }))
      .mutation(async ({ ctx, input }) => {
        const r = await scanMetaAdLibrary({ keyword: input.keyword, country: input.country, minAds: input.minAds, shopifyOnly: true });
        let added = 0;
        if (input.addToWatchlist) {
          for (const a of r.advertisers) {
            if (a.isShopify && a.domain) { try { await addMarketStore(ctx.user.id, { label: a.advertiser.slice(0, 200), domain: a.domain, isShopify: true }); added++; } catch { /* dup */ } }
          }
        }
        return { ...r, added };
      }),
  }),

  // ─── Social Organico: AI Manager chat + Bozze ───────────────────────────────
  social: router({
    chatList: protectedProcedure.query(async ({ ctx }) => {
      const rows = await getSocialChatMessages(ctx.user.id, 100);
      return rows.reverse().map((m) => ({
        id: m.id,
        role: m.role,
        text: m.text,
        source: m.source,
        when: fmtWhen(m.createdAt),
        pending: m.role === "user" && m.status === "new",
      }));
    }),
    chatSend: protectedProcedure.input(z.object({ text: z.string().min(1) })).mutation(async ({ ctx, input }) => {
      const id = await insertSocialChatMessage({ userId: ctx.user.id, role: "user", text: input.text, status: "new" });
      return { success: true, id } as const;
    }),
    draftsList: protectedProcedure.query(async ({ ctx }) => {
      const bozze = await getSocialDraftsForUser(ctx.user.id);
      // Lo stato della pubblicazione automatica (errore, tentativi, permalink).
      // Se la lettura fallisce la lista si mostra lo stesso, senza quei campi.
      const stato = await statoPubblicazione(bozze.map((b) => b.id)).catch((e) => {
        console.warn("[social/draftsList] stato pubblicazione:", e instanceof Error ? e.message : e);
        return new Map();
      });
      return bozze.map((b) => {
        const p = stato.get(b.id);
        return {
          ...b,
          inCoda: !!p?.publishQueuedAt,
          inPubblicazione: !!p?.publishingStartedAt,
          tentativi: p?.publishAttempts ?? 0,
          errorePubblicazione: p?.publishError ?? null,
          permalink: p?.publishedPermalink ?? null,
          pubblicataIl: p?.publishedAt ?? null,
        };
      });
    }),

    // ─── Pubblicazione automatica (Graph API) ─────────────────────────────────
    /** Token e permessi: cosa manca per pubblicare. Il token non esce mai dal server. */
    publishStatus: protectedProcedure
      .input(z.object({ forza: z.boolean().optional() }).optional())
      .query(async ({ input }) => statoToken(input?.forza ?? false)),

    /** "Approva e pianifica": la bozza esce da sola all'ora scelta. */
    schedulePublish: protectedProcedure
      .input(z.object({ id: z.number(), scheduledAt: z.string() }))
      .mutation(async ({ ctx, input }) => {
        const bozza = await getSocialDraftById(input.id);
        if (!bozza || bozza.userId !== ctx.user.id) throw new Error("Bozza non trovata");
        if (!(PIATTAFORME_PUBBLICABILI as readonly string[]).includes(bozza.platform)) {
          throw new Error(`La pubblicazione automatica copre Instagram e Facebook, non ${bozza.platform}.`);
        }
        const quando = new Date(input.scheduledAt);
        if (Number.isNaN(quando.getTime())) throw new Error("Data non valida");
        await mettiInCoda(input.id, quando);
        await esitoBozzaSuReference(input.id, "approvata").catch(() => {});
        // Data gia' passata = esce al prossimo giro, che facciamo partire subito.
        if (quando.getTime() <= Date.now()) void eseguiCicloPubblicazione().catch(() => {});
        return { success: true } as const;
      }),

    /** "Pubblica ora": come pianificare adesso, e il giro parte subito. */
    publishNow: protectedProcedure
      .input(z.object({ id: z.number() }))
      .mutation(async ({ ctx, input }) => {
        const bozza = await getSocialDraftById(input.id);
        if (!bozza || bozza.userId !== ctx.user.id) throw new Error("Bozza non trovata");
        if (!(PIATTAFORME_PUBBLICABILI as readonly string[]).includes(bozza.platform)) {
          throw new Error(`La pubblicazione automatica copre Instagram e Facebook, non ${bozza.platform}.`);
        }
        await mettiInCoda(input.id, new Date());
        await esitoBozzaSuReference(input.id, "approvata").catch(() => {});
        void eseguiCicloPubblicazione().catch((e) => console.warn("[social/publishNow]", e instanceof Error ? e.message : e));
        return { success: true } as const;
      }),

    /** Toglie dalla coda una bozza non ancora uscita. */
    cancelPublish: protectedProcedure
      .input(z.object({ id: z.number() }))
      .mutation(async ({ ctx, input }) => {
        const bozza = await getSocialDraftById(input.id);
        if (!bozza || bozza.userId !== ctx.user.id) throw new Error("Bozza non trovata");
        await togliDallaCoda(input.id);
        return { success: true } as const;
      }),
    /** Le immagini di UNA bozza: mai tutte insieme, o la lista non risponde piu'. */
    draftAssets: protectedProcedure
      .input(z.object({ id: z.number() }))
      .query(async ({ input }) => {
        const grezzo = await getSocialDraftAssets(input.id);
        if (!grezzo) return [] as string[];
        try {
          const v = JSON.parse(grezzo);
          return Array.isArray(v) ? (v as string[]) : [String(v)];
        } catch {
          return [grezzo];
        }
      }),
    draftUpdate: protectedProcedure
      .input(z.object({
        id: z.number(),
        title: z.string().optional(),
        caption: z.string().optional(),
        hashtags: z.string().optional(),
        status: z.enum(["draft", "scheduled", "published", "rejected"]).optional(),
        scheduledAt: z.string().nullable().optional(),
      }))
      .mutation(async ({ input }) => {
        const patch: Parameters<typeof updateSocialDraft>[1] = {};
        if (input.title !== undefined) patch.title = input.title;
        if (input.caption !== undefined) patch.caption = input.caption;
        if (input.hashtags !== undefined) patch.hashtags = input.hashtags;
        if (input.status !== undefined) patch.status = input.status;
        if (input.scheduledAt !== undefined) patch.scheduledAt = input.scheduledAt ? new Date(input.scheduledAt) : null;
        await updateSocialDraft(input.id, patch);
        // Riportata a bozza o scartata: esce anche dalla coda di pubblicazione.
        if (input.status && input.status !== "scheduled" && input.status !== "published") {
          await togliDallaCoda(input.id, { tornaBozza: false }).catch(() => {});
        }

        // La reference che ha generato questa bozza segue il verdetto: approvata
        // (o pianificata/pubblicata) e' consumata per sempre, scartata torna
        // libera per un'altra notte. Regola di Andrea del 2026-08-27: in fase di
        // test la reference resta nella cartella finche' non la approva lui.
        if (input.status) {
          const esito =
            input.status === "rejected" ? "scartata" : input.status === "draft" ? null : "approvata";
          if (esito) {
            await esitoBozzaSuReference(input.id, esito).catch((e) =>
              console.warn("[social/draftUpdate] registro reference:", e instanceof Error ? e.message : e),
            );
          }
        }
        return { success: true } as const;
      }),
    draftDelete: protectedProcedure.input(z.object({ id: z.number() })).mutation(async ({ input }) => {
      await deleteSocialDraft(input.id);
      return { success: true } as const;
    }),
    config: protectedProcedure.query(async ({ ctx }) => {
      const s = await getAllUserSettings(ctx.user.id);
      return {
        autopilot: s.social_autopilot === "true",
        referenceFolder: s.social_reference_folder || "E:\\IDriveLocal\\ALL FILES -Cloud-Drive_andrea.bilotta00@gmail.com\\E-commerce\\MARKETING - PNL, Copy & Vendita\\Instagram DAILY post (Organic)",
        systemPrompt: s.social_system_prompt || "",
        // Interruttore e orario della notte del Social Media Manager. Il valore
        // di default e' "acceso all'01:00", cioe' come girava prima che questi
        // due comandi esistessero: chi non li ha mai toccati non cambia nulla.
        nightlyEnabled: s.social_nightly_enabled !== "false",
        nightlyRunAt: ORARIO_NOTTE(s.social_nightly_run_at),
      };
    }),

    // ─── Materiale per la notte del Social Media Manager (run 01:00) ─────────
    // Stesso meccanismo di Approva Design: si scrive nella repo dell'agente via
    // API GitHub, e l'agente la trova al pull che apre il run.
    fonte: protectedProcedure.query(async () => getFonteSocial()),

    setFonte: protectedProcedure
      .input(z.object({
        modo: z.enum(["caricate", "profilo", "link", "auto"]),
        handle: z.string().optional(),
        note: z.string().optional(),
      }))
      .mutation(async ({ ctx, input }) => {
        // Indicare un profilo implica volerlo seguire: se non è ancora nella
        // Watchlist si aggiunge, altrimenti la notte non troverebbe nessun post.
        if (input.modo === "profilo" && input.handle?.trim()) {
          const handle = normalizzaHandle(input.handle);
          const esistente = await findWatchlistChannel(ctx.user.id, "instagram", handle);
          if (!esistente) await addWatchlistChannel(ctx.user.id, handle, "instagram");
        }
        return setFonteSocial(input);
      }),

    /** Anteprima dei post da cui partirà la notte: si vede prima, non a cose fatte. */
    postDiRiferimento: protectedProcedure
      .input(z.object({ handle: z.string().optional(), limit: z.number().min(1).max(30).optional() }).optional())
      .query(async ({ ctx, input }) =>
        postDiRiferimento(ctx.user.id, { handle: input?.handle, limit: input?.limit ?? 12 }),
      ),

    /**
     * Il piano della notte: i quattro livelli della cascata con quanto materiale
     * hanno, e quale vince. E' la stessa risposta che legge l'agente sul VPS, cosi'
     * quello che Andrea vede in Bozze e' esattamente quello che succedera' all'01:00.
     */
    piano: protectedProcedure
      .input(z.object({ giorno: z.string().optional() }).optional())
      .query(async ({ ctx, input }) => pianoNotte(ctx.user.id, { giorno: input?.giorno })),

    /** I post messi in coda incollando il loro link (tab "Da un link/URL"). */
    linkReference: protectedProcedure
      .input(z.object({ giorno: z.string().optional() }).optional())
      .query(async ({ input }) => listaLinkReference(input?.giorno)),

    aggiungiLink: protectedProcedure
      .input(z.object({ url: z.string().min(1), note: z.string().optional(), giorno: z.string().optional() }))
      .mutation(async ({ input }) => aggiungiLinkReference(input)),

    rimuoviLink: protectedProcedure
      .input(z.object({ shortcode: z.string().min(1) }))
      .mutation(async ({ input }) => {
        await rimuoviLinkReference(input.shortcode);
        return { ok: true } as const;
      }),

    /** Quante reference ha la cartella del PC e quante ne restano da usare. */
    cartellaPc: protectedProcedure.query(async () => {
      const [manifest, registro] = await Promise.all([
        manifestCartella().catch(() => null),
        registroReference().catch(() => ({})),
      ]);
      if (!manifest) return null;
      const occupate = new Set(
        Object.values(registro)
          .filter((v) => v.stato === "in-prova" || v.stato === "approvata")
          .map((v) => v.chiave),
      );
      const gruppi = (nomi: typeof manifest.file) => new Set(nomi.map((f) => f.gruppo ?? f.nome)).size;
      return {
        aggiornatoIl: manifest.aggiornatoIl,
        cartellaPc: manifest.cartellaPc,
        cartellaVps: manifest.cartellaVps,
        totali: gruppi(manifest.file),
        disponibili: gruppi(manifest.file.filter((f) => !occupate.has(f.nome))),
        inProva: Object.values(registro).filter((v) => v.stato === "in-prova").length,
        approvate: Object.values(registro).filter((v) => v.stato === "approvata").length,
      };
    }),

    reference: protectedProcedure
      .input(z.object({ giorno: z.string().optional() }).optional())
      .query(async ({ input }) => listaReferenceSocial(input?.giorno)),

    caricaReference: protectedProcedure
      .input(
        z.object({
          tipo: z.enum(["ispirazione", "prodotto"]),
          nomeFile: z.string().min(1).max(200),
          base64: z.string().min(1),
          giorno: z.string().optional(),
        }),
      )
      .mutation(async ({ input }) => caricaReferenceSocial(input)),

    eliminaReference: protectedProcedure
      .input(z.object({ path: z.string().min(1) }))
      .mutation(async ({ input }) => {
        await eliminaReferenceSocial(input.path);
        return { ok: true } as const;
      }),

    immagineReference: protectedProcedure
      .input(z.object({ path: z.string().min(1) }))
      .query(async ({ input }) => immagineReferenceSocial(input.path)),
  }),

  // ─── Claude Sessions: le sessioni Claude, continuabili da ovunque ────────────
  claude: router({
    sessions: protectedProcedure
      .input(z.object({ q: z.string().optional(), includeArchived: z.boolean().optional() }).optional())
      .query(async ({ ctx, input }) => {
        const rows = await getClaudeSessions(ctx.user.id, {
          q: input?.q,
          includeArchived: input?.includeArchived,
        });
        return rows.map((s) => ({
          id: s.id,
          title: s.title,
          source: s.source,
          status: s.status,
          preview: s.lastPreview ?? "",
          messageCount: s.messageCount,
          when: fmtWhen(s.lastMessageAt),
        }));
      }),
    messages: protectedProcedure.input(z.object({ sessionId: z.number() })).query(async ({ ctx, input }) => {
      const session = await getClaudeSessionById(input.sessionId);
      if (!session || session.userId !== ctx.user.id) return [];
      const [rows, atts] = await Promise.all([
        getClaudeSessionMessages(input.sessionId),
        getClaudeAttachmentsForSession(input.sessionId),
      ]);
      const byMessage = new Map<number, typeof atts>();
      for (const a of atts) {
        if (a.messageId == null) continue;
        const list = byMessage.get(a.messageId) ?? [];
        list.push(a);
        byMessage.set(a.messageId, list);
      }
      return rows.map((m) => ({
        id: m.id,
        role: m.role,
        text: m.text,
        source: m.source,
        when: fmtWhen(m.createdAt),
        pending: m.role === "user" && m.status === "new",
        attachments: (byMessage.get(m.id) ?? []).map((a) => ({
          id: a.id, filename: a.filename, mimeType: a.mimeType,
          size: a.size, kind: a.kind, transcript: a.transcript,
          url: `/api/claude/attachment/${a.id}`,
        })),
      }));
    }),
    // Upload di un allegato: arriva in base64 dentro tRPC (il body parser e' a
    // 50mb) e finisce in MySQL. Ritorna l'id, che poi `send` lega al messaggio.
    upload: protectedProcedure
      .input(z.object({
        sessionId: z.number().optional(),
        filename: z.string().min(1).max(255),
        mimeType: z.string().min(1).max(128),
        kind: z.enum(["file", "image", "voice"]).default("file"),
        transcript: z.string().optional(),
        dataBase64: z.string().min(1),
      }))
      .mutation(async ({ ctx, input }) => {
        let sessionId = input.sessionId;
        if (sessionId != null) {
          const s = await getClaudeSessionById(sessionId);
          if (!s || s.userId !== ctx.user.id) throw new Error("Sessione non trovata");
        } else {
          // Allegato prima di aver aperto una sessione: la creo al volo.
          sessionId = await createClaudeSession({ userId: ctx.user.id, title: "Nuova sessione", source: "web" });
        }
        const data = Buffer.from(input.dataBase64, "base64");
        if (data.length > 15 * 1024 * 1024) throw new Error("File troppo grande (max 15MB)");
        const id = await insertClaudeAttachment({
          userId: ctx.user.id, sessionId, filename: input.filename,
          mimeType: input.mimeType, kind: input.kind,
          transcript: input.transcript ?? null, data,
        });
        return { id, sessionId, size: data.length, url: `/api/claude/attachment/${id}` } as const;
      }),
    send: protectedProcedure
      .input(z.object({
        sessionId: z.number().optional(),
        text: z.string().default(""),
        attachmentIds: z.array(z.number()).optional(),
      }))
      .mutation(async ({ ctx, input }) => {
        const attachmentIds = input.attachmentIds ?? [];
        if (!input.text.trim() && !attachmentIds.length) throw new Error("Messaggio vuoto");
        let sessionId = input.sessionId;
        if (sessionId != null) {
          const session = await getClaudeSessionById(sessionId);
          if (!session || session.userId !== ctx.user.id) throw new Error("Sessione non trovata");
        } else {
          // Prima riga del primo messaggio = titolo: la sessione si auto-nomina.
          const flat = input.text.replace(/```[\s\S]*?```/g, " ").replace(/\s+/g, " ").trim();
          const title = flat.length > 60 ? flat.slice(0, 59) + "…" : flat || "Nuova sessione";
          sessionId = await createClaudeSession({ userId: ctx.user.id, title, source: "web" });
        }

        // L'agente legge solo testo: gli allegati diventano righe con l'URL da cui
        // scaricarli (i vocali portano gia' la trascrizione nel testo).
        let text = input.text.trim();
        if (attachmentIds.length) {
          const all = await getClaudeAttachmentsForSession(sessionId);
          const mine = all.filter((a) => attachmentIds.includes(a.id));
          if (mine.length) {
            const lines = mine.map((a) =>
              `- ${a.filename} (${a.kind}, ${a.mimeType}, ${Math.round(a.size / 1024)}KB) → /api/claude/attachment/${a.id}`
            );
            text = `${text}${text ? "\n\n" : ""}[allegati]\n${lines.join("\n")}`;
          }
        }

        const id = await insertClaudeMessage({
          sessionId, userId: ctx.user.id, role: "user", text, source: "web", status: "new",
        });
        if (attachmentIds.length) await attachClaudeAttachmentsToMessage(attachmentIds, id, ctx.user.id);
        return { success: true, id, sessionId } as const;
      }),
    rename: protectedProcedure
      .input(z.object({ id: z.number(), title: z.string().min(1).max(255) }))
      .mutation(async ({ ctx, input }) => {
        const session = await getClaudeSessionById(input.id);
        if (!session || session.userId !== ctx.user.id) throw new Error("Sessione non trovata");
        await updateClaudeSession(input.id, { title: input.title });
        return { success: true } as const;
      }),
    setStatus: protectedProcedure
      .input(z.object({ id: z.number(), status: z.enum(["active", "archived"]) }))
      .mutation(async ({ ctx, input }) => {
        const session = await getClaudeSessionById(input.id);
        if (!session || session.userId !== ctx.user.id) throw new Error("Sessione non trovata");
        await updateClaudeSession(input.id, { status: input.status });
        return { success: true } as const;
      }),
    remove: protectedProcedure.input(z.object({ id: z.number() })).mutation(async ({ ctx, input }) => {
      const session = await getClaudeSessionById(input.id);
      if (!session || session.userId !== ctx.user.id) throw new Error("Sessione non trovata");
      await deleteClaudeSession(input.id);
      return { success: true } as const;
    }),
    agentStatus: protectedProcedure.query(async ({ ctx }) => {
      const s = await getAllUserSettings(ctx.user.id);
      const lastSeen = Number(s.claude_agent_last_seen ?? 0);
      return {
        online: lastSeen > 0 && Date.now() - lastSeen < 120_000,
        lastSeen: lastSeen || null,
      };
    }),
  }),

  // ─── Video Editing: creative video dell'agente Video Editor ─────────────────
  // Gemello del router social. La pagina "Creative" legge draftsList, la pagina
  // "Automazione" legge/scrive config: e' li' che vive l'interruttore che
  // accende la notte.
  video: router({
    draftsList: protectedProcedure.query(async ({ ctx }) => {
      const rows = await getVideoDraftsForUser(ctx.user.id);
      // L'agente salva un percorso relativo alla sua repo ("2026-08-24/x.mp4"),
      // non un URL: il link firmato lo costruiamo qui, alla lettura, perche' la
      // firma scade e un URL congelato nel DB sarebbe morto il giorno dopo.
      return rows.map((r) => {
        const firma = (v: string | null) => {
          if (!v) return v;
          if (/^https?:\/\//.test(v)) return v;
          const i = v.lastIndexOf("/");
          if (i < 1) return v;
          try {
            return linkVideo(v.slice(0, i), v.slice(i + 1)) ?? v;
          } catch {
            return v;
          }
        };
        return { ...r, videoUrl: firma(r.videoUrl), thumbUrl: firma(r.thumbUrl) };
      });
    }),
    draftUpdate: protectedProcedure
      .input(z.object({
        id: z.number(),
        title: z.string().optional(),
        hook: z.string().optional(),
        caption: z.string().optional(),
        hashtags: z.string().optional(),
        notes: z.string().optional(),
        status: z.enum(["draft", "approved", "scheduled", "published", "rejected"]).optional(),
      }))
      .mutation(async ({ input }) => {
        const patch: Parameters<typeof updateVideoDraft>[1] = {};
        if (input.title !== undefined) patch.title = input.title;
        if (input.hook !== undefined) patch.hook = input.hook;
        if (input.caption !== undefined) patch.caption = input.caption;
        if (input.hashtags !== undefined) patch.hashtags = input.hashtags;
        if (input.notes !== undefined) patch.notes = input.notes;
        if (input.status !== undefined) patch.status = input.status;
        await updateVideoDraft(input.id, patch);
        return { success: true } as const;
      }),
    draftDelete: protectedProcedure.input(z.object({ id: z.number() })).mutation(async ({ input }) => {
      await deleteVideoDraft(input.id);
      return { success: true } as const;
    }),
    config: protectedProcedure.query(async ({ ctx }) => {
      const s = await getAllUserSettings(ctx.user.id);
      const lastSeen = Number(s.video_agent_last_seen ?? 0);
      return {
        autopilot: s.video_autopilot === "true",
        engine: s.video_engine || "gemini",
        platform: s.video_platform || "tiktok",
        dailyCount: Number(s.video_daily_count ?? 3) || 3,
        aspect: s.video_aspect || "9:16",
        durationSec: Number(s.video_duration_sec ?? 15) || 15,
        angles: s.video_angles || ["problema→soluzione", "prima/dopo", "unboxing", "3 motivi per cui", "POV cliente"].join("\n"),
        products: s.video_products || "",
        referenceUrls: s.video_reference_urls || "",
        brandNotes: s.video_brand_notes || "",
        systemPrompt: s.video_system_prompt || "",
        // "acceso ma muto" e' il guasto piu' probabile: si distingue qui.
        agentOnline: lastSeen > 0 && Date.now() - lastSeen < 120_000,
        lastSeen: lastSeen || null,
      };
    }),
    setConfig: protectedProcedure
      .input(z.object({
        autopilot: z.boolean().optional(),
        engine: z.enum(["gemini", "tinker", "resolve", "capcut"]).optional(),
        platform: z.string().optional(),
        dailyCount: z.number().min(1).max(10).optional(),
        aspect: z.string().optional(),
        durationSec: z.number().min(5).max(60).optional(),
        angles: z.string().optional(),
        products: z.string().optional(),
        referenceUrls: z.string().optional(),
        brandNotes: z.string().optional(),
        systemPrompt: z.string().optional(),
      }))
      .mutation(async ({ ctx, input }) => {
        const map: Record<string, string | undefined> = {
          video_autopilot: input.autopilot === undefined ? undefined : String(input.autopilot),
          video_engine: input.engine,
          video_platform: input.platform,
          video_daily_count: input.dailyCount === undefined ? undefined : String(input.dailyCount),
          video_aspect: input.aspect,
          video_duration_sec: input.durationSec === undefined ? undefined : String(input.durationSec),
          video_angles: input.angles,
          video_products: input.products,
          video_reference_urls: input.referenceUrls,
          video_brand_notes: input.brandNotes,
          video_system_prompt: input.systemPrompt,
        };
        for (const [k, v] of Object.entries(map)) {
          if (v !== undefined) await upsertUserSetting(ctx.user.id, k, v);
        }
        return { success: true } as const;
      }),
  }),

  // ─── Watchlist canali competitor (replica Sandcastles, dati gratuiti) ────────
  watchlist: router({
    apifyBudget: protectedProcedure.query(async () => getApifyBudget()),

    // Instagram si legge con l'app Meta: qui si sa se oggi funziona e, se no, perche'
    statoInstagram: protectedProcedure.query(async () => statoInstagram()),

    cerca: protectedProcedure
      .input(z.object({ testo: z.string().trim().min(2).max(80), platform: z.enum(["youtube", "instagram", "tiktok"]) }))
      .mutation(async ({ input }) => cercaCreator(input.testo, input.platform)),

    anteprima: protectedProcedure
      .input(z.object({ handle: z.string().min(1).max(100), platform: z.enum(["youtube", "instagram", "tiktok"]) }))
      .mutation(async ({ input }) => anteprimaCreator(input.platform, input.handle)),

    dashboard: protectedProcedure
      .input(z.object({ channelId: z.number().optional(), giorni: z.number().int().min(0).max(365).default(30) }))
      .query(async ({ ctx, input }) => dashboardSocial(ctx.user.id, input.channelId, input.giorni)),

    rapporto: protectedProcedure.input(z.object({ channelId: z.number().nullable() }))
      .query(async ({ ctx, input }) => ultimoRapporto(ctx.user.id, input.channelId)),

    chiediRapporto: protectedProcedure.input(z.object({ channelId: z.number().nullable() }))
      .mutation(async ({ ctx, input }) => { await chiediRapporto(ctx.user.id, input.channelId); return { success: true } as const; }),

    list: protectedProcedure.query(async ({ ctx }) => {
      const [channels, stats] = await Promise.all([
        getWatchlistChannels(ctx.user.id),
        getWatchlistChannelStats(ctx.user.id),
      ]);
      const statsById = new Map(stats.map((s) => [s.channelId, s]));
      return channels.map((c) => ({
        ...c,
        videoCount: Number(statsById.get(c.id)?.videoCount ?? 0),
        views30d: Number(statsById.get(c.id)?.views30d ?? 0),
      }));
    }),

    add: protectedProcedure
      .input(z.object({
        input: z.string().min(1),
        platform: z.enum(["youtube", "instagram", "tiktok"]).optional(),
      }))
      .mutation(async ({ ctx, input }) => {
        const result = await addWatchlistChannel(ctx.user.id, input.input, input.platform);
        return result;
      }),

    remove: protectedProcedure.input(z.object({ id: z.number() })).mutation(async ({ ctx, input }) => {
      const ch = await getWatchlistChannelById(input.id);
      if (!ch || ch.userId !== ctx.user.id) throw new Error("Canale non trovato");
      await deleteWatchlistChannel(input.id);
      return { success: true } as const;
    }),

    refresh: protectedProcedure.input(z.object({ id: z.number().optional() })).mutation(async ({ ctx, input }) => {
      if (input.id) {
        const ch = await getWatchlistChannelById(input.id);
        if (!ch || ch.userId !== ctx.user.id) throw new Error("Canale non trovato");
        return refreshWatchlistChannel(input.id, { manuale: true });
      }
      return refreshAllWatchlistChannels(ctx.user.id);
    }),

    videos: protectedProcedure
      .input(z.object({
        channelId: z.number().optional(),
        platform: z.enum(["youtube", "instagram", "tiktok"]).optional(),
        lookbackDays: z.number().min(0).max(730).default(30),
        minOutlier: z.number().min(0).default(0),
        minViews: z.number().min(0).default(0),
        liked: z.boolean().optional(),
        sort: z.enum(["outlier", "views", "recent"]).default("outlier"),
        limit: z.number().min(1).max(200).default(60),
      }))
      .query(async ({ ctx, input }) => {
        return getWatchlistVideos(ctx.user.id, input);
      }),

    // 🩷 → il video entra nella tab Templates (raccolta dei contenuti da remixare)
    toggleLike: protectedProcedure.input(z.object({ id: z.number() }))
      .mutation(async ({ ctx, input }) => {
        const v = await getWatchlistVideoById(input.id);
        if (!v || v.userId !== ctx.user.id) throw new Error("Video non trovato");
        await setWatchlistVideoLiked(input.id, !v.liked);
        return { success: true, liked: !v.liked } as const;
      }),

    // Remix: manda il contenuto salvato al Social Media Manager / Creative Director
    // (agente VPS) che ne produce la versione on-brand come BOZZA (draft-first).
    requestRemix: protectedProcedure
      .input(z.object({ id: z.number(), note: z.string().optional() }))
      .mutation(async ({ ctx, input }) => {
        const v = await getWatchlistVideoById(input.id);
        if (!v || v.userId !== ctx.user.id) throw new Error("Video non trovato");
        const text = `[WATCHLIST → REMIX] Task organico dal reparto Social Media.
Andrea vuole REMIXARE questo contenuto vincente della watchlist adattandolo ON-BRAND a DreamBrothers (leggi il Brain: brand-voice, viral-playbook, template-creativita, lessico-dreamer, regole-anti-ai; NIENTE false claims, organic ≠ selling: nessun pitch).
REFERENCE:
- Piattaforma: ${v.platform}
- URL: ${v.url}
- Titolo: ${v.title ?? "—"}
- Performance: ${v.views} views${v.outlierScore ? `, outlier ${v.outlierScore}x rispetto alla mediana del canale` : ""}
${input.note ? `NOTE DI ANDREA: ${input.note}` : ""}
DELIVERABLE: mantieni il FORMATO/struttura che fa funzionare il contenuto (hook 0-3s, ritmo, payoff) ma con i nostri contenuti e la nostra voce. Genera hook, script/struttura passo-passo, caption e hashtag, poi salva come bozza via POST $SOCIAL_BASE_URL/api/social/draft. Draft-first: nessuna pubblicazione. Rispondi in chat con una sintesi di 2 righe.`;
        const id = await insertSocialChatMessage({ userId: ctx.user.id, role: "user", text, status: "new", source: "web" });
        return { success: true, id } as const;
      }),

    // Chiede all'AI Manager (agente VPS) la deep-analysis di un video: entra nel
    // thread chat esistente, l'agente risponde e salva via /api/social/watchlist/analysis
    requestAnalysis: protectedProcedure
      .input(z.object({ url: z.string().min(1), title: z.string().optional() }))
      .mutation(async ({ ctx, input }) => {
        const text = `[WATCHLIST → DEEP ANALYSIS]\nAnalizza questo video della watchlist: ${input.url}${input.title ? `\nTitolo: ${input.title}` : ""}\nEstrai: topic, hook (parlato/visivo/testo) + categoria hook, formato storytelling e perché funziona, struttura, CTA, insight non ovvi. Poi salva il JSON con POST /api/social/watchlist/analysis e rispondimi in chat con la sintesi.`;
        const id = await insertSocialChatMessage({ userId: ctx.user.id, role: "user", text, status: "new", source: "web" });
        return { success: true, id } as const;
      }),
  }),


  // ─── Dream Team: la stanza del mastermind (specchio del gruppo Telegram) ────
  // Il motore vive sul VPS (dreamteam.py): qui solo vista + imbucare.
  dreamTeam: router({
    stanza: protectedProcedure.query(async () => dreamTeamStanza()),

    agenti: protectedProcedure.query(async () => dreamTeamAgenti()),

    invia: protectedProcedure
      // max 3500: su Telegram il limite reale e' ~3800 col prefisso "👤 Andrea…".
      // Un limite piu' alto qui = messaggio mutilato nel gruppo e agenti che
      // rispondono a un testo che nessuno vede intero.
      .input(z.object({ text: z.string().min(1).max(3500) }))
      .mutation(async ({ input }) => dreamTeamInvia(input.text)),
  }),
  // ─── SEO Approvals: le proposte dell'agente SEO che aspettano una decisione ──
  seoApprovals: router({
    list: protectedProcedure.query(async () => listProposte()),

    backlog: protectedProcedure.query(async () => getBacklog()),

    decidi: protectedProcedure
      .input(
        z.object({
          path: z.string().min(1),
          decisione: z.enum(["approvata", "approvata_con_condizioni", "rifiutata"]),
          note: z.string().max(8000).optional(),
          sha: z.string().optional(),
        }),
      )
      .mutation(async ({ input }) => decidiProposta(input)),
  }),

  // ─── Product Artist: i design della notte in attesa di sì o no ───────────────
  productArtist: router({
    /** Le date disponibili, dalla più recente. */
    batches: protectedProcedure.query(async () => listaBatch()),

    /** Il batch di una data; senza data prende l'ultima notte. */
    batch: protectedProcedure
      .input(z.object({ data: z.string().optional() }).optional())
      .query(async ({ input }) => getBatch(input?.data)),

    /** L'immagine del design in base64: la repo è privata, non è linkabile. */
    immagine: protectedProcedure
      .input(z.object({ data: z.string().min(1), file: z.string().min(1) }))
      .query(async ({ input }) => getImmagine(input.data, input.file)),

    decidi: protectedProcedure
      .input(
        z.object({
          data: z.string().min(1),
          id: z.string().min(1),
          decisione: z.enum(["approvato", "rifiutato", "in_attesa"]),
          note: z.string().max(4000).optional(),
          sha: z.string().optional(),
          /** Con che veste pubblicare il sì: la scelta viaggia CON la decisione,
           *  non in un pannello che si apre dopo (il 02/09 il quadro era già in
           *  vetrina prima che Andrea potesse dire "capo"). */
          tipo: z.enum(["apparel", "wallart"]).optional(),
          /** dove va la grafica sul capo; senza, decide la scheda dell'agente */
          posizione: z.enum(["front", "back"]).optional(),
        }),
      )
      .mutation(async ({ input }) => decidiDesign(input)),

    /**
     * La veste (capo o quadro) cambiata a mano, in qualsiasi momento.
     * Non pubblica: sposta la mira. A pubblicare ci pensa "Approva".
     */
    cambiaTipo: protectedProcedure
      .input(
        z.object({
          data: z.string().min(1),
          id: z.string().min(1),
          tipo: z.enum(["apparel", "wallart"]),
        }),
      )
      .mutation(async ({ input }) => cambiaTipoDesign(input)),

    decidiMolti: protectedProcedure
      .input(
        z.object({
          data: z.string().min(1),
          ids: z.array(z.string().min(1)).min(1).max(200),
          decisione: z.enum(["approvato", "rifiutato"]),
        }),
      )
      .mutation(async ({ input }) => decidiMolti(input)),

    /* ── Catena a valle: prodotto e creatività ───────────────────────────── */

    /**
     * Riprova la pubblicazione su Printify.
     * Approvando parte da sola: questo serve solo quando è andata in errore
     * (token scaduto, Printify giù) e Andrea vuole ritentare senza ri-approvare.
     */
    ripubblica: protectedProcedure
      .input(
        z.object({
          data: z.string().min(1),
          id: z.string().min(1),
          /** con che veste pubblicare: senza, vale il tipo dedotto dal manifest */
          tipo: z.enum(["apparel", "wallart"]).optional(),
          /** rifa' il prodotto da capo: ne crea uno nuovo su Printify */
          forza: z.boolean().optional(),
          /** dove mettere la grafica sul capo; senza, decide l'agente */
          posizione: z.enum(["front", "back"]).optional(),
        }),
      )
      .mutation(async ({ input }) => {
        await pubblicaDesign(input.data, input.id, input.tipo, input.forza, input.posizione);
        return getBatch(input.data);
      }),

    /**
     * Riallinea l'artwork sul prodotto Printify gia' pubblicato: stessi file,
     * print area riscritte. Serve quando cambia il file di stampa o il modo di
     * posizionarlo, senza buttare via la listing e la sua storia.
     */
    aggiornaArtwork: protectedProcedure
      .input(z.object({ data: z.string().min(1), id: z.string().min(1) }))
      .mutation(async ({ input }) => aggiornaArtwork(input.data, input.id)),

    /** Il fronte tipografico generato dall'agente: si stampa solo se approvato. */
    decidiFronte: protectedProcedure
      .input(z.object({ data: z.string().min(1), id: z.string().min(1), ok: z.boolean() }))
      .mutation(async ({ input }) => decidiFronte(input.data, input.id, input.ok)),

    /**
     * Il fronte non va bene ma il capo sì: si riscrive la frase (e lo stile del
     * lettering) e il vecchio file viene cancellato, così il watchdog sul PC lo
     * rigenera da solo entro pochi minuti.
     */
    rigeneraFronte: protectedProcedure
      .input(z.object({
        data: z.string().min(1),
        id: z.string().min(1),
        testo: z.string().max(80).nullish(),
        riga2: z.string().max(120).nullish(),
        immagine: z.object({
          base64: z.string().min(1),
          nome: z.string().min(1).max(200),
        }).nullish(),
      }))
      .mutation(async ({ input }) => rigeneraFronte(input)),

    /**
     * Creative Director + Copywriter sul design approvato: piattaforma, angle e
     * 3-4 creatività pronte per le ads, scelte in base ad avatar e periodo.
     */
    creaCreative: protectedProcedure
      .input(z.object({ data: z.string().min(1), id: z.string().min(1) }))
      .mutation(async ({ input }) => creaCreativeDesign(input.data, input.id)),

    /** Toglie dalla coda: se l'agente VPS e' fermo, la card non resta a girare. */
    annullaCreative: protectedProcedure
      .input(z.object({ data: z.string().min(1), id: z.string().min(1) }))
      .mutation(async ({ input }) => {
        await annullaCreative(input.data, input.id);
        return { ok: true } as const;
      }),

    /* ── Materiale per la prossima notte ─────────────────────────────────── */

    fonte: protectedProcedure.query(async () => getFonte()),

    /**
     * Con modo "auto" la watchlist del Product Market FIT viene copiata dentro
     * la configurazione: cosi' l'agente sul VPS legge un solo file e non ha
     * bisogno di raggiungere il database.
     */
    setFonte: protectedProcedure
      .input(
        z.object({
          modo: z.enum(["caricate", "url", "auto"]),
          url: z.string().max(500).optional(),
          note: z.string().max(1000).optional(),
        }),
      )
      .mutation(async ({ ctx, input }) => {
        let watchlist: string[] | undefined;
        if (input.modo === "auto") {
          const negozi = await listMarketStores(ctx.user.id);
          watchlist = negozi
            .filter(n => n.isShopify && n.status !== "paused")
            .map(n => n.domain);
          if (!watchlist.length) {
            throw new Error(
              "Nessun negozio Shopify attivo nella watchlist di Product Market FIT: " +
                "aggiungine uno o scegli un'altra modalità.",
            );
          }
        }
        return setFonte({ ...input, watchlist });
      }),

    reference: protectedProcedure
      .input(z.object({ giorno: z.string().optional() }).optional())
      .query(async ({ input }) => listaReference(input?.giorno)),

    caricaReference: protectedProcedure
      .input(
        z.object({
          tipo: z.enum(["apparel", "wallart"]),
          nomeFile: z.string().min(1).max(200),
          base64: z.string().min(1),
          giorno: z.string().optional(),
        }),
      )
      .mutation(async ({ input }) => caricaReference(input)),

    /** Un design fatto a mano entra in bacheca come quelli della notte. */
    caricaDesign: protectedProcedure
      .input(
        z.object({
          base64: z.string().min(1),
          nomeFile: z.string().min(1).max(200),
          tipo: z.enum(["apparel", "wallart"]),
          data: z.string().optional(),
          concept: z.string().max(80).nullish(),
          testo: z.string().max(300).nullish(),
        }),
      )
      .mutation(async ({ input }) => caricaDesign(input)),

    eliminaReference: protectedProcedure
      .input(z.object({ path: z.string().min(1) }))
      .mutation(async ({ input }) => {
        await eliminaReference(input.path);
        return { ok: true } as const;
      }),
  }),

  // ─── SEO & Research: feed di market intelligence (replica WeAreMarketers) ────
  research: router({
    list: protectedProcedure
      .input(z.object({
        source: z.string().optional(),
        status: z.enum(["da_leggere", "salvato", "usato", "cestinato"]).optional(),
        hours: z.number().min(0).max(8760).default(48),
        minVirality: z.number().min(0).max(10).default(0),
        minTarget: z.number().min(0).max(10).default(0),
        search: z.string().optional(),
        country: z.string().optional(),
        limit: z.number().min(1).max(300).default(100),
        sort: z.enum(["best", "virality", "target", "interest", "engagement", "recent"]).default("best"),
      }))
      .query(async ({ ctx, input }) => {
        return getResearchItems(ctx.user.id, input);
      }),

    countries: protectedProcedure.query(async ({ ctx }) => {
      return getResearchCountries(ctx.user.id);
    }),

    refresh: protectedProcedure.mutation(async ({ ctx }) => {
      return refreshResearch(ctx.user.id);
    }),

    setStatus: protectedProcedure
      .input(z.object({ id: z.number(), status: z.enum(["da_leggere", "salvato", "usato", "cestinato"]) }))
      .mutation(async ({ ctx, input }) => {
        const item = await getResearchItemById(input.id);
        if (!item || item.userId !== ctx.user.id) throw new Error("Item non trovato");
        await updateResearchItem(input.id, { status: input.status });
        return { success: true } as const;
      }),

    enrichPending: protectedProcedure.mutation(async ({ ctx }) => {
      try {
        const r = await enrichPendingResearch(ctx.user.id, 15);
        return { enriched: r.enriched, queuedForAgent: false, agentOnline: true };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        // niente motore sincrono sul server: il MOTORE PRIMARIO è l'agente VPS
        // (abbonamento Claude) che passa ogni ~3 min sul research_loop
        if (/Nessun motore AI/i.test(msg)) {
          const s = await getAllUserSettings(ctx.user.id);
          const lastSeen = Number(s.social_local_agent_last_seen ?? 0);
          const agentOnline = lastSeen > 0 && Date.now() - lastSeen < 120_000;
          return { enriched: 0, queuedForAgent: true, agentOnline };
        }
        throw err;
      }
    }),

    generateContent: protectedProcedure
      .input(z.object({
        id: z.number(),
        formats: z.array(z.enum(["blog", "x", "facebook"])).default(["blog", "x", "facebook"]),
        rewrite: z.boolean().default(false),
      }))
      .mutation(async ({ ctx, input }) => {
        return generateContentFromResearch(ctx.user.id, input.id, input.formats, { rewrite: input.rewrite });
      }),

    getConfig: protectedProcedure.query(async ({ ctx }) => {
      return getResearchConfig(ctx.user.id);
    }),

    saveConfig: protectedProcedure
      .input(z.object({
        sources: z.object({
          subreddits: z.array(z.string()),
          newsQueries: z.array(z.string()),
          substacks: z.array(z.string()),
          trendsGeo: z.string(),
          pinterestInterestIds: z.array(z.string()).default([]),
          blogFeeds: z.array(z.string()).default([]),
        }).optional(),
        brandContext: z.string().optional(),
        autopilot: z.boolean().optional(),
      }))
      .mutation(async ({ ctx, input }) => {
        await saveResearchConfig(ctx.user.id, input);
        return { success: true } as const;
      }),
  }),

  // ─── Mission Control + AI Manager (team agenti Paid Advertising) ────────────
  metaAgents: router({
    overview: protectedProcedure.query(async ({ ctx }) => getMissionControlOverview(ctx.user.id)),
    campaignDrawer: protectedProcedure.input(z.object({ campaignId: z.number() }))
      .query(async ({ ctx, input }) => getCampaignDrawer(ctx.user.id, input.campaignId)),
    agentDrawer: protectedProcedure.input(z.object({ code: z.string().min(1) }))
      .query(async ({ ctx, input }) => getAgentDrawer(ctx.user.id, input.code)),
    pauseCampaign: protectedProcedure.input(z.object({ campaignId: z.number() }))
      .mutation(async ({ ctx, input }) => pauseOrResumeCampaign(ctx.user.id, input.campaignId, "pause")),
    resumeCampaign: protectedProcedure.input(z.object({ campaignId: z.number() }))
      .mutation(async ({ ctx, input }) => pauseOrResumeCampaign(ctx.user.id, input.campaignId, "resume")),
    setManaged: protectedProcedure.input(z.object({ campaignId: z.number(), managed: z.boolean() }))
      .mutation(async ({ ctx, input }) => setCampaignManaged(ctx.user.id, input.campaignId, input.managed)),
    runCycle: protectedProcedure.mutation(async ({ ctx }) => runAgentsCycle(ctx.user.id)),
    chatList: protectedProcedure.query(async ({ ctx }) => aiManagerChatList(ctx.user.id)),
    chatSend: protectedProcedure.input(z.object({ text: z.string().min(1) }))
      .mutation(async ({ ctx, input }) => aiManagerSend(ctx.user.id, input.text)),
    chatConfirm: protectedProcedure.input(z.object({ messageId: z.number(), approve: z.boolean() }))
      .mutation(async ({ ctx, input }) => aiManagerConfirmAction(ctx.user.id, input.messageId, input.approve)),
  }),

  // ─── Ads Inspiration (replica CreativeOS: templates / inspiration / brands) ──
  adsLibrary: router({
    brands: protectedProcedure.query(async ({ ctx }) => listAdBrands(ctx.user.id)),
    addBrand: protectedProcedure
      .input(z.object({ name: z.string().min(1), pageInput: z.string().min(3), category: z.string().optional() }))
      .mutation(async ({ ctx, input }) => addAdBrand(ctx.user.id, input)),
    removeBrand: protectedProcedure.input(z.object({ id: z.number() }))
      .mutation(async ({ ctx, input }) => removeAdBrand(ctx.user.id, input.id)),
    // Lo scrape di centinaia di ads dura minuti: si avvia e basta (fire-and-forget),
    // la UI segue lo stato del brand col polling invece di restare appesa.
    refreshBrand: protectedProcedure.input(z.object({ id: z.number().optional() }))
      .mutation(async ({ ctx, input }) => {
        const userId = ctx.user.id;
        const job = input.id != null ? refreshAdBrand(userId, input.id) : refreshAllAdBrands(userId);
        job.catch((err) => console.warn("[AdsLibrary] refresh in background fallito:", err));
        return { started: true } as const;
      }),
    inspirations: protectedProcedure
      .input(z.object({
        q: z.string().optional(),
        brandId: z.number().optional(),
        liked: z.boolean().optional(),
        format: z.string().optional(),
        sort: z.enum(["trending", "newest"]).optional(),
        limit: z.number().optional(),
      }))
      .query(async ({ ctx, input }) => listInspirations(ctx.user.id, input)),
    toggleLike: protectedProcedure.input(z.object({ id: z.number() }))
      .mutation(async ({ ctx, input }) => toggleInspirationLike(ctx.user.id, input.id)),
    clone: protectedProcedure.input(z.object({ id: z.number(), note: z.string().optional() }))
      .mutation(async ({ ctx, input }) => cloneInspiration(ctx.user.id, input.id, input.note)),
  }),

  // ─── Meta Accounts ──────────────────────────────────────────────────────────
  meta: router({
    listAccounts: protectedProcedure.query(async ({ ctx }) => {
      return getMetaAccountsByUserId(ctx.user.id);
    }),

    connectAccount: protectedProcedure.input(z.object({
      accountId: z.string(),
      accountName: z.string(),
      accessToken: z.string(),
    })).mutation(async ({ ctx, input }) => {
      // Verify token by fetching account info
      const info = await getAdAccountInfo(input.accountId, input.accessToken);
      await upsertMetaAccount({
        userId: ctx.user.id,
        accountId: input.accountId,
        accountName: info.name ?? input.accountName,
        accessToken: input.accessToken,
        currency: info.currency ?? "EUR",
        timezone: info.timezone_name ?? "Europe/Rome",
        status: "active",
      });
      await insertAgentLog({
        userId: ctx.user.id,
        actionType: "audit",
        title: `Account META connesso: ${info.name}`,
        reasoning: "Connessione account META completata con successo.",
        impact: "positive", severity: "info",
      });
      return { success: true, accountName: info.name };
    }),

    disconnectAccount: protectedProcedure.input(z.object({ accountId: z.number() })).mutation(async ({ ctx, input }) => {
      await updateMetaAccountStatus(input.accountId, "disconnected");
      return { success: true };
    }),

    syncAccount: protectedProcedure.input(z.object({ metaAccountId: z.number() })).mutation(async ({ ctx, input }) => {
      const accounts = await getMetaAccountsByUserId(ctx.user.id);
      const account = accounts.find(a => a.id === input.metaAccountId);
      if (!account?.accessToken) throw new Error("Account non trovato o token mancante");

      const insights = await getAccountInsights(account.accountId, account.accessToken, "last_30d");
      for (const insight of insights.slice(0, 30)) {
        const kpis = parseInsightKpis(insight);
        await insertKpiSnapshot({
          userId: ctx.user.id,
          metaAccountId: input.metaAccountId,
          snapshotDate: new Date(insight.date_start),
          ...kpis,
          impressions: kpis.impressions,
          clicks: kpis.clicks,
          spend: kpis.spend.toString(),
        conversions: Math.round(kpis.conversions),
        leads: Math.round(kpis.leads),
        reach: kpis.reach,
        frequency: kpis.frequency.toString(),
        ctr: kpis.ctr.toString(),
        cpc: kpis.cpc.toString(),
        cpm: kpis.cpm.toString(),
        cpa: kpis.cpa.toString(),
        cpl: kpis.cpl.toString(),
        roas: kpis.roas.toString(),
        conversionRate: kpis.conversionRate.toString(),
        revenue: kpis.revenue.toString(),
        });
      }
      return { success: true, snapshotsSaved: insights.length };
    }),
  }),

  // ─── KPI Dashboard ──────────────────────────────────────────────────────────
  kpi: router({
    getDashboard: protectedProcedure.input(z.object({ days: z.number().default(30) })).query(async ({ ctx, input }) => {
      const snapshots = await getKpiSnapshotsByUserId(ctx.user.id, input.days);
      const campaigns = await getCampaignsByUserId(ctx.user.id);
      const goals = await getGoalsByUserId(ctx.user.id);
      const unreadAlerts = await getAlertsByUserId(ctx.user.id, true);

      // Aggregate totals
      const totals = snapshots.reduce((acc, s) => ({
        spend: acc.spend + parseFloat(s.spend?.toString() ?? "0"),
        revenue: acc.revenue + parseFloat(s.revenue?.toString() ?? "0"),
        conversions: acc.conversions + (s.conversions ?? 0),
        leads: acc.leads + (s.leads ?? 0),
        clicks: acc.clicks + (s.clicks ?? 0),
        impressions: acc.impressions + (s.impressions ?? 0),
      }), { spend: 0, revenue: 0, conversions: 0, leads: 0, clicks: 0, impressions: 0 });

      const roas = totals.spend > 0 ? totals.revenue / totals.spend : 0;
      const cpa = totals.conversions > 0 ? totals.spend / totals.conversions : 0;
      const cpl = totals.leads > 0 ? totals.spend / totals.leads : 0;
      const ctr = totals.impressions > 0 ? (totals.clicks / totals.impressions) * 100 : 0;
      const conversionRate = totals.clicks > 0 ? (totals.conversions / totals.clicks) * 100 : 0;

      // Daily chart data
      const dailyMap = new Map<string, { date: string; spend: number; revenue: number; conversions: number; roas: number }>();
      for (const s of snapshots) {
        const dateKey = new Date(s.snapshotDate).toISOString().split("T")[0];
        const existing = dailyMap.get(dateKey) ?? { date: dateKey, spend: 0, revenue: 0, conversions: 0, roas: 0 };
        existing.spend += parseFloat(s.spend?.toString() ?? "0");
        existing.revenue += parseFloat(s.revenue?.toString() ?? "0");
        existing.conversions += s.conversions ?? 0;
        dailyMap.set(dateKey, existing);
      }
      const chartData = Array.from(dailyMap.values()).map(d => ({ ...d, roas: d.spend > 0 ? d.revenue / d.spend : 0 })).sort((a, b) => a.date.localeCompare(b.date));

      return {
        kpis: { roas: Math.round(roas * 100) / 100, cpa: Math.round(cpa * 100) / 100, cpl: Math.round(cpl * 100) / 100, ctr: Math.round(ctr * 100) / 100, conversionRate: Math.round(conversionRate * 100) / 100, totalSpend: Math.round(totals.spend * 100) / 100, totalRevenue: Math.round(totals.revenue * 100) / 100, totalConversions: totals.conversions, totalLeads: totals.leads },
        chartData,
        activeCampaigns: campaigns.filter(c => c.status === "ACTIVE").length,
        totalCampaigns: campaigns.length,
        activeGoals: goals.filter(g => g.status === "running").length,
        unreadAlerts: unreadAlerts.length,
      };
    }),

    getCampaignKpis: protectedProcedure.input(z.object({ campaignId: z.number(), days: z.number().default(30) })).query(async ({ ctx, input }) => {
      return getKpiSnapshotsByCampaign(input.campaignId, input.days);
    }),
  }),

  // ─── Campaigns ──────────────────────────────────────────────────────────────
  campaigns: router({
    list: protectedProcedure.query(async ({ ctx }) => {
      return getCampaignsByUserId(ctx.user.id);
    }),

    get: protectedProcedure.input(z.object({ id: z.number() })).query(async ({ ctx, input }) => {
      const campaign = await getCampaignById(input.id);
      if (!campaign || campaign.userId !== ctx.user.id) throw new Error("Campagna non trovata");
      const adSets = await getAdSetsByCampaignId(input.id);
      return { campaign, adSets };
    }),

    create: protectedProcedure.input(z.object({
      metaAccountId: z.number(),
      name: z.string(),
      objective: z.enum(["OUTCOME_TRAFFIC", "OUTCOME_LEADS", "OUTCOME_SALES", "OUTCOME_AWARENESS", "OUTCOME_ENGAGEMENT", "OUTCOME_APP_PROMOTION"]),
      dailyBudget: z.number().optional(),
      lifetimeBudget: z.number().optional(),
      budgetLimit: z.number().optional(),
      notes: z.string().optional(),
      publishToMeta: z.boolean().default(false),
    })).mutation(async ({ ctx, input }) => {
      let metaCampaignId: string | undefined;

      if (input.publishToMeta) {
        const accounts = await getMetaAccountsByUserId(ctx.user.id);
        const account = accounts.find(a => a.id === input.metaAccountId);
        if (account?.accessToken) {
          const result = await createMetaCampaign(account.accountId, account.accessToken, {
            name: input.name,
            objective: input.objective,
            status: "PAUSED",
            special_ad_categories: [],
            daily_budget: input.dailyBudget ? Math.round(input.dailyBudget * 100) : undefined,
          });
          metaCampaignId = result.id;
        }
      }

      await createCampaign({
        userId: ctx.user.id,
        metaAccountId: input.metaAccountId,
        metaCampaignId,
        name: input.name,
        objective: input.objective,
        status: "DRAFT",
        dailyBudget: input.dailyBudget?.toString(),
        lifetimeBudget: input.lifetimeBudget?.toString(),
        budgetLimit: input.budgetLimit?.toString(),
        notes: input.notes,
      });

      await insertAgentLog({
        userId: ctx.user.id,
        actionType: "campaign_create",
        title: `Campagna creata: ${input.name}`,
        reasoning: `Nuova campagna ${input.objective} creata${metaCampaignId ? " e pubblicata su META" : " in bozza"}.`,
        impact: "positive", severity: "info",
      });

      return { success: true };
    }),

    updateStatus: protectedProcedure.input(z.object({
      id: z.number(),
      status: z.enum(["ACTIVE", "PAUSED", "ARCHIVED"]),
    })).mutation(async ({ ctx, input }) => {
      const campaign = await getCampaignById(input.id);
      if (!campaign || campaign.userId !== ctx.user.id) throw new Error("Campagna non trovata");
      await updateCampaign(input.id, { status: input.status });
      return { success: true };
    }),

    syncFromMeta: protectedProcedure.input(z.object({ metaAccountId: z.number() })).mutation(async ({ ctx, input }) => {
      const accounts = await getMetaAccountsByUserId(ctx.user.id);
      const account = accounts.find(a => a.id === input.metaAccountId);
      if (!account?.accessToken) throw new Error("Account non configurato");

      const metaCampaigns = await getMetaCampaigns(account.accountId, account.accessToken);
      let synced = 0;
      for (const mc of metaCampaigns) {
        await createCampaign({
          userId: ctx.user.id,
          metaAccountId: input.metaAccountId,
          metaCampaignId: mc.id,
          name: mc.name,
          objective: (mc.objective as typeof import("../drizzle/schema").campaigns.$inferInsert.objective) ?? "OUTCOME_TRAFFIC",
          status: (mc.status as typeof import("../drizzle/schema").campaigns.$inferInsert.status) ?? "PAUSED",
          dailyBudget: mc.daily_budget?.toString(),
          lifetimeBudget: mc.lifetime_budget?.toString(),
        });
        synced++;
      }
      return { success: true, synced };
    }),
  }),

  // ─── Audit AI ───────────────────────────────────────────────────────────────
  audit: router({
    run: protectedProcedure.input(z.object({ metaAccountId: z.number() })).mutation(async ({ ctx, input }) => {
      const accounts = await getMetaAccountsByUserId(ctx.user.id);
      const account = accounts.find(a => a.id === input.metaAccountId);
      if (!account?.accessToken) throw new Error("Account META non configurato. Connetti prima il tuo account.");
      const report = await runAccountAudit(ctx.user.id, input.metaAccountId, account.accessToken, account.accountId);
      return { report };
    }),
  }),

  // ─── Copy Generation ────────────────────────────────────────────────────────
  copyGen: router({
    generate: protectedProcedure.input(z.object({
      objective: z.string(),
      productDescription: z.string(),
      targetAudience: z.string(),
      tone: z.string().default("professionale"),
      campaignId: z.number().optional(),
      campaignContext: z.string().optional(),
    })).mutation(async ({ ctx, input }) => {
      const result = await generateAdCopy({
        userId: ctx.user.id,
        objective: input.objective,
        productDescription: input.productDescription,
        targetAudience: input.targetAudience,
        tone: input.tone,
        campaignContext: input.campaignContext,
      });

      const gen = await insertCopyGeneration({
        userId: ctx.user.id,
        campaignId: input.campaignId,
        prompt: `${input.objective} | ${input.productDescription} | ${input.targetAudience}`,
        objective: input.objective,
        targetAudience: input.targetAudience,
        productDescription: input.productDescription,
        tone: input.tone,
        generatedHeadlines: result.headlines,
        generatedPrimaryTexts: result.primaryTexts,
        generatedDescriptions: result.descriptions,
      });

      await insertAgentLog({
        userId: ctx.user.id,
        campaignId: input.campaignId,
        actionType: "copy_generation",
        title: "Copy pubblicitari generati dall'AI",
        reasoning: `Generati ${result.headlines.length} varianti di copy per obiettivo: ${input.objective}`,
        impact: "positive", severity: "info",
      });

      return { ...result, generationId: gen };
    }),

    list: protectedProcedure.query(async ({ ctx }) => {
      return getCopyGenerationsByUserId(ctx.user.id);
    }),

    selectCopy: protectedProcedure.input(z.object({
      generationId: z.number(),
      headline: z.string(),
      primaryText: z.string(),
      description: z.string(),
    })).mutation(async ({ ctx, input }) => {
      await updateCopyGenerationSelection(input.generationId, input.headline, input.primaryText, input.description);
      return { success: true };
    }),
  }),

  // ─── Goals (Goal-based Agent) ────────────────────────────────────────────────
  goals: router({
    list: protectedProcedure.query(async ({ ctx }) => {
      return getGoalsByUserId(ctx.user.id);
    }),

    create: protectedProcedure.input(z.object({
      metaAccountId: z.number(),
      title: z.string(),
      description: z.string().optional(),
      goalType: z.enum(["leads", "sales", "registrations", "traffic", "awareness"]),
      targetValue: z.number(),
      targetUnit: z.string().default("count"),
      budgetMax: z.number(),
      campaignId: z.number().optional(),
    })).mutation(async ({ ctx, input }) => {
      await createGoal({
        userId: ctx.user.id,
        metaAccountId: input.metaAccountId,
        title: input.title,
        description: input.description,
        goalType: input.goalType,
        targetValue: input.targetValue.toString(),
        targetUnit: input.targetUnit,
        budgetMax: input.budgetMax.toString(),
        campaignId: input.campaignId,
        status: "pending",
      });
      return { success: true };
    }),

    launch: protectedProcedure.input(z.object({ goalId: z.number() })).mutation(async ({ ctx, input }) => {
      const goal = await getGoalById(input.goalId);
      if (!goal || goal.userId !== ctx.user.id) throw new Error("Obiettivo non trovato");
      if (goal.agentRunning) throw new Error("L'agente è già in esecuzione per questo obiettivo");

      await updateGoal(input.goalId, { status: "running", agentRunning: true, agentStartedAt: new Date() });
      await insertAgentLog({
        userId: ctx.user.id,
        goalId: input.goalId,
        actionType: "goal_started",
        title: `Agente AI lanciato: ${goal.title}`,
        reasoning: `L'agente AI inizia a lavorare autonomamente per raggiungere l'obiettivo: ${goal.goalType} target ${goal.targetValue} ${goal.targetUnit} con budget massimo €${goal.budgetMax}.`,
        impact: "positive", severity: "info",
      });

      // Run first optimization cycle immediately
      await runOptimizationCycle(ctx.user.id, input.goalId);
      return { success: true };
    }),

    pause: protectedProcedure.input(z.object({ goalId: z.number() })).mutation(async ({ ctx, input }) => {
      const goal = await getGoalById(input.goalId);
      if (!goal || goal.userId !== ctx.user.id) throw new Error("Obiettivo non trovato");
      await updateGoal(input.goalId, { status: "paused", agentRunning: false, agentStoppedAt: new Date() });
      await insertAgentLog({
        userId: ctx.user.id, goalId: input.goalId,
        actionType: "optimization",
        title: `Agente AI messo in pausa: ${goal.title}`,
        reasoning: "Supervisore umano ha messo in pausa l'agente AI.",
        impact: "neutral", severity: "warning",
      });
      return { success: true };
    }),

    updateProgress: protectedProcedure.input(z.object({
      goalId: z.number(),
      currentValue: z.number(),
      budgetSpent: z.number(),
    })).mutation(async ({ ctx, input }) => {
      await updateGoal(input.goalId, {
        currentValue: input.currentValue.toString(),
        budgetSpent: input.budgetSpent.toString(),
      });
      return { success: true };
    }),
  }),

  // ─── Agent Logs ─────────────────────────────────────────────────────────────
  agentLogs: router({
    list: protectedProcedure.input(z.object({ limit: z.number().default(100) })).query(async ({ ctx, input }) => {
      return getAgentLogsByUserId(ctx.user.id, input.limit);
    }),
  }),

  // ─── AB Tests ───────────────────────────────────────────────────────────────
  abTests: router({
    list: protectedProcedure.query(async ({ ctx }) => {
      return getAbTestsByUserId(ctx.user.id);
    }),

    create: protectedProcedure.input(z.object({
      campaignId: z.number(),
      name: z.string(),
      hypothesis: z.string().optional(),
    })).mutation(async ({ ctx, input }) => {
      await createAbTest({
        userId: ctx.user.id,
        campaignId: input.campaignId,
        name: input.name,
        hypothesis: input.hypothesis,
        status: "running",
      });
      await insertAgentLog({
        userId: ctx.user.id, campaignId: input.campaignId,
        actionType: "ab_test_create",
        title: `A/B Test creato: ${input.name}`,
        reasoning: `Nuovo test A/B avviato per campagna ID ${input.campaignId}. Ipotesi: ${input.hypothesis ?? "N/A"}`,
        impact: "neutral", severity: "info",
      });
      return { success: true };
    }),

    evaluate: protectedProcedure.input(z.object({ testId: z.number() })).mutation(async ({ ctx, input }) => {
      const test = await getAbTestById(input.testId);
      if (!test || test.userId !== ctx.user.id) throw new Error("Test non trovato");
      if (!test.variantAAdId || !test.variantBAdId) throw new Error("Varianti non configurate");

      const accounts = await getMetaAccountsByUserId(ctx.user.id);
      const account = accounts[0];
      if (!account?.accessToken) throw new Error("Account META non configurato");

      const result = await evaluateAbTest(ctx.user.id, input.testId, test.variantAAdId, test.variantBAdId, account.accessToken);

      await updateAbTest(input.testId, {
        winnerVariant: result.winner,
        confidenceLevel: result.confidence.toString(),
        statisticalSignificance: result.confidence >= 95,
        status: result.winner !== "inconclusive" ? "completed" : "running",
        conclusionNotes: result.reasoning,
        endDate: result.winner !== "inconclusive" ? new Date() : undefined,
      });

      await insertAgentLog({
        userId: ctx.user.id,
        actionType: "ab_test_evaluate",
        title: `A/B Test valutato: vincitore ${result.winner}`,
        reasoning: result.reasoning,
        actionDetails: { confidence: result.confidence, winner: result.winner },
        impact: result.winner !== "inconclusive" ? "positive" : "neutral",
        severity: "info",
      });

      return result;
    }),
  }),

  // ─── Alerts ─────────────────────────────────────────────────────────────────
  alerts: router({
    list: protectedProcedure.input(z.object({ onlyUnread: z.boolean().default(false) })).query(async ({ ctx, input }) => {
      return getAlertsByUserId(ctx.user.id, input.onlyUnread);
    }),

    markRead: protectedProcedure.input(z.object({ id: z.number() })).mutation(async ({ ctx, input }) => {
      await markAlertRead(input.id);
      return { success: true };
    }),

    resolve: protectedProcedure.input(z.object({ id: z.number() })).mutation(async ({ ctx, input }) => {
      await resolveAlert(input.id);
      return { success: true };
    }),

    markAllRead: protectedProcedure.mutation(async ({ ctx }) => {
      const unread = await getAlertsByUserId(ctx.user.id, true);
      for (const alert of unread) await markAlertRead(alert.id);
      return { success: true, count: unread.length };
    }),
  }),

  // ─── Tracking ───────────────────────────────────────────────────────────────
  tracking: router({
    getConfig: protectedProcedure.input(z.object({ metaAccountId: z.number() })).query(async ({ ctx, input }) => {
      return getTrackingConfigByAccount(input.metaAccountId);
    }),

    saveConfig: protectedProcedure.input(z.object({
      metaAccountId: z.number(),
      pixelId: z.string().optional(),
      pixelName: z.string().optional(),
      capiEnabled: z.boolean().default(false),
      capiAccessToken: z.string().optional(),
      websiteUrl: z.string().optional(),
      trackedEvents: z.array(z.string()).optional(),
    })).mutation(async ({ ctx, input }) => {
      await upsertTrackingConfig({
        userId: ctx.user.id,
        metaAccountId: input.metaAccountId,
        pixelId: input.pixelId,
        pixelName: input.pixelName,
        capiEnabled: input.capiEnabled,
        capiAccessToken: input.capiAccessToken,
        websiteUrl: input.websiteUrl,
        trackedEvents: input.trackedEvents,
      });
      await insertAgentLog({
        userId: ctx.user.id,
        actionType: "tracking_setup",
        title: "Configurazione tracking aggiornata",
        reasoning: `Pixel${input.pixelId ? ` ID: ${input.pixelId}` : ""} e CAPI ${input.capiEnabled ? "abilitati" : "disabilitati"}.`,
        impact: "positive", severity: "info",
      });
      return { success: true };
    }),

    verifyPixel: protectedProcedure.input(z.object({ metaAccountId: z.number() })).mutation(async ({ ctx, input }) => {
      const accounts = await getMetaAccountsByUserId(ctx.user.id);
      const account = accounts.find(a => a.id === input.metaAccountId);
      if (!account?.accessToken) throw new Error("Account META non configurato");

      const pixels = await getPixels(account.accountId, account.accessToken);
      const config = await getTrackingConfigByAccount(input.metaAccountId);

      if (config?.pixelId) {
        const pixel = pixels.find(p => p.id === config.pixelId);
        if (pixel?.last_fired_time) {
          await upsertTrackingConfig({ ...config, pixelInstalled: true, pixelVerifiedAt: new Date(), lastVerifiedAt: new Date() });
          return { verified: true, lastFired: pixel.last_fired_time, pixelName: pixel.name };
        }
      }

      return { verified: false, availablePixels: pixels };
    }),

    getPixels: protectedProcedure.input(z.object({ metaAccountId: z.number() })).query(async ({ ctx, input }) => {
      const accounts = await getMetaAccountsByUserId(ctx.user.id);
      const account = accounts.find(a => a.id === input.metaAccountId);
      if (!account?.accessToken) return [];
      return getPixels(account.accountId, account.accessToken);
    }),
  }),

  // ─── Customer Care (inbox unificata) ─────────────────────────────────────────
  // Notifiche sul telefono dalla PWA (Web Push): vedi server/webPush.ts
  push: router({
    stato: protectedProcedure.query(async () => ({ chiave: await chiavePubblica(), iscritti: await quantiIscritti() })),
    iscrivi: protectedProcedure
      .input(z.object({
        endpoint: z.string().url(),
        keys: z.object({ p256dh: z.string().min(10), auth: z.string().min(4) }),
        etichetta: z.string().max(80).optional(),
      }))
      .mutation(async ({ input }) => ({ success: true, iscritti: await iscrivi(input) })),
    prova: protectedProcedure.mutation(async () =>
      avvisaSulTelefono({ titolo: "🔔 DB Hub", testo: "Notifiche attive: qui arrivano i messaggi dei clienti.", url: "/care", tag: "prova" })),
  }),

  customerCare: router({
    list: protectedProcedure.query(async ({ ctx }) => {
      const convos = await getCsConversationsForUser(ctx.user.id);
      const out = [];
      for (const c of convos) {
        const msgs = await getCsMessagesForConversation(c.id);
        // "lily" = risposta di Lily gia' mandata al cliente in live chat; "ai" = bozza da approvare.
        const thread = msgs.map(m => ({
          from: m.direction === "in" ? "customer" : (m.sender === "human" ? "you" : (m.reason === "chat:inviata" ? "lily" : "ai")),
          text: m.text,
          time: fmtClock(m.createdAt),
        }));
        const lastIn = [...msgs].reverse().find(m => m.direction === "in");
        const lastOut = [...msgs].reverse().find(m => m.direction === "out");
        // Il suggerimento e' l'ultima BOZZA ancora valida: una risposta che Lily ha gia' mandato non va riproposta.
        const lastDraft = lastOut && lastOut.sender === "ai" && lastOut.reason !== "chat:inviata" ? lastOut : undefined;
        out.push({
          id: String(c.id),
          name: c.customerName || c.customerHandle,
          handle: c.customerHandle,
          channel: c.channel,
          status: c.status,
          preview: (lastIn?.text ?? lastOut?.text ?? "").slice(0, 140),
          date: fmtWhen(c.lastMessageAt),
          unread: c.unread,
          starred: c.starred,
          flagReason: c.flagReason ?? undefined,
          aiSuggestion: lastDraft?.text ?? "",
          channelUrl: c.channelUrl ?? "",
          thread,
        });
      }
      return out;
    }),

    sendReply: protectedProcedure.input(z.object({
      conversationId: z.number(),
      text: z.string().min(1),
    })).mutation(async ({ input }) => {
      const { sent } = await inviaRispostaCliente(input.conversationId, input.text);
      return { success: true, sent } as const;
    }),

    markResolved: protectedProcedure.input(z.object({ conversationId: z.number() })).mutation(async ({ input }) => {
      await updateCsConversation(input.conversationId, { status: "ai_handled", unread: false });
      return { success: true } as const;
    }),

    markRead: protectedProcedure.input(z.object({ conversationId: z.number() })).mutation(async ({ input }) => {
      await updateCsConversation(input.conversationId, { unread: false });
      return { success: true } as const;
    }),

    // Salute dei canali: dice se l'orecchio sta ancora ascoltando. Separata da
    // list() perche' risponde a una domanda diversa — non "cosa e' arrivato",
    // ma "sta ancora arrivando qualcosa".
    salute: protectedProcedure.query(async ({ ctx }) => {
      return controllaCanali(ctx.user.id);
    }),

    controllaOra: protectedProcedure.mutation(async ({ ctx }) => {
      return giroWatchdog(ctx.user.id);
    }),
  }),

  // ─── Chargeback Shopify ─────────────────────────────────────────────────────
  // Finance: i due agenti trader del fondo personale (fuori dal Dream Team), letti
  // dal VPS. Qui non si calcola e non si decide: si mostra quello che il ciclo ha scritto.
  finance: router({
    panoramica: protectedProcedure.input(z.object({ forza: z.boolean().default(false) }).optional()).query(async ({ input }) => {
      const letture = await leggiTutti({ forza: input?.forza });
      return { libri: letture.map(sintesi), verdetto: verdetto(letture), letto_il: new Date().toISOString() };
    }),

    // L'interruttore. Spegnere ferma le DECISIONI, non la sorveglianza: stop e target
    // continuano a lavorare sulle posizioni gia' aperte.
    interruttore: protectedProcedure
      .input(z.object({ libro: z.enum(["principale", "intraday"]), acceso: z.boolean(), motivo: z.string().max(200).optional() }))
      .mutation(async ({ input }) => {
        const r = await inviaComando(input.libro, { azione: input.acceso ? "accendi" : "spegni", motivo: input.motivo });
        if (!r.ok) throw new Error(r.motivo);
        return r.esito;
      }),

    // L'obiettivo. Cambia quanto l'agente e' SELETTIVO, mai quanto rischia per operazione:
    // i cancelli di size, leva e stop restano nel codice del risk manager.
    obiettivo: protectedProcedure
      .input(z.object({
        libro: z.enum(["principale", "intraday"]),
        attivo: z.boolean().default(true),
        // Limiti volutamente stretti: un obiettivo del 500% al mese non e' ambizione,
        // e' un'istruzione a saltare il conto. Sotto -50% non ha senso come obiettivo.
        ritorno_pct: z.number().min(-50).max(100).optional(),
        // In alternativa alla percentuale: "voglio 500 dollari in 30 giorni". Il VPS lo
        // converte in percentuale sull'equity di partenza e conserva com'e' stato detto.
        importo: z.number().min(-100_000).max(1_000_000).optional(),
        orizzonte_giorni: z.number().int().min(1).max(365).optional(),
        nota: z.string().max(200).optional(),
      }))
      .mutation(async ({ input }) => {
        if (input.attivo && ((input.ritorno_pct == null && input.importo == null) || input.orizzonte_giorni == null)) throw new Error("per attivare un obiettivo servono (ritorno_pct oppure importo) e orizzonte_giorni");
        const r = await inviaComando(input.libro, { obiettivo: { attivo: input.attivo, ritorno_pct: input.ritorno_pct, importo: input.importo, orizzonte_giorni: input.orizzonte_giorni, nota: input.nota } });
        if (!r.ok) throw new Error(r.motivo);
        return r.esito;
      }),
    libro: protectedProcedure.input(z.object({ libro: z.enum(["principale", "intraday"]), forza: z.boolean().default(false) })).query(async ({ input }) => {
      const l = await leggiLibro(input.libro, { forza: input.forza });
      if (!l.ok) return { ok: false as const, libro: l.libro, motivo: l.motivo };
      const d = l.dati;
      return {
        ok: true as const, libro: l.libro, letto_il: l.letto_il, dati: d,
        curva: curvaUnita(d.equity_storia, d.benchmark_btc?.serie),
        campione: etichettaCampione(d.metriche.operazioni),
        ciclo: statoCiclo(d.heartbeat),
        differenza_pct: differenzaDalBenchmark(d.ritorno_pct, d.benchmark_btc?.ritorno_pct),
        estremi: estremiTrade(d.chiuse, d.capitale_iniziale),
      };
    }),
  }),

  // Le contestazioni bancarie: Shopify le annuncia solo per mail all'indirizzo
  // proprietario dello store, che oggi e' una casella inaccessibile. Qui
  // vivono dentro l'app, con la scadenza sempre in vista.
  chargebacks: router({
    list: protectedProcedure.query(async ({ ctx }) => {
      const righe = await getChargebacks(ctx.user.id);
      return righe.map((c) => {
        const scadenza = c.evidenceDueBy ? new Date(c.evidenceDueBy) : null;
        return {
          id: c.id,
          disputeId: c.disputeId,
          orderName: c.orderName ?? "",
          orderId: c.orderId ?? "",
          customerName: c.customerName ?? "",
          customerEmail: c.customerEmail ?? "",
          amount: c.amount ?? null,
          currency: c.currency ?? "",
          reason: c.reason ?? "",
          tipo: c.tipo,
          status: c.status,
          nostroStato: c.nostroStato,
          visto: c.visto,
          note: c.note ?? "",
          evidenceDueBy: scadenza ? scadenza.toISOString() : null,
          // Il numero che decide le priorita' della giornata: negativo = fuori
          // tempo massimo, e in quel caso non c'e' piu' niente da preparare.
          giorniRimasti: scadenza ? Math.ceil((scadenza.getTime() - Date.now()) / 86_400_000) : null,
          initiatedAt: c.initiatedAt ? new Date(c.initiatedAt).toISOString() : null,
          createdAt: new Date(c.createdAt).toISOString(),
          aperto: eAperto(c.status) && c.nostroStato !== "risolto",
        };
      });
    }),

    // Contatore per la campanella: separato da list() perche' gira ogni 30s
    // sul layout di ogni pagina e non deve trascinarsi dietro tutte le note.
    conteggio: protectedProcedure.query(async ({ ctx }) => {
      const righe = await getChargebacks(ctx.user.id);
      const aperti = righe.filter((c) => eAperto(c.status) && c.nostroStato !== "risolto");
      const scadenze = aperti
        .map((c) => (c.evidenceDueBy ? new Date(c.evidenceDueBy).getTime() : null))
        .filter((t): t is number => t !== null);
      return {
        aperti: aperti.length,
        nonVisti: righe.filter((c) => !c.visto).length,
        prossimaScadenza: scadenze.length ? new Date(Math.min(...scadenze)).toISOString() : null,
      };
    }),

    sync: protectedProcedure.mutation(async () => {
      return sincronizzaChargebacks();
    }),

    markSeen: protectedProcedure.mutation(async ({ ctx }) => {
      const count = await markAllChargebacksSeen(ctx.user.id);
      return { success: true, count } as const;
    }),

    aggiorna: protectedProcedure.input(z.object({
      id: z.number(),
      nostroStato: z.enum(["nuovo", "in_lavorazione", "risolto"]).optional(),
      note: z.string().max(5000).optional(),
      // "YYYY-MM-DD" dal date input, oppure "" per cancellarla.
      evidenceDueBy: z.string().optional(),
    })).mutation(async ({ ctx, input }) => {
      const riga = await getChargebackById(input.id);
      if (!riga || riga.userId !== ctx.user.id) throw new Error("Chargeback non trovato");
      const patch: {
        nostroStato?: "nuovo" | "in_lavorazione" | "risolto";
        note?: string; visto?: boolean; evidenceDueBy?: Date | null;
      } = { visto: true };
      if (input.nostroStato) patch.nostroStato = input.nostroStato;
      if (input.note !== undefined) patch.note = input.note;
      if (input.evidenceDueBy !== undefined) {
        if (!input.evidenceDueBy) patch.evidenceDueBy = null;
        else {
          const d = new Date(`${input.evidenceDueBy}T00:00:00`);
          if (Number.isNaN(d.getTime())) throw new Error("Data non valida");
          patch.evidenceDueBy = d;
        }
      }
      await updateChargeback(input.id, patch);
      return { success: true } as const;
    }),
  }),
});

export type AppRouter = typeof appRouter;
