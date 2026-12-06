'use strict';
/* Einfache Textformatierung für Rezepttexte (Schritte, Tipps, Variationen) – ein kleines Markdown-Subset:
     Zeilenumbruch bleibt erhalten, Leerzeile = neuer Absatz
     "- " / "* " / "• " am Zeilenanfang = Aufzählung, "1. " / "1) " = Nummerierung
     **fett**, *kursiv* oder _kursiv_
   Gespeichert wird immer der Rohtext. Es wird erst escaped, dann formatiert – HTML aus der Eingabe wirkt nie. */
const FbText = (() => {
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const UL = /^\s*[-*•]\s+(.*)$/;
  const OL = /^\s*(\d{1,3})[.)]\s+(.*)$/;

  // Inline auf bereits escaptem Text (ohne Lookbehind – läuft auch auf älteren iPhones)
  const BOTH = /\*\*\*(\S(?:.*?\S)?)\*\*\*/g;
  const BOLD = /\*\*(\S(?:.*?\S)?)\*\*/g;
  const STAR = /(^|[^\w*])\*([^\s*](?:.*?[^\s*])?)\*(?![\w*])/g;
  const UNDER = /(^|[^\w])_(\S(?:.*?\S)?)_(?!\w)/g;
  const inline = (s, strip) => s
    .replace(BOTH, strip ? '$1' : '<strong><em>$1</em></strong>')
    .replace(BOLD, strip ? '$1' : '<strong>$1</strong>')
    .replace(STAR, strip ? '$1$2' : '$1<em>$2</em>')
    .replace(UNDER, strip ? '$1$2' : '$1<em>$2</em>');

  function blocks(text) {
    const out = [];
    let cur = null;
    for (const line of String(text ?? '').replace(/\r\n?/g, '\n').split('\n')) {
      let m;
      if ((m = line.match(UL))) {
        if (cur?.type !== 'ul') out.push(cur = { type: 'ul', items: [] });
        cur.items.push(m[1]);
      } else if ((m = line.match(OL))) {
        if (cur?.type !== 'ol') out.push(cur = { type: 'ol', start: +m[1], items: [] });
        cur.items.push(m[2]);
      } else if (!line.trim()) {
        cur = null;
      } else if (cur && cur.type !== 'p' && /^\s+\S/.test(line)) {
        cur.items[cur.items.length - 1] += '\n' + line.trim(); // eingerückt = gehört zum Listenpunkt
      } else {
        if (cur?.type !== 'p') out.push(cur = { type: 'p', lines: [] });
        cur.lines.push(line.trim());
      }
    }
    return out;
  }

  const lines = (s) => s.split('\n').map((l) => inline(esc(l))).join('<br>');

  /* HTML-String. Besteht der Text nur aus einem Absatz, kommt er ohne <p> zurück (passt dann inline). */
  function html(text) {
    const bs = blocks(text);
    if (bs.length === 1 && bs[0].type === 'p') return lines(bs[0].lines.join('\n'));
    return bs.map((b) => b.type === 'p' ? `<p>${lines(b.lines.join('\n'))}</p>`
      : `<${b.type}${b.type === 'ol' && b.start !== 1 ? ` start="${b.start}"` : ''}>${b.items.map((i) => `<li>${lines(i)}</li>`).join('')}</${b.type}>`).join('');
  }

  /* Wie html(), aber Aufzählungen laufen als Fließtext im Satz weiter (für die gedruckte Rezeptkarte, spart Platz):
     "Sauce: / - 5 EL Nussbutter, / - 7 EL Sojasauce / und glatt rühren" → "Sauce: 5 EL Nussbutter, 7 EL Sojasauce und glatt rühren" */
  function flach(text) {
    const paras = [];
    let prev = null;
    const anhaengen = (s) => { const p = paras[paras.length - 1]; p[p.length - 1] += ' ' + s; };
    for (const b of blocks(text)) {
      if (b.type === 'p') {
        if (prev && prev !== 'p') { anhaengen(b.lines[0]); paras[paras.length - 1].push(...b.lines.slice(1)); }
        else paras.push([...b.lines]);
      } else {
        const s = b.items.map((x, i) => (b.type === 'ol' ? `${b.start + i}. ` : '')
          + x.replace(/\s*\n\s*/g, ' ').trim().replace(/[,;]$/, '')).join(', ');
        if (prev) anhaengen(s); else paras.push([s]);
      }
      prev = b.type;
    }
    if (paras.length === 1) return lines(paras[0].join('\n'));
    return paras.map((p) => `<p>${lines(p.join('\n'))}</p>`).join('');
  }

  /* Für die App: ein <span>/<div class="fbtext"> mit dem formatierten Text. */
  function node(text, tag) {
    const el = document.createElement(tag || 'div');
    el.className = 'fbtext';
    el.innerHTML = html(text);
    return el;
  }

  /* Ohne Formatierungszeichen, eine Zeile – für Timer, Titel, Vorschauen. */
  function plain(text) {
    const t = blocks(text).map((b) => b.type === 'p' ? b.lines.join(' ')
      : b.items.map((x, i) => (b.type === 'ol' ? `${b.start + i}. ` : '• ') + x.replace(/\n/g, ' ')).join(' '))
      .join(' ');
    return inline(t, true);
  }

  /* Knopfleiste über einem Textfeld: B, I, •, 1. – arbeitet auf der Auswahl. */
  function toolbar(ta) {
    const fire = () => ta.dispatchEvent(new Event('input', { bubbles: true }));
    const wrap = (mark) => {
      const { selectionStart: a, selectionEnd: b, value: v } = ta;
      const sel = v.slice(a, b) || 'Text';
      const pre = /\w/.test(v[a - 1] || '') ? ' ' : ''; // direkt hinter einem Wort greift die Markierung nicht
      ta.setRangeText(pre + mark + sel + mark, a, b, 'select');
      ta.setSelectionRange(a + pre.length + mark.length, a + pre.length + mark.length + sel.length);
      ta.focus(); fire();
    };
    const list = (ordered) => {
      const v = ta.value;
      const a = v.lastIndexOf('\n', ta.selectionStart - 1) + 1;
      let b = v.indexOf('\n', Math.max(ta.selectionEnd - (ta.selectionEnd > ta.selectionStart && v[ta.selectionEnd - 1] === '\n' ? 1 : 0), a));
      if (b < 0) b = v.length;
      const ls = v.slice(a, b).split('\n');
      const isList = ls.every((l) => (ordered ? OL : UL).test(l));
      const neu = ls.map((l, i) => {
        const bare = l.replace(UL, '$1').replace(OL, '$2');
        return isList ? bare : (ordered ? `${i + 1}. ` : '- ') + bare;
      }).join('\n');
      ta.setRangeText(neu, a, b, 'end');
      ta.focus(); fire();
    };
    const btn = (label, title, fn, style) => {
      const b = document.createElement('button');
      b.type = 'button'; b.title = title; b.setAttribute('aria-label', title); b.textContent = label;
      if (style) b.style.cssText = style;
      b.addEventListener('mousedown', (e) => e.preventDefault()); // Auswahl im Textfeld behalten
      b.addEventListener('click', fn);
      return b;
    };
    const bar = document.createElement('div');
    bar.className = 'fmtbar';
    bar.append(
      btn('B', 'Fett (**Text**)', () => wrap('**'), 'font-weight:700'),
      btn('I', 'Kursiv (*Text*)', () => wrap('*'), 'font-style:italic;font-family:Georgia,serif'),
      btn('•', 'Aufzählung (- am Zeilenanfang)', () => list(false)),
      btn('1.', 'Nummerierung (1. am Zeilenanfang)', () => list(true)),
    );
    return bar;
  }

  return { html, flach, node, plain, toolbar, esc };
})();
if (typeof module !== 'undefined') module.exports = FbText;
