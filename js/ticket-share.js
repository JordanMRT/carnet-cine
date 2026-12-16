// ============================================
// TICKET SHARE — génère un ticket au format PNG (partage natif si
// possible, sinon téléchargement direct)
// ============================================

const TicketShare = {
  async generate(item) {
    try {
      toast("Génération du ticket…");
      const canvas = await this._render(item);
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
      if (!blob) throw new Error("Impossible de générer l'image.");

      const filename = `carnet-cine-${(item.title || "ticket")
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
      if (err?.name !== "AbortError") toast("Impossible de partager ce ticket pour l'instant.", "error");
    }
  },

  async _render(item) {
    const scale = 2;
    const W = 640;
    const H = 320;
    const canvas = document.createElement("canvas");
    canvas.width = W * scale;
    canvas.height = H * scale;
    const ctx = canvas.getContext("2d");
    ctx.scale(scale, scale);

    const ink = "#0e0f14";
    const cream = "#f2efe9";
    const border = "#34374d";
    const muted = "#8a8ea3";
    // Comme ticket-story.js : le canvas ne peut pas lire les CSS vars
    // directement, on résout au moment du dessin pour hériter du thème actif.
    const rootStyles = getComputedStyle(document.documentElement);
    const bg = rootStyles.getPropertyValue("--bg").trim() || "#1b1d2a";
    const mustard = rootStyles.getPropertyValue("--mustard").trim() || "#e8a33d";
    const coral = rootStyles.getPropertyValue("--coral").trim() || "#e8636b";

    await Promise.all([
      document.fonts.load('700 26px "Unbounded"').catch(() => {}),
      document.fonts.load('700 14px "Unbounded"').catch(() => {}),
      document.fonts.load('800 13px "Nunito Sans"').catch(() => {}),
      document.fonts.load('600 11px "Nunito Sans"').catch(() => {}),
      document.fonts.load('400 14px "Nunito Sans"').catch(() => {}),
    ]);

    // Fond : même halo que la story (ponytail : on réutilise son helper)
    ctx.fillStyle = TicketStory._radialHalo(ctx, W, H, 0.6, 0.1, "#2c2a3a", bg, 0.7);
    roundRectPath(ctx, 0, 0, W, H, 18);
    ctx.fill();

    // Poster (partie gauche, coins arrondis à gauche seulement)
    const posterW = 200;
    ctx.save();
    roundRectPath(ctx, 0, 0, posterW, H, [18, 0, 0, 18]);
    ctx.clip();
    try {
      const img = await loadImageCORS(tmdbImageProxyUrl(TMDB.posterUrl(item.poster_path, "w342")));
      drawImageCover(ctx, img, 0, 0, posterW, H);
    } catch {
      ctx.fillStyle = ink;
      ctx.fillRect(0, 0, posterW, H);
    }
    ctx.restore();

    // Perforation (ligne pointillée + encoches)
    ctx.strokeStyle = border;
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 6]);
    ctx.beginPath();
    ctx.moveTo(posterW + 14, 10);
    ctx.lineTo(posterW + 14, H - 10);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = bg;
    ctx.beginPath();
    ctx.arc(posterW + 14, 0, 10, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(posterW + 14, H, 10, 0, Math.PI * 2);
    ctx.fill();

    // Rangée de points haut/bas (même langage visuel que la story / Wrapped)
    const textX = posterW + 34;
    const rightPad = 24;
    const rightX = W - rightPad;
    ctx.fillStyle = "rgba(10,10,16,0.55)";
    const dotsGap = (rightX - (textX + 12)) / 7;
    [10, H - 10].forEach((dy) => {
      for (let i = 0; i < 8; i++) {
        ctx.beginPath();
        ctx.arc(textX + 12 + dotsGap * i, dy, 2.5, 0, Math.PI * 2);
        ctx.fill();
      }
    });

    // Tampon rewatch (repris de la story : disque plein, sur l'affiche)
    if (item.media_type === "movie" && item.watch_count > 1) {
      ctx.save();
      ctx.translate(posterW - 42, 44);
      ctx.rotate((-11 * Math.PI) / 180);
      ctx.globalAlpha = 0.92;
      ctx.fillStyle = coral;
      ctx.beginPath();
      ctx.arc(0, 0, 32, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = cream;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(0, 0, 32, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = cream;
      ctx.textAlign = "center";
      ctx.font = '700 9px "Nunito Sans", sans-serif';
      ctx.fillText("VISIONNÉ", 0, -3);
      ctx.font = '700 15px "Unbounded", sans-serif';
      ctx.fillText(`${item.watch_count} x`, 0, 14);
      ctx.textAlign = "left";
      ctx.restore();
    }

    // Code-barres vertical (colonne de droite)
    const bcThickness = 22;
    const bcLength = 150;
    const bcX = rightX - bcThickness;
    const bcY = 34 + (228 - bcLength) / 2;
    ctx.save();
    ctx.translate(bcX + bcThickness, bcY);
    ctx.rotate(Math.PI / 2);
    drawBarcode(ctx, `${item.tmdb_id}${item.last_watched_date}`, 0, 0, bcLength, bcThickness, muted);
    ctx.restore();

    // Texte
    const maxTextWidth = bcX - 24 - textX;
    let y = 54;

    // Sur-titre
    const sub =
      item.media_type === "tv"
        ? `SÉRIE · ${item.total_episodes || item.watched_episodes} ÉPISODES`
        : "FILM";
    ctx.fillStyle = mustard;
    ctx.font = '800 13px "Nunito Sans", sans-serif';
    ctx.fillText(sub, textX, y);
    y += 44;

    // Titre
    ctx.fillStyle = cream;
    ctx.font = '700 26px "Unbounded", sans-serif';
    y = wrapText(ctx, item.title || "", textX, y, maxTextWidth, 30, 2);
    y += 20;

    // Pastilles de genres (celles qui ne tiennent pas dans la largeur sont ignorées)
    const genreNames = (item.genres || [])
      .map((id) => (App.genreMaps[item.media_type] || {})[id])
      .filter(Boolean)
      .slice(0, 3);
    const pillH = 24;
    const pillGap = 8;
    const pills = [];
    let rowW = 0;
    ctx.font = '600 11px "Nunito Sans", sans-serif';
    for (const g of genreNames) {
      const label = g.toUpperCase();
      const w = ctx.measureText(label).width + 20;
      const next = rowW + (pills.length ? pillGap : 0) + w;
      if (next > maxTextWidth) break;
      pills.push({ label, w });
      rowW = next;
    }
    if (pills.length) {
      let px = textX;
      ctx.lineWidth = 1.2;
      pills.forEach(({ label, w }) => {
        ctx.strokeStyle = border;
        roundRectPath(ctx, px, y, w, pillH, pillH / 2);
        ctx.stroke();
        ctx.fillStyle = muted;
        ctx.textAlign = "center";
        ctx.fillText(label, px + w / 2, y + 16);
        ctx.textAlign = "left";
        px += w + pillGap;
      });
      y += pillH + 32;
    } else {
      y += 20;
    }

    // Étoiles
    if (item.avg_rating != null) {
      const filled = Math.round((item.avg_rating / 10) * 5);
      ctx.font = "18px sans-serif";
      for (let i = 0; i < 5; i++) {
        ctx.fillStyle = i < filled ? mustard : border;
        ctx.fillText("★", textX + i * 22, y);
      }
      y += 34;
    }

    // Date
    ctx.fillStyle = muted;
    ctx.font = '400 14px "Nunito Sans", sans-serif';
    ctx.fillText(`Vu le ${formatDate(item.last_watched_date)}`, textX, y);

    // Pied de page (même structure que la story)
    const footerY = H - 46;
    ctx.strokeStyle = border;
    ctx.lineWidth = 1.2;
    ctx.setLineDash([6, 6]);
    ctx.beginPath();
    ctx.moveTo(textX, footerY);
    ctx.lineTo(rightX, footerY);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.fillStyle = cream;
    ctx.font = '700 14px "Unbounded", sans-serif';
    ctx.fillText("Time To Binge", textX, H - 22);

    ctx.fillStyle = muted;
    ctx.font = '600 11px "Nunito Sans", sans-serif';
    ctx.textAlign = "right";
    ctx.fillText("#TimeToBinge", rightX, H - 23);
    ctx.textAlign = "left";

    return canvas;
  },
};

function tmdbImageProxyUrl(tmdbUrl) {
  const bare = tmdbUrl.replace(/^https?:\/\//, "");
  return `https://images.weserv.nl/?url=${encodeURIComponent(bare)}`;
}

function loadImageCORS(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

function roundRectPath(ctx, x, y, w, h, r) {
  const radii = Array.isArray(r) ? r : [r, r, r, r];
  ctx.beginPath();
  ctx.moveTo(x + radii[0], y);
  ctx.lineTo(x + w - radii[1], y);
  ctx.arcTo(x + w, y, x + w, y + radii[1], radii[1]);
  ctx.lineTo(x + w, y + h - radii[2]);
  ctx.arcTo(x + w, y + h, x + w - radii[2], y + h, radii[2]);
  ctx.lineTo(x + radii[3], y + h);
  ctx.arcTo(x, y + h, x, y + h - radii[3], radii[3]);
  ctx.lineTo(x, y + radii[0]);
  ctx.arcTo(x, y, x + radii[0], y, radii[0]);
  ctx.closePath();
}

function drawBarcode(ctx, seed, x, y, width, height, color) {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) hash = (hash * 31 + seed.charCodeAt(i)) % 997;
  const rng = mulberry32(hash || 1);
  ctx.fillStyle = color;
  let bx = 0;
  while (bx < width) {
    const w = 1 + Math.floor(rng() * 3);
    if (rng() > 0.4) ctx.fillRect(x + bx, y, w, height);
    bx += w + 1;
  }
}

// Retourne la position Y après le texte (pour enchaîner d'autres lignes).
// Tronque avec "…" au-delà de maxLines.
function wrapText(ctx, text, x, y, maxWidth, lineHeight, maxLines = 2) {
  const words = text.split(" ");
  let line = "";
  let lineY = y;
  let lineCount = 1;

  for (let i = 0; i < words.length; i++) {
    const testLine = line ? `${line} ${words[i]}` : words[i];
    if (ctx.measureText(testLine).width > maxWidth && line) {
      if (lineCount >= maxLines) {
        let truncated = line;
        while (ctx.measureText(truncated + "…").width > maxWidth && truncated.length > 1) {
          truncated = truncated.slice(0, -1);
        }
        ctx.fillText(truncated + "…", x, lineY);
        return lineY;
      }
      ctx.fillText(line, x, lineY);
      line = words[i];
      lineY += lineHeight;
      lineCount++;
    } else {
      line = testLine;
    }
  }
  ctx.fillText(line, x, lineY);
  return lineY;
}
