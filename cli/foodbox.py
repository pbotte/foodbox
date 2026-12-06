#!/usr/bin/env python3
"""foodbox – Food-Box-Seite per Kommandozeile pflegen (für Claude und Skripte).

Der API-Schlüssel wird NIE als Argument übergeben oder ausgegeben. Er wird gelesen aus
  $FOODBOX_TOKEN_FILE   (Pfad)   oder
  ~/.config/foodbox/token        (Standard)
Die Adresse der Seite: $FOODBOX_URL oder ~/.config/foodbox/url (z. B. https://www.example.org)

Beispiele:
  foodbox.py me
  foodbox.py recipes
  foodbox.py recipe 3                    > pinsa.json   # komplettes Rezept als JSON
  foodbox.py save pinsa.json                             # geändertes Rezept speichern (ersetzt Zutaten & Schritte)
  foodbox.py new neues-rezept.json                       # neues Rezept anlegen (Entwurf)
  foodbox.py publish 3 | unpublish 3
  foodbox.py products [--search Nudeln]
  foodbox.py product-set "Reisnudeln" 2,49 --category Kohlenhydrat [--pack "Beutel 250 g"] [--id 7]
  foodbox.py pending | approve 12 13 | comment 3 "Text" [--step 2]
  foodbox.py upload 3 foto.jpg --step 2 [--caption "Alles in die Pfanne"]
  foodbox.py upload 3 titel.jpg --slot cover
  foodbox.py call recipe_publish '{"id":3,"publish":true}'   # beliebige API-Aktion
Nur Python-Standardbibliothek.
"""
import argparse
import json
import mimetypes
import os
import secrets
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

CONF = Path.home() / ".config" / "foodbox"
DEFAULT_URL = ""


class ApiError(Exception):
    pass


def base_url() -> str:
    url = os.environ.get("FOODBOX_URL")
    if not url and (CONF / "url").is_file():
        url = (CONF / "url").read_text().strip()
    url = (url or DEFAULT_URL).rstrip("/")
    if not url:
        raise ApiError("Adresse der Seite fehlt. Einmalig festlegen:\n"
                       "  mkdir -p ~/.config/foodbox && echo https://www.example.org > ~/.config/foodbox/url")
    return url


def token() -> str:
    path = Path(os.environ.get("FOODBOX_TOKEN_FILE") or CONF / "token")
    if not path.is_file():
        raise ApiError(
            f"Kein API-Schlüssel gefunden ({path}). In der App unter ›Mein Konto → API-Zugang‹ einen Schlüssel "
            "anlegen, kopieren und im Terminal ausführen:\n"
            "  mkdir -p ~/.config/foodbox && pbpaste > ~/.config/foodbox/token && chmod 600 ~/.config/foodbox/token")
    tok = path.read_text().strip()
    if not tok.startswith("fb_"):
        raise ApiError(f"Die Datei {path} enthält keinen gültigen Food-Box-Schlüssel.")
    return tok


def request(action: str, body=None, params=None, form=None, files=None):
    """Ruft api.php auf. body → JSON-POST, form/files → multipart-POST, sonst GET."""
    qs = urllib.parse.urlencode({"action": action, **(params or {})})
    headers = {"X-Foodbox-Token": token(), "Accept": "application/json", "User-Agent": "foodbox-cli/1"}
    data = None
    if body is not None:
        data = json.dumps(body).encode()
        headers["Content-Type"] = "application/json"
    elif form is not None or files:
        boundary = secrets.token_hex(16)
        parts = []
        for k, v in (form or {}).items():
            parts.append(f'--{boundary}\r\nContent-Disposition: form-data; name="{k}"\r\n\r\n{v}\r\n'.encode())
        for k, (fname, content) in (files or {}).items():
            parts.append(f'--{boundary}\r\nContent-Disposition: form-data; name="{k}"; filename="{fname}"\r\n'
                         f'Content-Type: application/octet-stream\r\n\r\n'.encode() + content + b"\r\n")
        parts.append(f"--{boundary}--\r\n".encode())
        data = b"".join(parts)
        headers["Content-Type"] = f"multipart/form-data; boundary={boundary}"
    req = urllib.request.Request(f"{base_url()}/api.php?{qs}", data=data, headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=120) as r:
            raw = r.read()
    except urllib.error.HTTPError as e:
        raw = e.read()
        try:
            msg = json.loads(raw).get("error") or raw.decode(errors="replace")[:200]
        except ValueError:
            msg = raw.decode(errors="replace")[:200]
        raise ApiError(f"{action}: HTTP {e.code} – {msg}") from None
    except urllib.error.URLError as e:
        raise ApiError(f"{action}: keine Verbindung zu {base_url()} ({e.reason})") from None
    try:
        return json.loads(raw)
    except ValueError:
        raise ApiError(f"{action}: unerwartete Antwort: {raw[:200]!r}") from None


def out(obj):
    print(json.dumps(obj, ensure_ascii=False, indent=2))


def read_json(path: str):
    text = sys.stdin.read() if path == "-" else Path(path).read_text(encoding="utf-8")
    return json.loads(text)


def euro(x):
    return "–" if x is None else f"{x:.2f} €".replace(".", ",")


def price_arg(v: str):
    v = v.strip().replace("€", "").replace(",", ".").strip()
    return None if v in ("", "-", "null") else float(v)


def step_id(recipe: dict, nr):
    if nr is None:
        return None
    steps = recipe["steps"]
    if not 1 <= nr <= len(steps):
        raise ApiError(f"Rezept „{recipe['title']}“ hat nur {len(steps)} Schritte.")
    return steps[nr - 1]["id"]


# ---------------------------------------------------------------- Befehle
def cmd_me(a):
    out(request("me")["user"])


def cmd_recipes(a):
    for r in request("recipes")["recipes"]:
        status = "veröffentlicht" if r["status"] == "fertig" else "Entwurf"
        extra = []
        if r.get("pending_comments"):
            extra.append(f"{r['pending_comments']} Kommentar(e) zur Freigabe")
        if r.get("open_comments"):
            extra.append(f"{r['open_comments']} offen")
        print(f"#{r['id']:<4} Nr.{r['nr'] or '-':<3} {r['title']:<30} {status:<15} "
              f"Fotos {r['photos_done']}/{r['photos_total']}" + (f"  · {' · '.join(extra)}" if extra else ""))


def cmd_recipe(a):
    r = request("recipe", params={"id": a.id})["recipe"]
    if a.summary:
        core = [i for i in r["ingredients"] if not i["optional"] and not i.get("pantry")]
        total = sum(i["price"] or 0 for i in core)
        print(f"{r['title']} (#{r['id']}, {'veröffentlicht' if r['status'] == 'fertig' else 'Entwurf'})")
        print(f"  {r.get('subtitle') or ''}")
        print(f"  Tüte {euro(total)} · {r['portions']} Portionen · {r.get('duration') or '–'} · {r.get('style') or '–'} · {r.get('kcal') or '–'} kcal")
        print("  Zutaten:")
        for i in r["ingredients"]:
            if i.get("pantry"):
                print(f"    (Vorrat) {i.get('amount') or ''} {i['name']}")
                continue
            pack = f"{i['pack']} · " if i.get("pack") else ""
            share = f" ({i['share']} % verbraucht)" if i.get("share") else ""
            print(f"    {'(opt) ' if i['optional'] else ''}{i.get('amount') or ''} {i['name']}: {pack}{i.get('price_text') or euro(i['price'])}{share}")
        print("  Schritte:")
        for n, s in enumerate(r["steps"], 1):
            media = [m for m in r["media"] if m["step_id"] == s["id"]]
            com = [c for c in r["comments"] if c["step_id"] == s["id"]]
            print(f"    {n}. {s['text']}" + (f" [{s['minutes']} Min.{' ⏱' if s.get('timer') else ''}]" if s.get("minutes") else "")
                  + (f" · {len(media)} Medien" if media else "") + (f" · {len(com)} Kommentare" if com else ""))
        return
    out(r)


def _save(recipe: dict):
    res = request("recipe_save", body={"recipe": recipe})["recipe"]
    print(f"Gespeichert: #{res['id']} {res['title']} ({'veröffentlicht' if res['status'] == 'fertig' else 'Entwurf'})")
    return res


def cmd_save(a):
    rec = read_json(a.file)
    if "recipe" in rec and isinstance(rec["recipe"], dict):
        rec = rec["recipe"]
    if not rec.get("id"):
        raise ApiError("Das JSON hat keine id – für neue Rezepte ›new‹ verwenden.")
    _save(rec)


def cmd_new(a):
    rec = read_json(a.file)
    if "recipe" in rec and isinstance(rec["recipe"], dict):
        rec = rec["recipe"]
    rec.pop("id", None)
    rec.setdefault("status", "entwurf")
    _save(rec)


def cmd_publish(a, publish=True):
    r = request("recipe_publish", body={"id": a.id, "publish": publish})["recipe"]
    print(f"#{r['id']} {r['title']}: {'veröffentlicht' if r['status'] == 'fertig' else 'Entwurf'}")


def cmd_delete_recipe(a):
    request("recipe_delete", body={"id": a.id})
    print(f"Rezept #{a.id} gelöscht.")


def cmd_products(a):
    rows = request("products")["products"]
    if a.search:
        rows = [p for p in rows if a.search.lower() in p["name"].lower()]
    for p in rows:
        print(f"#{p['id']:<4} {p['name']:<36} {euro(p['price']):>9}  {p.get('category') or ''}"
              + (f"  ({p['pack']})" if p.get("pack") else ""))


def cmd_product_set(a):
    body = {"name": a.name, "price": price_arg(a.price), "category": a.category, "pack": a.pack}
    if a.id:
        body["id"] = a.id
    else:
        # Bestehenden Artikel gleichen Namens aktualisieren statt doppelt anlegen; Gruppe und Packung behalten
        same = [p for p in request("products")["products"] if p["name"].lower() == a.name.lower()]
        if same:
            body["id"] = same[0]["id"]
            for k in ("category", "pack"):
                if body[k] is None:
                    body[k] = same[0].get(k)
    r = request("product_save", body=body)
    print(f"Artikel #{r['id']} {a.name}: {euro(body['price'])}")


def cmd_product_delete(a):
    request("product_delete", body={"id": a.id})
    print(f"Artikel #{a.id} gelöscht.")


def cmd_pending(a):
    rows = request("pending")["comments"]
    if not rows:
        print("Keine Kommentare zur Freigabe.")
    for c in rows:
        where = f"Schritt {c['step_nr']}" if c.get("step_nr") else "allgemein"
        print(f"#{c['id']:<5} {c['recipe_title']} · {where} · {c['user_name']} ({c['created_at']}): {c['text']}")


def cmd_approve(a):
    r = request("comment_approve", body={"ids": a.ids})
    print(f"{len(a.ids)} freigegeben. Noch offen: {r.get('pending', 0)}")


def cmd_comment(a):
    rec = request("recipe", params={"id": a.recipe})["recipe"]
    request("comment_add", body={"recipe_id": a.recipe, "step_id": step_id(rec, a.step), "text": a.text})
    print("Kommentar gespeichert.")


def cmd_comment_done(a):
    request("comment_done", body={"id": a.id, "done": not a.undo})
    print("Erledigt markiert." if not a.undo else "Wieder geöffnet.")


def cmd_comment_delete(a):
    request("comment_delete", body={"id": a.id})
    print("Kommentar gelöscht.")


def cmd_upload(a):
    path = Path(a.file)
    data = path.read_bytes()
    rec = request("recipe", params={"id": a.recipe})["recipe"]
    slot = a.slot or ("step" if a.step else None)
    if not slot:
        raise ApiError("Bitte --step N oder --slot cover|zutaten|extra|szene:NAME angeben.")
    sid = step_id(rec, a.step) if slot == "step" else None
    chunk = int(request("me").get("chunk") or 1_000_000)
    uid = secrets.token_hex(16)
    off, media = 0, None
    while media is None:
        for attempt in range(5):
            try:
                r = request("upload", form={"upload_id": uid, "offset": off, "total": len(data), "recipe_id": a.recipe,
                                            "slot": slot, "step_id": sid or ""},
                            files={"chunk": (path.name, data[off:off + chunk])})
                break
            except ApiError as e:
                if attempt == 4 or "HTTP 4" in str(e):
                    raise
                time.sleep(2 * (attempt + 1))
        media = r.get("media")
        off = r.get("received", off)
        if media is None:
            print(f"  … {off * 100 // len(data)} %", file=sys.stderr)
    if a.caption:
        request("media_update", body={"id": media["id"], "caption": a.caption})
    print(f"Hochgeladen: Medium #{media['id']} ({media['kind']}, {media['size'] // 1024} KB) → {slot}"
          + (f" Schritt {a.step}" if a.step else "") + (f" · „{a.caption}“" if a.caption else ""))


def cmd_media(a):
    rec = request("recipe", params={"id": a.recipe})["recipe"]
    nr = {s["id"]: n for n, s in enumerate(rec["steps"], 1)}
    for m in rec["media"]:
        where = f"Schritt {nr.get(m['step_id'])}" if m["slot"] == "step" else m["slot"]
        print(f"#{m['id']:<5} {where:<12} {m['kind']:<6} pos {m['pos']}  {m.get('caption') or ''}  {base_url()}/{m['url']}"
              + (f"  [Schnitt {m.get('trim_start') or 0}–{m['trim_end'] if m.get('trim_end') is not None else 'Schluss'} s]"
                 if m.get("trim_start") or m.get("trim_end") is not None else ""))


def cmd_media_caption(a):
    request("media_update", body={"id": a.id, "caption": a.text})
    print("Kommentar zum Foto gespeichert.")


def cmd_media_trim(a):
    if not a.reset and a.start is None:
        raise ApiError("Bitte START [ENDE] in Sekunden angeben oder --reset.")
    body = {"id": a.id, "trim_start": None, "trim_end": None} if a.reset else {"id": a.id, "trim_start": a.start, "trim_end": a.end}
    m = request("media_update", body=body)["media"]
    if m.get("trim_start") is None and m.get("trim_end") is None:
        print(f"Video #{a.id}: läuft wieder ganz.")
    else:
        print(f"Video #{a.id}: läuft von {m.get('trim_start') or 0} s bis "
              + (f"{m['trim_end']} s." if m.get("trim_end") is not None else "zum Schluss."))


def cmd_media_order(a):
    request("media_order", body={"ids": a.ids})
    print("Reihenfolge gespeichert.")


def cmd_media_delete(a):
    request("media_delete", body={"id": a.id})
    print(f"Medium #{a.id} gelöscht.")


def cmd_call(a):
    body = json.loads(a.json) if a.json else None
    params = dict(p.split("=", 1) for p in a.param or [])
    out(request(a.action, body=body, params=params))


def main():
    p = argparse.ArgumentParser(prog="foodbox", description="Food-Box-Seite per API pflegen.")
    sub = p.add_subparsers(dest="cmd", required=True)
    sub.add_parser("me", help="angemeldetes Konto").set_defaults(fn=cmd_me)
    sub.add_parser("recipes", help="alle Rezepte").set_defaults(fn=cmd_recipes)
    s = sub.add_parser("recipe", help="ein Rezept als JSON"); s.add_argument("id", type=int)
    s.add_argument("--summary", action="store_true", help="lesbare Kurzfassung statt JSON"); s.set_defaults(fn=cmd_recipe)
    s = sub.add_parser("save", help="Rezept aus JSON speichern (mit id)"); s.add_argument("file"); s.set_defaults(fn=cmd_save)
    s = sub.add_parser("new", help="neues Rezept aus JSON anlegen"); s.add_argument("file"); s.set_defaults(fn=cmd_new)
    s = sub.add_parser("publish", help="veröffentlichen"); s.add_argument("id", type=int); s.set_defaults(fn=cmd_publish)
    s = sub.add_parser("unpublish", help="zurück auf Entwurf"); s.add_argument("id", type=int)
    s.set_defaults(fn=lambda a: cmd_publish(a, False))
    s = sub.add_parser("delete-recipe", help="Rezept endgültig löschen"); s.add_argument("id", type=int); s.set_defaults(fn=cmd_delete_recipe)
    s = sub.add_parser("products", help="Preisliste"); s.add_argument("--search"); s.set_defaults(fn=cmd_products)
    s = sub.add_parser("product-set", help="Artikel anlegen/ändern"); s.add_argument("name"); s.add_argument("price")
    s.add_argument("--category"); s.add_argument("--pack", help="Packung, z. B. 'Glas 350 g'")
    s.add_argument("--id", type=int); s.set_defaults(fn=cmd_product_set)
    s = sub.add_parser("product-delete"); s.add_argument("id", type=int); s.set_defaults(fn=cmd_product_delete)
    sub.add_parser("pending", help="Kommentare zur Freigabe").set_defaults(fn=cmd_pending)
    s = sub.add_parser("approve", help="Kommentare freigeben"); s.add_argument("ids", type=int, nargs="+"); s.set_defaults(fn=cmd_approve)
    s = sub.add_parser("comment", help="Kommentar schreiben"); s.add_argument("recipe", type=int); s.add_argument("text")
    s.add_argument("--step", type=int); s.set_defaults(fn=cmd_comment)
    s = sub.add_parser("comment-done"); s.add_argument("id", type=int); s.add_argument("--undo", action="store_true"); s.set_defaults(fn=cmd_comment_done)
    s = sub.add_parser("comment-delete"); s.add_argument("id", type=int); s.set_defaults(fn=cmd_comment_delete)
    s = sub.add_parser("upload", help="Foto/Video hochladen"); s.add_argument("recipe", type=int); s.add_argument("file")
    s.add_argument("--step", type=int); s.add_argument("--slot"); s.add_argument("--caption"); s.set_defaults(fn=cmd_upload)
    s = sub.add_parser("media", help="Fotos/Videos eines Rezepts"); s.add_argument("recipe", type=int); s.set_defaults(fn=cmd_media)
    s = sub.add_parser("media-caption"); s.add_argument("id", type=int); s.add_argument("text"); s.set_defaults(fn=cmd_media_caption)
    s = sub.add_parser("media-trim", help="Video beschneiden (Sekunden; Datei bleibt ganz)"); s.add_argument("id", type=int)
    s.add_argument("start", type=float, nargs="?"); s.add_argument("end", type=float, nargs="?")
    s.add_argument("--reset", action="store_true", help="Schnitt entfernen"); s.set_defaults(fn=cmd_media_trim)
    s = sub.add_parser("media-order", help="Reihenfolge: IDs in gewünschter Folge"); s.add_argument("ids", type=int, nargs="+")
    s.set_defaults(fn=cmd_media_order)
    s = sub.add_parser("media-delete"); s.add_argument("id", type=int); s.set_defaults(fn=cmd_media_delete)
    s = sub.add_parser("call", help="beliebige API-Aktion"); s.add_argument("action"); s.add_argument("json", nargs="?")
    s.add_argument("--param", action="append", help="GET-Parameter name=wert"); s.set_defaults(fn=cmd_call)
    a = p.parse_args()
    try:
        a.fn(a)
    except ApiError as e:
        print(f"Fehler: {e}", file=sys.stderr)
        sys.exit(1)


if __name__ == "__main__":
    main()
