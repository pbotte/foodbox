# ToDo

## Collage auch für Schrittfotos

Wie bei „Alle Zutaten“ (Commits 169b2d8, ab1c25e): Hat ein Schritt mehrere Fotos (z. B. vorher/nachher), sollen sie per Haken als ein gemeinsames Bild erscheinen.

- Neue Spalte `fb_steps.collage` (Migration wie `timer` in `app/lib/bootstrap.php`), in `load_recipe`/`save_recipe` mitführen – beim Speichern nur ändern, wenn mitgeschickt
- API-Aktion analog zu `recipe_collage`, z. B. `step_collage` (`{"id": <step_id>, "on": true}`)
- Shotliste: Checkbox am Schritt ab 2 Fotos (über den `extra`-Parameter von `shot()`)
- Rezeptkarte (`karte.js`): Schrittkacheln sind klein → höchstens 2 Fotos nebeneinander
- Rezeptansicht/Kochmodus: Collage statt Diashow, wie `ingCollage()` in `app/app.js` (Videos bleiben dann außen vor – klären, ob sie zusätzlich angezeigt werden sollen)
- Test in `tests/test_api.py` analog zu `test_zutaten_collage`
