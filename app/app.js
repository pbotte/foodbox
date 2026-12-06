'use strict';
/* Food Box – PWA zum Anlegen, Kochen, Bebildern und Kommentieren von Rezepten. */

// ============================================================ Grundlagen
const S = { me: null, csrf: '', chunk: 1024 * 1024, maxMb: 500, products: null, timers: [], uploads: [] };
const $app = document.getElementById('app');
const mount = (...kids) => $app.replaceChildren(...kids.flat(Infinity).filter((k) => k != null && k !== false && k !== ''));
const GROUPS = ['Homeoffice', 'Familie (3–5)', 'Kollegenessen'];
const GROUP_HINTS = {
  'Homeoffice': 'z. B. Rest einfrieren, Sauce vorkochen …',
  'Familie (3–5)': 'z. B. Kinder belegen selbst, mild würzen …',
  'Kollegenessen': 'z. B. wenige Töpfe, zu Hause vorbereiten …',
};
const STYLES = ['Mediterran', 'Asiatisch', 'Italienisch', 'Orientalisch', 'Hausmacher', 'Vegetarisch', 'Vegan'];
const COOK_LABELS = ['Backen', 'Kochen', 'Braten', 'in der Pfanne', 'Garen'];
// Reel-Ablauf: Hektik → Laden → Tüte → Küche
const SCENES = [
  { key: 'uhr', title: 'Eile', hint: 'Schnelle Schritte, Blick auf die Armbanduhr. 2–3 Sek., gerne nah an Füßen und Handgelenk.' },
  { key: 'tuer', title: 'Ankommen', hint: 'Eintritt durch die Ladentür. Von innen filmen, Tür geht auf.' },
  { key: 'schwenk', title: 'Laden-Schwenk', hint: 'Langsamer Schwenk von links nach rechts durch den Laden. Handy ruhig halten, 4–5 Sek.' },
  { key: 'tisch', title: 'Der Tisch', hint: 'Blick fällt auf den Tisch vorne rechts mit den gepackten Tüten.' },
  { key: 'tuete', title: 'Blick in die Tüte', hint: 'Tüte öffnen, Zutaten zeigen; Rezeptzettel mit Bild vorne sichtbar.' },
  { key: 'kueche', title: 'In der Küche', hint: 'Tüte auf die Arbeitsfläche, Blick aufs Rezept – und los geht’s.' },
  { key: 'finale', title: 'Ergebnis', hint: 'Fertiger Teller, erster Bissen, Lächeln. 3–4 Sek.' },
];
const QUICK_COMMENTS = ['1 Min. länger garen', 'Kürzer garen', 'Mehr würzen', 'Weniger Salz', 'Menge passt nicht', 'Schritt unklar'];

function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  let value;
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'value') value = v;
    else if (k === 'style' && typeof v === 'object') {
      for (const [sk, sv] of Object.entries(v)) {
        if (sk.startsWith('--')) { if (sv) el.style.setProperty(sk, sv); } else el.style[sk] = sv;
      }
    }
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'checked' || k === 'disabled' || k === 'hidden' || k === 'selected') el[k] = !!v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat(Infinity)) {
    if (kid == null || kid === false) continue;
    el.append(kid instanceof Node ? kid : String(kid));
  }
  if (value !== undefined) el.value = value;
  return el;
}
// Textfeld mit Knopfleiste für **fett**, *kursiv*, Aufzählung und Nummerierung (siehe text.js)
const fmtField = (ta) => h('div', { class: 'fmtfield' }, FbText.toolbar(ta), ta);
// Label explizit ans Textfeld binden – sonst „klickt“ der Text den ersten Knopf der Leiste
const fmtLabel = (text, ta) => { ta.id = ta.id || 'fmt' + (fmtLabel.n = (fmtLabel.n || 0) + 1); return h('label', { for: ta.id }, text, fmtField(ta)); };
const fmtHint = () => h('div', { class: 'muted small' }, 'Formatieren: **fett**, *kursiv*, Zeile mit „- “ = Aufzählung, „1. “ = Nummerierung, Leerzeile = neuer Absatz.');
const euro = (n) => n == null ? '' : n.toFixed(2).replace('.', ',') + ' €';
const num = (v) => { if (v == null || v === '') return null; const n = parseFloat(String(v).replace(',', '.')); return isNaN(n) ? null : n; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const isAnleger = () => !!S.me && S.me.role === 'anleger';
const guestName = () => localStorage.getItem('foodbox-name') || S.guestName || '';
const fmtDate = (s) => { const d = new Date(s.replace(' ', 'T')); return isNaN(d) ? s : d.toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }); };

function toast(msg, err = false) {
  const t = document.getElementById('toast');
  t.textContent = msg; t.className = 'toast' + (err ? ' err' : ''); t.hidden = false;
  clearTimeout(toast.t); toast.t = setTimeout(() => { t.hidden = true; }, err ? 5000 : 2600);
}

async function api(action, { body, form, params } = {}) {
  const qs = new URLSearchParams({ action, ...(params || {}) });
  const opt = { credentials: 'same-origin', headers: {} };
  if (body || form) {
    opt.method = 'POST';
    opt.headers['X-CSRF'] = S.csrf;
    if (form) opt.body = form;
    else { opt.headers['Content-Type'] = 'application/json'; opt.body = JSON.stringify(body); }
  }
  let res;
  try { res = await fetch('api.php?' + qs, opt); } catch (e) { const err = new Error('Keine Verbindung zum Server.'); err.offline = true; throw err; }
  let data = {};
  try { data = await res.json(); } catch (e) { /* leer */ }
  if (!res.ok) {
    if (res.status === 401 && action !== 'login') { S.me = null; location.hash = '#/login'; }
    const err = new Error(data.error || `Fehler ${res.status}`); err.status = res.status; throw err;
  }
  return data;
}
async function act(fn, okMsg) {
  try { const r = await fn(); if (okMsg) toast(okMsg); return r; } catch (e) { toast(e.message, true); throw e; }
}

// ============================================================ Abhaken (Schritte, Tüte)
// Nur für diese Browser-Sitzung; wird gelöscht, sobald man das Rezept verlässt.
const HAKEN_KEY = 'foodbox-haken';
function haken(rid) {
  const d = JSON.parse(sessionStorage.getItem(HAKEN_KEY) || 'null');
  return d && d.rid === rid ? d : { rid, steps: [], ings: [] };
}
function hakenToggle(rid, kind, key) {
  const d = haken(rid);
  const i = d[kind].indexOf(key);
  if (i >= 0) d[kind].splice(i, 1); else d[kind].push(key);
  if (S.curTitle) d.title = S.curTitle;
  sessionStorage.setItem(HAKEN_KEY, JSON.stringify(d));
  return i < 0;
}
/** Schöner Dialog, bevor beim Seitenwechsel Haken verloren gehen. true = trotzdem wechseln. */
function askLeave(d) {
  return new Promise((resolve) => {
    const n = d.steps.length, z = d.ings.length;
    const parts = [n && `${n} Schritt${n > 1 ? 'e' : ''}`, z && `${z} Zutat${z > 1 ? 'en' : ''}`].filter(Boolean).join(' und ');
    const done = (v) => { box.remove(); document.removeEventListener('keydown', onKey); resolve(v); };
    const onKey = (e) => { if (e.key === 'Escape') done(false); };
    const stay = h('button', { type: 'button', class: 'btn primary', onclick: () => done(false) }, 'Hier bleiben');
    const box = h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'modal-title',
      onclick: (e) => { if (e.target === box) done(false); } },
      h('div', { class: 'modal-card' },
        h('div', { class: 'modal-icon' }, '✓'),
        h('h2', { id: 'modal-title' }, 'Deine Haken gehen verloren'),
        h('p', {}, d.title ? `Bei „${d.title}“ hast du ` : 'Du hast ', h('b', {}, parts),
          ' abgehakt. Wenn du jetzt die Seite wechselst, sind die Haken weg.'),
        h('div', { class: 'modal-btns' }, stay,
          h('button', { type: 'button', class: 'btn ghost', onclick: () => done(true) }, 'Trotzdem wechseln'))));
    document.body.append(box);
    document.addEventListener('keydown', onKey);
    stay.focus();
  });
}
function hakenBehalten(rid) {
  const d = JSON.parse(sessionStorage.getItem(HAKEN_KEY) || 'null');
  if (d && d.rid !== rid) sessionStorage.removeItem(HAKEN_KEY);
}

// ============================================================ Router
const routes = [
  [/^#\/login$/, viewLogin, false],
  [/^#\/?$/, viewList, false],
  [/^#\/neu$/, () => viewEditor(null)],
  [/^#\/r\/(\d+)$/, (m) => viewRecipe(+m[1]), false],
  [/^#\/r\/(\d+)\/bearbeiten(?:\/(\d))?$/, (m) => viewEditor(+m[1], +(m[2] || 0))],
  [/^#\/r\/(\d+)\/kochen(?:\/(\d+))?$/, (m) => viewCook(+m[1], +(m[2] || 0)), false],
  [/^#\/r\/(\d+)\/shots$/, (m) => viewShots(+m[1])],
  [/^#\/preise$/, viewProducts],
  [/^#\/freigaben$/, viewPending],
  [/^#\/nutzer$/, viewUsers],
  [/^#\/konto$/, viewAccount],
  [/^#\/video(?:\/(\d+))?$/, (m) => viewVideo(m[1] ? +m[1] : null)],
];
let leaveGuard = null;
let currentHash = '';
async function render() {
  if (leaveGuard && location.hash !== currentHash && !leaveGuard()) { history.replaceState(null, '', currentHash); return; }
  // Haken würden beim Verlassen des Rezepts gelöscht → erst nachfragen
  if (!S.leaveOk && currentHash && location.hash !== currentHash) {
    const target = (location.hash || '#/').match(/^#\/r\/(\d+)/);
    const d = JSON.parse(sessionStorage.getItem(HAKEN_KEY) || 'null');
    if (d && d.rid !== (target ? +target[1] : null) && (d.steps.length || d.ings.length)) {
      const to = location.hash || '#/';
      history.replaceState(null, '', currentHash);
      if (await askLeave(d)) { S.leaveOk = true; location.hash = to; }
      return;
    }
  }
  S.leaveOk = false;
  leaveGuard = null;
  currentHash = location.hash;
  releaseWakeLock();
  const hash = location.hash || '#/';
  for (const [re, fn, needLogin = true] of routes) {
    const m = hash.match(re);
    if (!m) continue;
    if (needLogin && !S.me) { location.hash = '#/login'; return; }
    const inRecipe = hash.match(/^#\/r\/(\d+)/);
    hakenBehalten(inRecipe ? +inRecipe[1] : null);
    renderNav(hash);
    if (isAnleger()) refreshPending();
    window.scrollTo(0, 0);
    try { await fn(m); } catch (e) { showError(e); }
    scheduleInstallHint();
    return;
  }
  location.hash = '#/';
}
async function refreshPending() {
  try { const m = await api('me'); S.pending = m.pending || 0; renderNav(location.hash); } catch (e) { /* egal */ }
}
function showError(e) {
  mount(h('div', { class: 'notice err' }, e.message || String(e)),
    h('a', { class: 'btn', href: '#/' }, '← Zur Übersicht'));
}
function renderNav(hash) {
  document.getElementById('topbar').hidden = false;
  const links = [['#/', 'Rezepte']];
  if (!S.me) links.push(['#/login', 'Anmelden']);
  else {
  if (isAnleger()) links.push(['#/video', 'Video'], ['#/freigaben', S.pending ? `Freigaben (${S.pending})` : 'Freigaben'], ['#/preise', 'Preise'], ['#/nutzer', 'Nutzer']);
  links.push(['#/konto', S.me.name.split(' ')[0]]);
  }
  const active = (href) => hash === href || (href === '#/' && hash.startsWith('#/r/')) || (href === '#/video' && hash.startsWith('#/video/'));
  document.getElementById('nav').replaceChildren(...links.map(([href, label]) =>
    h('a', { href, class: active(href) ? 'active' : '' }, label)));
  setMenu(false);
  // Hamburger nur, wenn mehr als zwei Punkte im Menü stehen; ob er sichtbar ist, regelt das CSS je nach Breite
  document.getElementById('topbar').classList.toggle('has-menu', links.length > 2);
  if (S.pending && isAnleger()) document.getElementById('menubtn').dataset.dot = '1'; else delete document.getElementById('menubtn').dataset.dot;
}
// Hamburger-Menü für schmale Bildschirme
function setMenu(open) {
  const bar = document.getElementById('topbar'), btn = document.getElementById('menubtn');
  bar.classList.toggle('menu-open', open);
  btn.setAttribute('aria-expanded', String(open));
  btn.textContent = open ? '✕' : '☰';
}
document.getElementById('menubtn').addEventListener('click', (e) => {
  e.stopPropagation(); setMenu(!document.getElementById('topbar').classList.contains('menu-open'));
});
document.addEventListener('click', (e) => { if (!e.target.closest('#topbar')) setMenu(false); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') setMenu(false); });
window.addEventListener('hashchange', render);

// ============================================================ Anmeldung
async function viewLogin() {
  document.getElementById('topbar').hidden = true;
  const err = h('div');
  const email = h('input', { type: 'email', autocomplete: 'username', required: true });
  const pw = h('input', { type: 'password', autocomplete: 'current-password', required: true });
  mount(h('div', { class: 'narrow', style: { margin: '8vh auto 0' } },
    h('div', { style: { textAlign: 'center' } }, h('img', { src: 'icons/icon-192.png', width: 72, height: 72, style: { borderRadius: '16px' } })),
    h('h1', { style: { textAlign: 'center' } }, 'Food Box'),
    h('form', { class: 'card form', onsubmit: async (e) => {
      e.preventDefault(); err.replaceChildren();
      try {
        const r = await api('login', { body: { email: email.value, password: pw.value } });
        S.me = r.user; S.pending = 0; location.hash = '#/';
      } catch (ex) { err.replaceChildren(h('div', { class: 'notice err' }, ex.message)); }
    } }, err, h('label', {}, 'E-Mail', email), h('label', {}, 'Passwort', pw),
      h('button', { class: 'btn primary', style: { width: '100%' } }, 'Anmelden')),
    h('p', { class: 'muted small', style: { textAlign: 'center' } }, 'Anmelden ist nur zum Anlegen und Bearbeiten nötig. ',
      h('a', { href: '#/' }, 'Rezepte ohne Anmeldung ansehen →'))));
}

async function viewAccount() {
  const old = h('input', { type: 'password', autocomplete: 'current-password' });
  const neu = h('input', { type: 'password', autocomplete: 'new-password', minlength: 8 });
  mount(h('div', { class: 'narrow' },
    h('h1', {}, 'Mein Konto'),
    h('div', { class: 'card' }, h('b', {}, S.me.name), h('div', { class: 'muted' }, S.me.email),
      h('div', { style: { marginTop: '6px' } }, h('span', { class: 'badge' }, S.me.role === 'anleger' ? 'Anleger – darf alles' : 'Anschauer – darf ansehen und kommentieren'))),
    h('form', { class: 'card form', onsubmit: async (e) => {
      e.preventDefault();
      await act(() => api('password', { body: { old: old.value, new: neu.value } }), 'Passwort geändert');
      old.value = neu.value = '';
    } }, h('h2', {}, 'Passwort ändern'), h('label', {}, 'Altes Passwort', old), h('label', {}, 'Neues Passwort (mind. 8 Zeichen)', neu),
      h('button', { class: 'btn primary' }, 'Ändern')),
    apiKeysCard(),
    h('button', { class: 'btn danger', onclick: async () => {
      const r = await api('logout', { body: {} }); S.csrf = r.csrf; S.me = null; location.hash = '#/';
    } }, 'Abmelden'),
    h('p', { class: 'muted small', style: { marginTop: '24px' } },
      'Tipp: Im Browser-Menü „Zum Home-Bildschirm“ wählen – dann startet Food Box wie eine App.')));
}

/** API-Schlüssel für Claude / Skripte: anlegen (einmalig anzeigen), auflisten, widerrufen. */
function apiKeysCard() {
  const list = h('div');
  const fresh = h('div');
  const name = h('input', { value: 'Claude', maxlength: 60 });
  const load = async () => {
    const { tokens } = await api('tokens');
    list.replaceChildren(...(tokens.length ? tokens.map((t) => h('div', { class: 'keyrow' },
      h('div', {}, h('b', {}, t.name), h('div', { class: 'muted small' }, `${t.prefix}… · angelegt ${fmtDate(t.created_at)} · `,
        t.last_used ? `zuletzt benutzt ${fmtDate(t.last_used)}` : 'noch nie benutzt')),
      h('button', { type: 'button', class: 'btn small danger', onclick: async () => {
        if (!confirm(`Schlüssel „${t.name}“ widerrufen? Programme mit diesem Schlüssel kommen dann nicht mehr hinein.`)) return;
        await act(() => api('token_delete', { body: { id: t.id } }), 'Widerrufen'); load();
      } }, 'Widerrufen'))) : [h('p', { class: 'muted small' }, 'Noch kein Schlüssel angelegt.')]));
  };
  load().catch(() => {});
  return h('div', { class: 'card form' },
    h('h2', {}, '🔑 API-Zugang (für Claude)'),
    h('p', { class: 'muted small' }, 'Mit einem API-Schlüssel kann Claude auf deinem Mac Rezepte, Preise, Kommentare und Fotos für dich pflegen – mit denselben Rechten wie dein Konto.'),
    list,
    h('form', { class: 'row', style: { marginTop: '10px' }, onsubmit: async (e) => {
      e.preventDefault();
      const r = await act(() => api('token_create', { body: { name: name.value } }));
      const code = h('input', { value: r.token, readonly: true, class: 'keyval', onclick: (ev) => ev.target.select() });
      fresh.replaceChildren(h('div', { class: 'notice ok' },
        h('b', {}, 'Neuer Schlüssel – nur jetzt sichtbar:'), code,
        h('div', { class: 'row', style: { marginTop: '6px' } },
          h('button', { type: 'button', class: 'btn small primary', onclick: async () => {
            try { await navigator.clipboard.writeText(r.token); toast('Kopiert'); } catch (ex) { code.select(); document.execCommand('copy'); toast('Kopiert'); }
          } }, 'Kopieren')),
        h('p', { class: 'small', style: { margin: '8px 0 0' } }, 'Auf dem Mac im Terminal ausführen, solange der Schlüssel in der Zwischenablage ist:'),
        h('pre', { class: 'keycmd' }, 'mkdir -p ~/.config/foodbox && pbpaste > ~/.config/foodbox/token && chmod 600 ~/.config/foodbox/token'),
        h('p', { class: 'small muted', style: { margin: '6px 0 0' } }, 'Den Schlüssel nicht in einen Chat kopieren – das Werkzeug liest ihn selbst aus der Datei.')));
      name.value = 'Claude'; load();
    } }, h('label', { style: { flex: 1, margin: 0 } }, 'Name', name), h('button', { class: 'btn', style: { alignSelf: 'flex-end' } }, '+ Schlüssel anlegen')),
    fresh);
}

// ============================================================ Rezeptliste
// ---- Filter der Startseite (bleibt für die Sitzung erhalten) ----
const FILTER_KEY = 'foodbox-filter';
const GROUP_ICONS = { 'Homeoffice': '🏠', 'Familie (3–5)': '👪', 'Kollegenessen': '🤝' };
const SORTS = [['nr', 'Standard'], ['name', 'A–Z'], ['zeit', 'Schnellste'], ['preis', 'Günstigste'], ['neu', 'Neueste']];
const emptyFilter = () => ({ q: '', styles: [], groups: [], tmin: null, tmax: null, pmax: null, sort: 'nr', status: 'alle', openOnly: false, panel: false });
const loadFilter = () => ({ ...emptyFilter(), ...JSON.parse(sessionStorage.getItem(FILTER_KEY) || '{}') });
const saveFilter = (f) => sessionStorage.setItem(FILTER_KEY, JSON.stringify(f));

async function viewList() {
  const { recipes, basics = [] } = await api('recipes');
  const F = loadFilter();
  const anleger = isAnleger();
  // Wertebereiche aus den Daten
  const styles = [...new Set(recipes.map((r) => r.style).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'de'));
  const groups = GROUPS.filter((g) => recipes.some((r) => r.target_groups.includes(g)));
  const times = recipes.map((r) => r.total_minutes).filter((x) => x > 0);
  const tLo = times.length ? Math.floor(Math.min(...times) / 5) * 5 : 0;
  const tHi = times.length ? Math.max(tLo + 5, Math.ceil(Math.max(...times) / 5) * 5) : 0;
  const prices = recipes.map((r) => r.price_portion).filter((x) => x > 0);
  const pHi = prices.length ? Math.ceil(Math.max(...prices) * 2) / 2 : 0;
  const pLo = prices.length ? Math.floor(Math.min(...prices) * 2) / 2 : 0;
  const tMin = () => (F.tmin == null ? tLo : Math.max(tLo, F.tmin));
  const tMax = () => (F.tmax == null ? tHi : Math.min(tHi, F.tmax));
  const pMax = () => (F.pmax == null ? pHi : Math.min(pHi, F.pmax));
  const timeActive = () => times.length && (tMin() > tLo || tMax() < tHi);
  const priceActive = () => prices.length && pMax() < pHi;

  const matches = (r) => {
    if (F.q) {
      const hay = [r.title, r.subtitle, r.style, ...(r.ingredient_names || [])].join(' ').toLowerCase();
      if (!F.q.toLowerCase().split(/\s+/).filter(Boolean).every((w) => hay.includes(w))) return false;
    }
    if (F.styles.length && !F.styles.includes(r.style)) return false;
    if (F.groups.length && !F.groups.some((g) => r.target_groups.includes(g))) return false;
    if (timeActive() && (r.total_minutes == null || r.total_minutes < tMin() || r.total_minutes > tMax())) return false;
    if (priceActive() && (r.price_portion == null || r.price_portion > pMax())) return false;
    if (anleger && F.status !== 'alle' && r.status !== F.status) return false;
    if (anleger && F.openOnly && !(r.open_comments || r.pending_comments)) return false;
    return true;
  };
  const sorters = {
    nr: (a, b) => (a.nr ?? 1e9) - (b.nr ?? 1e9) || a.id - b.id,
    name: (a, b) => a.title.localeCompare(b.title, 'de'),
    zeit: (a, b) => (a.total_minutes ?? 1e9) - (b.total_minutes ?? 1e9),
    preis: (a, b) => (a.price_portion ?? 1e9) - (b.price_portion ?? 1e9),
    neu: (a, b) => (b.updated_at || '').localeCompare(a.updated_at || ''),
  };

  // ---- Bausteine
  const tiles = h('div', { class: 'tiles' });
  const countLine = h('div', { class: 'fcount' });
  const activeRow = h('div', { class: 'factive' });
  const badge = h('span', { class: 'fbadge' });
  const chip = (label, on, onclick, icon) => h('button', { type: 'button', class: 'fchip' + (on ? ' on' : ''), 'aria-pressed': String(on), onclick },
    on ? h('span', { class: 'fchk' }, '✓') : icon ? h('span', {}, icon) : null, label);
  const toggleIn = (arr, v) => (arr.includes(v) ? arr.filter((x) => x !== v) : [...arr, v]);
  const update = () => { saveFilter(F); drawResults(); drawActive(); };

  const search = h('input', { type: 'search', class: 'fsearch', placeholder: 'Rezept oder Zutat suchen …', value: F.q,
    oninput: (e) => { F.q = e.target.value; update(); } });
  const panel = h('div', { class: 'fpanel', hidden: !F.panel });
  const toggleBtn = h('button', { type: 'button', class: 'ftoggle' + (F.panel ? ' open' : ''), 'aria-expanded': String(F.panel), onclick: () => {
    F.panel = !F.panel; panel.hidden = !F.panel; toggleBtn.classList.toggle('open', F.panel); toggleBtn.setAttribute('aria-expanded', String(F.panel)); saveFilter(F);
  } }, h('span', { class: 'ficon' }, '⚙︎'), 'Filter', badge);

  // Zeit: Regler mit zwei Griffen
  const dual = () => {
    const fill = h('div', { class: 'rfill' });
    const label = h('span', { class: 'rval' });
    const lo = h('input', { type: 'range', min: tLo, max: tHi, step: 5, value: tMin(), 'aria-label': 'Mindestzeit' });
    const hi = h('input', { type: 'range', min: tLo, max: tHi, step: 5, value: tMax(), 'aria-label': 'Höchstzeit' });
    const paint = () => {
      const a = +lo.value, b = +hi.value, span = tHi - tLo || 1;
      fill.style.left = `${100 * (a - tLo) / span}%`; fill.style.right = `${100 - 100 * (b - tLo) / span}%`;
      label.textContent = a === tLo && b === tHi ? 'egal' : `${a}–${b} Min.`;
    };
    lo.oninput = () => { if (+lo.value > +hi.value) lo.value = hi.value; F.tmin = +lo.value; paint(); update(); };
    hi.oninput = () => { if (+hi.value < +lo.value) hi.value = lo.value; F.tmax = +hi.value; paint(); update(); };
    paint();
    return h('div', { class: 'fsec' }, h('div', { class: 'fhead' }, h('b', {}, '⏱ Gesamtzeit'), label),
      h('div', { class: 'range dual' }, h('div', { class: 'rtrack' }), fill, lo, hi),
      h('div', { class: 'rscale' }, h('span', {}, `${tLo} Min.`), h('span', {}, `${tHi} Min.`)));
  };
  const priceSlider = () => {
    const fill = h('div', { class: 'rfill', style: { left: '0' } });
    const label = h('span', { class: 'rval' });
    const inp = h('input', { type: 'range', min: pLo, max: pHi, step: 0.5, value: pMax(), 'aria-label': 'Höchstpreis pro Portion' });
    const paint = () => {
      const v = +inp.value; fill.style.right = `${100 - 100 * (v - pLo) / ((pHi - pLo) || 1)}%`;
      label.textContent = v >= pHi ? 'egal' : `bis ${euro(v)}`;
    };
    inp.oninput = () => { F.pmax = +inp.value; paint(); update(); };
    paint();
    return h('div', { class: 'fsec' }, h('div', { class: 'fhead' }, h('b', {}, '€ Preis pro Portion'), label),
      h('div', { class: 'range' }, h('div', { class: 'rtrack' }), fill, inp),
      h('div', { class: 'rscale' }, h('span', {}, euro(pLo)), h('span', {}, euro(pHi))));
  };
  const segmented = (opts, value, onpick) => h('div', { class: 'fseg' }, opts.map(([v, label]) =>
    h('button', { type: 'button', class: v === value ? 'on' : '', onclick: (e) => {
      [...e.currentTarget.parentNode.children].forEach((b) => b.classList.remove('on')); e.currentTarget.classList.add('on'); onpick(v);
    } }, label)));

  const drawPanel = () => panel.replaceChildren(
    styles.length ? h('div', { class: 'fsec' }, h('div', { class: 'fhead' }, h('b', {}, '🍽 Stil')),
      h('div', { class: 'fchips' }, styles.map((st) => chip(st, F.styles.includes(st), () => { F.styles = toggleIn(F.styles, st); drawPanel(); update(); })))) : null,
    groups.length ? h('div', { class: 'fsec' }, h('div', { class: 'fhead' }, h('b', {}, '👥 Passt für')),
      h('div', { class: 'fchips' }, groups.map((g) => chip(g, F.groups.includes(g), () => { F.groups = toggleIn(F.groups, g); drawPanel(); update(); }, GROUP_ICONS[g])))) : null,
    times.length ? dual() : null,
    prices.length > 1 ? priceSlider() : null,
    h('div', { class: 'fsec' }, h('div', { class: 'fhead' }, h('b', {}, '↕ Sortieren')), segmented(SORTS, F.sort, (v) => { F.sort = v; update(); })),
    anleger && h('div', { class: 'fsec' }, h('div', { class: 'fhead' }, h('b', {}, '🔒 Nur für Anleger')),
      segmented([['alle', 'Alle'], ['entwurf', 'Entwürfe'], ['fertig', 'Veröffentlicht']], F.status, (v) => { F.status = v; update(); }),
      h('label', { class: 'fswitch' }, h('input', { type: 'checkbox', checked: F.openOnly, onchange: (e) => { F.openOnly = e.target.checked; update(); } }),
        h('span', { class: 'sw' }), 'nur mit offenen Kommentaren')),
    h('div', { class: 'ffoot' },
      h('button', { type: 'button', class: 'btn ghost', onclick: () => resetAll() }, 'Zurücksetzen'),
      h('button', { type: 'button', class: 'btn primary', onclick: () => { F.panel = false; panel.hidden = true; toggleBtn.classList.remove('open'); saveFilter(F); } }, showLabel)));
  const showLabel = h('span');

  const resetAll = () => { const keepPanel = F.panel; Object.assign(F, emptyFilter(), { panel: keepPanel }); search.value = ''; drawPanel(); update(); };

  // Aktive Filter als entfernbare Chips
  const drawActive = () => {
    const items = [];
    if (F.q) items.push([`„${F.q}“`, () => { F.q = ''; search.value = ''; }]);
    F.styles.forEach((st) => items.push([st, () => { F.styles = F.styles.filter((x) => x !== st); }]));
    F.groups.forEach((g) => items.push([g, () => { F.groups = F.groups.filter((x) => x !== g); }]));
    if (timeActive()) items.push([`${tMin()}–${tMax()} Min.`, () => { F.tmin = F.tmax = null; }]);
    if (priceActive()) items.push([`bis ${euro(pMax())}/Portion`, () => { F.pmax = null; }]);
    if (anleger && F.status !== 'alle') items.push([F.status === 'fertig' ? 'Veröffentlicht' : 'Entwürfe', () => { F.status = 'alle'; }]);
    if (anleger && F.openOnly) items.push(['offene Kommentare', () => { F.openOnly = false; }]);
    const n = items.length - (F.q ? 1 : 0);
    badge.textContent = n ? String(n) : ''; badge.hidden = !n;
    activeRow.replaceChildren(...items.map(([label, rm]) => h('button', { type: 'button', class: 'fpill', title: 'Filter entfernen',
      onclick: () => { rm(); drawPanel(); update(); } }, label, h('span', { class: 'x' }, '✕'))),
      ...(items.length > 1 ? [h('button', { type: 'button', class: 'freset', onclick: resetAll }, 'Alle entfernen')] : []));
    activeRow.hidden = !items.length;
  };

  const tile = (r) => {
    const pct = r.photos_total ? Math.round(100 * r.photos_done / r.photos_total) : 0;
    const facts = [
      r.total_minutes ? `⏱ ${r.total_minutes} Min.` : null,
      r.price_portion ? `${r.price_missing ? 'ab ' : ''}${euro(r.price_portion)}/Portion` : null,
    ].filter(Boolean);
    return h('a', { class: 'tile', href: `#/r/${r.id}` },
      h('div', { class: 'pic', style: { '--akzent': r.accent || '', backgroundImage: r.cover_url ? `url("${r.cover_url}")` : '' } },
        r.pending_comments ? h('span', { class: 'badge red' }, `${r.pending_comments} zur Freigabe`)
          : r.open_comments ? h('span', { class: 'badge red' }, `${r.open_comments} offen`) : null,
        r.style && h('span', { class: 'tstyle' }, r.style)),
      h('div', { class: 'body' },
        h('div', { class: 'kicker' }, r.nr ? `Rezept ${r.nr}` : 'Neu', S.me ? (r.status === 'fertig' ? ' · veröffentlicht' : ' · Entwurf') : ''),
        h('h3', {}, r.title),
        facts.length ? h('div', { class: 'tfacts' }, facts.map((f) => h('span', {}, f))) : null,
        r.target_groups.length ? h('div', { class: 'tgroups', title: r.target_groups.join(', ') }, r.target_groups.map((g) => GROUP_ICONS[g] || '•').join(' ')) : null,
        anleger && h('div', { class: 'progress', title: 'Fotos', style: { marginTop: '8px' } }, h('i', { style: { width: pct + '%' } })),
        anleger && h('div', { class: 'muted small', style: { marginTop: '4px' } }, `${r.photos_done}/${r.photos_total} Fotos`, r.videos ? ` · ${r.videos} Clips` : '')));
  };
  const drawResults = () => {
    const list = recipes.filter(matches).sort(sorters[F.sort] || sorters.nr);
    countLine.textContent = list.length === recipes.length ? `${recipes.length} Rezepte` : `${list.length} von ${recipes.length} Rezepten`;
    showLabel.textContent = `${list.length} Rezept${list.length === 1 ? '' : 'e'} anzeigen`;
    tiles.replaceChildren(...(list.length ? list.map(tile) : [h('div', { class: 'fempty' },
      h('div', { class: 'big' }, '🥄'), h('b', {}, 'Kein Rezept passt zu diesen Filtern.'),
      h('div', { class: 'muted small' }, 'Lockere die Auswahl oder setze alles zurück.'),
      h('button', { type: 'button', class: 'btn', onclick: resetAll }, 'Filter zurücksetzen'))]));
  };

  drawPanel(); drawActive(); drawResults();
  mount(
    h('div', { class: 'row' }, h('h1', {}, 'Rezepte'), h('div', { class: 'spacer' }),
      anleger && h('a', { class: 'btn primary', href: '#/neu' }, '+ Neues Rezept')),
    recipes.length ? [
      h('div', { class: 'fbar' }, h('div', { class: 'fsearchwrap' }, h('span', { class: 'fmag' }, '🔍'), search), toggleBtn),
      activeRow, panel, countLine, tiles,
      basics.length ? h('p', { class: 'muted small basics' }, '🧂 Grundausstattung, die alle Rezepte voraussetzen: ', basics.join(', ')) : null,
    ] : h('p', { class: 'muted' }, 'Noch keine Rezepte.'));
}

// ============================================================ Rezept-Helfer
// In der Tüte = weder optional noch aus dem Vorrat (Grundausstattung)
const isBag = (i) => !i.optional && !i.pantry;
const isGrund = (p) => (p?.category || '').trim().toLowerCase() === 'grundausstattung';
// Tüte gesamt = Einkauf (ganze Packungen); pro Portion = Verbrauch (bei Anteil nur der genutzte Teil der Packung)
function priceInfo(r) {
  const core = r.ingredients.filter(isBag);
  const sum = core.reduce((s, i) => s + (i.price || 0), 0);
  const used = core.reduce((s, i) => s + (i.price || 0) * (i.share ?? 100) / 100, 0);
  const missing = core.filter((i) => i.price == null).length;
  const partial = core.some((i) => i.share != null);
  return { sum, used, missing, partial, per: used / (r.portions || 4), prefix: missing ? 'ab' : 'ca.' };
}
// „2 EL Olivenöl, 1 TL Salz, Pfeffer“ – oder der alte Freitext
// Geräte-Freitext („Ein Topf, eine Pfanne“ / „Ofen: 200 °C · ein Blech“) als abhakbare Einträge
const gearItems = (r) => (r.equipment || '').split(/\s*(?:[,;·•\n]|\s\+\s)\s*/).filter(Boolean).map((t) => ({ id: 'g:' + t, name: t }));
const pantryText = (r) => r.ingredients.filter((i) => i.pantry).map((i) => [i.amount, i.name].filter(Boolean).join(' ')).join(', ') || r.pantry || '';
// Preis-Spalte: Packung und Preis, z. B. „Glas 350 g · 2,49 €“
const priceLabel = (i) => [i.pack, i.price_text || euro(i.price)].filter(Boolean).join(' · ');
function leftoverBlock(r) {
  if (!r.leftovers?.length) return null;
  return h('div', { class: 'leftovers' }, h('div', { class: 'kicker' }, 'Rest übrig?'),
    r.leftovers.map((l) => h('p', { class: 'small' }, h('b', {}, l.name), ' passt auch in: ',
      l.recipes.map((x, n) => [n ? ', ' : '', h('a', { href: `#/r/${x.id}` }, x.title)]))));
}
const mediaOf = (r, slot, stepId) => r.media.filter((m) => m.slot === slot && (stepId == null || m.step_id === stepId));
const coverOf = (r) => mediaOf(r, 'cover').filter((m) => m.kind === 'image').pop();

function issues(r) {
  const out = [];
  const add = (ok, text, kind = 'todo') => out.push({ ok, text, kind: ok ? 'ok' : kind });
  const p = priceInfo(r);
  add(!!r.subtitle, 'Kurzer Satz unter dem Namen (Untertitel)');
  add(r.ingredients.filter(isBag).length >= 3, 'Mindestens 3 Zutaten in der Tüte');
  add(p.missing === 0, p.missing ? `${p.missing} Zutat(en) ohne Preis` : 'Alle Preise da');
  add(r.steps.length >= 3, 'Mindestens 3 Zubereitungsschritte');
  const longSteps = r.steps.filter((s) => s.text.length > 160).length;
  add(!longSteps, longSteps ? `${longSteps} Schritt(e) sehr lang – für die Karte kürzen oder teilen` : 'Schritte kurz genug für die Karte', 'tip');
  add(r.steps.length <= 6, r.steps.length > 6 ? `Karte hat Platz für 6 Schritte (jetzt ${r.steps.length})` : 'Passt auf die Karte (max. 6 Schritte)', 'tip');
  add(!!r.kcal, 'Kalorien pro Portion');
  add(!!(r.duration || r.prep_time), 'Zeitangaben');
  add(r.target_groups.length > 0, 'Zielgruppen gewählt');
  add(r.variations.length > 0, 'Mindestens eine Variation');
  add(!!coverOf(r), 'Foto vom fertigen Gericht');
  add(mediaOf(r, 'zutaten').some((m) => m.kind === 'image'), 'Foto aller Zutaten');
  const stepNrs = (pred) => r.steps.map((s, i) => [i + 1, mediaOf(r, 'step', s.id)]).filter(([, l]) => pred(l)).map(([n]) => n);
  const nrText = (nrs) => 'Schritt ' + (nrs.length > 1 ? nrs.slice(0, -1).join(', ') + ' und ' + nrs.at(-1) : nrs[0]);
  const noMedia = stepNrs((l) => !l.length);
  add(r.steps.length && !noMedia.length, noMedia.length ? `${nrText(noMedia)} ohne Foto/Video` : 'Jeder Schritt hat ein Foto oder Video');
  const onlyVideo = stepNrs((l) => l.length && !l.some((m) => m.kind === 'image'));
  if (onlyVideo.length) add(false, `${nrText(onlyVideo)} ${onlyVideo.length > 1 ? 'haben' : 'hat'} nur ein Video – auf der Karte bleibt das Bild leer. Tipp: Video öffnen, an die passende Stelle spulen, „📷 Standbild als Foto“`, 'tip');
  add(!!r.video_url, 'Link zum fertigen Video (für QR-Code)', 'tip');
  return out;
}

function mediaStrip(r, list, { canDelete = false, onChange } = {}) {
  if (!list.length) return null;
  return h('div', { class: 'strip' }, list.map((m) => h('button', { class: 'thumb', onclick: () => lightbox(r, m, onChange), title: m.kind === 'video' ? 'Video' : 'Foto' },
    m.kind === 'video' ? [h('video', { src: thumbSrc(m), muted: true, preload: 'metadata', playsinline: true, onerror: retryMedia }), h('span', { class: 'play' }, '▶')]
      : h('img', { src: m.url, loading: 'lazy', alt: '', onerror: retryMedia }))));
}

// ------------------------------------------------------------ Videos beschneiden (nur gemerkt, die Datei bleibt ganz)
/** Schnittgrenzen in Sekunden; b = Infinity heißt „bis zum Schluss“. */
function trimOf(m) {
  return { a: Math.max(0, +m.trim_start || 0), b: m.trim_end != null && m.trim_end !== '' ? +m.trim_end : Infinity };
}
const thumbSrc = (m) => `${m.url}#t=${trimOf(m).a + 0.5}`;
const fmtSec = (t) => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0').replace('.', ',')}`;

/**
 * Lässt ein <video> nur den gemerkten Ausschnitt spielen: startet bei a, hört bei b auf.
 * Spulen von Hand bleibt überall möglich. Am Ende: onEnd(), sonst bei loop von vorn, sonst anhalten.
 * Die Grenzen werden bei jedem Ereignis neu aus m gelesen, Änderungen gelten also sofort.
 */
function applyTrim(v, m, { onEnd, loop } = {}) {
  let last = 0, done = false;
  const finish = () => {
    if (done) return;
    done = true;
    v.pause();
    if (onEnd) onEnd();
    else if (loop) { v.currentTime = trimOf(m).a; v.play().catch(() => {}); }
  };
  v.addEventListener('loadedmetadata', () => { const { a } = trimOf(m); if (a) v.currentTime = a; });
  v.addEventListener('seeking', () => { last = Infinity; done = false; });
  const check = () => {
    const t = v.currentTime, { b } = trimOf(m);
    if (!v.seeking && last < b && t >= b) finish();
    last = t;
    // timeupdate kommt nur alle ~250 ms: kurz vor dem Ende genauer nachsehen
    if (!v.paused && t < b && b - t < 0.3) setTimeout(check, (b - t) * 1000 / (v.playbackRate || 1));
  };
  v.addEventListener('timeupdate', check);
  v.addEventListener('ended', finish);
  // Nach dem Ende wieder am Anfang des Ausschnitts starten
  v.addEventListener('play', () => {
    const { a, b } = trimOf(m);
    done = false;
    if (v.currentTime >= Math.min(b, v.duration || Infinity) - 0.05) v.currentTime = a;
  });
  return v;
}

/** Bedienfeld in der Lightbox: Anfang/Ende auf die aktuelle Stelle setzen, fein einstellen, zurücksetzen. */
function trimEditor(m, v, onSaved) {
  const num = (key) => h('input', { type: 'number', min: 0, step: 0.1, class: 'lb-tnum', inputmode: 'decimal',
    placeholder: key === 'trim_end' ? 'Schluss' : '0', onchange: (e) => save({ [key]: e.target.value === '' ? null : +e.target.value }) });
  const inA = num('trim_start'), inB = num('trim_end');
  const info = h('div', { class: 'lb-tinfo' });
  const sync = () => {
    const { a, b } = trimOf(m), d = v.duration;
    inA.value = a || ''; inB.value = isFinite(b) ? b : '';
    const end = isFinite(b) ? b : d;
    info.textContent = !a && !isFinite(b) ? (isFinite(d) ? `Ganzes Video · ${fmtSec(d)}` : 'Ganzes Video')
      : `Läuft ${fmtSec(a)} – ${isFinite(end) ? fmtSec(end) : 'Schluss'}` + (isFinite(d) ? ` von ${fmtSec(d)}` : '')
        + (isFinite(end) ? ` · ${(end - a).toFixed(1).replace('.', ',')} Sek.` : '');
  };
  const save = async (body) => {
    try {
      const res = await act(() => api('media_update', { body: { id: m.id, ...body } }), 'Schnitt gespeichert');
      m.trim_start = res.media.trim_start; m.trim_end = res.media.trim_end; onSaved();
    } catch (e) { /* Meldung kam schon */ }
    sync();
  };
  const here = () => Math.round(v.currentTime * 10) / 10;
  v.addEventListener('loadedmetadata', sync);
  sync();
  return h('div', { class: 'lb-trim' },
    h('div', { class: 'row' },
      h('button', { class: 'btn small', type: 'button', title: 'Video beginnt an der aktuellen Stelle', onclick: () => save({ trim_start: here() }) }, '⟦ Anfang hier'),
      h('button', { class: 'btn small', type: 'button', title: 'Video endet an der aktuellen Stelle', onclick: () => save({ trim_end: here() }) }, 'Ende hier ⟧'),
      h('button', { class: 'btn small', type: 'button', onclick: () => { v.currentTime = trimOf(m).a; v.play().catch(() => {}); } }, '▶ Ausschnitt'),
      h('button', { class: 'btn small', type: 'button', onclick: () => save({ trim_start: null, trim_end: null }) }, 'Zurücksetzen')),
    h('div', { class: 'row' }, h('label', {}, 'Anfang ', inA, ' s'), h('label', {}, 'Ende ', inB, ' s')),
    info);
}

// Manche Hoster liefern frisch hochgeladene Dateien erst nach einigen Sekunden aus – dann erneut versuchen.
function retryMedia(e) {
  const el = e.target;
  const n = (+el.dataset.retry || 0) + 1;
  if (n > 8) return;
  el.dataset.retry = n;
  const src = el.getAttribute('src'), base = src.replace(/[?#].*$/, '');
  const frag = (src.match(/#.*$/) || [el.tagName === 'VIDEO' ? '#t=0.5' : ''])[0]; // Vorschaubild-Stelle beibehalten
  setTimeout(() => { el.src = `${base}?r=${n}${frag}`; }, 2000 * n);
}

/** Aktuelles Bild eines Videos als JPEG-Datei (längere Seite max. 2400 px). Wartet, bis das Bild wirklich da ist. */
async function videoFrame(v, at = null) {
  const once = (ev) => new Promise((ok, fail) => {
    const t = setTimeout(() => fail(new Error('Video lädt nicht – bitte kurz warten und erneut versuchen.')), 8000);
    v.addEventListener(ev, () => { clearTimeout(t); ok(); }, { once: true });
  });
  if (v.readyState < 1) await once('loadedmetadata');
  if (at != null && Math.abs(v.currentTime - at) > 0.05) { const s = once('seeked'); v.currentTime = at; await s; }
  if (v.readyState < 2) await once('loadeddata');
  if (v.seeking) await once('seeked');
  const w = v.videoWidth, hgt = v.videoHeight;
  if (!w || !hgt) throw new Error('Aus diesem Video lässt sich kein Bild holen.');
  const s = Math.min(1, 2400 / Math.max(w, hgt));
  const c = document.createElement('canvas');
  c.width = Math.round(w * s); c.height = Math.round(hgt * s);
  c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
  const blob = await new Promise((ok) => c.toBlob(ok, 'image/jpeg', 0.88));
  if (!blob) throw new Error('Standbild konnte nicht erzeugt werden.');
  return new File([blob], `standbild-${Math.round(v.currentTime * 10) / 10}s.jpg`, { type: 'image/jpeg' });
}

function lightbox(r, m, onChange) {
  let changed = false;
  const sibs = mediaOf(r, m.slot, m.slot === 'step' ? m.step_id : null);
  const idx = sibs.findIndex((x) => x.id === m.id);
  const stepOpts = r.steps.map((s, i) => h('option', { value: 'step:' + s.id }, `Schritt ${i + 1}`));
  const sel = h('select', { style: { width: 'auto', margin: 0 } },
    h('option', { value: 'cover' }, 'Fertiges Gericht (Karte)'), h('option', { value: 'zutaten' }, 'Alle Zutaten'),
    stepOpts, SCENES.map((s) => h('option', { value: 'szene:' + s.key }, 'Reel: ' + s.title)), h('option', { value: 'extra' }, 'Sonstiges'));
  sel.value = m.slot === 'step' ? 'step:' + m.step_id : m.slot;
  sel.onchange = async () => {
    const [slot, sid] = sel.value.startsWith('step:') ? ['step', +sel.value.slice(5)] : [sel.value, null];
    await act(() => api('media_update', { body: { id: m.id, slot, step_id: sid } }), 'Verschoben');
    changed = true; close();
  };
  // Reihenfolge innerhalb des Schritts ändern
  const move = async (d) => {
    const ids = sibs.map((x) => x.id); const j = idx + d;
    if (j < 0 || j >= ids.length) return;
    [ids[idx], ids[j]] = [ids[j], ids[idx]];
    await act(() => api('media_order', { body: { ids } }), d < 0 ? 'Weiter nach vorn' : 'Weiter nach hinten');
    changed = true; close();
  };
  const capInput = isAnleger() ? h('input', { class: 'capin', value: m.caption || '', maxlength: 120,
    placeholder: 'Kurzer Kommentar, z. B. „Immer mal wieder wenden“',
    onkeydown: (e) => { if (e.key === 'Enter') e.target.blur(); },
    onchange: async (e) => {
      await act(() => api('media_update', { body: { id: m.id, caption: e.target.value } }), 'Kommentar gespeichert');
      m.caption = e.target.value; changed = true;
    } }) : null;
  // Drehen: sofort als Vorschau, gespeichert wird nach kurzer Pause (mehrere Klicks = eine Drehung)
  const mediaEl = m.kind === 'video' ? applyTrim(h('video', { src: m.url, controls: true, autoplay: true, playsinline: true, onerror: retryMedia }), m)
    : h('img', { src: m.url, alt: '', onerror: retryMedia });
  const trimBox = m.kind === 'video' && isAnleger() ? trimEditor(m, mediaEl, () => { changed = true; }) : null;
  const canRotate = isAnleger() && (m.kind === 'image' ? m.mime !== 'image/gif' : /mp4|quicktime|m4v|3gpp/.test(m.mime || ''));
  let turn = 0, rotTimer = null, rotating = null;
  const info = h('div', { class: 'muted small', style: { color: '#bbb', marginTop: '6px' } });
  const drawInfo = () => { info.textContent = m.width ? `${m.width}×${m.height} · ${m.width > m.height ? 'Querformat' : 'Hochformat'} · ${(m.size / 1048576).toFixed(1)} MB` : ''; };
  drawInfo();
  const preview = () => {
    const q = ((turn % 360) + 360) % 360;
    const s = q % 180 && mediaEl.offsetWidth && mediaEl.offsetHeight ? Math.min(mediaEl.offsetWidth, mediaEl.offsetHeight) / Math.max(mediaEl.offsetWidth, mediaEl.offsetHeight) : 1;
    mediaEl.style.transition = 'transform .25s';
    mediaEl.style.transform = q ? `rotate(${turn}deg) scale(${s})` : '';
  };
  const saveRotation = () => {
    clearTimeout(rotTimer);
    const deg = ((turn % 360) + 360) % 360;
    if (!deg || rotating) return rotating;
    rotating = (async () => {
      try {
        const res = await act(() => api('media_rotate', { body: { id: m.id, deg } }), 'Gedreht');
        Object.assign(m, res.media); changed = true;
        turn -= deg;
        mediaEl.style.transition = 'none'; mediaEl.style.transform = '';
        mediaEl.src = m.url; drawInfo();
      } catch (e) { turn = 0; preview(); }
      rotating = null;
      if (((turn % 360) + 360) % 360) saveRotation(); // während des Speicherns weitergedreht
    })();
    return rotating;
  };
  const rotate = (d) => { turn += d; preview(); clearTimeout(rotTimer); rotTimer = setTimeout(saveRotation, 900); };
  const close = async () => { await saveRotation(); box.remove(); if (changed && onChange) onChange(); };
  // Standbild: das gerade gezeigte Bild des Videos als Foto im selben Platz speichern (z. B. für die Rezeptkarte)
  const grabFrame = async () => {
    mediaEl.pause();
    const at = mediaEl.currentTime;
    try {
      if (rotating || ((turn % 360) + 360) % 360) { await saveRotation(); } // erst gedrehtes Video speichern, dann Bild holen
      const file = await videoFrame(mediaEl, at);
      queueUpload([file], { recipe_id: r.id, slot: m.slot, step_id: m.step_id }, () => onChange && onChange());
      toast('Standbild wird als Foto gespeichert …');
      close();
    } catch (e) { toast(e.message, true); }
  };
  const box = h('div', { class: 'lightbox' + (trimBox ? ' trimming' : ''), onclick: (e) => { if (e.target === box) close(); } },
    mediaEl,
    trimBox,
    capInput || (m.caption ? h('div', { class: 'lb-cap' }, m.caption) : null),
    isAnleger() && sibs.length > 1 && h('div', { class: 'row' },
      h('button', { class: 'btn small', disabled: idx === 0, onclick: () => move(-1) }, '← früher'),
      h('span', { style: { color: '#ddd' } }, `${idx + 1} von ${sibs.length}`),
      h('button', { class: 'btn small', disabled: idx === sibs.length - 1, onclick: () => move(1) }, 'später →')),
    h('div', { class: 'row' },
      isAnleger() && h('label', { style: { color: '#fff' } }, 'Platz: ', sel),
      canRotate && h('button', { class: 'btn small', title: 'Nach links drehen', 'aria-label': 'Nach links drehen', onclick: () => rotate(-90) }, '↺'),
      canRotate && h('button', { class: 'btn small', title: 'Nach rechts drehen', 'aria-label': 'Nach rechts drehen', onclick: () => rotate(90) }, '↻'),
      isAnleger() && m.kind === 'video' && h('button', { class: 'btn small', title: 'Das gerade gezeigte Bild als Foto speichern – z. B. für die Rezeptkarte', onclick: grabFrame }, '📷 Standbild als Foto'),
      S.me && h('a', { class: 'btn small', href: m.url, download: '' }, 'Laden'),
      isAnleger() && h('button', { class: 'btn small danger', onclick: async () => {
        if (!confirm('Dieses ' + (m.kind === 'video' ? 'Video' : 'Foto') + ' löschen?')) return;
        await act(() => api('media_delete', { body: { id: m.id } }), 'Gelöscht'); changed = true; turn = 0; close();
      } }, 'Löschen'),
      h('button', { class: 'btn small', onclick: close }, 'Schließen')),
    info);
  document.body.append(box);
}

/** Diashow der Fotos/Videos eines Schritts: läuft von selbst, lässt sich anhalten, wischen, antippen. */
// Zutatenfotos als Collage (Haken in der Shotliste) – nur Fotos, volle Breite; antippen = Großansicht
function ingCollage(r, list, onChange) {
  const pics = list.filter((m) => m.kind === 'image');
  if (!r.zutaten_collage || pics.length < 2) return null;
  const n = pics.length <= 4 ? pics.length : 'viele';
  return h('div', { class: `ing-collage n${n}` }, pics.map((m) =>
    h('img', { src: m.url, alt: m.caption || '', title: m.caption || '', onerror: retryMedia, onclick: () => lightbox(r, m, onChange) })));
}

function slideshow(r, list, { onChange } = {}) {
  if (!list.length) return null;
  const many = list.length > 1;
  let i = 0, playing = many, timer = null;
  const stage = h('div', { class: 'ss-stage' });
  const cap = h('div', { class: 'ss-cap' });
  // Punkte unten; der aktuelle wird zum Fortschrittsbalken (Fotos: Anzeigedauer, Videos: Abspielposition)
  const SLIDE_MS = 4000;
  let left = SLIDE_MS, started = 0;
  const dots = many ? h('div', { class: 'ss-dots' }, list.map((_, n) => h('button', { type: 'button', class: 'ss-dot', 'aria-label': `Bild ${n + 1}`,
    onclick: (e) => { e.stopPropagation(); show(n); } }, h('span', { class: 'ss-fill' })))) : null;
  const fill = () => dots && dots.children[i].firstChild;
  const playBtn = many ? h('button', { type: 'button', class: 'ss-play', onclick: (e) => { e.stopPropagation(); playing = !playing; syncPlay(); schedule(); } }) : null;
  const nav = (d, cls, label) => many ? h('button', { type: 'button', class: cls, 'aria-label': label, onclick: (e) => { e.stopPropagation(); show(i + d); } }, d < 0 ? '‹' : '›') : null;
  const el = h('div', { class: 'slideshow' }, stage, nav(-1, 'ss-prev', 'Voriges Bild'), nav(1, 'ss-next', 'Nächstes Bild'), playBtn, cap, dots);

  function syncPlay() {
    if (playBtn) { playBtn.textContent = playing ? '⏸' : '▶'; playBtn.setAttribute('aria-label', playing ? 'Diashow anhalten' : 'Diashow abspielen'); }
    const v = stage.querySelector('video');
    if (v) { if (playing || !many) v.play().catch(() => {}); else v.pause(); }
  }
  function schedule() {
    clearTimeout(timer);
    if (!many || list[i].kind === 'video') return; // Videos wechseln am Ende
    const f = fill();
    if (!playing) { // anhalten: Restzeit merken, Balken bleibt stehen
      if (started) left = Math.max(0, left - (Date.now() - started));
      started = 0; f.style.animationPlayState = 'paused';
      return;
    }
    started = Date.now(); f.style.animationPlayState = 'running';
    timer = setTimeout(() => { if (el.isConnected) show(i + 1); }, left);
  }
  // Balken eines Videos folgt der Abspielposition im gemerkten Ausschnitt
  function trackVideo(v, m) {
    const f = fill();
    const tick = () => {
      if (!v.isConnected) return;
      const { a, b } = trimOf(m), end = Math.min(b, v.duration || Infinity);
      f.style.width = (isFinite(end) && end > a ? Math.min(1, Math.max(0, (v.currentTime - a) / (end - a))) * 100 : 0) + '%';
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }
  function show(n) {
    i = (n + list.length) % list.length;
    const m = list[i];
    let media;
    if (m.kind === 'video') {
      media = h('video', { src: m.url, playsinline: true, preload: 'auto', onerror: retryMedia });
      media.muted = true;
      // Nur den gemerkten Ausschnitt; danach weiter zum nächsten Bild oder von vorn
      applyTrim(media, m, { onEnd: () => { if (playing && many && el.isConnected) show(i + 1); else { media.currentTime = trimOf(m).a; media.play().catch(() => {}); } } });
    } else {
      media = h('img', { src: m.url, alt: m.caption || '', onerror: retryMedia });
    }
    media.addEventListener('click', () => lightbox(r, m, onChange));
    stage.replaceChildren(media);
    cap.replaceChildren(many ? h('span', { class: 'n' }, `${i + 1}/${list.length}`) : null, m.caption || '');
    cap.hidden = !many && !m.caption;
    if (dots) {
      [...dots.children].forEach((d, k) => { d.classList.toggle('on', k === i); d.firstChild.removeAttribute('style'); });
      left = SLIDE_MS; started = 0;
      const f = fill();
      if (m.kind === 'video') trackVideo(media, m);
      else { f.style.animation = `ss-fill ${SLIDE_MS}ms linear forwards`; f.style.animationPlayState = 'paused'; }
    }
    syncPlay(); schedule();
  }
  let x0 = null;
  el.addEventListener('touchstart', (e) => { x0 = e.touches[0].clientX; }, { passive: true });
  el.addEventListener('touchend', (e) => {
    if (x0 == null || !many) return;
    const dx = e.changedTouches[0].clientX - x0; x0 = null;
    if (Math.abs(dx) > 40) { e.stopPropagation(); show(i + (dx < 0 ? 1 : -1)); }
  });
  show(0);
  return el;
}

function commentBlock(r, stepId, reload, { quick = false } = {}) {
  const list = r.comments.filter((c) => c.step_id === stepId);
  const input = h('input', { placeholder: stepId ? 'Anmerkung zu diesem Schritt …' : 'Allgemeine Anmerkung …', maxlength: 2000 });
  const nameInput = S.me ? null : h('input', { placeholder: 'Dein Name', maxlength: 60, autocomplete: 'name', value: guestName(), class: 'cname', oninput: (e) => { localStorage.setItem('foodbox-name', e.target.value.trim()); } });
  const trap = h('input', { name: 'website', tabindex: '-1', autocomplete: 'off', 'aria-hidden': 'true', style: { position: 'absolute', left: '-9999px', width: '1px' } });
  const send = async (text) => {
    if (!text.trim()) return;
    const name = nameInput ? nameInput.value.trim() : null;
    if (nameInput && name.length < 2) { toast('Bitte gib deinen Namen an.', true); nameInput.focus(); return; }
    const res = await act(() => api('comment_add', { body: { recipe_id: r.id, step_id: stepId, text, name, website: trap.value } }));
    toast(res.pending ? 'Danke! Dein Kommentar erscheint, sobald er freigegeben ist.' : 'Kommentar gespeichert');
    input.value = ''; reload();
  };
  return h('div', { class: 'comments' },
    list.map((c) => h('div', { class: 'comment' + (c.done ? ' done' : '') + (c.approved ? '' : ' pending') },
      !c.approved && h('div', { class: 'plabel' }, isAnleger() ? 'Wartet auf Freigabe' : 'Wartet auf Freigabe – nur für dich sichtbar'),
      h('div', { class: 'ctext' }, c.text),
      h('div', { class: 'meta' }, h('b', {}, c.user_name), c.guest ? h('span', {}, 'Gast') : null, fmtDate(c.created_at),
        isAnleger() && !c.approved && h('button', { class: 'approve', onclick: async () => {
          await act(() => api('comment_approve', { body: { id: c.id } }), 'Freigegeben'); reload(); refreshPending();
        } }, 'freigeben'),
        isAnleger() && c.approved && h('button', { onclick: async () => { await act(() => api('comment_done', { body: { id: c.id, done: !c.done } })); reload(); } }, c.done ? 'wieder öffnen' : 'erledigt'),
        (isAnleger() || c.mine) && h('button', { onclick: async () => {
          if (!confirm('Kommentar löschen?')) return;
          await act(() => api('comment_delete', { body: { id: c.id } })); reload();
        } }, 'löschen')))),
    // Eingabe erst nach Tippen auf 💬 aufklappen
    (() => {
      const panel = h('div', { class: 'cpanel', hidden: true },
        quick && h('div', { class: 'quick' }, QUICK_COMMENTS.map((q) => h('button', { type: 'button', class: 'chip off', onclick: () => { input.value = input.value ? input.value + ', ' + q : q; input.focus(); } }, q))),
        h('form', { class: 'cform', onsubmit: (e) => { e.preventDefault(); send(input.value); } }, nameInput, input, trap,
          h('button', { class: 'btn small primary' }, 'Senden'),
          h('button', { type: 'button', class: 'btn small ghost', onclick: () => { panel.hidden = true; toggle.hidden = false; } }, 'Abbrechen')),
        nameInput && h('div', { class: 'muted small' }, 'Dein Name wird öffentlich beim Kommentar angezeigt, sobald er freigegeben ist.'));
      const toggle = h('button', { type: 'button', class: 'cbtn', title: stepId ? 'Anmerkung zu diesem Schritt' : 'Anmerkung zum Rezept', 'aria-label': stepId ? 'Anmerkung zu diesem Schritt schreiben' : 'Anmerkung zum Rezept schreiben',
        onclick: () => { panel.hidden = false; toggle.hidden = true; (nameInput && !nameInput.value ? nameInput : input).focus(); } },
        '💬');
      return [toggle, panel];
    })());
}

function stepTick(rid, s, i, onToggle) {
  const done = haken(rid).steps.includes(s.id);
  return h('button', { type: 'button', class: 'nr tick' + (done ? ' done' : ''), title: 'Schritt abhaken', 'aria-pressed': String(done),
    onclick: (e) => {
      const on = hakenToggle(rid, 'steps', s.id);
      const b = e.currentTarget;
      b.classList.toggle('done', on); b.textContent = on ? '✓' : String(i + 1); b.setAttribute('aria-pressed', String(on));
      b.closest('.step')?.classList.toggle('stepdone', on);
      onToggle && onToggle(on);
    } }, done ? '✓' : i + 1);
}

// ============================================================ Rezeptansicht
async function viewRecipe(id) {
  const { recipe: r } = await api('recipe', { params: { id } });
  S.curTitle = r.title;
  const reload = () => viewRecipe(id).then(() => {});
  const cover = coverOf(r);
  const p = priceInfo(r);
  const anleger = isAnleger();
  const ingPics = mediaOf(r, 'zutaten');
  const openCount = r.comments.filter((c) => !c.done).length;
  const iss = issues(r);
  const todo = iss.filter((i) => i.kind === 'todo').length;
  const core = r.ingredients.filter(isBag);
  const pantry = r.ingredients.filter((i) => i.pantry);
  const bagBadge = h('span', { class: 'badge grey' });
  const updBag = () => {
    const n = core.filter((i) => haken(id).ings.includes(i.id)).length;
    bagBadge.textContent = n === core.length && n ? '✓ alles in der Tüte' : `${n}/${core.length} abgehakt`;
    bagBadge.className = 'badge' + (n === core.length && n ? '' : ' grey');
  };
  updBag();

  mount(
    h('div', { class: 'hero', style: { '--akzent': r.accent || '', backgroundImage: cover ? `url("${cover.url}")` : '' } },
      h('div', { class: 'band' }, h('div', { class: 'kicker' }, r.nr ? `Food Box · Rezept ${r.nr}` : 'Food Box', r.status === 'fertig' ? '' : ' · Entwurf'),
        h('h1', {}, r.title), r.subtitle && h('div', {}, r.subtitle))),
    anleger && h('div', { class: 'notice ' + (r.status === 'fertig' ? 'ok' : 'info') + ' row' },
      r.status === 'fertig' ? '🌍 Veröffentlicht – für alle im Internet sichtbar.' : '🔒 Entwurf – nur für angemeldete Nutzer sichtbar.',
      h('div', { class: 'spacer' }),
      h('button', { class: 'btn small' + (r.status === 'fertig' ? '' : ' primary'), onclick: async () => {
        const pub = r.status !== 'fertig';
        if (pub && todo && !confirm(`Es sind noch ${todo} Punkte offen (siehe Vollständigkeit). Trotzdem veröffentlichen?`)) return;
        await act(() => api('recipe_publish', { body: { id, publish: pub } }), pub ? 'Veröffentlicht' : 'Zurück auf Entwurf'); reload();
      } }, r.status === 'fertig' ? 'Zurück auf Entwurf' : 'Veröffentlichen')),
    h('div', { class: 'actions' },
      h('a', { class: 'btn primary big', href: `#/r/${id}/kochen` }, '🍳 Kochmodus'),
      anleger && h('a', { class: 'btn big', href: `#/r/${id}/shots` }, '📷 Shotliste'),
      anleger && h('a', { class: 'btn', href: `#/r/${id}/bearbeiten` }, '✎ Bearbeiten'),
      anleger && h('a', { class: 'btn', href: `#/video/${id}` }, '🎬 Video-Export'),
      h('a', { class: 'btn', href: `karte.html?id=${id}`, target: '_blank' }, '📄 Rezeptkarte als PDF')),
    h('div', { class: 'facts' },
      h('div', { class: 'fact price' }, h('b', {}, `${p.prefix} ${euro(p.sum)}`), h('span', {}, 'Tüte gesamt')),
      h('div', { class: 'fact' }, h('b', {}, r.portions), h('span', {}, 'Portionen')),
      h('div', { class: 'fact' }, h('b', {}, `${p.prefix} ${euro(p.per)}`), h('span', {}, p.partial ? 'pro Portion verbraucht' : 'pro Portion')),
      r.duration && h('div', { class: 'fact' }, h('b', {}, r.duration), h('span', {}, 'Gesamtzeit')),
      r.style && h('div', { class: 'fact' }, h('b', {}, r.style), h('span', {}, 'Stil')),
      r.kcal && h('div', { class: 'fact' }, h('b', {}, r.kcal), h('span', {}, 'kcal / Portion'))),
    r.target_groups.length ? h('div', {}, h('span', { class: 'muted small' }, 'Passt für: '), r.target_groups.map((g) => h('span', { class: 'chip' }, g))) : null,
    anleger && h('details', { class: 'card', open: todo > 0 && todo < 6 },
      h('summary', {}, h('b', {}, 'Vollständigkeit '), todo ? h('span', { class: 'badge red' }, `${todo} offen`) : h('span', { class: 'badge' }, 'alles da')),
      h('ul', { class: 'issues' }, iss.map((i) => h('li', { class: i.kind }, i.text)))),
    h('div', { class: 'card' },
      h('div', { class: 'kicker' }, 'In der Tüte'),
      h('div', { class: 'row' }, h('h2', {}, 'Zutaten'), h('div', { class: 'spacer' }), bagBadge),
      h('ul', { class: 'ing' }, core.map((i) => {
        const on = haken(id).ings.includes(i.id);
        return h('li', { class: on ? 'got' : '' },
          h('label', { class: 'tickl' }, h('input', { type: 'checkbox', checked: on, onchange: (e) => {
            hakenToggle(id, 'ings', i.id); e.target.closest('li').classList.toggle('got', e.target.checked); updBag();
          } }), h('span', {}, i.amount && h('b', {}, i.amount + ' '), i.name)),
          i.price != null ? h('span', { class: 'p' }, priceLabel(i)) : h('span', { class: 'p miss' }, [i.pack, 'Preis fehlt'].filter(Boolean).join(' · ')));
      })),
      pantry.length ? [h('div', { class: 'kicker', style: { color: 'var(--grau)', marginTop: '10px' } }, 'Aus dem Vorrat'),
        h('ul', { class: 'ing pantry' }, pantry.map((i) => h('li', {}, h('span', {}, i.amount && h('b', {}, i.amount + ' '), i.name))))]
        : r.pantry && h('p', { class: 'muted small' }, 'Aus dem Vorrat: ', r.pantry),
      p.partial && h('p', { class: 'muted small' }, '„Tüte gesamt“ ist der Einkauf. „Pro Portion“ zählt bei großen Packungen nur den Teil, den das Rezept braucht.'),
      leftoverBlock(r),
      r.ingredients.some((i) => i.optional) && [h('div', { class: 'kicker', style: { color: 'var(--tomate)', marginTop: '10px' } }, 'Optional dazu'),
        h('ul', { class: 'ing' }, r.ingredients.filter((i) => i.optional).map((i) => h('li', {}, h('span', {}, i.amount && h('b', {}, i.amount + ' '), i.name),
          h('span', { class: 'p' }, priceLabel(i)))))],
      ingCollage(r, ingPics, reload) || slideshow(r, ingPics, { onChange: reload })),
    h('div', { class: 'card' },
      h('div', { class: 'row' }, h('h2', {}, 'So geht’s'), h('div', { class: 'spacer' }),
        openCount ? h('span', { class: 'badge red' }, `${openCount} offene Anmerkungen`) : null),
      (r.prep_time || r.cook_time || r.equipment) && h('p', { class: 'muted small' },
        r.prep_time && `${r.prep_time} Vorbereitung`, r.prep_time && r.cook_time && ' · ', r.cook_time && `${r.cook_time} ${r.cook_label || ''}`,
        r.equipment && [h('br'), r.equipment]),
      h('p', { class: 'muted small', style: { margin: '0 0 4px' } }, 'Tipp: Nummer antippen = Schritt erledigt.'),
      r.steps.map((s, i) => h('div', { class: 'step' + (haken(id).steps.includes(s.id) ? ' stepdone' : '') },
        stepTick(id, s, i),
        h('div', {}, h('div', {}, FbText.node(s.text, 'span'), s.minutes ? h('span', { class: 'muted small' }, ` (${s.minutes} Min.)`) : null),
          slideshow(r, mediaOf(r, 'step', s.id), { onChange: reload }),
          commentBlock(r, s.id, reload)))),
      h('div', { class: 'step' }, h('div', { class: 'nr', style: { background: 'var(--grau)' } }, '…'),
        h('div', {}, h('b', {}, 'Allgemein zum Rezept'), commentBlock(r, null, reload)))),
    (r.target_groups.length || r.variations.length) && h('div', { class: 'card' },
      Object.keys(r.group_tips).length ? [h('h2', {}, 'Passend gemacht'),
        Object.entries(r.group_tips).map(([g, t]) => h('div', { class: 'tipline' }, h('b', {}, g + ': '), FbText.node(t, 'span')))] : null,
      r.variations.length ? [h('h2', {}, 'Variationen'), h('ul', {}, r.variations.map((v) => h('li', {}, h('b', {}, v.title + ': '), FbText.node(v.text, 'span'))))] : null),
    r.video_url && h('p', {}, '🎬 Video: ', h('a', { href: r.video_url, target: '_blank', rel: 'noopener' }, r.video_url)),
    anleger && h('div', { class: 'actions', style: { marginTop: '24px' } },
      h('button', { class: 'btn danger', onclick: async () => {
        if (!confirm(`„${r.title}“ mit allen Fotos, Videos und Kommentaren endgültig löschen?`)) return;
        await act(() => api('recipe_delete', { body: { id } }), 'Rezept gelöscht'); location.hash = '#/';
      } }, 'Rezept löschen')));
}

// ============================================================ Assistent: Rezept anlegen / bearbeiten
const EMPTY = () => ({ id: null, nr: null, title: '', subtitle: '', portions: 4, duration: '', style: '', kcal: '',
  prep_time: '', cook_time: '', cook_label: 'Backen', equipment: '', pantry: '', target_groups: [], group_tips: {},
  variations: [], video_url: '', accent: '#6f9a3b', status: 'entwurf',
  ingredients: [{ amount: '', name: '', price: null, optional: false }], steps: [{ text: '', minutes: null }], media: [], comments: [] });
const WIZ = ['Grunddaten', 'Zutaten', 'Zubereitung', 'Tipps', 'Prüfen'];

async function viewEditor(id, startStep = 0) {
  if (!isAnleger()) { location.hash = id ? `#/r/${id}` : '#/'; return; }
  if (!S.products) S.products = (await api('products')).products;
  let r = id ? (await api('recipe', { params: { id } })).recipe : EMPTY();
  const draftKey = 'foodbox-entwurf-' + (id || 'neu');
  let step = startStep;
  let dirty = false;
  const draft = JSON.parse(localStorage.getItem(draftKey) || 'null');

  const markDirty = () => { dirty = true; localStorage.setItem(draftKey, JSON.stringify({ at: Date.now(), r })); };
  const save = async () => {
    const res = await act(() => api('recipe_save', { body: { recipe: r } }));
    localStorage.removeItem(draftKey);
    dirty = false;
    const wasNew = !r.id;
    r = res.recipe;
    if (wasNew) { history.replaceState(null, '', `#/r/${r.id}/bearbeiten/${step}`); }
    return r;
  };
  leaveGuard = () => !dirty || confirm('Änderungen sind noch nicht gespeichert. Trotzdem verlassen? (Der Entwurf bleibt auf diesem Gerät.)');

  const draw = () => {
    const body = [renderStep0, renderStep1, renderStep2, renderStep3, renderStep4][step]();
    mount(
      h('div', { class: 'kicker' }, id || r.id ? 'Rezept bearbeiten' : 'Neues Rezept'),
      h('h1', {}, r.title || 'Ohne Namen'),
      draft && draft.r && (!r.updated_at || draft.at > Date.parse(r.updated_at.replace(' ', 'T'))) && !dirty
        ? h('div', { class: 'notice info row' }, 'Auf diesem Gerät liegt ein ungespeicherter Entwurf.',
          h('button', { class: 'btn small', onclick: () => { r = { ...draft.r, id: r.id, media: r.media, comments: r.comments }; dirty = true; draw(); } }, 'Wiederherstellen'),
          h('button', { class: 'btn small ghost', onclick: () => { localStorage.removeItem(draftKey); draw(); } }, 'Verwerfen'))
        : null,
      h('div', { class: 'dots' }, WIZ.map((label, i) => h('button', { class: i === step ? 'on' : (i < step ? 'ok' : ''), onclick: () => go(i) }, `${i + 1} ${label}`))),
      h('div', { class: 'form' }, body),
      h('div', { class: 'wizbar' },
        step > 0 ? h('button', { class: 'btn', onclick: () => go(step - 1) }, '← Zurück') : h('a', { class: 'btn', href: r.id ? `#/r/${r.id}` : '#/' }, 'Abbrechen'),
        step < WIZ.length - 1
          ? h('button', { class: 'btn primary', onclick: () => go(step + 1) }, 'Speichern & weiter →')
          : h('button', { class: 'btn primary', onclick: async () => { await save(); toast('Gespeichert'); leaveGuard = null; location.hash = `#/r/${r.id}/shots`; } }, 'Speichern → Shotliste')));
  };
  const go = async (i) => {
    if (!r.title.trim()) { toast('Bitte zuerst einen Namen eingeben.', true); step = 0; draw(); return; }
    if (dirty || !r.id) { try { await save(); } catch (e) { return; } }
    step = i; draw(); window.scrollTo(0, 0);
  };
  // Eingabefeld, das direkt in r schreibt
  const field = (key, label, attrs = {}, hint) => h('label', {}, label,
    h(attrs.tag || 'input', { ...attrs, tag: null, value: r[key] ?? '', oninput: (e) => { r[key] = e.target.value; markDirty(); } }),
    hint && h('span', { class: 'small' }, hint));

  function renderStep0() {
    return [
      h('div', { class: 'hint' }, 'Tipp: Ein Name wie auf der Tüte, darunter ein Satz, der Lust macht. Alles andere kannst du auch später ergänzen.'),
      field('title', 'Name des Rezepts *', { placeholder: 'z. B. Pinsa', maxlength: 200 }),
      field('subtitle', 'Untertitel', { placeholder: 'Knuspriger Teig, frisches Gemüse – in 30 Minuten auf dem Tisch.', maxlength: 300 }),
      h('div', { class: 'grid3' },
        field('nr', 'Rezept-Nr.', { type: 'number', min: 1, inputmode: 'numeric' }),
        field('portions', 'Portionen', { type: 'number', min: 1, max: 50, inputmode: 'numeric' }),
        h('label', {}, 'Sichtbarkeit', h('select', { value: r.status, onchange: (e) => { r.status = e.target.value; markDirty(); } },
          h('option', { value: 'entwurf' }, 'Entwurf (nur angemeldet)'), h('option', { value: 'fertig' }, 'Veröffentlicht (für alle)')))),
      h('div', { class: 'grid2' },
        field('style', 'Stil', { list: 'styles', placeholder: 'Mediterran' }),
        field('kcal', 'kcal pro Portion', { placeholder: 'ca. 650', inputmode: 'numeric' }, 'Grobe Schätzung reicht, auf der Karte steht „ca.“')),
      h('datalist', { id: 'styles' }, STYLES.map((s) => h('option', { value: s }))),
      h('div', { class: 'grid3' },
        field('prep_time', 'Vorbereitung', { placeholder: '15 Min.' }),
        field('cook_time', 'Koch-/Backzeit', { placeholder: '10–15 Min.' }),
        h('label', {}, 'Art', h('select', { value: r.cook_label || 'Backen', onchange: (e) => { r.cook_label = e.target.value; markDirty(); } },
          COOK_LABELS.map((c) => h('option', { value: c }, c))))),
      field('duration', 'Gesamtzeit', { placeholder: 'ca. 30 Min.' }),
      field('equipment', 'Geräte / Ofen', { placeholder: 'Ofen: 200 °C Umluft · ein Blech' }),
      h('div', { class: 'grid2' },
        field('video_url', 'Link zum fertigen Video', { type: 'url', placeholder: 'https://instagram.com/reel/…' }, 'Für den QR-Code auf der Karte'),
        field('accent', 'Farbe (solange kein Foto da ist)', { type: 'color' })),
    ];
  }

  function renderStep1() {
    if (!r.ingredients.length) r.ingredients.push({ amount: '', name: '', price: null, optional: false, pantry: false });
    const list = h('div');
    const sum = h('div', { class: 'sumbox' });
    const updateSum = () => {
      const p = priceInfo(r);
      sum.replaceChildren(h('span', {}, 'Tüte ', h('b', {}, `${p.prefix} ${euro(p.sum)}`)),
        h('span', {}, p.partial ? 'pro Portion verbraucht ' : 'pro Portion ', h('b', {}, euro(p.per))),
        h('span', { style: { color: '#ffb4a6' } }, p.missing ? `${p.missing} ohne Preis` : ''));
    };
    const byName = new Map(S.products.map((p) => [p.name.toLowerCase(), p]));
    const rows = () => list.replaceChildren(...r.ingredients.map((ing, i) => {
      const price = h('input', { value: ing.price == null ? '' : String(ing.price).replace('.', ','), inputmode: 'decimal', placeholder: '€',
        oninput: (e) => { ing.price = num(e.target.value); markDirty(); updateSum(); } });
      const kindOf = () => ing.pantry ? 'vorrat' : ing.optional ? 'optional' : 'tuete';
      const kind = h('select', { title: 'Wohin gehört die Zutat?', onchange: (e) => {
        ing.optional = e.target.value === 'optional'; ing.pantry = e.target.value === 'vorrat'; markDirty(); updateSum(); sync();
      } }, h('option', { value: 'tuete' }, 'In der Tüte'), h('option', { value: 'optional' }, 'Optional (nicht in der Tüte)'),
        h('option', { value: 'vorrat' }, 'Aus dem Vorrat (Grundausstattung)'));
      kind.value = kindOf();
      const pack = h('input', { value: ing.pack || '', placeholder: 'Packung, z. B. Glas 350 g', title: 'Was man kauft – der Preis gilt für diese Packung',
        oninput: (e) => { ing.pack = e.target.value; markDirty(); } });
      const share = h('input', { value: ing.share != null ? `${ing.share} %` : '', inputmode: 'numeric', placeholder: '% gebraucht',
        title: 'Wie viel der Packung das Rezept verbraucht (leer = alles). Zählt für den Preis pro Portion; der Rest bekommt Rezeptvorschläge.',
        oninput: (e) => { const n = Math.round(num(e.target.value.replace('%', '')) ?? NaN); ing.share = n >= 1 && n < 100 ? n : null; markDirty(); updateSum(); } });
      // Vorrat hat keinen Preis und keine Packung
      const sync = () => { const v = ing.pantry; price.style.visibility = v ? 'hidden' : ''; pack.hidden = share.hidden = v; };
      sync();
      return h('div', { class: 'erow' },
        h('input', { value: ing.amount || '', placeholder: 'Menge', oninput: (e) => { ing.amount = e.target.value; markDirty(); } }),
        h('input', { value: ing.name, placeholder: 'Zutat', list: 'products',
          oninput: (e) => {
            ing.name = e.target.value; markDirty();
            const hit = byName.get(e.target.value.trim().toLowerCase());
            if (hit && isGrund(hit)) { // Grundausstattung: kommt aus dem Vorrat
              ing.pantry = true; ing.optional = false; kind.value = 'vorrat'; sync();
            } else {
              if (hit && hit.price != null && ing.price == null) { ing.price = hit.price; price.value = String(hit.price).replace('.', ','); }
              if (hit && hit.pack && !ing.pack) { ing.pack = hit.pack; pack.value = hit.pack; }
            }
            updateSum();
          } }),
        price,
        h('div', { class: 'tools' },
          h('button', { type: 'button', title: 'nach oben', onclick: () => { if (i) { [r.ingredients[i - 1], r.ingredients[i]] = [r.ingredients[i], r.ingredients[i - 1]]; markDirty(); rows(); } } }, '↑'),
          h('button', { type: 'button', title: 'entfernen', onclick: () => { r.ingredients.splice(i, 1); markDirty(); rows(); updateSum(); } }, '✕')),
        h('div', { class: 'opt' }, kind, pack, share));
    }));
    rows(); updateSum();
    return [
      h('div', { class: 'hint' }, 'Beim Tippen schlägt die App Artikel aus der Preisliste vor und übernimmt Preis und Packung. Optionale Zutaten und der Vorrat zählen nicht zum Tütenpreis. ',
        'Grundausstattung (Öl, Salz, …) mit Menge eintragen – sie wird automatisch „Aus dem Vorrat“. ',
        'Große Packung, kleine Menge? Menge = was das Rezept braucht (1 TL), Packung = was man kauft (Glas 350 g), dazu ungefähr, wie viel Prozent verbraucht werden.'),
      h('datalist', { id: 'products' }, S.products.map((p) => h('option', { value: p.name }, isGrund(p) ? 'Grundausstattung' : [p.pack, p.price != null ? euro(p.price) : ''].filter(Boolean).join(' · ')))),
      list,
      h('button', { type: 'button', class: 'btn', style: { marginTop: '10px' }, onclick: () => {
        r.ingredients.push({ amount: '', name: '', price: null, optional: false, pantry: false }); markDirty(); rows();
        list.lastChild.querySelector('input').focus();
      } }, '+ Zutat'),
      r.pantry && field('pantry', 'Aus dem Vorrat (alt – besser oben als Zutaten „Aus dem Vorrat“ eintragen)', { placeholder: 'Olivenöl, Salz, Pfeffer' }),
      sum,
    ];
  }

  function renderStep2() {
    if (!r.steps.length) r.steps.push({ text: '', minutes: null });
    const list = h('div');
    const total = h('div', { class: 'muted small' });
    const updTotal = () => {
      const m = r.steps.reduce((s, x) => s + (+x.minutes || 0), 0);
      total.textContent = m ? `Summe der Schrittzeiten: ${m} Min.` + (r.duration ? '' : ' – als Gesamtzeit übernehmen?') : '';
      if (m && !r.duration) total.append(' ', h('button', { type: 'button', class: 'btn small', onclick: () => { r.duration = `ca. ${m} Min.`; markDirty(); updTotal(); } }, 'Übernehmen'));
    };
    const longText = (t) => t.length > 160 ? `${t.length} Zeichen – für die Karte etwas lang` : '';
    const rows = () => list.replaceChildren(...r.steps.map((s, i) => {
      const cnt = h('div', { class: 'small', style: { color: 'var(--tomate)' } }, longText(s.text));
      const move = (d) => { const j = i + d; if (j < 0 || j >= r.steps.length) return; [r.steps[i], r.steps[j]] = [r.steps[j], r.steps[i]]; markDirty(); rows(); };
      return h('div', { class: 'srow' },
        h('div', { class: 'nr' }, i + 1),
        h('div', {},
          fmtField(h('textarea', { value: s.text, placeholder: i === 0 ? 'Ofen auf 200 °C Umluft vorheizen.' : 'Was passiert in diesem Schritt?', maxlength: 2000,
            oninput: (e) => { s.text = e.target.value; markDirty(); cnt.textContent = longText(s.text); } })),
          cnt,
          h('div', { class: 'under' },
            h('input', { type: 'number', min: 0, inputmode: 'numeric', placeholder: 'Min.', value: s.minutes ?? '',
              oninput: (e) => { s.minutes = e.target.value === '' ? null : +e.target.value; markDirty(); updTotal(); } }),
            h('span', { class: 'small muted' }, 'ca. Min.'),
            h('label', { class: 'tmr', title: 'Im Kochmodus einen Timer mit dieser Minutenzahl anbieten (z. B. Backen, Köcheln)' },
              h('input', { type: 'checkbox', checked: !!s.timer, onchange: (e) => {
                s.timer = e.target.checked; markDirty();
                if (s.timer && !s.minutes) toast('Für den Timer bitte noch die Minuten eintragen.');
              } }), '⏱ Timer'),
            h('div', { class: 'spacer' }),
            h('div', { class: 'tools', style: { display: 'flex', gap: '2px' } },
              h('button', { type: 'button', title: 'nach oben', onclick: () => move(-1) }, '↑'),
              h('button', { type: 'button', title: 'nach unten', onclick: () => move(1) }, '↓'),
              h('button', { type: 'button', title: 'entfernen', onclick: () => {
                const n = mediaOf(r, 'step', s.id).length + r.comments.filter((c) => c.step_id === s.id).length;
                if (s.id && n && !confirm(`An diesem Schritt hängen ${n} Fotos/Kommentare. Sie bleiben erhalten, aber ohne Schritt. Entfernen?`)) return;
                r.steps.splice(i, 1); markDirty(); rows(); updTotal();
              } }, '✕')))));
    }));
    rows(); updTotal();
    return [
      h('div', { class: 'hint' }, 'Ein Schritt = ein Foto. Mit einem Verb anfangen („Schneiden“, „Anbraten“). Die Karte hat Platz für 6 Schritte. Die ca. Minuten pro Schritt ergeben im Kochmodus die Restzeit. Wo man warten muss (Backen, Köcheln), „⏱ Timer“ ankreuzen – dann gibt es dort einen Timer.'),
      fmtHint(),
      list,
      h('button', { type: 'button', class: 'btn', style: { marginTop: '10px' }, onclick: () => {
        r.steps.push({ text: '', minutes: null }); markDirty(); rows(); list.lastChild.querySelector('textarea').focus();
      } }, '+ Schritt'),
      total,
    ];
  }

  function renderStep3() {
    const vars = h('div');
    const vrows = () => vars.replaceChildren(...r.variations.map((v, i) => h('div', { class: 'grid2', style: { gridTemplateColumns: '140px 1fr auto', alignItems: 'start' } },
      h('label', {}, 'Titel', h('input', { value: v.title, placeholder: 'Vegan', oninput: (e) => { v.title = e.target.value; markDirty(); } })),
      fmtLabel('Idee', h('textarea', { value: v.text, rows: 2, maxlength: 400, placeholder: 'Käse weglassen, dafür Hummus …', oninput: (e) => { v.text = e.target.value; markDirty(); } })),
      h('button', { type: 'button', class: 'btn small', style: { marginTop: '24px' }, onclick: () => { r.variations.splice(i, 1); markDirty(); vrows(); } }, '✕'))));
    vrows();
    return [
      h('h2', {}, 'Für wen passt es?'),
      h('div', {}, GROUPS.map((g) => h('button', { type: 'button', class: 'chip' + (r.target_groups.includes(g) ? '' : ' off'), onclick: (e) => {
        r.target_groups = r.target_groups.includes(g) ? r.target_groups.filter((x) => x !== g) : [...r.target_groups, g];
        e.target.classList.toggle('off'); markDirty();
      } }, g))),
      h('div', { class: 'hint' }, 'Homeoffice: schnell, eine Person. Familie: gesund, 3–5 Leute, günstig. Kollegenessen: wenige Töpfe, viel vorbereitet.'),
      fmtHint(),
      GROUPS.map((g) => fmtLabel(`Tipp für ${g}`, h('textarea', { value: r.group_tips[g] || '', rows: 2, maxlength: 500, placeholder: GROUP_HINTS[g],
        oninput: (e) => { r.group_tips = { ...r.group_tips, [g]: e.target.value }; markDirty(); } }))),
      h('h2', { style: { marginTop: '20px' } }, 'Variationen'),
      vars,
      h('button', { type: 'button', class: 'btn', onclick: () => { r.variations.push({ title: '', text: '' }); markDirty(); vrows(); } }, '+ Variation'),
    ];
  }

  function renderStep4() {
    const iss = issues(r);
    return [
      h('p', {}, 'Gespeichert. Das fehlt noch – Fotos und Videos kommen über die Shotliste oder direkt im Kochmodus dazu:'),
      h('ul', { class: 'issues card' }, iss.map((i) => h('li', { class: i.kind }, i.text))),
      h('div', { class: 'actions' },
        h('a', { class: 'btn', href: `#/r/${r.id}/kochen`, onclick: () => { leaveGuard = null; } }, '🍳 Kochmodus'),
        h('a', { class: 'btn', href: `#/r/${r.id}`, onclick: () => { leaveGuard = null; } }, 'Zum Rezept'),
        h('a', { class: 'btn', href: `karte.html?id=${r.id}`, target: '_blank' }, '📄 Rezeptkarte als PDF')),
    ];
  }
  draw();
}

// ============================================================ Fotos & Videos hochladen
function pickFile({ video = false, camera = true } = {}) {
  return new Promise((resolve) => {
    const old = document.getElementById('picker');
    const inp = old.cloneNode(); old.replaceWith(inp);
    // Kamera: direkt Foto bzw. Video aufnehmen. Galerie: Fotos und Videos, mehrere auf einmal.
    inp.accept = camera ? (video ? 'video/*' : 'image/*') : 'image/*,video/*';
    if (camera) inp.setAttribute('capture', 'environment'); else inp.removeAttribute('capture');
    inp.multiple = !camera;
    inp.onchange = () => resolve([...inp.files]);
    inp.click();
  });
}

async function prepareImage(file) {
  try {
    const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const s = Math.min(1, 2400 / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * s); c.height = Math.round(bmp.height * s);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    const blob = await new Promise((res) => c.toBlob(res, 'image/jpeg', 0.86));
    if (!blob) throw new Error('toBlob');
    return { blob: blob.size < file.size || file.type !== 'image/jpeg' ? blob : file, width: c.width, height: c.height };
  } catch (e) { return { blob: file }; }
}
function videoSize(file) {
  return new Promise((res) => {
    const v = document.createElement('video'); const url = URL.createObjectURL(file);
    const done = (x) => { URL.revokeObjectURL(url); res(x); };
    v.preload = 'metadata'; v.muted = true; v.src = url;
    v.onloadedmetadata = () => done({ width: v.videoWidth || null, height: v.videoHeight || null });
    v.onerror = () => done({}); setTimeout(() => done({}), 4000);
  });
}

/** Dateien in die Warteschlange; Upload in Häppchen mit Wiederholungen. */
async function queueUpload(files, meta, onDone) {
  for (const file of files) {
    const item = { name: file.name, progress: 0, meta, onDone, file, hash: location.hash };
    S.uploads.push(item);
  }
  drawUploads();
  if (!queueUpload.running) runQueue();
}
async function runQueue() {
  queueUpload.running = true;
  while (S.uploads.length) {
    const item = S.uploads[0];
    try {
      const isVideo = item.file.type.startsWith('video/');
      if (!isVideo && item.file.size > 0 && !item.file.type.startsWith('image/')) throw new Error(`${item.name}: kein Foto oder Video`);
      const prep = isVideo ? { blob: item.file, ...(await videoSize(item.file)) } : await prepareImage(item.file);
      if (prep.blob.size > S.maxMb * 1048576) throw new Error(`${item.name} ist größer als ${S.maxMb} MB`);
      const media = await uploadBlob(prep, item);
      const vertical = item.meta.slot.startsWith('szene:');
      if (media.width && vertical && media.width > media.height) toast('Gespeichert – Tipp: Reel-Szenen im Hochformat filmen.');
      else toast(media.kind === 'video' ? 'Video gespeichert' : 'Foto gespeichert');
      if (item.onDone && location.hash === item.hash) item.onDone(media);
    } catch (e) {
      toast(e.message || 'Upload fehlgeschlagen', true);
    }
    S.uploads.shift(); drawUploads();
  }
  queueUpload.running = false;
}
async function uploadBlob(prep, item) {
  const blob = prep.blob;
  const id = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
  let offset = 0;
  while (true) {
    const fd = new FormData();
    const meta = { upload_id: id, offset, total: blob.size, recipe_id: item.meta.recipe_id, slot: item.meta.slot,
      step_id: item.meta.step_id ?? '', width: prep.width ?? '', height: prep.height ?? '' };
    Object.entries(meta).forEach(([k, v]) => fd.append(k, v));
    fd.append('chunk', blob.slice(offset, offset + S.chunk), 'chunk');
    let res;
    for (let t = 0; ; t++) {
      try { res = await api('upload', { form: fd }); break; } catch (e) {
        if (t >= 5 || (e.status && e.status < 500 && e.status !== 408 && e.status !== 429)) throw e;
        drawUploads('Verbindung weg – neuer Versuch …');
        await sleep(2000 * (t + 1));
      }
    }
    if (res.media) return res.media;
    offset = res.received;
    item.progress = offset / blob.size; drawUploads();
  }
}
function drawUploads(note) {
  const el = document.getElementById('uploads');
  el.hidden = !S.uploads.length;
  if (!S.uploads.length) return;
  const cur = S.uploads[0];
  el.textContent = note || `⬆ ${S.uploads.length} · ${Math.round(cur.progress * 100)} %`;
}
window.addEventListener('beforeunload', (e) => { if (S.uploads.length) { e.preventDefault(); e.returnValue = ''; } });

function captureButtons(meta, onDone, { video = true, photo = true, compact = false } = {}) {
  const b = (label, opts) => h('button', { class: 'btn' + (compact ? ' small' : ''), type: 'button', onclick: async () => {
    const files = await pickFile(opts); if (files.length) queueUpload(files, meta, onDone);
  } }, label);
  return [photo && b('📷 Foto', { camera: true }), video && b('🎬 Video', { video: true, camera: true }), b('🖼 Galerie', { camera: false })]
    .filter(Boolean);
}
// ============================================================ Kochmodus
let wakeLock = null;
async function keepAwake() { try { wakeLock = await navigator.wakeLock?.request('screen'); } catch (e) { /* nicht unterstützt */ } }
function releaseWakeLock() { try { wakeLock && wakeLock.release(); } catch (e) { /* egal */ } wakeLock = null; }
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && location.hash.includes('/kochen')) keepAwake(); });

const hm = (ms) => new Date(ms).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
// Zeitrechnung mit Pause: solange pausiert, steht die Uhr bei pausedAt
const tNow = (t) => t.pausedAt || Date.now();
const tLeftMs = (t) => Math.max(0, t.end - tNow(t));
const tFrac = (t) => Math.min(1, Math.max(0, (tNow(t) - t.start) / Math.max(1, t.end - t.start)));
const timerSince = (t) => t.pausedAt
  ? `gestartet ${hm(t.first || t.start)} Uhr · pausiert seit ${hm(t.pausedAt)} Uhr`
  : `gestartet ${hm(t.first || t.start)} Uhr · fertig ${hm(t.end)} Uhr`;
const fmtLeft = (sec) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
function saveTimers() { sessionStorage.setItem('foodbox-timer', JSON.stringify(S.timers)); }
function startTimer(label, minutes, stepId = null, extra = {}) {
  S.timers = S.timers.filter((t) => stepId == null || t.stepId !== stepId);
  const now = Date.now();
  S.timers.push({ label, start: now, first: now, end: now + minutes * 60000, minutes, rung: false, stepId, ...extra });
  saveTimers();
  sounds.start();
  toast(`${label}: ${minutes} Min. laufen`);
  tickTimers();
}
// Timer anpassen: Zeit dazu/weg, Pause, Neustart
function timerAdjust(t, ms) {
  if (t.rung && ms > 0) { t.end = Math.max(t.end, Date.now()); t.rung = false; }
  t.end = Math.max(tNow(t), t.end + ms);
  if (tLeftMs(t) > 60000) delete t.warned;
  saveTimers(); tickTimers();
}
function timerPause(t) {
  if (t.pausedAt) { const d = Date.now() - t.pausedAt; t.start += d; t.end += d; delete t.pausedAt; }
  else if (!t.rung) t.pausedAt = Date.now();
  saveTimers(); tickTimers();
}
function timerRestart(t) {
  const now = Date.now(), dur = (t.minutes || Math.round((t.end - t.start) / 60000) || 1) * 60000;
  Object.assign(t, { start: now, first: now, end: now + dur, rung: false }); delete t.pausedAt; delete t.warned;
  saveTimers(); tickTimers();
}
function timerControls(t, after, { dark = false } = {}) {
  const b = (label, title, fn, extra = '') => h('button', { type: 'button', class: 'tc' + extra, title, 'aria-label': title,
    onclick: (e) => { e.stopPropagation(); audio(); fn(); after && after(); } }, label);
  return h('div', { class: 'tctl' + (dark ? ' dark' : '') },
    b('−1′', '1 Minute weniger', () => timerAdjust(t, -60000)),
    b('+30″', '30 Sekunden mehr', () => timerAdjust(t, 30000)),
    b('+1′', '1 Minute mehr', () => timerAdjust(t, 60000)),
    b('+5′', '5 Minuten mehr', () => timerAdjust(t, 300000)),
    !t.rung && b(t.pausedAt ? '▶' : '⏸', t.pausedAt ? 'Weiterlaufen lassen' : 'Anhalten', () => timerPause(t), ' wide'),
    b('↺', 'Neu starten', () => timerRestart(t), ' wide'));
}
function stopTimer(stepId) {
  S.timers = S.timers.filter((t) => t.stepId !== stepId);
  saveTimers(); tickTimers();
}
// ---- Töne ----
// iOS erlaubt Töne nur nach einem Tippen: der AudioContext wird beim Start-Tippen freigeschaltet und wiederverwendet.
let audioCtx = null;
function audio() {
  try {
    if (!audioCtx) { const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return null; audioCtx = new AC(); }
    if (audioCtx.state === 'suspended') audioCtx.resume();
    return audioCtx;
  } catch (e) { return null; }
}
function tone(freqs, { gap = 0.18, dur = 0.16, vol = 0.35, type = 'sine' } = {}) {
  const ctx = audio(); if (!ctx) return;
  const t0 = ctx.currentTime + 0.03;
  freqs.forEach((f, i) => {
    const o = ctx.createOscillator(), g = ctx.createGain(), t = t0 + i * gap;
    o.type = type; o.frequency.value = f; o.connect(g); g.connect(ctx.destination);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.start(t); o.stop(t + dur + 0.02);
  });
}
const sounds = {
  start: () => tone([660, 880], { gap: 0.12, dur: 0.1, vol: 0.12 }),
  warn: () => { tone([880, 880], { gap: 0.28, dur: 0.18, vol: 0.3 }); navigator.vibrate?.([150, 100, 150]); },
  alarm: () => { tone([988, 784, 988, 784, 988, 784], { gap: 0.17, dur: 0.14, vol: 0.6, type: 'triangle' }); navigator.vibrate?.([300, 150, 300, 150, 300]); },
};
const beep = sounds.alarm;
// Nach einem Neuladen mit laufendem Timer: beim nächsten Tippen den Ton wieder freischalten
document.addEventListener('pointerdown', () => { if (S.timers.length) audio(); }, { passive: true });

function tickTimers() {
  const box = document.getElementById('timers');
  const now = Date.now();
  for (const t of S.timers) {
    if (t.pausedAt) continue;
    const left = t.end - now;
    // Vorwarnung 1 Minute vor Ende (nur bei Timern ab 2 Minuten)
    if (!t.rung && !t.warned && left > 0 && left <= 60000 && t.end - t.start >= 120000) {
      t.warned = true; saveTimers(); sounds.warn(); toast(`⏳ ${t.label}: noch 1 Minute`);
    }
    // Alarm am Ende, alle 5 s wiederholt bis zur Reaktion (höchstens 2 Minuten lang)
    if (!t.rung && left <= 0) { t.rung = true; t.lastAlarm = now; saveTimers(); sounds.alarm(); toast(`⏰ ${t.label}: Zeit ist um!`); }
    else if (t.rung && now - (t.lastAlarm || 0) >= 5000 && now - t.end < 120000) { t.lastAlarm = now; saveTimers(); sounds.alarm(); }
  }
  // Fortschrittsbalken des aktuellen Schritts
  document.querySelectorAll('.steptimer').forEach((el) => {
    const t = S.timers.find((x) => x.stepId === +el.dataset.step);
    if (!t) return;
    const left = Math.round(tLeftMs(t) / 1000);
    el.querySelector('.progress i').style.width = `${100 * tFrac(t)}%`;
    el.querySelector('.st-left').textContent = t.rung ? '⏰ Zeit ist um' : t.pausedAt ? `⏸ ${fmtLeft(left)} – pausiert` : `noch ${fmtLeft(left)}`;
    const since = el.querySelector('.st-since'); if (since) since.textContent = timerSince(t);
    el.classList.toggle('ring', t.rung);
    el.classList.toggle('paused', !!t.pausedAt);
  });
  if (S.restFn) S.restFn();
  // Laufende Timer anderer Schritte bleiben auf jeder Seite sichtbar
  if (box) box.replaceChildren(...S.timers.filter((t) => t.stepId == null || t.stepId !== S.curStep).map((t) => {
    const left = Math.round(tLeftMs(t) / 1000);
    const pct = 100 * tFrac(t);
    return h('div', { class: 'runtimer' + (t.rung ? ' ring' : '') + (t.pausedAt ? ' paused' : '') },
      h('div', { class: 'rt-row' },
        h('div', { class: 'rt-label' }, h('b', {}, '⏱ ', t.label), t.text ? h('span', {}, t.text.length > 40 ? t.text.slice(0, 40) + ' …' : t.text) : null),
        h('div', { class: 'rt-left' }, t.rung ? 'Zeit ist um!' : (t.pausedAt ? '⏸ ' : '') + fmtLeft(left))),
      h('div', { class: 'progress' }, h('i', { style: { width: pct + '%' } })),
      h('div', { class: 'rt-since' }, timerSince(t)),
      timerControls(t, null, { dark: true }),
      h('div', { class: 'rt-btns' },
        t.rid && t.page && h('button', { type: 'button', class: 'btn small', onclick: () => { location.hash = `#/r/${t.rid}/kochen/${t.page}`; } }, `→ zu ${t.label}`),
        h('button', { type: 'button', class: 'btn small ghost', onclick: () => { S.timers = S.timers.filter((x) => x !== t); saveTimers(); tickTimers(); } }, t.rung ? 'OK' : '■ Stopp')));
  }));
  clearTimeout(tickTimers.t);
  if (S.timers.length) tickTimers.t = setTimeout(tickTimers, 1000);
}

async function viewCook(id, page) {
  const { recipe: r } = await api('recipe', { params: { id } });
  S.curTitle = r.title;
  keepAwake();
  const last = r.steps.length + 1;
  page = Math.min(Math.max(0, page), last);
  const goto = (p) => { history.replaceState(null, '', `#/r/${id}/kochen/${p}`); viewCook(id, p); };
  const reload = () => viewCook(id, page);
  const anleger = isAnleger();
  let content;
  S.curStep = page >= 1 && page <= r.steps.length ? r.steps[page - 1].id : null;
  // Großer Knopf „Erledigt“ für den aktuellen Schritt
  const doneBtn = (s) => {
    const on = haken(id).steps.includes(s.id);
    return h('button', { type: 'button', class: 'btn' + (on ? ' primary' : ''), onclick: () => {
      if (hakenToggle(id, 'steps', s.id)) stopTimer(s.id);
      reload();
    } }, on ? '✓ Erledigt' : '☐ Als erledigt abhaken');
  };
  // Zeit pro Schritt: Start-Knopf, dann Fortschrittsbalken mit Restzeit
  const timerBox = (s, nr) => {
    if (!s.minutes) return null;
    if (!s.timer) return h('p', { class: 'muted small', style: { margin: '0 0 10px' } }, `⏱ ca. ${s.minutes} Min.`);
    const t = S.timers.find((x) => x.stepId === s.id);
    const rerender = () => { el.replaceWith(timerBox(s, nr)); tickTimers(); };
    const el = h('div', { class: 'steptimer' + (t ? ' running' : ''), 'data-step': s.id },
      h('div', { class: 'st-row' },
        h('span', { class: 'st-left' }, t ? '' : `⏱ Timer ${s.minutes} Min.`),
        t ? h('button', { type: 'button', class: 'btn small', onclick: () => { stopTimer(s.id); reload(); } }, '■ Stopp')
          : h('div', { class: 'row' },
            h('button', { type: 'button', class: 'btn small ghost', title: 'Prüfen, ob der Ton zu hören ist', onclick: () => { sounds.alarm(); } }, '🔔'),
            h('button', { type: 'button', class: 'btn small tomato', onclick: () => {
              startTimer(`Schritt ${nr}`, s.minutes, s.id, { rid: id, page: nr, text: FbText.plain(s.text) });
              reload();
            } }, `▶ Timer · ${s.minutes} Min.`))),
      h('div', { class: 'progress' }, h('i', { style: { width: '0%' } })),
      t && h('div', { class: 'st-since' }, timerSince(t)),
      t && timerControls(t, rerender));
    return el;
  };
  // Restzeit + Fortschrittsbalken in Abschnitten (ein Abschnitt pro Schritt, Breite = Minuten).
  // Ein offener Schritt, nach dem schon Schritte erledigt sind, erscheint als rot markierte Lücke.
  const timed = r.steps.filter((st) => st.minutes);
  const avgMin = timed.length ? timed.reduce((a, st) => a + st.minutes, 0) / timed.length : 1;
  const segs = r.steps.map((st, n) => h('div', { class: 'seg', title: `Schritt ${n + 1}`, style: { flexGrow: String(st.minutes || avgMin) } }, h('i')));
  const restText = h('span');
  const restLine = r.steps.length ? h('div', { class: 'resttime' }, timed.length ? restText : null, h('div', { class: 'segbar' }, segs)) : null;
  S.restFn = restLine ? () => {
    if (!restLine.isConnected) { S.restFn = null; return; }
    const done = haken(id).steps;
    const lastDone = r.steps.reduce((a, st, n) => (done.includes(st.id) ? n : a), -1);
    r.steps.forEach((st, n) => {
      const t = S.timers.find((x) => x.stepId === st.id);
      const isDone = done.includes(st.id);
      const frac = isDone ? 1 : t ? tFrac(t) : 0;
      segs[n].firstChild.style.width = `${Math.round(frac * 100)}%`;
      segs[n].classList.toggle('gap', !isDone && n < lastDone);
      segs[n].classList.toggle('cur', page === n + 1);
    });
    if (!timed.length) return;
    const rest = timed.filter((st) => !done.includes(st.id)).reduce((a, st) => {
      const t = S.timers.find((x) => x.stepId === st.id);
      return a + (t ? tLeftMs(t) / 1000 : st.minutes * 60);
    }, 0);
    const missing = r.steps.length - timed.length;
    const gaps = r.steps.filter((st, n) => !done.includes(st.id) && n < lastDone).length;
    restText.textContent = (rest > 0
      ? `⏱ Noch ca. ${Math.ceil(rest / 60)} Min.${missing ? ` (+ ${missing} Schritt${missing > 1 ? 'e' : ''} ohne Zeitangabe)` : ''}`
      : '✓ Alle Schritte mit Zeitangabe erledigt') + (gaps ? ` · ${gaps} übersprungen` : '');
  } : null;
  // Schritt-Punkte oben: zeigen, was schon abgehakt ist; antippen springt hin
  const dots = h('div', { class: 'dots-cook' },
    h('button', { type: 'button', class: 'dc' + (page === 0 ? ' cur' : '') + ([...r.ingredients.filter((i) => isBag(i) || i.pantry), ...gearItems(r)].every((i) => haken(id).ings.includes(i.id)) ? ' done' : ''),
      title: 'Zutaten', onclick: () => goto(0) }, '🛍'),
    r.steps.map((st, n) => h('button', { type: 'button', class: 'dc' + (page === n + 1 ? ' cur' : '') + (haken(id).steps.includes(st.id) ? ' done' : ''),
      title: `Schritt ${n + 1}`, onclick: () => goto(n + 1) }, haken(id).steps.includes(st.id) ? '✓' : n + 1)));

  if (page === 0) {
    const bag = r.ingredients.filter(isBag);
    const vorrat = r.ingredients.filter((i) => i.pantry);
    const gear = gearItems(r);
    const ing = [...bag, ...vorrat, ...gear];
    const countLine = h('p', { class: 'small', style: { fontWeight: 600 } });
    const updCount = () => {
      const n = ing.filter((i) => haken(id).ings.includes(i.id)).length;
      countLine.textContent = n === ing.length && n ? '✓ Alles da – los geht’s!' : `${n} von ${ing.length} abgehakt`;
      countLine.style.color = n === ing.length && n ? 'var(--gruen-dunkel)' : 'var(--grau)';
    };
    updCount();
    const tick = (i) => {
      const on = haken(id).ings.includes(i.id);
      const lab = h('label', { class: on ? 'got' : '' },
        h('input', { type: 'checkbox', checked: on, onchange: (e) => {
          hakenToggle(id, 'ings', i.id); lab.classList.toggle('got', e.target.checked); updCount();
        } }), h('span', {}, i.amount && h('b', {}, i.amount + ' '), i.name));
      return lab;
    };
    content = [
      h('div', { class: 'kicker' }, r.title), h('h1', {}, 'Alles in der Tüte?'),
      h('p', { class: 'muted' }, 'Abhaken, was da ist – beim Einkauf oder beim Bereitlegen.'),
      h('div', { class: 'checklist' }, bag.map(tick)),
      vorrat.length ? [h('div', { class: 'kicker', style: { color: 'var(--grau)', marginTop: '14px' } }, 'Aus dem Vorrat'),
        h('div', { class: 'checklist' }, vorrat.map(tick))]
        : r.pantry && h('p', { class: 'muted cookx' }, 'Aus dem Vorrat: ', r.pantry),
      gear.length ? [h('div', { class: 'kicker', style: { color: 'var(--grau)', marginTop: '14px' } }, 'Geräte'),
        h('div', { class: 'checklist' }, gear.map(tick))] : null,
      countLine,
      slideshow(r, mediaOf(r, 'zutaten'), { onChange: reload }),
      anleger && [h('div', { class: 'hint' }, '📷 Jetzt ist der beste Moment für das Zutatenfoto: alles nebeneinander, von oben, Tageslicht.'),
        h('div', { class: 'capture' }, captureButtons({ recipe_id: id, slot: 'zutaten' }, reload, { video: false }))],
    ];
  } else if (page <= r.steps.length) {
    const s = r.steps[page - 1];
    content = [
      h('div', { class: 'kicker' }, `Schritt ${page} von ${r.steps.length}`),
      h('div', { class: 'bigtext' + (haken(id).steps.includes(s.id) ? ' stepdone' : '') }, FbText.node(s.text)),
      timerBox(s, page),
      h('div', { class: 'row' }, doneBtn(s)),
      slideshow(r, mediaOf(r, 'step', s.id), { onChange: reload }),
      anleger && h('div', { class: 'capture' }, captureButtons({ recipe_id: id, slot: 'step', step_id: s.id }, reload)),
      anleger && !mediaOf(r, 'step', s.id).some((m) => m.kind === 'image') && h('div', { class: 'hint' },
        'Für die Karte fehlt noch ein Foto von diesem Schritt. Querformat, Hände im Bild wirken lebendig. Für das Reel: 3–5 Sek. Clip im Hochformat.'),
      (() => {
        const has = r.comments.some((c) => c.step_id === s.id);
        return h('div', { class: 'cookc' },
          h('h3', { class: has ? '' : 'first', onclick: (e) => e.currentTarget.parentNode.querySelector('.cbtn:not([hidden])')?.click() },
            has ? 'Anmerkungen' : 'Schreibe den ersten Kommentar zu diesem Schritt'),
          commentBlock(r, s.id, reload, { quick: true }));
      })(),
    ];
  } else {
    content = [
      h('div', { class: 'kicker' }, 'Geschafft'), h('h1', {}, 'Fertig – genießen! 🎉'),
      mediaStrip(r, mediaOf(r, 'cover'), { onChange: reload }),
      anleger && [h('div', { class: 'hint' }, 'Jetzt das Foto für die Karte: fertiges Gericht, schräg von oben oder direkt von oben, Querformat. Und für das Reel das Finale: Teller, erster Bissen.'),
        h('div', { class: 'capture' }, captureButtons({ recipe_id: id, slot: 'cover' }, reload, { video: false }),
          captureButtons({ recipe_id: id, slot: 'szene:finale' }, reload, { photo: false }))],
      h('div', { class: 'cookc' }, h('h3', {}, 'Wie war’s?'), commentBlock(r, null, reload, { quick: false })),
      h('p', {}, h('a', { class: 'btn', href: `#/r/${id}` }, 'Kochmodus beenden')),
    ];
  }

  mount(h('div', { class: 'cook' },
    h('div', { class: 'top' }, h('a', { class: 'btn small ghost', href: `#/r/${id}` }, '✕'), h('span', { class: 'pos' }, r.title)),
    dots,
    h('div', { id: 'timers', class: 'timers' }),
    restLine,
    content,
    h('div', { class: 'nav' },
      h('button', { class: 'btn big', disabled: page === 0, onclick: () => goto(page - 1) }, '←'),
      page < last ? h('button', { class: 'btn primary big', onclick: () => goto(page + 1) }, page === 0 ? 'Los geht’s →' : (page === r.steps.length ? 'Fertig →' : 'Weiter →'))
        : h('a', { class: 'btn primary big', href: `#/r/${id}` }, 'Beenden'))));
  tickTimers();
  if (S.restFn) S.restFn();
  // Wischen zum Blättern
  let x0 = null;
  $app.firstChild.addEventListener('touchstart', (e) => { x0 = e.touches[0].clientX; }, { passive: true });
  $app.firstChild.addEventListener('touchend', (e) => {
    if (x0 == null || e.target.closest('.strip, .slideshow, input, textarea')) return;
    const dx = e.changedTouches[0].clientX - x0; x0 = null;
    if (Math.abs(dx) > 80) goto(dx < 0 ? Math.min(last, page + 1) : Math.max(0, page - 1));
  }, { passive: true });
}

// ============================================================ Shotliste
async function viewShots(id) {
  if (!isAnleger()) { location.hash = `#/r/${id}`; return; }
  const { recipe: r } = await api('recipe', { params: { id } });
  const reload = () => viewShots(id);
  const img = (l) => l.filter((m) => m.kind === 'image');
  const vid = (l) => l.filter((m) => m.kind === 'video');
  const badge = (ok, text) => h('span', { class: 'sbadge' + (ok ? ' ok' : '') }, ok ? '✓ ' : '○ ', text);
  // Ein Eintrag: Status, Titel, Hinweis, vorhandene Fotos/Clips, Aufnahme-Knöpfe
  const shot = ({ status, title, fmt, badges, hint, meta, list, opts, extra }) => h('div', { class: 'shot' },
    h('div', { class: 'st ' + status }, status === 'ok' ? '✓' : status === 'half' ? '◐' : '○'),
    h('div', {},
      h('h3', {}, title, fmt && h('span', { class: 'fmt' }, fmt)),
      badges && h('div', { class: 'sbadges' }, badges),
      h('div', { class: 'muted small' }, hint),
      mediaStrip(r, list, { onChange: reload }),
      extra,
      h('div', { class: 'row', style: { marginTop: '6px' } }, captureButtons(meta, reload, { ...opts, compact: true }))));

  const cardShots = [
    shot({ status: img(mediaOf(r, 'cover')).length ? 'ok' : 'no', title: 'Fertiges Gericht', fmt: 'quer',
      hint: 'Für die Vorderseite der Karte. Schräg oder von oben, Tageslicht, Holzbrett oder heller Teller.',
      meta: { recipe_id: id, slot: 'cover' }, list: mediaOf(r, 'cover'), opts: { video: false } }),
    shot({ status: img(mediaOf(r, 'zutaten')).length ? 'ok' : 'no', title: 'Alle Zutaten', fmt: 'quer',
      hint: 'Alles aus der Tüte nebeneinander auf hellem Untergrund, direkt von oben.',
      meta: { recipe_id: id, slot: 'zutaten' }, list: mediaOf(r, 'zutaten'), opts: { video: false },
      // Ab zwei Fotos: alle zusammen als Collage auf die Karte statt nur des letzten
      extra: img(mediaOf(r, 'zutaten')).length > 1 && h('label', { class: 'collage-opt' },
        h('input', { type: 'checkbox', checked: !!r.zutaten_collage, onchange: async (e) => {
          const on = e.target.checked;
          try {
            await act(() => api('recipe_collage', { body: { id, on } }), on ? 'Karte zeigt alle Zutatenfotos' : 'Karte zeigt nur ein Zutatenfoto');
          } catch { e.target.checked = !on; }
        } }),
        'Alle Fotos zu einem Bild für die Karte zusammenfassen') }),
  ];
  // Pro Schritt Fotos und Clips gemeinsam: Foto (quer) für die Karte, Clip (9:16) fürs Reel
  let stepPhotos = 0, stepClips = 0;
  const stepShots = r.steps.map((st, i) => {
    const list = mediaOf(r, 'step', st.id);
    const hasPhoto = img(list).length > 0, hasClip = vid(list).length > 0;
    stepPhotos += hasPhoto ? 1 : 0; stepClips += hasClip ? 1 : 0;
    return shot({ status: hasPhoto && hasClip ? 'ok' : hasPhoto || hasClip ? 'half' : 'no', title: `Schritt ${i + 1}`,
      badges: [badge(hasPhoto, 'Foto quer · Karte'), badge(hasClip, 'Clip 9:16 · Reel')],
      hint: st.text, meta: { recipe_id: id, slot: 'step', step_id: st.id }, list, opts: {} });
  });
  const scenes = SCENES.map((sc) => {
    const list = mediaOf(r, 'szene:' + sc.key);
    return shot({ status: list.length ? 'ok' : 'no', title: sc.title, fmt: '9:16 hoch', hint: sc.hint,
      meta: { recipe_id: id, slot: 'szene:' + sc.key }, list, opts: { photo: false } });
  });
  const cardDone = cardShots.filter((x) => x.querySelector('.st.ok')).length + stepPhotos;
  const cardTotal = 2 + r.steps.length;
  const extras = mediaOf(r, 'extra');

  mount(
    h('a', { href: `#/r/${id}`, class: 'muted small' }, '← ', r.title),
    h('h1', {}, 'Shotliste'),
    h('div', { class: 'row' }, h('div', { class: 'progress', style: { flex: 1 } }, h('i', { style: { width: `${100 * cardDone / cardTotal}%` } })),
      h('span', { class: 'small' }, `${cardDone}/${cardTotal} Fotos für die Karte · ${stepClips}/${r.steps.length} Clips`)),
    h('div', { class: 'hint' }, 'Am einfachsten beim Kochen im Kochmodus: dort gibt es bei jedem Schritt Foto- und Video-Knöpfe. Hier siehst du, was noch fehlt, und kannst nachliefern. Tippe ein Bild an für Kommentar, Reihenfolge oder anderen Platz.'),
    h('div', { class: 'card' }, h('h2', {}, '📷 Für die Rezeptkarte'), cardShots),
    h('div', { class: 'card' }, h('h2', {}, '🍳 Zubereitung – Fotos & Clips'),
      h('p', { class: 'muted small' }, 'Pro Schritt: ein Foto im Querformat für die Karte und gerne ein kurzer Clip (3–5 Sek., Hochformat) fürs Reel. Beides läuft zusammen in der Diashow des Schritts.'),
      stepShots),
    h('div', { class: 'card storyboard' }, h('h2', {}, '🎬 Reel-Ablauf'),
      h('p', { class: 'muted small' }, 'Hochformat 9:16, je 2–5 Sekunden. Zusammenschneiden direkt im Browser: ', h('a', { href: `#/video/${id}` }, '🎬 Video-Export'), ' – oder alle Clips über „Laden“ herunterladen.'), scenes),
    extras.length ? h('div', { class: 'card' }, h('h2', {}, 'Sonstiges'), h('p', { class: 'muted small' }, 'Ohne festen Platz – antippen, um zuzuordnen.'), mediaStrip(r, extras, { onChange: reload })) : null,
    h('div', { class: 'row', style: { marginTop: '10px' } }, h('a', { class: 'btn primary', href: `#/r/${id}/kochen` }, '🍳 Kochmodus starten')));
}

// ============================================================ Freigaben
async function viewPending() {
  if (!isAnleger()) { location.hash = '#/'; return; }
  const { comments } = await api('pending');
  S.pending = comments.length; renderNav(location.hash);
  const approve = async (ids, msg) => { await act(() => api('comment_approve', { body: { ids } }), msg); viewPending(); };
  const byRecipe = new Map();
  comments.forEach((c) => { if (!byRecipe.has(c.recipe_id)) byRecipe.set(c.recipe_id, []); byRecipe.get(c.recipe_id).push(c); });
  mount(
    h('div', { class: 'row' }, h('h1', {}, 'Freigaben'), h('div', { class: 'spacer' }),
      comments.length > 1 && h('button', { class: 'btn primary', onclick: () => approve(comments.map((c) => c.id), `${comments.length} freigegeben`) }, 'Alle freigeben')),
    h('p', { class: 'muted' }, 'Kommentare von Gästen erscheinen erst öffentlich, wenn sie hier freigegeben sind. Kommentare von angemeldeten Nutzern sind sofort sichtbar.'),
    comments.length ? null : h('div', { class: 'notice ok' }, 'Nichts zu tun – alle Kommentare sind freigegeben. 🎉'),
    [...byRecipe.entries()].map(([rid, list]) => h('div', { class: 'card' },
      h('h2', {}, h('a', { href: `#/r/${rid}` }, list[0].recipe_title)),
      list.map((c) => h('div', { class: 'comment pending' },
        h('div', { class: 'plabel' }, c.step_nr ? `Schritt ${c.step_nr}: ${c.step_text.length > 70 ? c.step_text.slice(0, 70) + ' …' : c.step_text}` : 'Allgemein zum Rezept'),
        h('div', { class: 'ctext' }, c.text),
        h('div', { class: 'meta' }, h('b', {}, c.user_name), fmtDate(c.created_at)),
        h('div', { class: 'row', style: { marginTop: '8px' } },
          h('button', { class: 'btn small primary', onclick: () => approve([c.id], 'Freigegeben') }, '✓ Freigeben'),
          h('button', { class: 'btn small danger', onclick: async () => {
            if (!confirm('Kommentar löschen?')) return;
            await act(() => api('comment_delete', { body: { id: c.id } }), 'Gelöscht'); viewPending();
          } }, 'Löschen')))))));
}

// ============================================================ Preisliste
async function viewProducts() {
  if (!isAnleger()) { location.hash = '#/'; return; }
  const { products } = await api('products');
  S.products = products;
  const filter = h('input', { placeholder: 'Suchen …', type: 'search' });
  const tbody = h('tbody');
  const row = (p) => {
    const name = h('input', { value: p.name }); const price = h('input', { value: p.price == null ? '' : String(p.price).replace('.', ','), inputmode: 'decimal', style: { width: '80px' } });
    const cat = h('input', { value: p.category || '', list: 'cats', style: { width: '120px' } });
    const pack = h('input', { value: p.pack || '', placeholder: p.id ? '' : 'z. B. Glas 350 g', style: { width: '130px' } });
    const saveBtn = h('button', { class: 'btn small', onclick: async () => {
      const r = await act(() => api('product_save', { body: { id: p.id, name: name.value, price: price.value, category: cat.value, pack: pack.value } }), 'Gespeichert');
      p.id = r.id; S.products = null;
    } }, '✓');
    return h('tr', { 'data-name': p.name.toLowerCase() }, h('td', {}, name), h('td', {}, pack), h('td', {}, price), h('td', {}, cat), h('td', {}, saveBtn,
      p.id && h('button', { class: 'btn small danger', onclick: async (e) => {
        if (!confirm(`„${p.name}“ aus der Preisliste löschen?`)) return;
        await act(() => api('product_delete', { body: { id: p.id } })); e.target.closest('tr').remove(); S.products = null;
      } }, '✕')));
  };
  tbody.append(...products.map(row));
  filter.oninput = () => tbody.querySelectorAll('tr').forEach((tr) => { tr.hidden = !(tr.dataset.name || '').includes(filter.value.toLowerCase()); });
  mount(
    h('div', { class: 'row' }, h('h1', {}, 'Preisliste'), h('div', { class: 'spacer' }),
      h('button', { class: 'btn primary', onclick: () => { const tr = row({ id: null, name: '', price: null, category: '', pack: '' }); tbody.prepend(tr); tr.querySelector('input').focus(); } }, '+ Artikel')),
    h('p', { class: 'muted small' }, 'Artikel aus dem Laden. Beim Rezept-Anlegen werden sie vorgeschlagen, Preis und Packung werden übernommen. ',
      'Artikel der Gruppe „Grundausstattung“ (Öl, Salz, Zucker …) setzen alle Rezepte voraus: Sie kommen „Aus dem Vorrat“ und stehen als Hinweis unter der Rezeptliste.'),
    filter,
    h('datalist', { id: 'cats' }, [...new Set(['Grundausstattung', ...products.map((p) => p.category).filter(Boolean)])].map((c) => h('option', { value: c }))),
    h('div', { class: 'card', style: { overflowX: 'auto' } }, h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'Artikel'), h('th', {}, 'Packung'), h('th', {}, 'Preis'), h('th', {}, 'Gruppe'), h('th'))), tbody)));
}

// ============================================================ Nutzer
async function viewUsers() {
  if (!isAnleger()) { location.hash = '#/'; return; }
  const { users } = await api('users');
  const form = (u = { id: null, name: '', email: '', role: 'anschauer' }) => {
    const name = h('input', { value: u.name, required: true }); const email = h('input', { type: 'email', value: u.email, required: true });
    const role = h('select', { value: u.role }, h('option', { value: 'anschauer' }, 'Anschauer – ansehen & kommentieren'), h('option', { value: 'anleger' }, 'Anleger – darf alles'));
    const suggestion = Math.random().toString(36).slice(2, 7) + '-' + Math.random().toString(36).slice(2, 7);
    const pw = h('input', { value: u.id ? '' : suggestion, placeholder: u.id ? 'leer lassen = unverändert' : '', autocomplete: 'new-password' });
    return h('form', { class: 'card form', onsubmit: async (e) => {
      e.preventDefault();
      await act(() => api('user_save', { body: { id: u.id, name: name.value, email: email.value, role: role.value, password: pw.value } }),
        pw.value ? `Gespeichert – Passwort jetzt weitergeben: ${pw.value}` : 'Gespeichert');
      setTimeout(viewUsers, 300);
    } }, h('h2', {}, u.id ? u.name : 'Neue Person einladen'),
      h('div', { class: 'grid2' }, h('label', {}, 'Name', name), h('label', {}, 'E-Mail', email)),
      h('div', { class: 'grid2' }, h('label', {}, 'Rolle', role), h('label', {}, u.id ? 'Neues Passwort' : 'Start-Passwort (weitergeben)', pw)),
      h('div', { class: 'row' }, h('button', { class: 'btn primary' }, 'Speichern'),
        u.id && u.id !== S.me.id && h('button', { type: 'button', class: 'btn danger', onclick: async () => {
          if (!confirm(`${u.name} löschen? Kommentare bleiben stehen.`)) return;
          await act(() => api('user_delete', { body: { id: u.id } }), 'Gelöscht'); viewUsers();
        } }, 'Löschen')));
  };
  mount(h('h1', {}, 'Nutzer'),
    h('p', { class: 'muted' }, 'Anleger können Rezepte anlegen, Fotos/Videos hochladen und alles bearbeiten. Anschauer sehen alles und kommentieren einzelne Schritte.'),
    form(),
    users.map((u) => h('details', { class: 'card' }, h('summary', {}, h('b', {}, u.name), ' ', h('span', { class: 'badge' + (u.role === 'anleger' ? '' : ' grey') }, u.role), ' ', h('span', { class: 'muted small' }, u.email)),
      form(u))));
}

// ============================================================ Hinweis: als App installieren
let installPrompt = null;
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installPrompt = e; scheduleInstallHint(); });
window.addEventListener('appinstalled', () => { installPrompt = null; removeInstallHint(); localStorage.setItem('foodbox-installiert', '1'); });

function isStandalone() {
  return window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
}
function detectPlatform() {
  const ua = navigator.userAgent;
  if (/Instagram|FBAN|FBAV|FB_IAB|Line\/|Snapchat|TikTok/i.test(ua)) return 'inapp';
  const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  if (ios) return 'ios';
  if (/Android/i.test(ua)) return installPrompt ? 'android-prompt' : 'android';
  return null; // Computer: kein Hinweis
}
function removeInstallHint() { document.getElementById('installhint')?.remove(); }

function scheduleInstallHint() {
  clearTimeout(scheduleInstallHint.t);
  scheduleInstallHint.t = setTimeout(maybeShowInstallHint, 2500);
}
function maybeShowInstallHint() {
  const onBrowsePage = /^#\/?$|^#\/r\/\d+$/.test(location.hash || '#/');
  if (!onBrowsePage || isStandalone() || localStorage.getItem('foodbox-installiert')) { removeInstallHint(); return; }
  const until = +localStorage.getItem('foodbox-hinweis-aus') || 0;
  if (Date.now() < until) return;
  const platform = detectPlatform();
  if (platform) renderInstallHint(platform);
}

function renderInstallHint(platform) {
  removeInstallHint();
  const later = () => { localStorage.setItem('foodbox-hinweis-aus', String(Date.now() + 14 * 86400000)); removeInstallHint(); };
  const shareIcon = h('span', { class: 'ios-share', 'aria-label': 'Teilen-Symbol' }, '⬆︎');
  const texts = {
    'android-prompt': ['Food Box als App', 'Auf den Startbildschirm legen – öffnet sich wie eine App, ohne Browserleiste.'],
    android: ['Food Box als App', h('span', {}, 'Im Browser-Menü ', h('b', {}, '⋮'), ' auf ', h('b', {}, '„App installieren“'), ' oder ', h('b', {}, '„Zum Startbildschirm hinzufügen“'), ' tippen.')],
    ios: ['Food Box als App', h('span', {}, 'Unten auf ', shareIcon, ' ', h('b', {}, 'Teilen'), ' tippen, dann ', h('b', {}, '„Zum Home-Bildschirm“'), '.')],
    inapp: ['Im Browser öffnen', h('span', {}, 'Aus dieser App heraus lässt sich Food Box nicht installieren. Über ', h('b', {}, '⋯'), ' oben rechts ', h('b', {}, '„Im Browser öffnen“'), ' wählen.')],
  };
  const [title, text] = texts[platform];
  const box = h('div', { id: 'installhint', class: 'installhint', role: 'dialog', 'aria-label': title },
    h('img', { src: 'icons/icon-192.png', alt: '' }),
    h('div', { class: 'ih-text' }, h('b', {}, title), h('div', {}, text)),
    h('div', { class: 'ih-btns' },
      platform === 'android-prompt' && h('button', { class: 'btn small primary', onclick: async () => {
        const p = installPrompt; installPrompt = null; removeInstallHint();
        if (!p) return;
        p.prompt();
        const choice = await p.userChoice.catch(() => null);
        if (choice && choice.outcome === 'accepted') localStorage.setItem('foodbox-installiert', '1'); else later();
      } }, 'Installieren'),
      h('button', { class: 'btn small ghost', onclick: later }, platform === 'android-prompt' ? 'Später' : 'OK')));
  document.body.append(box);
}

// ============================================================ Neue Version
// Der Server meldet einen Fingerabdruck aller App-Dateien. Ändert er sich (neue Version hochgeladen),
// werden alle Caches gelöscht und die Seite neu geladen. Den ffmpeg-Kern (31 MB) behalten wir.
const VERSION_KEY = 'foodbox-version';
const KEEP_CACHES = ['foodbox-ffmpeg-core'];
async function serverVersion() {
  try {
    const res = await fetch('api.php?action=version', { cache: 'no-store', credentials: 'same-origin' });
    return res.ok ? (await res.json()).version || null : null;
  } catch (e) { return null; } // offline: nichts tun
}
async function applyUpdate(v) {
  localStorage.setItem(VERSION_KEY, v);
  try {
    if (window.caches) await Promise.all((await caches.keys()).filter((k) => !KEEP_CACHES.includes(k)).map((k) => caches.delete(k)));
    if (navigator.serviceWorker) await Promise.all((await navigator.serviceWorker.getRegistrations()).map((r) => r.unregister()));
  } catch (e) { /* trotzdem neu laden */ }
  location.reload();
}
function updateHint(v) {
  if (document.getElementById('updatehint')) return;
  const box = h('div', { id: 'updatehint', class: 'installhint', role: 'dialog', 'aria-label': 'Neue Version' },
    h('img', { src: 'icons/icon-192.png', alt: '' }),
    h('div', { class: 'ih-text' }, h('b', {}, 'Neue Version der Food Box'), h('div', {}, 'Jetzt aktualisieren oder später – beim nächsten Öffnen geschieht es von selbst.')),
    h('div', { class: 'ih-btns' },
      h('button', { class: 'btn small primary', onclick: () => {
        if (S.uploads.length) { toast('Bitte warten, bis der Upload fertig ist.', true); return; }
        box.remove(); applyUpdate(v);
      } }, 'Jetzt aktualisieren'),
      h('button', { class: 'btn small ghost', onclick: () => { checkVersion.later = v; box.remove(); } }, 'Später')));
  document.body.append(box);
}
/** atStart: beim Öffnen der App sofort aktualisieren, sonst nur Hinweis anzeigen. Gibt true zurück, wenn neu geladen wird. */
async function checkVersion(atStart = false) {
  const v = await serverVersion();
  if (!v) return false;
  const known = localStorage.getItem(VERSION_KEY);
  if (!known) { localStorage.setItem(VERSION_KEY, v); return false; } // erster Besuch
  if (known === v || checkVersion.later === v) return false;
  if (atStart && !S.uploads.length) {
    toast('Neue Version – Food Box wird aktualisiert …');
    await sleep(1200);
    await applyUpdate(v);
    return true;
  }
  updateHint(v);
  return false;
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') checkVersion(); });
setInterval(() => { if (document.visibilityState === 'visible') checkVersion(); }, 10 * 60 * 1000);

// ============================================================ Start
(async function boot() {
  checkVersion(true); // nicht abwarten: bei schlechtem WLAN soll die App trotzdem sofort starten
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  try { S.timers = JSON.parse(sessionStorage.getItem('foodbox-timer') || '[]'); } catch (e) { S.timers = []; }
  try {
    const me = await api('me');
    Object.assign(S, { me: me.user, csrf: me.csrf, chunk: me.chunk || S.chunk, maxMb: me.max_mb || S.maxMb, guestName: me.guest_name || '', pending: me.pending || 0 });
  } catch (e) {
    if (e.status === 503) { location.href = 'install.php'; return; }
    mount(h('div', { class: 'notice err' }, e.message));
    return;
  }
  render();
})();
