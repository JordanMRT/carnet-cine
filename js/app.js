// ============================================
// APP — état global, routing, rendu des vues
// ============================================

const App = {
  session: null,
  library: [],
  diary: [],
  favorites: [],
  earnedBadges: [],
  genreMaps: { movie: {}, tv: {} },
  _rendering: false, // évite les rendus concurrents (plusieurs événements d'auth d'affilée)
  // Compteur incrémenté à chaque appel à route(). Les vues async (upcoming,
  // show, episode) le capturent et vérifient qu'il n'a pas changé avant
  // d'écrire dans le DOM, pour éviter qu'un rendu obsolète (déclenché par un
  // appel précédent) n'écrase un rendu plus récent une fois sa requête TMDB
  // enfin résolue — ça peut arriver car route() est maintenant appelée deux
  // fois au chargement (affichage rapide, puis rafraîchi après rebuild).
 _renderGen: 0,
_lastRoutedHash: null,

  async init() {
    loadSavedTheme();

    // Ouverte depuis une notification : on insère une entrée d'accueil
    // avant la fiche ciblée, pour que le retour arrière (swipe) ramène
    // dans l'app plutôt que sur l'onglet vide en dessous (cf. sw.js).
    if (location.search.includes("src=notification")) {
      const deepLinkHash = location.hash || "#/journal";
      history.replaceState(null, "", location.pathname); // page d'accueil, sans hash ni paramètre
      location.hash = deepLinkHash; // repousse la vraie destination par-dessus
    }

    let initialRenderDone = false;
    DB.onAuthChange((session) => {
      const wasLoggedIn = !!this.session;
      const isLoggedIn = !!session;
      this.session = session;
      if (wasLoggedIn && isLoggedIn) return;
      // On gère nous-mêmes le rendu suite à un verifyOtp() en cours
      // (le temps de savoir si le compte est nouveau ou existant) —
      // sans ce garde-fou, l'événement SIGNED_IN différé de Supabase
      // provoque un re-render intempestif de l'écran code en pleine
      // vérification.
      if (Onboarding.suspendAutoRender) return;
      initialRenderDone = true;
      this.renderShell();
    });
    this.session = await DB.ensureFreshSession();
    if (!initialRenderDone) {
      await this.renderShell();
    }
    window.addEventListener("hashchange", () => this.route());
    // Une PWA iOS reprend souvent sans se recharger : on resynchronise aussi au retour.
    document.addEventListener("visibilitychange", () => this.syncMyProfile());

    // Un seul listener délégué pour tous les cast-cards de l'appli (fiche
    // film, fiche série, fiche épisode...) : ouvre la page du comédien.
    document.addEventListener("click", (e) => {
      const castCard = e.target.closest(".cast-card[data-person-id]");
      if (castCard) location.hash = `#/person/${castCard.dataset.personId}`;
    });

// Service Worker
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.addEventListener("message", (event) => {
    if (event.data?.type === "NOTIFICATION_NAVIGATE" && event.data.hash) {
      location.hash = event.data.hash;
    }
  });

  navigator.serviceWorker.register("./sw.js").then((registration) => {
    // Vérifie immédiatement si une mise à jour existe
    registration.update();

    // Un worker était peut-être déjà en attente d'une session précédente
    if (registration.waiting && navigator.serviceWorker.controller) {
      showUpdatePrompt(registration.waiting);
    }

    registration.addEventListener("updatefound", () => {
      const newWorker = registration.installing;
      if (!newWorker) return;

      newWorker.addEventListener("statechange", () => {
        if (newWorker.state === "installed" && navigator.serviceWorker.controller) {
          showUpdatePrompt(newWorker);
        }
      });
    });
  }).catch((err) => console.warn("Enregistrement du Service Worker impossible :", err));
}

maybeShowInstallPrompt();
  },

  async renderShell() {
    if (this._rendering) return; // un rendu est déjà en cours, on ne le double pas
    this._rendering = true;
    try {
      const root = qs("#root");
      if (!this.session) {
        Onboarding.step = "welcome";
        root.innerHTML = onboardingTemplate();
        bindOnboardingEvents();
        return;
      }
      if (!Onboarding.active) {
        // On ne force l'onboarding que pour un compte SANS profil ET créé
        // très récemment (onboarding interrompu par un reload) — jamais pour
        // un vieux compte qui n'a simplement jamais eu de ligne `profiles`
        // (pseudo/avatar jamais personnalisés avant que l'onboarding existe).
        // Sans cette double condition, n'importe quel utilisateur existant
        // sans ligne `profiles` se retrouverait renvoyé sur l'écran pseudo
        // dès ce déploiement.
        const accountAgeMs = Date.now() - new Date(this.session.user.created_at).getTime();
        const isRecentAccount = accountAgeMs < 24 * 60 * 60 * 1000; // 24h
        if (isRecentAccount) {
          const existingProfile = await DB.getMyProfile(this.session.user.id);
          if (!existingProfile) {
            Onboarding.active = true;
            Onboarding.step = "username";
          }
        }
      }
      if (Onboarding.active) {
        root.innerHTML = onboardingTemplate();
        bindOnboardingEvents();
        return;
      }
      root.innerHTML = shellTemplate();
      setupViewTransitions();
      if (typeof lucide !== "undefined") lucide.createIcons();
      // Les genres TMDB ne servent qu'à l'affichage des stats : on les charge
      // en parallèle (sans attendre) plutôt qu'avant syncAndRoute, pour ne
      // pas retarder le tout premier affichage du journal.
      this.loadGenreMaps();
      await this.syncAndRoute();
      if (typeof lucide !== "undefined") lucide.createIcons();
      bindShellEvents();
      maybeShowNotificationPrompt();
      syncPushSubscription();
      this.syncMyProfile();
    } finally {
      this._rendering = false;
      hideSplash();
    }
  },

  // La copie locale de la session n'est renouvelée qu'à son expiration (~1 h) :
  // on force la mise à jour pour voir les changements faits sur un autre appareil.
  async syncMyProfile() {
    if (!this.session || Onboarding.active || document.visibilityState !== "visible") return;
    const snapshot = () => {
      const m = this.session?.user.user_metadata || {};
      return JSON.stringify([m.username, m.avatar_url, m.avatar_path, m.banner_path]);
    };
    const before = snapshot();
    const session = await DB.refreshSession();
    if (!session) return;
    this.session = session;
    const nameLink = qs('a[href="#/stats"].btn--ghost'); // pseudo de l'en-tête, hors de la vue
    if (nameLink) nameLink.textContent = displayName();
    // Seule la page profil affiche ces éléments en permanence ; les autres
    // les reprendront à la prochaine navigation.
    if (snapshot() !== before && location.hash.startsWith("#/stats")) this.route();
  },

  async loadGenreMaps() {
    try {
      const [movie, tv] = await Promise.all([TMDB.getGenreMap("movie"), TMDB.getGenreMap("tv")]);
      this.genreMaps = { movie, tv };
      // Si l'utilisateur est déjà sur l'écran stats (arrivée directe via hash),
      // on rafraîchit une fois les libellés de genre disponibles.
      if ((location.hash.slice(2) || "diary").split("/")[0] === "stats") this.route();
    } catch {
      // Pas bloquant : les stats retomberont sur les ids bruts en libellé.
    }
  },

  async loadData() {
    const userId = this.session.user.id;
    [this.library, this.diary, this.profile, this.pendingRequests, this.following, this.favorites] = await Promise.all([
      DB.getLibrary(userId),
      DB.getDiary(userId),
      DB.getMyProfile(userId),
      DB.getPendingRequests(userId),
      DB.getMyFollowingList(userId),
      DB.getFavorites(userId),
    ]);
    const earned = await evaluateBadges(this.diary, this.library, userId);
    this.earnedBadges = earned;
  },

  // Recharge les données, reconstruit la bibliothèque (statuts, progression,
  // épisodes restants) depuis le journal, puis affiche la vue. Lance en
  // tâche de fond la récupération des durées manquantes sur TMDB.
  async syncAndRoute() {
    try {
      await this.loadData();
    } catch (err) {
      // Certaines erreurs sont transitoires côté infra Supabase (ex : léger
      // décalage d'horloge entre leurs propres services, "JWT issued at
      // future" / PGRST303) et se résolvent en général en quelques secondes.
      // On retente automatiquement une fois avant d'afficher l'échec — ça
      // reproduit ce que "Réessayer" fait déjà à la main, en automatique.
      console.warn("Premier chargement échoué, nouvelle tentative dans 1.5s :", err);
      await new Promise((r) => setTimeout(r, 1500));
      try {
        await this.loadData();
      } catch (err2) {
        console.error("Chargement des données impossible :", err2);
        qs("#view").innerHTML =
          emptyState("Chargement impossible pour le moment (problème réseau ou Supabase).") +
          `<div style="text-align:center;margin-top:1rem;"><button id="retry-load" class="btn btn--accent">Réessayer</button></div>`;
        qs("#retry-load")?.addEventListener("click", () => this.syncAndRoute());
        hideSplash();
        return;
      }
    }
    // Premier affichage immédiat avec les données déjà en base : l'utilisateur
    // voit son journal tout de suite, sans attendre la reconstruction de la
    // bibliothèque (qui peut faire des appels TMDB en arrière-plan). Le splash
    // se retire ici, dès que ce premier contenu est visible.
    this.route();
    hideSplash();

    // Dans la même file que refreshSilently() : une coche faite pendant ce
    // premier calcul attend son tour au lieu de lancer un second en parallèle.
    this._refreshChain = (this._refreshChain || Promise.resolve()).then(async () => {
      try {
        // rebuild() ne reconstruit que ce qui provient du JOURNAL : un film
        // ajouté à la watchlist mais jamais visionné n'a aucune ligne de
        // journal, donc rebuild() ne le renvoie pas. On fusionne son résultat
        // avec les entrées de bibliothèque qu'il n'a pas touchées (watchlist
        // pure, statut "dropped" mis à la main, etc.) au lieu de les perdre —
        // tout en évitant un second aller-retour complet vers Supabase.
        const rebuilt = await LibraryBuilder.rebuild(this.session.user.id, this.diary, this.library);
        const rebuiltKeys = new Set(rebuilt.map((w) => `${w.media_type}_${w.tmdb_id}`));
        const untouched = this.library.filter((l) => !rebuiltKeys.has(`${l.media_type}_${l.tmdb_id}`));
        this.library = [...rebuilt, ...untouched];
        this.earnedBadges = await evaluateBadges(this.diary, this.library, this.session.user.id);
        this.route();
      } catch (err) {
        console.warn("Reconstruction de la bibliothèque impossible :", err);
      }
    });
    await this._refreshChain;

    RuntimeEnrichment.run(this.diary)
      .then((count) => {
        if (count > 0) {
          toast(`${count} durée(s) de visionnage récupérées sur TMDB.`, "success");
          this.loadData().then(() => {
            if ((location.hash.slice(2) || "diary").split("/")[0] === "stats") this.route();
          });
        }
      })
      .catch(() => {});
  },

  route() {
    const gen = ++this._renderGen;
    const hash = location.hash.slice(2) || "library";
    const [view, param] = hash.split("/");
    if (hash !== this._lastRoutedHash) window.scrollTo(0, 0);
    this._lastRoutedHash = hash;
    qsa(".nav-link").forEach((a) => a.classList.toggle("active", a.dataset.view === view));
    updateMobileNavPill();
    const view_el = qs("#view");
    switch (view) {
      case "search":
        view_el.innerHTML = searchTemplate();
        bindSearchEvents();
        break;
      case "library":
        view_el.innerHTML = libraryTemplate(this.library);
        bindLibraryEvents();
        break;
      case "upcoming":
        renderUpcoming(gen);
        break;
      case "show":
        renderShowDetail(param, gen);
        break;
      case "stats":
        view_el.innerHTML = statsTemplate(this.diary, this.library);
        bindStatsEvents();
        DB.getPendingRequests(this.session.user.id).then((reqs) => {
          this.pendingRequests = reqs;
          if ((location.hash.slice(2) || "diary").split("/")[0] === "stats") {
            const container = qs("#pending-requests-container");
            if (container) container.innerHTML = pendingRequestsHTML();
          }
        });
        break;
      case "badges":
        view_el.innerHTML = badgesTemplate(this.earnedBadges);
        break;
      case "diary":
      default:
        view_el.innerHTML = diaryTemplate(this.library);
        bindDiaryEvents();
        break;
        case "episode":
        renderEpisodeDetail(param, gen);
        break;
      case "person":
        renderPersonDetail(param, gen);
        break;
        case "u":
        renderUserProfile(param, gen);
        break;
        case "settings":
        view_el.innerHTML = settingsTemplate();
        bindSettingsEvents();
        break;
        case "social":
        view_el.innerHTML = socialTemplate();
        bindSocialEvents();
        break;
        case "wrapped": {
        if (qs(".wrapped-overlay") || qs(".wrapped-loading-overlay")) break;
        view_el.innerHTML = statsTemplate(this.diary, this.library);
        bindStatsEvents();
        const wrappedYear = param ? Number(param) : activeWrappedYear();
        history.replaceState(null, "", `${location.pathname}${location.search}#/stats`);
        if (wrappedYear) WrappedUI.open(wrappedYear);
        break;
      }
    }
    if (typeof lucide !== "undefined") lucide.createIcons();
  },

  async refresh() {
    await this.syncAndRoute();
  },

  // Resynchronise le journal/bibliothèque/badges en arrière-plan, SANS
  // appeler route() : la vue actuellement affichée n'est pas redessinée.
  // À utiliser après une action rapide (coche, ajout…) où l'interface a
  // déjà été mise à jour localement de façon optimiste.
  //
  // Sérialisée via _refreshChain : plusieurs coches rapprochées (ex. tout
  // décocher une saison en quelques clics) déclenchent chacune un appel.
  // Sans sérialisation, ces appels tournent en parallèle et rien ne
  // garantit leur ordre de complétion — le dernier à finir peut écraser
  // App.library/App.diary avec un état du journal plus ancien que ce que
  // les autres appels avaient déjà lu, laissant des compteurs incohérents
  // (ex. "watched_episodes" qui ne correspond à aucun état réel du
  // journal, avant ou après les actions de l'utilisateur).
  async refreshSilently() {
    this._refreshChain = (this._refreshChain || Promise.resolve()).then(() =>
      this._doRefreshSilently()
    );
    return this._refreshChain;
  },

  async _doRefreshSilently() {
    try {
      const userId = this.session.user.id;
      const [library, diary] = await Promise.all([DB.getLibrary(userId), DB.getDiary(userId)]);
      this.library = library;
      this.diary = diary;
      const rebuilt = await LibraryBuilder.rebuild(userId, this.diary, this.library);
      const rebuiltKeys = new Set(rebuilt.map((w) => `${w.media_type}_${w.tmdb_id}`));
      const untouched = this.library.filter((l) => !rebuiltKeys.has(`${l.media_type}_${l.tmdb_id}`));
      this.library = [...rebuilt, ...untouched];
      this.earnedBadges = await evaluateBadges(this.diary, this.library, userId);

      // Une série vient de passer "Terminé" suite à une action en direct
      // (coche du dernier épisode, marquage global depuis une fiche…) :
      // on célèbre. refreshSilently() n'est jamais appelée au chargement
      // initial de l'app ni après l'import CSV, donc pas de faux positif.
      if (LibraryBuilder.lastCompletedTransitions?.length) {
        celebrateCompletion();
      }
    } catch (err) {
      console.warn("Synchronisation silencieuse impossible :", err);
    }
  },
};

let _mobileNavPillReady = false;
let _mobileNavResizeBound = false;

function updateMobileNavPill() {
  const nav = qs(".mobile-nav");
  const pill = qs("#mobile-nav-pill");
  const active = nav?.querySelector("a.active");
  if (!nav || !pill || !active) return;

  const navRect = nav.getBoundingClientRect();
  const linkRect = active.getBoundingClientRect();
  pill.style.width = `${linkRect.width}px`;
  pill.style.transform = `translateX(${linkRect.left - navRect.left}px)`;

  if (!_mobileNavPillReady) {
    // Positionne d'abord sans transition, pour éviter un glissement
    // depuis le coin au tout premier affichage — l'animation ne
    // s'active qu'à partir du changement d'onglet suivant.
    requestAnimationFrame(() => {
      pill.classList.add("mobile-nav-pill--ready");
      _mobileNavPillReady = true;
    });
  }

  if (!_mobileNavResizeBound) {
    window.addEventListener("resize", () => updateMobileNavPill());
    _mobileNavResizeBound = true;
  }
}

// ---------- ANIMATION VIEWTRANSITIONS ----------
// Fondu léger à chaque changement de vue. Plutôt que de modifier chacune
// des fonctions de rendu, on observe les mutations de #view et on relance
// une micro-animation CSS à chaque remplacement de contenu.
function setupViewTransitions() {
  const view = qs("#view");
  if (!view) return;
  const observer = new MutationObserver(() => {
    if (view.querySelector(":scope > .loading")) return;
    view.classList.remove("view-fade-in");
    void view.offsetWidth;
    view.classList.add("view-fade-in");
  });
  observer.observe(view, { childList: true });
}

// ---------- SHELL ----------
function shellTemplate() {
  return `
    <header class="topbar">
      <div class="brand">
        <img src="brand-top.png">
        <span>Time To Binge</span>
      </div>

      <nav class="nav">
        <a href="#/diary" class="nav-link" data-view="diary">Journal</a>
        <a href="#/search" class="nav-link" data-view="search">Rechercher</a>
        <a href="#/library" class="nav-link" data-view="library">Bibliothèque</a>
        
        <a href="#/badges" class="nav-link" data-view="badges">Badges</a>
      </nav>

      <div class="topbar-actions">
        <a href="#/stats" class="btn btn--ghost">${escapeHtml(displayName())}</a>

          <button id="logout-btn" class="btn btn--ghost">
          Déconnexion
        </button>
      </div>
    </header>

    <main id="view"></main>

<nav class="mobile-nav">
    <div class="mobile-nav-pill" id="mobile-nav-pill"></div>

    <a href="#/diary" class="nav-link" data-view="diary">
        <i data-lucide="ticket"></i>
        <span>Journal</span>
    </a>

    <a href="#/search" class="nav-link" data-view="search">
        <i data-lucide="search"></i>
        <span>Recherche</span>
    </a>

    <a href="#/library" class="nav-link" data-view="library">
        <i data-lucide="library-big"></i>
        <span>Bibliothèque</span>
    </a>

    <a href="#/badges" class="nav-link" data-view="badges">
        <i data-lucide="award"></i>
        <span>Badges</span>
    </a>

    <a href="#/stats" class="nav-link" data-view="stats">
        <i data-lucide="user-round"></i>
        <span>Profil</span>
    </a>

</nav>

    <input type="file" id="import-shows-input" accept=".json,.csv" hidden />
    <input type="file" id="import-movies-input" accept=".json,.csv" hidden />
  `;
}

function displayName() {
  const username = App.session?.user?.user_metadata?.username;
  return username || App.session?.user?.email?.split("@")[0] || "Toi";
}

// Fenêtre de visibilité du Wrapped : du 20 décembre à 9h00 (heure de Paris,
// alignée sur la notification envoyée par send-release-notifications au
// passage du cron de 9h05) au 20 janvier suivant inclus. Retourne l'année à
// afficher, ou null si on est hors fenêtre (le bouton doit alors être masqué).
// On lit l'heure de Paris, pas celle de l'appareil, pour que tout le monde
// bascule au même moment.
function activeWrappedYear() {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("fr-FR", {
      timeZone: "Europe/Paris",
      year: "numeric", month: "numeric", day: "numeric",
      hour: "numeric", hourCycle: "h23",
    }).formatToParts(new Date()).map((x) => [x.type, x.value])
  );
  const y = Number(p.year);
  const m = Number(p.month); // 1-12
  const d = Number(p.day);
  const h = Number(p.hour);
  if (m === 12 && (d > 20 || (d === 20 && h >= 9))) return y;
  if (m === 1 && d <= 20) return y - 1;
  return null;
}

async function logout() {
  try {
    await releasePushSubscription(); // tant que la session permet encore d'écrire
    await DB.signOut();
  } catch (err) {
    toast(err.message, "error");
  }
}

function bindShellEvents() {
  qs("#logout-btn").addEventListener("click", logout);

  qs("#import-shows-input").addEventListener("change", (e) => runImport(e, "shows"));
  qs("#import-movies-input").addEventListener("change", (e) => runImport(e, "movies"));

  const brandEl = qs(".brand");
  if (brandEl) {
    brandEl.style.cursor = "pointer";
    brandEl.addEventListener("click", () => handleLogoTap(brandEl));
  }
}

function bindStatsEvents() {
  qs("#tv-minutes-card")?.addEventListener("click", () => {
    showAbsurdTvComparison(Stats.compute(App.diary, App.library, App.genreMaps).totalTvMinutes);
  });
  qs("#movie-minutes-card")?.addEventListener("click", () => {
    showAbsurdMovieComparison(Stats.compute(App.diary, App.library, App.genreMaps).totalMovieMinutes);
  });

  qs("#edit-banner-btn")?.addEventListener("click", openBannerPicker);
  qs("#lifetime-card-btn")?.addEventListener("click", openLifetimeCard);
  qs("#edit-avatar-btn")?.addEventListener("click", openAvatarPicker);
  qs("#profile-username-btn")?.addEventListener("click", async () => {
    const current = App.session.user.user_metadata?.username || "";
    const next = prompt("Ton pseudo :", current);
    if (next && next.trim() && next.trim() !== current) {
      try {
        await DB.updateUsername(next.trim());
        App.session = await DB.getSession();
        toast("Pseudo mis à jour.", "success");
        App.route();
      } catch (err) {
        toast(err.message, "error");
      }
    }
  });

  qs("#open-wrapped-btn")?.addEventListener("click", () => {
    const year = activeWrappedYear();
    if (year) WrappedUI.open(year);
  });
  
  qs("#open-settings-btn")?.addEventListener("click", () => {
    location.hash = "#/settings";
  });

  qs("#pending-requests-container")?.addEventListener("click", async (e) => {
    const acceptBtn = e.target.closest(".request-accept-btn");
    const refuseBtn = e.target.closest(".request-refuse-btn");
    const btn = acceptBtn || refuseBtn;
    if (btn) {
      btn.disabled = true;
      try {
        await DB.respondToRequest(btn.dataset.requestId, !!acceptBtn);
        toast(acceptBtn ? "Demande acceptée." : "Demande refusée.", "success");
        App.pendingRequests = await DB.getPendingRequests(App.session.user.id);
        const container = qs("#pending-requests-container");
        if (container) container.innerHTML = pendingRequestsHTML();
      } catch (err) {
        btn.disabled = false;
        toast(err.message, "error");
      }
      return;
    }
    const card = e.target.closest(".user-result-card[data-user-id]");
    if (card) location.hash = `#/u/${card.dataset.userId}`;
  });

  qs(".stats-section-requests")?.addEventListener("click", async (e) => {
    const acceptBtn = e.target.closest(".request-accept-btn");
    const refuseBtn = e.target.closest(".request-refuse-btn");
    const btn = acceptBtn || refuseBtn;
    if (btn) {
      btn.disabled = true;
      try {
        await DB.respondToRequest(btn.dataset.requestId, !!acceptBtn);
        toast(acceptBtn ? "Demande acceptée." : "Demande refusée.", "success");
        App.pendingRequests = await DB.getPendingRequests(App.session.user.id);
        App.route();
      } catch (err) {
        btn.disabled = false;
        toast(err.message, "error");
      }
      return;
    }

    const card = e.target.closest(".user-result-card[data-user-id]");
    if (card) location.hash = `#/u/${card.dataset.userId}`;
  });

  if (typeof lucide !== "undefined") lucide.createIcons();
}

async function runImport(e, kind, { refresh = true } = {}) {
  const file = e.target.files[0];
  if (!file) return;
  try {
    toast("Import en cours, ça peut prendre un moment (résolution TMDB)…");
    const { inserted, skipped, unresolved } = await handleImportFile(file, App.session.user.id, kind, (msg) =>
      toast(msg)
    );
    const skippedSuffix = skipped ? ` (${skipped} déjà présentes, ignorées)` : "";
    if (unresolved.length) {
      toast(
        `${inserted} entrées importées${skippedSuffix}. ${unresolved.length} non reconnues sur TMDB (voir console).`,
        "success"
      );
      console.warn(`Titres non résolus sur TMDB (${kind}) :`, unresolved);
    } else if (inserted === 0) {
      toast(`Rien à importer : ces entrées sont déjà dans ton journal.`, "success");
    } else {
      toast(`${inserted} entrées importées avec succès${skippedSuffix}.`, "success");
    }
    if (refresh) await App.refresh();
  } catch (err) {
    toast(err.message, "error");
  }
  e.target.value = "";
}

async function renderNotificationsSection() {
  const zone = qs("#notifications-toggle-zone");
  if (!zone) return;

  if (!isStandalone()) {
    zone.innerHTML = `<p class="import-hint">Disponible une fois Time To Binge installé sur ton écran d'accueil.</p>`;
    return;
  }
  if (!("Notification" in window) || !("PushManager" in window)) {
    zone.innerHTML = `<p class="import-hint">Les notifications ne sont pas prises en charge sur cet appareil.</p>`;
    return;
  }
  if (Notification.permission === "denied") {
    zone.innerHTML = `<p class="import-hint">Les notifications sont bloquées au niveau de ton appareil. Il faut les réactiver dans ses réglages pour les utiliser ici.</p>`;
    return;
  }

  let subscribed = false;
  try {
    const registration = await navigator.serviceWorker.ready;
    subscribed = !!(await registration.pushManager.getSubscription());
  } catch {
    // tant pis, on repart de l'hypothèse "non activé"
  }

  zone.innerHTML = `
    <div class="privacy-toggle" id="notifications-toggle" role="switch" aria-checked="${subscribed ? "true" : "false"}">
      <span class="episode-check-toggle ${subscribed ? "is-watched" : ""}">${subscribed ? '<i data-lucide="circle-check-big"></i>' : ""}</span>
      <span>Prévenu·e des sorties de ma watchlist</span>
    </div>`;
  if (typeof lucide !== "undefined") lucide.createIcons();

  qs("#notifications-toggle").addEventListener("click", async (e) => {
    const el = e.currentTarget;
    const currentlyOn = el.getAttribute("aria-checked") === "true";

    if (currentlyOn) {
      try {
        const registration = await navigator.serviceWorker.ready;
        const subscription = await registration.pushManager.getSubscription();
        if (subscription) {
          await DB.deletePushSubscription(subscription.endpoint);
          await subscription.unsubscribe();
        }
        localStorage.setItem(NOTIF_ENABLED_KEY, "0");
        toast("Notifications désactivées.", "success");
      } catch {
        toast("Impossible de désactiver les notifications pour l'instant.", "error");
      }
    } else {
      await subscribeToPushNotifications();
    }
    renderNotificationsSection(); // reflète l'état réel après l'action
  });
}

function bindSettingsEvents() {
  renderNotificationsSection();

  qsa(".theme-swatch:not([disabled])").forEach((btn) =>
    btn.addEventListener("click", () => {
      applyTheme(btn.dataset.themeId);
      App.route();
    })
  );

  qs("#import-shows-btn")?.addEventListener("click", () => qs("#import-shows-input").click());
  qs("#import-movies-btn")?.addEventListener("click", () => qs("#import-movies-input").click());

  qs("#privacy-searchable")?.addEventListener("click", async (e) => {
    const el = e.currentTarget;
    const checkIcon = el.querySelector(".episode-check-toggle");
    const newValue = !App.profile?.is_searchable;

    checkIcon.classList.toggle("is-watched", newValue);
    checkIcon.innerHTML = newValue ? '<i data-lucide="circle-check-big"></i>' : "";
    el.setAttribute("aria-checked", String(newValue));
    if (typeof lucide !== "undefined") lucide.createIcons();

    try {
      await DB.updatePrivacySettings(App.session.user.id, {
        is_searchable: newValue,
        visibility: App.profile?.visibility || "followers",
      });
      App.profile = { ...(App.profile || {}), is_searchable: newValue };
      toast("Réglage mis à jour.", "success");
    } catch (err) {
      checkIcon.classList.toggle("is-watched", !newValue);
      checkIcon.innerHTML = !newValue ? '<i data-lucide="circle-check-big"></i>' : "";
      el.setAttribute("aria-checked", String(!newValue));
      if (typeof lucide !== "undefined") lucide.createIcons();
      toast(err.message, "error");
    }
  });

  qs("#privacy-visibility")?.addEventListener("change", async (e) => {
    const visibility = e.target.value;
    const previous = App.profile?.visibility || "followers";
    try {
      await DB.updatePrivacySettings(App.session.user.id, {
        is_searchable: App.profile?.is_searchable || false,
        visibility,
      });
      App.profile = { ...(App.profile || {}), visibility };
      toast("Réglage mis à jour.", "success");
    } catch (err) {
      e.target.value = previous;
      toast(err.message, "error");
    }
  });

  // Sur mobile, la topbar (et son bouton Déconnexion) est masquée.
  qs("#logout-profile-btn")?.addEventListener("click", async () => {
    const confirmed = await showConfirm(
      "Te déconnecter ? Il te faudra un nouveau code par e-mail pour revenir.",
      { confirmLabel: "Oui, me déconnecter", cancelLabel: "Annuler" }
    );
    if (confirmed) await logout();
  });

  qs("#delete-account-btn")?.addEventListener("click", async () => {
    const confirmed = await showConfirm(
      "Cette action supprimera définitivement toutes tes données (journal, bibliothèque, badges) ainsi que ton compte. C'est irréversible. Confirmer ?",
      { confirmLabel: "Oui, supprimer", cancelLabel: "Non" }
    );
    if (!confirmed) return;
    try {
      await DB.deleteAccount();
      // Le compte n'existe plus côté serveur, mais la session reste en
      // local tant qu'on ne se déconnecte pas explicitement — sans ça,
      // le reload rouvre l'app sur un compte fantôme (pas d'option de
      // déconnexion visible sur mobile/PWA pour s'en sortir).
      try {
        await DB.signOut();
      } catch {
        // Le compte n'existe déjà plus côté serveur : on ignore l'erreur,
        // seul compte le nettoyage de la session locale avant le reload.
      }
      toast("Compte supprimé.", "success");
      location.hash = "#/";
      location.reload();
    } catch (err) {
      toast(err.message, "error");
    }
  });

  qs("#export-data-btn")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    try {
      // Relecture en base, filtrée sur ton compte : l'export est complet et ne
      // contient que tes données (ni celles des personnes que tu suis).
      const userId = App.session.user.id;
      const [profile, library, diary, favorites, badges] = await Promise.all([
        DB.getMyProfile(userId),
        DB.getLibrary(userId),
        DB.getDiary(userId),
        DB.getFavorites(userId),
        DB.getEarnedBadges(userId),
      ]);
      await exportDiaryAsZip(diary, (msg) => (btn.textContent = msg), {
        profile,
        library,
        diary,
        favorites,
        badges,
      });
      toast("Données exportées avec succès.", "success");
    } catch (err) {
      toast(err.message, "error");
    } finally {
      btn.disabled = false;
      btn.textContent = "Exporter mes données";
    }
  });
}

function pendingRequestsHTML() {
  return App.pendingRequests?.length
    ? `<section class="stats-section-requests">
        <h2>Demandes reçues</h2>
        <div class="request-list">${App.pendingRequests.map(requestCard).join("")}</div>
      </section>`
    : "";
}

// ---------- ONBOARDING ----------
const ONBOARDING_STEPS = ["welcome", "email", "code", "username", "avatar", "import", "done"];
// Points de progression : uniquement les étapes "de fond" du parcours,
// pas les écrans d'accueil et de fin (comme des bookends sans dots).
const ONBOARDING_DOT_STEPS = ["email", "code", "username", "avatar", "import"];

const Onboarding = {
  step: "welcome",
  active: false, // true dès qu'une session existe mais que l'onboarding n'est pas terminé
  suspendAutoRender: false, // true pendant qu'on gère nous-mêmes la suite d'un verifyOtp()
  data: {}, // infos accumulées pendant le parcours (email, pseudo choisi, etc.)
};

function onboardingTemplate() {
  const showDots = ONBOARDING_DOT_STEPS.includes(Onboarding.step);
  return `
    <div class="auth-screen onboarding-screen">
      <div class="auth-card onboarding-card">
        ${showDots ? onboardingDotsHTML() : ""}
        <div id="onboarding-step-content">
          ${onboardingStepHTML(Onboarding.step)}
        </div>
      </div>
    </div>
  `;
}

function onboardingDotsHTML() {
  return `
    <div class="onboarding-progress-dots">
      ${ONBOARDING_DOT_STEPS.map(
        (s) => `<span class="d ${s === Onboarding.step ? "active" : ""}"></span>`
      ).join("")}
    </div>
  `;
}

function onboardingStepHTML(step) {
  switch (step) {
    case "welcome":
      return `
        <div class="auth-ticket"><img src="ttb-logo-ticketcorn-shadow.png"></div>
        <h1>Time To Binge</h1>
        <p class="auth-sub">Ton journal de séries et de films, un ticket à la fois.</p>
        <div class="onboarding-actions">
          <button id="onboarding-start-btn" class="btn btn--primary-log">Commencer</button>
        </div>
      `;
    case "email":
      return `
        <div class="auth-ticket"><img src="ttb-logo-ticketcorn-shadow.png"></div>
        <h2>Ton adresse email</h2>
        <p class="auth-sub">On t'envoie un code de vérification à 8 chiffres.</p>
        <form id="onboarding-email-form" class="auth-form">
          <input type="email" id="onboarding-email" placeholder="Email" required autofocus />
          <button type="submit" class="btn btn--primary-log">Recevoir le code</button>
        </form>
        <p id="onboarding-error" class="auth-error"></p>
        <div class="onboarding-actions">
          <button id="onboarding-back-btn" class="btn btn--ghost">Retour</button>
        </div>
      `;
    case "code":
      return `
        <h2>Le code reçu par email</h2>
        <p class="auth-sub">Vérifie tes mails, et entre les 8 chiffres reçus.</p>
        <form id="onboarding-code-form" class="auth-form">
          <div id="onboarding-otp" class="otp-input"></div>
          <button type="submit" class="btn btn--primary-log">Valider le code</button>
        </form>
        <p id="onboarding-error" class="auth-error"></p>
        <p id="onboarding-success" class="auth-success"></p>
        <div class="onboarding-actions">
          <button id="onboarding-back-btn" class="btn btn--ghost">Retour</button>
        </div>
      `;
    case "username":
      return `
        <h2>Choisis ton pseudo</h2>
        <p class="auth-sub">C'est comme ça que les autres te retrouveront sur Time To Binge.</p>
        <form id="onboarding-username-form" class="auth-form">
          <input type="text" id="onboarding-username" placeholder="Pseudo" required autofocus />
          <button type="submit" class="btn btn--primary-log">Valider</button>
        </form>
        <p id="onboarding-error" class="auth-error"></p>
      `;
    case "avatar":
      return `
        <h2>Choisis ta photo de profil</h2>
        <p class="auth-sub">Reprends le portrait d'un personnage de casting, comme ton avatar.</p>
        <div class="onboarding-actions">
          <button id="onboarding-avatar-btn" class="btn btn--primary-log">Choisir un avatar</button>
        </div>
        <button id="onboarding-avatar-skip-btn" class="onboarding-skip-btn">Passer</button>
      `;
    case "import":
      return `
        <h2>Importe ton historique</h2>
        <p class="import-hint">
          Depuis un export TV Time, séries et films séparément : au format JSON, ou au format CSV de ton export GDPR.<br />
          <br><em>(CSV : Décompresse le ZIP et choisis
          <code>tracking-prod-records-v2.csv</code> pour les séries et
          <code>tracking-prod-records.csv</code> pour les films).</em>
        </p>
        <div class="import-actions-onboarding">
          <button id="onboarding-import-shows-btn" class="btn btn--ghost">Importer mes séries</button>
          <button id="onboarding-import-movies-btn" class="btn btn--ghost">Importer mes films</button>
        </div>
        <input type="file" id="onboarding-import-shows-input" accept=".json,.csv" hidden />
        <input type="file" id="onboarding-import-movies-input" accept=".json,.csv" hidden />
        <div class="onboarding-actions">
          <button id="onboarding-later-btn" class="onboarding-skip-btn">Plus tard</button>
        </div>
      `;
    case "done":
      return `
        <div class="auth-ticket"><img src="ttb-logo-ticketcorn-shadow.png"></div>
        <h1>Prêt à binger ?</h1>
        <p class="auth-sub">Ta bibliothèque t'attend.</p>
        <div class="onboarding-actions">
          <button id="onboarding-finish-btn" class="btn btn--primary-log">C'est parti</button>
        </div>
      `;
  }
}

function goToOnboardingStep(step) {
  Onboarding.step = step;
  const root = qs("#root");
  root.innerHTML = onboardingTemplate();
  bindOnboardingEvents();
}

function bindOnboardingEvents() {
  qs("#onboarding-start-btn")?.addEventListener("click", () => goToOnboardingStep("email"));
  qs("#onboarding-next-btn")?.addEventListener("click", () => {
    const idx = ONBOARDING_STEPS.indexOf(Onboarding.step);
    goToOnboardingStep(ONBOARDING_STEPS[idx + 1]);
  });
  qs("#onboarding-back-btn")?.addEventListener("click", () => {
    const idx = ONBOARDING_STEPS.indexOf(Onboarding.step);
    goToOnboardingStep(ONBOARDING_STEPS[idx - 1]);
  });

  // ---- Étape email : envoi du code ----
  qs("#onboarding-email-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const errorEl = qs("#onboarding-error");
    errorEl.textContent = "";
    const btn = qs("#onboarding-email-form button");
    if (btn.disabled) return;
    btn.disabled = true;
    btn.textContent = "Envoi…";

    try {
      const email = qs("#onboarding-email").value.trim();
      await DB.sendOtp(email);
      Onboarding.data.email = email;
      goToOnboardingStep("code");
    } catch (err) {
      errorEl.textContent = err.message;
      btn.disabled = false;
      btn.textContent = "Recevoir le code";
    }
  });

  // ---- Étape avatar ----
  qs("#onboarding-avatar-btn")?.addEventListener("click", () => {
    openAvatarPicker(() => goToOnboardingStep("import"));
  });
  qs("#onboarding-avatar-skip-btn")?.addEventListener("click", () => goToOnboardingStep("import"));

  // ---- Étape finale ----
  qs("#onboarding-finish-btn")?.addEventListener("click", async () => {
    Onboarding.active = false;
    await App.renderShell();
  });

  // ---- Étape import ----
  qs("#onboarding-import-shows-btn")?.addEventListener("click", () =>
    qs("#onboarding-import-shows-input").click()
  );
  qs("#onboarding-import-movies-btn")?.addEventListener("click", () =>
    qs("#onboarding-import-movies-input").click()
  );
  qs("#onboarding-import-shows-input")?.addEventListener("change", (e) =>
    runImport(e, "shows", { refresh: false })
  );
  qs("#onboarding-import-movies-input")?.addEventListener("change", (e) =>
    runImport(e, "movies", { refresh: false })
  );
  qs("#onboarding-later-btn")?.addEventListener("click", () => goToOnboardingStep("done"));

  // ---- Étape pseudo ----
  qs("#onboarding-username-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const errorEl = qs("#onboarding-error");
    errorEl.textContent = "";
    const btn = qs("#onboarding-username-form button");
    if (btn.disabled) return;
    btn.disabled = true;
    btn.textContent = "Validation…";

    try {
      const username = qs("#onboarding-username").value.trim();
      await DB.updateUsername(username);
      App.session = await DB.getSession();
      goToOnboardingStep("avatar");
    } catch (err) {
      errorEl.textContent = err.message;
      btn.disabled = false;
      btn.textContent = "Valider";
    }
  });

  // ---- Étape code : vérification + détection nouveau compte / compte existant ----
  const codeForm = qs("#onboarding-code-form");
  if (codeForm) {
    const errorEl = qs("#onboarding-error");
    const successEl = qs("#onboarding-success");

    // Cases du code : saisie ET collage fonctionnent, validation auto aux 8 chiffres
    const otpControl = createOtpInput(qs("#onboarding-otp"), {
      length: 8,
      mode: "numeric",
      onComplete: () => codeForm.requestSubmit(),
    });
    otpControl.focus();

    codeForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      errorEl.textContent = "";
      const btn = qs("#onboarding-code-form button");
      if (btn.disabled) return;
      btn.disabled = true;
      btn.textContent = "Vérification…";

      // Posé AVANT verifyOtp() : Supabase déclenche l'événement SIGNED_IN
      // (et donc renderShell() via onAuthChange) pendant l'appel, pas après.
      // Si le flag n'est pas déjà à true à ce moment-là, renderShell() bascule
      // direct sur l'app et court-circuite le reste de l'onboarding.
      Onboarding.active = true;
      // Empêche tout renderShell() automatique tant qu'on n'a pas nous-mêmes
      // décidé (et affiché) la suite — voir le garde-fou dans onAuthChange.
      Onboarding.suspendAutoRender = true;

      try {
        const { user } = await DB.verifyOtp(Onboarding.data.email, otpControl.value.trim());

        // Aucune ligne dans `profiles` = onboarding jamais terminé (compte
        // tout juste créé, ou créé puis abandonné en route) : on continue.
        // Une ligne existe déjà = compte pleinement configuré : connexion
        // classique, direct dans l'app.
        const existingProfile = await DB.getMyProfile(user.id);

        Onboarding.suspendAutoRender = false;
        if (!existingProfile) {
          goToOnboardingStep("username");
        } else {
          Onboarding.active = false;
          successEl.textContent = "Connexion réussie !";
          await App.renderShell();
        }
      } catch (err) {
        Onboarding.suspendAutoRender = false;
        Onboarding.active = false;
        errorEl.textContent = err.message;
        btn.disabled = false;
        btn.textContent = "Valider le code";
        const wrap = qs("#onboarding-otp");
        wrap.classList.add("otp-input--shake");
        setTimeout(() => wrap.classList.remove("otp-input--shake"), 350);
        otpControl.clear();
      }
    });
  }
}

// ---------- SEARCH ----------
// Conserve la dernière recherche "Films & séries" en mémoire, pour éviter
// de tout réafficher à vide (et de refaire l'appel TMDB) quand on revient
// sur #/search après avoir consulté une fiche.
const SearchState = { query: "", html: "" };

function searchTemplate() {
  return `
    <div class="search-view">
      <div class="picker-tabs search-tabs">
        <button class="picker-tab search-tab--active" data-tab="content">Films &amp; séries</button>
        <button class="picker-tab" data-tab="users">Utilisateurs</button>
      </div>
      <div class="search-input-wrap">
        <input type="search" id="search-input" class="search-input" placeholder="Cherche une série ou un film…" autofocus />
        <button type="button" class="search-clear-btn" aria-label="Effacer la recherche"><i data-lucide="x"></i></button>
      </div>
      <div id="search-results" class="grid"></div>
    </div>
  `;
}

function bindSearchEvents() {
  const input = qs("#search-input");
  const results = qs("#search-results");
  const tabs = qsa(".search-tabs .picker-tab");
  let activeTab = "content";
  let myFollowing = {}; // { followedId: status } — chargé une fois, mis à jour localement ensuite

  // Restaure la recherche précédente (retour depuis une fiche) ; sinon,
  // si le champ est vide, propose les recherches récentes.
  if (SearchState.query) {
    input.value = SearchState.query;
    results.innerHTML = SearchState.html;
  } else {
    results.innerHTML = recentSearchChipsHTML();
  }

  function setTab(tab) {
    activeTab = tab;
    tabs.forEach((t) => t.classList.toggle("search-tab--active", t.dataset.tab === tab));
    input.placeholder = tab === "users" ? "Cherche un pseudo…" : "Cherche une série ou un film…";
    results.innerHTML = tab === "content" ? recentSearchChipsHTML() : "";
    input.value = "";
    input.focus();
  }

  tabs.forEach((t) => t.addEventListener("click", () => setTab(t.dataset.tab)));
  initSearchClear(qs(".search-input-wrap"));
  if (typeof lucide !== "undefined") lucide.createIcons();

  async function runContentSearch(q) {
    try {
      const items = await TMDB.searchMulti(q);
      results.innerHTML = items.map(posterCard).join("") || emptyState("Aucun résultat.");
      if (typeof lucide !== "undefined") lucide.createIcons();
    } catch {
      results.innerHTML = emptyState("Erreur TMDB — vérifie ta clé API dans js/config.js.");
    }
    SearchState.query = q;
    SearchState.html = results.innerHTML;
  }

  input.addEventListener(
    "input",
    debounce(async () => {
      const q = input.value.trim();
      if (q.length < 2) {
        if (activeTab === "content") {
          results.innerHTML = recentSearchChipsHTML();
          SearchState.query = SearchState.html = "";
        } else {
          results.innerHTML = "";
        }
        return;
      }

      if (activeTab === "content") {
        await runContentSearch(q);
        return;
      }

      try {
        if (!Object.keys(myFollowing).length) {
          const following = await DB.getMyFollowing(App.session.user.id);
          following.forEach((f) => (myFollowing[f.followed_id] = f.status));
        }
        const users = await DB.searchUsers(q, App.session.user.id);
        results.innerHTML =
          users.map((u) => userResultCard(u, myFollowing[u.id])).join("") ||
          emptyState("Aucun utilisateur trouvé.");
      } catch {
        results.innerHTML = emptyState("Erreur lors de la recherche.");
      }
    }, 400)
  );

  results.addEventListener("click", async (e) => {
    const chip = e.target.closest(".recent-search-chip");
    if (chip) {
      input.value = chip.dataset.query;
      await runContentSearch(chip.dataset.query);
      return;
    }

    const card = e.target.closest(".poster-card");
    if (card) {
      addRecentSearch(input.value);
      location.hash = `#/show/${card.dataset.type}-${card.dataset.id}`;
      return;
    }

    const followBtn = e.target.closest(".user-follow-btn");
    if (followBtn && !followBtn.disabled) {
      const targetId = followBtn.dataset.userId;
      followBtn.disabled = true;
      followBtn.textContent = "Envoi…";
      try {
        await DB.sendFollowRequest(App.session.user.id, targetId);
        myFollowing[targetId] = "pending";
        followBtn.textContent = "Demande envoyée";
      } catch (err) {
        followBtn.disabled = false;
        followBtn.textContent = "Suivre";
        toast(err.message, "error");
      }
      return;
    }

    const userCard = e.target.closest(".user-result-card[data-user-id]");
    if (userCard) location.hash = `#/u/${userCard.dataset.userId}`;
  });
}

function socialTemplate() {
  return `
    <div class="stats-view social-view">
      <a href="#/stats" class="settings-back">← Retour au profil</a>
      <h1>Abonnements &amp; abonnés</h1>
      <div class="picker-tabs social-tabs">
        <div class="tab-pill"></div>
        <button class="picker-tab search-tab--active" data-tab="following">Abonnements</button>
        <button class="picker-tab" data-tab="followers">Abonnés</button>
      </div>
      <div id="social-list"></div>
    </div>
  `;
}

function followerCard(f) {
  const p = f.profile;
  const username = p?.username || "Utilisateur inconnu";
  const avatarUrl = safeImageUrl(p?.avatar_url || (p?.avatar_path ? TMDB.posterUrl(p.avatar_path, "w185") : null));
  return `
    <div class="user-result-card" data-user-id="${f.follower_id}">
      <div class="user-result-avatar" style="${avatarUrl ? `background-image:url('${avatarUrl}')` : ""}">
        ${avatarUrl ? "" : `<span class="profile-avatar-fallback">${escapeHtml(username[0]?.toUpperCase() || "?")}</span>`}
      </div>
      <span class="user-result-name">${escapeHtml(username)}</span>
      ${removeRelationButton(f.follower_id, username)}
    </div>
  `;
}

function removeRelationButton(userId, username) {
  return `<button class="btn btn--small remove-relation-btn" data-user-id="${userId}" data-username="${escapeHtml(username)}"><i data-lucide="user-minus"></i>Retirer</button>`;
}

// Confirmation puis suppression de la relation dans les deux sens, sans
// prévenir l'autre personne. Renvoie false si l'utilisateur annule.
async function removeRelationWith(userId, username) {
  const confirmed = await showConfirm(
    `Retirer ${username} ?\nVous n'aurez plus accès à la bibliothèque l'un de l'autre.`,
    {
      confirmLabel: "Oui, retirer",
      cancelLabel: "Annuler",
      hint: "Aucune notification n'est envoyée. Pour vous suivre à nouveau, l'un de vous devra renvoyer une demande.",
    }
  );
  if (!confirmed) return false;
  await DB.removeRelation(App.session.user.id, userId);
  App.following = await DB.getMyFollowingList(App.session.user.id);
  toast(`Relation avec ${username} retirée.`, "success");
  return true;
}

function bindSocialEvents() {
  const list = qs("#social-list");
  const tabs = qsa(".social-tabs .picker-tab");
  let activeTab = "following";

  async function render() {
    list.innerHTML = skeletonRowsHTML(6, false);
    try {
      if (activeTab === "following") {
        App.following = await DB.getMyFollowingList(App.session.user.id);
        revealContent(
          list,
          App.following.length
            ? App.following.map(followingCard).join("")
            : emptyState("Tu ne suis personne pour l'instant.")
        );
      } else {
        const followers = await DB.getMyFollowers(App.session.user.id);
        revealContent(
          list,
          followers.length
            ? followers.map(followerCard).join("")
            : emptyState("Personne ne te suit pour l'instant.")
        );
      }
      if (typeof lucide !== "undefined") lucide.createIcons();
    } catch {
      list.innerHTML = emptyState("Erreur lors du chargement.");
    }
  }

  tabs.forEach((t) =>
    t.addEventListener("click", () => {
      activeTab = t.dataset.tab;
      tabs.forEach((x) => x.classList.toggle("search-tab--active", x === t));
      render();
    })
  );

  list.addEventListener("click", async (e) => {
    const removeBtn = e.target.closest(".remove-relation-btn");
    if (removeBtn) {
      removeBtn.disabled = true;
      try {
        if (await removeRelationWith(removeBtn.dataset.userId, removeBtn.dataset.username)) render();
        else removeBtn.disabled = false;
      } catch (err) {
        removeBtn.disabled = false;
        toast(err.message, "error");
      }
      return;
    }
    // Demande envoyée, pas encore acceptée : rien à couper, on l'annule simplement.
    const unfollowBtn = e.target.closest(".unfollow-btn");
    if (unfollowBtn) {
      unfollowBtn.disabled = true;
      try {
        await DB.unfollow(unfollowBtn.dataset.followId);
        toast("Demande annulée.", "success");
        render();
      } catch (err) {
        unfollowBtn.disabled = false;
        toast(err.message, "error");
      }
      return;
    }
    const card = e.target.closest(".user-result-card[data-user-id]");
    if (card) location.hash = `#/u/${card.dataset.userId}`;
  });

  render();
}

// Lookup rapide contre App.favorites (petite liste, pas besoin d'index dédié
// pour l'instant — comme le reste du code, ex. movieWatchCount).
function isFavoriteItem(tmdbId, mediaType) {
  return App.favorites.some((f) => String(f.tmdb_id) === String(tmdbId) && f.media_type === mediaType);
}

function posterCard(item) {
  const title = resolveDisplayTitle(item.title || item.name, item.original_title || item.original_name, item.original_language);
  const date = item.release_date || item.first_air_date || "";
  return `
    <div class="poster-card" data-id="${item.id}" data-type="${item.media_type}">
      <img src="${TMDB.posterUrl(item.poster_path)}" alt="${escapeHtml(title)}" loading="lazy" />
      ${isFavoriteItem(item.id, item.media_type) ? `<span class="poster-card-favorite" aria-hidden="true"><i data-lucide="heart"></i></span>` : ""}
      <div class="poster-card-info">
        <span class="poster-card-title">${escapeHtml(title)}</span>
        <span class="poster-card-year">${date ? date.slice(0, 4) : ""}</span>
      </div>
    </div>
  `;
}

const TV_STATUS_LABELS = {
  "Returning Series": "En cours de diffusion",
  "Ended": "Terminée",
  "Canceled": "Annulée",
  "In Production": "En production",
  "Planned": "Prévue",
  "Pilot": "Pilote",
};

function similarStripHTML(items, type) {
  if (!items.length) return "";
  return `
    <div class="similar-strip">
      <h2 class="similar-title">Tu aimeras peut-être :</h2>
      <div class="similar-scroll">
        ${items.slice(0, 12).map((r) => posterCard({ ...r, media_type: type })).join("")}
      </div>
    </div>`;
}

function watchProvidersHTML(providers) {
  const flatrate = providers?.flatrate || [];
  if (!flatrate.length) return "";
  return `
    <div class="watch-providers">
      <h2 class="watch-providers-title">Disponible sur</h2>
      <div class="watch-providers-list">
        ${flatrate.map((p) => `<img src="${TMDB.posterUrl(p.logo_path, "w154")}" alt="${escapeHtml(p.provider_name)}" title="${escapeHtml(p.provider_name)}" class="watch-provider-logo" />`).join("")}
      </div>
      <span class="watch-providers-attribution">Données JustWatch, via TMDB</span>
    </div>`;
}

function friendsActivityHTML(activity) {
  if (!activity.length) return "";
  return `
    <div class="friends-activity">
      <h2 class="friends-activity-title">Vu par tes abonnements</h2>
      <div class="friends-activity-list">
        ${activity
          .map((a) => {
            const p = a.profile;
            const username = p?.username || "Utilisateur";
            const avatarUrl = safeImageUrl(p?.avatar_url || (p?.avatar_path ? TMDB.posterUrl(p.avatar_path, "w185") : null));
            const friendRatingRaw = a.series_rating ?? a.avg_rating;
            const starsLabel = friendRatingRaw != null ? "★".repeat(Math.round(friendRatingRaw / 2)) : "";
            return `
              <a href="#/u/${p?.id}" class="friend-activity-card">
                <div class="user-result-avatar-activity" style="${avatarUrl ? `background-image:url('${avatarUrl}')` : ""}">
                  ${avatarUrl ? "" : `<span class="profile-avatar-fallback">${escapeHtml(username[0]?.toUpperCase() || "?")}</span>`}
                </div>
                <span class="friend-activity-name">${escapeHtml(username)}</span>
                ${starsLabel ? `<span class="friend-activity-stars">${starsLabel}</span>` : ""}
                ${a.last_note ? `<p class="friend-activity-note">${escapeHtml(a.last_note)}</p>` : ""}
              </a>`;
          })
          .join("")}
      </div>
    </div>`;
}

// Affiche le commentaire personnel déjà enregistré comme un commentaire "posté"
// (avatar + pseudo + texte), avec des icônes pour l'éditer ou le supprimer.
function myNoteCardHTML(text) {
  const meta = App.session.user.user_metadata || {};
  const username = meta.username || App.session.user.email?.split("@")[0] || "Toi";
  const avatarUrl = safeImageUrl(meta.avatar_url || (meta.avatar_path ? TMDB.posterUrl(meta.avatar_path, "w185") : null));
  return `
    <div class="note-posted" id="note-posted-view">
      <div class="note-posted-avatar" style="${avatarUrl ? `background-image:url('${avatarUrl}')` : ""}">
        ${avatarUrl ? "" : `<span class="profile-avatar-fallback">${escapeHtml(username[0]?.toUpperCase() || "?")}</span>`}
      </div>
      <div class="note-posted-body">
        <span class="note-posted-name">${escapeHtml(username)}</span>
        <p class="note-posted-text">${escapeHtml(text)}</p>
      </div>
      <div class="note-posted-actions">
        <button type="button" id="note-edit-btn" class="note-posted-edit-btn" title="Modifier le commentaire"><i data-lucide="pencil"></i></button>
        <button type="button" id="note-delete-btn" class="note-posted-delete-btn" title="Supprimer le commentaire"><i data-lucide="x"></i></button>
      </div>
    </div>`;
}

function seriesNotesHTML(tvId) {
  const notedEpisodes = App.diary
    .filter((e) => e.media_type === "tv" && String(e.tmdb_id) === String(tvId) && e.note)
    .sort((a, b) => (a.season - b.season) || (a.episode - b.episode));
  if (!notedEpisodes.length) return "";
  return `
    <div class="series-notes">
      <h2 class="series-notes-title">Tes commentaires</h2>
      <div class="series-notes-list">
        ${notedEpisodes
          .map(
            (e) => `
          <a href="#/episode/${tvId}-${e.season}-${e.episode}" class="series-note-item">
            <span class="series-note-episode">S${e.season}E${e.episode}</span>
            <p class="series-note-text">${escapeHtml(e.note)}</p>
          </a>`
          )
          .join("")}
      </div>
    </div>`;
}

function userResultCard(profile, status) {
  const avatarUrl = safeImageUrl(profile.avatar_url || (profile.avatar_path ? TMDB.posterUrl(profile.avatar_path, "w185") : null));
  const label = status === "accepted" ? "Abonné" : status === "pending" ? "Demande envoyée" : "Suivre";
  return `
    <div class="user-result-card" data-user-id="${profile.id}">
      <div class="user-result-avatar" style="${avatarUrl ? `background-image:url('${avatarUrl}')` : ""}">
        ${avatarUrl ? "" : `<span class="profile-avatar-fallback">${escapeHtml(profile.username[0]?.toUpperCase() || "?")}</span>`}
      </div>
      <span class="user-result-name">${escapeHtml(profile.username)}</span>
      <button class="btn btn--ghost user-follow-btn" data-user-id="${profile.id}" ${status ? "disabled" : ""}>${label}</button>
    </div>
  `;
}

function requestCard(req) {
  const p = req.profile;
  const username = p?.username || "Utilisateur inconnu";
  const avatarUrl = safeImageUrl(p?.avatar_url || (p?.avatar_path ? TMDB.posterUrl(p.avatar_path, "w185") : null));
  return `
    <div class="user-result-card" data-user-id="${req.follower_id}">
      <div class="user-result-avatar" style="${avatarUrl ? `background-image:url('${avatarUrl}')` : ""}">
        ${avatarUrl ? "" : `<span class="profile-avatar-fallback">${escapeHtml(username[0]?.toUpperCase() || "?")}</span>`}
      </div>
      <span class="user-result-name">${escapeHtml(username)}</span>
      <div class="request-actions">
        <button class="btn btn--accent request-accept-btn" data-request-id="${req.id}">Accepter</button>
        <button class="btn btn--ghost request-refuse-btn" data-request-id="${req.id}">Refuser</button>
      </div>
    </div>
  `;
}

function followingCard(f) {
  const p = f.profile;
  const username = p?.username || "Utilisateur inconnu";
  const avatarUrl = safeImageUrl(p?.avatar_url || (p?.avatar_path ? TMDB.posterUrl(p.avatar_path, "w185") : null));
  const statusLabel = f.status === "pending" ? " · en attente" : "";
  return `
    <div class="user-result-card" data-user-id="${f.followed_id}">
      <div class="user-result-avatar" style="${avatarUrl ? `background-image:url('${avatarUrl}')` : ""}">
        ${avatarUrl ? "" : `<span class="profile-avatar-fallback">${escapeHtml(username[0]?.toUpperCase() || "?")}</span>`}
      </div>
      <span class="user-result-name">${escapeHtml(username)}${statusLabel}</span>
      ${
        f.status === "pending"
          ? `<button class="btn btn--small unfollow-btn" data-follow-id="${f.id}">Annuler la demande</button>`
          : removeRelationButton(f.followed_id, username)
      }
    </div>
  `;
}

function emptyState(msg) {
  return `<p class="empty-state">${escapeHtml(msg)}</p>`;
}

// Mémorise la dernière saison consultée par série, pour ne pas revenir
// à la saison 1 après chaque coche.
const lastViewedSeason = {};

// ---------- SHOW DETAIL ----------
async function renderShowDetail(param, gen) {
  const [type, id] = param.split("-");
  const view = qs("#view");
  view.innerHTML = skeletonDetailHTML();
  try {
    // Le fetch principal (data) est lancé en parallèle avec les appels qui
    // n'en dépendent pas (recommandations, providers, activité amis), au
    // lieu d'attendre son résultat avant de les démarrer : ça évite un
    // aller-retour réseau séquentiel inutile sur la fiche film/série.
    const dataPromise = type === "movie" ? TMDB.getMovie(id) : TMDB.getTv(id);
    const friendIds = App.following.filter((f) => f.status === "accepted").map((f) => f.followed_id);
    const [data, recommendations, watchProviders, friendsActivity, rawCast] = await Promise.all([
      dataPromise,
      TMDB.getRecommendations(type, id).catch(() => []),
      TMDB.getWatchProviders(type, id).catch(() => null),
      friendIds.length ? DB.getFriendsActivityForWork(friendIds, Number(id), type).catch(() => []) : Promise.resolve([]),
      type === "tv" ? TMDB.getAggregateCredits(id).then((r) => r.cast || []) : dataPromise.then((d) => d.credits?.cast || []),
    ]);
    const originalTitle = data.original_title || data.original_name;
    const title = resolveDisplayTitle(data.title || data.name, originalTitle, data.original_language);
    const genreNames = (data.genres || []).map((g) => g.name);
    const genreIds = (data.genres || []).map((g) => String(g.id));
    const inLibrary = App.library.find(
      (l) => String(l.tmdb_id) === String(id) && l.media_type === type
    );
    const cast = (await getCastForDisplay(type === "movie" ? "movie" : "series", id, originalTitle || title, rawCast)).slice(0, 12);
    const castHTML = cast.length
      ? `
      <div class="cast-strip">
        <h2 class="cast-title">Casting</h2>
        <div class="cast-scroll">
          ${cast
            .map(
              (actor) => `
            <div class="cast-card${actor.tmdbPersonId ? " cast-card--linked" : ""}"${actor.tmdbPersonId ? ` data-person-id="${actor.tmdbPersonId}"` : ""}>
              <img src="${actor.image}" alt="${escapeHtml(actor.name)}" loading="lazy" />
              <span class="cast-name">${escapeHtml(actor.role)}</span>
              <span class="cast-character">${escapeHtml(actor.name)}</span>
            </div>`
            )
            .join("")}
        </div>
      </div>`
      : "";


    // Films : bouton de log qui devient "revoir" une fois déjà vu, + badge ×N
    // Ces trois fonctions génèrent le HTML à partir de l'état courant : elles
    // sont réutilisées au premier rendu ET pour patcher localement l'affichage
    // après une action, sans re-fetch TMDB ni redessiner toute la page.
    function watchInfoMarkup(watchCount) {
      return watchCount > 0
        ? `<span class="movie-watch-info"><i data-lucide="circle-check"></i>Vu${watchCount > 1 ? ` ${watchCount} fois` : ""}</span>`
        : "";
    }

    function mediaActionsMarkup(watchCount) {
      return watchCount > 0
        ? `
        <button id="media-rewatch-btn" class="btn btn--accent">
          Rewatch <i data-lucide="refresh-cw"></i>
        </button>
        <button id="media-undo-btn" class="btn btn--ghost">
        Annuler un visionnage <i data-lucide="refresh-cw-off"></i>
        </button>`
        : `<button id="quick-log-btn" class="btn btn--accent">Marquer comme vu</button>`;
    }

    function ratingBlockMarkup(userRating, canRate) {
      return `
      <div class="rating-widget-block" id="rating-widget-block">
        <h2 class="rating-title">Ta note</h2>
        <div class="rating-widget ${canRate ? "" : "rating-widget--disabled"}" id="rating-widget">
          ${[1, 2, 3, 4, 5]
            .map(
              (n) =>
                `<button class="rating-star ${n <= userRating ? "rating-star--filled" : ""}" data-value="${n}" ${canRate ? "" : "disabled"} title="${n} étoile${n > 1 ? "s" : ""}"><span class="rating-star-glyph">${n <= userRating ? "★" : "☆"}</span></button>`
            )
            .join("")}
        </div>
        ${!canRate ? `<p class="rating-hint">Marque ${type === "movie" ? "le film" : "la série"} comme vu${type === "movie" ? "" : "e"} pour pouvoir ${type === "movie" ? "le" : "la"} noter.</p>` : ""}
      </div>`;
    }

    function noteBlockMarkup(inLib, canRate) {
      if (type !== "movie") return "";
      const hasNote = canRate && !!inLib?.last_note;
      return `
      <div class="note-widget-block" id="note-widget-block">
        <h2 class="rating-title">Ton commentaire :</h2>
        ${hasNote ? myNoteCardHTML(inLib.last_note) : ""}
        <div class="note-edit-view" id="note-edit-view" ${hasNote ? "hidden" : ""}>
          <textarea id="work-note" class="note-textarea" placeholder="Ce que tu en as pensé, une scène marquante, une réplique qui t'est restée..." ${canRate ? "" : "disabled"}>${escapeHtml(inLib?.last_note || "")}</textarea>
          <div class="note-edit-actions">
            <button id="save-note-btn" class="btn btn--ghost" ${canRate ? "" : "disabled"}>Enregistrer</button>
            ${hasNote ? `<button type="button" id="cancel-note-btn" class="btn btn--ghost">Annuler</button>` : ""}
          </div>
        </div>
      </div>`;
    }

    function progressBlockMarkup(inLib, seasonInfo) {
      if (type !== "tv" || !inLib || !seasonInfo || !seasonInfo.total) return "";
      const { season, watched, total } = seasonInfo;
      const pct = Math.round((Math.min(watched, total) / total) * 100);
      const statusLabel =
        inLib.status === "completed" ? "Terminée" : inLib.status === "dropped" ? "Abandonnée" : `En cours • Saison ${season}`;
      return `<div class="show-progress">
             <div class="progress-header">
               <span class="progress-status">${statusLabel}</span>
               <span class="progress-count">${Math.min(watched, total)}/${total} épisodes</span>
             </div>
             <div class="progress-bar"><div class="progress-bar-fill" style="width:${pct}%"></div></div>
           </div>`;
    }

    function statusControlMarkup(inLib) {
      if (!inLib) {
        return `<button type="button" id="status-add-btn" class="btn btn--accent">+ Ajouter à ma bibliothèque</button>`;
      }
      // Film déjà vu : le statut "Terminé" est déjà visible via le badge
      // Vu/Rewatch (mediaActionsMarkup) — pas de pilule à répéter, juste
      // la possibilité de retirer le film de la bibliothèque.
      if (type === "movie" && inLib.status === "completed") {
        return `<button type="button" id="status-remove-btn" class="status-remove-btn" title="Retirer de ma bibliothèque"><i data-lucide="trash-2"></i></button>`;
      }
      // Film pas encore vu : seul "À voir" a un sens comme choix manuel —
      // pas d'équivalent "En cours"/"Abandonné" pour un visionnage en une fois.
      const options =
        type === "movie"
          ? [["watchlist", "À voir"]]
          : [
              ["watchlist", "À voir"],
              ["watching", "En cours"],
              ["completed", "Terminé"],
              ["dropped", "Abandonné"],
            ];
      return `
        <div class="status-group" id="status-group">
          ${options
            .map(
              ([value, label]) =>
                `<button type="button" class="status-pill ${inLib.status === value ? "status-pill--active" : ""}" data-status="${value}">${label}</button>`
            )
            .join("")}
        </div>
        <button type="button" id="status-remove-btn" class="status-remove-btn" title="Retirer de ma bibliothèque"><i data-lucide="trash-2"></i></button>`;
    }

    // Construit toute la zone d'actions (statut + info/actions film) en un
    // seul bloc plutôt que 3 zones patchées indépendamment : la structure
    // elle-même change selon l'état (film pas vu : pilule+retirer sur une
    // ligne, bouton en dessous ; film vu : badge+retirer+rewatch sur une
    // seule ligne centrée ; série : juste les pilules), donc un patch séparé
    // par zone ne suffit pas à reconstruire la bonne disposition.
    function actionsRowMarkup(inLib, watchCount) {
      const statusHTML = `<div id="status-control-wrap">${statusControlMarkup(inLib)}</div>`;
      if (type !== "movie") {
        return `<div class="show-detail-actions-row">${statusHTML}</div>`;
      }
      const watchInfoHTML = `<span id="movie-watch-info-wrap">${watchInfoMarkup(watchCount)}</span>`;
      const actionsHTML = `<span id="movie-actions">${mediaActionsMarkup(watchCount)}</span>`;
      if (watchCount > 0) {
        // Vu : badge, bouton retirer, rewatch/annuler — une seule ligne centrée.
        return `<div class="show-detail-actions-row show-detail-actions-row--center">${watchInfoHTML}${statusHTML}${actionsHTML}</div>`;
      }
      // Pas encore vu : pilule + retirer sur une ligne, "Marquer comme vu" en dessous.
      return `<div class="show-detail-actions-row">${statusHTML}</div><div class="show-detail-actions-row">${watchInfoHTML}${actionsHTML}</div>`;
    }

    const movieWatchCount = type === "movie" ? App.diary.filter((e) => String(e.tmdb_id) === String(id) && e.media_type === "movie").length : 0;
    const workRatingRaw = type === "tv" ? inLibrary?.series_rating : inLibrary?.avg_rating;
    const userRating = workRatingRaw != null ? Math.round(workRatingRaw / 2) : 0;
    const canRate = type === "movie" ? movieWatchCount > 0 : (inLibrary?.watched_episodes || 0) > 0;
    // Favori : lu en mémoire (App.favorites, chargé par loadData et synchronisé au clic)
    const isFavorite = inLibrary ? isFavoriteItem(inLibrary.tmdb_id, inLibrary.media_type) : false;

    // Saison "courante" : la plus avancée où l'utilisateur a déjà vu des
    // épisodes. Calculée ici (avant le rendu) et réutilisée plus bas pour
    // ouvrir le même onglet dans la liste d'épisodes — une seule source de
    // vérité pour les deux, là où il y avait deux calculs identiques.
    let initialSeason = 1;
    let seasonProgress = null;
    if (type === "tv") {
      // Rewatch intégral en cours : on veut reprendre là où en est CE
      // rewatch, pas la saison finale atteinte lors du tout premier
      // visionnage — donc on ne regarde que les épisodes revus depuis le
      // lancement du rewatch (rewatch_started_at).
      const rewatchStartedAt = inLibrary?.rewatch_started_at || null;
      const seasonsSource = App.diary.filter(
        (e) => String(e.tmdb_id) === String(id) && e.media_type === "tv"
      );
      const relevantEntries = rewatchStartedAt
        ? seasonsSource.filter((e) => e.created_at && e.created_at >= rewatchStartedAt)
        : seasonsSource;
      const watchedSeasons = relevantEntries.map((e) => e.season || 1);
      const progressSeason = watchedSeasons.length
        ? Math.min(Math.max(...watchedSeasons), data.number_of_seasons || 1)
        : 1;
      initialSeason = lastViewedSeason[id] || progressSeason;
      try {
        const seasonData = await TMDB.getSeason(id, initialSeason);
        const watchedInSeason = new Set(
          App.diary
            .filter((e) => String(e.tmdb_id) === String(id) && e.media_type === "tv" && e.season === initialSeason)
            .map((e) => e.episode)
        ).size;
        seasonProgress = { season: initialSeason, watched: watchedInSeason, total: (seasonData.episodes || []).length };
      } catch (seasonErr) {
        console.warn("Erreur lors du calcul de la progression de saison (non bloquante):", seasonErr);
      }
    }

    // Une navigation plus récente a eu lieu pendant ces appels TMDB : on
    // n'écrase pas un rendu plus à jour avec ce résultat devenu obsolète.
    if (gen !== App._renderGen) return;

    // Ligne meta condensée : note · année · genres · durée (film) ou nb de
    // saisons (série). Le détail (date complète, statut TV, prochain
    // épisode) n'est pas perdu : il redescend dans sublineParts, en
    // second plan sous la ligne principale.
    const metaBits = [];
    if (data.vote_average > 0) metaBits.push(`<span class="show-detail-rating"><i data-lucide="star"></i>${data.vote_average.toFixed(1)}</span>`);
    const metaYear = ((type === "movie" ? data.release_date : data.first_air_date) || "").slice(0, 4);
    if (metaYear) metaBits.push(metaYear);
    if (genreNames.length) metaBits.push(genreNames.slice(0, 2).join(", "));
    if (type === "movie" && formatRuntime(data.runtime)) metaBits.push(formatRuntime(data.runtime));
    if (type === "tv" && data.number_of_seasons) metaBits.push(`${data.number_of_seasons} saison${data.number_of_seasons > 1 ? "s" : ""}`);
    const metaLine = metaBits.join(" · ");

    const sublineParts = [];
    if (type === "movie" && data.release_date) sublineParts.push(`Sorti le ${formatDate(data.release_date)}`);
    if (type === "tv") {
      sublineParts.push(`<span class="status-badge">${TV_STATUS_LABELS[data.status] || data.status}</span>`);
      const hasUpcomingLogged =
        data.next_episode_to_air &&
        App.diary.some(
          (e) =>
            String(e.tmdb_id) === String(id) &&
            e.media_type === "tv" &&
            e.season === data.next_episode_to_air.season_number &&
            e.episode === data.next_episode_to_air.episode_number
        );
      if (data.next_episode_to_air && !hasUpcomingLogged) {
        sublineParts.push(`Prochain épisode le ${formatDate(data.next_episode_to_air.air_date)}`);
      }
    }

    view.innerHTML = `
      <div class="show-detail" style="--backdrop:url('${TMDB.backdropUrl(data.backdrop_path)}')">
        <div class="show-detail-overlay">
        <button id="favorite-btn" class="btn btn--ghost favorite-btn${isFavorite ? " is-favorite" : ""}">
          <i data-lucide="heart"></i>
          </button>
          <img class="show-detail-poster" src="${TMDB.posterUrl(data.poster_path)}" alt="" fetchpriority="high" />
          <div class="show-detail-info">
            <h1>${escapeHtml(title)}</h1>
            ${originalTitle && originalTitle !== title ? `<p class="show-detail-original-title">${escapeHtml(originalTitle)}</p>` : ""}
            ${type === "movie" && data.tagline ? `<p class="show-detail-tagline">${escapeHtml(data.tagline)}</p>` : ""}
            <p class="show-detail-meta">${metaLine}</p>
            ${sublineParts.length ? `<p class="show-detail-subline">${sublineParts.join("<br>")}</p>` : ""}
            <div class="overview-wrapper">
             <p class="show-detail-overview">${escapeHtml(data.overview || "Pas de synopsis disponible.")}</p>
              <button class="overview-toggle" hidden>Afficher plus</button>
             </div>
            <div id="show-progress-wrap">${progressBlockMarkup(inLibrary, seasonProgress)}</div>
            <div class="show-detail-actions" id="show-detail-actions">${actionsRowMarkup(inLibrary, movieWatchCount)}</div>
          </div>
        </div>
       ${type === "tv" ? `<div id="seasons-container"></div>` : ""}${ratingBlockMarkup(userRating, canRate)}${noteBlockMarkup(inLibrary, canRate)}${type === "tv" ? seriesNotesHTML(id) : ""}${friendsActivityHTML(friendsActivity)}${watchProvidersHTML(watchProviders)}${castHTML}${similarStripHTML(recommendations, type)}
      </div>
    `;
if (typeof lucide !== "undefined") lucide.createIcons();

    qs(".similar-scroll")?.addEventListener("click", (e) => {
      const card = e.target.closest(".poster-card");
      if (card) location.hash = `#/show/${card.dataset.type}-${card.dataset.id}`;
    });

    const overview = qs(".show-detail-overview");
    const overviewWrapper = qs(".overview-wrapper");
    const overviewToggle = qs(".overview-toggle");

    if (overview && overviewWrapper && overviewToggle) {
      requestAnimationFrame(() => {
        if (overview.scrollHeight > overview.clientHeight) {
          overviewWrapper.classList.add("is-truncated");
          overviewToggle.hidden = false;
        }
      });

      overviewToggle.addEventListener("click", () => {
        const expanded = overview.classList.toggle("expanded");

        overviewWrapper.classList.toggle("is-truncated", !expanded);
        overviewToggle.textContent = expanded ? "Réduire" : "Afficher plus";
      });
    }

    // Repatche localement la zone d'actions (progression, bouton film,
    // notation, commentaire) à partir de App.diary/App.library à jour,
    // sans re-fetch TMDB ni redessiner le reste de la fiche.
    function refreshShowDetailUI() {
      const inLibNow = App.library.find((l) => String(l.tmdb_id) === String(id) && l.media_type === type);
      const watchCountNow = type === "movie" ? App.diary.filter((e) => String(e.tmdb_id) === String(id) && e.media_type === "movie").length : 0;
      const canRateNow = type === "movie" ? watchCountNow > 0 : (inLibNow?.watched_episodes || 0) > 0;
      const workRatingRawNow = type === "tv" ? inLibNow?.series_rating : inLibNow?.avg_rating;
      const userRatingNow = workRatingRawNow != null ? Math.round(workRatingRawNow / 2) : 0;

      // Mettre à jour l'état visuel du bouton favori (ne dépend pas de
      // App.library, donc pas besoin de repasser par Supabase ici : le
      // clic sur le bouton maintient déjà la classe à jour en temps réel).

      const progressWrap = qs("#show-progress-wrap");
      if (progressWrap) {
        // Le total d'épisodes de la saison ne change pas d'un refresh à
        // l'autre (déjà résolu au chargement) — seul le nombre vus bouge.
        if (seasonProgress) {
          seasonProgress.watched = new Set(
            App.diary
              .filter((e) => String(e.tmdb_id) === String(id) && e.media_type === "tv" && e.season === seasonProgress.season)
              .map((e) => e.episode)
          ).size;
        }
        progressWrap.innerHTML = progressBlockMarkup(inLibNow, seasonProgress);
      }

      // La structure elle-même change selon l'état (pas seulement le
      // contenu des pilules/badge) : film pas vu = 2 lignes, film vu =
      // 1 ligne centrée, série = pilules seules. On repeint tout le bloc
      // d'un coup via actionsRowMarkup plutôt que 3 zones indépendantes.
      const actionsRowWrap = qs("#show-detail-actions");
      if (actionsRowWrap) {
        actionsRowWrap.innerHTML = actionsRowMarkup(inLibNow, watchCountNow);
        bindStatusControl();
        if (type === "movie") bindMediaActionButtons();
      }

      const ratingWrap = qs("#rating-widget-block");
      if (ratingWrap) {
        ratingWrap.outerHTML = ratingBlockMarkup(userRatingNow, canRateNow);
        bindRatingWidget();
      }

      if (type === "movie") {
        const noteWrap = qs("#note-widget-block");
        if (noteWrap) {
          noteWrap.outerHTML = noteBlockMarkup(inLibNow, canRateNow);
          bindNoteWidget();
        }
      }

      if (typeof lucide !== "undefined") lucide.createIcons();
    }

    async function setStatus(status) {
      const group = qs("#status-group");
      // Lu depuis App.library et non depuis `inLibrary` : ce dernier est un
      // const capturé au rendu de la fiche, donc périmé dès le premier
      // changement de statut (ou après un retrait).
      const previousStatus =
        App.library.find((l) => String(l.tmdb_id) === String(id) && l.media_type === type)?.status || "";
      if (status === previousStatus) return;

      // Rewatch intégral : on pose un NOUVEAU point de départ uniquement si
      // on passe "En cours" depuis "Terminé" et qu'aucun rewatch n'est déjà
      // en pause. On ne l'efface JAMAIS manuellement (un passage à
      // "Abandonné"/"Terminé" en cours de rewatch le laisse intact, en
      // pause) — seul le rebuild (library-builder.js) l'efface, et
      // uniquement quand le rewatch est allé au bout. Ça permet de
      // reprendre un rewatch interrompu des mois plus tard.
      const startingNewRewatch =
        status === "watching" &&
        type === "tv" &&
        previousStatus === "completed" &&
        !inLibrary?.rewatch_started_at;

      if (group) group.classList.add("is-busy");
      let savedRow = null;
      try {
        if (status === "completed" && type === "tv") {
          const markAll = await showConfirm(
            "Marquer tous les épisodes de cette série comme vus ?",
            { confirmLabel: "Oui, tout marquer", cancelLabel: "Non, juste le statut" }
          );
          if (markAll) {
            toast("Marquage de tous les épisodes en cours…");
            await markAllEpisodesWatched(id, data.number_of_seasons, title, data.poster_path, genreIds);
          } else {
            savedRow = await DB.upsertLibraryItem({
              user_id: App.session.user.id,
              tmdb_id: Number(id),
              media_type: type,
              title,
              poster_path: data.poster_path,
              status,
              updated_at: new Date().toISOString(),
            });
          }
        } else {
          savedRow = await DB.upsertLibraryItem({
            user_id: App.session.user.id,
            tmdb_id: Number(id),
            media_type: type,
            title,
            poster_path: data.poster_path,
            status,
            ...(startingNewRewatch ? { rewatch_started_at: new Date().toISOString() } : {}),
            updated_at: new Date().toISOString(),
          });
        }
        const idx = App.library.findIndex((l) => String(l.tmdb_id) === String(id) && l.media_type === type);
        // `savedRow` porte l'id renvoyé par Supabase — indispensable pour un
        // tout premier ajout (idx < 0) : sans lui, l'item entre en mémoire
        // sans id et devient impossible à retirer plus tard (cf. bug ✕/select).
        const entry = savedRow || { user_id: App.session.user.id, tmdb_id: Number(id), media_type: type, title, poster_path: data.poster_path, status };
        if (idx >= 0) App.library[idx] = { ...App.library[idx], ...entry };
        else App.library.push(entry);

        toast("Bibliothèque mise à jour.", "success");
        refreshShowDetailUI();
        App.refreshSilently();
      } catch (err) {
        toast(err.message, "error");
      } finally {
        if (group) group.classList.remove("is-busy");
      }
    }

    async function removeFromLibraryAction() {
      const removeBtn = qs("#status-remove-btn");
      if (removeBtn) removeBtn.disabled = true;
      try {
        const removed = await removeWorkFromLibrary(id, type, { title });
        if (!removed) return;
        toast("Retiré de ta bibliothèque.", "success");
        refreshShowDetailUI();
        App.refreshSilently();
      } catch (err) {
        toast(err.message, "error");
      } finally {
        if (removeBtn) removeBtn.disabled = false;
      }
    }

    function bindStatusControl() {
      qsa("#status-group .status-pill").forEach((pill) => {
        hapticTrigger(pill);
        pill.addEventListener("click", () => setStatus(pill.dataset.status));
      });
      const removeBtn = qs("#status-remove-btn");
      hapticTrigger(removeBtn);
      removeBtn?.addEventListener("click", removeFromLibraryAction);
      const addBtn = qs("#status-add-btn");
      hapticTrigger(addBtn);
      addBtn?.addEventListener("click", () => setStatus("watchlist"));
    }
    bindStatusControl();

    function bindMediaActionButtons() {
      if (type !== "movie") return;

      const logMediaEntry = async (rewatch) => {
        try {
          await DB.addDiaryEntry({
            user_id: App.session.user.id,
            tmdb_id: Number(id),
            media_type: type,
            title,
            poster_path: data.poster_path,
            season: null, // film : saison/épisode toujours null
            episode: null,
            watched_date: todayLocal(),
            rating: null,
            rewatch,
            note: null,
            genres: genreIds,
            runtime_minutes: data.runtime || null,
            air_date: data.release_date || null,
          });
          toast(rewatch ? "Nouveau visionnage ajouté 🎟️" : "Marqué comme vu 🎟️", "ticket");
          // Attendu (et non fire-and-forget) : App.diary doit être à jour
          // avant refreshShowDetailUI(), sinon il recalcule watchCountNow
          // sur des données obsolètes et le bouton ne change pas de forme.
          await App.refreshSilently();
          // Le bouton qu'on vient de taper va être détruit (remplacé par
          // rewatch/annuler) — contrairement à la coche d'épisode, impossible
          // ici de préserver le switch invisible en isolant le contenu dans
          // un span (le bouton change carrément d'identité). On laisse à
          // Safari une frame pour terminer le geste natif du switch avant de
          // retirer l'élément du DOM.
          await new Promise((resolve) => requestAnimationFrame(resolve));
          refreshShowDetailUI();
        } catch (err) {
          toast(err.message, "error");
        }
      };

      const quickLogBtn = qs("#quick-log-btn");
      hapticTrigger(quickLogBtn);
      quickLogBtn?.addEventListener("click", () => runOnce(`movie_${id}`, () => logMediaEntry(false)));

      const mediaRewatchBtn = qs("#media-rewatch-btn");
      hapticTrigger(mediaRewatchBtn);
      mediaRewatchBtn?.addEventListener("click", () => runOnce(`movie_${id}`, () => logMediaEntry(true)));
      const mediaUndoBtn = qs("#media-undo-btn");
      hapticTrigger(mediaUndoBtn);
      mediaUndoBtn?.addEventListener("click", () =>
        undoLastMovieWatch({ tmdb_id: Number(id) }, async () => {
          // Même bug que logMovieEntry/toggleEpisodeWatched : App.library
          // doit être reconstruit (recalcul du statut) avant
          // refreshShowDetailUI(), sinon il lit encore l'ancien statut
          // sticky "completed" et le select reste bloqué dessus.
          await App.refreshSilently();
          refreshShowDetailUI();
        })
      );

    }

    // Bouton favori : films ET séries, branché une seule fois à l'ouverture de
    // la fiche. Le cœur n'est jamais repeint par refreshShowDetailUI ; le lier
    // depuis bindMediaActionButtons (rappelée à chaque repeinture de la ligne
    // d'actions) empilait un handler et un switch haptique de plus à chaque fois.
    function bindFavoriteButton() {
      const favoriteBtn = qs("#favorite-btn");
      if (favoriteBtn) {
        hapticTrigger(favoriteBtn);
        favoriteBtn.addEventListener("click", async () => {
          const isCurrentlyFavorite = favoriteBtn.classList.contains("is-favorite");
          try {
            if (isCurrentlyFavorite) {
              await DB.removeFavorite(App.session.user.id, Number(id), type);
              App.favorites = App.favorites.filter(
                (f) => !(String(f.tmdb_id) === String(id) && f.media_type === type)
              );
            } else {
              await DB.addFavorite(App.session.user.id, Number(id), type, title, data.poster_path);
              App.favorites.push({ tmdb_id: Number(id), media_type: type, title, poster_path: data.poster_path });
            }
            favoriteBtn.classList.toggle("is-favorite", !isCurrentlyFavorite);

            // Pop + burst uniquement en passant à favori, jamais au retrait
            if (!isCurrentlyFavorite) {
              popElement(favoriteBtn.querySelector("svg"));
              burstFromElement(favoriteBtn, "--coral");
            }
          } catch (err) {
            toast(err.message, "error");
          }
        });
      }
    }

    function bindRatingWidget() {
      const widget = qs("#rating-widget");
      if (!widget || widget.classList.contains("rating-widget--disabled")) return;
      const starEls = qsa(".rating-star", widget);
      const applyPreview = (value) =>
  starEls.forEach((s) => {
    const filled = Number(s.dataset.value) <= value;
    s.classList.toggle("rating-star--filled", filled);
    // On ne touche qu'au span interne, jamais au bouton lui-même : le
    // switch invisible de hapticTrigger() vit comme frère de ce span,
    // à l'abri de toute mise à jour visuelle.
    const glyph = s.querySelector(".rating-star-glyph");
    if (glyph) glyph.textContent = filled ? "★" : "☆";
  });
      let currentRating = starEls.filter((s) => s.classList.contains("rating-star--filled")).length;
      starEls.forEach((btn) => {
        const value = Number(btn.dataset.value);
        hapticTrigger(btn);
        btn.addEventListener("mouseenter", () => applyPreview(value));
        btn.addEventListener("click", async () => {
          // Retap sur l'étoile qui représente déjà la note posée = suppression
          const isRemoving = currentRating === value;
          const nextValue = isRemoving ? 0 : value;
          applyPreview(nextValue); // affichage immédiat, avant la réponse Supabase

          // Pop + burst uniquement quand on pose une note, jamais au retrait
          if (!isRemoving) {
            popElement(btn.querySelector(".rating-star-glyph"));
            burstFromElement(btn, "--mustard");
          }

          try {
            const ratingValue = isRemoving ? null : nextValue * 2;
            await DB.setWorkRating(App.session.user.id, Number(id), type, ratingValue);
            const idx = App.library.findIndex((l) => String(l.tmdb_id) === String(id) && l.media_type === type);
            if (idx >= 0) {
              App.library[idx] = type === "tv"
                ? { ...App.library[idx], series_rating: ratingValue }
                : { ...App.library[idx], avg_rating: ratingValue };
            }
            currentRating = nextValue;
            toast(isRemoving ? "Note retirée" : "Note enregistrée 🎟️", "success");
            App.refreshSilently();
          } catch (err) {
            applyPreview(currentRating);
            toast(err.message, "error");
          }
        });
      });
      widget.addEventListener("mouseleave", () => applyPreview(currentRating));
    }

    function bindNoteWidget() {
      if (type !== "movie") return;
      const widget = qs("#note-widget-block");
      if (!widget || widget.querySelector("#work-note")?.disabled) return;

      qs("#save-note-btn", widget)?.addEventListener("click", async () => {
        const text = qs("#work-note", widget).value.trim() || null;
        try {
          await DB.setWorkNote(App.session.user.id, Number(id), type, text);
          const idx = App.library.findIndex((l) => String(l.tmdb_id) === String(id) && l.media_type === type);
          if (idx >= 0) App.library[idx] = { ...App.library[idx], last_note: text };
          toast("Commentaire enregistré 🎟️", "success");
          refreshShowDetailUI();
          App.refreshSilently();
        } catch (err) {
          toast(err.message, "error");
        }
      });

      qs("#note-edit-btn", widget)?.addEventListener("click", () => {
        qs("#note-posted-view", widget).hidden = true;
        qs("#note-edit-view", widget).hidden = false;
        qs("#work-note", widget)?.focus();
      });

      qs("#cancel-note-btn", widget)?.addEventListener("click", () => {
        qs("#note-edit-view", widget).hidden = true;
        qs("#note-posted-view", widget).hidden = false;
      });

      qs("#note-delete-btn", widget)?.addEventListener("click", async () => {
        const confirmed = await showConfirm("Supprimer ce commentaire ?", {
          confirmLabel: "Supprimer",
          cancelLabel: "Annuler",
        });
        if (!confirmed) return;
        try {
          await DB.setWorkNote(App.session.user.id, Number(id), type, null);
          const idx = App.library.findIndex((l) => String(l.tmdb_id) === String(id) && l.media_type === type);
          if (idx >= 0) App.library[idx] = { ...App.library[idx], last_note: null };
          toast("Commentaire supprimé", "success");
          refreshShowDetailUI();
          App.refreshSilently();
        } catch (err) {
          toast(err.message, "error");
        }
      });
    }

    bindMediaActionButtons();
    bindFavoriteButton();
    bindRatingWidget();
    bindNoteWidget();

    if (type === "tv") {
      // `initialSeason` est déjà calculé plus haut, avant le rendu du bloc
      // progression — on le réutilise ici pour ouvrir le même onglet.
      await renderSeasonsInto(qs("#seasons-container"), id, data.number_of_seasons, title, data.poster_path, genreIds, initialSeason, false, (data.seasons || []).filter((s) => s.season_number > 0));
    }
  } catch {
    if (gen !== App._renderGen) return;
    view.innerHTML = emptyState("Erreur de chargement — vérifie ta clé TMDB.");
  }
}

// ---------- PROFIL PUBLIC (autre utilisateur) ----------
async function renderUserProfile(userId, gen) {
  const view = qs("#view");
  view.innerHTML = skeletonDetailHTML(3);
  try {
    const profile = await DB.getProfileById(userId);
    if (gen !== App._renderGen) return;

    if (!profile) {
      view.innerHTML = emptyState("Ce profil n'existe pas ou n'est pas accessible.");
      return;
    }

    const myFollow = App.following.find((f) => f.followed_id === userId);
    const followStatus = myFollow?.status || null;
    const canViewContent =
      profile.visibility === "public" || (profile.visibility === "followers" && followStatus === "accepted");

    let library = [];
    let diary = [];
    if (canViewContent) {
      [library, diary] = await Promise.all([DB.getLibrary(userId), DB.getDiary(userId)]);
    }
    if (gen !== App._renderGen) return;

    view.innerHTML = otherUserProfileTemplate(profile, library, diary, followStatus, canViewContent);
    bindOtherUserProfileEvents(userId);
    if (typeof lucide !== "undefined") lucide.createIcons();
  } catch {
    if (gen !== App._renderGen) return;
    view.innerHTML = emptyState("Erreur lors du chargement du profil.");
  }
}

function otherProfileHeaderHTML(profile, followStatus) {
  const username = profile.username || "Utilisateur";
  const bannerUrl = safeImageUrl(profile.banner_path ? TMDB.backdropUrl(profile.banner_path, "w1280") : null);
  const avatarUrl = safeImageUrl(profile.avatar_url || (profile.avatar_path ? TMDB.posterUrl(profile.avatar_path, "w185") : null));
  const bannerStyle = bannerUrl ? `background-image: url('${bannerUrl}');` : "";

  const followActionHTML =
    followStatus === "accepted"
      ? `<button class="btn btn--ghost profile-banner-follow-btn other-profile-unfollow-btn" data-username="${escapeHtml(username)}">Retirer</button>`
      : followStatus === "pending"
      ? `<button class="btn btn--ghost profile-banner-follow-btn" disabled>Demande envoyée</button>`
      : `<button class="btn btn--accent profile-banner-follow-btn other-profile-follow-btn">Suivre</button>`;

  return `
    <div class="profile-header">
      <div class="profile-banner-wrap">
        <div class="profile-banner" style="${bannerStyle}"></div>
        ${followActionHTML}
      </div>
      <div class="profile-identity">
        <div class="profile-avatar-wrap">
          <div class="profile-avatar" style="${avatarUrl ? `background-image:url('${avatarUrl}')` : ""}">
            ${avatarUrl ? "" : `<span class="profile-avatar-fallback">${escapeHtml(username[0]?.toUpperCase() || "?")}</span>`}
          </div>
        </div>
        <span class="profile-username profile-username--readonly">${escapeHtml(username)}</span>
      </div>
    </div>`;
}

function otherUserProfileTemplate(profile, library, diary, followStatus, canViewContent) {
  if (!canViewContent) {
    const reason =
      profile.visibility === "private"
        ? "Ce profil est privé."
        : "Ce profil n'est visible que par ses abonnés. Envoie une demande pour voir ses stats et sa bibliothèque.";
    return `
      ${otherProfileHeaderHTML(profile, followStatus)}
      <div class="stats-view"><p class="empty-state">${reason}</p></div>
    `;
  }

  const s = Stats.compute(diary, library, App.genreMaps);
  const recent = library
    .filter((l) => l.status === "completed")
    .sort((a, b) => (b.last_watched_date || "").localeCompare(a.last_watched_date || ""))
    .slice(0, 20);

  return `
    ${otherProfileHeaderHTML(profile, followStatus)}
    <div class="stats-view">
      <section class="stats-section-intro">
        <h2>Stats</h2>
        <div class="stats-cards">
          <div class="stat-card"><span class="stat-num">${s.episodesCount}</span><span class="stat-label">Épisodes</span></div>
          <div class="stat-card"><span class="stat-num">${s.moviesCount}</span><span class="stat-label">Films</span></div>
          <div class="stat-card"><span class="stat-num">${formatWatchDuration(s.totalTvMinutes)}</span><span class="stat-label">passés devant des séries</span></div>
          <div class="stat-card"><span class="stat-num">${formatWatchDuration(s.totalMovieMinutes)}</span><span class="stat-label">passés devant des films</span></div>
          <div class="stat-card"><span class="stat-num">${s.avgRating ? s.avgRating.toFixed(1) : "—"}</span><span class="stat-label">Note moyenne</span></div>
          <div class="stat-card"><span class="stat-num">${s.showsCompleted}</span><span class="stat-label">Séries terminées</span></div>
        </div>
      </section>

      <section class="stats-section">
        <h2>Derniers visionnages</h2>
        ${recent.length ? `<div class="ticket-list">${recent.map(otherUserTicketCard).join("")}</div>` : emptyState("Rien à afficher pour l'instant.")}
      </section>
    </div>
  `;
}

// Comme journalTicketCard, mais sans les actions réservées au
// propriétaire (suppression, partage) — juste cliquable vers la fiche.
function otherUserTicketCard(item) {
  const sub =
    item.media_type === "tv"
      ? `Série · ${item.total_episodes || item.watched_episodes} épisode${(item.total_episodes || item.watched_episodes) > 1 ? "s" : ""}`
      : "Film";
  const rewatchCount = item.media_type === "movie" ? item.watch_count : 0;
  const ticketId = `${item.media_type}-${item.tmdb_id}`;

  return `
    <div class="ticket" data-type="${item.media_type}" data-tmdb-id="${item.tmdb_id}">
      <div class="ticket-poster">
        <img src="${TMDB.posterUrl(item.poster_path, "w185")}" alt="" loading="lazy" />
      </div>
      <div class="ticket-perforation"></div>
      <div class="ticket-body">
        <div class="ticket-row">
          <span class="ticket-title">${escapeHtml(item.title)}</span>
          <span class="ticket-sub">${sub}</span>
        </div>
        <div class="ticket-row ticket-row--meta">
          <span class="ticket-date">${formatDate(item.last_watched_date)}</span>
        </div>
        ${(item.series_rating ?? item.avg_rating) != null ? `<div class="ticket-stars">${stars(item.series_rating ?? item.avg_rating)}</div>` : ""}
        ${item.last_note ? `<p class="ticket-note">${escapeHtml(item.last_note)}</p>` : ""}
        <div class="ticket-barcode">${barcodeSVG(ticketId + item.last_watched_date)}</div>
        ${rewatchCount > 1 ? `<div class="ticket-rewatch-stamp"><span class="ticket-rewatch-stamp-label">VISIONNÉ</span><span class="ticket-rewatch-stamp-count">${rewatchCount} x</span></div>` : ""}
      </div>
    </div>
  `;
}

function bindOtherUserProfileEvents(userId) {
  const view_el = qs("#view");
  view_el.dataset.otherProfileUserId = userId;
  if (view_el.dataset.otherProfileEventsBound) return;
  view_el.dataset.otherProfileEventsBound = "1";
  view_el.addEventListener("click", async (e) => {
    const currentUserId = view_el.dataset.otherProfileUserId;
    const followBtn = e.target.closest(".other-profile-follow-btn");
    if (followBtn && !followBtn.disabled) {
      followBtn.disabled = true;
      try {
        await DB.sendFollowRequest(App.session.user.id, currentUserId);
        toast("Demande envoyée.", "success");
        App.following = await DB.getMyFollowingList(App.session.user.id);
        App.route();
      } catch (err) {
        followBtn.disabled = false;
        toast(err.message, "error");
      }
      return;
    }

    const unfollowBtn = e.target.closest(".other-profile-unfollow-btn");
    if (unfollowBtn) {
      unfollowBtn.disabled = true;
      try {
        if (await removeRelationWith(currentUserId, unfollowBtn.dataset.username)) App.route();
        else unfollowBtn.disabled = false;
      } catch (err) {
        unfollowBtn.disabled = false;
        toast(err.message, "error");
      }
      return;
    }

    const ticket = e.target.closest(".ticket[data-tmdb-id]");
    if (ticket) location.hash = `#/show/${ticket.dataset.type}-${ticket.dataset.tmdbId}`;
  });
}

// ---------- PERSON DETAIL ----------
// Genres TMDB à traiter comme du "guest" plutôt qu'un vrai rôle : talk-show,
// actualités, télé-réalité. Combiné à un test sur le nom du personnage
// ("Self", "Lui-même"...), ça filtre la plupart des passages plateau tout
// en gardant les vraies apparitions dans des fictions.
const GUEST_TV_GENRE_IDS = [10767, 10763, 10764];
function isGuestAppearance(w) {
  if (w.media_type !== "tv") return false;
  if ((w.genre_ids || []).some((g) => GUEST_TV_GENRE_IDS.includes(g))) return true;
  const character = (w.character || "").trim().toLowerCase();
  return /^(self|lui-m[eê]me|elle-m[eê]me|narrator|narrateur)\b/.test(character);
}

// Fiche comédien : filmographie complète (films + séries), ouverte au
// clic sur un cast-card depuis une fiche film/série/épisode. Reprend la
// mise en page de show-detail (backdrop, fondu du synopsis) pour rester
// cohérent visuellement avec les fiches film/série.
async function renderPersonDetail(id, gen) {
  const view = qs("#view");
  view.innerHTML = skeletonDetailHTML();
  try {
    const person = await TMDB.getPerson(id);
    const credits = person.combined_credits?.cast || [];

    // Une même œuvre peut apparaître plusieurs fois dans combined_credits
    // (plusieurs rôles) : on ne garde qu'une entrée par œuvre. On écarte
    // aussi les apparitions "guest" (talk-shows, plateaux...).
    const byWork = new Map();
    credits.forEach((c) => {
      if (!c.title && !c.name) return;
      if (isGuestAppearance(c)) return;
      const key = `${c.media_type}_${c.id}`;
      if (!byWork.has(key)) byWork.set(key, c);
    });
    const works = [...byWork.values()].sort((a, b) => {
      const dateA = a.release_date || a.first_air_date || "";
      const dateB = b.release_date || b.first_air_date || "";
      return dateB.localeCompare(dateA);
    });

    // Backdrop : celui de l'œuvre la plus populaire de la filmo, à
    // défaut de photo de plateau propre au comédien côté TMDB.
    const backdropSource = [...works]
      .filter((w) => w.backdrop_path)
      .sort((a, b) => (b.popularity || 0) - (a.popularity || 0))[0];

    // Une navigation plus récente a eu lieu pendant l'appel TMDB.
    if (gen !== App._renderGen) return;

    const rowsData = works.map((w) => {
      const type = w.media_type === "movie" ? "movie" : "tv";
      const title = w.title || w.name || "Sans titre";
      const date = w.release_date || w.first_air_date || "";
      const inLibrary = App.library.find(
        (l) => String(l.tmdb_id) === String(w.id) && l.media_type === type
      );
      const seen =
        type === "movie"
          ? App.diary.some((e) => String(e.tmdb_id) === String(w.id) && e.media_type === "movie")
          : inLibrary?.status === "completed";
      return { w, type, title, date, seen };
    });

    const seenCount = rowsData.filter((r) => r.seen).length;
    const totalWorks = rowsData.length;
    const progressPct = totalWorks ? Math.round((seenCount / totalWorks) * 100) : 0;

    const rows = rowsData
      .map(({ w, type, title, date, seen }) => {
        const genreIds = (w.genre_ids || []).join(",");
        return `
        <div class="filmography-item ${seen ? "filmography-item--watched" : ""}" data-id="${w.id}" data-type="${type}">
          <img class="filmography-poster" src="${TMDB.posterUrl(w.poster_path)}" alt="${escapeHtml(title)}" loading="lazy" />
          <div class="filmography-info">
            <span class="filmography-title">${escapeHtml(title)}</span>
            <span class="filmography-meta">${date ? date.slice(0, 4) : ""}${w.character ? " · " + escapeHtml(w.character) : ""}</span>
          </div>
          <button class="episode-check-toggle ${seen ? "is-watched" : ""}" title="${seen ? "Marquer comme non vu" : "Marquer comme vu"}" data-id="${w.id}" data-type="${type}" data-title="${escapeHtml(title)}" data-poster="${w.poster_path || ""}" data-genres="${genreIds}" data-air-date="${date}">${seen ? '<i data-lucide="circle-check-big"></i>' : ""}</button>
        </div>`;
      })
      .join("");

    const metaParts = [];
    if (person.known_for_department) metaParts.push(escapeHtml(person.known_for_department));
    if (person.deathday) metaParts.push(`Décédé(e) le ${formatDate(person.deathday)}`);
    else if (person.birthday) metaParts.push(`Né(e) le ${formatDate(person.birthday)}`);

    view.innerHTML = `
      <div class="show-detail" style="--backdrop:url('${backdropSource ? TMDB.backdropUrl(backdropSource.backdrop_path) : ""}')">
        <div class="show-detail-overlay">
          <img class="show-detail-poster" src="${TMDB.posterUrl(person.profile_path)}" alt="${escapeHtml(person.name)}" fetchpriority="high" />
          <div class="show-detail-info">
            <h1>${escapeHtml(person.name)}</h1>
            ${metaParts.length ? `<p class="show-detail-meta">${metaParts.join(" · ")}</p>` : ""}
            <div class="overview-wrapper">
              <p class="show-detail-overview">${escapeHtml(person.biography || "Pas de biographie disponible.")}</p>
              <button class="overview-toggle" hidden>Afficher plus</button>
            </div>
            ${
              totalWorks > 0
                ? `<div class="show-progress">
                     <div class="progress-bar"><div class="progress-bar-fill" style="width:${progressPct}%"></div></div>
                     <span class="progress-label">${seenCount}/${totalWorks} œuvres vues — ${progressPct}%</span>
                   </div>`
                : ""
            }
          </div>
        </div>
        <h2 class="cast-title">Filmographie</h2>
        <div class="filmography-grid">${rows || emptyState("Aucune filmographie disponible.")}</div>
      </div>
    `;

    if (typeof lucide !== "undefined") lucide.createIcons();

    // Fondu + "Afficher plus" sur la biographie, identique à show-detail.
    const overview = qs(".show-detail-overview");
    const overviewWrapper = qs(".overview-wrapper");
    const overviewToggle = qs(".overview-toggle");

    if (overview && overviewWrapper && overviewToggle) {
      requestAnimationFrame(() => {
        if (overview.scrollHeight > overview.clientHeight) {
          overviewWrapper.classList.add("is-truncated");
          overviewToggle.hidden = false;
        }
      });

      overviewToggle.addEventListener("click", () => {
        const expanded = overview.classList.toggle("expanded");
        overviewWrapper.classList.toggle("is-truncated", !expanded);
        overviewToggle.textContent = expanded ? "Réduire" : "Afficher plus";
      });
    }

    qsa(".filmography-item", view).forEach((item) =>
      item.addEventListener("click", (e) => {
        if (e.target.closest("button")) return;
        location.hash = `#/show/${item.dataset.type}-${item.dataset.id}`;
      })
    );

    qsa(".filmography-item .episode-check-toggle", view).forEach((btn) =>
      btn.addEventListener("click", async (e) => {
        e.stopPropagation();
        await toggleWorkWatched({
          tmdbId: btn.dataset.id,
          type: btn.dataset.type,
          title: btn.dataset.title,
          posterPath: btn.dataset.poster,
          genreIds: btn.dataset.genres ? btn.dataset.genres.split(",") : [],
          airDate: btn.dataset.airDate || null,
        });
      })
    );
  } catch (err) {
    console.error(err);
    if (gen !== App._renderGen) return;
    view.innerHTML = emptyState("Impossible de charger cette fiche comédien.");
  }
}

// Coche rapide sur la filmographie d'un comédien : marque un film comme vu
// (ajoute une entrée journal, comme le bouton "Marquer comme vu" de sa
// fiche) ou décoche (retire tout l'historique de ce film). Pour une
// série, la coche/décoche marque ou retire tous les épisodes — une
// confirmation est demandée dans les deux sens vu l'ampleur de l'action.
async function toggleWorkWatched({ tmdbId, type, title, posterPath, genreIds, airDate }) {
  try {
    if (type === "movie") {
      const alreadySeen = App.diary.some(
        (e) => String(e.tmdb_id) === String(tmdbId) && e.media_type === "movie"
      );
      if (alreadySeen) {
        // Efface aussi notes et commentaires : jamais sur un simple appui.
        const confirmUndo = await showConfirm("Retirer tous les visionnages de ce film ?", {
          confirmLabel: "Oui, tout retirer",
          cancelLabel: "Annuler",
        });
        if (!confirmUndo) return;
        await DB.deleteAllEntriesForWork(App.session.user.id, Number(tmdbId), "movie");
        toast("Marqué comme non vu.", "success");
      } else {
        await DB.addDiaryEntry({
          user_id: App.session.user.id,
          tmdb_id: Number(tmdbId),
          media_type: "movie",
          title,
          poster_path: posterPath || null,
          season: null,
          episode: null,
          watched_date: todayLocal(),
          rating: null,
          rewatch: false,
          note: null,
          genres: genreIds,
          runtime_minutes: null,
          air_date: airDate || null,
        });
        toast("Marqué comme vu 🎟️", "ticket");
      }
    } else {
      const inLibrary = App.library.find(
        (l) => String(l.tmdb_id) === String(tmdbId) && l.media_type === "tv"
      );
      const alreadyCompleted = inLibrary?.status === "completed";

      if (alreadyCompleted) {
        const confirmUndo = await showConfirm(
          "Retirer tout l'historique de visionnage de cette série ?",
          { confirmLabel: "Oui, tout retirer", cancelLabel: "Annuler" }
        );
        if (!confirmUndo) return;
        await DB.deleteAllEntriesForWork(App.session.user.id, Number(tmdbId), "tv");
        await DB.upsertLibraryItem({
          user_id: App.session.user.id,
          tmdb_id: Number(tmdbId),
          media_type: "tv",
          title,
          poster_path: posterPath || null,
          status: "watchlist",
          updated_at: new Date().toISOString(),
        });
        toast("Historique retiré.", "success");
      } else {
        const markAll = await showConfirm(
          "Marquer tous les épisodes de cette série comme vus ?",
          { confirmLabel: "Oui, tout marquer", cancelLabel: "Annuler" }
        );
        if (!markAll) return;
        const show = await TMDB.getTv(tmdbId);
        toast("Marquage de tous les épisodes en cours…");
        await markAllEpisodesWatched(tmdbId, show.number_of_seasons, title, posterPath, genreIds);
      }
    }
    await App.refresh();
  } catch (err) {
    toast(err.message, "error");
  }
}

// Retire uniquement le DERNIER visionnage d'un film (le plus récent).
async function undoLastMovieWatch(ctx, onDone) {
  const existing = App.diary
    .filter((e) => String(e.tmdb_id) === String(ctx.tmdb_id) && e.media_type === "movie")
    .sort((a, b) => (b.created_at || "").localeCompare(a.created_at || ""));

  if (existing.length === 0) return;

  try {
    await DB.deleteDiaryEntries([existing[0].id]);
    App.diary = App.diary.filter((e) => e.id !== existing[0].id);
    toast(existing.length > 1 ? "Dernier visionnage annulé." : "Marqué comme non vu.", "success");
    onDone ? onDone() : App.refreshSilently();
  } catch (err) {
    toast(err.message, "error");
  }
}

async function renderEpisodeDetail(param, gen) {
  const [tvId, seasonNumber, episodeNumber] = param.split("-");

  const view = qs("#view");
  view.innerHTML = skeletonDetailHTML(); 

  try {
    // getTv/getSeason/getAggregateCredits/friendsActivity sont indépendants
    // (aucun n'a besoin du résultat d'un autre) : les lancer en parallèle
    // au lieu de les enchaîner évite 3 allers-retours réseau séquentiels
    // inutiles sur la fiche épisode.
    const friendIds = App.following.filter((f) => f.status === "accepted").map((f) => f.followed_id);
    const [show, season, aggregateCredits, friendsActivity] = await Promise.all([
      TMDB.getTv(tvId),
      TMDB.getSeason(tvId, Number(seasonNumber)),
      TMDB.getAggregateCredits(tvId).catch(() => null),
      friendIds.length
        ? DB.getFriendsActivityForEpisode(friendIds, Number(tvId), Number(seasonNumber), Number(episodeNumber)).catch(() => [])
        : Promise.resolve([]),
    ]);

    const episode = season.episodes.find(
      (ep) => ep.episode_number === Number(episodeNumber)
    );

    if (!episode) {
      throw new Error("Episode introuvable");
    }

    const entries = App.diary.filter(
      (e) =>
        String(e.tmdb_id) === String(tvId) &&
        e.media_type === "tv" &&
        e.season === Number(seasonNumber) &&
        e.episode === Number(episodeNumber)
    );

    const watched = entries.length > 0;
    const watchCount = entries.length;

    // Cast : le casting principal de la série (agrégé sur toute la
    // série) + les invités propres à cet épisode, sans doublons.
    const mainCast = aggregateCredits?.cast || show.credits?.cast || [];
    const guestStars = episode.guest_stars || [];
    const seenIds = new Set();
    const tmdbFallbackCast = [...mainCast, ...guestStars].filter((actor) => {
      if (!actor.profile_path || seenIds.has(actor.id)) return false;
      seenIds.add(actor.id);
      return true;
    });
    const episodeCast = (await getCastForDisplay("series", tvId, show.original_name || show.name, tmdbFallbackCast)).slice(0, 12);
    const castHTML = episodeCast.length
      ? `
      <div class="cast-strip">
        <h2 class="cast-title">Casting</h2>
        <div class="cast-scroll">
          ${episodeCast
            .map(
              (actor) => `
            <div class="cast-card${actor.tmdbPersonId ? " cast-card--linked" : ""}"${actor.tmdbPersonId ? ` data-person-id="${actor.tmdbPersonId}"` : ""}>
              <img src="${actor.image}" alt="${escapeHtml(actor.name)}" loading="lazy" />
              <span class="cast-name">${escapeHtml(actor.role)}</span>
              <span class="cast-character">${escapeHtml(actor.name)}</span>
            </div>`
            )
            .join("")}
        </div>
      </div>`
      : "";

    // Note de l'épisode (5 étoiles, activée une fois l'épisode vu). Comme
    // pour la fiche film/série, ces générateurs servent au premier rendu ET
    // au repatch local après une action (pas de re-fetch TMDB).
    function episodeActionsMarkup(isWatched, count) {
      return isWatched
        ? `
        <span class="episode-watch-info"><i data-lucide="circle-check"></i>Vu${count > 1 ? ` ${count} fois` : ""}</span>
        <button id="episode-rewatch-btn" class="btn btn--accent">
          Rewatch <i data-lucide="refresh-cw"></i>
        </button>
        <button id="episode-undo-btn" class="btn btn--ghost">
        Annuler un visionnage <i data-lucide="refresh-cw-off"></i>
        </button>
        `
        : `<button id="episode-toggle-btn" class="btn btn--accent">Marquer comme vu</button>`;
    }

    function episodeRatingMarkup(isWatched, rating) {
      return `
      <div class="rating-widget-block" id="rating-widget-block">
        <h2 class="rating-title">Ta note</h2>
        <div class="rating-widget ${isWatched ? "" : "rating-widget--disabled"}" id="episode-rating-widget">
          ${[1, 2, 3, 4, 5]
            .map(
              (n) =>
                `<button class="rating-star ${n <= rating ? "rating-star--filled" : ""}" data-value="${n}" ${isWatched ? "" : "disabled"} title="${n} étoile${n > 1 ? "s" : ""}"><span class="rating-star-glyph">${n <= rating ? "★" : "☆"}</span></button>`
            )
            .join("")}
        </div>
        ${!isWatched ? `<p class="rating-hint">Marque l'épisode comme vu pour pouvoir le noter.</p>` : ""}
      </div>`;
    }

    function episodeNoteMarkup(isWatched, note) {
      const hasNote = isWatched && !!note;
      return `
      <div class="note-widget-block" id="note-widget-block">
        <h2 class="rating-title">Ton commentaire :</h2>
        ${hasNote ? myNoteCardHTML(note) : ""}
        <div class="note-edit-view" id="note-edit-view" ${hasNote ? "hidden" : ""}>
          <textarea id="episode-note" class="note-textarea" placeholder="Ce que tu en as pensé..." ${isWatched ? "" : "disabled"}>${escapeHtml(note || "")}</textarea>
          <div class="note-edit-actions">
            <button id="save-episode-note-btn" class="btn btn--ghost" ${isWatched ? "" : "disabled"}>Enregistrer</button>
            ${hasNote ? `<button type="button" id="cancel-note-btn" class="btn btn--ghost">Annuler</button>` : ""}
          </div>
        </div>
      </div>`;
    }

    const epRatingRaw = entries.find((e) => e.rating != null)?.rating;
    const userEpRating = epRatingRaw != null ? Math.round(epRatingRaw / 2) : 0;
    const epNote = entries.find((e) => e.note)?.note || "";

    // Une navigation plus récente a eu lieu pendant ces appels TMDB : on
    // n'écrase pas un rendu plus à jour avec ce résultat devenu obsolète.
    if (gen !== App._renderGen) return;

    view.innerHTML = `
      <div class="show-detail"
           style="--backdrop:url('${TMDB.backdropUrl(show.backdrop_path)}')">

        <div class="show-detail-overlay">

          <img
            class="show-detail-poster"
            src="${TMDB.posterUrl(episode.still_path || show.poster_path, "w500")}"
            alt=""
            fetchpriority="high"
          />

          <div class="show-detail-info">

            <h1>${escapeHtml(episode.name)}</h1>

            <p class="show-detail-meta">
              <a href="#/show/tv-${tvId}" class="episode-show-link">${escapeHtml(show.name)}</a> • S${seasonNumber}E${episodeNumber}
            </p>

            <div class="overview-wrapper">
              <p class="show-detail-overview">
                ${escapeHtml(episode.overview || "Pas de synopsis disponible.")}
              </p>
            </div>

            <p class="episode-airdate">
              Diffusé le ${episode.air_date ? formatDate(episode.air_date) : "Date inconnue"}
            </p>
            ${episode.vote_average > 0 ? `<p class="tmdb-rating"><i data-lucide="star"></i> ${episode.vote_average.toFixed(1)}/10 sur TMDB · ${episode.vote_count.toLocaleString("fr-FR")} votes</p>` : ""}
            ${formatRuntime(episode.runtime) ? `<p class="show-detail-meta">${formatRuntime(episode.runtime)}</p>` : ""}

            <div class="show-detail-actions" id="episode-actions">
              ${episodeActionsMarkup(watched, watchCount)}
            </div>
            </div>
            </div>

            ${episodeRatingMarkup(watched, userEpRating)}
            ${episodeNoteMarkup(watched, epNote)}
            ${friendsActivityHTML(friendsActivity)}
            ${castHTML}

          </div>

        </div>

      </div>
    `;

    if (typeof lucide !== "undefined") {
      lucide.createIcons();
    }

    const episodeCtx = {
      tmdb_id: Number(tvId),
      title: show.name,
      poster_path: show.poster_path,
      genres: (show.genres || []).map((g) => String(g.id)),
      season: Number(seasonNumber),
      episode: Number(episodeNumber),
      runtime_minutes: episode.runtime || null,
      air_date: episode.air_date || null,
    };

    // Repatche localement les actions/notation/commentaire de cet épisode
    // à partir de App.diary à jour, sans re-fetch TMDB ni redessiner la fiche.
    function refreshEpisodeDetailUI() {
      const entriesNow = App.diary.filter(
        (e) =>
          String(e.tmdb_id) === String(tvId) &&
          e.media_type === "tv" &&
          e.season === Number(seasonNumber) &&
          e.episode === Number(episodeNumber)
      );
      const watchedNow = entriesNow.length > 0;
      const watchCountNow = entriesNow.length;
      const ratingNow = (() => {
        const raw = entriesNow.find((e) => e.rating != null)?.rating;
        return raw != null ? Math.round(raw / 2) : 0;
      })();
      const noteNow = entriesNow.find((e) => e.note)?.note || "";

      const actionsWrap = qs("#episode-actions");
      if (actionsWrap) {
        actionsWrap.innerHTML = episodeActionsMarkup(watchedNow, watchCountNow);
        bindEpisodeActionButtons();
      }
      const ratingWrap = qs("#rating-widget-block");
      if (ratingWrap) {
        ratingWrap.outerHTML = episodeRatingMarkup(watchedNow, ratingNow);
        bindEpisodeRatingWidget();
      }
      const noteWrap = qs("#note-widget-block");
      if (noteWrap) {
        noteWrap.outerHTML = episodeNoteMarkup(watchedNow, noteNow);
        bindEpisodeNoteWidget();
      }
      if (typeof lucide !== "undefined") lucide.createIcons();
    }

      function bindEpisodeActionButtons() {
      const toggleBtn = qs("#episode-toggle-btn");
      hapticTrigger(toggleBtn);
      toggleBtn?.addEventListener("click", async (e) => {
        await toggleEpisodeWatched(episodeCtx);
        refreshEpisodeDetailUI();
      });
      const episodeUndoBtn = qs("#episode-undo-btn");
      hapticTrigger(episodeUndoBtn);
      episodeUndoBtn?.addEventListener("click", async () => {
        await undoLastEpisodeWatch(episodeCtx, refreshEpisodeDetailUI);
      });
      const rewatchBtn = qs("#episode-rewatch-btn");
      hapticTrigger(rewatchBtn);
      rewatchBtn?.addEventListener("click", async () => {
        await addEpisodeRewatch(episodeCtx, refreshEpisodeDetailUI);
      });
    }

    function bindEpisodeRatingWidget() {
      const widget = qs("#episode-rating-widget");
      if (!widget || widget.classList.contains("rating-widget--disabled")) return;
      const starEls = qsa(".rating-star", widget);
      const applyPreview = (value) =>
  starEls.forEach((s) => {
    const filled = Number(s.dataset.value) <= value;
    s.classList.toggle("rating-star--filled", filled);
    // On ne touche qu'au span interne, jamais au bouton lui-même : le
    // switch invisible de hapticTrigger() vit comme frère de ce span,
    // à l'abri de toute mise à jour visuelle.
    const glyph = s.querySelector(".rating-star-glyph");
    if (glyph) glyph.textContent = filled ? "★" : "☆";
  });
      let currentRating = starEls.filter((s) => s.classList.contains("rating-star--filled")).length;
      starEls.forEach((btn) => {
        const value = Number(btn.dataset.value);
        hapticTrigger(btn);
        btn.addEventListener("mouseenter", () => applyPreview(value));
        btn.addEventListener("click", async () => {
          // Retap sur l'étoile qui représente déjà la note posée = suppression
          const isRemoving = currentRating === value;
          const nextValue = isRemoving ? 0 : value;
          applyPreview(nextValue);

          // Pop + burst uniquement quand on pose une note, jamais au retrait
          if (!isRemoving) {
            popElement(btn.querySelector(".rating-star-glyph"));
            burstFromElement(btn, "--mustard");
          }

          try {
            await DB.setEpisodeRating(App.session.user.id, Number(tvId), Number(seasonNumber), Number(episodeNumber), isRemoving ? null : nextValue * 2);
            const entry = App.diary.find(
              (e) => String(e.tmdb_id) === String(tvId) && e.media_type === "tv" && e.season === Number(seasonNumber) && e.episode === Number(episodeNumber)
            );
            if (entry) entry.rating = isRemoving ? null : nextValue * 2;
            currentRating = nextValue;
            toast(isRemoving ? "Note retirée" : "Note enregistrée 🎟️", "success");
            App.refreshSilently();
          } catch (err) {
            applyPreview(currentRating);
            toast(err.message, "error");
          }
        });
      });
      widget.addEventListener("mouseleave", () => applyPreview(currentRating));
    }

    function bindEpisodeNoteWidget() {
      const widget = qs("#note-widget-block");
      if (!widget || widget.querySelector("#episode-note")?.disabled) return;

      qs("#save-episode-note-btn", widget)?.addEventListener("click", async () => {
        const text = qs("#episode-note", widget).value.trim() || null;
        try {
          await DB.setEpisodeNote(App.session.user.id, Number(tvId), Number(seasonNumber), Number(episodeNumber), text);
          const entry = App.diary.find(
            (e) => String(e.tmdb_id) === String(tvId) && e.media_type === "tv" && e.season === Number(seasonNumber) && e.episode === Number(episodeNumber)
          );
          if (entry) entry.note = text;
          toast("Commentaire enregistré 🎟️", "success");
          refreshEpisodeDetailUI();
          App.refreshSilently();
        } catch (err) {
          toast(err.message, "error");
        }
      });

      qs("#note-edit-btn", widget)?.addEventListener("click", () => {
        qs("#note-posted-view", widget).hidden = true;
        qs("#note-edit-view", widget).hidden = false;
        qs("#episode-note", widget)?.focus();
      });

      qs("#cancel-note-btn", widget)?.addEventListener("click", () => {
        qs("#note-edit-view", widget).hidden = true;
        qs("#note-posted-view", widget).hidden = false;
      });

      qs("#note-delete-btn", widget)?.addEventListener("click", async () => {
        const confirmed = await showConfirm("Supprimer ce commentaire ?", {
          confirmLabel: "Supprimer",
          cancelLabel: "Annuler",
        });
        if (!confirmed) return;
        try {
          await DB.setEpisodeNote(App.session.user.id, Number(tvId), Number(seasonNumber), Number(episodeNumber), null);
          const entry = App.diary.find(
            (e) => String(e.tmdb_id) === String(tvId) && e.media_type === "tv" && e.season === Number(seasonNumber) && e.episode === Number(episodeNumber)
          );
          if (entry) entry.note = null;
          toast("Commentaire supprimé", "success");
          refreshEpisodeDetailUI();
          App.refreshSilently();
        } catch (err) {
          toast(err.message, "error");
        }
      });
    }

    bindEpisodeActionButtons();
    bindEpisodeRatingWidget();
    bindEpisodeNoteWidget();
  } catch (err) {
    console.error(err);
    if (gen !== App._renderGen) return;
    view.innerHTML = emptyState("Impossible de charger cet épisode.");
  }
}

// Marque tous les épisodes d'une série comme vus (toutes saisons), en
// ne créant des entrées que pour ceux qui ne sont pas déjà loggués.
async function markAllEpisodesWatched(tvId, numberOfSeasons, title, posterPath, genreIds) {
  const watchedKeys = new Set(
    App.diary
      .filter((e) => String(e.tmdb_id) === String(tvId) && e.media_type === "tv")
      .map((e) => `${e.season}x${e.episode}`)
  );
  const today = todayLocal();
  const toInsert = [];

  for (let s = 1; s <= numberOfSeasons; s++) {
    try {
      const season = await TMDB.getSeason(tvId, s);
      (season.episodes || []).forEach((ep) => {
        const key = `${s}x${ep.episode_number}`;
        // Pas les épisodes annoncés pour plus tard (date de sortie future) : ils restent "à venir".
        if (!watchedKeys.has(key) && !(ep.air_date && ep.air_date > today)) {
          toInsert.push({
            user_id: App.session.user.id,
            tmdb_id: Number(tvId),
            media_type: "tv",
            title,
            poster_path: posterPath,
            season: s,
            episode: ep.episode_number,
            watched_date: today,
            rating: null,
            rewatch: false,
            note: null,
            genres: genreIds,
            runtime_minutes: ep.runtime || null,
            air_date: ep.air_date || null,
          });
        }
      });
      await new Promise((r) => setTimeout(r, 60));
    } catch {
      // saison indisponible sur TMDB, on continue avec les autres
    }
  }

  if (toInsert.length) await DB.bulkInsertDiary(toInsert);
  toast(`${toInsert.length} épisode(s) marqué(s) comme vus.`, "success");
}

// Fiche série : saisons en accordéon. Chaque saison est un bloc replié (en-tête
// = titre, compteur vus/total, coche de saison) ; ses épisodes ne sont chargés
// qu'à la première ouverture. `selectedSeason` = la saison dépliée au départ.
async function renderSeasonsInto(container, tvId, numberOfSeasons, title, posterPath, genreIds, selectedSeason = 1, suppressPeek = false, seasonsMeta = null) {
  if (!numberOfSeasons) {
    container.innerHTML = "";
    return;
  }
  container.innerHTML = skeletonEpisodeRowsHTML(8);
  try {
    const seasonNumbers = seasonsMeta?.length
      ? seasonsMeta.map((s) => s.season_number)
      : Array.from({ length: numberOfSeasons }, (_, i) => i + 1);
    const openSeason = seasonNumbers.includes(selectedSeason) ? selectedSeason : seasonNumbers[0];
    lastViewedSeason[tvId] = openSeason;

    // ponytail: avant le chargement d'une saison, le total vient de TMDB
    // (episode_count, épisodes à venir inclus). Une fois la saison chargée ou
    // cochée, il est recalculé sur les seuls épisodes déjà sortis.
    const seasonTotals = {};
    (seasonsMeta || []).forEach((s) => (seasonTotals[s.season_number] = s.episode_count || 0));
    const isAired = (ep) => !(ep.air_date && ep.air_date > todayLocal());

    const seasonCounts = (n) => {
      const counts = {};
      App.diary
        .filter((e) => String(e.tmdb_id) === String(tvId) && e.media_type === "tv" && e.season === n)
        .forEach((e) => {
          counts[e.episode] = (counts[e.episode] || 0) + 1;
        });
      return counts;
    };
    // done = tous les épisodes (sortis) vus au moins une fois ;
    // times = nombre de fois où la saison entière a été vue (le plus faible
    // compteur parmi ses épisodes).
    const seasonStats = (n) => {
      const counts = seasonCounts(n);
      const watched = Object.keys(counts).length;
      const total = seasonTotals[n] || 0;
      const done = total > 0 && watched >= total;
      const times = done ? Math.min(...Object.values(counts)) : 0;
      return { watched, total, done, times };
    };
    const accEl = (n) => container.querySelector(`.season-acc[data-season="${n}"]`);

    const seasonAccHTML = (n) => {
      const { watched, total, done, times } = seasonStats(n);
      return `
      <div class="season-acc ${n === openSeason ? "season-acc--open" : ""} ${done ? "season-acc--done" : ""}" data-season="${n}">
        <div class="season-acc-head" role="button" tabindex="0" aria-expanded="${n === openSeason}">
          <span class="season-acc-title">Saison ${n}<i data-lucide="chevron-down" class="season-acc-chev"></i></span>
          <span class="episode-rewatch-badge season-acc-badge" ${done && times > 1 ? "" : "hidden"}>×${times}</span>
          <span class="season-acc-count">${total ? `${watched}/${total}` : watched}</span>
          <button class="season-check-toggle ${done ? "is-watched" : ""}" title="${done ? "Revoir ou retirer la saison" : "Marquer la saison comme vue"}" data-season="${n}"><span class="check-icon">${done ? '<i data-lucide="circle-check-big"></i>' : ""}</span></button>
        </div>
        <div class="season-acc-bar"><i style="width:${total ? Math.min(100, (watched / total) * 100) : 0}%"></i></div>
        <div class="season-acc-body"><div class="season-acc-inner"><div class="season-acc-content"></div></div></div>
      </div>`;
    };

    // Met à jour l'en-tête sur place (jamais de innerHTML sur la coche : le
    // switch haptique vit comme frère du span .check-icon).
    const updateSeasonHead = (n) => {
      const acc = accEl(n);
      if (!acc) return;
      const { watched, total, done, times } = seasonStats(n);
      const badge = acc.querySelector(".season-acc-badge");
      badge.hidden = !(done && times > 1);
      badge.textContent = `×${times}`;
      acc.querySelector(".season-acc-count").textContent = total ? `${watched}/${total}` : watched;
      acc.querySelector(".season-acc-bar i").style.width = `${total ? Math.min(100, (watched / total) * 100) : 0}%`;
      acc.classList.toggle("season-acc--done", done);
      const btn = acc.querySelector(".season-check-toggle");
      btn.classList.toggle("is-watched", done);
      btn.title = done ? "Revoir ou retirer la saison" : "Marquer la saison comme vue";
      acc.querySelector(".check-icon").innerHTML = done ? '<i data-lucide="circle-check-big" class="check-pop"></i>' : "";
      if (typeof lucide !== "undefined") lucide.createIcons();
    };

    // Charge (ou recharge sur place) les épisodes d'une saison.
    async function loadSeason(n, { firstLoad = true, peek = true } = {}) {
      const acc = accEl(n);
      const content = acc.querySelector(".season-acc-content");
      if (firstLoad) content.innerHTML = skeletonEpisodeRowsHTML(3);
      try {
        const season = await TMDB.getSeason(tvId, n);
        const airedCount = (season.episodes || []).filter(isAired).length;
        if (airedCount) seasonTotals[n] = airedCount;
        const watchCounts = seasonCounts(n);
        const rows = (season.episodes || [])
          .map((ep) => {
            const count = watchCounts[ep.episode_number] || 0;
            const watched = count > 0;
            return `
        <div class="episode-row ${watched ? "episode-row--watched" : ""}" data-season="${n}" data-episode="${ep.episode_number}" data-runtime="${ep.runtime || ""}" data-air-date="${ep.air_date || ""}">
          <img class="episode-thumb" src="${TMDB.posterUrl(ep.still_path, "w300")}" alt="" loading="lazy" />
          <div class="episode-info">
            <span class="episode-title-row">
              <span class="episode-num">S${n}E${ep.episode_number}</span>
              <span class="episode-title">${escapeHtml(ep.name)}</span>
            </span>
            <span class="episode-date">${ep.air_date ? formatDate(ep.air_date) : ""}</span>
          </div>
          <div class="episode-row-actions">
            ${count > 1 ? `<span class="episode-rewatch-badge">×${count}</span>` : ""}
            ${watched ? `<button class="episode-rewatch-btn" title="Ajouter un revisionnage" data-season="${n}" data-episode="${ep.episode_number}" data-runtime="${ep.runtime || ""}" data-air-date="${ep.air_date || ""}"><i data-lucide="refresh-cw"></i></button>` : ""}
            <button class="episode-check-toggle ${watched ? "is-watched" : ""}" title="${watched ? "Marquer comme non vu" : "Marquer comme vu"}" data-season="${n}" data-episode="${ep.episode_number}" data-runtime="${ep.runtime || ""}" data-air-date="${ep.air_date || ""}"><span class="check-icon">${watched ? '<i data-lucide="circle-check-big"></i>' : ""}</span></button>
          </div>
        </div>`;
          })
          .join("");
        const listHTML = `<div class="episode-list">${rows}</div>`;
        if (firstLoad) revealContent(content, listHTML);
        else content.innerHTML = listHTML;
        acc.dataset.loaded = "1";
        updateSeasonHead(n);

        if (typeof lucide !== "undefined") lucide.createIcons();

        const onDone = () => refreshSeason(n);

        qsa(".episode-check-toggle", content).forEach((btn) => {
          hapticTrigger(btn);
          btn.addEventListener("click", async (e) => {
            e.stopPropagation();
            await toggleEpisodeWatched({
              tmdb_id: Number(tvId),
              title,
              poster_path: posterPath,
              genres: genreIds,
              season: Number(btn.dataset.season),
              episode: Number(btn.dataset.episode),
              runtime_minutes: Number(btn.dataset.runtime) || null,
              seasonEpisodes: season.episodes || [],
            }, btn, onDone);
          });
        });

        qsa(".episode-rewatch-btn", content).forEach((btn) => {
          hapticTrigger(btn);
          btn.addEventListener("click", async (e) => {
            e.stopPropagation();
            await addEpisodeRewatch({
              tmdb_id: Number(tvId),
              title,
              poster_path: posterPath,
              genres: genreIds,
              season: Number(btn.dataset.season),
              episode: Number(btn.dataset.episode),
              runtime_minutes: Number(btn.dataset.runtime) || null,
              air_date: btn.dataset.airDate || null,
            }, onDone);
          });
        });

        // Swipe tactile : gauche = revisionnage (+1), droite = annule le dernier
        // visionnage. N'active chaque direction que si l'état le permet (voir
        // les 3 cas définis avec Jordan : non vu → aucun swipe, vu 1 fois →
        // gauche seul, vu ≥ 2 fois → les deux).
        let firstLeftRow = null;
        let firstRightRow = null;

        qsa(".episode-row", content).forEach((row) => {
          const count = watchCounts[Number(row.dataset.episode)] || 0;
          const rowCtx = {
            tmdb_id: Number(tvId),
            title,
            poster_path: posterPath,
            genres: genreIds,
            season: Number(row.dataset.season),
            episode: Number(row.dataset.episode),
            runtime_minutes: Number(row.dataset.runtime) || null,
            air_date: row.dataset.airDate || null,
            seasonEpisodes: season.episodes || [],
          };

          bindRowSwipe(row, {
            leftLabel: "Revisionnage +1",
            rightLabel: "Annuler le dernier visionnage",
            leftIcon: "refresh-cw",
            rightIcon: "x",
            onSwipeLeft: count >= 1 ? () => addEpisodeRewatch(rowCtx, onDone) : null,
            onSwipeRight: count >= 2 ? () => undoLastEpisodeWatch(rowCtx, onDone) : null,
          });

          if (count >= 1 && !firstLeftRow) firstLeftRow = row;
          if (count >= 2 && !firstRightRow) firstRightRow = row;
        });

        // Hint de découverte, à deux vitesses. La toute première fois qu'une
        // direction est croisée (par utilisateur, via hasSeenSwipeHint) : un
        // hint "complet" qui révèle l'icône + le texte, assez longtemps pour
        // être lu — ça, ça enseigne le geste. Toutes les fois suivantes, à
        // chaque arrivée sur une saison utilisable : un sliver discret, comme
        // un simple rappel que le geste existe. Gauche et droite sont hintés
        // indépendamment, sur la première ligne où chacun est réellement
        // possible (pas forcément la même ligne).
        function observePeek(rowEl, direction, big, delay = 0) {
          if (!rowEl) return;
          const observer = new IntersectionObserver(
            (entries) => {
              if (entries[0].isIntersecting) {
                setTimeout(() => {
                  peekRowSwipe(rowEl, direction, { big });
                  if (big) markSwipeHintSeen(direction);
                }, delay);
                observer.disconnect();
              }
            },
            { threshold: 0.6 }
          );
          observer.observe(rowEl);
        }

        if (peek && !suppressPeek) {
          const bigLeft = !hasSeenSwipeHint("left");
          const bigRight = !hasSeenSwipeHint("right");
          const leftDuration = bigLeft ? 1800 : 420;
          // Si c'est la même ligne des deux côtés, on attend la fin de
          // l'animation gauche avant de démarrer la droite, pour ne pas les
          // superposer.
          const sameRow = firstRightRow && firstRightRow === firstLeftRow;
          const rightDelay = sameRow ? leftDuration + 300 : 0;

          observePeek(firstLeftRow, "left", bigLeft);
          observePeek(firstRightRow, "right", bigRight, rightDelay);
        }

        qsa(".episode-row", content).forEach((row) =>
          row.addEventListener("click", (e) => {
            if (e.target.closest("button")) return;
            location.hash = `#/episode/${tvId}-${row.dataset.season}-${row.dataset.episode}`;
          })
        );
      } catch {
        content.innerHTML = emptyState("Impossible de charger les épisodes de cette saison.");
      }
    }

    // Après une action : recharge sur place les épisodes si la saison est
    // dépliée/chargée (sans rejouer squelette ni peek), sinon juste l'en-tête.
    function refreshSeason(n) {
      if (accEl(n)?.dataset.loaded) return loadSeason(n, { firstLoad: false, peek: false });
      updateSeasonHead(n);
      return Promise.resolve();
    }

    function toggleSeason(n) {
      const acc = accEl(n);
      const willOpen = !acc.classList.contains("season-acc--open");
      acc.classList.toggle("season-acc--open", willOpen);
      acc.querySelector(".season-acc-head").setAttribute("aria-expanded", String(willOpen));
      if (willOpen) {
        lastViewedSeason[tvId] = n;
        if (!acc.dataset.loaded) loadSeason(n);
      }
    }

    // Coche de saison. Saison non complète : marque les épisodes sortis
    // manquants (toast "Annuler" si la saison était partielle, car "Retirer"
    // ne saurait pas restaurer l'état d'avant). Saison complète : choix
    // "Revoir" (+1 par épisode) / "Retirer" (−1 par épisode).
    async function onSeasonCheck(n, btn) {
      if (btn.dataset.busy) return;
      btn.dataset.busy = "1";
      try {
        const season = await TMDB.getSeason(tvId, n);
        const aired = (season.episodes || []).filter(isAired);
        if (!aired.length) return;
        seasonTotals[n] = aired.length;
        const today = todayLocal();
        const baseCtx = { tmdb_id: Number(tvId), title, poster_path: posterPath, genres: genreIds, season: n };
        const counts = seasonCounts(n);
        const missing = aired.filter((ep) => !counts[ep.episode_number]);

        if (missing.length) {
          const wasPartial = missing.length < aired.length;
          const { rows } = await DB.bulkInsertDiary(missing.map((ep) => buildEpisodeEntry(baseCtx, today, { ep })));
          await App.refreshSilently();
          await refreshSeason(n);
          if (wasPartial) {
            toast(`${missing.length} épisode${missing.length > 1 ? "s" : ""} marqué${missing.length > 1 ? "s" : ""} comme vu${missing.length > 1 ? "s" : ""} 🎟️`, "ticket", {
              actionLabel: "Annuler",
              onAction: async () => {
                try {
                  await DB.deleteDiaryEntries(rows.map((r) => r.id));
                  await App.refreshSilently();
                  await refreshSeason(n);
                } catch (err) {
                  toast(err.message, "error");
                }
              },
            });
          } else {
            toast(`Saison ${n} marquée comme vue 🎟️`, "ticket");
          }
          return;
        }

        const { times } = seasonStats(n);
        const choice = await showSeasonChoice(n, times);
        if (!choice) return;

        if (choice === "rewatch") {
          await DB.bulkInsertDiary(aired.map((ep) => buildEpisodeEntry(baseCtx, today, { rewatch: true, ep })));
          await App.refreshSilently();
          await refreshSeason(n);
          toast(`Saison ${n} : revisionnage ajouté 🎟️`, "ticket");
          return;
        }

        // "Retirer" : supprime le dernier visionnage de chaque épisode de la
        // saison (même logique que undoLastEpisodeWatch, id en tiebreaker).
        const byEpisode = {};
        App.diary
          .filter((e) => String(e.tmdb_id) === String(tvId) && e.media_type === "tv" && e.season === n)
          .forEach((e) => (byEpisode[e.episode] = byEpisode[e.episode] || []).push(e));
        const toDelete = Object.values(byEpisode).map(
          (list) =>
            list.sort(
              (a, b) => (b.created_at || "").localeCompare(a.created_at || "") || String(b.id).localeCompare(String(a.id))
            )[0]
        );
        await DB.deleteDiaryEntries(toDelete.map((e) => e.id));
        await App.refreshSilently();
        await refreshSeason(n);
        toast(times > 1 ? `Saison ${n} : un visionnage retiré.` : `Saison ${n} marquée comme non vue.`, "success", {
          actionLabel: "Annuler",
          onAction: async () => {
            try {
              // Réinsertion telle quelle (sans l'ancien id, régénéré par Supabase).
              await DB.bulkInsertDiary(toDelete.map(({ id, ...rest }) => rest));
              await App.refreshSilently();
              await refreshSeason(n);
              toast(`Saison ${n} restaurée.`, "success");
            } catch (err) {
              toast(err.message, "error");
            }
          },
        });
      } catch (err) {
        toast(err.message, "error");
      } finally {
        delete btn.dataset.busy;
      }
    }

    revealContent(
      container,
      `
      <div class="seasons-block">
        <div class="seasons-header">
          <h2>Épisodes</h2>
        </div>
        <div class="season-acc-list">${seasonNumbers.map(seasonAccHTML).join("")}</div>
      </div>`
    );

    if (typeof lucide !== "undefined") lucide.createIcons();

    seasonNumbers.forEach((n) => {
      const head = accEl(n).querySelector(".season-acc-head");
      head.addEventListener("click", (e) => {
        if (e.target.closest(".season-check-toggle")) return;
        toggleSeason(n);
      });
      head.addEventListener("keydown", (e) => {
        if (e.target !== head || (e.key !== "Enter" && e.key !== " ")) return;
        e.preventDefault();
        toggleSeason(n);
      });
      const checkBtn = head.querySelector(".season-check-toggle");
      hapticTrigger(checkBtn);
      checkBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        onSeasonCheck(n, checkBtn);
      });
    });

    await loadSeason(openSeason, { peek: !suppressPeek });
  } catch {
    container.innerHTML = emptyState("Impossible de charger les épisodes de cette saison.");
  }
}

// Construit une entrée de journal "épisode" à partir d'un ctx de série.
//   watchedDate : passée par l'appelant (un lot d'entrées partage la même date)
//   rewatch     : true pour un revisionnage
//   ep          : épisode TMDB à logger à la place de celui du ctx (rattrapage
//                 des épisodes précédents) ; ses runtime/air_date sont utilisés
function buildEpisodeEntry(ctx, watchedDate, { rewatch = false, ep = null } = {}) {
  return {
    user_id: App.session.user.id,
    tmdb_id: ctx.tmdb_id,
    media_type: "tv",
    title: ctx.title,
    poster_path: ctx.poster_path,
    season: ctx.season,
    episode: ep ? ep.episode_number : ctx.episode,
    watched_date: watchedDate,
    rating: null,
    rewatch,
    note: null,
    genres: ctx.genres || [],
    runtime_minutes: ep ? ep.runtime || null : ctx.runtime_minutes,
    air_date: (ep ? ep.air_date : ctx.air_date) || null,
  };
}

// Une action ne repart pas tant que la précédente (même clé) n'est pas
// terminée, refresh compris : un double appui lisait App.diary encore vide
// et créait deux entrées pour un seul visionnage.
const actionsInFlight = new Set();
async function runOnce(key, action) {
  if (actionsInFlight.has(key)) return;
  actionsInFlight.add(key);
  try {
    await action();
  } finally {
    actionsInFlight.delete(key);
  }
}

// Coche rapide : ajoute une entrée si l'épisode n'est pas vu, ou retire
// TOUTES les entrées (y compris les revisionnages) si on décoche.
function toggleEpisodeWatched(ctx, btnEl, onDone) {
  return runOnce(`tv_${ctx.tmdb_id}_${ctx.season}_${ctx.episode}`, () =>
    toggleEpisodeWatchedNow(ctx, btnEl, onDone)
  );
}

async function toggleEpisodeWatchedNow(ctx, btnEl, onDone) {
  // Hors du bloc try, pour pouvoir annuler la mise à jour optimiste des
  // épisodes rattrapés en cas d'échec de la requête (cf. catch plus bas).
  let catchUpListEl = null;
  let catchUpEpisodes = [];
  const existing = App.diary.filter(
    (e) =>
      String(e.tmdb_id) === String(ctx.tmdb_id) &&
      e.media_type === "tv" &&
      e.season === ctx.season &&
      e.episode === ctx.episode
  );
  try {
    if (existing.length === 0) {
      const watchedEpisodes = new Set(
        App.diary
          .filter(
            (e) =>
              String(e.tmdb_id) === String(ctx.tmdb_id) &&
              e.media_type === "tv" &&
              e.season === ctx.season
          )
          .map((e) => e.episode)
      );

      const missingEpisodes = (ctx.seasonEpisodes || []).filter(
        (ep) =>
          ep.episode_number < ctx.episode &&
          !watchedEpisodes.has(ep.episode_number)
      );

      let markPrevious = false;

      if (missingEpisodes.length > 0) {
        markPrevious = await showConfirm(
          `Marquer également les ${missingEpisodes.length} épisode${missingEpisodes.length > 1 ? "s" : ""} précédent${missingEpisodes.length > 1 ? "s" : ""} comme vus ?`,
          {
            confirmLabel: "Oui",
            cancelLabel: "Non",
          }
        );
      }

      const today = todayLocal();

      // Mise à jour optimiste : la coche apparaît tout de suite, avant
      // même que la requête Supabase ne parte.
      if (btnEl) setEpisodeCheckVisual(btnEl, true);

      if (markPrevious) {
        // Même mise à jour optimiste, étendue à toutes les lignes des
        // épisodes précédents rattrapés — sinon seule la ligne cliquée
        // se coche à l'écran tant qu'on ne revient pas sur la saison
        // (App.refreshSilently() met à jour les données, pas le DOM).
        catchUpListEl = btnEl?.closest(".episode-list");
        catchUpEpisodes = missingEpisodes;
        catchUpEpisodes.forEach((ep) => {
          const rowBtn = catchUpListEl?.querySelector(
            `.episode-check-toggle[data-episode="${ep.episode_number}"]`
          );
          if (rowBtn) setEpisodeCheckVisual(rowBtn, true);
        });

        await DB.bulkInsertDiary([
          ...missingEpisodes.map((ep) => buildEpisodeEntry(ctx, today, { ep })),
          buildEpisodeEntry(ctx, today),
        ]);

        toast(`${missingEpisodes.length + 1} épisodes marqués comme vus 🎟️`, "ticket");
      } else {
        await DB.addDiaryEntry(buildEpisodeEntry(ctx, today));

        // Pas d'"Annuler" ici : décocher reproduit exactement la même
        // action (deleteDiaryEntries), donc le geste existe déjà à portée
        // de main. L'undo garde sa vraie valeur sur le retrait (branche
        // ci-dessous), où reproduire l'état perdu n'est pas trivial.
        toast("Épisode marqué comme vu 🎟️", "ticket");
      }
    } else {
      // Décocher un épisode retire TOUT son historique (visionnage +
      // revisionnages) d'un coup. Pour un simple visionnage, rien à
      // perdre : coche rapide, undo suffisant en filet de sécurité. Pour
      // plusieurs, on demande confirmation avant — même réflexe que pour
      // "marquer les épisodes précédents" — plutôt que de compter
      // uniquement sur l'undo après coup.
      const hasRewatches = existing.length > 1;
      if (hasRewatches) {
        const confirmed = await showConfirm(
          `Cet épisode a été regardé ${existing.length} fois. Tout retirer ?`,
          {
            confirmLabel: "Oui, tout retirer",
            cancelLabel: "Annuler",
            hint: isTouchDevice() ? "Pour ne retirer que le dernier visionnage, swipe la ligne vers la droite." : "",
          }
        );
        if (!confirmed) return;
      }

      if (btnEl) setEpisodeCheckVisual(btnEl, false);
      const deletedIds = existing.map((e) => e.id);
      await DB.deleteDiaryEntries(deletedIds);
      toast(
        hasRewatches
          ? `Épisode et ${existing.length - 1} revisionnage(s) retirés.`
          : "Épisode marqué comme non vu.",
        "success",
        {
          actionLabel: "Annuler",
          onAction: async () => {
            try {
              // On réinsère les entrées supprimées telles quelles (sans leur
              // ancien id, régénéré par Supabase à l'insertion).
              const restored = existing.map(({ id, ...rest }) => rest);
              await DB.bulkInsertDiary(restored);
              if (btnEl) setEpisodeCheckVisual(btnEl, true);
              await App.refreshSilently();
              // Même besoin qu'à la suppression initiale : redessiner
              // complètement plutôt que de compter sur la seule coche, pour
              // que badge de revisionnages et disponibilité du swipe
              // redeviennent justes immédiatement, sans refresh manuel.
              if (onDone) onDone();
              toast(hasRewatches ? "Épisode et revisionnages restaurés." : "Épisode restauré.", "success");
            } catch (err) {
              toast(err.message, "error");
            }
          },
        }
      );
    }
    // Attendu (et non fire-and-forget) : App.diary doit être à jour avant
    // que l'appelant ne recalcule l'UI (refreshEpisodeDetailUI, etc.), sinon
    // il travaille sur des données obsolètes et le bouton ne change pas.
    await App.refreshSilently();
    // Si l'appelant fournit onDone (ex: renderSeasonsInto), on redessine
    // complètement plutôt que de compter sur la seule mise à jour visuelle
    // de la coche — nécessaire pour que le badge de revisionnages et la
    // disponibilité du swipe (recalculée à chaque rendu) restent justes.
    if (onDone) onDone();
  } catch (err) {
    // Échec : on annule la coche optimiste posée juste avant, y compris
    // celle des épisodes précédents rattrapés le cas échéant.
    if (btnEl) setEpisodeCheckVisual(btnEl, existing.length > 0);
    catchUpEpisodes.forEach((ep) => {
      const rowBtn = catchUpListEl?.querySelector(
        `.episode-check-toggle[data-episode="${ep.episode_number}"]`
      );
      if (rowBtn) setEpisodeCheckVisual(rowBtn, false);
    });
    toast(err.message, "error");
  }
}

// Bascule visuellement une coche d'épisode sans toucher au réseau.
function setEpisodeCheckVisual(btnEl, watched) {
  btnEl.classList.toggle("is-watched", watched);
  btnEl.title = watched ? "Marquer comme non vu" : "Marquer comme vu";
  btnEl.closest(".episode-row")?.classList.toggle("episode-row--watched", watched);

  // On ne touche qu'au span interne (.check-icon), jamais au bouton
  // lui-même : le switch invisible de hapticTrigger() vit comme frère de
  // ce span, à l'abri de toute mise à jour visuelle.
  const iconWrap = btnEl.querySelector(".check-icon");
  if (iconWrap) {
    iconWrap.innerHTML = watched ? '<i data-lucide="circle-check-big" class="check-pop"></i>' : "";
    if (typeof lucide !== "undefined") lucide.createIcons();
  }
}

// Retire uniquement le DERNIER visionnage d'un épisode (contrairement à
// toggleEpisodeWatched, utilisé par la coche rapide, qui efface tout).
async function undoLastEpisodeWatch(ctx, onDone) {
  const existing = App.diary
    .filter(
      (e) =>
        String(e.tmdb_id) === String(ctx.tmdb_id) &&
        e.media_type === "tv" &&
        e.season === ctx.season &&
        e.episode === ctx.episode
    )
    .sort((a, b) => (b.created_at || "").localeCompare(a.created_at || ""));

  if (existing.length === 0) return;

  try {
    await DB.deleteDiaryEntries([existing[0].id]);
    App.diary = App.diary.filter((e) => e.id !== existing[0].id);
    toast(
      existing.length > 1 ? "Dernier visionnage annulé." : "Épisode marqué comme non vu.",
      "success"
    );
    // Même bug que côté film : App.library doit être reconstruit avant
    // d'appeler onDone() (refreshEpisodeDetailUI), sinon il travaille sur
    // des données obsolètes.
    await App.refreshSilently();
    if (onDone) onDone();
  } catch (err) {
    toast(err.message, "error");
  }
}

// Ajoute un revisionnage (rewatch) pour un épisode déjà vu.
function addEpisodeRewatch(ctx, onDone) {
  return runOnce(`tv_${ctx.tmdb_id}_${ctx.season}_${ctx.episode}`, () =>
    addEpisodeRewatchNow(ctx, onDone)
  );
}

async function addEpisodeRewatchNow(ctx, onDone) {
  try {
    const entry = buildEpisodeEntry(ctx, todayLocal(), { rewatch: true });
    // La ligne renvoyée porte id et created_at : sans eux, "annuler le dernier
    // visionnage" supprimait l'original à la place du revisionnage.
    App.diary.push(await DB.addDiaryEntry(entry));
    toast("Revisionnage ajouté 🎟️", "ticket");
    await App.refreshSilently();
    if (onDone) onDone();
  } catch (err) {
    toast(err.message, "error");
  }
}

// ---------- OUVERTURE / FERMETURE DE MODALE (fondu + scale) ----------
// Toutes les modales génériques (.modal-overlay > .modal) passent par ces
// deux fonctions pour une transition d'ouverture/fermeture cohérente. La
// classe modal-overlay--visible porte la transition CSS (style.css).
function showModalOverlay(overlay) {
  document.body.appendChild(overlay);
  requestAnimationFrame(() => overlay.classList.add("modal-overlay--visible"));
}
function closeModalOverlay(overlay) {
  overlay.classList.remove("modal-overlay--visible");
  setTimeout(() => overlay.remove(), 200);
}

// ---------- CONFIRM MODAL (générique) ----------
function showConfirm(message, { confirmLabel = "Oui", cancelLabel = "Non", hint = "" } = {}) {
  return new Promise((resolve) => {
    const overlay = document.createElement("div");
    overlay.className = "modal-overlay";
    overlay.innerHTML = `
      <div class="modal modal--confirm">
        <p class="modal-confirm-text">${escapeHtml(message)}</p>
        ${hint ? `<p class="modal-confirm-hint">${escapeHtml(hint)}</p>` : ""}
        <div class="modal-actions">
          <button id="confirm-no" class="btn btn--ghost">${escapeHtml(cancelLabel)}</button>
          <button id="confirm-yes" class="btn btn--accent">${escapeHtml(confirmLabel)}</button>
        </div>
      </div>
    `;
    showModalOverlay(overlay);
    const close = (result) => {
      closeModalOverlay(overlay);
      resolve(result);
    };
    overlay.querySelector("#confirm-no").addEventListener("click", () => close(false));
    overlay.querySelector("#confirm-yes").addEventListener("click", () => close(true));
    overlay.addEventListener("click", (e) => e.target === overlay && close(false));
  });
}

// ---------- CHOIX SUR UNE SAISON COMPLÈTE (revoir / retirer) ----------
// Renvoie "rewatch", "remove" ou null (fermé en tapant à côté).
function showSeasonChoice(season, times) {
  return new Promise((resolve) => {
    const overlay = document.createElement("div");
    overlay.className = "modal-overlay";
    overlay.innerHTML = `
      <div class="modal modal--confirm">
        <p class="modal-confirm-text">Saison ${season} ${times > 1 ? `vue ${times} fois` : "vue en entier"}. Que veux-tu faire ?</p>
        <p class="modal-confirm-hint">Revoir : ×${times + 1} · Retirer : ${times > 1 ? `×${times - 1}` : "non vue"}</p>
        <div class="modal-actions">
          <button id="season-choice-remove" class="btn btn--ghost">Retirer</button>
          <button id="season-choice-rewatch" class="btn btn--accent">Revoir</button>
        </div>
      </div>
    `;
    showModalOverlay(overlay);
    const close = (result) => {
      closeModalOverlay(overlay);
      resolve(result);
    };
    overlay.querySelector("#season-choice-remove").addEventListener("click", () => close("remove"));
    overlay.querySelector("#season-choice-rewatch").addEventListener("click", () => close("rewatch"));
    overlay.addEventListener("click", (e) => e.target === overlay && close(null));
  });
}

// ---------- CHOIX DU FORMAT DE PARTAGE (ticket classique / story 9:16) ----------
// Renvoie "ticket", "story" ou null (annulé) via une modale à deux options.
function showShareFormatPicker() {
  return new Promise((resolve) => {
    const overlay = document.createElement("div");
    overlay.className = "modal-overlay";
    overlay.innerHTML = `
      <div class="modal modal--confirm">
        <p class="modal-confirm-text">Quel format veux-tu utiliser ?</p>
        <div class="modal-actions modal-actions--stacked">
          <button id="share-format-ticket" class="btn btn--primary">Ticket classique (bannière)</button>
          <button id="share-format-story" class="btn btn--primary">Story Instagram (vertical)</button>
        </div>
      </div>
    `;
    showModalOverlay(overlay);
    const close = (result) => {
      closeModalOverlay(overlay);
      resolve(result);
    };
    overlay.querySelector("#share-format-ticket").addEventListener("click", () => close("ticket"));
    overlay.querySelector("#share-format-story").addEventListener("click", () => close("story"));
    overlay.addEventListener("click", (e) => e.target === overlay && close(null));
  });
}

// ---------- LIBRARY ----------
let libraryFilter = "all"; // "all" | "movie" | "tv"

function libraryNavBar(active) {
  return `
    <div class="library-filters">
      <a href="#/library" class="filter-btn ${active === "all" ? "filter-btn--active" : ""}" data-filter="all">Tout</a>
      <a href="#/library" class="filter-btn ${active === "movie" ? "filter-btn--active" : ""}" data-filter="movie">Films</a>
      <a href="#/library" class="filter-btn ${active === "tv" ? "filter-btn--active" : ""}" data-filter="tv">Séries</a>
      <a href="#/upcoming" class="filter-btn ${active === "upcoming" ? "filter-btn--active" : ""}">À venir</a>
    </div>`;
}

function libraryTemplate(library) {
  const filterBar = libraryNavBar(libraryFilter);

  // Tri explicite par dernier visionnage, appliqué à chaque rendu : ça
  // garantit un ordre identique entre l'affichage immédiat (this.library
  // trié par updated_at côté Supabase) et celui après LibraryBuilder.rebuild()
  // (ordonné selon le journal) — sans ce tri commun, les deux critères
  // divergent et ça provoque un flash de réorganisation au chargement.
  const sorted = [...library].sort((a, b) => {
    const dateCompare = (b.last_watched_date || "").localeCompare(a.last_watched_date || "");
    if (dateCompare !== 0) return dateCompare;
    return (a.title || "").localeCompare(b.title || "");
  });

  const filtered = libraryFilter === "all" ? sorted : sorted.filter((l) => l.media_type === libraryFilter);

  if (!library.length) return emptyState("Ta bibliothèque est vide pour l'instant — va chercher une série ou un film.");
  if (!filtered.length) return filterBar + emptyState("Rien dans cette catégorie pour l'instant.");

  const groups = ["watching", "watchlist", "completed", "dropped"];
  const labels = { watching: "En cours", watchlist: "À voir", completed: "Terminé", dropped: "Abandonné" };
  const groupsHTML = groups
    .map((g) => {
      // Tri appliqué au même endroit à chaque rendu (voir plus haut pour le
      // contexte du flash) : "À voir" n'a jamais de last_watched_date, donc
      // on trie par date d'ajout plutôt que par dernier visionnage. Les
      // autres groupes suivent le dernier visionnage, avec le titre en
      // tie-break pour un ordre stable en cas d'égalité.
      const items = filtered
        .filter((l) => l.status === g)
        .sort((a, b) => {
          if (g === "watchlist") {
            return (b.added_at || b.first_watched_date || "").localeCompare(a.added_at || a.first_watched_date || "");
          }
          const dateCompare = (b.last_watched_date || "").localeCompare(a.last_watched_date || "");
          if (dateCompare !== 0) return dateCompare;
          return (a.title || "").localeCompare(b.title || "");
        });
      if (!items.length) return "";
      return `
        <section class="library-group">
          <h2>${labels[g]} <span class="muted">(${items.length})</span></h2>
          <div class="grid">
            ${items
              .map((l) => {
                const showProgress = l.media_type === "tv" && l.total_episodes > 0;
                const clampedWatched = showProgress ? Math.min(l.watched_episodes, l.total_episodes) : 0;
                return `
              <div class="poster-card" data-id="${l.tmdb_id}" data-type="${l.media_type}" data-lib-id="${l.id}">
                <img src="${TMDB.posterUrl(l.poster_path)}" alt="${escapeHtml(l.title)}" loading="lazy" />
                ${isFavoriteItem(l.tmdb_id, l.media_type) ? `<span class="poster-card-favorite" aria-hidden="true"><i data-lucide="heart"></i></span>` : ""}
                ${
                  showProgress
                    ? `<div class="poster-card-progress" title="${clampedWatched}/${l.total_episodes} épisodes">
                        <div class="poster-card-progress-fill" style="width:${l.progress}%"></div>
                      </div>`
                    : ""
                }
                <div class="poster-card-info">
                  <span class="poster-card-title">${escapeHtml(l.title)}</span>
                  <button class="remove-btn" data-lib-id="${l.id}" title="Retirer">✕</button>
                </div>
                ${showProgress ? `<span class="poster-card-progress-label">${clampedWatched}/${l.total_episodes} épisodes</span>` : ""}
              </div>`;
              })
              .join("")}
          </div>
        </section>`;
    })
    .join("");

  return filterBar + groupsHTML;
}

let activePosterDock = null;
let activeDockCloser = null; // référence au closeDock() de bindPosterLongPress en cours, voir le guard anti tap-sur-poster dans bindLibraryEvents
let pendingWatchPrefetch = null; // { key, promise } — voir prefetchDockWatchAction()

const POSTER_DOCK_ACTIONS = [
  { id: "watched", icon: "check", label: "Marquer vu" },
  { id: "rate", icon: "star", label: "Noter" },
  { id: "status", icon: "list", label: "Changer le statut" },
];

// Cherche le prochain épisode non vu à partir de la saison la plus avancée
// déjà atteinte (même logique que progressSeason en fiche détail : si un
// rewatch intégral est actif, ne compte que les épisodes revus depuis
// rewatch_started_at). Retourne aussi seasonEpisodes pour pouvoir appeler
// toggleEpisodeWatched() sans reformuler la logique de rattrapage qu'elle
// gère déjà. Renvoie null si tout est déjà vu.
async function findNextUnwatchedEpisode(item) {
  const tvId = item.tmdb_id;
  const totalSeasons = item.total_seasons || 1;
  const rewatchStartedAt = item.rewatch_started_at || null;
  const entries = App.diary.filter(
    (e) => String(e.tmdb_id) === String(tvId) && e.media_type === "tv"
  );
  const relevant = rewatchStartedAt
    ? entries.filter((e) => e.created_at && e.created_at >= rewatchStartedAt)
    : entries;
  const watchedKeys = new Set(relevant.map((e) => `${e.season}x${e.episode}`));
  const startSeason = relevant.length
    ? Math.min(Math.max(...relevant.map((e) => e.season || 1)), totalSeasons)
    : 1;

  for (let s = startSeason; s <= totalSeasons; s++) {
    let season;
    try {
      season = await TMDB.getSeason(tvId, s);
    } catch {
      return null; // saison indisponible côté TMDB : pas d'action plutôt qu'un crash
    }
    const episodes = season.episodes || [];
    // Un épisode pas encore diffusé ne peut pas être "vu" (même règle que la
    // coche de saison) : sans cette garde, l'appui long cochait l'épisode à venir.
    const today = todayLocal();
    const next = episodes.find(
      (ep) =>
        !watchedKeys.has(`${s}x${ep.episode_number}`) && !(ep.air_date && ep.air_date > today)
    );
    if (next) {
      return {
        season: s,
        episode: next.episode_number,
        runtime: next.runtime || null,
        air_date: next.air_date || null,
        seasonEpisodes: episodes,
      };
    }
  }
  return null; // tout est déjà vu
}

// Genres, durée et date de sortie viennent de TMDB (la bibliothèque ne les
// stocke pas) : sans eux, un visionnage logué depuis le dock n'apparaissait
// dans aucun genre des stats. En cas d'échec TMDB, on logue quand même sans.
async function dockWorkDetails(mediaType, tmdbId) {
  try {
    const data = mediaType === "movie" ? await TMDB.getMovie(tmdbId) : await TMDB.getTv(tmdbId);
    return {
      genres: (data.genres || []).map((g) => String(g.id)),
      runtime: data.runtime || null,
      releaseDate: data.release_date || null,
    };
  } catch {
    return { genres: [], runtime: null, releaseDate: null };
  }
}

// Déclenché dès le pointerdown (voir onPressStart dans bindPosterLongPress) :
// lance le fetch TMDB pendant les ~500ms du hold, pour que le repère
// "S2E5" soit prêt dès l'ouverture du dock plutôt que de la faire attendre.
// Rien à précharger pour un film — log direct, sans fetch.
function prefetchDockWatchAction(card) {
  const tmdbId = card.dataset.id;
  const mediaType = card.dataset.type;
  if (mediaType !== "tv") {
    pendingWatchPrefetch = null;
    return;
  }
  const item = App.library.find(
    (l) => String(l.tmdb_id) === String(tmdbId) && l.media_type === "tv"
  );
  if (!item) {
    pendingWatchPrefetch = null;
    return;
  }
  pendingWatchPrefetch = { key: `tv_${tmdbId}`, promise: findNextUnwatchedEpisode(item) };
}

// Dock contextuel (étape 3) : structure identique à l'étape 2, mais
// l'action "Marquer vu" est maintenant branchée. Noter/Changer le statut
// restent inertes (étapes 4 et 5).
function renderPosterDock(card, closeDock) {
  activeDockCloser = closeDock;
  const tmdbId = card.dataset.id;
  const mediaType = card.dataset.type;
  const item = App.library.find(
    (l) => String(l.tmdb_id) === String(tmdbId) && l.media_type === mediaType
  );

  const rect = card.getBoundingClientRect();
  const dock = document.createElement("div");
  dock.className = "poster-dock";
  dock.style.left = `${rect.left + rect.width / 2}px`;
  dock.style.top = `${rect.top}px`;

  const radius = 70;
  const angles = [-50, 0, 50]; // degrés depuis la verticale : arc au-dessus de la carte
  dock.innerHTML = POSTER_DOCK_ACTIONS.map((action, i) => {
    const rad = (angles[i] * Math.PI) / 180;
    const x = (radius * Math.sin(rad)).toFixed(1);
    const y = (-radius * Math.cos(rad)).toFixed(1);
    const sublabel = action.id === "watched" && mediaType === "tv" ? `<span class="poster-dock-sublabel"></span>` : "";
    return `
      <button type="button" class="poster-dock-btn" data-action="${action.id}"
        style="--dock-x:${x}px; --dock-y:${y}px; animation-delay:${i * 50}ms"
        aria-label="${action.label}">
        <i data-lucide="${action.icon}"></i>
        ${sublabel}
      </button>`;
  }).join("");

  document.body.appendChild(dock);
  if (typeof lucide !== "undefined") lucide.createIcons();
  activePosterDock = dock;

  const watchedBtn = dock.querySelector('[data-action="watched"]');
  let nextEpisode = null; // rempli une fois le prefetch résolu (séries uniquement)

  if (item && mediaType === "tv") {
    const key = `tv_${tmdbId}`;
    const prefetch = pendingWatchPrefetch?.key === key ? pendingWatchPrefetch.promise : findNextUnwatchedEpisode(item);
    prefetch.then((next) => {
      nextEpisode = next;
      const sublabelEl = watchedBtn?.querySelector(".poster-dock-sublabel");
      if (!sublabelEl) return;
      if (next) {
        sublabelEl.textContent = `S${next.season}E${next.episode}`;
      } else {
        watchedBtn.classList.add("poster-dock-btn--disabled");
        watchedBtn.setAttribute("aria-label", "Tout est déjà vu");
      }
    });
  }

  // Étape 4 : remplace le contenu du dock (les 3 icônes) par une rangée de
  // 5 étoiles, en réutilisant telles quelles les classes .rating-star de la
  // fiche détail pour rester visuellement cohérent. Échelle 0-10 en base
  // (n * 2, comme DB.setWorkRating l'attend) ; retap sur l'étoile déjà
  // posée = suppression, même règle qu'ailleurs dans l'app.
  function renderPosterDockRating() {
    const rawRating = mediaType === "tv" ? item?.series_rating : item?.avg_rating;
    let currentRating = rawRating != null ? Math.round(rawRating / 2) : 0;

    dock.innerHTML = `<div class="poster-dock-rating-row" style="width:${rect.width}px">${[1, 2, 3, 4, 5]
      .map((n) => {
        const filled = n <= currentRating;
        return `<button type="button" class="rating-star ${filled ? "rating-star--filled" : ""}" data-value="${n}" aria-label="${n} étoile${n > 1 ? "s" : ""}"><span class="rating-star-glyph">${filled ? "★" : "☆"}</span></button>`;
      })
      .join("")}</div>`;

    const starEls = qsa(".rating-star", dock);
    const applyPreview = (value) => {
      starEls.forEach((s) => {
        const filled = Number(s.dataset.value) <= value;
        s.classList.toggle("rating-star--filled", filled);
        const glyph = s.querySelector(".rating-star-glyph");
        if (glyph) glyph.textContent = filled ? "★" : "☆";
      });
    };

    starEls.forEach((starBtn) => {
      const value = Number(starBtn.dataset.value);
      starBtn.addEventListener("click", async (e) => {
        e.stopPropagation();
        // La note d'un film est portée par ses visionnages : sans visionnage,
        // setWorkRating n'écrirait rien alors que le toast annoncerait le contraire.
        const isUnwatchedMovie =
          mediaType === "movie" &&
          !App.diary.some((d) => d.media_type === "movie" && String(d.tmdb_id) === String(tmdbId));
        if (isUnwatchedMovie) {
          toast("Marque d'abord ce film comme vu pour le noter.");
          return;
        }
        const isRemoving = currentRating === value;
        const nextValue = isRemoving ? 0 : value;
        applyPreview(nextValue);
        if (!isRemoving) {
          popElement(starBtn.querySelector(".rating-star-glyph"));
          burstFromElement(starBtn, "--mustard");
        }
        currentRating = nextValue;

        try {
          const ratingValue = isRemoving ? null : nextValue * 2;
          await DB.setWorkRating(App.session.user.id, Number(tmdbId), mediaType, ratingValue);
          toast(isRemoving ? "Note retirée" : "Note enregistrée ⭐", "success");
          await App.refreshSilently();
          App.route();
        } catch (err) {
          toast(err.message, "error");
        }
        // Petit délai pour laisser voir le pop avant de tout refermer.
        setTimeout(closeDock, 220);
      });
    });
  }

  // Étape 5 : remplace le contenu du dock par un mini-picker des 4 statuts.
  // Même logique de rewatch que les pilules de statut de la fiche détail
  // (voir setStatus) — un nouveau rewatch ne démarre que depuis
  // "Terminé" et seulement si aucun rewatch n'est déjà en pause, jamais
  // effacé manuellement. Pas de confirmation "tout marquer" ici (hors
  // scope d'un changement de statut rapide depuis la grille) : équivalent
  // au choix "Non, juste le statut" du menu déroulant.
  function renderPosterDockStatus() {
    const currentStatus = item?.status || "";
    const statuses = [
      { id: "watchlist", label: "À voir" },
      { id: "watching", label: "En cours" },
      { id: "completed", label: "Terminé" },
      { id: "dropped", label: "Abandonné" },
    ];

    dock.innerHTML = `<div class="poster-dock-status-row">${statuses
      .map(
        (s) =>
          `<button type="button" class="poster-dock-status-btn ${s.id === currentStatus ? "poster-dock-status-btn--active" : ""}" data-status="${s.id}">${s.label}</button>`
      )
      .join("")}</div>`;

    qsa(".poster-dock-status-btn", dock).forEach((statusBtn) => {
      statusBtn.addEventListener("click", async (e) => {
        e.stopPropagation();
        const newStatus = statusBtn.dataset.status;
        if (newStatus === currentStatus) {
          closeDock();
          return;
        }

        const startingNewRewatch =
          newStatus === "watching" &&
          mediaType === "tv" &&
          currentStatus === "completed" &&
          !item?.rewatch_started_at;

        try {
          await DB.upsertLibraryItem({
            user_id: App.session.user.id,
            tmdb_id: Number(tmdbId),
            media_type: mediaType,
            title: item.title,
            poster_path: item.poster_path,
            status: newStatus,
            ...(startingNewRewatch ? { rewatch_started_at: new Date().toISOString() } : {}),
            updated_at: new Date().toISOString(),
          });
          toast("Statut mis à jour", "success");
          await App.refreshSilently();
          App.route();
        } catch (err) {
          toast(err.message, "error");
        }
        closeDock();
      });
    });
  }

  let dockActionStarted = false;
  dock.addEventListener("click", async (e) => {
    const btn = e.target.closest(".poster-dock-btn");
    if (!btn || btn.classList.contains("poster-dock-btn--disabled")) return;
    const action = btn.dataset.action;

    if (action === "rate") {
      renderPosterDockRating(); // le dock reste ouvert, contenu remplacé
      return;
    }

    if (action === "status") {
      if (item) renderPosterDockStatus(); // le dock reste ouvert, contenu remplacé
      else closeDock();
      return;
    }

    if (action === "watched") {
      if (dockActionStarted) return;
      dockActionStarted = true; // le dock est refermé à la fin, jamais réutilisé
      try {
        if (mediaType === "movie") {
          const details = await dockWorkDetails("movie", tmdbId);
          await DB.addDiaryEntry({
            user_id: App.session.user.id,
            tmdb_id: Number(tmdbId),
            media_type: "movie",
            title: item?.title || card.querySelector(".poster-card-title")?.textContent || "",
            poster_path: item?.poster_path || null,
            season: null,
            episode: null,
            watched_date: todayLocal(),
            rating: null,
            rewatch: false,
            note: null,
            genres: details.genres,
            runtime_minutes: details.runtime,
            air_date: details.releaseDate,
          });
          toast("Marqué comme vu 🎟️", "ticket");
          await App.refreshSilently();
          App.route();
        } else if (item && nextEpisode) {
          const details = await dockWorkDetails("tv", tmdbId);
          await toggleEpisodeWatched(
            {
              tmdb_id: Number(tmdbId),
              title: item.title,
              poster_path: item.poster_path,
              genres: details.genres,
              season: nextEpisode.season,
              episode: nextEpisode.episode,
              runtime_minutes: nextEpisode.runtime,
              air_date: nextEpisode.air_date,
              seasonEpisodes: nextEpisode.seasonEpisodes,
            },
            null,
            async () => {
              await App.refreshSilently();
              App.route();
            }
          );
        }
      } catch (err) {
        toast(err.message, "error");
      }
    }

    closeDock();
  });
}

function closePosterDock() {
  activeDockCloser = null;
  if (!activePosterDock) return;
  const dock = activePosterDock;
  activePosterDock = null;
  dock.classList.add("poster-dock--closing");
  setTimeout(() => dock.remove(), 150);
}

// Retrait d'une œuvre de la bibliothèque — chemin unique partagé par le ✕ des
// cartes et l'option de retrait du select de la fiche détail.
// Supprimer la seule ligne `library` ne suffit pas dès qu'il existe des
// entrées de journal : LibraryBuilder.rebuild() reconstruit `works` à partir
// du journal SEUL, sans vérifier la présence en bibliothèque — l'œuvre
// réapparaîtrait donc en "En cours" au rechargement suivant. D'où la
// suppression conjointe du journal quand un historique existe, et la modale
// de confirmation qui va avec.
// Retourne false si l'utilisateur a annulé (l'appelant garde alors son DOM
// intact), true si le retrait a eu lieu.
async function removeWorkFromLibrary(
  tmdbId,
  mediaType,
  { libId = null, title = "", confirmMessage = null, confirmHint = null } = {}
) {
  const userId = App.session.user.id;
  const matches = (l) => String(l.tmdb_id) === String(tmdbId) && l.media_type === mediaType;
  const resolvedId = libId && libId !== "undefined" ? libId : App.library.find(matches)?.id;
  const hasHistory = App.diary.some(matches);

  if (hasHistory) {
    const confirmed = await showConfirm(
      confirmMessage || `Retirer ${title || "cette œuvre"} de ta bibliothèque ?`,
      {
        confirmLabel: "Retirer et effacer",
        cancelLabel: "Annuler",
        hint:
          confirmHint ??
          "Les visionnages associés (épisodes compris) seront aussi effacés du journal.",
      }
    );
    if (!confirmed) return false;
    await DB.deleteAllEntriesForWork(userId, Number(tmdbId), mediaType);
    App.diary = App.diary.filter((e) => !matches(e));
  }

  if (resolvedId) await DB.removeLibraryItem(resolvedId);
  App.library = App.library.filter((l) => !matches(l));
  return true;
}

function bindLibraryEvents() {
  const view_el = qs("#view");
  if (view_el.dataset.libraryEventsBound) return;
  view_el.dataset.libraryEventsBound = "1";
  bindPosterLongPress(view_el, {
    onOpen: renderPosterDock,
    onClose: closePosterDock,
    onPressStart: prefetchDockWatchAction,
  });
  view_el.addEventListener("click", async (e) => {
    // Le clic qui suit le relâchement du doigt après un long press ne doit
    // pas ouvrir la fiche — voir bindPosterLongPress() dans utils.js.
    if (view_el.dataset.suppressNextClick === "1") {
      view_el.dataset.suppressNextClick = "";
      return;
    }
    // Un tap sur le poster PENDANT que son dock est encore ouvert (rating,
    // statut, ou même les 3 icônes) ne doit pas naviguer vers la fiche —
    // ça laissait le fond assombri et le sous-menu collés par-dessus la
    // fiche fraîchement ouverte, puisque backdrop/dock vivent sur <body>
    // et survivent au changement de route. On referme proprement à la
    // place, comme un tap sur le fond.
    if (e.target.closest(".poster-card--lifted")) {
      if (activeDockCloser) activeDockCloser();
      return;
    }
    const filterBtn = e.target.closest(".filter-btn");
    if (filterBtn) {
      libraryFilter = filterBtn.dataset.filter;
      App.route();
      return;
    }
    if (e.target.classList.contains("remove-btn")) {
      e.stopPropagation();
      const card = e.target.closest(".poster-card");
      if (!card) return;
      // Plus de retrait optimiste de la carte : avec un historique, une
      // modale s'intercale et l'utilisateur peut annuler — la carte doit
      // rester en place dans ce cas.
      try {
        const removed = await removeWorkFromLibrary(card.dataset.id, card.dataset.type, {
          libId: e.target.dataset.libId,
          title: qs(".poster-card-title", card)?.textContent || "",
        });
        if (!removed) return;
        card.remove();
        App.refreshSilently();
      } catch (err) {
        toast(err.message, "error");
        App.route(); // en cas d'échec, on revient à un état cohérent
      }
      return;
    }
    const card = e.target.closest(".poster-card");
    if (card) location.hash = `#/show/${card.dataset.type}-${card.dataset.id}`;
  });
}

// ---------- À VENIR (calendrier) ----------
// Calcule, pour UNE série donnée, le prochain épisode réellement sorti à
// voir ainsi que le suivant pas encore sorti. Factorisé hors de
// renderUpcoming() pour être réutilisable après une coche dans la section
// "Épisodes à voir" (cf. advanceUpcomingHeroCard), sans avoir à tout
// recalculer/re-render.
async function computeShowUpcomingEpisode(show) {
  try {
    const today = todayLocal();
    const data = await TMDB.getTv(show.tmdb_id);
    const showEntries = App.diary.filter(
      (e) => String(e.tmdb_id) === String(show.tmdb_id) && e.media_type === "tv"
    );
    const watchedKeys = new Set(showEntries.map((e) => `${e.season}x${e.episode}`));
    const watchedSeasons = showEntries.map((e) => e.season || 1);
    const startSeason = watchedSeasons.length ? Math.max(...watchedSeasons) : 1;

    let nextEpisode = null;
    let upcomingEpisode = null;
    let tvdbAirsTime; // résolu au besoin, une seule fois par série (undefined = pas encore vérifié)
    const lastSeasonToCheck = Math.min(startSeason + 1, data.number_of_seasons || startSeason);
    // Série "Terminé" à la main : seuls comptent les épisodes sortis APRÈS
    // le dernier visionnage (nouvelle saison). Sans ça, un "Terminé" posé
    // avec "Non, juste le statut" ferait remonter tout l'ancien non-vu.
    // ponytail: pas de dernier visionnage connu → aucun "à voir" (les épisodes
    // "à venir", datés dans le futur, restent affichés).
    const completedAfterDate = show.status === "completed" ? show.last_watched_date || "9999-12-31" : null;
    for (let s = startSeason; s <= lastSeasonToCheck; s++) {
      const season = await TMDB.getSeason(show.tmdb_id, s);
      const episodes = season.episodes || [];

      if (!nextEpisode) {
        const found = episodes.find(
          (ep) =>
            !watchedKeys.has(`${s}x${ep.episode_number}`) &&
            ep.air_date &&
            ep.air_date <= today &&
            (!completedAfterDate || ep.air_date > completedAfterDate)
        );
        if (found) {
          // TMDB ne donne qu'une date : si l'épisode sort précisément
          // aujourd'hui, on affine avec le créneau habituel (TheTVDB)
          // avant de le compter comme réellement sorti.
          let actuallyAired = true;
          if (found.air_date === today) {
            if (tvdbAirsTime === undefined) tvdbAirsTime = await resolveAirsTime(show.tmdb_id, data.original_name || data.name);
            if (tvdbAirsTime) {
              const now = new Date();
              actuallyAired =
                now.getHours() > tvdbAirsTime.hour ||
                (now.getHours() === tvdbAirsTime.hour && now.getMinutes() >= tvdbAirsTime.minute);
            }
          }
          if (actuallyAired) nextEpisode = { ...found, season_number: s };
          else upcomingEpisode = { ...found, season_number: s }; // pas encore sorti dans les faits
        }
      }

      if (!upcomingEpisode) {
        const found = episodes.find(
          (ep) => !watchedKeys.has(`${s}x${ep.episode_number}`) && ep.air_date && ep.air_date > today
        );
        if (found) upcomingEpisode = { ...found, season_number: s };
      }

      if (nextEpisode && upcomingEpisode) break;
    }

    return { toWatch: nextEpisode, upcoming: upcomingEpisode };
  } catch {
    return { toWatch: null, upcoming: null };
  }
}

async function renderUpcoming(gen) {
  const view = qs("#view");
  view.innerHTML = `${libraryNavBar("upcoming")}${skeletonGridHTML(8)}`;

  try {
    const today = todayLocal();
    const watchlistMovies = App.library.filter((l) => l.media_type === "movie" && l.status === "watchlist");
    // Séries "En cours" + séries marquées "Terminé" à la main dont TMDB ne
    // dit pas qu'elles sont finies (ni "Ended" ni "Canceled") : une nouvelle
    // saison peut arriver. Le statut TMDB vient du cache déjà rempli au
    // chargement de l'app (pas d'appel réseau en plus en temps normal).
    const completedShows = App.library.filter((l) => l.media_type === "tv" && l.status === "completed");
    const stillAiringCompleted = (
      await Promise.all(
        completedShows.map(async (l) => {
          try {
            const meta = await LibraryBuilder._getShowMeta(l.tmdb_id, 0);
            return LibraryBuilder._ENDED_TMDB_STATUSES.has(meta.status) ? null : l;
          } catch {
            return null;
          }
        })
      )
    ).filter(Boolean);
    const watchingShows = [
      ...App.library.filter((l) => l.media_type === "tv" && l.status === "watching"),
      ...stillAiringCompleted,
    ];

    // ---- Films ----
    const movieDetails = await Promise.all(
      watchlistMovies.map(async (m) => {
        try {
          const data = await TMDB.getMovie(m.tmdb_id);
          return { ...m, release_date: data.release_date || null };
        } catch {
          return { ...m, release_date: null };
        }
      })
    );
    const moviesToWatch = movieDetails
      .filter((m) => m.release_date && m.release_date <= today)
      .sort((a, b) => b.release_date.localeCompare(a.release_date));
    const moviesUpcoming = movieDetails
      .filter((m) => m.release_date && m.release_date > today)
      .sort((a, b) => a.release_date.localeCompare(b.release_date));

    // ---- Séries ----
    const showResults = await Promise.all(
      watchingShows.map(async (show) => {
        const { toWatch, upcoming } = await computeShowUpcomingEpisode(show);
        return { show, toWatch, upcoming };
      })
    );

    const showsToWatch = showResults
      .filter((r) => r.toWatch)
      .map((r) => ({ show: r.show, episode: r.toWatch, genres: r.genres }))
      .sort((a, b) => (a.episode.air_date || "").localeCompare(b.episode.air_date || ""));
    const showsUpcoming = showResults
      .filter((r) => r.upcoming)
      .map((r) => ({ show: r.show, episode: r.upcoming, genres: r.genres }))
      .sort((a, b) => (a.episode.air_date || "").localeCompare(b.episode.air_date || ""));

    // Pour retrouver l'objet "show" complet (titre, poster...) au moment
    // de recalculer l'épisode suivant après une coche, sans repasser par
    // tout showResults.
    const showsToWatchByTmdbId = new Map(showsToWatch.map((item) => [item.show.tmdb_id, item.show]));

    // Une navigation ou un rafraîchissement plus récent a eu lieu pendant
    // ces appels TMDB (ex: double appel à route() au chargement) : on
    // n'écrase pas un rendu plus à jour avec ce résultat devenu obsolète.
    if (gen !== App._renderGen) return;

    view.innerHTML = `
      ${libraryNavBar("upcoming")}
      <div class="upcoming-view">
        <section class="upcoming-section">
          <h2>Films à voir</h2>
          ${
            moviesToWatch.length
              ? `<div class="upcoming-list">${moviesToWatch.map((m) => upcomingMovieCard(m, { showDate: false })).join("")}</div>`
              : emptyState("Rien de sorti à voir pour l'instant dans ta watchlist.")
          }
        </section>

        <section class="upcoming-section">
          <h2>Films à venir</h2>
          ${
            moviesUpcoming.length
              ? `<div class="upcoming-list">${moviesUpcoming.map(upcomingMovieCard).join("")}</div>`
              : emptyState("Aucun film pas encore sorti dans ta watchlist.")
          }
        </section>

        <section class="upcoming-section">
          <h2>Épisodes à voir</h2>
          ${
            showsToWatch.length
              ? `<div class="upcoming-list--episode-rows">${showsToWatch.map((item) => upcomingEpisodeHeroCard(item, { showCheckbox: true, showDate: false, emphasize: false })).join("")}</div>`
              : emptyState("Tu es à jour sur toutes tes séries en cours.")
          }
        </section>

        <section class="upcoming-section">
          <h2>Épisodes à venir</h2>
          ${
            showsUpcoming.length
              ? `<div class="upcoming-list upcoming-list--episodes">${showsUpcoming.map((item) => upcomingEpisodeCard(item)).join("")}</div>`
              : emptyState("Aucun épisode annoncé pour tes séries en cours.")
          }
        </section>
      </div>
    `;

    // Cartes "hero" (Épisodes à voir) : navigation + coche, avec un
    // binding dédié car la carte peut être remplacée en place (par la
    // suivante de la même série) sans repasser par un rendu complet.
    function bindUpcomingHeroCard(card) {
      card.addEventListener("click", () => {
        location.hash = card.dataset.href;
      });

      const btn = qs(".upcoming-check-toggle", card);
      if (!btn) return;
      hapticTrigger(btn);

      btn.addEventListener("click", async (e) => {
        e.stopPropagation();
        // Anti double-tap pendant que la carte est déjà en train de sortir.
        if (card.classList.contains("upcoming-card--leaving")) return;

        const show = showsToWatchByTmdbId.get(Number(btn.dataset.tmdbId));
        const genres = (btn.dataset.genres || "").split(",").filter(Boolean);
        const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

        // Glissement optimiste immédiat, avant même que la requête ne parte.
        // Sert aussi à chronométrer la transition CSS (0.26s, cf. style.css)
        // pour ne combler que le temps restant au swap plutôt qu'un délai
        // fixe arbitraire.
        const leaveStartedAt = performance.now();
        card.classList.add("upcoming-card--leaving");

        // toggleEpisodeWatched avale ses erreurs en interne (toast + pas
        // d'appel à onDone) : on s'en sert pour détecter l'échec et
        // annuler le glissement, plutôt que de compter sur un catch ici.
        let succeeded = false;

        await toggleEpisodeWatched(
          {
            tmdb_id: Number(btn.dataset.tmdbId),
            title: btn.dataset.title,
            poster_path: btn.dataset.poster || null,
            genres,
            season: Number(btn.dataset.season),
            episode: Number(btn.dataset.episode),
            runtime_minutes: Number(btn.dataset.runtime) || null,
            air_date: btn.dataset.airDate || null,
          },
          null,
          async () => {
            succeeded = true;

            // Ne recalcule QUE cette série, pas tout renderUpcoming : c'est
            // ce qui évite d'attendre un rechargement complet de la page.
            const next = show ? await computeShowUpcomingEpisode(show) : { toWatch: null };

            if (reduceMotion) {
              advanceUpcomingHeroCard(card, show, next.toWatch, genres);
              return;
            }

            // L'aller-retour réseau (écriture + refresh) dépasse quasi
            // toujours les 260ms de transition CSS : on ne comble que le
            // temps restant, jamais un délai fixe qui s'ajouterait par-dessus.
            const elapsed = performance.now() - leaveStartedAt;
            const remaining = Math.max(0, 260 - elapsed);
            setTimeout(() => advanceUpcomingHeroCard(card, show, next.toWatch, genres), remaining);
          }
        );

        // Échec (toast déjà affiché par toggleEpisodeWatched) : la carte
        // revient à sa place, même transition qu'à la sortie.
        if (!succeeded) card.classList.remove("upcoming-card--leaving");
      });
    }

    // Remplace la carte par la suivante de la même série (si prête à voir),
    // ou la retire simplement si la série est à jour.
    function advanceUpcomingHeroCard(card, show, nextEpisode, genres) {
      const list = card.parentElement;

      if (!nextEpisode || !show) {
        card.remove();
        if (list && !list.children.length) {
          list.outerHTML = emptyState("Tu es à jour sur toutes tes séries en cours.");
        }
        return;
      }

      const temp = document.createElement("div");
      temp.innerHTML = upcomingEpisodeHeroCard(
        { show, episode: nextEpisode, genres },
        { showCheckbox: true, showDate: false, emphasize: false }
      ).trim();
      const newCard = temp.firstElementChild;

      newCard.classList.add("upcoming-card--entering");
      card.replaceWith(newCard);
      bindUpcomingHeroCard(newCard);
      if (typeof lucide !== "undefined") lucide.createIcons();

      // Force le style "entering" à être peint avant de le retirer, sinon
      // le navigateur fusionne les deux états et saute l'animation d'entrée.
      requestAnimationFrame(() => {
        requestAnimationFrame(() => newCard.classList.remove("upcoming-card--entering"));
      });
    }

    qsa(".upcoming-card--hero", view).forEach(bindUpcomingHeroCard);

    qsa(".upcoming-card:not(.upcoming-card--hero)", view).forEach((card) =>
      card.addEventListener("click", () => {
        location.hash = card.dataset.href;
      })
    );

    if (typeof lucide !== "undefined") lucide.createIcons();
  } catch (err) {
    console.error(err);
    if (gen !== App._renderGen) return;
    view.innerHTML = libraryNavBar("upcoming") + emptyState("Impossible de charger le calendrier.");
  }
}

function upcomingMovieCard(m, { showDate = true } = {}) {
  return `
    <div class="upcoming-card upcoming-card--movie" data-href="#/show/movie-${m.tmdb_id}">
      ${showDate ? `<span class="upcoming-date">${m.release_date ? formatDate(m.release_date) : "Date inconnue"}</span>` : ""}
      <div class="upcoming-card-media">
        <img src="${TMDB.posterUrl(m.poster_path)}" alt="${escapeHtml(m.title)}" loading="lazy" />
        <div class="upcoming-card-info">
          <span class="upcoming-card-title">${escapeHtml(m.title)}</span>
        </div>
      </div>
    </div>`;
}

function upcomingEpisodeCard({ show, episode, genres = [] }, { showCheckbox = false, showDate = true } = {}) {
  const seasonNum = episode.season_number;
  const epNum = episode.episode_number;
  const checkboxHTML = showCheckbox
    ? `<button class="upcoming-check-toggle" title="Marquer comme vu"
        data-tmdb-id="${show.tmdb_id}" data-title="${escapeHtml(show.title)}" data-poster="${show.poster_path || ""}"
        data-season="${seasonNum}" data-episode="${epNum}" data-runtime="${episode.runtime || ""}"
        data-air-date="${episode.air_date || ""}" data-genres="${genres.join(",")}">
        <i data-lucide="circle-check-big"></i>
      </button>`
    : "";
  return `
    <div class="upcoming-card upcoming-card--episode" data-href="#/episode/${show.tmdb_id}-${seasonNum}-${epNum}">
      ${showDate ? `<span class="upcoming-date">${episode.air_date ? formatDate(episode.air_date) : "Date inconnue"}</span>` : ""}
      <div class="upcoming-card-media">
        <img src="${TMDB.posterUrl(episode.still_path || show.poster_path, "w500")}" alt="" loading="lazy" />
        <div class="upcoming-card-info">
          <div class="upcoming-card-text">
            <span class="upcoming-card-title">${escapeHtml(show.title)}</span>
            <span class="upcoming-card-sub">S${seasonNum}E${epNum}${episode.name ? ` · ${escapeHtml(episode.name)}` : ""}</span>
          </div>
          ${checkboxHTML}
        </div>
      </div>
    </div>`;
}

function upcomingEpisodeHeroCard({ show, episode, genres = [] }, { showCheckbox = false, showDate = true, emphasize = true } = {}) {
  const seasonNum = episode.season_number;
  const epNum = episode.episode_number;
  const checkboxHTML = showCheckbox
    ? `<button class="upcoming-check-toggle" title="Marquer comme vu"
        data-tmdb-id="${show.tmdb_id}" data-title="${escapeHtml(show.title)}" data-poster="${show.poster_path || ""}"
        data-season="${seasonNum}" data-episode="${epNum}" data-runtime="${episode.runtime || ""}"
        data-air-date="${episode.air_date || ""}" data-genres="${genres.join(",")}">
        <i data-lucide="circle-check-big"></i>
      </button>`
    : "";
  return `
    <div class="upcoming-card upcoming-card--episode upcoming-card--hero${emphasize ? "" : " upcoming-card--hero-plain"}" data-href="#/episode/${show.tmdb_id}-${seasonNum}-${epNum}">
      <div class="upcoming-card-media">
        <img src="${TMDB.posterUrl(episode.still_path || show.poster_path, "w500")}" alt="" loading="lazy" />
      </div>
      <div class="upcoming-card-info">
        ${showDate && episode.air_date ? `<span class="upcoming-date">${formatDate(episode.air_date)}</span>` : ""}
        <span class="upcoming-card-title">${escapeHtml(show.title)}</span>
        <span class="upcoming-card-sub">S${seasonNum}E${epNum}${episode.name ? ` · ${escapeHtml(episode.name)}` : ""}</span>
      </div>
      ${checkboxHTML}
    </div>`;
}

// ---------- DIARY (ticket display) ----------
// ---------- JOURNAL (1 ticket par film vu / série terminée) ----------
// S'appuie sur la bibliothèque (déjà agrégée par LibraryBuilder) plutôt
// que sur le journal épisode par épisode : beaucoup plus léger à
// afficher, même avec un gros historique importé.
function diaryTemplate(library) {
  const items = library
    .filter(
      (l) =>
        (l.media_type === "movie" && l.status === "completed") ||
        (l.media_type === "tv" && l.status === "completed")
    )
    .sort((a, b) => (b.last_watched_date || "").localeCompare(a.last_watched_date || ""));

  if (!items.length)
    return emptyState(
      "Ton journal est vide pour l'instant. Un ticket apparaît ici dès qu'un film est vu ou qu'une série est entièrement terminée. Importe ton export TV Time ou enregistre un visionnage pour commencer."
    );
  return `<div class="ticket-list">${items.map(journalTicketCard).join("")}</div>`;
}

function journalTicketCard(item) {
  const sub =
    item.media_type === "tv"
      ? `Série · ${item.total_episodes || item.watched_episodes} épisode${(item.total_episodes || item.watched_episodes) > 1 ? "s" : ""}`
      : "Film";
  const rewatchCount = item.media_type === "movie" ? item.watch_count : 0;
  const ticketId = `${item.media_type}-${item.tmdb_id}`;

  return `
    <div class="ticket" data-ticket-id="${ticketId}" data-lib-id="${item.id}" data-type="${item.media_type}" data-tmdb-id="${item.tmdb_id}" data-title="${escapeHtml(item.title)}">
      <div class="ticket-poster">
        <img src="${TMDB.posterUrl(item.poster_path, "w185")}" alt="" loading="lazy" />
      </div>
      <div class="ticket-perforation"></div>
      <div class="ticket-body">
        <div class="ticket-row">
          <span class="ticket-title">${escapeHtml(item.title)}</span>
          <span class="ticket-sub">${sub}</span>
        </div>
        <div class="ticket-row ticket-row--meta">
          <span class="ticket-date">${formatDate(item.last_watched_date)}</span>
        </div>
        ${(item.series_rating ?? item.avg_rating) != null ? `<div class="ticket-stars">${stars(item.series_rating ?? item.avg_rating)}</div>` : ""}
        <div class="ticket-barcode">${barcodeSVG(ticketId + item.last_watched_date)}</div>
        ${rewatchCount > 1 ? `<div class="ticket-rewatch-stamp"><span class="ticket-rewatch-stamp-label">VISIONNÉ</span><span class="ticket-rewatch-stamp-count">${rewatchCount} x</span></div>` : ""}
      
      <div class="ticket-actions">
        <button class="ticket-delete" data-lib-id="${item.id}" data-tmdb-id="${item.tmdb_id}" data-type="${item.media_type}" title="Supprimer">✕</button>
        <button class="ticket-share" data-ticket-id="${ticketId}" title="Partager en image"><i data-lucide="share"></i></button>
      </div>
      </div>
    </div>
  `;
}

// Version compacte au niveau œuvre — utilisée pour "Tes meilleures notes"
// dans les stats, qui vient de `library` (voir Stats.compute). Contrairement
// à journalTicketCard, pas d'actions delete/share : c'est un simple aperçu.
function workTicketCard(item) {
  const sub =
    item.media_type === "tv"
      ? `Série · ${item.total_episodes || item.watched_episodes} épisode${(item.total_episodes || item.watched_episodes) > 1 ? "s" : ""}`
      : "Film";
  return `
    <div class="ticket ticket--compact">
      <div class="ticket-poster">
        <img src="${TMDB.posterUrl(item.poster_path, "w185")}" alt="" loading="lazy" />
      </div>
      <div class="ticket-perforation"></div>
      <div class="ticket-body">
        <div class="ticket-row">
          <span class="ticket-title">${escapeHtml(item.title)}</span>
          <span class="ticket-sub">${sub}</span>
        </div>
        <div class="ticket-row ticket-row--meta">
          <span class="ticket-date">${formatDate(item.last_watched_date)}</span>
        </div>
        ${(item.series_rating ?? item.avg_rating) != null ? `<div class="ticket-stars">${stars(item.series_rating ?? item.avg_rating)}</div>` : ""}
      </div>
    </div>
  `;
}

function bindDiaryEvents() {
  const view_el = qs("#view");
  if (view_el.dataset.diaryEventsBound) return;
  view_el.dataset.diaryEventsBound = "1";
  view_el.addEventListener("click", async (e) => {
    const shareBtn = e.target.closest(".ticket-share");
    if (shareBtn) {
      e.stopPropagation();
      const [type, tmdbId] = shareBtn.dataset.ticketId.split("-");
      const item = App.library.find((l) => l.media_type === type && String(l.tmdb_id) === tmdbId);
      if (!item) return;
      const format = await showShareFormatPicker();
      if (format === "ticket") await TicketShare.generate(item);
      else if (format === "story") await TicketStory.generate(item);
      return;
    }

    const deleteBtn = e.target.closest(".ticket-delete");
    if (deleteBtn) {
      e.stopPropagation();
      // .ticket-card ne correspondait à aucune classe réelle du markup (le
      // wrapper est .ticket, voir la template plus haut) : ticketEl valait
      // donc toujours null, et le ticket ne disparaissait jamais de l'écran
      // même en cas de succès puisque App.refreshSilently() ne redessine pas
      // la vue courante.
      const ticketEl = deleteBtn.closest(".ticket");
      try {
        // Passe par le même chemin que le ✕ des cartes bibliothèque et le
        // select de la fiche détail : un ticket a toujours un historique
        // (c'est un visionnage), donc removeWorkFromLibrary prend
        // systématiquement la branche modale + purge journal, mais avec un
        // id résolu depuis App.library en filet de sécurité plutôt que le
        // seul data-lib-id du bouton (fragile si l'item avait été poussé
        // localement sans id).
        const removed = await removeWorkFromLibrary(deleteBtn.dataset.tmdbId, deleteBtn.dataset.type, {
          libId: deleteBtn.dataset.libId,
          title: ticketEl?.dataset.title || deleteBtn.dataset.title,
          confirmMessage: "Supprimer ce ticket ? Tous les visionnages associés (épisodes compris) seront effacés du journal.",
          confirmHint: "",
        });
        if (!removed) return;
        ticketEl?.remove();
        toast("Ticket supprimé.", "success");
        App.refreshSilently();
      } catch (err) {
        toast(err.message, "error");
      }
      return;
    }

    const ticket = e.target.closest(".ticket[data-tmdb-id]");
    if (ticket) {
      location.hash = `#/show/${ticket.dataset.type}-${ticket.dataset.tmdbId}`;
    }
  });
}

// ---------- PROFIL ----------
function profileHeaderHTML() {
  const meta = App.session.user.user_metadata || {};
  const username = meta.username || App.session.user.email?.split("@")[0] || "Toi";
  const bannerUrl = safeImageUrl(meta.banner_path ? TMDB.backdropUrl(meta.banner_path, "w1280") : null);
  const avatarUrl = safeImageUrl(meta.avatar_url || (meta.avatar_path ? TMDB.posterUrl(meta.avatar_path, "w185") : null));
  const bannerStyle = bannerUrl ? `background-image: url('${bannerUrl}');` : "";
  const hasLifetimeCard = isLifetimeCardUnlocked(App.session.user.created_at);

  return `
    <div class="profile-header">
      <div class="profile-banner-wrap">
        <div class="profile-banner" style="${bannerStyle}"></div>
        <button id="edit-banner-btn" class="profile-banner-edit" title="Modifier la bannière"><i data-lucide="pencil"></i></button>
      </div>
      <div class="profile-identity">
        <div class="profile-avatar-wrap">
          <div class="profile-avatar" style="${avatarUrl ? `background-image:url('${avatarUrl}')` : ""}">
            ${avatarUrl ? "" : `<span class="profile-avatar-fallback">${escapeHtml(username[0]?.toUpperCase() || "?")}</span>`}
          </div>
          <button id="edit-avatar-btn" class="profile-avatar-edit" title="Modifier l'avatar"><i data-lucide="pencil"></i></button>
         ${hasLifetimeCard ? `<button id="lifetime-card-btn" class="profile-lifetime-badge" title="Carte membre"><i data-lucide="badge-check"></i></button>` : ""}
        </div>
        <button id="profile-username-btn" class="profile-username" title="Modifier ton pseudo">${escapeHtml(username)}</button>
        <a href="#/social" class="profile-social-btn" title="Abonnements et abonnés"><i data-lucide="users"></i></a>
      </div>
    </div>`;
}

// Easter egg : carte "Abonnement à vie", affichée en lightbox au clic sur
// le badge de l'avatar. Débloquée après 50 jours d'ancienneté du compte
// (voir isLifetimeCardUnlocked dans utils.js).
function openLifetimeCard() {
  const meta = App.session.user.user_metadata || {};
  const username = meta.username || App.session.user.email?.split("@")[0] || "Toi";
  const avatarUrl = safeImageUrl(meta.avatar_url || (meta.avatar_path ? TMDB.posterUrl(meta.avatar_path, "w185") : null));
  const createdAt = new Date(App.session.user.created_at);
  const memberSince = createdAt.toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" });
  const barcodeSeed = App.session.user.id + App.session.user.created_at;

  const overlay = document.createElement("div");
  overlay.className = "modal-overlay lifetime-card-overlay";
  overlay.innerHTML = `
    <div class="modal">
      <div class="lifetime-card">
        <div class="lifetime-card-header">
          <img src="brand-top.png">
          <span>Time To Binge</span>
        </div>
        <div class="lifetime-card-body">
          <div class="lifetime-card-identity">
            <div class="lifetime-card-avatar" style="${avatarUrl ? `background-image:url('${avatarUrl}')` : ""}">
              ${avatarUrl ? "" : escapeHtml(username[0]?.toUpperCase() || "?")}
            </div>
            <div>
              <p class="lifetime-card-name">${escapeHtml(username)}</p>
              <p class="lifetime-card-status">Abonnement à vie</p>
              <p class="lifetime-card-since">Membre depuis le <strong>${memberSince}</strong></p>
            </div>
          </div>

          <div class="lifetime-card-divider"></div>

          <div class="lifetime-card-footer">
            <div class="lifetime-card-barcode">
              ${barcodeSVG(barcodeSeed)}
              <div class="lifetime-card-barcode-label">N° ${String(App.session.user.id).slice(0, 8).toUpperCase()}</div>
            </div>

            <div class="lifetime-card-stamp">
              <svg viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg">
                <defs>
                  <filter id="inkRough" x="-20%" y="-20%" width="140%" height="140%">
                    <feTurbulence type="fractalNoise" baseFrequency="0.5" numOctaves="2" seed="4" result="noise" />
                    <feDisplacementMap in="SourceGraphic" in2="noise" scale="1.1" />
                  </filter>
                  <path id="stampArcTop" d="M 10,50 a 38,38 0 1,1 80,0" />
                  <path id="stampArcBottom" d="M 87,50 a 37,37 0 1,1 -74,0" />
                </defs>
                <g filter="url(#inkRough)">
                  <circle class="lifetime-card-stamp-circle" cx="50" cy="50" r="45" />
                  <circle class="lifetime-card-stamp-circle" cx="50" cy="50" r="33" />
                  <text class="lifetime-card-stamp-ring-text">
                    <textPath href="#stampArcTop" startOffset="50%" text-anchor="middle">ABONNEMENT À VIE</textPath>
                  </text>
                  <text class="lifetime-card-stamp-ring-text">
                    <textPath href="#stampArcBottom" startOffset="50%" text-anchor="middle">TIME TO BINGE</textPath>
                  </text>
                  <circle cx="9.5" cy="50" r="1.4" fill="var(--coral)" />
                  <circle cx="90.5" cy="50" r="1.4" fill="var(--coral)" />
                  <g class="lifetime-card-stamp-ticket" transform="translate(50 50)">
                    <path d="M -18,-12 h36 a4.5,4.5 0 0 1 0,9 a3.2,3.2 0 0 0 0,6 a4.5,4.5 0 0 1 0,9 h-36 a4.5,4.5 0 0 1 0,-9 a3.2,3.2 0 0 0 0,-6 a4.5,4.5 0 0 1 0,-9 z" />
                    <line x1="-6.5" y1="-10" x2="-6.5" y2="10" stroke-dasharray="2,2.2" />
                  </g>
                </g>
              </svg>
            </div>
          </div>
         </div>
      </div>
    </div>`;
  showModalOverlay(overlay);
  overlay.addEventListener("click", (e) => e.target === overlay && closeModalOverlay(overlay));
}

// ---------- SÉLECTEURS BANNIÈRE / AVATAR (recherche TMDB) ----------
function openBannerPicker() {
  const overlay = document.createElement("div");
  overlay.className = "modal-overlay";
  overlay.innerHTML = `
    <div class="modal modal--picker">
      <h2>Choisir une bannière</h2>
      <p class="modal-subtitle" id="banner-modal-subtitle">Cherche un film ou une série.</p>
      <div id="banner-modal-body"></div>
      <div class="modal-actions">
        <button id="banner-back" class="btn btn--ghost" hidden>Retour</button>
        <button id="banner-cancel" class="btn btn--ghost">Annuler</button>
      </div>
    </div>`;
  showModalOverlay(overlay);
  overlay.querySelector("#banner-cancel").addEventListener("click", () => closeModalOverlay(overlay));
  overlay.addEventListener("click", (e) => e.target === overlay && closeModalOverlay(overlay));

  const body = qs("#banner-modal-body", overlay);
  const subtitle = qs("#banner-modal-subtitle", overlay);
  const backBtn = qs("#banner-back", overlay);

  async function selectBanner(path) {
    try {
      await DB.updateProfile({ banner_path: path });
      toast("Bannière mise à jour 🎟️", "success");
      closeModalOverlay(overlay);
      App.session = await DB.getSession();
      App.route();
    } catch (err) {
      toast(err.message, "error");
    }
  }

  function renderSearchStep() {
    backBtn.hidden = true;
    backBtn.onclick = null;
    subtitle.textContent = "Cherche un film ou une série.";
    body.innerHTML = `
      <div class="search-input-wrap">
        <input type="search" id="banner-search-input" class="search-input" placeholder="Cherche un titre…" autofocus />
        <button type="button" class="search-clear-btn" aria-label="Effacer la recherche"><i data-lucide="x"></i></button>
      </div>
      <div id="banner-search-results" class="picker-grid"></div>
    `;
    const input = qs("#banner-search-input", body);
    const results = qs("#banner-search-results", body);
    initSearchClear(qs(".search-input-wrap", body));
    if (typeof lucide !== "undefined") lucide.createIcons();
    input.addEventListener(
      "input",
      debounce(async () => {
        const q = input.value.trim();
        if (q.length < 2) {
          results.innerHTML = "";
          return;
        }
        try {
          const items = await TMDB.searchMulti(q);
          results.innerHTML =
            items
              .map((it) => {
                const title = resolveDisplayTitle(it.title || it.name, it.original_title || it.original_name, it.original_language);
                return `
              <div class="picker-item picker-item--show" data-id="${it.id}" data-type="${it.media_type}" data-title="${escapeHtml(title)}">
                <img src="${TMDB.posterUrl(it.poster_path, "w185")}" alt="" loading="lazy" />
                <span>${escapeHtml(title)}</span>
              </div>`;
              })
              .join("") || emptyState("Aucun résultat.");
        } catch {
          results.innerHTML = emptyState("Erreur TMDB.");
        }
      }, 400)
    );
    results.addEventListener("click", (e) => {
      const item = e.target.closest(".picker-item--show");
      if (item) renderImageStep(item.dataset.type, item.dataset.id, item.dataset.title);
    });
  }

  async function renderImageStep(mediaType, id, title) {
    backBtn.hidden = false;
    backBtn.onclick = renderSearchStep;
    subtitle.textContent = title;

    const hasEpisodes = mediaType === "tv";
    body.innerHTML = `
      <div class="picker-tabs">
        <div class="tab-pill"></div>
        <button class="picker-tab picker-tab--active" data-tab="backdrops">Fonds d'écran</button>
        ${hasEpisodes ? `<button class="picker-tab" data-tab="episodes">Épisodes</button>` : ""}
      </div>
      <div id="banner-image-grid" class="picker-grid picker-grid--wide">${skeletonGridHTML(9)}</div>
    `;
    const grid = qs("#banner-image-grid", body);

    // Un seul écouteur, valable pour tous les contenus qui seront
    // injectés ensuite (fonds d'écran ou vignettes d'épisode).
    grid.addEventListener("click", (e) => {
      const item = e.target.closest(".picker-item--image");
      if (item) selectBanner(item.dataset.path);
    });

    let numberOfSeasons = null;

    async function loadBackdrops() {
      grid.innerHTML = skeletonGridHTML(9);
      try {
        const images = await TMDB.getImages(mediaType, id);
        const backdrops = (images.backdrops || []).slice(0, 30);
        revealContent(
          grid,
          backdrops.length
            ? backdrops
                .map(
                  (img) => `
              <div class="picker-item picker-item--image" data-path="${img.file_path}">
                <img src="${TMDB.backdropUrl(img.file_path, "w300")}" alt="" loading="lazy" />
              </div>`
                )
                .join("")
            : emptyState("Aucune image disponible pour ce titre.")
        );
      } catch {
        grid.innerHTML = emptyState("Erreur TMDB.");
      }
    }

    async function loadEpisodes(season) {
      grid.innerHTML = skeletonGridHTML(9);
      try {
        if (numberOfSeasons === null) {
          const show = await TMDB.getTv(id);
          numberOfSeasons = show.number_of_seasons || 1;
        }
        const seasonData = await TMDB.getSeason(id, season);
        const episodes = (seasonData.episodes || []).filter((ep) => ep.still_path);
        const seasonOptions = Array.from({ length: numberOfSeasons }, (_, i) => i + 1)
          .map((n) => `<option value="${n}" ${n === season ? "selected" : ""}>Saison ${n}</option>`)
          .join("");
                revealContent(
          grid,
          `
          <select id="banner-season-select" class="banner-season-select">${seasonOptions}</select>
          <div class="picker-grid picker-grid--wide">
            ${
              episodes.length
                ? episodes
                    .map(
                      (ep) => `
                  <div class="picker-item picker-item--image" data-path="${ep.still_path}">
                    <img src="${TMDB.backdropUrl(ep.still_path, "w300")}" alt="" loading="lazy" />
                    <span>S${season}E${ep.episode_number}</span>
                  </div>`
                    )
                    .join("")
                : emptyState("Pas de vignettes disponibles pour cette saison.")
            }
                   </div>
        `
        );
        qs("#banner-season-select", grid).addEventListener("change", (e) => loadEpisodes(Number(e.target.value)));
      } catch {
        grid.innerHTML = emptyState("Erreur TMDB.");
      }
    }

    qsa(".picker-tab", body).forEach((tab) =>
      tab.addEventListener("click", () => {
        qsa(".picker-tab", body).forEach((t) => t.classList.remove("picker-tab--active"));
        tab.classList.add("picker-tab--active");
        if (tab.dataset.tab === "backdrops") loadBackdrops();
        else loadEpisodes(1);
      })
    );

    await loadBackdrops();
  }

  renderSearchStep();
}

// AVATAR PICKER

function openAvatarPicker(onDone) {
  const overlay = document.createElement("div");
  overlay.className = "modal-overlay";
  overlay.innerHTML = `
    <div class="modal modal--picker">
      <h2>Choisir un avatar</h2>
      <p class="modal-subtitle">Cherche un film ou une série, puis choisis un personnage dans son casting.</p>
      <div class="search-input-wrap">
        <input type="search" id="avatar-search-input" class="search-input" placeholder="Cherche un titre…" autofocus />
        <button type="button" class="search-clear-btn" aria-label="Effacer la recherche"><i data-lucide="x"></i></button>
      </div>
      <div id="avatar-step-results" class="picker-grid"></div>
      <div class="modal-actions">
        <button id="avatar-cancel" class="btn btn--ghost">Annuler</button>
      </div>
    </div>`;
  showModalOverlay(overlay);
  overlay.querySelector("#avatar-cancel").addEventListener("click", () => closeModalOverlay(overlay));
  overlay.addEventListener("click", (e) => e.target === overlay && closeModalOverlay(overlay));

  const input = qs("#avatar-search-input", overlay);
  const resultsEl = qs("#avatar-step-results", overlay);
  initSearchClear(qs(".search-input-wrap", overlay));
  if (typeof lucide !== "undefined") lucide.createIcons();

  input.addEventListener(
    "input",
    debounce(async () => {
      const q = input.value.trim();
      if (q.length < 2) {
        resultsEl.innerHTML = "";
        return;
      }
      try {
        const items = await TMDB.searchMulti(q);
        resultsEl.innerHTML =
          items
            .map((it) => {
              const title = resolveDisplayTitle(it.title || it.name, it.original_title || it.original_name, it.original_language);
              return `
          <div class="picker-item picker-item--show" data-id="${it.id}" data-type="${it.media_type}" data-title="${escapeHtml(title)}">
            <img src="${TMDB.posterUrl(it.poster_path, "w185")}" alt="" loading="lazy" />
            <span>${escapeHtml(title)}</span>
          </div>`;
            })
            .join("") || emptyState("Aucun résultat.");
      } catch {
        resultsEl.innerHTML = emptyState("Erreur TMDB.");
      }
    }, 400)
  );

  resultsEl.addEventListener("click", async (e) => {
    const showItem = e.target.closest(".picker-item--show");
    if (showItem) {
      resultsEl.innerHTML = skeletonActorGridHTML(6);
      try {
        const type = showItem.dataset.type;
        const title = showItem.dataset.title;
        let rawCast;
        let originalTitleForCast;
        if (type === "movie") {
          const data = await TMDB.getMovie(showItem.dataset.id);
          rawCast = data.credits?.cast || [];
          originalTitleForCast = data.original_title;
        } else {
          const data = await TMDB.getAggregateCredits(showItem.dataset.id);
          rawCast = data.cast || [];
          originalTitleForCast = data.original_name;
        }
        const cast = (
          await getCastForDisplay(type === "movie" ? "movie" : "series", showItem.dataset.id, originalTitleForCast || title, rawCast)
        ).slice(0, 20);

        revealContent(
          resultsEl,
          cast.length
            ? cast
                .map(
                  (actor) => `
            <div class="picker-item picker-item--actor" data-image="${actor.image}">
              <img src="${actor.image}" alt="" loading="lazy" />
              <span class="cast-name">${escapeHtml(actor.role)}</span>
              <br>
              <span>${escapeHtml(actor.name)}</span>
            </div>`
                )
                .join("")
            : emptyState("Pas de photos de casting disponibles pour ce titre.")
        );
      } catch {
        resultsEl.innerHTML = emptyState("Erreur TMDB.");
      }
      return;
    }

    const actorItem = e.target.closest(".picker-item--actor");
    if (actorItem) {
      try {
        await DB.updateProfile({ avatar_url: actorItem.dataset.image, avatar_path: null });
        toast("Avatar mis à jour 🎟️", "success");
        closeModalOverlay(overlay);
        App.session = await DB.getSession();
        if (typeof onDone === "function") {
          onDone();
        } else {
          App.route();
        }
      } catch (err) {
        toast(err.message, "error");
      }
    }
  });
}

// ---------- STATS ----------
function statsTemplate(diary, library) {
  const s = Stats.compute(diary, library, App.genreMaps);
  return `
    ${profileHeaderHTML()}
    <div class="stats-view">
    <section class="stats-section-intro">
        <h2>Mes stats</h2>
      <div class="stats-cards">
        <div class="stat-card"><span class="stat-num">${s.episodesCount}</span><span class="stat-label">Épisodes</span></div>
        <div class="stat-card"><span class="stat-num">${s.moviesCount}</span><span class="stat-label">Films</span></div>
        <div class="stat-card stat-card--easter-egg" id="tv-minutes-card"><span class="stat-num">${formatWatchDuration(s.totalTvMinutes)}</span><span class="stat-label">passés devant des séries</span></div>
        <div class="stat-card stat-card--easter-egg" id="movie-minutes-card"><span class="stat-num">${formatWatchDuration(s.totalMovieMinutes)}</span><span class="stat-label">passés devant des films</span></div>
        <div class="stat-card"><span class="stat-num">${s.avgRating ? s.avgRating.toFixed(1) : "—"}</span><span class="stat-label">Note moyenne</span></div>
        <div class="stat-card"><span class="stat-num">${s.showsCompleted}</span><span class="stat-label">Séries terminées</span></div>
      </div>
     </section>

     <div id="pending-requests-container">${pendingRequestsHTML()}</div>

      <section class="stats-section">
        <h2>Activité (12 derniers mois)</h2>
        ${Stats.renderMonthlyChart(s.monthly)}
      </section>

      ${
        s.topGenres.length
          ? `<section class="stats-section-genres">
        <h2>Genres favoris</h2>
        ${Stats.renderGenreChart(s.topGenres)}
      </section>`
          : ""
      }

      ${
        s.topRated.length
          ? `<section class="stats-section-ratings">
        <h2>Tes meilleures notes</h2>
        <div class="ticket-list">${s.topRated.map(workTicketCard).join("")}</div>
      </section>`
          : ""
      }

      ${
        activeWrappedYear() !== null
          ? `<button id="open-wrapped-btn" class="btn btn--ghost wrapped-entry-btn">
        <i data-lucide="sparkles"></i>
        Time To Binge Wrapped
      </button>`
          : ""
      }

      <section class="stats-section-button">
  <button id="open-settings-btn" class="btn btn--ghost settings-entry-btn">
    <i data-lucide="settings"></i>
    Paramètres
  </button>

  <a href="${buildContactMailto()}" class="btn btn--ghost settings-entry-btn">
    <i data-lucide="mail-question-mark"></i>
    Contact
  </a>
</section>
      
      <footer class="app-attribution">
        <p>
          Ce produit utilise l'API TMDB mais n'est ni approuvé ni certifié par TMDB.<br />
          Métadonnées et images de personnages fournies par TheTVDB.
        </p>
        <p class="app-attribution-links">
          <a href="https://www.themoviedb.org" target="_blank" rel="noopener">TMDB</a>
          ·
          <a href="https://www.thetvdb.com" target="_blank" rel="noopener">TheTVDB</a>
        </p>
      </footer>
    </div>
  `;
}

// ---------- SETTINGS ----------
function settingsTemplate() {
  return `
    <div class="stats-view settings-view">
      <a href="#/stats" class="settings-back">← Retour au profil</a>
      <h1>Paramètres</h1>

      <section class="stats-section-privacy">
        <h2>Confidentialité</h2>
        <div class="privacy-toggle" id="privacy-searchable" role="switch" aria-checked="${App.profile?.is_searchable ? "true" : "false"}">
          <span class="episode-check-toggle ${App.profile?.is_searchable ? "is-watched" : ""}">${App.profile?.is_searchable ? '<i data-lucide="circle-check-big"></i>' : ""}</span>
          <span>Trouvable dans la recherche d'utilisateurs</span>
        </div>
        <div class="privacy-visibility">
          <label for="privacy-visibility">Qui peut voir tes stats et ta bibliothèque ?</label>
          <select id="privacy-visibility">
            <option value="public" ${App.profile?.visibility === "public" ? "selected" : ""}>Public (tout le monde)</option>
            <option value="followers" ${!App.profile || App.profile.visibility === "followers" ? "selected" : ""}>Abonnés acceptés uniquement</option>
            <option value="private" ${App.profile?.visibility === "private" ? "selected" : ""}>Privé (personne)</option>
          </select>
        </div>
      </section>

      <section class="stats-section-themes">
        <h2>Thème</h2>
        <div class="theme-grid">
          ${THEMES.map((t) => {
            const unlocked = isThemeUnlocked(t);
            const active = (localStorage.getItem("ttb-theme") || "default") === t.id;
            return `
              <button class="theme-swatch ${active ? "theme-swatch--active" : ""}" data-theme-id="${t.id}" ${!unlocked ? "disabled" : ""}>
                <span class="theme-swatch-colors">
                  <span style="background:${t.mustard}"></span>
                  <span style="background:${t.coral}"></span>
                  <span style="background:${t.sage}"></span>
                </span>
                <span class="theme-swatch-name">${!unlocked ? '<i data-lucide="lock"></i> ' : ""}${t.name}</span>
              </button>`;
          }).join("")}
        </div>
      </section>

      <section class="stats-section-notifications">
        <h2>Notifications</h2>
        <div id="notifications-toggle-zone"></div>
      </section>

      <section class="stats-section-import">
        <h2>Importer mon historique</h2>
        <p class="import-hint">
          Depuis un export TV Time, séries et films séparément : au format JSON, ou au format CSV de ton export GDPR.<br />
          <br><em>(CSV : Décompresse le ZIP et choisis
          <code>tracking-prod-records-v2.csv</code> pour les séries et
          <code>tracking-prod-records.csv</code> pour les films).</em>
        </p>
        <div class="import-actions">
          <button id="import-shows-btn" class="btn btn--ghost">Importer mes séries</button>
          <button id="import-movies-btn" class="btn btn--ghost">Importer mes films</button>
        </div>
      </section>

      <section class="stats-section-export">
        <h2>Sauvegarder mes données</h2>
        <p class="import-hint">
          Télécharge un ZIP contenant tes données complètes en JSON (journal avec notes et commentaires, bibliothèque, favoris, badges) et deux CSV (séries et films).<br>
          <br><em>(Les CSV sont réimportables via les boutons "Importer mes séries"/"Importer mes films" ci-dessus, mais ne conservent pas tes notes : le JSON, oui. Seules tes propres données y figurent.)</em>
        </p>
        <button id="export-data-btn" class="btn btn--ghost">Exporter mes données</button>
      </section>

      <section class="stats-section-logout">
       <h2>Déconnexion</h2>
        <button id="logout-profile-btn" class="btn btn--ghost">Se déconnecter</button>
      </section>

      <section class="stats-section-danger">
        <h2 class="danger-h2">Zone de danger</h2>
        <button id="delete-account-btn" class="btn btn--danger">Supprimer mon compte</button>
      </section>
    </div>
  `;
}

// ---------- BADGES ----------
// Billet de cinéma : vignette (illustration) / perforation / souche (niveau,
// poinçons, nom). La couleur d'accent vient de badge.accentColor (variable de
// thème), moutarde par défaut.
// ponytail: l'illustration est le disque central du PNG existant, recadré en
// CSS (.badge-vig-img) — aucun nouvel asset à produire.
function badgeIconHTML(badge) {
  if (badge.iconImage) {
    return `<img class="badge-vig-img" src="${badge.iconImage}" alt="${badge.name}" loading="lazy">`;
  }
  return `<span class="badge-vig-emoji">${badge.icon}</span>`;
}

function badgeCardHTML(badge, info) {
  const tier = info?.tier || 0;
  const earned = tier > 0;
  const accent = badge.accentColor || "var(--mustard)";
  let eyebrow = earned ? "Obtenu" : "Pas encore débloqué";
  let punchesHTML = "";
  let counterHTML = "";

  if (badge.tiers) {
    const maxTier = badge.tiers.length;
    const value = info?.value || 0;
    const nextThreshold = tier < maxTier ? badge.tiers[tier] : null;
    const unit = badge.unit === "percent" ? "%" : "";
    const format = badge.formatValue || ((v) => `${v}${unit}`);
    const counterText = nextThreshold != null ? `${format(value)}/${format(nextThreshold)}` : format(value);
    eyebrow = earned ? `Niveau ${tier}/${maxTier}${tier >= maxTier ? " · max" : ""}` : eyebrow;
    punchesHTML = `<div class="badge-punches">${Array.from(
      { length: maxTier },
      (_, i) => `<span class="badge-hole ${i < tier ? "badge-hole--punched" : ""}"></span>`
    ).join("")}</div>`;
    counterHTML = `<span class="badge-progress-counter">${counterText}</span>`;
  }

  return `
    <div class="badge-card ${earned ? "badge-card--earned" : ""}" style="--accent:${accent}">
      <div class="badge-top"><div class="badge-vig">${badgeIconHTML(badge)}</div></div>
      <div class="badge-perf"></div>
      <div class="badge-stub">
        <span class="badge-eyebrow">${eyebrow}</span>
        ${punchesHTML}
        <span class="badge-name">${badge.name}</span>
        ${counterHTML}
        <span class="badge-desc">${badge.description}</span>
      </div>
    </div>`;
}

function badgesTemplate(earned) {
  return `
    <div class="badges-grid">
      ${BADGES.map((b) => badgeCardHTML(b, earned[b.key])).join("")}
    </div>
  `;
}

App.init();