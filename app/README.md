# Food Box – App für Rezepte, Fotos & Videos

Eine Web-App (PWA) zum Anlegen der Food-Box-Rezepte, zum Fotografieren und Filmen beim Kochen und für Rückmeldungen zu jedem Schritt. Sie lässt sich auf dem Handy wie eine App auf den Home-Bildschirm legen.

## Rollen

| Wer | Darf |
|---|---|
| **Alle im Internet** (ohne Anmeldung) | **veröffentlichte** Rezepte ansehen, Kochmodus nutzen, **Kommentare zu jedem Schritt** schreiben – mit Namensangabe (z. B. „eine Minute länger kochen“). **Öffentlich erst nach Freigabe durch einen Anleger**; bis dahin sieht nur der Verfasser seinen Kommentar. Eigene Kommentare lassen sich im selben Browser wieder löschen. |
| **Anschauer** (Konto) | wie oben, sieht zusätzlich **Entwürfe** (z. B. fürs Testkochen); Name aus dem Konto, Kommentare sofort sichtbar |
| **Anleger** (Konto) | alles: Rezepte anlegen und bearbeiten, Fotos/Videos hochladen, Preisliste pflegen, Nutzer einladen, Rezepte **veröffentlichen** oder zurück auf Entwurf setzen, Gast-Kommentare unter **Freigaben** freigeben, Kommentare abhaken und löschen |

Gegen Spam: unsichtbares Fallen-Feld für Bots und höchstens 8 Gast-Kommentare pro 10 Minuten und Anschluss. Namen werden öffentlich angezeigt.

## Was die App kann

- **Rezept-Assistent** in 5 Schritten: Grunddaten → Zutaten → Zubereitung → Tipps → Prüfen. Schritte, Tipps und Variationen können **fett**, *kursiv*, Aufzählungen (`- `), Nummerierungen (`1. `) und Zeilenumbrüche enthalten (Knopfleiste über dem Textfeld). Gespeichert wird der Rohtext; dargestellt wird er von `text.js` in App, Kochmodus und Rezeptkarte.
  Zutaten werden aus der Preisliste des Ladens vorgeschlagen (Preis wird übernommen), Tütenpreis und Preis pro Portion rechnen live mit. Jede Zutat ist **in der Tüte**, **optional** oder **aus dem Vorrat**: Grundausstattung wie Öl, Salz und Zucker (Gruppe „Grundausstattung“ in der Preisliste) steht mit Menge im Rezept, kostet aber nichts. Bei großen Packungen (1 TL aus einem Glas Erdnussbutter) gibt man Packung und verbrauchten Anteil an: Die Tüte zeigt den Einkaufspreis, pro Portion zählt nur der Verbrauch, und für den Rest schlägt die App andere Rezepte mit derselben Zutat vor. Ungespeicherte Eingaben bleiben als Entwurf auf dem Gerät.
- **Kochmodus**: ein Schritt pro Bildschirm, große Schrift, Bildschirm bleibt an, Timer aus den Minuten-Angaben, Wischen zum Blättern. Bei jedem Schritt Knöpfe für 📷 Foto und 🎬 Video und Schnell-Kommentare.
- **Shotliste**: zeigt, welche Fotos für die Karte noch fehlen (fertiges Gericht, Zutaten, jeder Schritt), dazu der Reel-Ablauf (Uhr → Tür → Laden-Schwenk → Tisch → Tüte → Küche → Ergebnis) und Clips pro Schritt, jeweils mit Tipps zu Format und Länge.
- **Mehrere Fotos/Videos pro Schritt** mit kurzem Kommentar und frei wählbarer Reihenfolge (Bild antippen → Kommentar, „← früher / später →“). In der Ansicht laufen sie als Diashow, die sich anhalten lässt.
- **Fotos** werden vor dem Hochladen auf max. 2400 px verkleinert. Anleger können Fotos und Videos in der Großansicht mit ↺/↻ in 90°-Schritten **drehen** (Fotos per GD, MP4/MOV-Videos verlustfrei über die Drehangabe in der Datei; WebM lässt sich nicht drehen). **Videos** gehen in Häppchen hoch (klappt trotz kleiner PHP-Upload-Grenze und setzt nach Funkloch fort).
- **Video-Export**: schneidet Clips und Fotos eines Rezepts direkt im Browser (ffmpeg.wasm) zu einem stummen Hochformat-Video 9:16 zusammen, mit eingeblendeten Kommentaren, „Schritt N“ und wählbarer Bewegung für Fotos (Zoom, Schwenk). Mit schneller Vorschau auf der Seite. Beim ersten Mal lädt der Browser ca. 31 MB von unpkg.com. Am Computer deutlich schneller als am Handy.
- **Rezeptkarte als PDF**: `karte.html?id=…` zeigt direkt das fertige PDF (A4 quer, 2 Seiten, 300 dpi, ohne Ränder) im PDF-Viewer des Browsers – mit den hochgeladenen Fotos und einem QR-Code zum Video-Link. Speichern und Drucken gehen dort; beim Drucken „Tatsächliche Größe“ / 100 % wählen. Das PDF entsteht im Browser und wird vom Service Worker unter `karte-pdf/Rezeptkarte-….pdf` ausgeliefert, damit es auch auf dem Handy im eigenen Viewer aufgeht.
- **Installationshinweis auf Handys**: zeigt je nach Gerät, wie man Food Box als App auf den Startbildschirm legt (Android: Knopf „Installieren“, iPhone: Anleitung über „Teilen“, Instagram-/Facebook-Browser: Hinweis, im richtigen Browser zu öffnen). „Später“ blendet ihn für 14 Tage aus.
- **Vollständigkeits-Check** pro Rezept (Preise, kcal, Fotos, Video-Link …).

## Installation auf einem PHP-Hoster

Voraussetzungen: PHP 8.1 oder neuer mit PDO (MySQL oder SQLite), `fileinfo` und `gd` (zum Drehen von Fotos) – das hat praktisch jeder Hoster (Strato, IONOS, all-inkl, Hetzner …). Apache mit `.htaccess` empfohlen.

1. Im Kundenmenü des Hosters eine **MySQL-Datenbank** anlegen und Name, Benutzer und Passwort notieren.
2. Den **Inhalt** des Ordners `foodbox-app` per FTP hochladen, z. B. nach `/foodbox`.
3. Die Ordner `uploads/` und `data/` müssen für PHP **beschreibbar** sein (meist schon so, sonst Rechte 755 bzw. 775).
4. Im Browser `https://deine-domain.de/foodbox/install.php` aufrufen, Datenbankdaten eintragen, dann deinen Anleger-Zugang anlegen. Häkchen gesetzt lassen, um die 5 Rezepte und die Preisliste zu übernehmen.
5. **`install.php` danach löschen.** (Sie sperrt sich zwar selbst, sobald es einen Nutzer gibt – sicher ist sicher.)
6. Unter **Nutzer** die anderen einladen und ihnen ihr Start-Passwort geben.

Für große Videos ggf. in `config.php` den Wert `max_upload_mb` anpassen (Standard 500 MB) – und auf genug Webspace achten.

**HTTPS ist Pflicht** für Kamera-Zugriff aus der installierten App und den Offline-Modus. Bei allen genannten Hostern gibt es kostenlose Let's-Encrypt-Zertifikate.

### Nginx statt Apache
`.htaccess` wird dort ignoriert. Dann in der Server-Konfiguration sperren: `config.php`, `lib/`, `data/`, `seed/`, `uploads/tmp/` und das Ausführen von PHP unter `uploads/`.

## Lokal ausprobieren

```bash
cd foodbox-app && php -S 127.0.0.1:8080
```
Dann `http://127.0.0.1:8080/install.php` öffnen und „SQLite“ wählen.

## Per API und mit Claude pflegen

1. In der App unter **Mein Konto → API-Zugang** einen Schlüssel anlegen und **Kopieren** tippen.
2. Auf dem Mac im Terminal: `mkdir -p ~/.config/foodbox && pbpaste > ~/.config/foodbox/token && chmod 600 ~/.config/foodbox/token`
3. Adresse eintragen: `echo https://www.example.org > ~/.config/foodbox/url`
4. Fertig: `python3 cli/foodbox.py recipes` – oder einfach Claude im Chat bitten („Lege ein neues Rezept … an“, „Gib die Kommentare frei“). Die Anleitung für Claude steht in `.claude/skills/foodbox/SKILL.md`.

Technisch: dieselbe JSON-API (`api.php?action=…`) wie die App, angemeldet über den Header `X-Foodbox-Token: fb_…` (oder `Authorization: Bearer fb_…`). Der Schlüssel hat die Rechte des Kontos, liegt auf dem Server nur als Hash und lässt sich in der App jederzeit widerrufen. Schlüssel verwalten geht nur in der App selbst, nicht per Schlüssel.

## Aufbau

| Datei | Zweck |
|---|---|
| `index.html`, `app.js`, `app.css` | die App (ohne Build-Schritt, ohne Fremdbibliotheken) |
| `text.js` | Formatierung der Rezepttexte (fett, kursiv, Listen) für App und Karte |
| `sw.js`, `manifest.webmanifest`, `icons/` | PWA: Installation, Offline-Ansicht der Rezepte |
| `api.php`, `lib/` | JSON-Schnittstelle, Rechte, Datenbank |
| `karte.html`, `karte.js`, `karte.css`, `qr.js` | Rezeptkarte mit QR-Code, Export als PDF |
| `vendor/pdf/` | jsPDF und modern-screenshot für den PDF-Export |
| `install.php`, `seed/` | Einrichtung und Startdaten |
| `uploads/` | Fotos und Videos (Dateinamen zufällig, Skripte gesperrt) |

Neue Versionen erkennt die App selbst: `api.php?action=version` liefert einen Fingerabdruck aller App-Dateien. Ändert er sich, löscht die App beim nächsten Öffnen alle Caches (außer dem ffmpeg-Kern fürs Video) und lädt neu. Ist sie gerade offen, erscheint ein Hinweis mit „Jetzt aktualisieren“ und „Später“. Die `VERSION` in `sw.js` muss man nicht mehr hochzählen.

## Gut zu wissen

- Alles, was in der App steht, ist öffentlich sichtbar – auch Entwürfe, Fotos, Videos und Kommentare. Nichts Vertrauliches eintragen oder hochladen.
- Bestehende Installationen werden beim ersten Aufruf automatisch um die neuen Kommentar-Felder ergänzt.
- Hochladen braucht Netz. Rezepte, die man schon einmal geöffnet hat, lassen sich offline lesen.
