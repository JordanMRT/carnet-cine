import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.119.2";
import webpush from "npm:web-push@3.6.7";

const TMDB_API_KEY = Deno.env.get("TMDB_API_KEY");
const CRON_SECRET = Deno.env.get("CRON_SECRET");
const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

webpush.setVapidDetails(
  Deno.env.get("VAPID_SUBJECT")!,
  Deno.env.get("VAPID_PUBLIC_KEY")!,
  Deno.env.get("VAPID_PRIVATE_KEY")!
);

const supabase = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);

async function tmdb(path: string, language = "fr-FR") {
  const sep = path.includes("?") ? "&" : "?";
  const res = await fetch(`https://api.themoviedb.org/3${path}${sep}api_key=${TMDB_API_KEY}&language=${language}`);
  if (!res.ok) throw new Error(`TMDB ${res.status}`);
  return res.json();
}

// Heure/date à Paris, pas le fuseau du serveur (UTC) — c'est cette
// date-là qui doit correspondre à "aujourd'hui" pour des utilisateurs
// français, surtout maintenant qu'on tourne plusieurs fois par jour.
function nowInParis() {
  const fmt = new Intl.DateTimeFormat("fr-FR", {
    timeZone: "Europe/Paris",
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hour12: false,
  });
  const p = Object.fromEntries(fmt.formatToParts(new Date()).map((x) => [x.type, x.value]));
  return { dateStr: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour), minute: Number(p.minute) };
}

// TheTVDB mélange les formats selon les séries : "21:00" ou "3:00 AM".
function parseAirsTime(raw: string | null) {
  if (!raw) return null;
  const ampm = raw.match(/^(\d{1,2}):(\d{2})\s*([AP]M)$/i);
  if (ampm) {
    let hour = parseInt(ampm[1], 10) % 12;
    if (/PM/i.test(ampm[3])) hour += 12;
    return { hour, minute: parseInt(ampm[2], 10) };
  }
  const h24 = raw.match(/^(\d{1,2}):(\d{2})$/);
  if (h24) return { hour: parseInt(h24[1], 10), minute: parseInt(h24[2], 10) };
  return null;
}

// Créneau habituel de la série via TheTVDB (par tvdb-proxy, même
// authentification que le reste de l'app, pas dupliquée ici).
// Approximation assumée : traité comme heure française, alors que
// TheTVDB ne garantit pas le fuseau d'origine — mieux que de supposer
// minuit, mais imparfait pour une série dont le réseau d'origine est
// dans un fuseau très différent.
// Même logique de préférence que côté client (js/tmdb.js) : on ignore
// avant-premières/festivals pour ne garder que la sortie publique dans
// les principaux pays francophones puis anglophones.
async function getPublicReleaseDate(movieId: string | number) {
  try {
    const releases = await tmdb(`/movie/${movieId}/release_dates`);
    const preferredCountries = ["FR", "BE", "CH", "CA", "US", "GB"];
    for (const countryCode of preferredCountries) {
      const country = releases.results.find((r: any) => r.iso_3166_1 === countryCode);
      if (!country) continue;
      const publicRelease = country.release_dates.find((rd: any) => rd.type === 3 || rd.type === 4);
      if (publicRelease) return publicRelease.release_date.slice(0, 10);
    }
    // Aucun pays prioritaire n'a de sortie salle/digital renseignée : on élargit
    // à tous les pays plutôt que d'abandonner, toujours filtré type 3/4 (jamais
    // l'avant-première, type 1) — cas des films Netflix mondiaux sans découpage
    // pays par pays dans les pays prioritaires.
    for (const country of releases.results) {
      const publicRelease = country.release_dates.find((rd: any) => rd.type === 3 || rd.type === 4);
      if (publicRelease) return publicRelease.release_date.slice(0, 10);
    }
  } catch (e) {
    console.error(`TMDB release_dates film ${movieId}`, e);
  }
  return null;
}

async function getAirsTime(showTmdbId: string | number) {
  try {
    const externalIds = await tmdb(`/tv/${showTmdbId}/external_ids`);
    if (!externalIds.tvdb_id) return null;
    const res = await fetch(`${SUPABASE_URL}/functions/v1/tvdb-proxy`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${SERVICE_ROLE_KEY}` },
      body: JSON.stringify({ action: "seriesInfo", tvdbId: externalIds.tvdb_id }),
    });
    if (!res.ok) {
      // Sans créneau, l'épisode du jour part sans attendre sa diffusion :
      // à rendre visible dans les logs (401 = clé refusée par le proxy).
      console.error(`tvdb-proxy a répondu ${res.status} (série ${showTmdbId})`);
      return null;
    }
    const json = await res.json();
    return parseAirsTime(json.airsTime);
  } catch {
    return null;
  }
}

serve(async (req) => {
  if (req.headers.get("x-cron-secret") !== CRON_SECRET) {
    return new Response("Non autorisé", { status: 401 });
  }

  // Chemin de test : envoie une notification factice à un seul
  // utilisateur, sans toucher au scan des watchlists ni à la table
  // anti-doublon. Jamais utilisé par le cron.
  const body = await req.json().catch(() => ({}));
  if (body.test && body.userId) {
    const { data: testSubs } = await supabase
      .from("push_subscriptions").select("*").eq("user_id", body.userId);
    if (!testSubs?.length) return new Response("Aucun abonnement pour cet utilisateur", { status: 404 });

    const payload = {
      title: body.title ?? "Ceci est un test 🦋",
      body: body.body ?? "Si cette notification apparaît, alors toute la logique fonctionne.",
      url: body.url ?? "#/upcoming",
    };
    for (const sub of testSubs) {
      await webpush.sendNotification(
        { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
        JSON.stringify(payload)
      );
    }
    return new Response("Test envoyé", { status: 200 });
  }

  // Mode essai : la vraie détection sur UN compte, sans rien écrire en base.
  // { essai: true, userId, date?: "AAAA-MM-JJ", envoyer?: true }
  // Une copie déployée sous un nom en "essai" ne sait faire que ça.
  const essai = Boolean(body.essai);
  if (!essai && new URL(req.url).pathname.includes("essai")) {
    return new Response("Cette copie n'accepte que le mode essai", { status: 400 });
  }
  if (essai && !body.userId) return new Response("userId manquant", { status: 400 });

  const paris = nowInParis();
  const simulatedDate = essai && body.date ? String(body.date) : null;
  if (simulatedDate && !/^\d{4}-\d{2}-\d{2}$/.test(simulatedDate)) {
    return new Response("date attendue au format AAAA-MM-JJ", { status: 400 });
  }
  const today = simulatedDate ?? paris.dateStr;
  // Date simulée : la journée est considérée comme terminée.
  const nowHour = simulatedDate ? 23 : paris.hour;
  const nowMinute = simulatedDate ? 59 : paris.minute;
  // La veille sert à rattraper les épisodes diffusés après le dernier passage.
  const yesterday = new Date(Date.parse(`${today}T12:00:00Z`) - 86400000).toISOString().slice(0, 10);

  const { data: subs } = await supabase.from("push_subscriptions").select("*");
  const userIds = essai ? [String(body.userId)] : [...new Set((subs || []).map((s) => s.user_id))];
  if (!userIds.length) return new Response("Aucun abonné", { status: 200 });

  // ---- Wrapped annuel : notification unique le 20 décembre, dès 9h (Paris) ----
  // Le Wrapped s'ouvre à 9h00 dans l'app (activeWrappedYear, js/app.js) : le
  // passage du cron de 9h05 envoie la notification. Si ce passage échoue, les
  // suivants (10h05, 11h05…) rattrapent. wrapped_notifications_sent (clé
  // primaire user_id+year) garantit qu'un seul envoi passe, même si ce bloc
  // s'exécute plusieurs fois le 20 décembre.
  if (!essai && today.endsWith("-12-20") && nowHour >= 9) {
    const wrappedYear = Number(today.slice(0, 4));
    for (const userId of userIds) {
      const { error } = await supabase
        .from("wrapped_notifications_sent")
        .insert({ user_id: userId, year: wrappedYear });
      if (error) continue; // déjà envoyée cette année pour cet utilisateur

      const payload = {
        title: "Ton bilan ciné de l'année est prêt !",
        body: "Découvre ton récap' Time To Binge maintenant 🎬✨.",
        url: `#/wrapped/${wrappedYear}`,
      };
      const userSubs = (subs || []).filter((s) => s.user_id === userId);
      let delivered = 0;
      let transientFailures = 0;
      for (const sub of userSubs) {
        try {
          await webpush.sendNotification(
            { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
            JSON.stringify(payload)
          );
          delivered++;
        } catch (err: any) {
          if (err.statusCode === 404 || err.statusCode === 410) {
            await supabase.from("push_subscriptions").delete().eq("endpoint", sub.endpoint);
          } else {
            transientFailures++;
            console.error("Envoi push Wrapped échoué", err.statusCode, err.body ?? err);
          }
        }
      }

      // Même règle que pour les sorties : aucun envoi abouti et un échec
      // temporaire (ni 404 ni 410) → on libère le verrou, le passage suivant
      // du cron (10h05, 11h05…) réessaiera.
      if (!delivered && transientFailures) {
        const { error: unlockError } = await supabase
          .from("wrapped_notifications_sent")
          .delete()
          .eq("user_id", userId).eq("year", wrappedYear);
        if (unlockError) console.error("Libération du verrou Wrapped impossible", unlockError);
      }
    }
  }

  for (const userId of userIds) {
    const candidates: {
      title: string; body: string; url: string;
      mediaType: "movie" | "tv"; tmdbId: string; season: number | null; episode: number | null;
    }[] = [];

    // ---- Films de la watchlist (date seule : TMDB ne fournit pas
    // d'heure de sortie pour les films) ----
    const { data: watchlistMovies } = await supabase
      .from("library").select("tmdb_id, title")
      .eq("user_id", userId).eq("media_type", "movie").eq("status", "watchlist");

    for (const movie of watchlistMovies || []) {
      try {
        const publicReleaseDate = await getPublicReleaseDate(movie.tmdb_id);
        // Pas de fallback sur data.release_date (TMDB) : ce champ générique peut
        // correspondre à une avant-première et bloquerait silencieusement toute
        // notif future une fois figé sur une date passée. On préfère ne pas
        // notifier plutôt que notifier sur la mauvaise date.
        if (!publicReleaseDate) {
          console.error(`Aucune date de sortie publique fiable trouvée pour le film ${movie.tmdb_id}`);
        } else if (publicReleaseDate === today) {
          candidates.push({
            title: `${movie.title} est sorti aujourd'hui 🎬`,
            body: "C'est dans ta watchlist ! Direction la fiche ?",
            url: `#/show/movie-${movie.tmdb_id}`,
            mediaType: "movie", tmdbId: String(movie.tmdb_id), season: null, episode: null,
          });
        }
      } catch (e) {
        console.error(`TMDB film ${movie.tmdb_id}`, e);
      }
    }

    // ---- Prochain épisode des séries en cours ----
    // + séries marquées "Terminé" à la main dont TMDB ne dit pas qu'elles
    // sont finies (ni "Ended" ni "Canceled") : une nouvelle saison peut
    // encore arriver, on ne veut pas la rater.
    const { data: watchingShows } = await supabase
      .from("library").select("tmdb_id, title, status")
      .eq("user_id", userId).eq("media_type", "tv").in("status", ["watching", "completed"]);

    const checkShow = async (show: any): Promise<typeof candidates> => {
      try {
        const showData = await tmdb(`/tv/${show.tmdb_id}`);
        // Série "Terminé" ET vraiment finie côté TMDB : rien à surveiller.
        if (show.status === "completed" && ["Ended", "Canceled"].includes(showData.status)) return [];

        const { data: entries } = await supabase
          .from("diary_entries").select("season, episode")
          .eq("user_id", userId).eq("media_type", "tv").eq("tmdb_id", show.tmdb_id);
        const watchedKeys = new Set((entries || []).map((e) => `${e.season}x${e.episode}`));
        const startSeason = entries?.length ? Math.max(...entries.map((e) => e.season || 1)) : 1;

        const lastSeasonToCheck = Math.min(startSeason + 1, showData.number_of_seasons || startSeason);

        let todayEp: any = null;
        let yesterdayEp: any = null;
        for (let s = startSeason; s <= lastSeasonToCheck; s++) {
          // Même règle que resolveDisplayTitle() côté client : original anglais → noms d'épisodes en anglais
          const season = await tmdb(`/tv/${show.tmdb_id}/season/${s}`, showData.original_language === "en" ? "en-US" : "fr-FR");
          const episodes = (season.episodes || []).map((ep: any) => ({
            ...ep, season: s, watched: watchedKeys.has(`${s}x${ep.episode_number}`),
          }));
          todayEp ??= episodes.find((ep: any) => !ep.watched && ep.air_date === today);
          // Veille : uniquement le PREMIER épisode de cette date, sinon une
          // saison sortie d'un bloc renotifierait le suivant après visionnage.
          yesterdayEp ??= episodes.find((ep: any) => ep.air_date === yesterday);
        }

        // Créneau connu : on attend qu'il soit passé (épisode du jour
        // seulement). Créneau inconnu : dès que la date correspond.
        if (todayEp) {
          const airsTime = await getAirsTime(show.tmdb_id);
          if (airsTime && (nowHour < airsTime.hour || (nowHour === airsTime.hour && nowMinute < airsTime.minute))) {
            todayEp = null;
          }
        }

        return [yesterdayEp?.watched ? null : yesterdayEp, todayEp].filter(Boolean).map((ep: any) => ({
          title: `${show.title}: l'épisode ${ep.episode_number} est sorti 📺`,
          body: `Saison ${ep.season}${ep.name ? " · " + ep.name : ""}`,
          url: `#/episode/${show.tmdb_id}-${ep.season}-${ep.episode_number}`,
          mediaType: "tv" as const, tmdbId: String(show.tmdb_id), season: ep.season, episode: ep.episode_number,
        }));
      } catch (e) {
        console.error(`TMDB série ${show.tmdb_id}`, e);
        return [];
      }
    };

    // Par groupes de 10 séries en parallèle (au lieu d'une par une) : les
    // séries "Terminé" à re-vérifier ajoutent des appels TMDB, et la
    // fonction a une durée maximale. Promise.all garde l'ordre des séries.
    const showsToCheck = watchingShows || [];
    for (let i = 0; i < showsToCheck.length; i += 10) {
      const results = await Promise.all(showsToCheck.slice(i, i + 10).map(checkShow));
      for (const found of results) candidates.push(...found);
    }

    if (essai) {
      let envoyes = 0;
      const erreurs: unknown[] = [];
      const userSubs = (subs || []).filter((s) => s.user_id === userId);
      if (body.envoyer === true && candidates.length) {
        const essaiPayload = candidates.length === 1 ? candidates[0] : {
          title: `${candidates.length} nouveautés 🎬`,
          body: candidates.map((n) => n.title).join(" · "),
          url: "#/upcoming",
        };
        for (const sub of userSubs) {
          try {
            await webpush.sendNotification(
              { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
              JSON.stringify(essaiPayload)
            );
            envoyes++;
          } catch (err: any) {
            erreurs.push(err.statusCode ?? String(err));
          }
        }
      }
      return new Response(JSON.stringify({
        jour: today, veille: yesterday,
        trouves: candidates.map((c) => `${c.title} — ${c.body}`),
        appareils: userSubs.length, envoyes, erreurs,
      }, null, 2), { headers: { "Content-Type": "application/json" } });
    }

    if (!candidates.length) continue;

    // Verrou anti-doublon par élément (cf. explication plus haut).
    const toSend = [];
    for (const c of candidates) {
      const { error } = await supabase.from("sent_notifications").insert({
        user_id: userId, media_type: c.mediaType, tmdb_id: c.tmdbId,
        season: c.season, episode: c.episode, sent_date: today,
      });
      if (!error) toSend.push(c);
      else if (error.code !== "23505") console.error("Verrou anti-doublon impossible", error);
    }
    if (!toSend.length) continue;

    const payload =
      toSend.length === 1
        ? toSend[0]
        : {
            title: `${toSend.length} nouveautés 🎬`,
            body: toSend.map((n) => n.title).join(" · "),
            url: "#/upcoming",
          };

    const userSubs = (subs || []).filter((s) => s.user_id === userId);
    let delivered = 0;
    let transientFailures = 0;
    for (const sub of userSubs) {
      try {
        await webpush.sendNotification(
          { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
          JSON.stringify(payload)
        );
        delivered++;
      } catch (err: any) {
        if (err.statusCode === 404 || err.statusCode === 410) {
          await supabase.from("push_subscriptions").delete().eq("endpoint", sub.endpoint);
        } else {
          transientFailures++;
          console.error("Envoi push échoué", err.statusCode, err.body ?? err);
        }
      }
    }

    // Aucun envoi n'a abouti et au moins un a échoué pour une raison
    // temporaire (ni 404 ni 410) : on libère le verrou pour que le passage
    // suivant du cron réessaie, au lieu de perdre la notification du jour.
    // ponytail: pas de suppression d'abonnement sur 400/401/403 — une erreur
    // de clés VAPID viderait tous les abonnements d'un coup.
    if (!delivered && transientFailures) {
      for (const c of toSend) {
        let q = supabase.from("sent_notifications").delete()
          .eq("user_id", userId).eq("media_type", c.mediaType)
          .eq("tmdb_id", c.tmdbId).eq("sent_date", today);
        q = c.season === null ? q.is("season", null) : q.eq("season", c.season);
        q = c.episode === null ? q.is("episode", null) : q.eq("episode", c.episode);
        const { error } = await q;
        if (error) console.error("Libération du verrou impossible", error);
      }
    }
  }

  return new Response("OK", { status: 200 });
});