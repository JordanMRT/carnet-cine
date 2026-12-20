const SW_VERSION = "2026-12-20-1"; // ⚠️ change cette valeur à chaque déploiement
const CACHE_NAME = `timetobinge-${SW_VERSION}`;

// App shell : fichiers statiques du projet, mis en cache dès l'installation
// pour que les visites suivantes (et l'ouverture en PWA installée) se
// chargent depuis le disque plutôt que de refaire un aller-retour réseau
// pour chaque fichier JS/CSS.
const APP_SHELL = [
  "./",
  "./index.html",
  "./css/style.css",
  "./manifest.json",
  "./brand-top.png",
  "./ttb-logo-ticketcorn-flat.png",
  "./ttb-logo-ticketcorn-shadow.png",
  "./ttb-logo-ticketcorn-halloween.png",
  "./ttb-logo-ticketcorn-noel.png",
  "./favico.ico",
  "./assets/poster-placeholder.svg",
  "./js/config.js",
  "./js/utils.js",
  "./js/tmdb.js",
  "./js/supabase-client.js",
  "./js/tvdb-client.js",
  "./js/badges.js",
  "./js/stats.js",
  "./js/import.js",
  "./js/library-builder.js",
  "./js/runtime-enrichment.js",
  "./js/ticket-share.js",
  "./js/themes.js",
  "./js/install-prompt.js",
  "./js/notification-prompt.js",
  "./js/update-prompt.js",
  "./js/app.js",
  "./js/wrapped.js",
  "./js/layouts.js",
  "./js/ticket-story.js",
  "./js/wrapped-ui.js",
  "./js/wrapped-anim.js",
  "./css/wrapped-anim.css",
  "./ttb-logo-ticket.png",
];

self.addEventListener("install", (event) => {
  console.log("Service Worker installé");
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      Promise.all(
        APP_SHELL.map((url) =>
          // { cache: "reload" } force le navigateur à ignorer son cache HTTP
          // disque et à retélécharger vraiment le fichier, pour ne pas
          // précacher par erreur une ancienne version encore "fraîche" selon
          // les en-têtes Cache-Control de GitHub Pages (cf. bug de mise à
          // jour incomplète après tap sur "Mettre à jour").
          fetch(url, { cache: "reload" })
            .then((res) => {
              if (res && res.ok) return cache.put(url, res);
            })
            .catch((err) => console.warn(`Précache impossible pour ${url} :`, err))
        )
      )
    )
  );
});

self.addEventListener("activate", (event) => {
  console.log("Service Worker activé");
  event.waitUntil(
    Promise.all([
      // Nettoie les caches des anciennes versions du service worker.
      caches.keys().then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
      ),
      clients.claim(),
    ])
  );
});

self.addEventListener("message", (event) => {
  if (event.data?.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
});

// Stratégie de cache volontairement limitée à l'app shell (fichiers
// statiques same-origin ci-dessus) : les données (Supabase) et les
// métadonnées/images (TMDB) partent toujours au réseau, pour ne jamais
// afficher un journal ou des posters obsolètes.
//
// L'app shell se met à jour par UNE seule voie : le changement de SW_VERSION
// (nouveau cache précaché d'un bloc à l'installation, activé quand l'utilisateur
// touche "Mettre à jour"). Aucun fichier n'est rafraîchi individuellement en
// arrière-plan : c'est ce qui permettait à un ancien service worker d'écrire des
// fichiers neufs dans son cache pendant une mise à jour, et de servir un mélange
// d'anciens et de nouveaux fichiers.
self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // TMDB, Supabase, polices, etc.
  // Vérification de mise à jour : toujours le réseau, jamais le cache.
  if (url.pathname.endsWith("/changelog.json")) return;
  // Développement local (Live Server) : jamais de cache, sinon un fichier modifié
  // n'apparaîtrait qu'après un changement de SW_VERSION.
  if (url.hostname === "localhost" || url.hostname === "127.0.0.1") return;

  event.respondWith(
    (async () => {
      const isNavigation = req.mode === "navigate";
      let cache = null;
      try {
        // Uniquement le cache de CETTE version (jamais celui d'une autre).
        cache = await caches.open(CACHE_NAME);
        // Une navigation peut porter une query (?src=notification) : on l'ignore
        // pour retrouver la page précachée.
        const cached = await cache.match(req, { ignoreSearch: isNavigation });
        if (cached) return cached;
      } catch (err) {
        console.warn("Lecture du cache impossible, passage par le réseau :", err);
      }
      // Fichier absent du cache : réseau (jamais de page blanche à cause du cache).
      try {
        return await fetch(req);
      } catch (err) {
        // Hors ligne : une navigation retombe sur l'app shell plutôt que sur
        // la page d'erreur du navigateur.
        if (isNavigation && cache) {
          const shell = (await cache.match("./index.html")) || (await cache.match("./"));
          if (shell) return shell;
        }
        throw err;
      }
    })()
  );
});

// ---------- NOTIFICATIONS PUSH ----------
// Payload envoyé par l'Edge Function (bloc 6) : { title, body, url }
// où url est le hash de route à ouvrir au clic (ex: "#/show/movie-560").
self.addEventListener("push", (event) => {
  let payload = { title: "Time To Binge", body: "" };
  try {
    payload = event.data.json();
  } catch {
    // payload absent ou non-JSON : on garde les valeurs par défaut
  }

  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      icon: "./ttb-logo-ticketcorn-flat.png",
      badge: "./ttb-logo-ticketcorn-flat.png",
      data: { url: payload.url || "" },
    })
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const hash = event.notification.data?.url || "";
  // Le paramètre src=notification permet à l'app de détecter ce cas
  // précis au démarrage, pour insérer une entrée d'accueil avant la
  // fiche ciblée dans l'historique (cf. js/app.js).
  const fullUrl = new URL(`?src=notification${hash}`, self.registration.scope).href;

  event.waitUntil(
    clients.matchAll({ type: "window", includeUncontrolled: true }).then((windowClients) => {
      // Une fenêtre TTB est déjà ouverte : on la réutilise, sans recharger
      // la page (juste changer de route, comme une navigation normale).
      for (const client of windowClients) {
        if ("focus" in client) {
          client.postMessage({ type: "NOTIFICATION_NAVIGATE", hash });
          return client.focus();
        }
      }
      // Sinon, nouvelle fenêtre directement sur la bonne fiche.
      return clients.openWindow(fullUrl);
    })
  );
});