# Food Box

[![Tests](https://github.com/pbotte/foodbox/actions/workflows/tests.yml/badge.svg)](https://github.com/pbotte/foodbox/actions/workflows/tests.yml)

Eine kleine Web-App (PWA) für **Rezept-Tüten aus dem Laden**: Rezepte anlegen, beim Kochen Schritt für Schritt fotografieren und filmen, Feedback pro Schritt sammeln – und daraus druckfertige Rezeptkarten mit QR-Code zum Video erzeugen.

Läuft auf jedem normalen PHP-Webhoster mit MySQL/MariaDB (oder SQLite), ohne Build-Schritt und ohne Fremdbibliotheken. Auf dem Handy lässt sie sich wie eine App auf den Startbildschirm legen.

**Öffentlich im Netz, bearbeitet im Team:** Die Seite ist für alle im Internet erreichbar. Veröffentlichte Rezepte kann jeder ohne Anmeldung ansehen, nachkochen und kommentieren. Bearbeitet wird mit **mehreren Benutzerkonten**:

| Wer | Darf |
|---|---|
| **Alle im Internet** (ohne Konto) | veröffentlichte Rezepte ansehen, Kochmodus nutzen, Schritte kommentieren – öffentlich erst nach Freigabe |
| **Anschauer** (Konto) | sieht zusätzlich Entwürfe, z. B. fürs Testkochen; Kommentare sofort sichtbar |
| **Anleger** (Konto) | alles: Rezepte anlegen und veröffentlichen, Fotos/Videos, Preisliste, Kommentare freigeben, weitere Nutzer einladen |

Konten werden von einem Anleger angelegt, eine offene Registrierung gibt es nicht. Hochgeladene Fotos und Videos sind über ihre Adresse abrufbar, auch bei Entwürfen. Deshalb nichts Vertrauliches hochladen.

<p align="center">
  <img src="docs/screenshots/rezepte.png" width="240" alt="Rezeptübersicht mit Suche und Filter">&nbsp;
  <img src="docs/screenshots/rezept.png" width="240" alt="Rezeptseite mit Tütenpreis und Preis pro Portion">&nbsp;
  <img src="docs/screenshots/kommentar-gast.png" width="240" alt="Gast-Anmerkung zu einem Kochschritt">
</p>

## Funktionen

### 🍳 Kochmodus – ein Schritt pro Bildschirm

Große Schrift, der Bildschirm bleibt an, Wischen zum Blättern. Erst wird abgehakt, ob alles in der Tüte ist, dann geht es Schritt für Schritt mit Restzeit und Fortschrittsbalken durch das Rezept.

Wo man warten muss, gibt es einen **Timer** mit −1′/+30″/+1′/+5′, Pause, Neustart, Vorwarnung und wiederholtem Alarm. Er läuft beim Weiterblättern sichtbar weiter.

<p align="center">
  <img src="docs/screenshots/kochmodus-zutaten.png" width="240" alt="Kochmodus: Zutaten abhaken">&nbsp;
  <img src="docs/screenshots/kochmodus-timer.png" width="240" alt="Kochmodus: Timer mit Schnellknöpfen">
</p>

### ✍️ Rezept-Assistent mit Preisliste

In 5 Schritten zum Rezept: Grunddaten → Zutaten → Zubereitung → Tipps → Prüfen. Zutaten werden aus der **Preisliste des Ladens** vorgeschlagen, Tütenpreis und Preis pro Portion rechnen live mit. Jede Zutat ist **in der Tüte**, **optional** oder **aus dem Vorrat**: Grundausstattung wie Öl, Salz und Zucker (Gruppe „Grundausstattung“ in der Preisliste) steht mit Menge im Rezept, kostet aber nichts. Bei großen Packungen (1 TL aus einem Glas Erdnussbutter) gibt man Packung und verbrauchten Anteil an: Die Tüte zeigt den Einkaufspreis, pro Portion zählt nur der Verbrauch, und für den Rest schlägt die App andere Rezepte mit derselben Zutat vor. Ungespeicherte Eingaben bleiben als Entwurf auf dem Gerät.

<p align="center">
  <img src="docs/screenshots/assistent.png" width="240" alt="Rezept-Assistent: Zutaten mit Preisen und Tütenpreis">
</p>

Schritte, Tipps und Variationen lassen sich **formatieren**: fett, kursiv, Aufzählungen, Nummerierungen und Zeilenumbrüche – per Knopfleiste oder direkt mit `**fett**`, `*kursiv*`, `- ` und `1. ` am Zeilenanfang. So erscheint es in der Rezeptansicht, im Kochmodus und auf der Rezeptkarte.

<p align="center">
  <img src="docs/screenshots/formatierung-editor.png" width="240" alt="Editor: Schritt mit Knopfleiste für fett, kursiv, Aufzählung und Nummerierung">&nbsp;
  <img src="docs/screenshots/formatierung-rezept.png" width="240" alt="Rezeptansicht: derselbe Schritt mit Aufzählung, kursiv und fett">&nbsp;
  <img src="docs/screenshots/formatierung-kochmodus.png" width="240" alt="Kochmodus: formatierter Schritt in großer Schrift">
</p>

### 📷 Fotos, Videos und Shotliste

Bei jedem Schritt im Kochmodus gibt es Knöpfe für Foto und Video. Die **Shotliste** zeigt, welche Bilder für die Rezeptkarte noch fehlen, und führt durch einen Reel-Ablauf. Mehrere Fotos/Videos pro Schritt lassen sich kommentieren, umsortieren, in 90°-Schritten drehen und als Diashow ansehen. **Videos lassen sich am Anfang und Ende beschneiden** (in der Großansicht: „Anfang hier“ / „Ende hier“). Die Datei bleibt dabei ganz, App und Video-Export spielen nur den gewählten Ausschnitt. Videos gehen in Häppchen hoch – auch bei kleiner PHP-Upload-Grenze und nach einem Funkloch.

<p align="center">
  <img src="docs/screenshots/shotliste.png" width="240" alt="Shotliste für Rezeptkarte und Reel">&nbsp;
  <img src="docs/screenshots/video-schnitt.png" width="240" alt="Video beschneiden: Anfang und Ende setzen, läuft 0:02,5 – 0:09,8">
</p>

### 🎬 Video-Export fürs Reel

Aus den Clips und Fotos eines Rezepts wird direkt im Browser ein **Hochformat-Video (9:16)** – mit Titelbild, eingeblendetem „Schritt N“ und den Kommentaren als Untertitel. Reihenfolge, Länge und Text lassen sich pro Clip anpassen, Fotos bekommen auf Wunsch Bewegung (Zoom, Schwenk). Eine **schnelle Vorschau** spielt die Auswahl sofort ab, ohne zu rechnen. Das fertige Video lässt sich herunterladen oder zum Rezept hochladen.

Geschnitten wird mit ffmpeg.wasm auf dem Gerät, der Server bekommt nur das fertige Video. Beim ersten Mal lädt der Browser ca. 31 MB nach; am Computer geht es deutlich schneller als am Handy.

<p align="center">
  <img src="docs/screenshots/video-export.png" width="240" alt="Video-Export: Rezept wählen, Größe, Bewegung und Einblendungen einstellen">&nbsp;
  <img src="docs/screenshots/video-vorschau.png" width="240" alt="Schnelle Vorschau mit Einblendung „Schritt 2 – Tomaten kurz anbraten“">
</p>

<sub>Bilder im Beispiel sind gezeichnete Platzhalter.</sub>

### 💬 Feedback pro Schritt – auch von Gästen

Veröffentlichte Rezepte kann jeder ohne Anmeldung nachkochen und zu jedem Schritt eine Anmerkung schreiben („eine Minute länger köcheln“). Gast-Kommentare werden erst nach **Freigabe** öffentlich (Beispiel ganz oben, rechts).

<p align="center">
  <img src="docs/screenshots/freigaben.png" width="240" alt="Anleger gibt Gast-Kommentare frei">
</p>

### 🖨 Druckfertige Rezeptkarte

A4 quer, Vorder- und Rückseite, mit den hochgeladenen Fotos und einem QR-Code zum Video – der QR-Code-Erzeuger ist eingebaut. Die Karte öffnet sich direkt als fertiges PDF (300 dpi, ohne Ränder) zum Speichern oder Drucken, erzeugt im Browser.

<p align="center">
  <img src="docs/screenshots/druckkarte.png" width="700" alt="Druckkarte, Vorder- und Rückseite">
</p>

### 🤖 Per Chat pflegen – mit Claude

Die App hat eine JSON-API mit persönlichen API-Schlüsseln. Dazu gibt es ein Kommandozeilen-Werkzeug ([`cli/foodbox.py`](cli/foodbox.py)) und einen [Skill für Claude Code](.claude/skills/foodbox/SKILL.md). Damit lässt sich die Seite einfach im Chat pflegen: Kommentare sichten und freigeben, Preise ändern, Rezepte anlegen oder anpassen, Fotos hochladen. Bei allem, was öffentlich wird (veröffentlichen, freigeben, löschen), fragt Claude vorher nach.

<p align="center">
  <img src="docs/screenshots/claude-chat.png" width="560" alt="Chat mit Claude Code: Kommentar freigeben, Kochzeit und Preis anpassen">&nbsp;
  <img src="docs/screenshots/claude-ergebnis.png" width="200" alt="Ergebnis in der App: 9-Minuten-Timer und freigegebener Kommentar">
</p>

<sub>Nachgestellt mit den Beispieldaten: Claude übernimmt Annas Vorschlag ins Rezept, aktualisiert den Preis und gibt den Kommentar frei – rechts das Ergebnis, wie Gäste es im Kochmodus sehen. Einrichtung siehe [unten](#per-api--mit-claude-pflegen).</sub>

### Außerdem

- **Vollständigkeits-Check** pro Rezept (Preise, kcal, Fotos, Video-Link …)
- **Offline lesen**: einmal geöffnete Rezepte funktionieren auch ohne Netz
- **Aktualisiert sich selbst**: Nach dem Hochladen einer neuen Version merkt die App das, leert ihre Caches und lädt neu, mit Hinweis, wenn sie gerade benutzt wird
- **Einladen statt Registrieren**: Anleger legen Konten für weitere Nutzer an und vergeben die Rolle

## Aufbau

| Ordner | Inhalt |
|---|---|
| [`app/`](app) | die Web-App – diesen Ordner auf den Webspace hochladen ([Anleitung](app/README.md)) |
| [`cli/`](cli) | `foodbox.py`, Kommandozeilen-Werkzeug für die API (nur Python-Standardbibliothek) |
| [`.claude/skills/foodbox/`](.claude/skills/foodbox/SKILL.md) | Anleitung für Claude Code, um die Seite per Chat zu pflegen |
| [`tests/`](tests) | automatische Tests für API, Kommandozeile und PHP-Hilfsfunktionen |

## Schnellstart lokal

```bash
cd app && php -S 127.0.0.1:8080
```

Dann `http://127.0.0.1:8080/install.php` öffnen, „SQLite“ wählen und einen Anleger-Zugang anlegen. Die Beispielrezepte und die Beispiel-Preisliste lassen sich dabei übernehmen.

## Tests

```bash
python3 -m unittest discover -s tests
```

Braucht nur PHP (mit `pdo_sqlite`) und Python 3.10+, keine weiteren Pakete. Die Tests kopieren `app/` in ein Temp-Verzeichnis, richten sie dort per `install.php` mit SQLite ein und prüfen gegen `php -S` die API (Anmeldung, Rechte, Rezepte, Uploads, Kommentar-Freigabe, Nutzer, API-Schlüssel), die Kommandozeile `cli/foodbox.py`, die Nachrüstung alter Datenbanken und die PHP-Hilfsfunktionen. Das Repository selbst bleibt unverändert. Der Browser-Teil (`app.js`, Video-Export) ist nicht abgedeckt.

GitHub Actions ([`.github/workflows/tests.yml`](.github/workflows/tests.yml)) führt die Tests bei jedem Push auf `main` und bei Pull Requests aus, jeweils mit der Mindestversion (PHP 8.1, Python 3.10) und einer aktuellen Version.

## Installation beim Hoster

1. Datenbank (MySQL/MariaDB) beim Hoster anlegen.
2. Inhalt von `app/` per SFTP hochladen; `uploads/` und `data/` müssen für PHP beschreibbar sein.
3. `https://deine-domain/install.php` aufrufen, Datenbank eintragen, Anleger-Zugang anlegen.
4. `install.php` wieder löschen. HTTPS aktivieren (für Kamera und Offline-Modus nötig).

Details, Nginx-Hinweise und Sicherheitsanmerkungen: [app/README.md](app/README.md).

## Eigenes Logo

`app/bilder/logo.png` (rund, ca. 200 × 200 px) durch das eigene Logo ersetzen – es erscheint auf der Druckkarte.

## Per API / mit Claude pflegen

1. In der App unter **Mein Konto → API-Zugang** einen Schlüssel anlegen und kopieren.
2. Auf dem Rechner ablegen (der Schlüssel gehört nicht in Chats oder ins Repository):
   ```bash
   mkdir -p ~/.config/foodbox && pbpaste > ~/.config/foodbox/token && chmod 600 ~/.config/foodbox/token
   echo https://deine-domain > ~/.config/foodbox/url
   ```
3. `python3 cli/foodbox.py recipes` – oder [Claude Code](https://claude.com/claude-code) in diesem Repository starten und einfach fragen, z. B.:
   - „Gibt's neue Kommentare?“
   - „Setz den Preis für Reis auf 1,39 €.“
   - „Leg ein neues Rezept für Linsen-Dal an, 4 Portionen, Preise aus der Preisliste.“
   - „Lade die Fotos aus ~/Desktop/pinsa als Schritt-Fotos hoch.“

Der Schlüssel hat die Rechte des Kontos, für das er angelegt wurde, und lässt sich in der App jederzeit widerrufen.

## Lizenz

[MIT](LICENSE)
