'use strict';
/* Food Box – Video-Export: schneidet die Clips und Fotos eines Rezepts im Browser
   mit ffmpeg.wasm zu einem Hochformat-Video (9:16) zusammen und blendet die Kommentare ein.
   Läuft komplett auf dem Gerät; der Server bekommt nur das fertige Video, wenn man es hochlädt. */

// Der ffmpeg-Kern (~31 MB) kommt vom CDN und wird im Browser gecacht. Der kleine Wrapper liegt in vendor/ffmpeg/.
const FFMPEG_CORE = 'https://unpkg.com/@ffmpeg/core@0.12.10/dist/esm/';
const FFMPEG_CACHE = 'foodbox-ffmpeg-core';
const VX = { ff: null, loading: null, busy: false, result: null };

async function fetchWithProgress(url, onProgress) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Laden fehlgeschlagen (${res.status}): ${url}`);
  const total = +res.headers.get('content-length') || 0;
  if (!res.body || !onProgress) return new Uint8Array(await res.arrayBuffer());
  const reader = res.body.getReader(); const parts = []; let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value); got += value.length; onProgress(got, total);
  }
  const out = new Uint8Array(got); let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

/** Datei vom CDN holen – beim zweiten Mal aus dem Browser-Cache – und als Blob-URL zurückgeben. */
async function coreBlobURL(name, type, onProgress) {
  const url = FFMPEG_CORE + name;
  let cache = null;
  try { cache = await caches.open(FFMPEG_CACHE); } catch (e) { /* kein Cache (z. B. privates Fenster) */ }
  let buf;
  const hit = cache && await cache.match(url);
  if (hit) buf = await hit.arrayBuffer();
  else {
    buf = await fetchWithProgress(url, onProgress);
    if (cache) cache.put(url, new Response(buf, { headers: { 'Content-Type': type } })).catch(() => {});
  }
  return URL.createObjectURL(new Blob([buf], { type }));
}

async function loadFFmpeg(status) {
  if (VX.ff) return VX.ff;
  if (VX.loading) return VX.loading;
  VX.loading = (async () => {
    status('Lade ffmpeg …');
    const { FFmpeg } = await import('./vendor/ffmpeg/index.js');
    const ff = new FFmpeg();
    const mb = (n) => (n / 1048576).toFixed(1);
    const coreURL = await coreBlobURL('ffmpeg-core.js', 'text/javascript');
    const wasmURL = await coreBlobURL('ffmpeg-core.wasm', 'application/wasm',
      (got, total) => status(`Lade ffmpeg (einmalig) … ${mb(got)}${total ? ' / ' + mb(total) : ''} MB`));
    status('Starte ffmpeg …');
    await ff.load({ coreURL, wasmURL });
    VX.ff = ff;
    return ff;
  })();
  try { return await VX.loading; } finally { VX.loading = null; }
}
function killFFmpeg() {
  try { VX.ff && VX.ff.terminate(); } catch (e) { /* egal */ }
  VX.ff = null;
}

// ------------------------------------------------------------ Texteinblendung als transparentes PNG
function wrapLines(ctx, text, maxW) {
  const words = String(text).split(/\s+/).filter(Boolean); const lines = []; let line = '';
  for (const w of words) {
    const t = line ? line + ' ' + w : w;
    if (ctx.measureText(t).width > maxW && line) { lines.push(line); line = w; } else line = t;
  }
  if (line) lines.push(line);
  return lines;
}
function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}
/** Zeichnet Label (z. B. „Schritt 2“) und Kommentar. Gibt null zurück, wenn nichts einzublenden ist. */
function overlayCanvas(W, H, { label, caption, title, accent }) {
  if (!label && !caption && !title) return null;
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const ctx = c.getContext('2d');
  const sans = '"Avenir Next", "Segoe UI", system-ui, -apple-system, Helvetica, Arial, sans-serif';
  if (title) {
    // Titelkarte: dunkler Verlauf unten, großer Name, kleiner Untertitel
    const g = ctx.createLinearGradient(0, H * 0.45, 0, H); g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,.75)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    ctx.textAlign = 'center'; ctx.fillStyle = '#fff';
    ctx.font = `${Math.round(W * 0.042)}px ${sans}`;
    ctx.fillText('FOOD BOX', W / 2, H * 0.62);
    ctx.font = `${Math.round(W * 0.085)}px Georgia, "Times New Roman", serif`;
    const lines = wrapLines(ctx, title, W * 0.84); const lh = W * 0.1;
    lines.forEach((l, i) => ctx.fillText(l, W / 2, H * 0.62 + lh * (i + 1.1)));
    if (caption) {
      ctx.font = `${Math.round(W * 0.045)}px ${sans}`;
      wrapLines(ctx, caption, W * 0.84).forEach((l, i) => ctx.fillText(l, W / 2, H * 0.62 + lh * (lines.length + 1.4) + W * 0.06 * i));
    }
  } else {
    // Kommentar unten im Bild, aber über der Instagram-/TikTok-Leiste (unterste ~20 % frei)
    const fs = Math.round(W * 0.055), pad = Math.round(W * 0.035), maxW = W * 0.84;
    ctx.font = `600 ${fs}px ${sans}`;
    const lines = caption ? wrapLines(ctx, caption, maxW - 2 * pad).slice(0, 4) : [];
    const lh = fs * 1.25;
    const boxW = lines.length ? Math.min(maxW, Math.max(...lines.map((l) => ctx.measureText(l).width)) + 2 * pad) : 0;
    const boxH = lines.length ? lines.length * lh + 2 * pad - (lh - fs) : 0;
    const bottom = H * 0.78;
    const boxY = bottom - boxH;
    if (lines.length) {
      ctx.fillStyle = 'rgba(255,255,255,.93)'; roundRect(ctx, (W - boxW) / 2, boxY, boxW, boxH, pad * 0.8); ctx.fill();
      ctx.fillStyle = '#2b2a26'; ctx.textAlign = 'center'; ctx.textBaseline = 'top';
      lines.forEach((l, i) => ctx.fillText(l, W / 2, boxY + pad + i * lh));
    }
    if (label) {
      const ls = Math.round(W * 0.038); ctx.font = `700 ${ls}px ${sans}`;
      const lw = ctx.measureText(label).width + ls * 1.2, lhh = ls * 1.7;
      const ly = (lines.length ? boxY - lhh * 0.55 : bottom - lhh);
      ctx.fillStyle = accent || '#6f9a3b'; roundRect(ctx, (W - lw) / 2, ly, lw, lhh, lhh / 2); ctx.fill();
      ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(label, W / 2, ly + lhh / 2);
    }
  }
  return c;
}
async function overlayPNG(W, H, spec) {
  const c = overlayCanvas(W, H, spec);
  if (!c) return null;
  const blob = await new Promise((res) => c.toBlob(res, 'image/png'));
  return new Uint8Array(await blob.arrayBuffer());
}
/** Was über einem Abschnitt eingeblendet wird – gleich für Vorschau und Export. */
const overlaySpec = (it, opt, r) => it.key === 'title'
  ? { title: it.title, caption: it.caption }
  : { label: opt.labels ? it.label : '', caption: opt.captions ? it.caption : '', accent: r.accent };

// ------------------------------------------------------------ Bewegung für Standbilder
// p läuft von 0 bis 1 über die Dauer des Bildes. z = Zoom, fx/fy = Lage des Ausschnitts (0 = links/oben, 1 = rechts/unten).
// Dieselben Formeln gibt es als ffmpeg-Ausdruck (P = Fortschritt), damit Vorschau und Export gleich aussehen.
const ZOOM = 0.18;
const ANIMS = {
  none:     { label: 'Keine (Standbild)',         z: () => 1,                 fx: () => 0.5,     fy: () => 0.5,     ff: ['1', '0.5', '0.5'] },
  zoomin:   { label: 'Langsam heranzoomen',       z: (p) => 1 + ZOOM * p,     fx: () => 0.5,     fy: () => 0.5,     ff: [`1+${ZOOM}*P`, '0.5', '0.5'] },
  zoomout:  { label: 'Langsam herauszoomen',      z: (p) => 1 + ZOOM * (1 - p), fx: () => 0.5,   fy: () => 0.5,     ff: [`1+${ZOOM}*(1-P)`, '0.5', '0.5'] },
  right:    { label: 'Schwenk nach rechts',       z: () => 1 + ZOOM,          fx: (p) => p,      fy: () => 0.5,     ff: [`${1 + ZOOM}`, 'P', '0.5'] },
  left:     { label: 'Schwenk nach links',        z: () => 1 + ZOOM,          fx: (p) => 1 - p,  fy: () => 0.5,     ff: [`${1 + ZOOM}`, '(1-P)', '0.5'] },
  down:     { label: 'Schwenk nach unten',        z: () => 1 + ZOOM,          fx: () => 0.5,     fy: (p) => p,      ff: [`${1 + ZOOM}`, '0.5', 'P'] },
  up:       { label: 'Schwenk nach oben',         z: () => 1 + ZOOM,          fx: () => 0.5,     fy: (p) => 1 - p,  ff: [`${1 + ZOOM}`, '0.5', '(1-P)'] },
  zoomdiag: { label: 'Heranzoomen nach rechts unten', z: (p) => 1 + ZOOM * p, fx: (p) => 0.5 + 0.5 * p, fy: (p) => 0.5 + 0.5 * p,
    ff: [`1+${ZOOM}*P`, '(0.5+0.5*P)', '(0.5+0.5*P)'] },
  pulse:    { label: 'Sanft pulsieren',           z: (p) => 1 + ZOOM / 2 * (1 - Math.cos(2 * Math.PI * p)) / 2, fx: () => 0.5, fy: () => 0.5,
    ff: [`1+${ZOOM / 2}*(1-cos(2*PI*P))/2`, '0.5', '0.5'] },
};
const ANIM_OPTIONS = Object.entries(ANIMS).map(([k, a]) => [k, a.label]);

/** Bild/Video so in W×H einpassen wie im Export: füllen (beschneiden) oder ganz zeigen (Balken). */
function drawFit(ctx, src, sw, sh, W, H, fit) {
  const s = fit === 'contain' ? Math.min(W / sw, H / sh) : Math.max(W / sw, H / sh);
  const dw = sw * s, dh = sh * s;
  ctx.drawImage(src, (W - dw) / 2, (H - dh) / 2, dw, dh);
}

/** Länge eines Abschnitts im fertigen Video: eingestellte Sekunden, bei Clips höchstens bis zum gemerkten Ende. */
function itemDur(it) {
  const d = Math.max(0.5, +it.dur || 3);
  if (it.m.kind !== 'video') return d;
  const { a, b } = trimOf(it.m);
  return Math.max(0.5, Math.min(d, b - a));
}

const trimNote = (m) => {
  const { a, b } = trimOf(m);
  return a || isFinite(b) ? ` · beschnitten ${fmtSec(a)} – ${isFinite(b) ? fmtSec(b) : 'Schluss'}` : '';
};

// ------------------------------------------------------------ Schnelle Vorschau (Canvas, ohne ffmpeg)
/** Spielt die ausgewählten Clips und Fotos direkt im Browser ab: gleiche Reihenfolge, Längen, Bewegung und Texte wie im Export. */
function previewPlayer(getChosen, opt, r) {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const CW = Math.round(360 * dpr), CH = Math.round(640 * dpr);
  const cv = h('canvas', { class: 'vx-canvas', width: CW, height: CH });
  const ctx = cv.getContext('2d');
  let list = [], cur = 0, playing = false, raf = 0, imgStart = 0, imgElapsed = 0;
  const imgs = new Map(), prefit = new Map(), vids = new Map(), overlays = new Map();

  const durOf = itemDur;
  const total = () => list.reduce((s, it) => s + durOf(it), 0);
  const loadImg = (url) => {
    if (!imgs.has(url)) {
      const im = new Image();
      im.onload = () => { if (!playing) draw(); };
      im.src = url; imgs.set(url, im);
    }
    return imgs.get(url);
  };
  const videoEl = (url) => {
    let v = vids.get(url);
    if (!v) {
      v = document.createElement('video');
      v.muted = true; v.playsInline = true; v.preload = 'auto'; v.setAttribute('playsinline', '');
      v.addEventListener('loadeddata', () => { if (!playing) draw(); });
      v.addEventListener('seeked', () => { if (!playing) draw(); });
      v.src = url; vids.set(url, v);
    }
    return v;
  };
  // Nur aktuellen und nächsten Clip im Speicher halten
  const prune = () => {
    const keep = new Set([list[cur], list[cur + 1]].filter(Boolean).map((it) => it.m.url));
    for (const [url, v] of vids) if (!keep.has(url)) { v.pause(); v.removeAttribute('src'); v.load(); vids.delete(url); }
  };
  const preloadNext = () => {
    const nx = list[cur + 1];
    if (nx) nx.m.kind === 'video' ? videoEl(nx.m.url) : loadImg(nx.m.url);
  };
  // Foto einmal passend (füllen/ganz zeigen) in 9:16 vorzeichnen, dann daraus den bewegten Ausschnitt nehmen
  const fitted = (im) => {
    const key = im.src + '|' + opt.fit;
    if (!prefit.has(key)) {
      const c = document.createElement('canvas'); c.width = CW * 1.5; c.height = CH * 1.5;
      const g = c.getContext('2d'); g.fillStyle = '#000'; g.fillRect(0, 0, c.width, c.height);
      drawFit(g, im, im.naturalWidth, im.naturalHeight, c.width, c.height, opt.fit);
      prefit.set(key, c);
    }
    return prefit.get(key);
  };
  const overlayFor = (it) => {
    const spec = overlaySpec(it, opt, r); const key = JSON.stringify(spec);
    if (!overlays.has(key)) { if (overlays.size > 40) overlays.clear(); overlays.set(key, overlayCanvas(CW, CH, spec)); }
    return overlays.get(key);
  };
  const elapsedNow = () => {
    const it = list[cur];
    if (!it) return 0;
    if (it.m.kind === 'video') return Math.max(0, (vids.get(it.m.url)?.currentTime || 0) - trimOf(it.m).a);
    return playing ? (performance.now() - imgStart) / 1000 : imgElapsed;
  };

  function startSeg(i, off = 0) {
    vids.forEach((v) => v.pause());
    cur = i;
    const it = list[cur];
    if (!it) return;
    if (it.m.kind === 'video') {
      const v = videoEl(it.m.url);
      const at = trimOf(it.m).a + off; // ab dem gemerkten Anfang
      if (v.readyState >= 1) v.currentTime = at;
      else v.addEventListener('loadedmetadata', () => { if (list[cur] === it) v.currentTime = at; }, { once: true });
      if (playing) v.play().catch(() => {});
    } else {
      loadImg(it.m.url); imgElapsed = off; imgStart = performance.now() - off * 1000;
    }
    preloadNext(); prune();
  }

  function draw() {
    const it = list[cur];
    ctx.fillStyle = '#000'; ctx.fillRect(0, 0, CW, CH);
    if (!it) { label.textContent = 'Nichts ausgewählt'; return; }
    let t = elapsedNow(); let ready = true;
    if (it.m.kind === 'video') {
      const v = vids.get(it.m.url);
      if (v && v.readyState >= 2) drawFit(ctx, v, v.videoWidth, v.videoHeight, CW, CH, opt.fit); else ready = false;
    } else {
      const im = imgs.get(it.m.url);
      if (im && im.complete && im.naturalWidth) {
        const a = ANIMS[it.anim] || ANIMS.none, p = Math.min(1, t / durOf(it));
        const src = fitted(im), k = src.width / CW, z = a.z(p);
        const sw = CW / z, sh = CH / z;
        ctx.drawImage(src, (CW - sw) * a.fx(p) * k, (CH - sh) * a.fy(p) * k, sw * k, sh * k, 0, 0, CW, CH);
      } else ready = false;
    }
    if (!ready) {
      ctx.fillStyle = '#bbb'; ctx.font = `${Math.round(CW * 0.045)}px system-ui, sans-serif`; ctx.textAlign = 'center';
      ctx.fillText('lädt …', CW / 2, CH / 2);
      if (it.m.kind !== 'video' && playing) imgStart = performance.now() - imgElapsed * 1000; // Zeit anhalten, bis das Bild da ist
    } else if (it.m.kind !== 'video') imgElapsed = t;
    const ov = overlayFor(it);
    if (ov) ctx.drawImage(ov, 0, 0);
    const before = list.slice(0, cur).reduce((s, x) => s + durOf(x), 0);
    const T = total();
    bar.style.width = `${T ? Math.min(100, 100 * (before + Math.min(t, durOf(it))) / T) : 0}%`;
    label.textContent = `${cur + 1}/${list.length} · ${it.group} · ${fmt(before + Math.min(t, durOf(it)))} / ${fmt(T)}`;
  }
  const fmt = (sec) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;

  function loop() {
    if (!playing) return;
    if (!cv.isConnected) { pause(); return; }
    const it = list[cur];
    if (!it) { pause(); return; }
    const t = elapsedNow();
    const v = it.m.kind === 'video' ? vids.get(it.m.url) : null;
    if (t >= durOf(it) - 0.02 || (v && v.ended)) {
      if (cur + 1 < list.length) startSeg(cur + 1);
      else { pause(); draw(); return; }
    }
    draw();
    raf = requestAnimationFrame(loop);
  }
  function play() {
    if (!list.length) return;
    if (cur >= list.length - 1 && elapsedNow() >= durOf(list[cur]) - 0.05) startSeg(0); // am Ende: von vorn
    playing = true; playBtn.textContent = '⏸'; playBtn.setAttribute('aria-label', 'Vorschau anhalten');
    const it = list[cur];
    if (it.m.kind === 'video') vids.get(it.m.url)?.play().catch(() => {});
    else imgStart = performance.now() - imgElapsed * 1000;
    cancelAnimationFrame(raf); raf = requestAnimationFrame(loop);
  }
  function pause() {
    playing = false; cancelAnimationFrame(raf);
    vids.forEach((v) => v.pause());
    playBtn.textContent = '▶'; playBtn.setAttribute('aria-label', 'Vorschau abspielen');
  }
  function seekTo(T) {
    let acc = 0;
    for (let i = 0; i < list.length; i++) {
      const d = durOf(list[i]);
      if (T < acc + d || i === list.length - 1) { startSeg(i, Math.max(0, Math.min(d - 0.05, T - acc))); break; }
      acc += d;
    }
    if (!playing) draw();
  }

  const playBtn = h('button', { type: 'button', class: 'btn primary', 'aria-label': 'Vorschau abspielen', onclick: () => (playing ? pause() : play()) }, '▶');
  const bar = h('i', { style: { width: '0%' } });
  const track = h('div', { class: 'progress vx-track', title: 'Springen', onclick: (e) => {
    const rc = track.getBoundingClientRect(); seekTo(total() * (e.clientX - rc.left) / rc.width);
  } }, bar);
  const label = h('span', { class: 'small muted' });
  const el = h('div', { class: 'vx-player' }, h('div', { class: 'vx-screen', onclick: () => (playing ? pause() : play()) }, cv),
    h('div', { class: 'vx-ctrl' },
      playBtn,
      h('button', { type: 'button', class: 'btn', 'aria-label': 'Von vorn', onclick: () => { startSeg(0); if (!playing) draw(); } }, '⟲'),
      h('div', { class: 'vx-time' }, track, label)));

  return {
    el,
    pause,
    /** Auswahl/Einstellungen haben sich geändert: neu einlesen, Position möglichst halten. */
    refresh() {
      const key = list[cur]?.key, t = elapsedNow();
      list = getChosen();
      prefit.clear();
      const i = list.findIndex((x) => x.key === key);
      if (i >= 0) { if (i !== cur || !(list[i].m.kind === 'video' ? vids.has(list[i].m.url) : true)) startSeg(i, Math.min(t, durOf(list[i]) - 0.05)); else { cur = i; preloadNext(); } }
      else startSeg(Math.min(cur, Math.max(0, list.length - 1)));
      if (!playing) draw();
    },
    playFrom(key) {
      list = getChosen();
      const i = list.findIndex((x) => x.key === key);
      startSeg(Math.max(0, i)); play();
      el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    },
  };
}

// ------------------------------------------------------------ Seite
async function viewVideo(id) {
  if (!isAnleger()) { location.hash = id ? `#/r/${id}` : '#/'; return; }
  const { recipes } = await api('recipes');
  if (!id) {
    const withClips = recipes.filter((r) => r.videos);
    mount(h('h1', {}, '🎬 Video-Export'),
      h('p', { class: 'muted' }, 'Schneidet die Clips und Fotos eines Rezepts zu einem Video im Hochformat (9:16) zusammen – mit eingeblendeten Kommentaren. Läuft direkt im Browser. Rezept wählen:'),
      h('div', { class: 'card' }, (withClips.length ? withClips : recipes).map((r) => h('a', { class: 'vx-pick', href: `#/video/${r.id}` },
        h('b', {}, r.title), h('span', { class: 'muted small' }, r.videos ? ` · ${r.videos} Clips` : ' · noch keine Clips'))),
      withClips.length && withClips.length < recipes.length ? h('p', { class: 'muted small' }, `${recipes.length - withClips.length} Rezept(e) ohne Clips ausgeblendet.`) : null));
    return;
  }
  const { recipe: r } = await api('recipe', { params: { id } });
  S.curTitle = r.title;

  // Kandidaten in Reel-Reihenfolge: Szenen bis Küche → Schritte → Ergebnis → fertiges Gericht
  const items = [];
  const cover = coverOf(r);
  if (cover) items.push({ key: 'title', m: cover, label: '', caption: r.subtitle || '', title: r.title, group: 'Titel', on: true });
  const scene = (sc) => mediaOf(r, 'szene:' + sc.key).forEach((m) => items.push({ key: 'm' + m.id, m, group: 'Reel: ' + sc.title, label: '', caption: m.caption || '', on: m.kind === 'video' }));
  SCENES.filter((s) => s.key !== 'finale').forEach(scene);
  r.steps.forEach((st, i) => {
    const list = mediaOf(r, 'step', st.id);
    const hasClip = list.some((m) => m.kind === 'video');
    list.forEach((m) => items.push({ key: 'm' + m.id, m, group: `Schritt ${i + 1}`, label: `Schritt ${i + 1}`, caption: m.caption || '',
      on: m.kind === 'video' || !hasClip }));
  });
  SCENES.filter((s) => s.key === 'finale').forEach(scene);
  mediaOf(r, 'cover').filter((m) => m.kind === 'image' && m !== cover).forEach((m) => items.push({ key: 'm' + m.id, m, group: 'Fertiges Gericht', label: '', caption: m.caption || '', on: false }));
  mediaOf(r, 'extra').forEach((m) => items.push({ key: 'm' + m.id, m, group: 'Sonstiges', label: '', caption: m.caption || '', on: false }));
  const opt = { res: '720', fit: 'cover', captions: true, labels: true, anim: 'zoomin' };
  // Beschnittene Clips: anfangs ganz (bis 60 Sek.), sonst 5 Sek.
  const clipLen = (m) => { const { a, b } = trimOf(m); return isFinite(b) ? Math.min(60, Math.round((b - a) * 10) / 10) : 5; };
  items.forEach((it) => { it.dur = it.m.kind === 'video' ? clipLen(it.m) : 3; if (it.m.kind !== 'video') it.anim = it.key === 'title' ? 'zoomout' : opt.anim; });
  const sel = (key, choices, after) => h('select', { onchange: (e) => { opt[key] = e.target.value; if (after) after(); preview.refresh(); } },
    choices.map(([v, t]) => h('option', { value: v, selected: opt[key] === v }, t)));
  const chk = (key, text) => h('label', { class: 'vx-chk' }, h('input', { type: 'checkbox', checked: opt[key], onchange: (e) => { opt[key] = e.target.checked; preview.refresh(); } }), text);

  const listEl = h('div', { class: 'vx-list' });
  const summary = h('span', { class: 'muted small' });
  const updSummary = () => {
    const on = items.filter((i) => i.on);
    summary.textContent = `${on.length} von ${items.length} ausgewählt · max. ${Math.round(on.reduce((s, i) => s + itemDur(i), 0) * 10) / 10} Sek.`;
  };
  const drawList = () => {
    listEl.replaceChildren(...items.map((it, n) => h('div', { class: 'vx-item' + (it.on ? '' : ' off') },
      h('input', { type: 'checkbox', checked: it.on, 'aria-label': 'Ins Video übernehmen', onchange: (e) => { it.on = e.target.checked; drawList(); } }),
      h('button', { type: 'button', class: 'vx-thumb', title: 'In der Vorschau ansehen', onclick: () => { if (!it.on) { it.on = true; drawList(); } preview.playFrom(it.key); } }, it.m.kind === 'video'
        ? [h('video', { src: thumbSrc(it.m), muted: true, preload: 'metadata', playsinline: true, onerror: retryMedia }), h('span', { class: 'play' }, '▶')]
        : h('img', { src: it.m.url, loading: 'lazy', alt: '', onerror: retryMedia })),
      h('div', { class: 'vx-body' },
        h('div', { class: 'small' }, h('b', {}, it.group), it.key === 'title' ? ' · Titelbild mit Rezeptname' : (it.m.kind === 'video' ? ' · Clip' + trimNote(it.m) : ' · Foto')),
        h('input', { value: it.caption, maxlength: 120, placeholder: it.key === 'title' ? 'Untertitel (optional)' : 'Text zum Einblenden (leer = keiner)',
          oninput: (e) => { it.caption = e.target.value; preview.refresh(); } }),
        h('div', { class: 'row vx-opts' },
          h('label', { class: 'small muted' }, it.m.kind === 'video' ? 'max. Sek. ' : 'Sek. ',
            h('input', { type: 'number', min: 1, max: 60, step: 0.5, value: it.dur, class: 'vx-dur',
              oninput: (e) => { it.dur = e.target.value; updSummary(); preview.refresh(); } })),
          it.m.kind !== 'video' && h('label', { class: 'small muted' }, 'Bewegung ',
            h('select', { class: 'vx-anim', onchange: (e) => { it.anim = e.target.value; preview.playFrom(it.key); } },
              ANIM_OPTIONS.map(([v, t]) => h('option', { value: v, selected: it.anim === v }, t)))))),
      h('div', { class: 'vx-move' },
        h('button', { class: 'btn small', type: 'button', disabled: n === 0, 'aria-label': 'Nach oben', onclick: () => { [items[n - 1], items[n]] = [items[n], items[n - 1]]; drawList(); } }, '↑'),
        h('button', { class: 'btn small', type: 'button', disabled: n === items.length - 1, 'aria-label': 'Nach unten', onclick: () => { [items[n + 1], items[n]] = [items[n], items[n + 1]]; drawList(); } }, '↓')))));
    updSummary();
    preview.refresh();
  };
  const preview = previewPlayer(() => items.filter((i) => i.on), opt, r);
  drawList();

  const status = h('div', { class: 'small' });
  const bar = h('i', { style: { width: '0%' } });
  const logEl = h('pre', { class: 'vx-log' });
  const resultEl = h('div');
  const startBtn = h('button', { class: 'btn primary big', type: 'button' }, '🎬 Video erstellen');
  const stopBtn = h('button', { class: 'btn danger', type: 'button', hidden: true }, 'Abbrechen');
  const setStatus = (t) => { status.textContent = t; };
  const setBar = (f) => { bar.style.width = `${Math.round(Math.max(0, Math.min(1, f)) * 100)}%`; };
  let cancelled = false;

  stopBtn.onclick = () => { cancelled = true; killFFmpeg(); setStatus('Abgebrochen.'); };
  startBtn.onclick = async () => {
    const chosen = items.filter((i) => i.on);
    if (!chosen.length) { toast('Bitte mindestens einen Clip oder ein Foto auswählen.', true); return; }
    cancelled = false; VX.busy = true; startBtn.disabled = true; stopBtn.hidden = false;
    resultEl.replaceChildren(); logEl.textContent = ''; setBar(0);
    preview.pause();
    leaveGuard = () => !VX.busy || confirm('Der Export läuft noch. Wirklich abbrechen?');
    await keepAwake();
    const t0 = Date.now();
    try {
      const blob = await renderVideo(chosen, opt, r, { setStatus, setBar, log: (l) => { logEl.textContent = (logEl.textContent + l + '\n').slice(-6000); logEl.scrollTop = logEl.scrollHeight; }, cancelled: () => cancelled });
      showResult(blob, Math.round((Date.now() - t0) / 1000));
    } catch (e) {
      if (!cancelled) { setStatus('Fehler: ' + (e.message || e)); toast('Export fehlgeschlagen', true); }
      killFFmpeg(); // nach Fehler frisch starten, Speicher freigeben
    } finally {
      VX.busy = false; startBtn.disabled = false; stopBtn.hidden = true; releaseWakeLock();
    }
  };

  function showResult(blob, secs) {
    if (VX.result) URL.revokeObjectURL(VX.result);
    const url = VX.result = URL.createObjectURL(blob);
    const name = `${r.title.replace(/[^\wäöüÄÖÜß-]+/g, '-').replace(/^-+|-+$/g, '') || 'foodbox'}-reel.mp4`;
    setStatus(`Fertig in ${secs} Sek. · ${(blob.size / 1048576).toFixed(1)} MB`); setBar(1);
    resultEl.replaceChildren(h('div', { class: 'card vx-result' },
      h('video', { src: url, controls: true, playsinline: true, class: 'vx-preview' }),
      h('div', { class: 'row', style: { marginTop: '10px' } },
        h('a', { class: 'btn primary', href: url, download: name }, '⬇ Herunterladen'),
        h('button', { class: 'btn', type: 'button', onclick: (e) => {
          e.target.disabled = true;
          queueUpload([new File([blob], name, { type: 'video/mp4' })], { recipe_id: id, slot: 'extra' }, () => {});
          toast('Wird hochgeladen – landet beim Rezept unter „Sonstiges“.');
        } }, '⬆ Zum Rezept hochladen')),
      h('p', { class: 'muted small' }, 'Tipp: Musik am besten erst in Instagram/TikTok darunterlegen – das Video ist stumm.')));
    resultEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  mount(
    h('a', { href: `#/r/${id}`, class: 'muted small' }, '← ', r.title),
    h('h1', {}, '🎬 Video-Export'),
    h('select', { class: 'vx-recipe', onchange: (e) => { location.hash = `#/video/${e.target.value}`; } },
      recipes.map((x) => h('option', { value: x.id, selected: x.id === id }, x.title + (x.videos ? ` (${x.videos} Clips)` : '')))),
    h('div', { class: 'hint' }, 'Alles passiert hier im Browser mit ffmpeg.wasm. Beim ersten Mal werden ca. 31 MB geladen (danach aus dem Cache). Am Computer geht es deutlich schneller als am Handy; große Clips brauchen viel Arbeitsspeicher. Der Ton wird entfernt.'),
    h('div', { class: 'card' }, h('h2', {}, 'Einstellungen'),
      h('div', { class: 'grid2' },
        h('label', {}, 'Größe', sel('res', [['720', '720 × 1280 (schneller)'], ['1080', '1080 × 1920 (Full HD, langsam)']])),
        h('label', {}, 'Querformat-Clips', sel('fit', [['cover', 'Bild füllen (Ränder abschneiden)'], ['contain', 'Ganz zeigen (schwarze Balken)']]))),
      h('label', {}, 'Bewegung für alle Fotos', sel('anim', ANIM_OPTIONS, () => {
        items.forEach((it) => { if (it.m.kind !== 'video' && it.key !== 'title') it.anim = opt.anim; }); drawList();
      })),
      h('div', { class: 'row' }, chk('captions', 'Kommentare einblenden'), chk('labels', '„Schritt N“ einblenden'))),
    items.length ? h('div', { class: 'card' }, h('h2', {}, 'Schnelle Vorschau'),
      h('p', { class: 'muted small' }, 'Spielt die Auswahl direkt im Browser ab – ohne Rechnen, in etwa so, wie das Video wird. Vorschaubild in der Liste antippen, um dorthin zu springen.'),
      preview.el) : null,
    h('div', { class: 'card' }, h('div', { class: 'row' }, h('h2', {}, 'Clips & Fotos'), h('div', { class: 'spacer' }), summary),
      h('p', { class: 'muted small' }, 'Haken = kommt ins Video. Reihenfolge mit ↑ ↓. Der Text wird unten eingeblendet; Änderungen hier gelten nur für dieses Video. Fotos können sich bewegen (Zoom oder Schwenk).'),
      items.length ? listEl : h('div', { class: 'notice info' }, 'Zu diesem Rezept gibt es noch keine Fotos oder Clips. Erst in der Shotliste oder im Kochmodus aufnehmen.')),
    h('div', { class: 'card' },
      h('div', { class: 'row' }, startBtn, stopBtn),
      h('div', { class: 'progress', style: { margin: '12px 0 6px' } }, bar), status,
      h('details', { class: 'small' }, h('summary', { class: 'muted' }, 'ffmpeg-Protokoll'), logEl)),
    resultEl);
}

/** Jeder Abschnitt wird einzeln auf gleiches Format gebracht, dann ohne Neukodieren aneinandergehängt. */
async function renderVideo(chosen, opt, r, ui) {
  const W = opt.res === '1080' ? 1080 : 720, H = W === 1080 ? 1920 : 1280;
  const ff = await loadFFmpeg(ui.setStatus);
  let segDur = 1, segBase = 0;
  const n = chosen.length, share = 0.95 / n;
  const onLog = ({ message }) => {
    ui.log(message);
    const t = /time=(\d+):(\d+):([\d.]+)/.exec(message);
    if (t) ui.setBar(segBase + share * Math.min(1, (+t[1] * 3600 + +t[2] * 60 + +t[3]) / segDur));
  };
  ff.on('log', onLog);
  const fit = (w, h) => opt.fit === 'contain'
    ? `scale=${w}:${h}:force_original_aspect_ratio=decrease,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2:color=black`
    : `scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h}`;
  const segs = [];
  const tryDel = async (f) => { try { await ff.deleteFile(f); } catch (e) { /* gab es nicht */ } };
  try {
    for (let i = 0; i < n; i++) {
      if (ui.cancelled()) throw new Error('Abgebrochen');
      const it = chosen[i];
      segBase = share * i; segDur = itemDur(it);
      ui.setStatus(`${i + 1}/${n}: ${it.group} – lade …`); ui.setBar(segBase);
      const ext = (it.m.url.match(/\.(\w+)(?:[?#]|$)/) || [, it.m.kind === 'video' ? 'mp4' : 'jpg'])[1].toLowerCase();
      const inName = `in${i}.${ext}`, capName = `cap${i}.png`, seg = `seg${i}.mp4`;
      await ff.writeFile(inName, await fetchWithProgress(it.m.url));
      const png = await overlayPNG(W, H, overlaySpec(it, opt, r));
      if (png) await ff.writeFile(capName, png);
      ui.setStatus(`${i + 1}/${n}: ${it.group} – rechne …`);
      const anim = it.m.kind === 'video' ? null : ANIMS[it.anim] || ANIMS.none;
      let input, base;
      if (!anim || anim === ANIMS.none) {
        // Clips ab dem gemerkten Anfang (-ss vor -i: schnell, beim Neukodieren trotzdem bildgenau)
        const a = it.m.kind === 'video' ? trimOf(it.m).a : 0;
        input = it.m.kind === 'video' ? [...(a ? ['-ss', String(a)] : []), '-i', inName] : ['-loop', '1', '-framerate', '30', '-i', inName];
        base = `[0:v]${fit(W, H)},fps=30,setsar=1[b];`;
      } else {
        // Ken-Burns: Bild doppelt so groß einpassen (weniger Ruckeln), dann pro Bild Ausschnitt wählen
        const N = Math.max(2, Math.round(segDur * 30));
        const P = `(on/${N - 1})`;
        const [z, fx, fy] = anim.ff.map((e) => e.replace(/\bP\b/g, P));
        input = ['-i', inName];
        base = `[0:v]${fit(2 * W, 2 * H)},setsar=1,zoompan=z='${z}':x='(iw-iw/zoom)*${fx}':y='(ih-ih/zoom)*${fy}':d=${N}:s=${W}x${H}:fps=30[b];`;
      }
      const filter = base + (png ? `[b][1:v]overlay=0:0,format=yuv420p[v]` : `[b]format=yuv420p[v]`);
      const code = await ff.exec([...input, ...(png ? ['-i', capName] : []),
        '-filter_complex', filter, '-map', '[v]', '-t', String(segDur), '-an',
        '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '23', '-r', '30', '-video_track_timescale', '30000', seg]);
      await tryDel(inName); await tryDel(capName);
      if (ui.cancelled()) throw new Error('Abgebrochen');
      if (code !== 0) throw new Error(`${it.group}: ffmpeg meldet Fehler ${code} (siehe Protokoll)`);
      segs.push(seg);
    }
    ui.setStatus('Füge zusammen …'); ui.setBar(0.96);
    await ff.writeFile('list.txt', new TextEncoder().encode(segs.map((s) => `file '${s}'`).join('\n')));
    const code = await ff.exec(['-f', 'concat', '-safe', '0', '-i', 'list.txt', '-c', 'copy', '-movflags', '+faststart', 'out.mp4']);
    if (code !== 0) throw new Error(`Zusammenfügen fehlgeschlagen (${code})`);
    const data = await ff.readFile('out.mp4');
    await tryDel('out.mp4'); await tryDel('list.txt');
    return new Blob([data], { type: 'video/mp4' });
  } finally {
    if (VX.ff === ff) { ff.off('log', onLog); for (const s of segs) await tryDel(s); }
  }
}
