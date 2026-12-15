-- ============================================================================
-- TTB — SCHÉMA DE LA BASE (sauvegarde et documentation)
-- ============================================================================
-- État de la prod au 2026-12-15, reconstitué à partir d'un export réel
-- (supabase/export-schema.sql).
--
-- Ce fichier n'est JAMAIS lancé sur la base en production : il sert de trace et de
-- sauvegarde. Il se rejoue uniquement sur une base VIDE (garde-fou ci-dessous) et
-- doit alors reproduire la prod à l'identique.
--
-- À mettre à jour à chaque changement fait directement dans Supabase : relancer
-- supabase/export-schema.sql et reporter les écarts ici.
--
-- Ne contient volontairement aucun secret (ni CRON_SECRET, ni clés).
-- Les migrations de données passées (ex. recopie de avg_rating dans series_rating)
-- n'y figurent plus : elles ont été appliquées une fois pour toutes.
-- ============================================================================

do $$
begin
  if to_regclass('public.library') is not null then
    raise exception 'Base non vide : ce fichier ne se lance que sur une base vide.';
  end if;
end $$;

-- Extensions. pg_cron, pg_net et supabase_vault sont activées depuis le
-- tableau de bord Supabase (Database > Extensions) ; pg_stat_statements et plpgsql
-- sont déjà fournies par Supabase.
create extension if not exists pgcrypto;
create extension if not exists "uuid-ossp";


-- ============================================================================
-- TABLES
-- ============================================================================

-- Bibliothèque : une ligne par film/série (à voir / en cours / terminé / abandonné).
-- Reconstruite côté client depuis le journal (js/library-builder.js) ; series_rating
-- (note de série) et rewatch_started_at (début d'un revisionnage) sont, eux, saisis
-- par l'utilisateur et jamais recalculés.
create table public.library (
  id uuid not null default gen_random_uuid(),
  user_id uuid not null,
  tmdb_id bigint not null,
  media_type text not null,
  title text not null,
  poster_path text,
  status text not null,
  added_at timestamp with time zone default now(),
  updated_at timestamp with time zone default now(),
  first_watched_date date,
  last_watched_date date,
  watch_count integer default 0,
  watched_episodes integer default 0,
  total_episodes integer default 0,
  progress numeric(5,2) default 0,
  total_seasons integer default 0,
  tmdb_last_sync timestamp with time zone,
  avg_rating numeric(3,1),
  last_note text,
  series_rating numeric(3,1),
  rewatch_started_at timestamp with time zone,
  constraint library_pkey PRIMARY KEY (id),
  constraint library_user_id_tmdb_id_media_type_key UNIQUE (user_id, tmdb_id, media_type),
  constraint library_media_type_check CHECK ((media_type = ANY (ARRAY['movie'::text, 'tv'::text]))),
  constraint library_status_check CHECK ((status = ANY (ARRAY['watchlist'::text, 'watching'::text, 'completed'::text, 'dropped'::text]))),
  constraint library_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE
);

-- Journal de visionnage : chaque « ticket » (un film vu, un épisode vu, un revisionnage).
create table public.diary_entries (
  id uuid not null default gen_random_uuid(),
  user_id uuid not null,
  tmdb_id bigint,
  media_type text not null,
  title text not null,
  poster_path text,
  season integer,
  episode integer,
  watched_date date not null,
  rating numeric(3,1),
  rewatch boolean default false,
  note text,
  genres text[] default '{}'::text[],
  runtime_minutes integer,
  created_at timestamp with time zone default now(),
  air_date date,
  constraint diary_entries_pkey PRIMARY KEY (id),
  constraint diary_entries_media_type_check CHECK ((media_type = ANY (ARRAY['movie'::text, 'tv'::text]))),
  constraint diary_entries_rating_check CHECK (((rating >= (0)::numeric) AND (rating <= (10)::numeric))),
  constraint diary_entries_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE
);

-- Badges obtenus (clé du badge + palier).
create table public.badges (
  id uuid not null default gen_random_uuid(),
  user_id uuid not null,
  badge_key text not null,
  earned_at timestamp with time zone default now(),
  tier integer default 1,
  constraint badges_pkey PRIMARY KEY (id),
  constraint badges_user_id_badge_key_key UNIQUE (user_id, badge_key),
  constraint badges_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE
);

-- Profils : pseudo (unique, insensible à la casse), avatar, bannière, confidentialité.
-- avatar_url / banner_path viennent de ce que chacun écrit : le client n'affiche que
-- les images https de image.tmdb.org et artworks.thetvdb.com (safeImageUrl).
create table public.profiles (
  id uuid not null,
  username text not null,
  avatar_path text,
  avatar_url text,
  banner_path text,
  is_searchable boolean not null default false,
  visibility text not null default 'followers'::text,
  updated_at timestamp with time zone default now(),
  constraint profiles_pkey PRIMARY KEY (id),
  constraint profiles_visibility_check CHECK ((visibility = ANY (ARRAY['public'::text, 'followers'::text, 'private'::text]))),
  constraint profiles_id_fkey FOREIGN KEY (id) REFERENCES auth.users(id) ON DELETE CASCADE
);

-- Abonnements. Une demande est créée en 'pending' ; l'accepter crée aussi le suivi
-- retour (cf. respondToRequest dans js/supabase-client.js).
create table public.follows (
  id uuid not null default gen_random_uuid(),
  follower_id uuid not null,
  followed_id uuid not null,
  status text not null default 'pending'::text,
  created_at timestamp with time zone default now(),
  constraint follows_pkey PRIMARY KEY (id),
  constraint follows_follower_id_followed_id_key UNIQUE (follower_id, followed_id),
  constraint follows_check CHECK ((follower_id <> followed_id)),
  constraint follows_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'accepted'::text]))),
  constraint follows_followed_id_fkey FOREIGN KEY (followed_id) REFERENCES auth.users(id) ON DELETE CASCADE,
  constraint follows_follower_id_fkey FOREIGN KEY (follower_id) REFERENCES auth.users(id) ON DELETE CASCADE
);

-- Films et séries favoris.
create table public.favorites (
  id uuid not null default gen_random_uuid(),
  user_id uuid not null,
  tmdb_id bigint not null,
  media_type text not null,
  created_at timestamp with time zone default now(),
  title text,
  poster_path text,
  constraint favorites_pkey PRIMARY KEY (id),
  constraint favorites_user_id_tmdb_id_media_type_key UNIQUE (user_id, tmdb_id, media_type),
  constraint favorites_media_type_check CHECK ((media_type = ANY (ARRAY['movie'::text, 'tv'::text]))),
  constraint favorites_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE
);

-- Abonnements Web Push (VAPID), un par appareil. La ligne est retirée à la
-- déconnexion (releasePushSubscription dans js/notification-prompt.js).
create table public.push_subscriptions (
  id uuid not null default gen_random_uuid(),
  user_id uuid not null,
  endpoint text not null,
  p256dh text not null,
  auth text not null,
  created_at timestamp with time zone not null default now(),
  constraint push_subscriptions_pkey PRIMARY KEY (id),
  constraint push_subscriptions_user_id_endpoint_key UNIQUE (user_id, endpoint),
  constraint push_subscriptions_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE
);

-- Verrou anti-doublon des notifications de sortie (send-release-notifications).
-- Une ligne insérée avec succès = notification à envoyer ; violation de l'index unique
-- = déjà envoyée. Écrite uniquement par l'Edge Function (service_role) : RLS activée
-- sans policy, donc aucun accès direct depuis le navigateur.
-- tmdb_id est en text (comme l'envoie la fonction).
create table public.sent_notifications (
  id uuid not null default gen_random_uuid(),
  user_id uuid not null,
  media_type text not null,
  tmdb_id text not null,
  season integer,
  episode integer,
  sent_date date not null default CURRENT_DATE,
  created_at timestamp with time zone not null default now(),
  constraint sent_notifications_pkey PRIMARY KEY (id),
  constraint sent_notifications_media_type_check CHECK ((media_type = ANY (ARRAY['movie'::text, 'tv'::text]))),
  constraint sent_notifications_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE
);

-- Verrou anti-doublon de la notification annuelle du Wrapped : la clé primaire
-- (user_id, year) est le verrou, un seul envoi par utilisateur et par année.
-- Séparée de sent_notifications pour ne pas toucher à son CHECK (movie, tv).
-- Écrite uniquement par l'Edge Function (service_role) : RLS sans policy.
create table public.wrapped_notifications_sent (
  user_id uuid not null,
  year integer not null,
  sent_at timestamp with time zone default now(),
  constraint wrapped_notifications_sent_pkey PRIMARY KEY (user_id, year),
  constraint wrapped_notifications_sent_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE
);

-- HÉRITAGE d'une ancienne version : non utilisée par le code actuel (aucune référence
-- dans js/ ni supabase/). Conservée telle quelle pour rester fidèle à la prod.
create table public.items (
  id uuid not null default gen_random_uuid(),
  user_id uuid not null,
  type text not null,
  title text not null,
  status text not null default 'planned'::text,
  poster_url text,
  overview text,
  external_id text,
  source text default 'manual'::text,
  created_at timestamp with time zone default now(),
  updated_at timestamp with time zone default now(),
  external_ids jsonb,
  backdrop_url text,
  first_air_date text,
  last_air_date text,
  tmdb_status text,
  constraint items_pkey PRIMARY KEY (id),
  constraint items_user_id_type_title_key UNIQUE (user_id, type, title),
  constraint items_status_check CHECK ((status = ANY (ARRAY['planned'::text, 'watching'::text, 'completed'::text, 'dropped'::text]))),
  constraint items_type_check CHECK ((type = ANY (ARRAY['show'::text, 'movie'::text]))),
  constraint items_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE
);

-- HÉRITAGE d'une ancienne version (liée à items) : non utilisée par le code actuel.
create table public.episodes (
  id uuid not null default gen_random_uuid(),
  item_id uuid not null,
  user_id uuid not null,
  season integer not null,
  episode integer not null,
  title text,
  watched boolean not null default false,
  watched_at timestamp with time zone,
  still_url text,
  air_date text,
  constraint episodes_pkey PRIMARY KEY (id),
  constraint episodes_item_id_season_episode_key UNIQUE (item_id, season, episode),
  constraint episodes_item_id_fkey FOREIGN KEY (item_id) REFERENCES items(id) ON DELETE CASCADE,
  constraint episodes_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE
);

-- HÉRITAGE d'une ancienne version : non utilisée par le code actuel (les notes de
-- série vivent dans library.series_rating).
create table public.season_ratings (
  id uuid not null default gen_random_uuid(),
  user_id uuid not null,
  tmdb_id bigint not null,
  season integer not null,
  rating numeric(3,1),
  updated_at timestamp with time zone default now(),
  constraint season_ratings_pkey PRIMARY KEY (id),
  constraint season_ratings_user_id_tmdb_id_season_key UNIQUE (user_id, tmdb_id, season),
  constraint season_ratings_rating_check CHECK (((rating >= (0)::numeric) AND (rating <= (10)::numeric))),
  constraint season_ratings_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE
);

-- ============================================================================
-- INDEX
-- ============================================================================
-- idx_sent_notifications_dedup : coalesce(season/episode, -1) indispensable, car un film
-- a season/episode à NULL et PostgreSQL ne voit jamais deux NULL comme égaux dans un
-- index unique classique. Sans sent_date : la fonction regarde aussi la veille, un
-- élément notifié ne doit jamais repartir le lendemain.
CREATE INDEX idx_library_user ON public.library USING btree (user_id);
CREATE INDEX idx_diary_user ON public.diary_entries USING btree (user_id);
CREATE INDEX idx_diary_watched_date ON public.diary_entries USING btree (watched_date);
CREATE INDEX idx_badges_user ON public.badges USING btree (user_id);
CREATE INDEX idx_profiles_searchable ON public.profiles USING btree (is_searchable) WHERE (is_searchable = true);
CREATE UNIQUE INDEX idx_profiles_username_lower ON public.profiles USING btree (lower(username));
CREATE INDEX idx_follows_followed ON public.follows USING btree (followed_id);
CREATE INDEX idx_follows_follower ON public.follows USING btree (follower_id);
CREATE UNIQUE INDEX idx_sent_notifications_dedup ON public.sent_notifications USING btree (user_id, media_type, tmdb_id, COALESCE(season, '-1'::integer), COALESCE(episode, '-1'::integer));
CREATE INDEX idx_items_user_status ON public.items USING btree (user_id, status);
CREATE INDEX idx_episodes_item ON public.episodes USING btree (item_id);
CREATE INDEX idx_episodes_user ON public.episodes USING btree (user_id);

-- ============================================================================
-- FONCTIONS
-- ============================================================================

-- has_accepted_follow : sert aux policies de follows. security definer pour lire
-- follows sans repasser par la RLS ; le filtre auth.uid() empêche de sonder les
-- relations des autres.
CREATE OR REPLACE FUNCTION public.has_accepted_follow(p_follower uuid, p_followed uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
 select exists (
 select 1 from follows
 where follower_id = p_follower and followed_id = p_followed
 and status = 'accepted'
 and auth.uid() in (p_follower, p_followed)
 )
$function$;

-- wrapped_stats : statistiques annuelles du Wrapped, appelées côté client par
-- supabase.rpc('wrapped_stats', { p_year }). Aucun user_id en paramètre : l'identité
-- vient du JWT (auth.uid()), personne ne peut demander le Wrapped d'un autre. Security
-- invoker (par défaut) : la RLS de diary_entries et library reste appliquée. Fenêtre :
-- du 1er janvier au 19 décembre de p_year, comparée à la même fenêtre un an plus tôt.
-- Les genres sont renvoyés en ids TMDB ; leur nom se résout côté client.
CREATE OR REPLACE FUNCTION public.wrapped_stats(p_year integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public'
AS $function$
declare
  v_uid    uuid := auth.uid();
  v_start  date := make_date(p_year, 1, 1);
  v_end    date := make_date(p_year, 12, 19);
  v_pstart date := make_date(p_year - 1, 1, 1);
  v_pend   date := make_date(p_year - 1, 12, 19);
  v_result jsonb;
begin
  if v_uid is null then
    raise exception 'Authentification requise' using errcode = '28000';
  end if;

  with
  y as (
    select * from diary_entries
    where user_id = v_uid and watched_date between v_start and v_end
  ),
  -- une ligne par œuvre vue dans l'année
  works as (
    select distinct on (media_type, tmdb_id)
           media_type, tmdb_id, title, poster_path, genres,
           max(watched_date) over (partition by media_type, tmdb_id) as last_date
    from y
    where tmdb_id is not null
    order by media_type, tmdb_id, (poster_path is null), watched_date desc
  ),
  -- note par œuvre : film = meilleure note du journal de l'année ;
  -- série = note de la série (series_rating, sinon avg_rating), comme Stats.compute()
  rated as (
    select w.*,
      case when w.media_type = 'movie'
        then (select max(e.rating) from y e where e.media_type = 'movie' and e.tmdb_id = w.tmdb_id)
        else (select coalesce(l.series_rating, l.avg_rating) from library l
              where l.user_id = v_uid and l.media_type = 'tv' and l.tmdb_id = w.tmdb_id)
      end as rating
    from works w
  ),
  -- date de fin d'une série = jour où son dernier épisode a été vu pour la
  -- 1re fois (insensible aux revisionnages), si la série est "terminée"
  first_watch as (
    select tmdb_id, season, episode, min(watched_date) as d
    from diary_entries
    where user_id = v_uid and media_type = 'tv' and tmdb_id is not null
    group by tmdb_id, season, episode
  ),
  completion as (
    select f.tmdb_id, max(f.d) as done_on
    from first_watch f
    join library l
      on l.user_id = v_uid and l.media_type = 'tv' and l.tmdb_id = f.tmdb_id and l.status = 'completed'
    group by f.tmdb_id
  ),
  -- Lots d'insertion : un import, un rattrapage d'épisodes ("marquer les N
  -- précédents") ou une correction en masse écrivent plusieurs lignes d'un
  -- coup, donc avec exactement le même created_at (now() d'une seule
  -- requête). Un vrai visionnage a son propre horodatage. Ces lots sont
  -- exclus du RECORD sur une journée uniquement : leur date est celle de la
  -- correction, pas d'un vrai marathon.
  bulk_ts as (
    select created_at
    from diary_entries
    where user_id = v_uid and created_at is not null
    group by created_at
    having count(*) >= 3
  ),
  y_real as (
    select * from y
    where created_at is null or created_at not in (select created_at from bulk_ts)
  ),
  monthly as (
    select m.n as month, coalesce(c.cnt, 0) as cnt
    from generate_series(1, 12) as m(n)
    left join (
      select extract(month from watched_date)::int as mo, count(*) as cnt
      from y group by 1
    ) c on c.mo = m.n
  ),
  prev as (
    select count(*) as entries, coalesce(sum(runtime_minutes), 0) as minutes
    from diary_entries
    where user_id = v_uid and watched_date between v_pstart and v_pend
  )
  select jsonb_build_object(
    'year', p_year,
    'window_end', v_end,
    'total_entries', (select count(*) from y),
    'movies_count', (select count(*) from y where media_type = 'movie'),
    'episodes_count', (select count(*) from y where media_type = 'tv'),
    'total_minutes', (select coalesce(sum(runtime_minutes), 0) from y),
    'shows_completed', (select count(*) from completion where done_on between v_start and v_end),
    'monthly', (select jsonb_agg(cnt order by month) from monthly),
    'peak_month', (select month from monthly where cnt > 0 order by cnt desc, month limit 1),
    'fav_weekday', (
      select jsonb_build_object('isodow', dow, 'count', cnt)
      from (select extract(isodow from watched_date)::int as dow, count(*) as cnt
            from y group by 1 order by cnt desc, dow limit 1) s
    ),
    'record_day', (
      select jsonb_build_object('date', d, 'entries', n, 'minutes', mins)
      from (select watched_date as d, count(*) as n, coalesce(sum(runtime_minutes), 0) as mins
            from y_real group by watched_date order by mins desc, n desc, d desc limit 1) s
    ),
    'top_genres', (
      select coalesce(jsonb_agg(jsonb_build_object('id', g, 'count', cnt) order by cnt desc, g), '[]'::jsonb)
      from (select g, count(*) as cnt
            from works, unnest(genres) as g
            group by g order by cnt desc, g limit 4) s
    ),
    'top_rated', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'title', title, 'mediaType', media_type, 'tmdbId', tmdb_id,
               'rating', rating, 'posterPath', poster_path)
             order by rating desc, last_date desc), '[]'::jsonb)
      from (select * from rated where rating is not null
            order by rating desc, last_date desc limit 4) s
    ),
    'avg_rating', (select round(avg(rating), 1) from rated where rating is not null),
    'most_rewatched', (
      select jsonb_build_object(
               'title', title, 'mediaType', media_type, 'tmdbId', tmdb_id,
               'posterPath', poster_path, 'count', cnt)
      from (select media_type, tmdb_id,
                   (array_agg(title order by watched_date desc))[1] as title,
                   (array_agg(poster_path order by (poster_path is null), watched_date desc))[1] as poster_path,
                   count(*) as cnt, max(watched_date) as last_date
            from y where rewatch and tmdb_id is not null
            group by media_type, tmdb_id
            order by cnt desc, last_date desc limit 1) s
    ),
    'poster_pool', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'title', title, 'mediaType', media_type, 'tmdbId', tmdb_id, 'posterPath', poster_path)
             order by coalesce(rating, 0) desc, last_date desc), '[]'::jsonb)
      from (select * from rated where poster_path is not null
            order by coalesce(rating, 0) desc, last_date desc limit 12) s
    ),
    'previous', (
      select case when entries = 0 then null
                  else jsonb_build_object('total_entries', entries, 'total_minutes', minutes) end
      from prev
    )
  ) into v_result;

  return v_result;
end;
$function$;

-- Droits d'exécution (à vérifier avec la requête de contrôle en bas de ce fichier) :
revoke all on function public.wrapped_stats(int) from public, anon;
grant execute on function public.wrapped_stats(int) to authenticated;

-- ============================================================================
-- ROW LEVEL SECURITY
-- ============================================================================
-- RLS activée sur toutes les tables. sent_notifications et wrapped_notifications_sent
-- n'ont aucune policy : seule l'Edge Function (service_role) y accède.
alter table public.library enable row level security;
alter table public.diary_entries enable row level security;
alter table public.badges enable row level security;
alter table public.profiles enable row level security;
alter table public.follows enable row level security;
alter table public.favorites enable row level security;
alter table public.push_subscriptions enable row level security;
alter table public.sent_notifications enable row level security;
alter table public.wrapped_notifications_sent enable row level security;
alter table public.items enable row level security;
alter table public.episodes enable row level security;
alter table public.season_ratings enable row level security;

-- Lecture par autrui : profil public, ou profil « followers » + abonnement accepté.
-- Les profils « private » ne sont lisibles que par leur propriétaire.
create policy "Followers or public can view library" on public.library as permissive for select
  using ((EXISTS ( SELECT 1
   FROM profiles p
  WHERE ((p.id = library.user_id) AND ((p.visibility = 'public'::text) OR ((p.visibility = 'followers'::text) AND (EXISTS ( SELECT 1
           FROM follows f
          WHERE ((f.follower_id = auth.uid()) AND (f.followed_id = p.id) AND (f.status = 'accepted'::text))))))))));
create policy "Users manage their own library" on public.library as permissive for all
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));

-- Même règle de lecture que pour library.
create policy "Followers or public can view diary" on public.diary_entries as permissive for select
  using ((EXISTS ( SELECT 1
   FROM profiles p
  WHERE ((p.id = diary_entries.user_id) AND ((p.visibility = 'public'::text) OR ((p.visibility = 'followers'::text) AND (EXISTS ( SELECT 1
           FROM follows f
          WHERE ((f.follower_id = auth.uid()) AND (f.followed_id = p.id) AND (f.status = 'accepted'::text))))))))));
create policy "Users manage their own diary" on public.diary_entries as permissive for all
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));

create policy "Users manage their own badges" on public.badges as permissive for all
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));

-- Un profil est lisible s'il est à soi, cherchable, public, suivi (accepté), ou s'il
-- nous suit.
create policy "Profiles visible per rules" on public.profiles as permissive for select
  using (((auth.uid() = id) OR (is_searchable = true) OR (visibility = 'public'::text) OR (EXISTS ( SELECT 1
   FROM follows f
  WHERE ((f.follower_id = auth.uid()) AND (f.followed_id = profiles.id) AND (f.status = 'accepted'::text)))) OR (EXISTS ( SELECT 1
   FROM follows f
  WHERE ((f.follower_id = profiles.id) AND (f.followed_id = auth.uid()))))));
create policy "Users delete their own profile" on public.profiles as permissive for delete
  using ((auth.uid() = id));
create policy "Users insert their own profile" on public.profiles as permissive for insert
  with check ((auth.uid() = id));
create policy "Users update their own profile" on public.profiles as permissive for update
  using ((auth.uid() = id))
  with check ((auth.uid() = id));

-- Abonnements : chacun voit les relations où il apparaît. On ne crée une ligne qu'en son
-- nom, en 'pending' ; passer en 'accepted' est réservé au suivi retour d'une demande
-- déjà acceptée (has_accepted_follow), ou à la personne suivie, qui valide ou refuse.
-- Sinon n'importe qui pourrait s'abonner d'office à n'importe quel compte.
create policy "Either side can remove a follow relationship" on public.follows as permissive for delete
  using (((auth.uid() = follower_id) OR (auth.uid() = followed_id)));
create policy "Followed user accepts or refuses requests" on public.follows as permissive for update
  using ((auth.uid() = followed_id))
  with check ((auth.uid() = followed_id));
create policy "Follower confirms the mutual follow" on public.follows as permissive for update
  using ((auth.uid() = follower_id))
  with check (((auth.uid() = follower_id) AND (follower_id <> followed_id) AND has_accepted_follow(followed_id, auth.uid())));
create policy "Users create follow requests as themselves" on public.follows as permissive for insert
  with check (((auth.uid() = follower_id) AND (follower_id <> followed_id) AND ((status = 'pending'::text) OR has_accepted_follow(followed_id, auth.uid()))));
create policy "Users view their own follow relationships" on public.follows as permissive for select
  using (((auth.uid() = follower_id) OR (auth.uid() = followed_id)));

create policy "Users manage their own favorites" on public.favorites as permissive for all
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));

create policy "Users manage their own push subscriptions" on public.push_subscriptions as permissive for all
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));

create policy "items_delete_own" on public.items as permissive for delete
  using ((auth.uid() = user_id));
create policy "items_insert_own" on public.items as permissive for insert
  with check ((auth.uid() = user_id));
create policy "items_select_own" on public.items as permissive for select
  using ((auth.uid() = user_id));
create policy "items_update_own" on public.items as permissive for update
  using ((auth.uid() = user_id));

create policy "episodes_delete_own" on public.episodes as permissive for delete
  using ((auth.uid() = user_id));
create policy "episodes_insert_own" on public.episodes as permissive for insert
  with check ((auth.uid() = user_id));
create policy "episodes_select_own" on public.episodes as permissive for select
  using ((auth.uid() = user_id));
create policy "episodes_update_own" on public.episodes as permissive for update
  using ((auth.uid() = user_id));

create policy "Users manage their own season ratings" on public.season_ratings as permissive for all
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));

-- ============================================================================
-- DROITS (privilèges Supabase par défaut ; la sécurité réelle vient de la RLS)
-- ============================================================================
grant all on public.library to anon, authenticated, service_role;
grant all on public.diary_entries to anon, authenticated, service_role;
grant all on public.badges to anon, authenticated, service_role;
grant all on public.profiles to anon, authenticated, service_role;
grant all on public.follows to anon, authenticated, service_role;
grant all on public.favorites to anon, authenticated, service_role;
grant all on public.push_subscriptions to anon, authenticated, service_role;
grant all on public.sent_notifications to anon, authenticated, service_role;
grant all on public.wrapped_notifications_sent to anon, authenticated, service_role;
grant all on public.items to anon, authenticated, service_role;
grant all on public.episodes to anon, authenticated, service_role;
grant all on public.season_ratings to anon, authenticated, service_role;

-- ============================================================================
-- CRON (pg_cron) — état au 2026-12-15
-- ============================================================================
-- Un seul job : release-notifications-evening, '5 6-21 * * *' (UTC), soit un passage à
-- xx:05, de 7h05 à 22h05 Paris en hiver et de 8h05 à 23h05 en été. Aucun passage la
-- nuit : un épisode diffusé après le dernier passage est rattrapé le lendemain matin
-- (la fonction regarde aussi la veille). L'ancien job send-release-notifications-multipass,
-- redondant, a été supprimé.
--
-- La commande du job contient un secret : elle n'est jamais écrite ici. Modèle pour la
-- recréer (à adapter) :
--
-- select cron.schedule('release-notifications-evening', '5 6-21 * * *', $$
--   select net.http_post(
--     url := 'https://<PROJECT_REF>.supabase.co/functions/v1/send-release-notifications',
--     headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', '<CRON_SECRET>'),
--     body := '{}'::jsonb,
--     timeout_milliseconds := 30000
--   )
-- $$);
-- (timeout_milliseconds : sans lui, pg_net coupe l'attente à 5 s.)

-- ============================================================================
-- CONTRÔLE — droits d'exécution des fonctions (non couverts par l'export de structure)
-- ============================================================================
-- select proname, proacl from pg_proc where pronamespace = 'public'::regnamespace;
