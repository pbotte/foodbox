"""Ende-zu-Ende-Tests der JSON-API (api.php) gegen einen echten `php -S` mit SQLite."""
import os
import struct
import unittest
from pathlib import Path

from server import ADMIN, APP, PHP, AppServer

SRV: AppServer | None = None
PNG = (APP / "icons" / "icon-192.png").read_bytes()


def box(kind: bytes, payload: bytes) -> bytes:
    return struct.pack(">I", 8 + len(payload)) + kind + payload


def tiny_mp4(w=320, h=240) -> bytes:
    """Minimales MP4 (nur Kopfdaten), reicht für Dateityp-Erkennung und Drehangabe."""
    matrix = struct.pack(">9I", 0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000)
    tkhd = box(b"tkhd", b"\0\0\0\x03" + bytes(36) + matrix + struct.pack(">II", w << 16, h << 16))
    hdlr = box(b"hdlr", bytes(8) + b"vide" + bytes(13))
    return (box(b"ftyp", b"isom\0\0\x02\0isomiso2mp41") + box(b"moov", box(b"trak", tkhd + box(b"mdia", hdlr)))
            + box(b"mdat", bytes(256)))


def png_size(data: bytes) -> tuple[int, int]:
    return struct.unpack(">II", data[16:24])


def setUpModule():
    global SRV
    if not PHP:
        raise unittest.SkipTest("php nicht installiert")
    SRV = AppServer(seed=True).__enter__()


def tearDownModule():
    if SRV:
        SRV.__exit__(None, None, None)


def recipe_body(**over):
    r = {
        "title": "Test-Curry", "subtitle": "für Tests", "portions": 2, "status": "entwurf",
        "ingredients": [
            {"amount": "200 g", "name": "Reis", "price": "1,20"},
            {"amount": "1", "name": "Zwiebel", "price": 0.3},
            {"name": "Koriander", "price": 0.99, "optional": True},
            {"name": "   "},  # wird verworfen
        ],
        "steps": [
            {"text": "Reis kochen", "minutes": 12, "timer": True},
            {"text": "Zwiebel schneiden", "timer": True},  # Timer ohne Minuten → aus
            {"text": ""},  # wird verworfen
        ],
    }
    r.update(over)
    return r


class Base(unittest.TestCase):
    def setUp(self):
        self.admin = SRV.admin()

    def new_recipe(self, **over) -> dict:
        r = self.admin.post("recipe_save", {"recipe": recipe_body(**over)})
        self.assertEqual(r.status, 200, r.text)
        return r.json["recipe"]

    def new_user(self, role="anschauer") -> tuple[dict, str]:
        email = f"u{os.urandom(4).hex()}@example.org"
        r = self.admin.post("user_save", {"name": "Uwe User", "email": email, "role": role, "password": "passwort1"})
        self.assertEqual(r.status, 200, r.text)
        return {"id": r.json["id"], "email": email}, "passwort1"


class InstallTest(Base):
    def test_install_locked_after_setup(self):
        r = SRV.client().raw("/install.php")
        self.assertIn("bereits eingerichtet", r.text)

    def test_seed_imported(self):
        rec = self.admin.get("recipes").json["recipes"]
        self.assertTrue(any(r["title"] == "Tomaten-Pasta" for r in rec))
        prods = self.admin.get("products").json["products"]
        self.assertGreaterEqual(len(prods), 16)

    def test_unknown_action(self):
        self.assertEqual(SRV.client().get("gibtsnicht").status, 404)


class AuthTest(Base):
    def test_me_anonymous(self):
        me = SRV.client().get("me").json
        self.assertIsNone(me["user"])
        self.assertRegex(me["csrf"], r"^[0-9a-f]{32}$")
        self.assertGreaterEqual(me["chunk"], 256 * 1024)
        self.assertEqual(me["pending"], 0)

    def test_login_ok_and_me(self):
        me = self.admin.get("me").json
        self.assertEqual(me["user"]["email"], ADMIN["email"])
        self.assertEqual(me["user"]["role"], "anleger")

    def test_login_email_case_insensitive(self):
        c = SRV.client()
        self.assertEqual(c.login(ADMIN["email"].upper(), ADMIN["password"]).status, 200)

    def test_login_wrong_password(self):
        r = SRV.client().login(ADMIN["email"], "falsch")
        self.assertEqual(r.status, 401)
        self.assertIn("falsch", r.json["error"])

    def test_post_without_csrf_rejected(self):
        c = SRV.client()
        c.get("me")  # Sitzung, aber Token nicht mitschicken
        r = c.post("login", {"email": ADMIN["email"], "password": ADMIN["password"]})
        self.assertEqual(r.status, 419)

    def test_get_on_post_action(self):
        self.assertEqual(self.admin.get("logout").status, 405)

    def test_logout(self):
        c = SRV.admin()
        r = c.post("logout")
        self.assertEqual(r.status, 200)
        c.csrf = r.json["csrf"]
        self.assertIsNone(c.get("me").json["user"])

    def test_password_change(self):
        u, pw = self.new_user()
        c = SRV.client()
        c.login(u["email"], pw)
        self.assertEqual(c.post("password", {"old": "nein", "new": "neuespasswort"}).status, 400)
        self.assertEqual(c.post("password", {"old": pw, "new": "kurz"}).status, 400)
        self.assertEqual(c.post("password", {"old": pw, "new": "neuespasswort"}).status, 200)
        self.assertEqual(SRV.client().login(u["email"], "neuespasswort").status, 200)


class TokenTest(Base):
    def test_token_lifecycle(self):
        r = self.admin.post("token_create", {"name": "Testskript"})
        self.assertEqual(r.status, 200, r.text)
        tok, tid = r.json["token"], r.json["id"]
        self.assertRegex(tok, r"^fb_[0-9a-f]{48}$")

        listed = self.admin.get("tokens").json["tokens"]
        entry = next(t for t in listed if t["id"] == tid)
        self.assertEqual(entry["prefix"], tok[:7])
        self.assertNotIn("token", entry)
        self.assertIsNone(entry["last_used"])

        # Mit Schlüssel: angemeldet, POST ohne CSRF erlaubt
        api = SRV.client(token=tok)
        self.assertEqual(api.get("me").json["user"]["email"], ADMIN["email"])
        self.assertEqual(api.post("product_save", {"name": "Token-Artikel", "price": "1"}).status, 200)
        # Bearer geht auch
        bearer = SRV.client()
        r = bearer.raw("/api.php?action=me", headers={"Authorization": f"Bearer {tok}"})
        self.assertEqual(r.json["user"]["email"], ADMIN["email"])
        # Schlüssel verwalten nur in der App
        self.assertEqual(api.get("tokens").status, 403)
        self.assertEqual(api.post("token_create", {}).status, 403)
        self.assertEqual(api.post("token_delete", {"id": tid}).status, 403)

        self.assertIsNotNone(next(t for t in self.admin.get("tokens").json["tokens"] if t["id"] == tid)["last_used"])

        self.assertEqual(self.admin.post("token_delete", {"id": tid}).status, 200)
        self.assertEqual(api.get("me").status, 401)

    def test_invalid_token(self):
        r = SRV.client(token="fb_ungueltig").get("recipes")
        self.assertEqual(r.status, 401)


class RecipeTest(Base):
    def test_save_normalizes_input(self):
        r = self.new_recipe(video_url="youtu.be/abc", accent="rot", portions=99,
                            target_groups=[" Studis ", "", "Familie"],
                            group_tips={"Studis": " günstig ", "Leer": "  "},
                            variations=[{"title": "Vegan", "text": "ohne Ei"}, {"title": "", "text": ""}])
        self.assertEqual(r["video_url"], "https://youtu.be/abc")
        self.assertIsNone(r["accent"])
        self.assertEqual(r["portions"], 50)
        self.assertEqual(r["target_groups"], ["Studis", "Familie"])
        self.assertEqual(r["group_tips"], {"Studis": "günstig"})
        self.assertEqual(r["variations"], [{"title": "Vegan", "text": "ohne Ei"}])
        self.assertEqual([i["name"] for i in r["ingredients"]], ["Reis", "Zwiebel", "Koriander"])
        self.assertEqual(r["ingredients"][0]["price"], 1.2)
        self.assertTrue(r["ingredients"][2]["optional"])
        self.assertEqual([s["text"] for s in r["steps"]], ["Reis kochen", "Zwiebel schneiden"])
        self.assertEqual([s["timer"] for s in r["steps"]], [True, False])
        self.assertEqual(r["status"], "entwurf")

    def test_invalid_status_and_accent(self):
        r = self.new_recipe(status="quatsch", accent="#A1b2C3")
        self.assertEqual(r["status"], "entwurf")
        self.assertEqual(r["accent"], "#A1b2C3")

    def test_title_required(self):
        r = self.admin.post("recipe_save", {"recipe": {"title": "  "}})
        self.assertEqual(r.status, 400)

    def test_update_unknown_id(self):
        r = self.admin.post("recipe_save", {"recipe": recipe_body(id=999999)})
        self.assertEqual(r.status, 404)

    def test_list_computes_prices_and_photos(self):
        rec = self.new_recipe(duration="ca. 30 Min.")
        item = next(r for r in self.admin.get("recipes").json["recipes"] if r["id"] == rec["id"])
        self.assertEqual(item["bag_price"], 1.5)  # optional zählt nicht
        self.assertEqual(item["price_portion"], 0.75)
        self.assertFalse(item["price_missing"])
        self.assertEqual(item["total_minutes"], 12)
        self.assertEqual(item["photos_total"], 4)  # Titel + Zutaten + 2 Schritte
        self.assertEqual(item["photos_done"], 0)
        self.assertEqual(item["ingredient_names"], ["Reis", "Zwiebel", "Koriander"])

    def test_list_minutes_from_duration_and_missing_price(self):
        rec = self.new_recipe(duration="20–25 Min.", steps=[{"text": "machen"}],
                              ingredients=[{"name": "Ohne Preis"}, {"name": "Mit", "price": 2}])
        item = next(r for r in self.admin.get("recipes").json["recipes"] if r["id"] == rec["id"])
        self.assertEqual(item["total_minutes"], 25)
        self.assertTrue(item["price_missing"])
        self.assertEqual(item["bag_price"], 2.0)

    def test_pantry_pack_share(self):
        rec = self.new_recipe(portions=2, ingredients=[
            {"amount": "200 g", "name": "Reis", "price": 1.2},
            {"amount": "1 TL", "name": "Erdnussbutter", "price": 3, "pack": " Glas 350 g ", "share": "10 %"},
            {"amount": "1 TL", "name": "Salz", "price": 0.5, "pantry": True, "optional": True},  # Vorrat gewinnt, Preis zählt nicht
            {"amount": "1 EL", "name": "Öl", "kind": "vorrat"},
            {"name": "Koriander", "price": 0.99, "optional": True},
            {"name": "Ganz", "price": 1, "share": "100"}, {"name": "Null", "price": 1, "share": 0}, {"name": "Text", "price": 1, "share": "viel"},
        ])
        ing = {i["name"]: i for i in rec["ingredients"]}
        self.assertEqual((ing["Erdnussbutter"]["pack"], ing["Erdnussbutter"]["share"]), ("Glas 350 g", 10))
        self.assertEqual((ing["Salz"]["pantry"], ing["Salz"]["optional"]), (True, False))
        self.assertTrue(ing["Öl"]["pantry"])
        self.assertEqual((ing["Koriander"]["optional"], ing["Koriander"]["pantry"]), (True, False))
        self.assertEqual([ing[n]["share"] for n in ("Ganz", "Null", "Text")], [None, None, None])
        item = next(r for r in self.admin.get("recipes").json["recipes"] if r["id"] == rec["id"])
        self.assertEqual(item["bag_price"], 7.2)  # Einkauf: ganze Packungen, ohne Vorrat und Optionales
        self.assertEqual(item["use_price"], 4.5)  # Verbrauch: nur 10 % der Erdnussbutter
        self.assertEqual(item["price_portion"], 2.25)
        self.assertFalse(item["price_missing"])  # Vorrat ohne Preis fehlt nicht

    def test_legacy_pantry_text_becomes_ingredients(self):
        rec = self.new_recipe(pantry="Olivenöl, Salz und Pfeffer", ingredients=[{"name": "Salz", "price": 0.5}])
        self.assertIsNone(rec["pantry"])
        self.assertEqual([(i["name"], i["pantry"]) for i in rec["ingredients"]],
                         [("Salz", False), ("Olivenöl", True), ("Pfeffer", True)])
        # Lesen, ändern, zurückschreiben: der Vorrat bleibt, ohne doppelt zu werden
        again = self.admin.post("recipe_save", {"recipe": rec}).json["recipe"]
        self.assertEqual([i["name"] for i in again["ingredients"]], ["Salz", "Olivenöl", "Pfeffer"])

    def test_leftovers(self):
        name = "Test-Erdnussbutter " + os.urandom(3).hex()
        a = self.new_recipe(ingredients=[{"amount": "1 TL", "name": name, "price": 3, "pack": "Glas", "share": 10}])
        b = self.new_recipe(title="Satay", ingredients=[{"name": name.upper(), "price": 3}])
        c = self.new_recipe(title="Entwurf", ingredients=[{"name": name, "price": 3}])
        d = self.new_recipe(title="Ganzes Glas", ingredients=[{"name": name, "price": 3}])  # ohne Anteil: selbst keine Tipps
        self.admin.post("recipe_publish", {"id": a["id"], "publish": True})
        self.admin.post("recipe_publish", {"id": b["id"], "publish": True})
        lo = self.admin.get("recipe", id=a["id"]).json["recipe"]["leftovers"]
        self.assertEqual(lo[0]["name"], name)
        self.assertEqual({x["id"] for x in lo[0]["recipes"]}, {b["id"], c["id"], d["id"]})
        guest = SRV.client().get("recipe", id=a["id"]).json["recipe"]["leftovers"]
        self.assertEqual([x["id"] for x in guest[0]["recipes"]], [b["id"]])  # Entwürfe nur für Angemeldete
        self.assertEqual(self.admin.get("recipe", id=d["id"]).json["recipe"]["leftovers"], [])

    def test_migration_converts_pantry_text(self):
        import sqlite3
        rec = self.new_recipe(ingredients=[{"name": "Reis", "price": 1}])
        db = sqlite3.connect(SRV.app_dir / "data" / "foodbox.sqlite")
        for col in ("share", "pack", "pantry"):
            db.execute(f"ALTER TABLE fb_ingredients DROP COLUMN {col}")
        db.execute("UPDATE fb_recipes SET pantry = 'Öl, Salz' WHERE id = ?", (rec["id"],))
        db.commit()
        db.close()
        r = self.admin.get("recipe", id=rec["id"]).json["recipe"]
        self.assertIsNone(r["pantry"])
        self.assertEqual([(i["name"], i["pantry"]) for i in r["ingredients"]], [("Reis", False), ("Öl", True), ("Salz", True)])

    def test_steps_keep_ids_and_detach_media_comments(self):
        rec = self.new_recipe()
        s1, s2 = rec["steps"]
        self.assertEqual(self.admin.post("comment_add", {"recipe_id": rec["id"], "step_id": s2["id"], "text": "Hinweis"}).status, 200)
        # Schritte tauschen, Schritt 2 behalten, Schritt 1 weg, neuer Schritt dazu
        body = recipe_body(id=rec["id"], steps=[{"id": s2["id"], "text": "Zwiebel schneiden (neu)"}, {"text": "Neu"}])
        out = self.admin.post("recipe_save", {"recipe": body}).json["recipe"]
        self.assertEqual(out["steps"][0]["id"], s2["id"])
        self.assertEqual(out["steps"][0]["text"], "Zwiebel schneiden (neu)")
        self.assertNotIn(s1["id"], [s["id"] for s in out["steps"]])
        self.assertEqual(out["comments"][0]["step_id"], s2["id"])

        # Kommentar an gelöschtem Schritt wird allgemein
        body["steps"] = [{"text": "Nur noch einer"}]
        out = self.admin.post("recipe_save", {"recipe": body}).json["recipe"]
        self.assertIsNone(out["comments"][0]["step_id"])

    def test_publish_visibility(self):
        rec = self.new_recipe(title="Geheimer Entwurf")
        guest = SRV.client()
        self.assertNotIn(rec["id"], [r["id"] for r in guest.get("recipes").json["recipes"]])
        self.assertEqual(guest.get("recipe", id=rec["id"]).status, 404)

        u, pw = self.new_user()
        viewer = SRV.client()
        viewer.login(u["email"], pw)
        self.assertIn(rec["id"], [r["id"] for r in viewer.get("recipes").json["recipes"]])
        self.assertEqual(viewer.get("recipe", id=rec["id"]).status, 200)

        r = self.admin.post("recipe_publish", {"id": rec["id"], "publish": True})
        self.assertEqual(r.json["recipe"]["status"], "fertig")
        self.assertEqual(guest.get("recipe", id=rec["id"]).status, 200)

        r = self.admin.post("recipe_publish", {"id": rec["id"], "publish": False})
        self.assertEqual(r.json["recipe"]["status"], "entwurf")
        self.assertEqual(guest.get("recipe", id=rec["id"]).status, 404)

        self.assertEqual(self.admin.post("recipe_publish", {"id": 999999, "publish": True}).status, 404)

    def test_zutaten_collage(self):
        rec = self.new_recipe()
        self.assertFalse(rec["zutaten_collage"])
        r = self.admin.post("recipe_collage", {"id": rec["id"], "on": True})
        self.assertEqual(r.status, 200, r.text)
        self.assertTrue(r.json["recipe"]["zutaten_collage"])
        # Speichern ohne das Feld (z. B. per CLI) lässt den Haken stehen
        body = recipe_body(); body["id"] = rec["id"]
        self.assertTrue(self.admin.post("recipe_save", {"recipe": body}).json["recipe"]["zutaten_collage"])
        # Mitgeschickt wird es übernommen
        body["zutaten_collage"] = False
        self.assertFalse(self.admin.post("recipe_save", {"recipe": body}).json["recipe"]["zutaten_collage"])
        self.assertEqual(self.admin.post("recipe_collage", {"id": 999999, "on": True}).status, 404)

        u, pw = self.new_user()
        v = SRV.client()
        v.login(u["email"], pw)
        self.assertEqual(v.post("recipe_collage", {"id": rec["id"], "on": True}).status, 403)

    def test_viewer_cannot_edit(self):
        u, pw = self.new_user()
        viewer = SRV.client()
        viewer.login(u["email"], pw)
        self.assertEqual(viewer.post("recipe_save", {"recipe": recipe_body()}).status, 403)
        guest = SRV.client()
        guest.start()
        self.assertEqual(guest.post("recipe_save", {"recipe": recipe_body()}).status, 401)

    def test_delete(self):
        rec = self.new_recipe()
        self.assertEqual(self.admin.post("recipe_delete", {"id": rec["id"]}).status, 200)
        self.assertEqual(self.admin.get("recipe", id=rec["id"]).status, 404)


class ProductTest(Base):
    def test_crud(self):
        r = self.admin.post("product_save", {"name": "Testmehl", "price": "2,49", "category": "Backen"})
        pid = r.json["id"]
        p = next(p for p in self.admin.get("products").json["products"] if p["id"] == pid)
        self.assertEqual((p["price"], p["category"]), (2.49, "Backen"))

        self.admin.post("product_save", {"id": pid, "name": "Testmehl", "price": "", "category": None})
        p = next(p for p in self.admin.get("products").json["products"] if p["id"] == pid)
        self.assertIsNone(p["price"])

        self.assertEqual(self.admin.post("product_save", {"name": ""}).status, 400)
        self.admin.post("product_delete", {"id": pid})
        self.assertNotIn(pid, [p["id"] for p in self.admin.get("products").json["products"]])

    def test_product_pack_and_basics(self):
        name = "Testsalz " + os.urandom(3).hex()
        pid = self.admin.post("product_save", {"name": name, "category": "Grundausstattung", "pack": "Packung 500 g"}).json["id"]
        p = next(p for p in self.admin.get("products").json["products"] if p["id"] == pid)
        self.assertEqual(p["pack"], "Packung 500 g")
        self.assertIn(name, SRV.client().get("recipes").json["basics"])  # auch für Gäste sichtbar
        self.admin.post("product_save", {"id": pid, "name": name, "category": "Würzen"})
        self.assertNotIn(name, SRV.client().get("recipes").json["basics"])
        self.admin.post("product_delete", {"id": pid})

    def test_guest_cannot_see_products(self):
        self.assertEqual(SRV.client().get("products").status, 401)


class CommentTest(Base):
    def setUp(self):
        super().setUp()
        self.rec = self.new_recipe(status="fertig")

    def guest(self):
        g = SRV.client()
        g.start()
        return g

    def test_guest_comment_needs_approval(self):
        g = self.guest()
        step = self.rec["steps"][0]["id"]
        r = g.post("comment_add", {"recipe_id": self.rec["id"], "step_id": step, "text": "Mehr Salz", "name": "Gast Gerd"})
        self.assertEqual(r.status, 200, r.text)
        self.assertTrue(r.json["pending"])

        # Verfasser sieht ihn, andere Gäste nicht
        mine = g.get("recipe", id=self.rec["id"]).json["recipe"]["comments"]
        self.assertEqual(len(mine), 1)
        self.assertTrue(mine[0]["mine"])
        self.assertTrue(mine[0]["guest"])
        self.assertEqual(mine[0]["user_name"], "Gast Gerd")
        self.assertEqual(self.guest().get("recipe", id=self.rec["id"]).json["recipe"]["comments"], [])
        self.assertEqual(g.get("me").json["guest_name"], "Gast Gerd")

        # Anleger sieht ihn in der Freigabe-Liste
        pending = self.admin.get("pending").json["comments"]
        c = next(c for c in pending if c["recipe_id"] == self.rec["id"])
        self.assertEqual(c["step_nr"], 1)
        self.assertGreaterEqual(self.admin.get("me").json["pending"], 1)
        item = next(r for r in self.admin.get("recipes").json["recipes"] if r["id"] == self.rec["id"])
        self.assertEqual(item["pending_comments"], 1)
        item = next(r for r in self.guest().get("recipes").json["recipes"] if r["id"] == self.rec["id"])
        self.assertEqual(item["pending_comments"], 0)

        r = self.admin.post("comment_approve", {"ids": [c["id"]]})
        self.assertEqual(r.status, 200)
        self.assertEqual(len(self.guest().get("recipe", id=self.rec["id"]).json["recipe"]["comments"]), 1)
        item = next(r for r in self.admin.get("recipes").json["recipes"] if r["id"] == self.rec["id"])
        self.assertEqual(item["open_comments"], 1)

        self.admin.post("comment_done", {"id": c["id"], "done": True})
        item = next(r for r in self.admin.get("recipes").json["recipes"] if r["id"] == self.rec["id"])
        self.assertEqual(item["open_comments"], 0)

    def test_logged_in_comment_visible_immediately(self):
        r = self.admin.post("comment_add", {"recipe_id": self.rec["id"], "text": "Passt"})
        self.assertFalse(r.json["pending"])
        c = self.guest().get("recipe", id=self.rec["id"]).json["recipe"]["comments"]
        self.assertEqual(c[0]["user_name"], ADMIN["name"])

    def test_guest_validation(self):
        g = self.guest()
        self.assertEqual(g.post("comment_add", {"recipe_id": self.rec["id"], "text": "x", "name": "A"}).status, 400)
        self.assertEqual(g.post("comment_add", {"recipe_id": self.rec["id"], "text": " ", "name": "Anna"}).status, 400)
        self.assertEqual(g.post("comment_add", {"recipe_id": self.rec["id"], "step_id": 999999, "text": "x", "name": "Anna"}).status, 400)
        draft = self.new_recipe()
        self.assertEqual(g.post("comment_add", {"recipe_id": draft["id"], "text": "x", "name": "Anna"}).status, 404)

    def test_honeypot_silently_drops(self):
        g = self.guest()
        r = g.post("comment_add", {"recipe_id": self.rec["id"], "text": "Spam", "name": "Bot", "website": "http://spam"})
        self.assertEqual(r.json, {"ok": True})
        self.assertEqual(self.admin.get("recipe", id=self.rec["id"]).json["recipe"]["comments"], [])

    def test_delete_rights(self):
        g = self.guest()
        g.post("comment_add", {"recipe_id": self.rec["id"], "text": "Meins", "name": "Gina"})
        other = self.guest()
        other.post("comment_add", {"recipe_id": self.rec["id"], "text": "Fremd", "name": "Otto"})
        ids = {c["text"]: c["id"] for c in self.admin.get("recipe", id=self.rec["id"]).json["recipe"]["comments"]}

        self.assertEqual(g.post("comment_delete", {"id": ids["Fremd"]}).status, 403)
        self.assertEqual(g.post("comment_delete", {"id": ids["Meins"]}).status, 200)
        self.assertEqual(self.admin.post("comment_delete", {"id": ids["Fremd"]}).status, 200)
        self.assertEqual(self.admin.get("recipe", id=self.rec["id"]).json["recipe"]["comments"], [])

    def test_viewer_cannot_approve(self):
        u, pw = self.new_user()
        v = SRV.client()
        v.login(u["email"], pw)
        self.assertEqual(v.post("comment_approve", {"ids": [1]}).status, 403)
        self.assertEqual(v.get("pending").status, 403)


class UploadTest(Base):
    def upload(self, client, rec_id, data, slot="cover", step_id="", chunk=None, upload_id=None):
        uid = upload_id or os.urandom(16).hex()
        chunk = chunk or len(data)
        off, res = 0, None
        while res is None or "media" not in res:
            r = client.post_form("upload", {"upload_id": uid, "offset": off, "total": len(data), "recipe_id": rec_id,
                                            "slot": slot, "step_id": step_id},
                                 {"chunk": ("x.png", data[off:off + chunk])})
            if r.status != 200:
                return r
            res = r.json
            off = res.get("received", off)
        return r

    def test_chunked_upload_and_media_management(self):
        rec = self.new_recipe()
        r = self.upload(self.admin, rec["id"], PNG, chunk=1000)
        self.assertEqual(r.status, 200, r.text)
        m = r.json["media"]
        self.assertEqual((m["kind"], m["mime"], m["slot"], m["size"]), ("image", "image/png", "cover", len(PNG)))
        self.assertEqual((m["width"], m["height"]), (192, 192))
        self.assertRegex(m["url"], rf"^uploads/r{rec['id']}/[0-9a-f]{{24}}\.png$")
        self.assertEqual((SRV.app_dir / m["url"]).read_bytes(), PNG)

        step = rec["steps"][0]["id"]
        a = self.upload(self.admin, rec["id"], PNG, slot="step", step_id=step).json["media"]
        b = self.upload(self.admin, rec["id"], PNG, slot="step", step_id=step).json["media"]
        self.assertEqual((a["pos"], b["pos"]), (0, 1))

        item = next(x for x in self.admin.get("recipes").json["recipes"] if x["id"] == rec["id"])
        self.assertEqual(item["photos_done"], 2)
        self.assertEqual(item["cover_url"], m["url"])

        self.assertEqual(self.admin.post("media_order", {"ids": [b["id"], a["id"]]}).status, 200)
        media = {x["id"]: x for x in self.admin.get("recipe", id=rec["id"]).json["recipe"]["media"]}
        self.assertEqual((media[b["id"]]["pos"], media[a["id"]]["pos"]), (0, 1))

        r = self.admin.post("media_update", {"id": a["id"], "caption": " Alles rein ", "slot": "zutaten"})
        self.assertEqual(r.json["media"]["caption"], "Alles rein")
        self.assertEqual((r.json["media"]["slot"], r.json["media"]["step_id"]), ("zutaten", None))
        self.assertEqual(self.admin.post("media_update", {"id": a["id"], "slot": "../etc"}).status, 400)
        self.assertEqual(self.admin.post("media_update", {"id": a["id"], "slot": "step", "step_id": 999999}).status, 400)

        # Schritt löschen → Foto wandert nach "extra"
        body = recipe_body(id=rec["id"], steps=[{"text": "anderer Schritt"}])
        out = self.admin.post("recipe_save", {"recipe": body}).json["recipe"]
        moved = next(x for x in out["media"] if x["id"] == b["id"])
        self.assertEqual((moved["slot"], moved["step_id"]), ("extra", None))

        self.admin.post("media_delete", {"id": m["id"]})
        self.assertFalse((SRV.app_dir / m["url"]).exists())

        self.admin.post("recipe_delete", {"id": rec["id"]})
        self.assertFalse((SRV.app_dir / "uploads" / f"r{rec['id']}" / Path(b["url"]).name).exists())

    def test_resume_after_duplicate_chunk(self):
        rec = self.new_recipe()
        uid = os.urandom(16).hex()
        first = self.admin.post_form("upload", {"upload_id": uid, "offset": 0, "total": len(PNG), "recipe_id": rec["id"],
                                                "slot": "cover"}, {"chunk": ("x.png", PNG[:500])})
        self.assertEqual(first.json, {"received": 500})
        # Gleiches Stück nochmal (z. B. nach Funkloch) → Server meldet Stand, hängt nichts doppelt an
        again = self.admin.post_form("upload", {"upload_id": uid, "offset": 0, "total": len(PNG), "recipe_id": rec["id"],
                                                "slot": "cover"}, {"chunk": ("x.png", PNG[:500])})
        self.assertEqual(again.json, {"received": 500})
        done = self.admin.post_form("upload", {"upload_id": uid, "offset": 500, "total": len(PNG), "recipe_id": rec["id"],
                                               "slot": "cover"}, {"chunk": ("x.png", PNG[500:])})
        self.assertEqual(done.json["media"]["size"], len(PNG))

    def test_rejects_bad_uploads(self):
        rec = self.new_recipe()
        r = self.upload(self.admin, rec["id"], b"<?php echo 1; ?>")
        self.assertEqual(r.status, 400)
        self.assertIn("Dateityp nicht erlaubt", r.json["error"])
        self.assertEqual(self.upload(self.admin, rec["id"], PNG, upload_id="../../x").status, 400)
        self.assertEqual(self.upload(self.admin, rec["id"], PNG, slot="evil").status, 400)
        self.assertEqual(self.upload(self.admin, rec["id"], PNG, slot="step").status, 400)
        self.assertEqual(self.upload(self.admin, 999999, PNG).status, 404)
        r = self.admin.post_form("upload", {"upload_id": os.urandom(16).hex(), "offset": 0, "total": 10,
                                            "recipe_id": rec["id"], "slot": "cover"}, {"chunk": ("x", b"x" * 20)})
        self.assertEqual(r.status, 400)

        u, pw = self.new_user()
        v = SRV.client()
        v.login(u["email"], pw)
        self.assertEqual(self.upload(v, rec["id"], PNG).status, 403)

    def test_media_order_rejects_mixed_recipes(self):
        r1, r2 = self.new_recipe(), self.new_recipe()
        a = self.upload(self.admin, r1["id"], PNG).json["media"]
        b = self.upload(self.admin, r2["id"], PNG).json["media"]
        self.assertEqual(self.admin.post("media_order", {"ids": [a["id"], b["id"]]}).status, 400)
        self.assertEqual(self.admin.post("media_order", {"ids": []}).status, 400)


    def test_rotate_photo(self):
        rec = self.new_recipe()
        m = self.upload(self.admin, rec["id"], PNG).json["media"]
        old = SRV.app_dir / m["url"]
        r = self.admin.post("media_rotate", {"id": m["id"], "deg": 90})
        self.assertEqual(r.status, 200, r.text)
        n = r.json["media"]
        self.assertNotEqual(n["url"], m["url"])  # neuer Name, damit kein Cache das alte Bild zeigt
        self.assertFalse(old.exists())
        data = (SRV.app_dir / n["url"]).read_bytes()
        self.assertEqual(png_size(data), (192, 192))
        self.assertEqual(n["size"], len(data))
        self.assertEqual(self.admin.post("media_rotate", {"id": m["id"], "deg": 45}).status, 400)
        self.assertEqual(self.admin.post("media_rotate", {"id": 999999, "deg": 90}).status, 404)

        u, pw = self.new_user()
        v = SRV.client()
        v.login(u["email"], pw)
        self.assertEqual(v.post("media_rotate", {"id": m["id"], "deg": 90}).status, 403)

    def test_step_video_counts_as_done(self):
        rec = self.new_recipe()
        mp4 = tiny_mp4()
        r = self.admin.post_form("upload", {"upload_id": os.urandom(16).hex(), "offset": 0, "total": len(mp4),
                                            "recipe_id": rec["id"], "slot": "step", "step_id": rec["steps"][0]["id"],
                                            "width": 320, "height": 240}, {"chunk": ("x.mp4", mp4)})
        self.assertEqual(r.status, 200, r.text)
        item = next(x for x in self.admin.get("recipes").json["recipes"] if x["id"] == rec["id"])
        self.assertEqual((item["photos_done"], item["videos"]), (1, 1))

    def test_rotate_video_swaps_size(self):
        rec = self.new_recipe()
        mp4 = tiny_mp4()
        r = self.admin.post_form("upload", {"upload_id": os.urandom(16).hex(), "offset": 0, "total": len(mp4),
                                            "recipe_id": rec["id"], "slot": "cover", "width": 320, "height": 240},
                                 {"chunk": ("x.mp4", mp4)})
        self.assertEqual(r.status, 200, r.text)
        m = r.json["media"]
        self.assertEqual((m["kind"], m["mime"]), ("video", "video/mp4"))
        n = self.admin.post("media_rotate", {"id": m["id"], "deg": 270}).json["media"]
        self.assertEqual((n["width"], n["height"]), (240, 320))
        data = (SRV.app_dir / n["url"]).read_bytes()
        self.assertEqual(len(data), len(mp4))  # nur die Matrix ändert sich
        i = data.index(b"tkhd") + 4 + 40
        self.assertEqual(struct.unpack(">4i", data[i:i + 16]), (0, -0x10000, 0, 0x10000))


    def test_trim_video(self):
        rec = self.new_recipe()
        mp4 = tiny_mp4()
        m = self.admin.post_form("upload", {"upload_id": os.urandom(16).hex(), "offset": 0, "total": len(mp4),
                                            "recipe_id": rec["id"], "slot": "cover"}, {"chunk": ("x.mp4", mp4)}).json["media"]
        self.assertEqual((m["trim_start"], m["trim_end"]), (None, None))
        upd = lambda **b: self.admin.post("media_update", {"id": m["id"], **b})

        r = upd(trim_start=1.234, trim_end="4,5")
        self.assertEqual(r.status, 200, r.text)
        self.assertEqual((r.json["media"]["trim_start"], r.json["media"]["trim_end"]), (1.23, 4.5))
        # Nur das Ende ändern, der Anfang bleibt
        self.assertEqual(upd(trim_end=6).json["media"]["trim_start"], 1.23)
        # Schnitt bleibt beim Drehen und Neuladen erhalten
        self.admin.post("media_rotate", {"id": m["id"], "deg": 90})
        got = next(x for x in self.admin.get("recipe", id=rec["id"]).json["recipe"]["media"] if x["id"] == m["id"])
        self.assertEqual((got["trim_start"], got["trim_end"]), (1.23, 6.0))
        # Ungültig: Ende zu früh, negativ, kein Zahlenwert
        for bad in ({"trim_end": 1.5}, {"trim_start": -1}, {"trim_start": "abc"}, {"trim_start": 5.8}):
            self.assertEqual(upd(**bad).status, 400, bad)
        # Anfang 0 = nicht beschnitten; null setzt zurück
        self.assertIsNone(upd(trim_start=0).json["media"]["trim_start"])
        r = upd(trim_start=None, trim_end=None).json["media"]
        self.assertEqual((r["trim_start"], r["trim_end"]), (None, None))
        self.assertEqual(upd(trim_start=2).json["media"]["trim_end"], None)  # nur Anfang, bis zum Schluss

        # Fotos lassen sich nicht beschneiden, Anschauer dürfen nicht
        img = self.upload(self.admin, rec["id"], PNG).json["media"]
        self.assertEqual(self.admin.post("media_update", {"id": img["id"], "trim_start": 1}).status, 400)
        u, pw = self.new_user()
        v = SRV.client()
        v.login(u["email"], pw)
        self.assertEqual(v.post("media_update", {"id": m["id"], "trim_start": 1}).status, 403)


class VersionTest(Base):
    def test_version_public_and_stable(self):
        a = SRV.client().get("version")
        self.assertEqual(a.status, 200)
        self.assertRegex(a.json["version"], r"^[0-9a-f]{16}$")
        self.assertEqual(SRV.client().get("version").json, a.json)

    def test_version_changes_with_app_files(self):
        before = SRV.client().get("version").json["version"]
        css = SRV.app_dir / "app.css"
        old = css.read_bytes()
        try:
            css.write_bytes(old + b"\n/* neu */\n")
            self.assertNotEqual(SRV.client().get("version").json["version"], before)
        finally:
            css.write_bytes(old)
        self.assertEqual(SRV.client().get("version").json["version"], before)


class UserTest(Base):
    def test_user_management(self):
        u, _ = self.new_user()
        users = self.admin.get("users").json["users"]
        self.assertIn(u["email"], [x["email"] for x in users])
        self.assertNotIn("pass_hash", users[0])

        self.assertEqual(self.admin.post("user_save", {"name": "X", "email": u["email"], "role": "anschauer",
                                                       "password": "passwort1"}).status, 400)  # doppelt
        self.assertEqual(self.admin.post("user_save", {"name": "X", "email": "kaputt", "role": "anschauer",
                                                       "password": "passwort1"}).status, 400)
        self.assertEqual(self.admin.post("user_save", {"name": "X", "email": "x@example.org", "role": "chef",
                                                       "password": "passwort1"}).status, 400)
        self.assertEqual(self.admin.post("user_save", {"name": "X", "email": "y@example.org", "role": "anschauer"}).status, 400)
        self.assertEqual(self.admin.post("user_save", {"name": "X", "email": "z@example.org", "role": "anschauer",
                                                       "password": "kurz"}).status, 400)

        self.assertEqual(self.admin.post("user_save", {"id": u["id"], "name": "Neu", "email": u["email"],
                                                       "role": "anleger"}).status, 200)
        self.assertEqual(self.admin.post("user_delete", {"id": u["id"]}).status, 200)
        self.assertNotIn(u["email"], [x["email"] for x in self.admin.get("users").json["users"]])

    def test_last_anleger_protected(self):
        me = self.admin.get("me").json["user"]
        others = [x for x in self.admin.get("users").json["users"] if x["role"] == "anleger" and x["id"] != me["id"]]
        for o in others:
            self.admin.post("user_delete", {"id": o["id"]})
        r = self.admin.post("user_save", {"id": me["id"], "name": me["name"], "email": me["email"], "role": "anschauer"})
        self.assertEqual(r.status, 400)
        self.assertEqual(self.admin.post("user_delete", {"id": me["id"]}).status, 400)

    def test_viewer_cannot_manage_users(self):
        u, pw = self.new_user()
        v = SRV.client()
        v.login(u["email"], pw)
        self.assertEqual(v.get("users").status, 403)
        self.assertEqual(v.post("user_save", {"name": "H", "email": "h@example.org", "role": "anleger",
                                              "password": "passwort1"}).status, 403)


if __name__ == "__main__":
    unittest.main()
