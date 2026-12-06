'use strict';
/* Baut die Rezeptkarte (wie rezeptkarte/erzeugen.py) aus den Daten der App. */
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const euro = (x) => x.toFixed(2).replace('.', ',') + ' €';
const LANG_AB = 6;

function seiten(r) {
  const core = r.ingredients.filter((i) => !i.optional);
  const opt = r.ingredients.filter((i) => i.optional);
  const summe = core.reduce((s, i) => s + (i.price || 0), 0);
  const fehlt = core.some((i) => i.price == null);
  const vs = fehlt ? 'ab' : 'ca.';
  const lang = core.length > LANG_AB ? ' lang' : '';
  const bild = (slot, stepId) => r.media.filter((m) => m.kind === 'image' && m.slot === slot && (stepId == null || m.step_id === stepId));
  const cover = bild('cover').pop();
  const zutatenBild = bild('zutaten').pop();
  const preis = (i) => i.price_text ? `<span class="menge">${esc(i.price_text)}</span>`
    : i.price == null ? '<span class="menge fehlt">Preis fehlt</span>' : `<span class="menge">${euro(i.price)}</span>`;
  const held = cover
    ? `<div class="held"><img class="foto" src="${esc(cover.url)}" alt="">`
    : `<div class="held ohne-foto" style="--akzent:${esc(r.accent || '#6f9a3b')}"><div class="foto-fehlt">Foto vom fertigen Gericht<br>(beim Testkochen aufnehmen)</div>`;
  let qr = '<img src="bilder/logo.png" alt="" style="opacity:.25">';
  let qrText = '<b>Video folgt</b>Link in der App eintragen.';
  if (r.video_url) {
    try { qr = QR.svg(r.video_url); qrText = '<b>Zum Video scannen</b>Schritt für Schritt mitkochen.'; } catch (e) { qrText = '<b>Link zu lang</b>' + esc(e.message); }
  }
  const tipps = Object.entries(r.group_tips || {});
  const fussnote = '* Schätzwert ohne optionale Zutaten · Preise Stand ' + new Date().toLocaleDateString('de-DE', { month: '2-digit', year: 'numeric' })
    + (fehlt ? ' · Summe ohne die rot markierten Zutaten' : '');
  const schritte = r.steps.slice(0, 6).map((s, i) => {
    const b = bild('step', s.id)[0];
    return `<div class="schritt"><div class="platzhalter foto${b ? ' mit-bild' : ''}">${b ? `<img src="${esc(b.url)}" alt="">` : `Foto Schritt ${i + 1}`}</div>
      <div class="nr">${i + 1}</div><p>${esc(s.text)}</p></div>`;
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
      <div class="fakt"><div class="wert">${vs} ${euro(summe / (r.portions || 4))}</div><div class="label">pro Portion</div></div>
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
        ${r.pantry ? `<div class="vorrat">Aus dem Vorrat: ${esc(r.pantry)}</div>` : ''}
        ${opt.length ? `<div class="optional"><div class="kicker">Optional dazu</div><ul>${opt.map((i) => `<li><span>${esc(i.name)}</span>${preis(i)}</li>`).join('')}</ul></div>` : ''}
      </div>
      <div class="platzhalter zutatenfoto${zutatenBild ? ' mit-bild' : ''}">${zutatenBild ? `<img src="${esc(zutatenBild.url)}" alt="">` : 'Foto aller Zutaten<br>(beim Testkochen<br>aufnehmen)'}</div>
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
      <div class="zielgruppen">${tipps.map(([g, t]) => `<div class="zg"><div class="titel">${esc(g)}</div><p>${esc(t)}</p></div>`).join('')}</div>
    </div>
    <div class="kasten tipp-variante">
      <div class="kicker" style="color:var(--tomate)">Variationen</div>
      <h3>Mal anders</h3>
      <ul>${r.variations.map((v) => `<li><b>${esc(v.title)}:</b> ${esc(v.text)}</li>`).join('')}</ul>
    </div>
  </div>
</section>`;
}

(async () => {
  const id = new URLSearchParams(location.search).get('id');
  const box = document.getElementById('karte');
  try {
    const res = await fetch('api.php?action=recipe&id=' + encodeURIComponent(id), { credentials: 'same-origin' });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Fehler ' + res.status);
    document.title = 'Rezeptkarte – ' + data.recipe.title;
    box.innerHTML = seiten(data.recipe);
    if (data.recipe.steps.length > 6) {
      box.insertAdjacentHTML('afterbegin', '<p style="text-align:center;font-family:sans-serif;color:#c8402e">Die Karte zeigt nur die ersten 6 Schritte.</p>');
    }
    await bilderGeladen(box);
    pdfBereit(data.recipe);
  } catch (e) {
    box.innerHTML = `<p style="text-align:center;font-family:sans-serif">${esc(e.message)} – <a href="./">zur App</a></p>`;
    document.getElementById('pdf-status').textContent = '';
  }
})();

/* ---------- PDF-Export: jede Seite in 300 dpi rendern, als A4 quer ohne Ränder ins PDF ---------- */
const DPI = 300;

function bilderGeladen(root) {
  return Promise.all([...root.querySelectorAll('img')].map((img) => img.complete ? null
    : new Promise((ok) => { img.addEventListener('load', ok, { once: true }); img.addEventListener('error', ok, { once: true }); })));
}

function dateiname(r) {
  const t = String(r.title || 'Rezept').normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/ß/g, 'ss').replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '');
  return `Rezeptkarte${r.nr ? '-' + r.nr : ''}-${t || 'Rezept'}.pdf`;
}

let pdfCache = null; // { blob } – nur einmal rendern, solange die Seite offen ist

async function pdfErzeugen(r, status) {
  if (pdfCache) return pdfCache;
  const seiten = [...document.querySelectorAll('#karte .seite')];
  if (!seiten.length) throw new Error('Keine Karte gefunden');
  if (!window.jspdf || !window.modernScreenshot) throw new Error('PDF-Bibliothek nicht geladen');
  document.body.classList.add('export'); // Bildschirm-Zoom aus, damit 1 mm wirklich 1 mm ist
  try {
    const pdf = new window.jspdf.jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4', compress: true });
    pdf.setProperties({ title: 'Rezeptkarte – ' + r.title, subject: r.subtitle || '', creator: 'Food Box' });
    for (let i = 0; i < seiten.length; i++) {
      status(`Seite ${i + 1} von ${seiten.length} wird gerendert …`);
      const canvas = await window.modernScreenshot.domToCanvas(seiten[i], {
        scale: DPI / 96,
        backgroundColor: '#fbf7ef',
        style: { margin: '0', boxShadow: 'none' },
      });
      if (i > 0) pdf.addPage('a4', 'landscape');
      pdf.addImage(canvas.toDataURL('image/jpeg', 0.92), 'JPEG', 0, 0, 297, 210, undefined, 'FAST');
      canvas.width = canvas.height = 0; // Speicher sofort freigeben (wichtig auf iPhones)
    }
    pdfCache = { blob: pdf.output('blob'), name: dateiname(r) };
    return pdfCache;
  } finally {
    document.body.classList.remove('export');
  }
}

function pdfBereit(r) {
  const laden = document.getElementById('pdf-laden');
  const drucken = document.getElementById('pdf-drucken');
  const statusEl = document.getElementById('pdf-status');
  const status = (t) => { statusEl.textContent = t; };
  const sperren = (an) => { laden.disabled = drucken.disabled = an; };
  status('A4 quer · 300 dpi');
  sperren(false);

  laden.onclick = async () => {
    sperren(true);
    try {
      const { blob, name } = await pdfErzeugen(r, status);
      const url = URL.createObjectURL(blob);
      const a = Object.assign(document.createElement('a'), { href: url, download: name });
      document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
      status(`Fertig: ${name}`);
    } catch (e) { status('Fehler: ' + e.message); }
    sperren(false);
  };

  drucken.onclick = async () => {
    const fenster = window.open('', '_blank'); // sofort öffnen, sonst blockt der Popup-Blocker
    if (fenster) fenster.document.write('<p style="font-family:sans-serif;text-align:center;margin-top:40vh">PDF wird erstellt …</p>');
    sperren(true);
    try {
      const { blob } = await pdfErzeugen(r, status);
      const url = URL.createObjectURL(blob);
      if (fenster) fenster.location.href = url; else location.href = url;
      status('PDF geöffnet – dort drucken (Größe: 100 % / „Tatsächliche Größe“)');
    } catch (e) { if (fenster) fenster.close(); status('Fehler: ' + e.message); }
    sperren(false);
  };
}
