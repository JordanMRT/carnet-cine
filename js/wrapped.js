// ============================================
// WRAPPED — génère les 6 cartes du récap annuel en 1080x1920 (canvas),
// une par une, sur le modèle de TicketShare (mêmes helpers : roundRectPath,
// loadImageCORS, tmdbImageProxyUrl, wrapText, mulberry32 — tous globaux,
// définis dans ticket-share.js / utils.js).
//
// Ce fichier ne fait QUE le rendu (bloc 2). Le carrousel / bouton partager
// dans l'UI viendra dans un fichier séparé pour ne pas mélanger les deux.
// ============================================

const Wrapped = {
  CARD_W: 1080,
  CARD_H: 1920,

  // Décor et mise en page PARTAGÉS entre les cartes animées (wrapped-anim.js,
  // à l'écran) et les cartes canvas ci-dessous (export) : une seule source de
  // vérité, pour que l'image partagée reste fidèle à l'écran.
  DECOR: {
    // Pellicules de la couverture : position/taille (px sur 1080x1920), inclinaison 3D
    // (rx/ry/rz en deg), profondeur tz, opacité, flou de profondeur, et durées d'animation.
    coverStrips: [
      { x: 845,  y: 70,   w: 255, h: 1420, rx: 3,   ry: -28, rz: 5,   tz: 90,   op: 0.93, blur: 0,   fd: 17, dd: 12, sd: 9,  ex: 170 },
      { x: -115, y: 130,  w: 185, h: 640,  rx: 8,   ry: 32,  rz: -12, tz: 50,   op: 0.85, blur: 0,   fd: 15, dd: 11, sd: 10, ex: -150 },
      { x: -75,  y: 1090, w: 175, h: 560,  rx: 10,  ry: 30,  rz: 9,   tz: -60,  op: 0.72, blur: 1.3, fd: 18, dd: 13, sd: 11, ex: -140 },
      { x: 745,  y: 25,   w: 105, h: 360,  rx: 14,  ry: -36, rz: 17,  tz: -150, op: 0.5,  blur: 2.4, fd: 14, dd: 10, sd: 12, ex: 120 },
      { x: -55,  y: 640,  w: 105, h: 380,  rx: -10, ry: 36,  rz: -16, tz: -160, op: 0.45, blur: 2.6, fd: 16, dd: 10, sd: 13, ex: -110 },
      { x: 700,  y: 1330, w: 120, h: 330,  rx: 8,   ry: -32, rz: -10, tz: -120, op: 0.55, blur: 2,   fd: 15, dd: 11, sd: 12, ex: 130 },
    ],
    // Volumes 3D de la carte genre : k = type, z = plan de profondeur, c = couleur du thème,
    // x/y/s = boîte (px), rx/ry/rz = orientation, ax/ay/az = balancement, sw = durée du balancement,
    // spin = durée d'un tour (cubes/pavés), o1/o2 = luminosité min/max.
    genreDepth: {
      near: { blur: 0, bx: 42, by: 64, t: [9, 11] },
      mid: { blur: 0.8, bx: 26, by: 40, t: [12, 14] },
      far: { blur: 2.4, bx: 14, by: 22, t: [16, 19] },
    },
    // Pellicules de fond de la carte 5 : x/y en % (left/top), w/h en px, inclinaison 3D (rot/tilt/depth en deg),
    // opacité et durées d'animation.
    monthReels: [
      { w: 346, h: 526, x: 68, y: 9, rot: 13, tilt: -12, depth: 5, op: 0.6, duration: 13, delay: -3, in: 0.2 },
      { w: 260, h: 416, x: -17, y: 43, rot: -19, tilt: 15, depth: -7, op: 0.38, duration: 16, delay: -8, in: 0.4 },
      { w: 291, h: 454, x: 77, y: 57, rot: -12, tilt: 10, depth: 4, op: 0.48, duration: 14, delay: -5, in: 0.6 },
      { w: 227, h: 346, x: 19, y: 79, rot: 18, tilt: -13, depth: 8, op: 0.28, duration: 18, delay: -10, in: 0.8 },
      { w: 194, h: 310, x: 48, y: 28, rot: -16, tilt: 12, depth: -4, op: 0.22, duration: 15, delay: -6, in: 1 },
    ],
    genreShapes: [
      { z: "far", k: "sphere", c: "cream", x: 905, y: 1480, s: 64, o1: 0.3, o2: 0.55 },
      { z: "far", k: "cube", c: "sage", x: 720, y: 540, s: 58, rx: -22, ry: 30, ax: 20, ay: 30, az: 8, sw: 10, spin: 24, o1: 0.28, o2: 0.5 },
      { z: "far", k: "sphere", c: "sage", x: 540, y: 110, s: 50, o1: 0.25, o2: 0.45 },
      { z: "far", k: "torus", c: "cream", x: 860, y: 640, s: 150, rx: 68, rz: 15, ax: 14, az: 24, sw: 12, o1: 0.25, o2: 0.5 },
      { z: "far", k: "box", c: "mustard", x: 330, y: 1180, w: 150, h: 46, d: 46, s: 150, rx: -14, ry: 20, ax: 14, ay: 28, az: 6, sw: 13, spin: 30, o1: 0.25, o2: 0.45 },
      { z: "far", k: "cube", c: "coral", x: 950, y: 1150, s: 54, rx: -18, ry: 40, ax: 18, ay: 30, az: 8, sw: 11, spin: 26, o1: 0.25, o2: 0.45 },
      { z: "far", k: "sphere", c: "mustard", x: 20, y: 780, s: 44, o1: 0.3, o2: 0.5 },
      { z: "mid", k: "torus", c: "mustard", x: 260, y: 1470, s: 250, rx: 70, rz: -20, ax: 16, az: 26, sw: 11, o1: 0.4, o2: 0.7 },
      { z: "mid", k: "cube", c: "mustard", x: 170, y: 240, s: 76, rx: -20, ry: 30, rz: 8, ax: 22, ay: 34, az: 8, sw: 9, spin: 22, o1: 0.5, o2: 0.85 },
      { z: "mid", k: "sphere", c: "coral", x: 100, y: 1180, s: 90, o1: 0.5, o2: 0.9 },
      { z: "mid", k: "box", c: "sage", x: 600, y: 1450, w: 440, h: 80, d: 80, s: 440, rx: -12, ry: 18, rz: 6, ax: 10, ay: 22, az: 4, sw: 15, spin: 40, o1: 0.4, o2: 0.65 },
      { z: "near", k: "torus", c: "sage", x: 580, y: -210, s: 640, rx: 64, rz: 10, ax: 14, az: 20, sw: 14, o1: 0.45, o2: 0.8 },
      { z: "near", k: "sphere", c: "sage", x: -190, y: 1290, s: 460, o1: 0.6, o2: 0.9 },
      { z: "near", k: "cube", c: "sage", x: 790, y: 1210, s: 160, rx: -24, ry: 30, ax: 16, ay: 24, az: 8, sw: 11, spin: 30, o1: 0.55, o2: 0.85 },
      { z: "near", k: "sphere", c: "mustard", x: 860, y: 360, s: 140, o1: 0.7, o2: 1 },
      { z: "near", k: "box", c: "coral", x: -90, y: 400, w: 300, h: 100, d: 90, s: 300, rx: -18, ry: 28, rz: -10, ax: 12, ay: 26, az: 6, sw: 13, spin: 36, o1: 0.5, o2: 0.8 },
    ],
  },
  LAYOUT: {
    // topRated : posés pour un titre de 1 ou 2 lignes (voir _topRatedLayout)
    topRated: { posterX: 330, posterY: 478, posterW: 420, posterH: 630, titleBaseline: 1188, titleLine: 58, titleW: 880, starsGap: 50, ratingGap: 72 },
    // month : le lead tient sur 1 ou 2 lignes, le graphique suit (voir _monthLayout)
    month: { labelBaseline: 678, leadBaseline: 744, leadLine: 42, leadW: 860, chartGap: 50, chartH: 340 },
    // final : mosaïque 4x3 de tuiles 231x380 sous un titre sur 2 lignes, message + logo en bas
    final: { headlineTop: 170, headlineLine: 64, mosaicTop: 386, tileW: 231, tileH: 380, gap: 12, closingTop: 1572, logoTop: 1658, logoW: 170 },
    genre: { labelBaseline: 678, leadGap: 56, leadLine: 42, leadW: 760, rowsGap: 60, rowH: 78, labelMaxW: 224 },
    // Baselines (texte) et tops (blocs) en px sur 1080x1920.
    // cover : le titre tient sur 2 lignes (780px), donc le sous-titre est à 904 + 90.
    cover: { yearBaseline: 778, titleBaseline: 848, titleLine: 56, subBaseline: 994, subLine: 56 },
    bigNumber: { numberBaseline: 778, leadBaseline: 848, leadLine: 60, ticketTop: 968, ticketH: 290, statsTop: 1334 },
  },

  // Données de rendu communes à l'écran (animé) et à l'export (canvas) : calculées
  // UNE fois, pour que la comparaison tirée au hasard soit la même des deux côtés.
  buildViewModel(stats, profile = {}) {
    let absurd = null;
    if (stats.totalMinutes > 0) {
      const ref = ABSURD_MOVIE_REFERENCES[Math.floor(Math.random() * ABSURD_MOVIE_REFERENCES.length)];
      absurd = { title: ref.title, ratioText: formatAbsurdRatio(stats.totalMinutes / ref.minutes) };
    }
    const topRated = stats.topRated?.[0] || null;
    const topGenre = stats.topGenre || null;
    const peak = stats.peakMonth;
    const posterCount = stats.posterPool?.length || 0;
    const genreLead = topGenre
      ? `${topGenre.count} œuvre${topGenre.count > 1 ? "s" : ""} regardée${topGenre.count > 1 ? "s" : ""} dans ce genre cette année, devant tout le reste.`
      : "Pas encore assez de genres suivis cette année.";
    return {
      year: String(stats.year),
      topRated: topRated
        ? {
            title: topRated.title,
            rating: topRated.rating,
            posterUrl: topRated.posterPath ? tmdbImageProxyUrl(TMDB.posterUrl(topRated.posterPath, "w500")) : null,
          }
        : null,
      month: {
        label: peak ? capitalize(peak.label) : "—",
        lead:
          peak && peak.value > 0
            ? `Avec ${peak.value} visionnage${peak.value > 1 ? "s" : ""}, ce mois a explosé tous les autres.`
            : "Pas encore assez de visionnages pour dégager une tendance.",
        bars: stats.monthly.map((m) => ({ v: m.value, peak: !!peak && m.key === peak.key })),
      },
      final: {
        count: posterCount,
        headline:
          posterCount > 0
            ? `${posterCount} affiche${posterCount > 1 ? "s" : ""}, une seule année de folie.`
            : "Une année de folie, résumée en un clin d'œil.",
        posters: Array.from({ length: 12 }, (_, i) => {
          const item = (stats.posterPool || [])[i];
          return item?.posterPath ? tmdbImageProxyUrl(TMDB.posterUrl(item.posterPath, "w342")) : null;
        }),
      },
      genre: {
        label: topGenre ? topGenre.label : "—",
        lead: genreLead,
        rows: (stats.topGenres || []).map(([label, count]) => ({ label, count })),
      },
      cover: { username: profile.username || "Toi", avatarUrl: profile.avatarUrl || null },
      bigNumber: {
        hours: Math.round(stats.totalMinutes / 60),
        absurd,
        pills: [
          { n: stats.moviesCount, l: "films" },
          { n: stats.episodesCount, l: "épisodes" },
          { n: stats.showsCompletedInYear, l: "séries finies" },
        ],
      },
    };
  },

  // stats : sortie de Stats.computeForYear(...)
  // profile : { username, avatarUrl } — optionnel, fallback sur "Toi"
  async generateCanvases(stats, profile = {}, vm = this.buildViewModel(stats, profile)) {
    await this._preloadFonts();
    return [
      await this._cardCover(vm),
      await this._cardBigNumber(vm),
      await this._cardTopRated(vm),
      await this._cardGenre(vm),
      await this._cardMonth(vm),
      await this._cardFinal(vm),
    ];
  },

  async downloadCard(canvas, index) {
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `ttb-wrapped-${index + 1}.png`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 3000);
  },

  // Partage une seule carte (celle affichée à l'écran au moment du tap)
  async shareCard(canvas, stats) {
    try {
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
      if (!blob) throw new Error("Impossible de générer l'image.");
      const file = new File([blob], `ttb-wrapped-${stats.year}.png`, { type: "image/png" });

      if (navigator.share && navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({
          files: [file],
          title: `Mon ${stats.year} sur Time To Binge`,
          text: `Mon année ${stats.year} sur Time To Binge 🎟️`,
        });
      } else {
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `ttb-wrapped-${stats.year}.png`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 3000);
        toast("Image téléchargée 🎟️", "success");
      }
    } catch (err) {
      if (err?.name !== "AbortError") toast("Impossible de partager cette carte pour l'instant.", "error");
    }
  },

  // ---------- Thème ----------
  _theme() {
    const ink = "#0e0f14";
    const cream = "#f2efe9";
    const border = "#34374d";
    const muted = "#8a8ea3";
    const bgElevated = "#23263a";
    // Comme ticket-share.js : le canvas ne peut pas lire les CSS vars
    // directement, on résout au moment du dessin pour hériter du thème actif.
    const rootStyles = getComputedStyle(document.documentElement);
    const bg = rootStyles.getPropertyValue("--bg").trim() || "#1b1d2a";
    const mustard = rootStyles.getPropertyValue("--mustard").trim() || "#e8a33d";
    const coral = rootStyles.getPropertyValue("--coral").trim() || "#e8636b";
    const sage = rootStyles.getPropertyValue("--sage").trim() || "#7c9885";
    return { bg, bgElevated, ink, cream, border, muted, mustard, coral, sage };
  },

  async _preloadFonts() {
    await Promise.all([
      document.fonts.load('900 200px "Unbounded"').catch(() => {}),
      document.fonts.load('800 40px "Unbounded"').catch(() => {}),
      document.fonts.load('700 40px "Unbounded"').catch(() => {}),
      document.fonts.load('600 40px "Unbounded"').catch(() => {}),
      document.fonts.load('700 30px "Albert Sans"').catch(() => {}),
      document.fonts.load('500 30px "Albert Sans"').catch(() => {}),
      document.fonts.load('400 30px "Albert Sans"').catch(() => {}),
      document.fonts.load('800 24px "Nunito Sans"').catch(() => {}),
      document.fonts.load('700 24px "Nunito Sans"').catch(() => {}),
      document.fonts.load('600 24px "Nunito Sans"').catch(() => {}),
    ]);
  },

  // ---------- Coquille commune à toutes les cartes ----------
  // Dessine fond, perforation, eyebrow et pied de page ; retourne la zone
  // de contenu disponible pour le dessin spécifique à chaque carte.
  // Les coordonnées reprennent exactement celles du prototype HTML
  // (inset 84px/60px sur un cadre 1080x1920), donc pas de recalcul d'échelle.
  _shell(ctx, theme, { eyebrow, accent, background, decor }) {
    const W = this.CARD_W;
    const H = this.CARD_H;

    ctx.fillStyle = background || theme.bg;
    ctx.fillRect(0, 0, W, H);

    // Décor d'arrière-plan (halos, particules, pellicules…) : sous la perforation et le texte
    if (decor) decor(ctx);

    // Perforation (haut + bas), 8 pastilles espacées entre 46px de marge
    const dotY = [34, H - 34];
    const dotR = 7;
    const padX = 46;
    const usableW = W - padX * 2 - dotR * 2;
    const gap = usableW / 7;
    ctx.fillStyle = "rgba(10,10,16,0.55)";
    dotY.forEach((y) => {
      for (let i = 0; i < 8; i++) {
        const x = padX + dotR + gap * i;
        ctx.beginPath();
        ctx.arc(x, y, dotR, 0, Math.PI * 2);
        ctx.fill();
      }
    });

    const innerX = 60;
    const innerY = 84;
    const innerW = W - 120;
    const innerBottom = H - 84;

    // Eyebrow
    ctx.fillStyle = accent || theme.mustard;
    ctx.font = '800 26px "Nunito Sans", sans-serif';
    ctx.textAlign = "left";
    ctx.fillText(eyebrow.toUpperCase(), innerX, innerY + 26);

    // Pied de page (marque + tag), séparé par une ligne pointillée
    const footerBorderY = innerBottom - 74;
    ctx.strokeStyle = theme.border;
    ctx.lineWidth = 2;
    ctx.setLineDash([10, 10]);
    ctx.beginPath();
    ctx.moveTo(innerX, footerBorderY);
    ctx.lineTo(innerX + innerW, footerBorderY);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.fillStyle = theme.cream;
    ctx.font = '700 28px "Unbounded", sans-serif';
    ctx.textAlign = "left";
    ctx.fillText("Time To Binge", innerX, footerBorderY + 46);

    // La largeur d'un emoji mesurée par Canvas2D n'est pas fiable sur
    // iOS/Safari (surtout avec un sélecteur de variation comme sur 🎟️) —
    // ça poussait/écrasait le bloc selon comment on s'en servait pour le
    // positionner. On aligne le texte ASCII (mesure fiable), puis on place
    // l'emoji à une distance FIXE de son bord gauche, sans jamais utiliser
    // sa propre largeur mesurée. Valeurs validées manuellement sur iPhone.
    ctx.fillStyle = theme.muted;
    ctx.font = '600 22px "Nunito Sans", sans-serif';
    const tagText = "#TTBWrapped";
    const tagRightEdge = innerX + innerW;
    ctx.textAlign = "right";
    ctx.fillText(tagText, tagRightEdge, footerBorderY + 44);
    const tagW = ctx.measureText(tagText).width;
    const textLeftEdge = tagRightEdge - tagW;
    const EMOJI_SLOT = 20;
    const GAP_EMOJI_TEXTE = 12;
    ctx.textAlign = "left";
    ctx.fillText("🎟️", textLeftEdge - GAP_EMOJI_TEXTE - EMOJI_SLOT, footerBorderY + 44);
    ctx.textAlign = "left";

    // Zone de contenu disponible entre l'eyebrow et le pied de page
    const contentTop = innerY + 74;
    const contentBottom = footerBorderY - 30;
    return { x: innerX, y: contentTop, w: innerW, h: contentBottom - contentTop, bottom: contentBottom };
  },

  _newCanvas() {
    const canvas = document.createElement("canvas");
    canvas.width = this.CARD_W;
    canvas.height = this.CARD_H;
    return { canvas, ctx: canvas.getContext("2d") };
  },

  // Équivalent canvas de radial-gradient(circle at Xfrac Yfrac, highlight 0%,
  // theme.bg stopFrac%) — repris tel quel du prototype HTML (cartes 1 et 4).
  _radialHalo(ctx, theme, cxFrac, cyFrac, highlight, stopFrac = 0.55) {
    const w = this.CARD_W;
    const h = this.CARD_H;
    const cx = w * cxFrac;
    const cy = h * cyFrac;
    const corners = [[0, 0], [w, 0], [0, h], [w, h]];
    const r = Math.max(...corners.map(([x, y]) => Math.hypot(x - cx, y - cy)));
    const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
    grad.addColorStop(0, highlight);
    grad.addColorStop(stopFrac, theme.bg);
    return grad;
  },

  // Équivalent canvas de linear-gradient(angleDeg, ...stops) — même
  // convention d'angle que CSS (0deg = vers le haut, sens horaire).
  _linearHalo(ctx, angleDeg, stops) {
    const w = this.CARD_W;
    const h = this.CARD_H;
    const rad = (angleDeg * Math.PI) / 180;
    const dx = Math.sin(rad);
    const dy = -Math.cos(rad);
    const cx = w / 2;
    const cy = h / 2;
    const len = Math.hypot(w, h);
    const grad = ctx.createLinearGradient(cx - (dx * len) / 2, cy - (dy * len) / 2, cx + (dx * len) / 2, cy + (dy * len) / 2);
    stops.forEach(([offset, color]) => grad.addColorStop(offset, color));
    return grad;
  },


  // ---------- Couleurs (équivalent canvas de color-mix) ----------
  _rgb(c) {
    if (Array.isArray(c)) return c;
    if (c.startsWith("#")) {
      const h = c.slice(1);
      const n = parseInt(h.length === 3 ? h.replace(/./g, "$&$&") : h, 16);
      return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    }
    const m = c.match(/\d+(\.\d+)?/g) || [0, 0, 0];
    return [+m[0], +m[1], +m[2]];
  },
  // color-mix(in srgb, a (1-t), b t)
  _mix(a, b, t) {
    const A = this._rgb(a);
    const B = this._rgb(b);
    return A.map((v, i) => Math.round(v * (1 - t) + B[i] * t));
  },
  _rgba(c, alpha) {
    const [r, g, b] = this._rgb(c);
    return `rgba(${r},${g},${b},${alpha})`;
  },

  // ---------- Texte posé comme un bloc CSS ----------
  _scratch() {
    if (!this._scratchCtx) this._scratchCtx = document.createElement("canvas").getContext("2d");
    return this._scratchCtx;
  },
  // Baseline d'un texte dont le bloc CSS (line-height lh) commence à `top` :
  // c'est ce qui permet de poser les mêmes textes à l'écran (DOM) et dans l'export.
  _baselineFor(ctx, top, lh) {
    const m = ctx.measureText("Hg");
    const asc = m.fontBoundingBoxAscent ?? m.actualBoundingBoxAscent;
    const desc = m.fontBoundingBoxDescent ?? m.actualBoundingBoxDescent;
    return top + (lh - (asc + desc)) / 2 + asc;
  },
  _baselineOffset(font, lh) {
    const c = this._scratch();
    c.font = font;
    return this._baselineFor(c, 0, lh);
  },
  _textWidth(font, text) {
    const c = this._scratch();
    c.font = font;
    return c.measureText(text).width;
  },
  // Mêmes règles que wrapText (retours à la ligne par mots, "…" si ça déborde)
  // mais renvoie les lignes au lieu de les dessiner — pour centrer un bloc.
  _lines(ctx, text, maxW, maxLines) {
    const words = text.split(" ");
    const lines = [];
    let line = "";
    for (let i = 0; i < words.length; i++) {
      const test = line ? `${line} ${words[i]}` : words[i];
      if (ctx.measureText(test).width > maxW && line) {
        if (lines.length + 1 >= maxLines) {
          let t = line;
          while (ctx.measureText(t + "…").width > maxW && t.length > 1) t = t.slice(0, -1);
          lines.push(t + "…");
          return lines;
        }
        lines.push(line);
        line = words[i];
      } else {
        line = test;
      }
    }
    lines.push(line);
    return lines;
  },

  // ---------- Décors statiques (état final des animations) ----------
  // Calque à part collé avec opacité et flou de profondeur.
  // ponytail: ctx.filter n'existe pas partout (Safari) → le flou est fait en
  // dessinant le calque en plus petit puis en l'agrandissant (lissage).
  _layer(ctx, { alpha = 1, blur = 0 }, draw) {
    const k = blur ? 1 + blur * 0.8 : 1;
    const off = document.createElement("canvas");
    off.width = Math.ceil(this.CARD_W / k);
    off.height = Math.ceil(this.CARD_H / k);
    const o = off.getContext("2d");
    o.scale(1 / k, 1 / k);
    draw(o);
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(off, 0, 0, this.CARD_W, this.CARD_H);
    ctx.restore();
  },

  // Halo doux (équivalent d'un radial-gradient flouté en CSS)
  _drawGlow(ctx, cx, cy, r, color, alpha) {
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
    g.addColorStop(0, this._rgba(color, alpha));
    g.addColorStop(0.5, this._rgba(color, alpha * 0.55));
    g.addColorStop(1, this._rgba(color, 0));
    ctx.fillStyle = g;
    ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
  },

  // Particules figées (même répartition de couleurs que l'animation).
  // weights : [[couleur, seuil cumulé], ...] ; warmFrom : couleur mélangée à la crème pour "warm".
  _drawParticles(ctx, theme, { seed, count, weights, warmFrom, dust = 0 }) {
    const rnd = mulberry32(seed);
    const cols = {
      cream: theme.cream,
      mustard: theme.mustard,
      coral: theme.coral,
      sage: theme.sage,
      warm: this._mix(theme[warmFrom], theme.cream, 0.5),
    };
    for (let i = 0; i < count; i++) {
      const depth = rnd();
      const bokeh = rnd() < 0.07;
      const x = rnd() * this.CARD_W;
      const y = rnd() * this.CARD_H;
      const r = bokeh ? 16 + rnd() * 18 : (1.6 + rnd() * 2.2) * (0.6 + depth * 0.9);
      const alpha = bokeh ? 0.06 + rnd() * 0.08 : (0.5 + rnd() * 0.5) * (0.4 + 0.6 * rnd());
      const pick = rnd();
      const name = (weights.find(([, cum]) => pick < cum) || weights[weights.length - 1])[0];
      const size = r * 2.2;
      const g = ctx.createRadialGradient(x, y, 0, x, y, size / 2);
      g.addColorStop(0, this._rgba(cols[name], alpha));
      g.addColorStop(0.25, this._rgba(cols[name], alpha * 0.55));
      g.addColorStop(1, this._rgba(cols[name], 0));
      ctx.fillStyle = g;
      ctx.fillRect(x - size / 2, y - size / 2, size, size);
    }
    // Poussière dans le faisceau central (carte 3) : un cône qui s'élargit vers le bas
    for (let i = 0; i < dust; i++) {
      const y = rnd() * this.CARD_H;
      const x = 540 + (rnd() * 2 - 1) * (70 + y * 0.28);
      const size = (1.6 + rnd() * 2.2) * 0.9 * 2.2 * (0.8 + rnd() * 0.4);
      const alpha = (0.5 + rnd() * 0.5) * (0.4 + 0.6 * rnd());
      const color = rnd() < 0.6 ? cols.cream : cols.warm;
      const g = ctx.createRadialGradient(x, y, 0, x, y, size / 2);
      g.addColorStop(0, this._rgba(color, alpha));
      g.addColorStop(0.25, this._rgba(color, alpha * 0.55));
      g.addColorStop(1, this._rgba(color, 0));
      ctx.fillStyle = g;
      ctx.fillRect(x - size / 2, y - size / 2, size, size);
    }
  },

  // Une pellicule 3D : mêmes rotations/perspective que le CSS (rotateX·rotateY·rotateZ·translateZ,
  // perspective 1000px), projetées sur le plan de la carte.
  // ponytail: pas de coins arrondis, de reflet animé ni de vignette dans les photogrammes.
  _drawStrip(ctx, theme, s) {
    const D = 1000;
    const T = 12;
    const rad = (d) => (d * Math.PI) / 180;
    const cx = s.x + s.w / 2 + 4; // décalage fixe ≈ milieu du flottement animé
    const cy = s.y + s.h / 2 - 4;
    const P = (u, v, z) => {
      let x = u - s.w / 2;
      let y = v - s.h / 2;
      z += s.tz;
      let c = Math.cos(rad(s.rz));
      let n = Math.sin(rad(s.rz));
      [x, y] = [x * c - y * n, x * n + y * c];
      c = Math.cos(rad(s.ry));
      n = Math.sin(rad(s.ry));
      [x, z] = [x * c + z * n, -x * n + z * c];
      c = Math.cos(rad(s.rx));
      n = Math.sin(rad(s.rx));
      [y, z] = [y * c - z * n, y * n + z * c];
      const k = D / (D - z);
      return [cx + x * k, cy + y * k];
    };
    const poly = (pts) => {
      ctx.beginPath();
      pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.closePath();
    };
    const rect = (x, y, w, h, z) => [P(x, y, z), P(x + w, y, z), P(x + w, y + h, z), P(x, y + h, z)];

    const goldHi = this._mix(theme.mustard, theme.cream, 0.35);
    const goldLo = this._mix(theme.mustard, theme.ink, 0.45);
    const body = this._mix(theme.ink, theme.mustard, 0.22);
    const hole = this._mix(theme.cream, theme.mustard, 0.4);
    const front = rect(0, 0, s.w, s.h, T / 2);

    // Tranches (épaisseur de la pellicule)
    ctx.fillStyle = this._rgba(this._mix(goldHi, goldLo, 0.5), 1);
    [
      [P(0, 0, T / 2), P(0, 0, -T / 2), P(0, s.h, -T / 2), P(0, s.h, T / 2)],
      [P(s.w, 0, T / 2), P(s.w, 0, -T / 2), P(s.w, s.h, -T / 2), P(s.w, s.h, T / 2)],
      [P(0, 0, T / 2), P(0, 0, -T / 2), P(s.w, 0, -T / 2), P(s.w, 0, T / 2)],
      [P(0, s.h, T / 2), P(0, s.h, -T / 2), P(s.w, s.h, -T / 2), P(s.w, s.h, T / 2)],
    ].forEach((e) => {
      poly(e);
      ctx.fill();
    });

    // Face avant + ombre portée
    ctx.save();
    ctx.shadowColor = this._rgba(theme.ink, 0.55);
    ctx.shadowBlur = 22;
    ctx.shadowOffsetY = 26;
    const g = ctx.createLinearGradient(...front[0], ...front[2]);
    g.addColorStop(0, this._rgba(body, 0.88));
    g.addColorStop(1, this._rgba(theme.ink, 0.76));
    ctx.fillStyle = g;
    poly(front);
    ctx.fill();
    ctx.restore();

    // Perforations + photogrammes (même géométrie que le DOM)
    ctx.save();
    poly(front);
    ctx.clip();
    const gutter = s.w * 0.17;
    const holeW = s.w * 0.075;
    const holeH = s.w * 0.1;
    const pitch = s.w * 0.17;
    const holes = Math.floor((s.h - 24) / pitch);
    ctx.fillStyle = this._rgba(hole, 0.5);
    for (let i = 0; i < holes; i++) {
      const top = 12 + i * pitch + (pitch - holeH) / 2;
      [(gutter - holeW) / 2, s.w - gutter + (gutter - holeW) / 2].forEach((left) => {
        poly(rect(left, top, holeW, holeH, T / 2));
        ctx.fill();
      });
    }
    const fw = s.w - gutter * 2;
    const fh = fw * 0.74;
    const gap = 10;
    const frames = Math.floor((s.h - 24 + gap) / (fh + gap));
    const fy0 = (s.h - (frames * fh + (frames - 1) * gap)) / 2;
    const frameTop = this._rgba(theme.bgElevated, 1);
    const frameBot = this._rgba(this._mix(theme.bg, theme.ink, 0.3), 1);
    for (let i = 0; i < frames; i++) {
      const q = rect(gutter, fy0 + i * (fh + gap), fw, fh, T / 2);
      const fg = ctx.createLinearGradient(...q[0], ...q[3]);
      fg.addColorStop(0, frameTop);
      fg.addColorStop(1, frameBot);
      ctx.fillStyle = fg;
      poly(q);
      ctx.fill();
      ctx.strokeStyle = this._rgba(theme.cream, 0.08);
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    // Reflet statique sur la face
    const gl = ctx.createLinearGradient(...front[0], ...front[2]);
    gl.addColorStop(0, this._rgba(theme.cream, 0.17));
    gl.addColorStop(0.34, this._rgba(theme.cream, 0));
    gl.addColorStop(0.66, this._rgba(theme.cream, 0));
    gl.addColorStop(1, this._rgba(theme.cream, 0.07));
    ctx.fillStyle = gl;
    poly(front);
    ctx.fill();
    ctx.restore();
    ctx.strokeStyle = this._rgba(goldHi, 0.3);
    ctx.lineWidth = 1.5;
    poly(front);
    ctx.stroke();
  },

  // Cadran de la carte 2 (graduations, arcs, balayage, points en orbite) — état figé
  _drawDial(ctx, theme) {
    const pt = (r, deg) => [r * Math.cos(((deg - 90) * Math.PI) / 180), r * Math.sin(((deg - 90) * Math.PI) / 180)];
    ctx.save();
    ctx.translate(540, 880);
    ctx.lineCap = "round";
    for (let i = 0; i < 120; i++) {
      const long = i % 10 === 0;
      const [x1, y1] = pt(long ? 462 : 480, i * 3);
      const [x2, y2] = pt(500, i * 3);
      ctx.strokeStyle = long ? this._rgba(theme.coral, 0.75) : this._rgba(theme.cream, 0.26);
      ctx.lineWidth = long ? 5 : 2;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    }
    ctx.lineWidth = 2;
    ctx.strokeStyle = this._rgba(theme.coral, 0.45);
    ctx.setLineDash([2, 16]);
    ctx.beginPath();
    ctx.arc(0, 0, 425, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.strokeStyle = this._rgba(theme.cream, 0.11);
    ctx.beginPath();
    ctx.arc(0, 0, 330, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = this._rgba(theme.coral, 0.62);
    ctx.lineWidth = 6;
    [[380, 10, 95], [380, 140, 175], [380, 215, 330], [300, 40, 120], [300, 200, 250]].forEach(([r, a0, a1]) => {
      ctx.beginPath();
      ctx.arc(0, 0, r, ((a0 - 90) * Math.PI) / 180, ((a1 - 90) * Math.PI) / 180);
      ctx.stroke();
    });
    // Balayage (trotteuse) — ponytail: ignoré si le navigateur n'a pas createConicGradient
    if (ctx.createConicGradient) {
      const sweep = ctx.createConicGradient(-Math.PI / 2 + 0.7, 0, 0);
      sweep.addColorStop(0, this._rgba(theme.coral, 0));
      sweep.addColorStop(232 / 360, this._rgba(theme.coral, 0));
      sweep.addColorStop(359 / 360, this._rgba(theme.coral, 0.34));
      sweep.addColorStop(1, this._rgba(theme.coral, 0.8));
      ctx.fillStyle = sweep;
      ctx.beginPath();
      ctx.arc(0, 0, 520, 0, Math.PI * 2);
      ctx.arc(0, 0, 60, 0, Math.PI * 2, true);
      ctx.fill("evenodd");
    }
    // Points en orbite (position figée)
    [[425, 250, 8], [330, 130, 6], [500, 20, 5]].forEach(([r, deg, rad]) => {
      const [x, y] = pt(r, deg);
      ctx.save();
      ctx.shadowColor = this._rgba(theme.coral, 0.7);
      ctx.shadowBlur = 18;
      ctx.fillStyle = theme.cream;
      ctx.beginPath();
      ctx.arc(x, y, rad, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    });
    ctx.restore();
  },

  // Billet de la carte 2 : encoches latérales, cadre pointillé, texte centré
  _drawTicket(ctx, theme, absurd, x, top, w, h) {
    const R = 40;
    const cy = top + h / 2;
    const cx = x + w / 2;
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(x, top);
    ctx.lineTo(x + w, top);
    ctx.lineTo(x + w, cy - R);
    ctx.arc(x + w, cy, R, -Math.PI / 2, Math.PI / 2, true);
    ctx.lineTo(x + w, top + h);
    ctx.lineTo(x, top + h);
    ctx.lineTo(x, cy + R);
    ctx.arc(x, cy, R, Math.PI / 2, -Math.PI / 2, true);
    ctx.closePath();
    const g = ctx.createLinearGradient(x, top, x + w, top + h);
    g.addColorStop(0, this._rgba(this._mix(theme.bgElevated, theme.cream, 0.12), 1));
    g.addColorStop(1, this._rgba(this._mix(theme.bgElevated, theme.sage, 0.08), 1));
    ctx.fillStyle = g;
    ctx.fill();
    ctx.clip();
    ctx.strokeStyle = this._rgba(theme.sage, 0.38);
    ctx.lineWidth = 2;
    ctx.setLineDash([8, 6]);
    roundRectPath(ctx, x + 19, top + 19, w - 38, h - 38, 15);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();

    // Texte centré verticalement : 3 blocs (50px / titre 64px × lignes / 50px), 6px d'écart
    ctx.textAlign = "center";
    ctx.font = '700 56px "Unbounded", sans-serif';
    const titleLines = this._lines(ctx, absurd.title, w - 152, 2);
    const total = 50 + 6 + 64 * titleLines.length + 6 + 50;
    let ty = top + (h - total) / 2;

    ctx.fillStyle = theme.cream;
    ctx.font = '700 40px "Albert Sans", sans-serif';
    ctx.fillText("Soit assez de temps pour regarder", cx, this._baselineFor(ctx, ty, 50));
    ty += 50 + 6;

    ctx.fillStyle = theme.sage;
    ctx.font = '700 56px "Unbounded", sans-serif';
    titleLines.forEach((line) => {
      ctx.fillText(line, cx, this._baselineFor(ctx, ty, 64));
      ty += 64;
    });
    ty += 6;

    // "en intégrale <ratio> fois d'affilée." — le ratio en moutarde
    ctx.font = '700 40px "Albert Sans", sans-serif';
    const parts = [
      ["en intégrale ", theme.cream],
      [absurd.ratioText, theme.mustard],
      [" fois d'affilée.", theme.cream],
    ];
    const widths = parts.map(([t]) => ctx.measureText(t).width);
    let px = cx - widths.reduce((a, b) => a + b, 0) / 2;
    ctx.textAlign = "left";
    const by = this._baselineFor(ctx, ty, 50);
    parts.forEach(([t, color], i) => {
      ctx.fillStyle = color;
      ctx.fillText(t, px, by);
      px += widths[i];
    });
  },

  // Chiffres clés de la carte 2 : grands, sans cadre, séparés par des pointillés
  _drawStats(ctx, theme, pills, x, top) {
    const colW = 320;
    ctx.textAlign = "center";
    pills.forEach((p, i) => {
      const cx = x + i * colW + colW / 2;
      ctx.fillStyle = theme.mustard;
      ctx.font = '800 92px "Unbounded", sans-serif';
      ctx.fillText(String(p.n), cx, this._baselineFor(ctx, top, 100));
      roundRectPath(ctx, cx - 32, top + 110, 64, 5, 2.5);
      ctx.fill();
      ctx.fillStyle = theme.muted;
      ctx.font = '600 28px "Nunito Sans", sans-serif';
      ctx.fillText(p.l, cx, this._baselineFor(ctx, top + 129, 36));
    });
    ctx.strokeStyle = theme.border;
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 6]);
    [x + colW, x + colW * 2].forEach((sx) => {
      ctx.beginPath();
      ctx.moveTo(sx + 1, top + 14);
      ctx.lineTo(sx + 1, top + 174);
      ctx.stroke();
    });
    ctx.setLineDash([]);
    ctx.textAlign = "left";
  },


  // Dégradé radial elliptique : rx = rayon horizontal du dégradé complet, ry = vertical.
  _fillEllipse(ctx, cx, cy, rx, ry, stops) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(1, ry / rx);
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, rx);
    stops.forEach(([o, c]) => g.addColorStop(o, c));
    ctx.fillStyle = g;
    ctx.fillRect(-4000, -8000, 8000, 16000);
    ctx.restore();
  },

  // Faisceau lumineux (carte 3) : cône conique en cloche + fondu vertical, pivot en haut.
  // ponytail: ignoré si le navigateur n'a pas createConicGradient.
  _drawBeam(ctx, { x, rot, from, span, peak, color, alpha }) {
    if (!ctx.createConicGradient) return;
    const pts = [[0, 0], [0.12, 0.06], [0.25, 0.22], [0.4, 0.55], [0.5, 1]].map(([f, k]) => [peak * f, k]);
    const all = [...pts, ...pts.slice(0, -1).reverse().map(([a, k]) => [span - a, k])];
    const off = document.createElement("canvas");
    off.width = this.CARD_W;
    off.height = this.CARD_H;
    const o = off.getContext("2d");
    o.translate(x, 0);
    o.rotate((rot * Math.PI) / 180);
    const g = o.createConicGradient(((from - 90) * Math.PI) / 180, 0, 0);
    all.forEach(([a, k]) => g.addColorStop(a / 360, this._rgba(color, alpha * k)));
    o.fillStyle = g;
    o.fillRect(-750, 0, 1500, 1500);
    // fondu vertical (même courbe que le masque CSS)
    o.globalCompositeOperation = "destination-in";
    const m = o.createLinearGradient(0, 0, 0, 1500);
    [[0, 1], [0.16, 0.82], [0.3, 0.6], [0.44, 0.38], [0.56, 0.21], [0.68, 0.1], [0.8, 0.04], [0.88, 0.01], [0.95, 0]].forEach(([t, a]) =>
      m.addColorStop(t, `rgba(0,0,0,${a})`)
    );
    o.fillStyle = m;
    o.fillRect(-750, 0, 1500, 1500);
    ctx.drawImage(off, 0, 0);
  },

  // Étoile de notation (même tracé que l'étoile SVG de l'écran)
  _drawStar(ctx, theme, x, y, size, filled) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(size / 24, size / 24);
    const star = new Path2D("M12 2.2l2.9 6.8 7.4.6-5.6 4.8 1.7 7.2L12 17.7 5.6 21.6l1.7-7.2L1.7 9.6l7.4-.6z");
    if (filled) {
      ctx.shadowColor = this._rgba(theme.mustard, 0.75);
      ctx.shadowBlur = 10;
    }
    ctx.fillStyle = filled ? theme.mustard : theme.border;
    ctx.fill(star);
    ctx.restore();
  },

  // Volume 3D (sphère, cube, pavé, tore) dans son état figé : mêmes rotations/perspective que le CSS
  // (rotateX·rotateY·rotateZ, perspective 900px) ; cubes/pavés avec un angle de rotation propre.
  // ponytail: faces plates (pas d'arrondi), sans ombre portée ni vignette.
  _drawVolume(ctx, theme, o, i) {
    const depth = this.DECOR.genreDepth[o.z];
    const rad = (d) => (d * Math.PI) / 180;
    const col = this._rgb(theme[o.c]);
    const hi = this._mix(col, theme.cream, 0.38);
    const lo = this._mix(col, theme.ink, 0.48);
    const sgn = i % 2 ? -1 : 1;
    const cx = o.x + o.s / 2 + depth.bx * sgn * 0.4; // flottement : milieu de course
    const cy = o.y + o.s / 2 - depth.by * 0.3;
    const rgb = (c) => `rgb(${this._rgb(c).join(",")})`;

    if (o.k === "sphere") {
      const r = o.s / 2;
      const gx = cx - r + 0.32 * o.s;
      const gy = cy - r + 0.26 * o.s;
      const g = ctx.createRadialGradient(gx, gy, 0, gx, gy, Math.hypot(o.s * 0.68, o.s * 0.74));
      g.addColorStop(0, rgb(hi));
      g.addColorStop(0.38, rgb(col));
      g.addColorStop(1, rgb(lo));
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.clip();
      ctx.fillStyle = g;
      ctx.fillRect(cx - r, cy - r, o.s, o.s);
      // ombres intérieures (technique : l'ombre d'un anneau extérieur décalé tombe à l'intérieur)
      [[-14, -22, 40, this._rgba(theme.ink, 0.45)], [8, 8, 24, this._rgba(theme.cream, 0.14)]].forEach(([ox, oy, blur, color]) => {
        ctx.save();
        ctx.shadowColor = color;
        ctx.shadowBlur = blur;
        ctx.shadowOffsetX = ox;
        ctx.shadowOffsetY = oy;
        ctx.fillStyle = "#000";
        ctx.beginPath();
        ctx.rect(cx - r - 200, cy - r - 200, o.s + 400, o.s + 400);
        ctx.arc(cx, cy, r, 0, Math.PI * 2, true);
        ctx.fill("evenodd");
        ctx.restore();
      });
      ctx.restore();
      return;
    }

    const spin = o.spin ? rad(((i * 53) % 70) + 10) : 0;
    const rx = rad(o.rx || 0);
    const ry = rad(o.ry || 0);
    const rz = rad(o.rz || 0);
    const T = ([x, y, z]) => {
      let c = Math.cos(spin);
      let n = Math.sin(spin);
      [x, z] = [x * c + z * n, -x * n + z * c];
      c = Math.cos(rz);
      n = Math.sin(rz);
      [x, y] = [x * c - y * n, x * n + y * c];
      c = Math.cos(ry);
      n = Math.sin(ry);
      [x, z] = [x * c + z * n, -x * n + z * c];
      c = Math.cos(rx);
      n = Math.sin(rx);
      [y, z] = [y * c - z * n, y * n + z * c];
      return [x, y, z];
    };
    const D = 900;
    const proj = ([x, y, z]) => [cx + (x * D) / (D - z), cy + (y * D) / (D - z)];

    if (o.k === "torus") {
      const N = 22;
      const R = o.s * 0.37;
      const r = o.s * 0.13;
      ctx.lineWidth = 2;
      ctx.strokeStyle = rgb(col);
      ctx.fillStyle = this._rgba(col, 0.07);
      for (let k = 0; k < N; k++) {
        const th = (k * 2 * Math.PI) / N;
        ctx.beginPath();
        for (let j = 0; j <= 32; j++) {
          const ph = (j * 2 * Math.PI) / 32;
          const lx = R + r * Math.cos(ph);
          const ly = r * Math.sin(ph);
          const [px, py] = proj(T([lx * Math.cos(th), ly, -lx * Math.sin(th)]));
          j ? ctx.lineTo(px, py) : ctx.moveTo(px, py);
        }
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }
      return;
    }

    // cube / pavé : 6 faces, on ne dessine que celles qui regardent la caméra, de la plus loin à la plus proche
    const w = o.k === "cube" ? o.s : o.w;
    const h = o.k === "cube" ? o.s : o.h;
    const d = o.k === "cube" ? o.s : o.d;
    const a = w / 2;
    const b = h / 2;
    const c2 = d / 2;
    const faces = [
      { n: [0, 0, 1], col: col, pts: [[-a, -b, c2], [a, -b, c2], [a, b, c2], [-a, b, c2]] },
      { n: [0, 0, -1], col: lo, pts: [[a, -b, -c2], [-a, -b, -c2], [-a, b, -c2], [a, b, -c2]] },
      { n: [1, 0, 0], col: this._mix(lo, col, 0.1), pts: [[a, -b, c2], [a, -b, -c2], [a, b, -c2], [a, b, c2]] },
      { n: [-1, 0, 0], col: this._mix(col, theme.ink, 0.3), pts: [[-a, -b, -c2], [-a, -b, c2], [-a, b, c2], [-a, b, -c2]] },
      { n: [0, -1, 0], col: hi, pts: [[-a, -b, -c2], [a, -b, -c2], [a, -b, c2], [-a, -b, c2]] },
      { n: [0, 1, 0], col: this._mix(lo, theme.ink, 0.2), pts: [[-a, b, c2], [a, b, c2], [a, b, -c2], [-a, b, -c2]] },
    ];
    faces
      .map((f) => {
        const nt = T(f.n);
        const ctr = T(f.pts.reduce((m, p) => [m[0] + p[0] / 4, m[1] + p[1] / 4, m[2] + p[2] / 4], [0, 0, 0]));
        const visible = nt[0] * (0 - ctr[0]) + nt[1] * (0 - ctr[1]) + nt[2] * (D - ctr[2]) > 0;
        return { f, z: ctr[2], visible };
      })
      .filter((x) => x.visible)
      .sort((p, q) => p.z - q.z)
      .forEach(({ f }) => {
        ctx.beginPath();
        f.pts.forEach((pt, k) => {
          const [px, py] = proj(T(pt));
          k ? ctx.lineTo(px, py) : ctx.moveTo(px, py);
        });
        ctx.closePath();
        ctx.fillStyle = rgb(f.col);
        ctx.fill();
        ctx.strokeStyle = this._rgba(theme.cream, 0.22);
        ctx.lineWidth = 1;
        ctx.stroke();
      });
  },

  // Positions de la carte 3 selon le nombre de lignes du titre (1 ou 2)
  _topRatedLayout(vm) {
    const L = this.LAYOUT.topRated;
    const c = this._scratch();
    c.font = '700 52px "Unbounded", sans-serif';
    const lines = vm.topRated ? this._lines(c, vm.topRated.title, L.titleW, 2) : ["Pas encore de coup de cœur"];
    const lastBaseline = L.titleBaseline + (lines.length - 1) * L.titleLine;
    const starsTop = lastBaseline + L.starsGap;
    return { lines, starsTop, ratingTop: starsTop + L.ratingGap };
  },

  // Carte 4 : mêmes lignes de lead, haut des lignes du classement et taille commune des libellés
  // à l'écran et dans l'export (le plus long libellé doit tenir avant la barre).
  _genreLayout(vm) {
    const L = this.LAYOUT.genre;
    const c = this._scratch();
    c.font = '400 32px "Albert Sans", sans-serif';
    const leadLines = this._lines(c, vm.genre.lead, L.leadW, 2);
    const leadLast = L.labelBaseline + L.leadGap + (leadLines.length - 1) * L.leadLine;
    c.font = '600 30px "Unbounded", sans-serif';
    const widest = Math.max(1, ...vm.genre.rows.map((r) => c.measureText(r.label).width));
    // ponytail: même taille pour toutes les lignes, réduite jusqu'à 20px ; au-delà le libellé est tronqué avec "…"
    const labelSize = Math.max(20, Math.min(30, Math.floor((30 * L.labelMaxW) / widest)));
    return { leadLines, rowsTop: leadLast + L.rowsGap, labelSize };
  },


  // Grain fin par-dessus le fond de la carte 5.
  // ponytail: bruit aléatoire seedé (le filtre SVG feTurbulence de l'écran ne se dessine pas en canvas).
  _drawGrain(ctx) {
    const n = document.createElement("canvas");
    n.width = n.height = 180;
    const nctx = n.getContext("2d");
    const img = nctx.createImageData(180, 180);
    const rnd = mulberry32(7);
    for (let i = 0; i < img.data.length; i += 4) {
      img.data[i] = img.data[i + 1] = img.data[i + 2] = rnd() * 255;
      img.data[i + 3] = 90;
    }
    nctx.putImageData(img, 0, 0);
    ctx.save();
    ctx.globalAlpha = 0.1;
    ctx.fillStyle = ctx.createPattern(n, "repeat");
    ctx.fillRect(0, 0, this.CARD_W, this.CARD_H);
    ctx.restore();
  },

  // Pellicule flottante de fond (carte 5) : rotate · rotateY · rotateX puis perspective 1940px
  // centrée sur la carte (comme le conteneur CSS). ponytail: pas de reflet animé.
  _drawReel(ctx, theme, r) {
    const W = this.CARD_W;
    const H = this.CARD_H;
    const rad = (d) => (d * Math.PI) / 180;
    const cx = (r.x / 100) * W + r.w / 2 + 7; // flottement : milieu de course
    const cy = (r.y / 100) * H + r.h / 2 + 5.5;
    const P = (u, v) => {
      let x = u - r.w / 2;
      let y = v - r.h / 2;
      let z = 0;
      let c = Math.cos(rad(r.depth));
      let n = Math.sin(rad(r.depth));
      [y, z] = [y * c - z * n, y * n + z * c];
      c = Math.cos(rad(r.tilt));
      n = Math.sin(rad(r.tilt));
      [x, z] = [x * c + z * n, -x * n + z * c];
      c = Math.cos(rad(r.rot));
      n = Math.sin(rad(r.rot));
      [x, y] = [x * c - y * n, x * n + y * c];
      const k = 1940 / (1940 - z);
      return [W / 2 + (cx + x - W / 2) * k, H / 2 + (cy + y - H / 2) * k];
    };
    const quad = (u, v, w, h) => [P(u, v), P(u + w, v), P(u + w, v + h), P(u, v + h)];
    const poly = (pts) => {
      ctx.beginPath();
      pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.closePath();
    };
    const body = quad(0, 0, r.w, r.h);
    // corps + ombre portée
    ctx.save();
    ctx.shadowColor = this._rgba(theme.ink, 0.27);
    ctx.shadowBlur = 83;
    ctx.shadowOffsetY = 44;
    ctx.fillStyle = this._rgba(this._mix(theme.bgElevated, theme.mustard, 0.13), 1);
    poly(body);
    ctx.fill();
    ctx.restore();
    const g = ctx.createLinearGradient(...body[0], ...body[2]);
    g.addColorStop(0, this._rgba(theme.cream, 0.13));
    g.addColorStop(0.25, this._rgba(theme.cream, 0.02));
    g.addColorStop(0.85, this._rgba(theme.ink, 0.2));
    ctx.fillStyle = g;
    poly(body);
    ctx.fill();
    ctx.strokeStyle = this._rgba(theme.cream, 0.24);
    ctx.lineWidth = 2;
    poly(body);
    ctx.stroke();
    // perforations haut et bas
    ctx.fillStyle = this._rgba(theme.ink, 0.78 * 0.85);
    for (let u = 17; u + 19 <= r.w - 17; u += 36) {
      [8, r.h - 27].forEach((v) => {
        poly(quad(u, v, 19, 19));
        ctx.fill();
      });
    }
    // cadre intérieur
    const inner = quad(19, 39, r.w - 38, r.h - 78);
    const ig = ctx.createLinearGradient(...inner[0], ...inner[2]);
    ig.addColorStop(0, this._rgba(theme.cream, 0.06));
    ig.addColorStop(0.45, this._rgba(theme.cream, 0));
    ig.addColorStop(1, this._rgba(theme.ink, 0.13));
    ctx.fillStyle = ig;
    poly(inner);
    ctx.fill();
    ctx.strokeStyle = this._rgba(theme.cream, 0.11);
    poly(inner);
    ctx.stroke();
  },

  // Étoiles à quatre branches qui scintillent dans la barre record (positions figées)
  _drawSparkles(ctx, theme, x, y, w, h) {
    const rnd = mulberry32(55);
    ctx.fillStyle = this._rgba(theme.cream, 0.9);
    for (let k = 0; k < 8; k++) {
      const z = 9 + rnd() * 13;
      const sx = x + 4 + rnd() * Math.max(w - 8 - z, 1);
      const sy = y + 4 + rnd() * Math.max(h - 8 - z, 1);
      const pts = [[50, 0], [61, 39], [100, 50], [61, 61], [50, 100], [39, 61], [0, 50], [39, 39]];
      ctx.beginPath();
      pts.forEach(([px, py], i) => (i ? ctx.lineTo(sx + (px / 100) * z, sy + (py / 100) * z) : ctx.moveTo(sx + (px / 100) * z, sy + (py / 100) * z)));
      ctx.closePath();
      ctx.fill();
    }
  },

  // Carte 5 : taille du nom du mois (« Septembre » doit tenir dans la carte), lignes du lead, haut du graphique
  _monthLayout(vm) {
    const L = this.LAYOUT.month;
    const c = this._scratch();
    c.font = '900 136px "Unbounded", sans-serif';
    const w = c.measureText(vm.month.label).width;
    const size = w > 960 ? Math.floor((136 * 960) / w) : 136;
    c.font = '400 32px "Albert Sans", sans-serif';
    const leadLines = this._lines(c, vm.month.lead, L.leadW, 2);
    const chartTop = L.leadBaseline + (leadLines.length - 1) * L.leadLine + L.chartGap;
    return { size, leadLines, chartTop };
  },

  // ---------- Carte 1 — Cover ----------
  async _cardCover(vm) {
    const theme = this._theme();
    const { canvas, ctx } = this._newCanvas();
    const L = this.LAYOUT.cover;
    const background = this._radialHalo(ctx, theme, 0.3, 0.15, this._rgba(this._mix(theme.bgElevated, theme.cream, 0.06), 1));
    const content = this._shell(ctx, theme, {
      eyebrow: "Récap annuel",
      background,
      // Décor figé = état final de l'animation : halos, particules, pellicules 3D
      decor: (c) => {
        this._drawGlow(c, 270, 310, 480, theme.mustard, 0.18);
        this._drawGlow(c, 840, 1620, 530, theme.coral, 0.12);
        this._drawParticles(c, theme, {
          seed: 11,
          count: 150,
          weights: [["cream", 0.42], ["warm", 0.66], ["mustard", 0.84], ["coral", 0.95], ["sage", 1]],
          warmFrom: "mustard",
        });
        [...this.DECOR.coverStrips]
          .sort((a, b) => a.tz - b.tz)
          .forEach((s) => this._layer(c, { alpha: s.op, blur: s.blur }, (o) => this._drawStrip(o, theme, s)));
      },
    });

    const y1 = vm.year.slice(0, 2);
    const y2 = vm.year.slice(2);

    let y = L.yearBaseline;
    ctx.font = '900 210px "Unbounded", sans-serif';
    ctx.fillStyle = theme.cream;
    const w1 = ctx.measureText(y1).width;
    ctx.fillText(y1, content.x, y);
    ctx.fillStyle = theme.mustard;
    ctx.fillText(y2, content.x + w1, y);

    ctx.fillStyle = theme.cream;
    ctx.font = '600 46px "Unbounded", sans-serif';
    y = wrapText(ctx, "Ton année au cinéma, ou sur le canapé", content.x, L.titleBaseline, 780, L.titleLine, 2);

    y += 90;
    ctx.fillStyle = theme.cream;
    ctx.font = '300 40px "Unbounded", sans-serif';
    y = wrapText(ctx, "On rewind ensemble : film après film, épisode par épisode ?", content.x, y, 780, L.subLine, 3);

    // Avatar + pseudo, ancrés en bas de la zone de contenu
    const avatarY = content.bottom - 42;
    const avatarR = 42;
    ctx.save();
    const grad = ctx.createLinearGradient(content.x, avatarY - avatarR, content.x + avatarR * 2, avatarY + avatarR);
    grad.addColorStop(0, theme.coral);
    grad.addColorStop(1, theme.mustard);
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(content.x + avatarR, avatarY, avatarR, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = theme.cream;
    ctx.lineWidth = 3;
    ctx.stroke();
    if (vm.cover.avatarUrl) {
      try {
        const img = await loadImageCORS(vm.cover.avatarUrl);
        ctx.save();
        ctx.beginPath();
        ctx.arc(content.x + avatarR, avatarY, avatarR - 2, 0, Math.PI * 2);
        ctx.clip();
        ctx.drawImage(img, content.x, avatarY - avatarR, avatarR * 2, avatarR * 2);
        ctx.restore();
      } catch {
        // fallback : garde le dégradé déjà dessiné
      }
    }
    ctx.restore();

    ctx.fillStyle = theme.cream;
    ctx.font = '700 30px "Nunito Sans", sans-serif';
    ctx.fillText(vm.cover.username, content.x + avatarR * 2 + 24, avatarY + 10);

    return canvas;
  },

  // ---------- Carte 2 — Le chiffre choc ----------
  async _cardBigNumber(vm) {
    const theme = this._theme();
    const { canvas, ctx } = this._newCanvas();
    const L = this.LAYOUT.bigNumber;
    const bn = vm.bigNumber;
    const background = this._linearHalo(ctx, 165, [
      [0, theme.bg],
      [0.6, this._rgba(this._mix(theme.bg, theme.coral, 0.08), 1)],
      [1, theme.bg],
    ]);
    const content = this._shell(ctx, theme, {
      eyebrow: "Le chiffre de l'année",
      accent: theme.coral,
      background,
      // Décor figé = état final de l'animation : halos, cadran, particules
      decor: (c) => {
        this._drawGlow(c, 250, 750, 480, theme.coral, 0.165);
        this._drawGlow(c, 890, 1690, 520, theme.mustard, 0.1);
        this._drawDial(c, theme);
        this._drawParticles(c, theme, {
          seed: 22,
          count: 150,
          weights: [["cream", 0.36], ["coral", 0.66], ["warm", 0.86], ["mustard", 0.95], ["sage", 1]],
          warmFrom: "coral",
        });
      },
    });

    ctx.fillStyle = theme.coral;
    ctx.font = '900 260px "Unbounded", sans-serif';
    ctx.fillText(String(bn.hours), content.x, L.numberBaseline);

    ctx.fillStyle = theme.cream;
    ctx.font = '700 54px "Unbounded", sans-serif';
    // wrapText plutôt que fillText direct : un texte plus long que prévu
    // (après une retouche éditoriale) doit revenir à la ligne au lieu de
    // sortir du cadre de la carte.
    wrapText(ctx, "heures passées devant des films et des séries", content.x, L.leadBaseline, content.w, L.leadLine, 2);

    // Comparaison absurde — référence tirée une seule fois (buildViewModel) pour
    // que l'écran et l'export affichent la même. Simplification assumée : on compare
    // le total combiné films+séries à une référence "film".
    if (bn.absurd) this._drawTicket(ctx, theme, bn.absurd, content.x, L.ticketTop, content.w, L.ticketH);

    // Films / épisodes / séries terminées
    this._drawStats(ctx, theme, bn.pills, content.x, L.statsTop);

    return canvas;
  },

  // ---------- Carte 3 — Pépite mieux notée ----------
  async _cardTopRated(vm) {
    const theme = this._theme();
    const { canvas, ctx } = this._newCanvas();
    const L = this.LAYOUT.topRated;
    const top = vm.topRated;
    const lay = this._topRatedLayout(vm);
    const content = this._shell(ctx, theme, {
      eyebrow: "Ta pépite de l'année",
      // Décor figé = état final de l'animation : halo, projecteurs, flaque de lumière, poussière
      decor: (c) => {
        const bgHi = this._rgba(this._mix(theme.bg, theme.mustard, 0.09), 1);
        this._fillEllipse(c, 540, 729.6, 763.7, 1683.5, [[0, bgHi], [0.62, theme.bg], [1, theme.bg]]);
        this._fillEllipse(c, 540, 780, 566, 636, [[0, this._rgba(theme.mustard, 0.26)], [0.66, this._rgba(theme.mustard, 0)], [1, this._rgba(theme.mustard, 0)]]);
        [
          { x: 540, rot: 0, from: 148, span: 64, peak: 32, color: theme.cream, alpha: 0.15 },
          { x: 170, rot: 15.5, from: 156, span: 48, peak: 24, color: theme.coral, alpha: 0.12 },
          { x: 910, rot: -15.5, from: 156, span: 48, peak: 24, color: theme.sage, alpha: 0.13 },
          { x: 540, rot: 0, from: 162, span: 36, peak: 18, color: theme.cream, alpha: 0.08 },
        ].forEach((beam) => this._drawBeam(c, beam));
        const poolStops = [[0, 0.34], [0.25, 0.21], [0.5, 0.09], [0.75, 0.025], [1, 0]].map(([o, a]) => [o, this._rgba(theme.mustard, a)]);
        this._fillEllipse(c, 540, 1130, 480, 140, poolStops);
        this._drawParticles(c, theme, {
          seed: 33,
          count: 150,
          weights: [["cream", 0.4], ["warm", 0.66], ["mustard", 0.86], ["coral", 0.94], ["sage", 1]],
          warmFrom: "mustard",
          dust: 80,
        });
      },
    });

    const posterX = L.posterX;
    const posterY = L.posterY;
    const posterW = L.posterW;
    const posterH = L.posterH;

    // Ombre portée + lueur de l'affiche
    ctx.save();
    ctx.fillStyle = this._rgba(theme.bgElevated, 1);
    ctx.shadowColor = this._rgba(theme.ink, 0.65);
    ctx.shadowBlur = 80;
    ctx.shadowOffsetY = 40;
    roundRectPath(ctx, posterX, posterY, posterW, posterH, 22);
    ctx.fill();
    ctx.shadowColor = this._rgba(theme.mustard, 0.2);
    ctx.shadowBlur = 70;
    ctx.shadowOffsetY = 0;
    ctx.fill();
    ctx.restore();

    ctx.save();
    roundRectPath(ctx, posterX, posterY, posterW, posterH, 22);
    ctx.clip();
    let drewImage = false;
    if (top?.posterUrl) {
      try {
        const img = await loadImageCORS(top.posterUrl);
        drawImageCover(ctx, img, posterX, posterY, posterW, posterH);
        drewImage = true;
      } catch {
        drewImage = false;
      }
    }
    if (!drewImage) {
      const grad = ctx.createLinearGradient(posterX, posterY, posterX + posterW, posterY + posterH);
      grad.addColorStop(0, this._rgba(this._mix(theme.bgElevated, theme.cream, 0.1), 1));
      grad.addColorStop(1, this._rgba(this._mix(theme.bg, theme.ink, 0.3), 1));
      ctx.fillStyle = grad;
      ctx.fillRect(posterX, posterY, posterW, posterH);
      ctx.globalAlpha = 0.35;
      ctx.font = "90px sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("🎬", posterX + posterW / 2, posterY + posterH / 2 + 30);
      ctx.textAlign = "left";
      ctx.globalAlpha = 1;
    }
    ctx.restore();
    ctx.strokeStyle = theme.border;
    ctx.lineWidth = 3;
    roundRectPath(ctx, posterX, posterY, posterW, posterH, 22);
    ctx.stroke();

    const cx = content.x + content.w / 2;
    ctx.fillStyle = theme.cream;
    ctx.font = '700 52px "Unbounded", sans-serif';
    ctx.textAlign = "center";
    lay.lines.forEach((line, i) => ctx.fillText(line, cx, L.titleBaseline + i * L.titleLine));

    if (top?.rating != null) {
      const filled = Math.round((top.rating / 10) * 5);
      for (let i = 0; i < 5; i++) this._drawStar(ctx, theme, cx - 140 + i * 56, lay.starsTop, 56, i < filled);
      ctx.fillStyle = theme.muted;
      ctx.font = '600 26px "Nunito Sans", sans-serif';
      ctx.fillText(`${(top.rating / 2).toFixed(1)} / 5 : ta meilleure note de l'année`, cx, this._baselineFor(ctx, lay.ratingTop, 34));
    }
    ctx.textAlign = "left";

    return canvas;
  },

  // ---------- Carte 4 — Genre de l'année ----------
  async _cardGenre(vm) {
    const theme = this._theme();
    const { canvas, ctx } = this._newCanvas();
    const L = this.LAYOUT.genre;
    const lay = this._genreLayout(vm);
    const background = this._radialHalo(ctx, theme, 0.75, 0.85, this._rgba(this._mix(theme.bg, theme.sage, 0.12), 1));
    const content = this._shell(ctx, theme, {
      eyebrow: "Ton genre de l'année",
      accent: theme.sage,
      background,
      // Décor figé = état final de l'animation : halos, volumes 3D à trois plans de profondeur, particules
      decor: (c) => {
        this._drawGlow(c, 840, 1640, 520, theme.sage, 0.18);
        this._drawGlow(c, 160, 240, 440, theme.mustard, 0.09);
        this.DECOR.genreShapes.forEach((o, i) => {
          const depth = this.DECOR.genreDepth[o.z];
          this._layer(c, { alpha: (o.o1 + o.o2) / 2, blur: depth.blur }, (layer) => this._drawVolume(layer, theme, o, i));
        });
        this._drawParticles(c, theme, {
          seed: 44,
          count: 150,
          weights: [["cream", 0.38], ["sage", 0.62], ["warm", 0.8], ["mustard", 0.92], ["coral", 1]],
          warmFrom: "mustard",
        });
      },
    });

    ctx.fillStyle = theme.sage;
    ctx.font = '900 118px "Unbounded", sans-serif';
    wrapText(ctx, vm.genre.label, content.x, L.labelBaseline, content.w, 118, 1);

    ctx.fillStyle = theme.muted;
    ctx.font = '400 32px "Albert Sans", sans-serif';
    lay.leadLines.forEach((line, i) => ctx.fillText(line, content.x, L.labelBaseline + L.leadGap + i * L.leadLine));

    // Classement des genres (jusqu'à 4)
    const rows = vm.genre.rows;
    const maxCount = Math.max(...rows.map((r) => r.count), 1);
    rows.forEach(({ label, count }, i) => {
      const rowY = lay.rowsTop + i * L.rowH;
      ctx.fillStyle = theme.muted;
      ctx.font = '800 24px "Nunito Sans", sans-serif';
      ctx.fillText(String(i + 1).padStart(2, "0"), content.x, rowY + 8);

      ctx.fillStyle = i === 0 ? theme.sage : theme.cream;
      ctx.font = `600 ${lay.labelSize}px "Unbounded", sans-serif`;
      ctx.fillText(this._lines(ctx, label, L.labelMaxW, 1)[0], content.x + 70, rowY + 10);

      const trackX = content.x + 320;
      const trackW = content.w - 320 - 70;
      ctx.fillStyle = theme.bgElevated;
      roundRectPath(ctx, trackX, rowY - 10, trackW, 20, 10);
      ctx.fill();
      ctx.fillStyle = theme.sage;
      roundRectPath(ctx, trackX, rowY - 10, trackW * (count / maxCount), 20, 10);
      ctx.fill();

      ctx.fillStyle = theme.muted;
      ctx.font = '600 24px "Nunito Sans", sans-serif';
      ctx.textAlign = "right";
      ctx.fillText(String(count), content.x + content.w, rowY + 8);
      ctx.textAlign = "left";
    });

    return canvas;
  },

  // ---------- Carte 5 — Mois le plus intense ----------
  async _cardMonth(vm) {
    const theme = this._theme();
    const { canvas, ctx } = this._newCanvas();
    const L = this.LAYOUT.month;
    const lay = this._monthLayout(vm);
    const m = vm.month;
    const content = this._shell(ctx, theme, {
      eyebrow: "Ton mois le plus intense",
      // Décor figé = état final de l'animation : halos, grain, pellicules 3D de fond, particules
      decor: (c) => {
        this._fillEllipse(c, 810, 1248, 1145.5, 1765, [[0, this._rgba(theme.mustard, 0.18)], [0.48, this._rgba(theme.mustard, 0)], [1, this._rgba(theme.mustard, 0)]]);
        this._fillEllipse(c, 129.6, 345.6, 1344, 2226.5, [[0, this._rgba(theme.coral, 0.1)], [0.42, this._rgba(theme.coral, 0)], [1, this._rgba(theme.coral, 0)]]);
        this._drawGrain(c);
        this.DECOR.monthReels.forEach((r) => this._layer(c, { alpha: r.op }, (o) => this._drawReel(o, theme, r)));
        this._drawParticles(c, theme, {
          seed: 55,
          count: 150,
          weights: [["cream", 0.36], ["mustard", 0.66], ["warm", 0.86], ["coral", 0.94], ["sage", 1]],
          warmFrom: "mustard",
        });
      },
    });

    ctx.fillStyle = theme.mustard;
    ctx.font = `900 ${lay.size}px "Unbounded", sans-serif`;
    ctx.fillText(m.label, content.x, L.labelBaseline);

    ctx.fillStyle = theme.cream;
    ctx.font = '400 32px "Albert Sans", sans-serif';
    lay.leadLines.forEach((line, i) => ctx.fillText(line, content.x, L.leadBaseline + i * L.leadLine));

    // Graphique à barres — un seul mois (le pic) ressort en couleur, hauteurs fixes
    const chartH = L.chartH;
    const cols = 12;
    const gap = 12;
    const colW = (content.w - gap * (cols - 1)) / cols;
    const maxVal = Math.max(...m.bars.map((b) => b.v), 1);
    const baseline = lay.chartTop + chartH;

    // Lignes de repère (pointillés) et ligne de base
    ctx.save();
    ctx.strokeStyle = this._rgba(theme.border, 0.7);
    ctx.lineWidth = 2;
    ctx.setLineDash([8, 6]);
    [0.25, 0.5, 0.75, 1].forEach((f) => {
      const gy = baseline - f * chartH;
      ctx.beginPath();
      ctx.moveTo(content.x, gy + 1);
      ctx.lineTo(content.x + content.w, gy + 1);
      ctx.stroke();
    });
    ctx.restore();
    ctx.fillStyle = theme.border;
    ctx.fillRect(content.x, baseline, content.w, 2);

    m.bars.forEach((b, i) => {
      const x = content.x + i * (colW + gap);
      const barH = Math.max((b.v / maxVal) * chartH, 8);
      ctx.save();
      if (b.peak) {
        ctx.shadowColor = this._rgba(theme.mustard, 0.55);
        ctx.shadowBlur = 36;
      }
      ctx.fillStyle = b.peak ? theme.mustard : theme.bgElevated;
      roundRectPath(ctx, x, baseline - barH, colW, barH, [6, 6, 0, 0]);
      ctx.fill();
      ctx.restore();
      if (b.peak) this._drawSparkles(ctx, theme, x, baseline - barH, colW, barH);

      ctx.fillStyle = b.peak ? theme.mustard : theme.muted;
      ctx.font = `${b.peak ? "800" : "600"} 18px "Nunito Sans", sans-serif`;
      ctx.textAlign = "center";
      // slice(0,3) confondait juin/juillet ("JUI" pour les deux) — table dédiée
      ctx.fillText(MONTH_ABBR[i], x + colW / 2, baseline + 34);
      ctx.textAlign = "left";
    });

    return canvas;
  },

  // ---------- Carte 6 — Finale mosaïque + partage ----------
  async _cardFinal(vm) {
    const theme = this._theme();
    const { canvas, ctx } = this._newCanvas();
    const L = this.LAYOUT.final;
    const f = vm.final;
    const content = this._shell(ctx, theme, {
      eyebrow: "Rideau",
      accent: theme.coral,
      // Décor figé = état final de l'animation (les rideaux se sont effacés) : halo + particules
      decor: (c) => {
        this._fillEllipse(c, 540, 729.6, 763.7, 1683.5, [[0, this._rgba(theme.coral, 0.14)], [0.62, this._rgba(theme.coral, 0)], [1, this._rgba(theme.coral, 0)]]);
        this._fillEllipse(c, 540, 955, 636, 813, [[0, this._rgba(theme.coral, 0.2)], [0.66, this._rgba(theme.coral, 0)], [1, this._rgba(theme.coral, 0)]]);
        this._drawParticles(c, theme, {
          seed: 66,
          count: 150,
          weights: [["cream", 0.38], ["coral", 0.66], ["warm", 0.84], ["mustard", 0.94], ["sage", 1]],
          warmFrom: "coral",
        });
      },
    });

    ctx.fillStyle = theme.cream;
    ctx.font = '800 56px "Unbounded", sans-serif';
    const headLines = this._lines(ctx, f.headline, content.w, 2);
    headLines.forEach((line, i) => ctx.fillText(line, content.x, this._baselineFor(ctx, L.headlineTop, L.headlineLine) + i * L.headlineLine));

    // Mosaïque 4x3
    const cols = 4;
    const tints = [theme.coral, theme.mustard, theme.sage];
    for (let i = 0; i < cols * 3; i++) {
      const tx = content.x + (i % cols) * (L.tileW + L.gap);
      const ty = L.mosaicTop + Math.floor(i / cols) * (L.tileH + L.gap);

      ctx.save();
      roundRectPath(ctx, tx, ty, L.tileW, L.tileH, 14);
      ctx.clip();
      let drew = false;
      if (f.posters[i]) {
        try {
          const img = await loadImageCORS(f.posters[i]);
          drawImageCover(ctx, img, tx, ty, L.tileW, L.tileH);
          drew = true;
        } catch {
          drew = false;
        }
      }
      if (!drew) {
        // Repli aux couleurs du thème (même mélange que l'écran)
        const grad = ctx.createLinearGradient(tx, ty, tx + L.tileW, ty + L.tileH);
        grad.addColorStop(0, this._rgba(this._mix(theme.bgElevated, tints[i % 3], 0.18), 1));
        grad.addColorStop(1, this._rgba(this._mix(theme.bg, theme.ink, 0.3), 1));
        ctx.fillStyle = grad;
        ctx.fillRect(tx, ty, L.tileW, L.tileH);
      }
      ctx.restore();
      ctx.strokeStyle = theme.border;
      ctx.lineWidth = 2;
      roundRectPath(ctx, tx, ty, L.tileW, L.tileH, 14);
      ctx.stroke();
    }

    // Message de clôture + logo — les vrais boutons partager/télécharger
    // vivent dans l'UI (hors image, voir wrapped-ui.js).
    ctx.fillStyle = theme.cream;
    ctx.font = '600 36px "Unbounded", sans-serif';
    ctx.textAlign = "center";
    ctx.fillText("Merci pour cette année ensemble", content.x + content.w / 2, this._baselineFor(ctx, L.closingTop, 44));
    ctx.textAlign = "left";

    try {
      const logo = await loadImageCORS("ttb-logo-ticket.png");
      const logoH = (L.logoW * logo.height) / logo.width;
      ctx.drawImage(logo, content.x + (content.w - L.logoW) / 2, L.logoTop, L.logoW, logoH);
    } catch {
      // Logo optionnel : la carte reste correcte même s'il ne charge pas.
    }

    return canvas;
  },
};

const MONTH_ABBR = ["JAN", "FÉV", "MAR", "AVR", "MAI", "JUIN", "JUIL", "AOÛ", "SEP", "OCT", "NOV", "DÉC"];

function capitalize(s) {
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}

// Équivalent canvas de CSS object-fit:cover — rogne l'image plutôt que de
// l'étirer pour remplir exactement la zone (x, y, w, h). Sans ça, une
// affiche dont le ratio ne correspond pas pile à la case (mosaïque de la
// carte 6 notamment) ressort aplatie ou étirée.
function drawImageCover(ctx, img, x, y, w, h) {
  const imgRatio = img.width / img.height;
  const boxRatio = w / h;
  let sx, sy, sw, sh;
  if (imgRatio > boxRatio) {
    sh = img.height;
    sw = sh * boxRatio;
    sx = (img.width - sw) / 2;
    sy = 0;
  } else {
    sw = img.width;
    sh = sw / boxRatio;
    sx = 0;
    sy = (img.height - sh) / 2;
  }
  ctx.drawImage(img, sx, sy, sw, sh, x, y, w, h);
}