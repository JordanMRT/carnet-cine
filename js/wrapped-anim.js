// ============================================
// WRAPPED ANIMÉ — cartes animées du carrousel (à l'écran uniquement).
//
// Chaque carte animée est un décor + des textes en DOM/CSS (css/wrapped-anim.css)
// posé PAR-DESSUS l'image canvas de la même carte (wrapped.js). L'image reste
// dessous : c'est elle qui est partagée / téléchargée, dans son état final, à
// tout moment — l'animation n'a donc aucune incidence sur l'export, et si une
// carte animée échoue, l'image statique reste visible.
//
// Décor et mise en page viennent de Wrapped.DECOR / Wrapped.LAYOUT (source
// unique partagée avec le canvas). Une seule carte animée est vivante à la
// fois : elle redémarre à chaque fois qu'elle devient la carte active.
// ============================================

const WrappedAnim = {
  W: 1080,
  H: 1920,

  // Cartes animées déjà disponibles (index → rendu). Les autres gardent l'image.
  SLIDES: {
    0: { html: (vm) => WrappedAnim._coverHTML(vm), start: (stage, vm) => WrappedAnim._coverStart(stage, vm) },
    1: { html: (vm) => WrappedAnim._bigNumberHTML(vm), start: (stage, vm) => WrappedAnim._bigNumberStart(stage, vm) },
    2: { html: (vm) => WrappedAnim._topRatedHTML(vm), start: (stage, vm) => WrappedAnim._topRatedStart(stage, vm) },
    3: { html: (vm) => WrappedAnim._genreHTML(vm), start: (stage, vm) => WrappedAnim._genreStart(stage, vm) },
    4: { html: (vm) => WrappedAnim._monthHTML(vm), start: (stage, vm) => WrappedAnim._monthStart(stage, vm) },
    5: { html: (vm) => WrappedAnim._finalHTML(vm), start: (stage, vm) => WrappedAnim._finalStart(stage, vm) },
  },

  // Garde-fou anti-plantage. Quand une carte animée est trop lourde, iOS tue la page
  // sans lever d'exception (l'app recharge, puis « A problem repeatedly occurred »).
  // Un marqueur est posé avant le montage d'une carte et effacé dès qu'elle est
  // démontée ou que l'app passe en arrière-plan ; s'il est encore là à l'ouverture
  // suivante, la page a été tuée : cette carte et les suivantes restent en image
  // statique (l'export n'est pas concerné, il utilise toujours les canvas).
  // ponytail: pas de réactivation automatique, l'état se vide en effaçant les données du site.
  _ON: "ttb-wa-on",
  _GUARD: "ttb-wa-guard",
  // Révision de l'allègement des cartes : la changer remet les cartes animées pour tout le monde.
  _FROM: "ttb-wa-static-from-r2",

  _ls(op, key, val) {
    try {
      if (op === "get") return localStorage.getItem(key);
      if (op === "set") localStorage.setItem(key, val);
      else localStorage.removeItem(key);
    } catch {
      // stockage indisponible : pas de garde-fou, les animations restent actives
    }
    return null;
  },

  // frames : les .wrapped-card-frame du carrousel (une par carte, dans l'ordre).
  // Retourne { activate(index), release(), destroy() }.
  attach(frames, vm) {
    // Animations coupées par défaut : l'image canvas de chaque carte reste seule affichée.
    // ponytail: interrupteur de secours tant que le plantage iOS n'est pas élucidé (voir _readFlag).
    if (this._ls("get", this._ON) !== "1") return { activate() {}, release() {}, destroy() {} };
    const live = new Map(); // index → { stage, stop }
    const ro = new ResizeObserver((entries) => entries.forEach((e) => this._fit(e.target)));
    frames.forEach((f) => ro.observe(f));

    // Un marqueur resté en place = la page a été tuée pendant cette carte
    const left = this._ls("get", this._GUARD);
    if (left !== null && Number.isFinite(+left)) {
      const known = +(this._ls("get", this._FROM) ?? Infinity);
      this._ls("set", this._FROM, Math.min(known, +left));
    }
    this._ls("remove", this._GUARD);
    const staticFrom = () => +(this._ls("get", this._FROM) ?? Infinity);

    // Démonte la carte vivante (aucune carte animée n'existe plus après)
    const release = () => {
      live.forEach((v) => {
        v.stop();
        v.stage.remove();
      });
      live.clear();
      this._ls("remove", this._GUARD);
    };

    const activate = (index) => {
      if (live.has(index)) return;
      release(); // l'ancienne carte est démontée AVANT de monter la suivante
      if (!this.SLIDES[index] || index >= staticFrom()) return;
      this._ls("set", this._GUARD, index);
      try {
        live.set(index, this._mount(frames[index], index, vm));
      } catch (err) {
        this._ls("remove", this._GUARD);
        console.warn("Wrapped animé : carte", index, err);
      }
    };

    // App passée en arrière-plan : ce n'est pas un plantage, on lève le marqueur
    const onHide = () => {
      if (document.visibilityState === "hidden") this._ls("remove", this._GUARD);
    };
    document.addEventListener("visibilitychange", onHide);

    const destroy = () => {
      release();
      document.removeEventListener("visibilitychange", onHide);
      ro.disconnect();
    };
    return { activate, release, destroy };
  },

  _mount(frame, index, vm) {
    const def = this.SLIDES[index];
    const stage = document.createElement("div");
    stage.className = `wa-stage wa-s${index}`;
    stage.setAttribute("aria-hidden", "true");
    stage.innerHTML = def.html(vm);
    frame.appendChild(stage);
    this._fit(frame);
    const stops = def.start(stage, vm) || [];
    return { stage, stop: () => stops.forEach((f) => f()) };
  },

  // La carte est conçue en 1080x1920 : on la met à l'échelle du cadre.
  _fit(frame) {
    const stage = frame.querySelector(".wa-stage");
    if (stage) stage.style.transform = `scale(${frame.clientWidth / this.W})`;
  },

  // ---------- Outils communs ----------
  // top (px) d'un bloc CSS pour que sa baseline tombe exactement sur celle du canvas
  _top(font, lineHeight, baseline) {
    return Math.round((baseline - Wrapped._baselineOffset(font, lineHeight)) * 10) / 10;
  },

  // Retours à la ligne calculés avec les règles du canvas (Wrapped._lines) : mêmes coupures
  // à l'écran et dans l'export, au lieu de laisser le navigateur recouper le texte.
  _linesHTML(text, font, maxW, maxLines) {
    const c = Wrapped._scratch();
    c.font = font;
    return Wrapped._lines(c, text, maxW, maxLines).map(escapeHtml).join("<br>");
  },

  _perfHTML() {
    const padX = 46;
    const r = 7;
    const gap = (this.W - padX * 2 - r * 2) / 7;
    let html = "";
    for (const y of [34, this.H - 34]) {
      for (let i = 0; i < 8; i++) html += `<i style="left:${padX + gap * i}px;top:${y - r}px"></i>`;
    }
    return `<div class="wa-perf">${html}</div>`;
  },

  // Particules vivantes (canvas 810x1440 étiré). Couleurs résolues dans le thème actif.
  // weights : [[couleur, seuil cumulé], ...] ; burst : gerbe d'étincelles optionnelle (couverture seulement).
  _particles(stage, { weights, warmFrom, burst, dust = false }) {
    const W = this.W;
    const H = this.H;
    const cv = stage.querySelector(".wa-particles");
    const ctx = cv.getContext("2d");
    const SC = cv.width / W;
    const cs = getComputedStyle(stage);
    const rgb = (n) => Wrapped._rgb(cs.getPropertyValue(n).trim() || "#ffffff");
    const col = {
      cream: rgb("--cream"),
      mustard: rgb("--mustard"),
      coral: rgb("--coral"),
      sage: rgb("--sage"),
    };
    col.warm = Wrapped._mix(col[warmFrom], col.cream, 0.5);
    const sprites = {};
    Object.keys(col).forEach((k) => {
      const el = document.createElement("canvas");
      el.width = el.height = 64;
      const g = el.getContext("2d");
      const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
      grd.addColorStop(0, Wrapped._rgba(col[k], 1));
      grd.addColorStop(0.25, Wrapped._rgba(col[k], 0.55));
      grd.addColorStop(1, Wrapped._rgba(col[k], 0));
      g.fillStyle = grd;
      g.fillRect(0, 0, 64, 64);
      sprites[k] = el;
    });
    const rnd = (a, b) => a + Math.random() * (b - a);
    const pick = () => {
      const r = Math.random();
      return sprites[(weights.find(([, cum]) => r < cum) || weights[weights.length - 1])[0]];
    };
    // Poussière dans le faisceau central (carte 3) : un cône qui s'élargit vers le bas
    const inBeam = (y) => 540 + rnd(-1, 1) * (70 + y * 0.28);
    const mk = (isDust) => {
      const depth = Math.random();
      const bokeh = !isDust && Math.random() < 0.07;
      const y = rnd(0, H);
      return {
        dust: isDust,
        x: isDust ? inBeam(y) : rnd(0, W),
        y,
        r: bokeh ? rnd(16, 34) : rnd(1.6, 3.8) * (0.6 + depth * 0.9) * (isDust ? 0.9 : 1),
        vx: rnd(-10, 10) * (0.4 + depth) * (isDust ? 0.6 : 1),
        vy: rnd(-30, -6) * (0.4 + depth) * (isDust ? 0.55 : 1),
        wob: rnd(0, 6.28),
        wobSpd: rnd(0.3, 1),
        wobAmp: rnd(10, 36),
        tw: rnd(0, 6.28),
        twSpd: rnd(0.8, 3) * (isDust ? 1.3 : 1),
        base: bokeh ? rnd(0.06, 0.14) : rnd(0.5, 1),
        spr: isDust ? (Math.random() < 0.6 ? sprites.cream : sprites.warm) : pick(),
      };
    };
    const parts = dust
      ? [...Array.from({ length: 150 }, () => mk(false)), ...Array.from({ length: 80 }, () => mk(true))]
      : Array.from({ length: 190 }, () => mk(false));

    const sparks = [];
    let burstTimer = 0;
    if (burst) {
      burstTimer = setTimeout(() => {
        for (let i = 0; i < burst.n; i++) {
          const a = rnd(0, Math.PI * 2);
          const sp = rnd(220, 760);
          sparks.push({ x: burst.x, y: burst.y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, r: rnd(2, 5.5), life: 0, max: rnd(1.4, 2.6), spr: pick() });
        }
      }, burst.at);
    }

    let raf = 0;
    let dead = false;
    let last = performance.now();
    const loop = (now) => {
      if (dead) return;
      const dt = Math.min((now - last) / 1000, 0.05);
      last = now;
      ctx.clearRect(0, 0, cv.width, cv.height);
      ctx.globalCompositeOperation = "source-over";
      for (const p of parts) {
        p.wob += p.wobSpd * dt;
        p.tw += p.twSpd * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        if (p.y < -40) {
          p.y = H + 40;
          p.x = p.dust ? inBeam(H) : rnd(0, W);
        }
        if (p.x < -40) p.x = W + 40;
        else if (p.x > W + 40) p.x = -40;
        ctx.globalAlpha = p.base * (0.4 + 0.6 * (0.5 + 0.5 * Math.sin(p.tw)));
        const s = p.r * (0.8 + 0.4 * Math.sin(p.tw * 0.7 + 1)) * 2.2;
        ctx.drawImage(p.spr, (p.x + Math.sin(p.wob) * p.wobAmp - s / 2) * SC, (p.y - s / 2) * SC, s * SC, s * SC);
      }
      if (sparks.length) {
        ctx.globalCompositeOperation = "lighter";
        for (let i = sparks.length - 1; i >= 0; i--) {
          const k = sparks[i];
          k.life += dt;
          if (k.life > k.max) {
            sparks.splice(i, 1);
            continue;
          }
          const drag = Math.exp(-2.1 * dt);
          k.vx *= drag;
          k.vy = k.vy * drag - 14 * dt;
          k.x += k.vx * dt;
          k.y += k.vy * dt;
          const f = 1 - k.life / k.max;
          const s = k.r * (0.5 + f) * 2.6;
          ctx.globalAlpha = Math.min(1, f * 1.6) * 0.95;
          ctx.drawImage(k.spr, (k.x - s / 2) * SC, (k.y - s / 2) * SC, s * SC, s * SC);
        }
      }
      ctx.globalAlpha = 1;
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => {
      dead = true;
      cancelAnimationFrame(raf);
      clearTimeout(burstTimer);
    };
  },

  // ---------- Carte 1 — Couverture (cinéma : pellicules 3D + gerbe) ----------
  _stripHTML(s, idx) {
    const gutter = s.w * 0.17;
    const holeW = s.w * 0.075;
    const holeH = s.w * 0.1;
    const pitch = s.w * 0.17;
    const holes = Math.floor((s.h - 24) / pitch);
    const fw = s.w - gutter * 2;
    const fh = fw * 0.74;
    const gap = 10;
    const frames = Math.floor((s.h - 24 + gap) / (fh + gap));
    const fy0 = (s.h - (frames * fh + (frames - 1) * gap)) / 2;
    let inner = "";
    for (let i = 0; i < holes; i++) {
      const top = 12 + i * pitch + (pitch - holeH) / 2;
      inner += `<span class="wa-hole" style="left:${(gutter - holeW) / 2}px;top:${top}px;width:${holeW}px;height:${holeH}px"></span>`;
      inner += `<span class="wa-hole" style="left:${s.w - gutter + (gutter - holeW) / 2}px;top:${top}px;width:${holeW}px;height:${holeH}px"></span>`;
    }
    for (let i = 0; i < frames; i++) {
      inner += `<span class="wa-frame wa-f${(i + idx * 2) % 5}" style="left:${gutter}px;top:${fy0 + i * (fh + gap)}px;width:${fw}px;height:${fh}px"></span>`;
    }
    const vars =
      `left:${s.x}px;top:${s.y}px;--w:${s.w}px;--h:${s.h}px;--op:${s.op};--blur:${s.blur}px;` +
      `--fd:${s.fd}s;--fdelay:${-idx * 3.1}s;--dd:${s.dd}s;--ddelay:${-idx * 2.3}s;--in:${0.15 + idx * 0.26}s;--ex:${s.ex}px;` +
      `--rx:${s.rx}deg;--ry:${s.ry}deg;--rz:${s.rz}deg;--tz:${s.tz}px;--sd:${s.sd}s;--sdelay:${1.5 + idx * 1.6}s`;
    return `<div class="wa-strip-pos" style="${vars}"><div class="wa-strip-persp"><div class="wa-strip-3d">
      <div class="wa-face wa-front">${inner}<div class="wa-gloss"></div><div class="wa-sheen"></div></div>
      <div class="wa-face wa-back"></div>
      <div class="wa-face wa-edge-l"></div><div class="wa-face wa-edge-r"></div>
      <div class="wa-face wa-edge-t"></div><div class="wa-face wa-edge-b"></div>
    </div></div></div>`;
  },

  _coverHTML(vm) {
    const L = Wrapped.LAYOUT.cover;
    const yearTop = this._top('900 210px "Unbounded", sans-serif', 210, L.yearBaseline);
    const titleTop = this._top('600 46px "Unbounded", sans-serif', L.titleLine, L.titleBaseline);
    const subTop = this._top('300 40px "Unbounded", sans-serif', L.subLine, L.subBaseline);
    const strips = [...Wrapped.DECOR.coverStrips]
      .sort((a, b) => a.tz - b.tz)
      .map((s, i) => this._stripHTML(s, i))
      .join("");
    return `
      <div class="wa-glow wa-a"></div><div class="wa-glow wa-b"></div>
      <canvas class="wa-particles" width="810" height="1440"></canvas>
      <div class="wa-strips">${strips}</div>
      ${this._perfHTML()}
      <div class="wa-eyebrow wa-rise" style="--d:.5s">Récap annuel</div>
      <div class="wa-year" style="top:${yearTop}px"><span class="wa-y1 wa-rise" style="--d:1s">${vm.year.slice(0, 2)}</span><span class="wa-y2" style="--d:1.25s">${vm.year.slice(2)}</span></div>
      <p class="wa-title wa-rise" style="--d:1.7s;top:${titleTop}px;white-space:nowrap">${this._linesHTML("Ton année au cinéma, ou sur le canapé", '600 46px "Unbounded", sans-serif', 780, 2)}</p>
      <p class="wa-sub wa-rise" style="--d:2.1s;top:${subTop}px;white-space:nowrap">${this._linesHTML("On rewind ensemble : film après film, épisode par épisode ?", '300 40px "Unbounded", sans-serif', 780, 3)}</p>
      <div class="wa-user wa-rise" style="--d:2.5s"><div class="wa-avatar"></div><span>${escapeHtml(vm.cover.username)}</span></div>
      <div class="wa-footer-line"></div>
      <div class="wa-brand wa-rise" style="--d:2.7s">Time To Binge</div>
      <div class="wa-tag wa-rise" style="--d:2.7s">🎟️ #TTBWrapped</div>`;
  },

  _coverStart(stage, vm) {
    // Photo de profil : posée via la propriété src (jamais interpolée dans du HTML)
    if (vm.cover.avatarUrl) {
      const img = new Image();
      img.alt = "";
      img.style.cssText = "width:100%;height:100%;object-fit:cover;border-radius:50%;display:block";
      img.src = vm.cover.avatarUrl;
      stage.querySelector(".wa-avatar").appendChild(img);
    }
    // La gerbe d'étincelles est propre à la couverture (jamais sur les autres cartes)
    return [
      this._particles(stage, {
        weights: [["cream", 0.42], ["warm", 0.66], ["mustard", 0.84], ["coral", 0.95], ["sage", 1]],
        warmFrom: "mustard",
        burst: { x: 640, y: 700, at: 1350, n: 80 },
      }),
    ];
  },

  // ---------- Carte 2 — Le chiffre (le temps : cadran, trotteuse, compteur) ----------
  _dialHTML() {
    const C = 520;
    const pt = (r, deg) => {
      const a = ((deg - 90) * Math.PI) / 180;
      return [C + r * Math.cos(a), C + r * Math.sin(a)];
    };
    let ticks = "";
    for (let i = 0; i < 120; i++) {
      const long = i % 10 === 0;
      const [x1, y1] = pt(long ? 462 : 480, i * 3);
      const [x2, y2] = pt(500, i * 3);
      ticks += `<line class="wa-tick${long ? " wa-long" : ""}" x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}"/>`;
    }
    const arc = (r, a0, a1) => {
      const [x0, y0] = pt(r, a0);
      const [x1, y1] = pt(r, a1);
      return `<path class="wa-arc" d="M${x0.toFixed(1)} ${y0.toFixed(1)} A${r} ${r} 0 ${a1 - a0 > 180 ? 1 : 0} 1 ${x1.toFixed(1)} ${y1.toFixed(1)}"/>`;
    };
    return `
      <svg class="wa-l1" viewBox="0 0 1040 1040">${ticks}</svg>
      <svg class="wa-l2" viewBox="0 0 1040 1040"><circle class="wa-circ" cx="${C}" cy="${C}" r="425"/><circle class="wa-circ wa-solid" cx="${C}" cy="${C}" r="330"/></svg>
      <svg class="wa-l3" viewBox="0 0 1040 1040">${arc(380, 10, 95)}${arc(380, 140, 175)}${arc(380, 215, 330)}${arc(300, 40, 120)}${arc(300, 200, 250)}</svg>
      <div class="wa-sweep"></div>
      <div class="wa-orbit" style="--p:14s;--r:425px;--d:16px"><i></i></div>
      <div class="wa-orbit wa-rev" style="--p:9s;--r:330px;--d:12px"><i></i></div>
      <div class="wa-orbit" style="--p:22s;--r:500px;--d:10px"><i></i></div>`;
  },

  _bigNumberHTML(vm) {
    const L = Wrapped.LAYOUT.bigNumber;
    const bn = vm.bigNumber;
    const bigFont = '900 260px "Unbounded", sans-serif';
    const bigTop = this._top(bigFont, 260, L.numberBaseline);
    const leadTop = this._top('700 54px "Unbounded", sans-serif', L.leadLine, L.leadBaseline);
    // l'onde part du centre du chiffre final
    const waveX = 60 + Wrapped._textWidth(bigFont, String(bn.hours)) / 2;
    const waveY = L.numberBaseline - 88;
    const ticket = bn.absurd
      ? `<div class="wa-ticket" style="top:${L.ticketTop}px;height:${L.ticketH}px"><p class="wa-t0" style="--d:3.2s">Soit assez de temps pour regarder</p><p class="wa-t1" style="--d:3.4s;white-space:nowrap">${this._linesHTML(bn.absurd.title, '700 56px "Unbounded", sans-serif', 808, 2)}</p><p class="wa-t2" style="--d:3.6s">en intégrale <b>${escapeHtml(bn.absurd.ratioText)}</b> fois d'affilée.</p></div>`
      : "";
    const stats = bn.pills
      .map((p, i) => `<div class="wa-stat" style="left:${60 + i * 320}px;top:${L.statsTop}px;--d:${4 + i * 0.22}s"><b data-n="${p.n}" data-d="${4.05 + i * 0.22}">0</b><u></u><span>${escapeHtml(p.l)}</span></div>`)
      .join("");
    return `
      <div class="wa-glow wa-a"></div><div class="wa-glow wa-b"></div>
      <div class="wa-dial">${this._dialHTML()}</div>
      <canvas class="wa-particles" width="810" height="1440"></canvas>
      ${this._perfHTML()}
      <div class="wa-eyebrow wa-rise" style="--d:.5s">Le chiffre de l'année</div>
      <div class="wa-wave" style="left:${waveX}px;top:${waveY}px"></div>
      <div class="wa-bigglow" style="left:${waveX}px;top:${waveY}px"></div>
      <div class="wa-big" style="top:${bigTop}px">0</div>
      <p class="wa-lead wa-rise" style="--d:1.9s;top:${leadTop}px;white-space:nowrap">${this._linesHTML("heures passées devant des films et des séries", '700 54px "Unbounded", sans-serif', 960, 2)}</p>
      ${ticket}
      ${stats}
      <div class="wa-sep" style="left:380px;top:${L.statsTop + 14}px"></div><div class="wa-sep" style="left:700px;top:${L.statsTop + 14}px"></div>
      <div class="wa-footer-line"></div>
      <div class="wa-brand wa-rise" style="--d:4.4s">Time To Binge</div>
      <div class="wa-tag wa-rise" style="--d:4.4s">🎟️ #TTBWrapped</div>`;
  },

  _bigNumberStart(stage, vm) {
    const big = stage.querySelector(".wa-big");
    const wave = stage.querySelector(".wa-wave");
    const glow = stage.querySelector(".wa-bigglow");
    const stats = [...stage.querySelectorAll(".wa-stat b")];
    const hours = vm.bigNumber.hours;
    const t0 = performance.now();
    let raf = 0;
    let dead = false;
    let waved = false;
    // Le grand chiffre défile, puis une onde en part ; les chiffres clés montent ensuite
    const tick = (now) => {
      if (dead) return;
      const t = (now - t0) / 1000;
      const k = Math.min(1, Math.max(0, (t - 1.0) / 2.2));
      big.textContent = Math.round(hours * (1 - Math.pow(1 - k, 4)));
      if (k >= 1 && !waved) {
        waved = true;
        big.classList.add("wa-done");
        wave.classList.add("wa-go");
        glow.classList.add("wa-on");
      }
      let alive = k < 1;
      stats.forEach((el) => {
        const kk = Math.min(1, Math.max(0, (t - +el.dataset.d) / 1.2));
        el.textContent = Math.round(+el.dataset.n * (1 - Math.pow(1 - kk, 3)));
        if (kk < 1) alive = true;
      });
      if (alive) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    const stopParticles = this._particles(stage, {
      weights: [["cream", 0.36], ["coral", 0.66], ["warm", 0.86], ["mustard", 0.95], ["sage", 1]],
      warmFrom: "coral",
    });
    return [
      stopParticles,
      () => {
        dead = true;
        cancelAnimationFrame(raf);
      },
    ];
  },

  // ---------- Carte 3 — Ta pépite (projecteurs, retournement 3D de l'affiche, étoiles) ----------
  _STAR: '<svg viewBox="0 0 24 24"><path d="M12 2.2l2.9 6.8 7.4.6-5.6 4.8 1.7 7.2L12 17.7 5.6 21.6l1.7-7.2L1.7 9.6l7.4-.6z"/></svg>',

  _topRatedHTML(vm) {
    const L = Wrapped.LAYOUT.topRated;
    const lay = Wrapped._topRatedLayout(vm);
    const top = vm.topRated;
    const titleTop = this._top('700 52px "Unbounded", sans-serif', L.titleLine, L.titleBaseline);
    const hasRating = top?.rating != null;
    const filled = hasRating ? Math.round((top.rating / 10) * 5) : 0;
    const stars = hasRating
      ? `<div class="wa-stars" style="top:${lay.starsTop}px">${[0, 1, 2, 3, 4]
          .map((i) => `<div class="wa-star${i < filled ? " wa-on" : ""}${i === filled - 1 ? " wa-last" : ""}" style="--d:${3.5 + i * 0.2}s">${this._STAR}</div>`)
          .join("")}</div>
        <div class="wa-rating wa-rise" style="--d:4.5s;top:${lay.ratingTop}px"><span class="wa-cnt"><span class="wa-ghost">${(top.rating / 2).toFixed(1)}</span><span class="wa-num">0.0</span></span> / 5 : ta meilleure note de l'année</div>`
      : "";
    return `
      <div class="wa-beam wa-main"></div><div class="wa-beam wa-left"></div><div class="wa-beam wa-right"></div><div class="wa-beam wa-search"></div>
      <div class="wa-halo"></div><div class="wa-pool"></div>
      <canvas class="wa-particles" width="810" height="1440"></canvas>
      ${this._perfHTML()}
      <div class="wa-eyebrow wa-rise" style="--d:.5s">Ta pépite de l'année</div>
      <div class="wa-stage3d" style="left:${L.posterX}px;top:${L.posterY}px"><div class="wa-flip"><div class="wa-idle">
        <div class="wa-face wa-back"></div>
        <div class="wa-face wa-front"><div class="wa-poster"></div><div class="wa-glare"></div></div>
      </div></div></div>
      <p class="wa-title wa-rise" style="--d:3s;top:${titleTop}px;display:block;white-space:nowrap">${lay.lines.map(escapeHtml).join("<br>")}</p>
      ${stars}
      <div class="wa-footer-line"></div>
      <div class="wa-brand wa-rise" style="--d:4.6s">Time To Binge</div>
      <div class="wa-tag wa-rise" style="--d:4.6s">🎟️ #TTBWrapped</div>`;
  },

  _topRatedStart(stage, vm) {
    const top = vm.topRated;
    // Affiche : posée via la propriété src ; repli (dégradé + 🎬) si absente ou en échec
    const poster = stage.querySelector(".wa-poster");
    if (top?.posterUrl) {
      const img = new Image();
      img.alt = "";
      img.onerror = () => {
        img.remove();
        poster.classList.add("wa-empty");
      };
      img.src = top.posterUrl;
      poster.appendChild(img);
    } else {
      poster.classList.add("wa-empty");
    }
    // La note monte de 0 à sa valeur, comme les étoiles s'allument
    const num = stage.querySelector(".wa-num");
    let raf = 0;
    let dead = false;
    if (num) {
      const t0 = performance.now();
      const target = top.rating / 2;
      const tick = (now) => {
        if (dead) return;
        const k = Math.min(1, Math.max(0, ((now - t0) / 1000 - 4.5) / 1.1));
        num.textContent = (target * (1 - Math.pow(1 - k, 3))).toFixed(1);
        if (k < 1) raf = requestAnimationFrame(tick);
      };
      raf = requestAnimationFrame(tick);
    }
    const stopParticles = this._particles(stage, {
      weights: [["cream", 0.4], ["warm", 0.66], ["mustard", 0.86], ["coral", 0.94], ["sage", 1]],
      warmFrom: "mustard",
      dust: true,
    });
    return [
      stopParticles,
      () => {
        dead = true;
        cancelAnimationFrame(raf);
      },
    ];
  },

  // ---------- Carte 4 — Genre de l'année (volumes 3D en profondeur) ----------
  // Keyframes écrites en valeurs littérales (sans var()) : animations fluides, sans saccades
  _shapeKeyframes() {
    const D = Wrapped.DECOR.genreDepth;
    return Wrapped.DECOR.genreShapes
      .map((o, i) => {
        const d = D[o.z];
        const bx = d.bx * (i % 2 ? -1 : 1);
        const by = d.by;
        const rx = o.rx || 0, ry = o.ry || 0, rz = o.rz || 0, ax = o.ax || 0, ay = o.ay || 0, az = o.az || 0;
        return (
          `@keyframes wa-s3-bob${i}{0%{transform:translate3d(${-bx}px,${by}px,0)}50%{transform:translate3d(${bx * 0.4}px,${-by * 0.3}px,0)}100%{transform:translate3d(${bx}px,${-by}px,0)}}` +
          `@keyframes wa-s3-sw${i}{from{transform:rotateX(${rx - ax}deg) rotateY(${ry - ay}deg) rotateZ(${rz - az}deg)}to{transform:rotateX(${rx + ax}deg) rotateY(${ry + ay}deg) rotateZ(${rz + az}deg)}}`
        );
      })
      .join("");
  },

  _solidHTML(o) {
    if (o.k === "sphere") return `<div class="wa-sphere"></div>`;
    if (o.k === "cube" || o.k === "box") {
      const w = o.k === "cube" ? o.s : o.w;
      const h = o.k === "cube" ? o.s : o.h;
      const d = o.k === "cube" ? o.s : o.d;
      const f = (cls, fw, fh, tf) => `<div class="wa-face3 wa-${cls}" style="width:${fw}px;height:${fh}px;margin:${-fh / 2}px 0 0 ${-fw / 2}px;transform:${tf}"></div>`;
      return (
        f("f-front", w, h, `translateZ(${d / 2}px)`) + f("f-back", w, h, `rotateY(180deg) translateZ(${d / 2}px)`) +
        f("f-right", d, h, `rotateY(90deg) translateZ(${w / 2}px)`) + f("f-left", d, h, `rotateY(-90deg) translateZ(${w / 2}px)`) +
        f("f-top", w, d, `rotateX(90deg) translateZ(${h / 2}px)`) + f("f-bottom", w, d, `rotateX(-90deg) translateZ(${h / 2}px)`)
      );
    }
    const N = 22;
    const R = o.s * 0.37;
    const dm = o.s * 0.26;
    let html = "";
    for (let i = 0; i < N; i++) {
      html += `<div class="wa-tcut" style="width:${dm}px;height:${dm}px;left:${o.s / 2 - dm / 2}px;top:${o.s / 2 - dm / 2}px;transform:rotateY(${(i * 360) / N}deg) translateX(${R}px)"></div>`;
    }
    return html;
  },

  _shapeHTML(o, i) {
    const D = Wrapped.DECOR.genreDepth[o.z];
    const bd = D.t[0] + ((i * 1.7) % (D.t[1] - D.t[0] + 1));
    const dl = -i * 1.7;
    const filter = D.blur ? `filter:blur(${D.blur}px);` : "";
    const v = `--x:${o.x}px;--y:${o.y}px;--s:${o.s}px;--o1:${o.o1};--o2:${o.o2};--in:${0.15 + i * 0.1}s;${filter}`;
    const inner = o.spin
      ? `<div class="wa-spin" style="animation:wa-s3-spinY ${o.spin}s linear ${dl}s infinite">${this._solidHTML(o)}</div>`
      : this._solidHTML(o);
    return (
      `<div class="wa-shape wa-c-${o.c}" style="${v}">` +
      `<div class="wa-pulse" style="animation:wa-s3-pulse ${5 + (i % 4)}s ease-in-out ${dl}s infinite alternate">` +
      `<div class="wa-persp" style="animation:wa-s3-bob${i} ${bd}s ease-in-out ${dl}s infinite alternate">` +
      `<div class="wa-obj" style="--rx:${o.rx || 0}deg;--ry:${o.ry || 0}deg;--rz:${o.rz || 0}deg;animation:wa-s3-sw${i} ${o.sw || 14}s ease-in-out ${dl}s infinite alternate">${inner}</div></div></div></div>`
    );
  },

  _genreHTML(vm) {
    const L = Wrapped.LAYOUT.genre;
    const lay = Wrapped._genreLayout(vm);
    const rows = vm.genre.rows;
    const maxCount = Math.max(...rows.map((r) => r.count), 1);
    const labelFont = '900 118px "Unbounded", sans-serif';
    const labelTop = this._top(labelFont, 118, L.labelBaseline);
    const leadTop = this._top('400 32px "Albert Sans", sans-serif', L.leadLine, L.labelBaseline + L.leadGap);
    const rowsHTML = rows
      .map(({ label, count }, i) => {
        const d = 1.9 + i * 0.18;
        const rowY = lay.rowsTop + i * L.rowH;
        // Baselines identiques au canvas : numéro/compte à rowY+8, libellé à rowY+10 (bloc de 40px qui commence à rowY-20)
        const nTop = 28 - Wrapped._baselineOffset('800 24px "Nunito Sans", sans-serif', 40);
        const lTop = 30 - Wrapped._baselineOffset(`600 ${lay.labelSize}px "Unbounded", sans-serif`, 40);
        const cTop = 28 - Wrapped._baselineOffset('600 24px "Nunito Sans", sans-serif', 40);
        return `<div class="wa-row wa-rise${i === 0 ? " wa-first" : ""}" style="top:${rowY - 20}px;--d:${d}s">
          <span class="wa-n" style="top:${nTop}px">${String(i + 1).padStart(2, "0")}</span><span class="wa-l" style="top:${lTop}px;font-size:${lay.labelSize}px">${escapeHtml(label)}</span>
          <div class="wa-track"><div class="wa-fill" style="--pct:${(count / maxCount) * 100}%;--bd:${d + 0.25}s"></div></div>
          <span class="wa-c" style="top:${cTop}px" data-n="${count}" data-d="${d + 0.25}">0</span></div>`;
      })
      .join("");
    return `
      <style>${this._shapeKeyframes()}</style>
      <div class="wa-glow wa-a"></div><div class="wa-glow wa-b"></div>
      ${Wrapped.DECOR.genreShapes.map((o, i) => this._shapeHTML(o, i)).join("")}
      <canvas class="wa-particles" width="810" height="1440"></canvas>
      ${this._perfHTML()}
      <div class="wa-eyebrow wa-rise" style="--d:.5s">Ton genre de l'année</div>
      <p class="wa-genre" style="--d:.9s;top:${labelTop}px">${this._linesHTML(vm.genre.label, labelFont, 960, 1)}</p>
      <p class="wa-lead wa-rise" style="--d:1.5s;top:${leadTop}px;white-space:nowrap">${lay.leadLines.map(escapeHtml).join("<br>")}</p>
      ${rowsHTML}
      <div class="wa-footer-line"></div>
      <div class="wa-brand wa-rise" style="--d:2.8s">Time To Binge</div>
      <div class="wa-tag wa-rise" style="--d:2.8s">🎟️ #TTBWrapped</div>`;
  },

  _genreStart(stage) {
    // Les compteurs montent en même temps que les barres ; pas de gerbe sur cette carte
    const els = [...stage.querySelectorAll(".wa-c")];
    const t0 = performance.now();
    let raf = 0;
    let dead = false;
    const tick = (now) => {
      if (dead) return;
      const t = (now - t0) / 1000;
      let alive = false;
      els.forEach((el) => {
        const k = Math.min(1, Math.max(0, (t - +el.dataset.d) / 1.3));
        el.textContent = Math.round(+el.dataset.n * (1 - Math.pow(1 - k, 3)));
        if (k < 1) alive = true;
      });
      if (alive) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    const stopParticles = this._particles(stage, {
      weights: [["cream", 0.38], ["sage", 0.62], ["warm", 0.8], ["mustard", 0.92], ["coral", 1]],
      warmFrom: "mustard",
    });
    return [
      stopParticles,
      () => {
        dead = true;
        cancelAnimationFrame(raf);
      },
    ];
  },

  // ---------- Carte 5 — Mois le plus intense (pellicules de fond, graphique fixe, scintillements) ----------
  _monthHTML(vm) {
    const L = Wrapped.LAYOUT.month;
    const lay = Wrapped._monthLayout(vm);
    const m = vm.month;
    const font = `900 ${lay.size}px "Unbounded", sans-serif`;
    const monthTop = this._top(font, lay.size, L.labelBaseline);
    const leadTop = this._top('400 32px "Albert Sans", sans-serif', L.leadLine, L.leadBaseline);
    const letters = [...m.label].map((ch, i) => `<span style="--d:${0.8 + i * 0.07}s">${escapeHtml(ch)}</span>`).join("");
    const reels = Wrapped.DECOR.monthReels
      .map(
        (r, i) =>
          `<div class="wa-reel" style="--w:${r.w}px;--h:${r.h}px;--x:${r.x}%;--y:${r.y}%;--rot:${r.rot}deg;--tilt:${r.tilt}deg;--depth:${r.depth}deg;--op:${r.op};--duration:${r.duration}s;--delay:${r.delay}s;--in:${r.in}s"><div class="wa-reel-inner"></div></div>`
      )
      .join("");
    const CH = L.chartH;
    const GAP = 12;
    const COLW = (960 - GAP * 11) / 12;
    const maxV = Math.max(...m.bars.map((b) => b.v), 1);
    const labTop = 34 + CH - Wrapped._baselineOffset('600 18px "Nunito Sans", sans-serif', 22);
    const cols = m.bars
      .map((b, i) => {
        const h = Math.max((b.v / maxV) * CH, 8);
        const d = 2.5 + i * 0.09 + (b.peak ? 0.5 : 0);
        let sparks = "";
        if (b.peak) {
          for (let k = 0; k < 16; k++) {
            const z = 9 + Math.random() * 13;
            sparks += `<b class="wa-sp" style="--z:${z.toFixed(0)}px;--l:${(4 + Math.random() * (COLW - 8 - z)).toFixed(0)}px;--t:${(4 + Math.random() * Math.max(h - 8 - z, 1)).toFixed(0)}px;--du:${(1.6 + Math.random() * 1.8).toFixed(1)}s;--dl:${(4.4 + Math.random() * 3).toFixed(1)}s"></b>`;
          }
        }
        return `<div class="wa-col${b.peak ? " wa-peak" : ""}" style="left:${i * (COLW + GAP)}px;--d:${d}s"><div class="wa-bar" style="height:${h}px"><i>${sparks}</i></div><div class="wa-lab" style="top:${labTop}px">${MONTH_ABBR[i]}</div></div>`;
      })
      .join("");
    return `
      <div class="wa-grain"></div>
      <div class="wa-film-world">${reels}</div>
      <canvas class="wa-particles" width="810" height="1440"></canvas>
      ${this._perfHTML()}
      <div class="wa-eyebrow wa-rise" style="--d:.5s">Ton mois le plus intense</div>
      <p class="wa-month" style="top:${monthTop}px;white-space:nowrap">${letters}</p>
      <p class="wa-lead wa-rise" style="--d:1.9s;top:${leadTop}px;white-space:nowrap">${lay.leadLines.map(escapeHtml).join("<br>")}</p>
      <div class="wa-chart" style="top:${lay.chartTop}px">
        ${[0.25, 0.5, 0.75, 1].map((f, i) => `<div class="wa-grid" style="top:${CH - f * CH}px;--d:${2.2 + i * 0.12}s"></div>`).join("")}
        <div class="wa-base"></div>
        ${cols}
      </div>
      <div class="wa-footer-line"></div>
      <div class="wa-brand wa-rise" style="--d:4.2s">Time To Binge</div>
      <div class="wa-tag wa-rise" style="--d:4.2s">🎟️ #TTBWrapped</div>`;
  },

  _monthStart(stage) {
    return [
      this._particles(stage, {
        weights: [["cream", 0.36], ["mustard", 0.66], ["warm", 0.86], ["coral", 0.94], ["sage", 1]],
        warmFrom: "mustard",
      }),
    ];
  },

  // ---------- Carte 6 — Rideau (rideaux de scène qu'on dépasse, mosaïque qui se retourne) ----------
  _finalHTML(vm) {
    const L = Wrapped.LAYOUT.final;
    const f = vm.final;
    const c = Wrapped._scratch();
    c.font = '800 56px "Unbounded", sans-serif';
    const lines = Wrapped._lines(c, f.headline, 960, 2);
    // le nombre d'affiches est superposé à un fantôme de sa valeur finale : la phrase ne bouge pas pendant le compte
    const headline = lines
      .map((line, i) =>
        i === 0 && f.count > 0
          ? escapeHtml(line).replace(/^(\d+)/, (n) => `<span class="wa-cnt"><span class="wa-ghost">${n}</span><span class="wa-num">0</span></span>`)
          : escapeHtml(line)
      )
      .join("<br>");
    const tints = ["--coral", "--mustard", "--sage"];
    const tiles = f.posters
      .map((url, i) => {
        const col = i % 4;
        const row = Math.floor(i / 4);
        return `<div class="wa-tile" data-i="${i}" style="left:${col * (L.tileW + L.gap)}px;top:${row * (L.tileH + L.gap)}px;--d:${(3.3 + (col + row) * 0.14 + (i % 3) * 0.04).toFixed(2)}s;--gd:${(-i * 1.7).toFixed(1)}s"><div class="wa-ph" style="--tint:var(${tints[i % 3]})"></div></div>`;
      })
      .join("");
    const closingTop = L.closingTop;
    return `
      <div class="wa-glow"></div>
      <canvas class="wa-particles" width="810" height="1440"></canvas>
      ${this._perfHTML()}
      <div class="wa-scene">
        <div class="wa-eyebrow wa-rise" style="--d:2.5s">Rideau</div>
        <p class="wa-headline wa-rise" style="--d:2.7s;top:${L.headlineTop}px;white-space:nowrap">${headline}</p>
        <div class="wa-mosaic" style="top:${L.mosaicTop}px">${tiles}</div>
        <p class="wa-closing wa-rise" style="--d:5.1s;top:${closingTop}px">Merci pour cette année ensemble</p>
        <img class="wa-logo" src="ttb-logo-ticket.png" alt="" style="top:${L.logoTop}px;width:${L.logoW}px;height:auto" />
        <div class="wa-footer-line"></div>
        <div class="wa-brand wa-rise" style="--d:5.6s">Time To Binge</div>
        <div class="wa-tag wa-rise" style="--d:5.6s">🎟️ #TTBWrapped</div>
      </div>
      <div class="wa-cw wa-l"><div class="wa-curtain wa-l"><div class="wa-drape"></div></div></div>
      <div class="wa-cw wa-r"><div class="wa-curtain wa-r"><div class="wa-drape"></div></div></div>`;
  },

  _finalStart(stage, vm) {
    // Affiches : posées via la propriété src ; le repli aux couleurs du thème reste dessous si l'image échoue
    stage.querySelectorAll(".wa-tile").forEach((tile) => {
      const url = vm.final.posters[+tile.dataset.i];
      if (!url) return;
      const img = new Image();
      img.alt = "";
      img.onerror = () => img.remove();
      img.src = url;
      tile.appendChild(img);
    });
    // Le nombre d'affiches monte pendant que les tuiles se retournent
    const num = stage.querySelector(".wa-num");
    let raf = 0;
    let dead = false;
    if (num) {
      const t0 = performance.now();
      const n = vm.final.count;
      const tick = (now) => {
        if (dead) return;
        const k = Math.min(1, Math.max(0, ((now - t0) / 1000 - 2.9) / 1.4));
        num.textContent = Math.round(n * (1 - Math.pow(1 - k, 3)));
        if (k < 1) raf = requestAnimationFrame(tick);
      };
      raf = requestAnimationFrame(tick);
    }
    // Pas de gerbe sur cette carte : elle est réservée à la couverture
    const stopParticles = this._particles(stage, {
      weights: [["cream", 0.38], ["coral", 0.66], ["warm", 0.84], ["mustard", 0.94], ["sage", 1]],
      warmFrom: "coral",
    });
    return [
      stopParticles,
      () => {
        dead = true;
        cancelAnimationFrame(raf);
      },
    ];
  },
};

// Test sur un appareil : ouvrir l'app avec ?wa=1 active les cartes animées (mémorisé), ?wa=0 les coupe.
// Lu une seule fois au chargement du script, avant que l'app ne réécrive l'URL.
(() => {
  try {
    const q = new URLSearchParams(location.search).get("wa");
    if (q === "1") localStorage.setItem(WrappedAnim._ON, "1");
    else if (q === "0") localStorage.removeItem(WrappedAnim._ON);
  } catch {
    // stockage indisponible : animations coupées
  }
})();
