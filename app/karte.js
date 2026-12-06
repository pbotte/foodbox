'use strict';
/* Baut die Rezeptkarte (wie rezeptkarte/erzeugen.py) aus den Daten der App. */
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const euro = (x) => x.toFixed(2).replace('.', ',') + ' €';
const LANG_AB = 6;

function seiten(r) {
  // In der Tüte = weder optional noch aus dem Vorrat
  const core = r.ingredients.filter((i) => !i.optional && !i.pantry);
  const opt = r.ingredients.filter((i) => i.optional);
  const summe = core.reduce((s, i) => s + (i.price || 0), 0);
  // Verbrauch: bei großen Packungen zählt pro Portion nur der genutzte Anteil
  const verbraucht = core.reduce((s, i) => s + (i.price || 0) * (i.share ?? 100) / 100, 0);
  const anteilig = core.some((i) => i.share != null);
  const vorrat = r.ingredients.filter((i) => i.pantry).map((i) => [i.amount, i.name].filter(Boolean).map(esc).join(' ')).join(', ') || esc(r.pantry || '');
  const reste = (r.leftovers || []).map((l) => `<b>${esc(l.name)}</b> passt auch in: ${l.recipes.map((x) => esc(x.nr ? `Rezept ${x.nr} ${x.title}` : x.title)).join(', ')}`);
  const fehlt = core.some((i) => i.price == null);
  const vs = fehlt ? 'ab' : 'ca.';
  const lang = core.length > LANG_AB ? ' lang' : '';
  const bild = (slot, stepId) => r.media.filter((m) => m.kind === 'image' && m.slot === slot && (stepId == null || m.step_id === stepId));
  const cover = bild('cover').pop();
  const zutatenBilder = bild('zutaten');
  const zutatenBild = zutatenBilder[zutatenBilder.length - 1];
  // Collage: bis zu 4 Fotos in der Reihenfolge der Shotliste; sonst nur das letzte Foto
  const collage = r.zutaten_collage && zutatenBilder.length > 1 ? zutatenBilder.slice(0, 4) : null;
  const zutatenFoto = collage
    ? `<div class="platzhalter zutatenfoto mit-bild collage n${collage.length}">${collage.map((m) => `<img src="${esc(m.url)}" alt="">`).join('')}</div>`
    : `<div class="platzhalter zutatenfoto${zutatenBild ? ' mit-bild' : ''}">${zutatenBild ? `<img src="${esc(zutatenBild.url)}" alt="">` : 'Foto aller Zutaten<br>(beim Testkochen<br>aufnehmen)'}</div>`;
  const packung = (i) => i.pack ? esc(i.pack) + ' · ' : '';
  const preis = (i) => i.price_text ? `<span class="menge">${packung(i)}${esc(i.price_text)}</span>`
    : i.price == null ? `<span class="menge fehlt">${packung(i)}Preis fehlt</span>` : `<span class="menge">${packung(i)}${euro(i.price)}</span>`;
  const held = cover
    ? `<div class="held"><img class="foto" src="${esc(cover.url)}" alt="">`
    : `<div class="held ohne-foto" style="--akzent:${esc(r.accent || '#6f9a3b')}"><div class="foto-fehlt">Foto vom fertigen Gericht<br>(beim Testkochen aufnehmen)</div>`;
  let qr = '<img src="bilder/logo.png" alt="" style="opacity:.25">';
  let qrText = '<b>Video folgt</b>Link in der App eintragen.';
  if (r.video_url) {
    try { qr = QR.svg(r.video_url); qrText = '<b>Zum Video scannen</b>Schritt für Schritt mitkochen.'; } catch (e) { qrText = '<b>Link zu lang</b>' + esc(e.message); }
  }
  const tipps = Object.entries(r.group_tips || {});
  const fussnote = '* Schätzwert ohne optionale Zutaten' + (anteilig ? ', pro Portion nur der verbrauchte Teil großer Packungen' : '') + ' · Preise Stand ' + new Date().toLocaleDateString('de-DE', { month: '2-digit', year: 'numeric' })
    + (fehlt ? ' · Summe ohne die rot markierten Zutaten' : '');
  const schritte = r.steps.slice(0, 6).map((s, i) => {
    const b = bild('step', s.id)[0];
    return `<div class="schritt"><div class="platzhalter foto${b ? ' mit-bild' : ''}">${b ? `<img src="${esc(b.url)}" alt="">` : `Foto Schritt ${i + 1}`}</div>
      <div class="nr">${i + 1}</div><div class="text">${FbText.flach(s.text)}</div></div>`;
  }).join('');
  const fertig = `<div class="schritt${cover ? ' fertig' : ''}"><div class="platzhalter foto">${cover ? `<img src="${esc(cover.url)}" alt="">` : 'Foto fertiges Gericht'}</div>
    <div class="nr" style="background:var(--gruen)">✓</div><p><b>Fertig – genießen!</b></p></div>`;
  const extra = r.steps.length < 6 || r.steps.length === 6
    ? `<div class="schritt"><div class="platzhalter foto">Platz für ein<br>Tüten-/Team-Foto</div><div class="nr" style="background:var(--grau)">+</div><p>Foto vom Essen? Markiere uns auf Instagram.</p></div>` : '';
  const zeit = [r.prep_time && `<b>${esc(r.prep_time)}</b> Vorbereitung`, r.cook_time && `<b>${esc(r.cook_time)}</b> ${esc(r.cook_label || '')}`].filter(Boolean).join(' · ')
    + (r.equipment ? `<br>${esc(r.equipment)}` : '');

  return `
<section class="seite vorne">
  ${held}
    <div class="logo"><img src="bilder/logo.png" alt="Logo"></div>
    <div class="band">
      <div class="kicker">Food Box${r.nr ? ' · Rezept ' + esc(r.nr) : ''}</div>
      <h1>${esc(r.title)}</h1>
      <div class="unterzeile">${esc(r.subtitle)}</div>
    </div>
  </div>
  <div class="infos${lang}">
    <div class="fakten">
      <div class="fakt preis"><div class="wert">${vs} ${euro(summe)}</div><div class="label">Tüte gesamt</div></div>
      <div class="fakt"><div class="wert">${esc(r.portions)}</div><div class="label">Portionen</div></div>
      <div class="fakt"><div class="wert">${vs} ${euro(verbraucht / (r.portions || 4))}</div><div class="label">pro Portion${anteilig ? '*' : ''}</div></div>
      <div class="fakt"><div class="wert">${esc(r.duration || '–')}</div><div class="label">Gesamtzeit</div></div>
      <div class="fakt"><div class="wert">${esc(r.style || '–')}</div><div class="label">Stil</div></div>
      <div class="fakt"><div class="wert">${esc(r.kcal || '–')}</div><div class="label">kcal / Portion*</div></div>
    </div>
    <div class="passt">Passt für: ${r.target_groups.map((g) => `<span>${esc(g)}</span>`).join('')}</div>
    <div class="zutaten-block">
      <div class="zutaten${lang}">
        <div class="kicker">In der Tüte</div>
        <h2>Gute Zutaten</h2>
        <ul>${core.map((i) => `<li><span><b>${esc(i.amount)}</b> ${esc(i.name)}</span>${preis(i)}</li>`).join('')}</ul>
        ${vorrat ? `<div class="vorrat">Aus dem Vorrat: ${vorrat}</div>` : ''}
        ${reste.length ? `<div class="vorrat reste">Rest übrig? ${reste.join(' · ')}</div>` : ''}
        ${opt.length ? `<div class="optional"><div class="kicker">Optional dazu</div><ul>${opt.map((i) => `<li><span>${esc(i.name)}</span>${preis(i)}</li>`).join('')}</ul></div>` : ''}
      </div>
      ${zutatenFoto}
    </div>
    <div class="fuss">
      <div class="qr">${qr}</div>
      <div class="text">${qrText}</div>
    </div>
    <div class="fussnote">${fussnote}</div>
  </div>
</section>
<section class="seite hinten">
  <div class="kopf">
    <div><div class="kicker">${esc(r.title)} · ${esc(r.portions)} Portionen</div><h2>So geht’s</h2></div>
    <div class="zeit">${zeit}</div>
  </div>
  <div class="schritte">${schritte}${fertig}${extra}</div>
  <div class="unten">
    <div class="kasten">
      <div class="kicker">Für jede Runde</div>
      <h3>Passend gemacht</h3>
      <div class="zielgruppen">${tipps.map(([g, t]) => `<div class="zg"><div class="titel">${esc(g)}</div><div class="text">${FbText.html(t)}</div></div>`).join('')}</div>
    </div>
    <div class="kasten tipp-variante">
      <div class="kicker" style="color:var(--tomate)">Variationen</div>
      <h3>Mal anders</h3>
      <ul>${r.variations.map((v) => `<li><b>${esc(v.title)}:</b> ${FbText.html(v.text)}</li>`).join('')}</ul>
    </div>
  </div>
</section>`;
}

const hinweis = (html) => { const el = document.getElementById('hinweis'); if (el) el.innerHTML = html; };
// Nie stumm hängen bleiben: unerwartete Fehler auf der Seite zeigen
window.addEventListener('error', (e) => hinweis(`Fehler: ${esc(e.message)} – <a href="./">zur App</a>`));
window.addEventListener('unhandledrejection', (e) => hinweis(`Fehler: ${esc(e.reason?.message || e.reason)} – <a href="./">zur App</a>`));

(async () => {
  const id = new URLSearchParams(location.search).get('id');
  try {
    const res = await fetch('api.php?action=recipe&id=' + encodeURIComponent(id), { credentials: 'same-origin' });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Fehler ' + res.status);
    const r = data.recipe;
    document.title = 'Rezeptkarte – ' + r.title;
    const box = document.getElementById('karte');
    box.innerHTML = seiten(r);
    await bilderGeladen(box);
    einpassen(box);
    const blob = await pdfErzeugen(r, box);
    box.remove();
    await pdfZeigen(blob, r);
  } catch (e) {
    hinweis(`${esc(e.message)} – <a href="./">zur App</a>`);
  }
})();

/* ---------- PDF: jede Seite in 300 dpi rendern, als A4 quer ohne Ränder ins PDF ---------- */
const DPI = 300;

function bilderGeladen(root) {
  return Promise.all([...root.querySelectorAll('img')].map((img) => img.complete ? null
    : new Promise((ok) => { img.addEventListener('load', ok, { once: true }); img.addEventListener('error', ok, { once: true }); })));
}

/* Passt die Rückseite nicht auf A4, schrittweise kompakter setzen (kleinere Schrift, niedrigere Fotos) */
function einpassen(box) {
  const s = box.querySelector('.hinten');
  const unten = s?.querySelector('.unten');
  if (!unten) return;
  // passt, solange der untere Kasten innerhalb des Seitenrands endet
  const passt = () => unten.getBoundingClientRect().bottom <= s.getBoundingClientRect().bottom - parseFloat(getComputedStyle(s).paddingBottom) + 1;
  for (const stufe of ['eng', 'enger']) {
    if (passt()) return;
    s.classList.add(stufe);
  }
}

async function pdfErzeugen(r, box) {
  const seiten = [...box.querySelectorAll('.seite')];
  if (!window.jspdf || !window.modernScreenshot) throw new Error('PDF-Bibliothek nicht geladen');
  const pdf = new window.jspdf.jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4', compress: true });
  pdf.setProperties({ title: 'Rezeptkarte – ' + r.title, subject: r.subtitle || '', creator: 'Food Box' });
  for (let i = 0; i < seiten.length; i++) {
    hinweis(`Rezeptkarte wird als PDF erstellt … (Seite ${i + 1} von ${seiten.length})`);
    const canvas = await window.modernScreenshot.domToCanvas(seiten[i], {
      scale: DPI / 96,
      backgroundColor: '#fbf7ef',
      style: { margin: '0', boxShadow: 'none' },
    });
    if (i > 0) pdf.addPage('a4', 'landscape');
    pdf.addImage(canvas.toDataURL('image/jpeg', 0.92), 'JPEG', 0, 0, 297, 210, undefined, 'FAST');
    canvas.width = canvas.height = 0; // Speicher sofort freigeben (wichtig auf iPhones)
  }
  return pdf.output('blob');
}

function dateiname(r) {
  const t = String(r.title || 'Rezept').normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/ß/g, 'ss').replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '');
  return `Rezeptkarte${r.nr ? '-' + r.nr : ''}-${t || 'Rezept'}.pdf`;
}

// Damit auch der erste Aufruf (direkt per Link) künftig über den Service Worker läuft
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});

// Safari und alle Browser auf iPhone/iPad (WebKit) öffnen PDFs vom Service Worker nicht – dort eingebettet zeigen
const WEBKIT = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  || (/AppleWebKit/.test(navigator.userAgent) && !/Chrome|Chromium|CriOS|Edg|Android/.test(navigator.userAgent));

function pdfEinbetten(blob) {
  if (document.getElementById('pdf')) return;
  const frame = Object.assign(document.createElement('iframe'), { id: 'pdf', src: URL.createObjectURL(blob), title: document.title });
  document.body.append(frame);
  document.getElementById('hinweis')?.remove();
}

async function pdfZeigen(blob, r) {
  // Bevorzugt (Chrome, Firefox, Edge, Android): der Service Worker liefert das PDF unter einer echten Adresse aus.
  // Dann öffnet es der Browser im eigenen PDF-Viewer, mit richtigem Dateinamen.
  const sw = navigator.serviceWorker;
  if (!WEBKIT && sw && sw.controller && !new URLSearchParams(location.search).has('seite')) {
    try {
      const url = new URL(`karte-pdf/${encodeURIComponent(dateiname(r))}?id=${r.id}`, location.href).href;
      await caches.delete('foodbox-karte-pdf'); // nur das zuletzt erzeugte PDF aufheben
      const cache = await caches.open('foodbox-karte-pdf');
      await cache.put(url, new Response(blob, { headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `inline; filename="${dateiname(r)}"`,
        'Cache-Control': 'no-store',
      } }));
      // Sicherheitsnetz: klappt der Sprung nicht, nach 3 s doch eingebettet zeigen
      let weg = false;
      addEventListener('pagehide', () => { weg = true; }, { once: true });
      setTimeout(() => { if (!weg) pdfEinbetten(blob); }, 3000);
      location.replace(url);
      return;
    } catch (e) { /* weiter mit dem eingebetteten PDF */ }
  }
  if (WEBKIT) {
    // iOS-Safari zeigt PDFs im iframe oft gar nicht (graue Fläche) – das PDF direkt als Seite öffnen,
    // dann erscheint Safaris eigener PDF-Viewer mit allen Seiten und Teilen-Knopf.
    let weg = false;
    addEventListener('pagehide', () => { weg = true; }, { once: true });
    setTimeout(() => { if (!weg) pdfEinbetten(blob); }, 3000);
    location.replace(URL.createObjectURL(blob));
    return;
  }
  pdfEinbetten(blob);
}
