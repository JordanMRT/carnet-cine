import { serve } from "https://deno.land/std@0.190.0/http/server.ts";

const TVDB_API_KEY = Deno.env.get("TVDB_API_KEY");
const TVDB_PIN = Deno.env.get("TVDB_PIN"); // optionnel, laisse vide si pas d'abonné

const SUPABASE_URL = Deno.env.get("SUPABASE_URL");
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY");
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

let cachedToken: string | null = null;
let tokenExpiresAt = 0; // timestamp ms

async function getToken(): Promise<string> {
  // Les tokens TheTVDB v4 sont valides ~1 mois ; on les garde en mémoire
  // pour la durée de vie de l'instance (chaude entre requêtes rapprochées),
  // au lieu de se reconnecter à chaque appel.
  if (cachedToken && Date.now() < tokenExpiresAt) {
    return cachedToken;
  }

  const body: Record<string, string> = { apikey: TVDB_API_KEY! };
  if (TVDB_PIN) body.pin = TVDB_PIN;

  const res = await fetch("https://api4.thetvdb.com/v4/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`Connexion à TheTVDB échouée (${res.status})`);
  const json = await res.json();
  cachedToken = json.data.token;
  // Marge de sécurité : considéré expiré 1h avant l'échéance réelle.
  tokenExpiresAt = Date.now() + 27 * 24 * 60 * 60 * 1000;
  return cachedToken;
}

// verify_jwt laisserait passer la clé anon, qui est publique : on exige un
// compte connecté, ou la clé service role (send-release-notifications).
async function isAllowed(req: Request): Promise<boolean> {
  const authorization = req.headers.get("Authorization");
  if (!authorization) return false;
  if (SERVICE_ROLE_KEY && authorization === `Bearer ${SERVICE_ROLE_KEY}`) return true;
  const res = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
    headers: { Authorization: authorization, apikey: ANON_KEY! },
  });
  return res.ok;
}

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    if (!(await isAllowed(req))) {
      return new Response(JSON.stringify({ error: "Non autorisé" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const payload = await req.json();
    // tvdbId part dans l'URL appelée : uniquement un entier positif.
    if (payload.tvdbId != null && !/^[1-9]\d*$/.test(String(payload.tvdbId))) {
      return new Response(JSON.stringify({ error: "tvdbId invalide" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    const token = await getToken();

    // ---- Recherche par titre (repli pour les films, sans tvdb_id via TMDB) ----
    if (payload.action === "search") {
      const { query, mediaType } = payload;
      if (!query) {
        return new Response(JSON.stringify({ error: "Requête manquante" }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      const type = mediaType === "movie" ? "movie" : "series";
      const url = `https://api4.thetvdb.com/v4/search?query=${encodeURIComponent(query)}&type=${type}`;
      const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
      if (!res.ok) {
        return new Response(JSON.stringify({ error: `TheTVDB a répondu ${res.status}` }), {
          status: 502,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      const json = await res.json();
      const results = (json.data || []).slice(0, 5).map((r: any) => ({
        tvdbId: r.tvdb_id ? Number(r.tvdb_id) : Number(String(r.id).replace(/\D/g, "")),
        name: r.name,
        year: r.year || null,
      }));
      return new Response(JSON.stringify({ results }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // ---- Créneau de diffusion habituel d'une série ----
    if (payload.action === "seriesInfo") {
      const { tvdbId } = payload;
      if (!tvdbId) {
        return new Response(JSON.stringify({ error: "tvdbId manquant" }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      const res = await fetch(`https://api4.thetvdb.com/v4/series/${tvdbId}/extended`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        return new Response(JSON.stringify({ error: `TheTVDB a répondu ${res.status}` }), {
          status: 502,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      const json = await res.json();
      return new Response(JSON.stringify({ airsTime: json.data?.airsTime || null }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // ---- Personnages (comportement par défaut) ----
    const { mediaType, tvdbId } = payload;
    if (!tvdbId || !["movie", "series"].includes(mediaType)) {
      return new Response(JSON.stringify({ error: "Paramètres invalides" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const endpoint =
      mediaType === "movie"
        ? `https://api4.thetvdb.com/v4/movies/${tvdbId}/extended`
        : `https://api4.thetvdb.com/v4/series/${tvdbId}/extended`;

    const res = await fetch(endpoint, { headers: { Authorization: `Bearer ${token}` } });
    if (!res.ok) {
      return new Response(JSON.stringify({ error: `TheTVDB a répondu ${res.status}` }), {
        status: 502,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    const json = await res.json();

    // TheTVDB renvoie toutes les personnes créditées dans "characters"
    // (comédiens, mais aussi réalisateurs, scénaristes, producteurs...),
    // distinguées par le champ peopleType. On ne garde que les comédiens.
    const ACTOR_TYPES = new Set(["Actor", "Guest Star"]);
    const characters = (json.data?.characters || [])
      .filter((c: any) => (c.image || c.personImgURL) && (!c.peopleType || ACTOR_TYPES.has(c.peopleType)))
      .map((c: any) => ({
        characterName: c.name || null,
        characterImage: c.image || null,
        personName: c.personName || null,
        personImage: c.personImgURL || null,
      }));

    return new Response(JSON.stringify({ characters }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (err) {
    return new Response(JSON.stringify({ error: String(err) }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});