// ============================================
// TICKET STORY — génère une version story Instagram (1080x1920) du ticket,
// en réutilisant les helpers globaux de ticket-share.js (roundRectPath,
// loadImageCORS, tmdbImageProxyUrl, wrapText, drawBarcode) et le même
// partage natif / téléchargement que TicketShare.
// ============================================

const TicketStory = {
  async generate(item) {
    try {
      toast("Génération de la story…");
      const canvas = await this._render(item);
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
      if (!blob) throw new Error("Impossible de générer l'image.");

      const filename = `carnet-cine-story-${(item.title || "ticket")
        .toLowerCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/(^-|-$)/g, "")}.png`;
      const file = new File([blob], filename, { type: "image/png" });

      if (navigator.share && navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({
          files: [file],
          title: item.title,
          text: `${item.title} — vu sur Time To Binge 🎟️`,
        });
      } else {
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 3000);
        toast("Image téléchargée 🎟️", "success");
      }
    } catch (err) {
      if (err?.name !== "AbortError") toast("Impossible de partager cette story pour l'instant.", "error");
    }
  },

  // Positions, tailles et visibilité viennent de js/layouts.js
  // (TTB_LAYOUTS.story), généré par tools/story-editor.html. Les couleurs
  // restent celles du thème actif, résolues au moment du dessin.
  _layout() {
    const list = window.TTB_LAYOUTS?.story;
    if (!list?.length) throw new Error("js/layouts.js manquant ou vide.");
    return Object.fromEntries(list.map((el) => [el.id, el]));
  },

  async _render(item) {
    const LY = this._layout();
    const W = 1080;
    const H = 1920;
    const canvas = document.createElement("canvas");
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext("2d");

    const ink = "#0e0f14";
    const cream = "#f2efe9";
    const border = "#34374d";
    const muted = "#8a8ea3";
    // Comme ticket-share.js / wrapped.js : le canvas ne peut pas lire les
    // CSS vars directement, on résout au moment du dessin pour hériter du
    // thème actif.
    const rootStyles = getComputedStyle(document.documentElement);
    const bg = rootStyles.getPropertyValue("--bg").trim() || "#1b1d2a";
    const mustard = rootStyles.getPropertyValue("--mustard").trim() || "#e8a33d";
    const coral = rootStyles.getPropertyValue("--coral").trim() || "#e8636b";
    const colors = { cream, muted, mustard, coral };

    await Promise.all([
      document.fonts.load('700 60px "Unbounded"').catch(() => {}),
      document.fonts.load('700 30px "Unbounded"').catch(() => {}),
      document.fonts.load('700 28px "Unbounded"').catch(() => {}),
      document.fonts.load('800 28px "Nunito Sans"').catch(() => {}),
      document.fonts.load('600 30px "Nunito Sans"').catch(() => {}),
      document.fonts.load('700 30px "Nunito Sans"').catch(() => {}),
      document.fonts.load('600 22px "Nunito Sans"').catch(() => {}),
      document.fonts.load('400 30px "Nunito Sans"').catch(() => {}),
    ]);

    // Les éléments placés sous le titre ("follow": "title") descendent d'une
    // ligne de titre supplémentaire quand le titre passe sur 2 lignes.
    let titleShift = 0;
    const dy = (el) => (el.follow === "title" ? titleShift : 0);

    // Texte positionné par le haut de sa boîte (même convention que l'éditeur).
    const drawText = (el, str) => {
      ctx.fillStyle = colors[el.color] || cream;
      ctx.font = `${el.weight} ${el.size}px "${el.family}", sans-serif`;
      ctx.textAlign = el.align;
      const ax = el.align === "left" ? el.x : el.align === "center" ? el.x + el.w / 2 : el.x + el.w;
      ctx.fillText(str, ax, el.y + dy(el) + el.size * 0.8);
      ctx.textAlign = "left";
    };

    // ---- Fond : halo radial discret teinté, façon carte "cover" du Wrapped ----
    if (LY.halo.visible) {
      ctx.fillStyle = this._radialHalo(ctx, W, H, 0.5, LY.halo.cy, "#2c2a3a", bg, 0.7);
      ctx.fillRect(0, 0, W, H);
    }

    // ---- Perforation haut/bas (même langage visuel que Wrapped) ----
    ctx.fillStyle = "rgba(10,10,16,0.55)";
    [LY.dotsTop, LY.dotsBottom].forEach((d) => {
      if (!d.visible) return;
      for (let i = 0; i < d.n; i++) {
        ctx.beginPath();
        ctx.arc(d.x + (d.w / (d.n - 1)) * i, d.y, d.r, 0, Math.PI * 2);
        ctx.fill();
      }
    });

    // ---- Eyebrow ----
    if (LY.eyebrow.visible) {
      drawText(
        LY.eyebrow,
        item.media_type === "tv"
          ? `SÉRIE · ${item.total_episodes || item.watched_episodes} ÉPISODES`
          : "FILM"
      );
    }

    // ---- Pied de page ----
    if (LY.footerLine.visible) {
      const f = LY.footerLine;
      ctx.strokeStyle = border;
      ctx.lineWidth = 2;
      ctx.setLineDash([f.dash, f.dash]);
      ctx.beginPath();
      ctx.moveTo(f.x, f.y);
      ctx.lineTo(f.x + f.w, f.y);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    if (LY.brand.visible) drawText(LY.brand, "Time To Binge");
    if (LY.hashtag.visible) drawText(LY.hashtag, "#TimeToBinge");

    // ---- Affiche ----
    const P = LY.poster;
    if (P.visible) {
      ctx.save();
      ctx.shadowColor = "rgba(0,0,0,0.5)";
      ctx.shadowBlur = 60;
      ctx.shadowOffsetY = 30;
      ctx.fillStyle = ink;
      roundRectPath(ctx, P.x, P.y, P.w, P.h, P.radius);
      ctx.fill();
      ctx.restore();

      ctx.save();
      roundRectPath(ctx, P.x, P.y, P.w, P.h, P.radius);
      ctx.clip();
      try {
        const img = await loadImageCORS(tmdbImageProxyUrl(TMDB.posterUrl(item.poster_path, "w500")));
        drawImageCover(ctx, img, P.x, P.y, P.w, P.h);
      } catch {
        const posterGrad = ctx.createLinearGradient(P.x, P.y, P.x + P.w, P.y + P.h);
        posterGrad.addColorStop(0, "#3a3550");
        posterGrad.addColorStop(1, "#211c30");
        ctx.fillStyle = posterGrad;
        ctx.fillRect(P.x, P.y, P.w, P.h);
        ctx.globalAlpha = 0.35;
        ctx.font = `${(160 * P.w) / 740}px sans-serif`;
        ctx.textAlign = "center";
        ctx.fillText("🎬", P.x + P.w / 2, P.y + P.h / 2 + 50);
        ctx.textAlign = "left";
        ctx.globalAlpha = 1;
      }
      ctx.restore();
      ctx.strokeStyle = border;
      ctx.lineWidth = 3;
      roundRectPath(ctx, P.x, P.y, P.w, P.h, P.radius);
      ctx.stroke();
    }

    // ---- Tampon rewatch (repris du ticket) ----
    const S = LY.stamp;
    if (S.visible && item.media_type === "movie" && item.watch_count > 1) {
      const k = S.size / 116;
      ctx.save();
      ctx.translate(S.x + S.size / 2, S.y + S.size / 2);
      ctx.rotate((S.rot * Math.PI) / 180);
      ctx.globalAlpha = 0.92;
      ctx.fillStyle = coral;
      ctx.beginPath();
      ctx.arc(0, 0, 58 * k, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = cream;
      ctx.lineWidth = 3 * k;
      ctx.beginPath();
      ctx.arc(0, 0, 58 * k, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = cream;
      ctx.textAlign = "center";
      ctx.font = `700 ${15 * k}px "Nunito Sans", sans-serif`;
      ctx.fillText("VISIONNÉ", 0, -6 * k);
      ctx.font = `700 ${28 * k}px "Unbounded", sans-serif`;
      ctx.fillText(`${item.watch_count} x`, 0, 24 * k);
      ctx.textAlign = "left";
      ctx.restore();
    }

    // ---- Perforation (rappel du ticket : ligne pointillée + encoches) ----
    const F = LY.perf;
    if (F.visible) {
      ctx.strokeStyle = border;
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 6]);
      ctx.beginPath();
      ctx.moveTo(F.x, F.y);
      ctx.lineTo(F.x + F.w, F.y);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = bg;
      [F.x - 20, F.x + F.w + 20].forEach((nx) => {
        ctx.beginPath();
        ctx.arc(nx, F.y, 11, 0, Math.PI * 2);
        ctx.fill();
      });
    }

    // ---- Titre ----
    const Ti = LY.title;
    if (Ti.visible) {
      ctx.fillStyle = colors[Ti.color] || cream;
      ctx.font = `${Ti.weight} ${Ti.size}px "${Ti.family}", sans-serif`;
      ctx.textAlign = "center";
      const firstBaseline = Ti.y + Ti.size * 0.8;
      const lastBaseline = wrapText(ctx, item.title || "", Ti.x + Ti.w / 2, firstBaseline, Ti.w, Ti.lh, 2);
      titleShift = lastBaseline - firstBaseline;
      ctx.textAlign = "left";
    }

    // ---- Étoiles ----
    const St = LY.stars;
    if (St.visible && item.avg_rating != null) {
      const filled = Math.round((item.avg_rating / 10) * 5);
      const step = St.size * 1.2;
      ctx.font = `${St.size}px sans-serif`;
      let sx = St.x + (St.w - step * 5) / 2;
      for (let i = 0; i < 5; i++) {
        ctx.fillStyle = i < filled ? mustard : border;
        ctx.fillText("★", sx, St.y + dy(St) + St.size * 0.8);
        sx += step;
      }
    }

    // ---- Date ----
    if (LY.date.visible) drawText(LY.date, `Vu le ${formatDate(item.last_watched_date)}`);

    // ---- Code-barre ----
    const B = LY.barcode;
    if (B.visible) {
      drawBarcode(ctx, `${item.tmdb_id}${item.last_watched_date}`, B.x, B.y + dy(B), B.w, B.h, muted);
    }

    return canvas;
  },

  // Équivalent canvas de radial-gradient(circle at Xfrac Yfrac, highlight
  // stopFrac%, base 100%) — même logique que Wrapped._radialHalo.
  _radialHalo(ctx, w, h, cxFrac, cyFrac, highlight, base, stopFrac = 0.55) {
    const cx = w * cxFrac;
    const cy = h * cyFrac;
    const corners = [[0, 0], [w, 0], [0, h], [w, h]];
    const r = Math.max(...corners.map(([x, y]) => Math.hypot(x - cx, y - cy)));
    const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
    grad.addColorStop(0, highlight);
    grad.addColorStop(stopFrac, base);
    return grad;
  },
};