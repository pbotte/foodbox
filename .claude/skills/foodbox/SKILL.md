---
name: foodbox
description: Pflegt die eigene Food-Box-Rezeptseite per API – Rezepte anlegen/ändern/veröffentlichen, Preise der Laden-Preisliste, Kommentare freigeben/schreiben, Fotos und Videos hochladen, Bildkommentare und Reihenfolge. Verwenden, wenn der Nutzer im Chat etwas an Food-Box-Rezepten, Preisen, Kommentaren oder Medien ändern oder abfragen möchte.
---

# Food Box per API pflegen

Alles läuft über das Werkzeug `cli/foodbox.py` in diesem Repository (nur Python-Standardbibliothek):

```bash
python3 cli/foodbox.py <befehl> …
```

## Zugang

- Der API-Schlüssel liegt in `~/.config/foodbox/token` und wird vom Werkzeug selbst gelesen. **Niemals** die Datei lesen, ausgeben oder den Schlüssel in Befehle, Dateien oder den Chat schreiben.
- Fehlt der Schlüssel (Fehlermeldung „Kein API-Schlüssel gefunden“), dem Nutzer sagen: In der App unter *Mein Konto → API-Zugang* einen Schlüssel anlegen, „Kopieren“ tippen und im Terminal ausführen:
  `mkdir -p ~/.config/foodbox && pbpaste > ~/.config/foodbox/token && chmod 600 ~/.config/foodbox/token`
- Adresse der Seite: `~/.config/foodbox/url` oder `FOODBOX_URL`. Fehlt sie, den Nutzer bitten, sie einmalig einzutragen:
  `mkdir -p ~/.config/foodbox && echo https://www.example.org > ~/.config/foodbox/url`
- Der Schlüssel hat die Rechte des Kontos, für das er angelegt wurde (Anleger = alles).

## Befehle

| Zweck | Befehl |
|---|---|
| Wer bin ich | `me` |
| Rezeptliste | `recipes` |
| Rezept lesen (kurz) | `recipe ID --summary` |
| Rezept als JSON | `recipe ID > /tmp/r.json` |
| Rezept speichern | `save /tmp/r.json` (ersetzt Zutaten und Schritte komplett) |
| Neues Rezept | `new /tmp/neu.json` (immer als Entwurf) |
| Veröffentlichen / zurück | `publish ID` / `unpublish ID` |
| Rezept löschen | `delete-recipe ID` |
| Preisliste | `products [--search TEXT]` |
| Preis setzen/anlegen | `product-set "Name" 2,49 [--category Gruppe] [--pack "Glas 350 g"] [--id N]` |
| Artikel löschen | `product-delete ID` |
| Kommentare zur Freigabe | `pending` |
| Freigeben | `approve ID [ID …]` |
| Kommentar schreiben | `comment REZEPT_ID "Text" [--step N]` |
| Kommentar erledigt / löschen | `comment-done ID [--undo]` / `comment-delete ID` |
| Medien eines Rezepts | `media REZEPT_ID` |
| Foto/Video hochladen | `upload REZEPT_ID datei.jpg --step N [--caption "…"]` oder `--slot cover\|zutaten\|extra\|szene:uhr` |
| Bildkommentar | `media-caption MEDIUM_ID "Text"` |
| Video beschneiden | `media-trim MEDIUM_ID START [ENDE]` (Sekunden, ohne ENDE = bis Schluss) oder `media-trim MEDIUM_ID --reset`; die Datei bleibt ganz, App und Video-Export spielen nur den Ausschnitt |
| Reihenfolge | `media-order ID ID ID` (IDs in gewünschter Folge, alle vom selben Schritt) |
| Medium löschen | `media-delete ID` |
| Sonstige API-Aktion | `call AKTION '{"json":…}'` oder `call recipe --param id=3` |

## Rezept-JSON

```json
{
  "id": 3, "nr": 1, "title": "Pinsa", "subtitle": "Ein Satz, der Lust macht",
  "portions": 4, "duration": "ca. 30 Min.", "style": "Mediterran", "kcal": "ca. 700",
  "prep_time": "15 Min.", "cook_time": "10–15 Min.", "cook_label": "Backen",
  "equipment": "Ofen: 200 °C Umluft",
  "target_groups": ["Homeoffice", "Familie (3–5)", "Kollegenessen"],
  "group_tips": {"Homeoffice": "…", "Familie (3–5)": "…", "Kollegenessen": "…"},
  "variations": [{"title": "Vegan", "text": "…"}],
  "video_url": null, "accent": "#6f9a3b", "status": "entwurf",
  "ingredients": [{"amount": "1 Pkg.", "name": "Pinsa-Mischung", "price": 4.49, "optional": false},
                  {"amount": "1 EL", "name": "Pesto", "price": 2.49, "pack": "Glas 190 g", "share": 15},
                  {"amount": null, "name": "Oliven", "price": null, "price_text": "4,49–4,99 €", "optional": true},
                  {"amount": "2 EL", "name": "Olivenöl", "pantry": true}],
  "steps": [{"id": 11, "text": "Ofen vorheizen.", "minutes": 5, "timer": false},
            {"text": "Neuer Schritt ohne id", "minutes": 12, "timer": true}]
}
```

- `status`: `entwurf` (nur angemeldet sichtbar) oder `fertig` (öffentlich). Zum Veröffentlichen lieber `publish` benutzen.
- Schritte mit vorhandener `id` behalten ihre Fotos und Kommentare – beim Ändern **immer erst `recipe ID` lesen, dann bearbeiten und mit `save` zurückschreiben**, nie Schritte ohne ihre `id` neu aufbauen.
- `timer: true` nur zusammen mit `minutes`. Die Karte hat Platz für 6 Schritte; Schritttexte kurz halten (≤ 160 Zeichen).
- Schritt-Texte, `group_tips` und Variationen (`text`) dürfen einfach formatiert sein: Zeilenumbruch (`\n`), Leerzeile = neuer Absatz, Zeile mit `- ` = Aufzählung, `1. ` = Nummerierung, `**fett**`, `*kursiv*`. Sparsam einsetzen – die Karte hat wenig Platz.
- Preise: Zahlen in Euro (`2.49`). Für Zutaten erst mit `products --search` den Ladenpreis nachsehen.
- Drei Arten Zutaten: in der Tüte (Standard), `"optional": true` (nicht in der Tüte, zählt nicht zum Preis) und `"pantry": true` = **aus dem Vorrat**. Vorrat ist die Grundausstattung (Öl, Salz, Pfeffer, Zucker …, in der Preisliste Gruppe „Grundausstattung“): mit Menge eintragen, damit klar ist, wie viel man braucht, aber ohne Preis. Das alte Freitextfeld `pantry` am Rezept nicht mehr benutzen; wird es geschickt, macht der Server daraus Vorrats-Zutaten.
- Große Packung, kleine Menge (z. B. 1 TL aus einem Glas Erdnussbutter): `amount` = was das Rezept braucht, `pack` = was man kauft (`"Glas 350 g"`), `price` = Preis der Packung, `share` = geschätzt verbrauchter Anteil in Prozent (1–99, weglassen = alles). „Tüte gesamt“ bleibt der Einkaufspreis, „pro Portion“ zählt nur den Verbrauch. Für solche Zutaten zeigt die App „Rest übrig? passt auch in: …“ mit anderen Rezepten, die dieselbe Zutat (gleicher Name) nutzen – also Zutatennamen rezeptübergreifend einheitlich schreiben.
- `recipe ID` liefert zusätzlich `leftovers` (nur lesen, wird beim Speichern ignoriert).

## Abstimmen mit dem Nutzer (öffentlich sichtbar!)

Diese Aktionen erst ausführen, wenn der Nutzer im Chat ausdrücklich zugestimmt hat – vorher kurz sagen, was genau passiert:
- `publish` (Rezept wird für alle im Internet sichtbar)
- `approve` (Kommentare werden öffentlich) – vorher den Text der Kommentare zeigen
- `delete-recipe`, `media-delete`, `comment-delete`, `product-delete` (nicht rückgängig zu machen)
- Kommentare im Namen des Nutzers schreiben (`comment`) – Wortlaut vorher zeigen

Lesen, Entwürfe anlegen/ändern, Preise setzen, Bildkommentare und Reihenfolge: ohne Rückfrage, danach berichten, was geändert wurde.
