# PDF-Export der Rezeptkarte

Unveränderte Kopien, beide MIT-Lizenz:

- `jspdf.umd.min.js` – `jspdf@2.5.2` (`dist/jspdf.umd.min.js`), https://github.com/parallax/jsPDF
- `modern-screenshot.js` – `modern-screenshot@4.6.6` (`dist/index.js`), https://github.com/qq15725/modern-screenshot

`karte.js` rendert jede Kartenseite mit modern-screenshot in 300 dpi auf ein Canvas
und setzt die Bilder mit jsPDF zu einem A4-Querformat-PDF ohne Ränder zusammen.
Damit sieht die Karte in jedem Browser gleich aus – ohne Druckdialog-Einstellungen.
