"""Tests für cli/foodbox.py: Hilfsfunktionen direkt, Befehle gegen einen echten Server."""
import importlib.util
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from server import APP, PHP, ROOT, AppServer
from test_api import tiny_mp4

CLI = ROOT / "cli" / "foodbox.py"
spec = importlib.util.spec_from_file_location("foodbox_cli", CLI)
fb = importlib.util.module_from_spec(spec)
spec.loader.exec_module(fb)


class HelperTest(unittest.TestCase):
    def test_price_arg(self):
        self.assertEqual(fb.price_arg("2,49"), 2.49)
        self.assertEqual(fb.price_arg(" 3,00 € "), 3.0)
        self.assertEqual(fb.price_arg("1.5"), 1.5)
        for empty in ["", "-", "null"]:
            self.assertIsNone(fb.price_arg(empty))
        with self.assertRaises(ValueError):
            fb.price_arg("teuer")

    def test_euro(self):
        self.assertEqual(fb.euro(None), "–")
        self.assertEqual(fb.euro(2.5), "2,50 €")
        self.assertEqual(fb.euro(0), "0,00 €")

    def test_step_id(self):
        rec = {"title": "X", "steps": [{"id": 11}, {"id": 12}]}
        self.assertIsNone(fb.step_id(rec, None))
        self.assertEqual(fb.step_id(rec, 2), 12)
        for bad in (0, 3):
            with self.assertRaises(fb.ApiError):
                fb.step_id(rec, bad)


class ConfigTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.conf = Path(self.tmp.name)
        p = mock.patch.object(fb, "CONF", self.conf)
        p.start()
        self.addCleanup(p.stop)
        env = mock.patch.dict(os.environ, {}, clear=False)
        env.start()
        self.addCleanup(env.stop)
        os.environ.pop("FOODBOX_URL", None)
        os.environ.pop("FOODBOX_TOKEN_FILE", None)

    def test_base_url_sources(self):
        with self.assertRaises(fb.ApiError):
            fb.base_url()
        (self.conf / "url").write_text("https://datei.example/\n")
        self.assertEqual(fb.base_url(), "https://datei.example")
        os.environ["FOODBOX_URL"] = "https://env.example/"
        self.assertEqual(fb.base_url(), "https://env.example")

    def test_token_sources(self):
        with self.assertRaises(fb.ApiError):
            fb.token()
        (self.conf / "token").write_text("kein-schluessel")
        with self.assertRaises(fb.ApiError):
            fb.token()
        (self.conf / "token").write_text("fb_abc\n")
        self.assertEqual(fb.token(), "fb_abc")
        other = self.conf / "anderer"
        other.write_text("fb_xyz")
        os.environ["FOODBOX_TOKEN_FILE"] = str(other)
        self.assertEqual(fb.token(), "fb_xyz")


@unittest.skipUnless(PHP, "php nicht installiert")
class CliAgainstServerTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.srv = AppServer(seed=True).__enter__()
        admin = cls.srv.admin()
        cls.admin = admin
        tok = admin.post("token_create", {"name": "CLI-Test"}).json["token"]
        cls.tmp = tempfile.TemporaryDirectory()
        cls.token_file = Path(cls.tmp.name) / "token"
        cls.token_file.write_text(tok)
        cls.env = {**os.environ, "FOODBOX_URL": cls.srv.base, "FOODBOX_TOKEN_FILE": str(cls.token_file),
                   "HOME": cls.tmp.name}

    @classmethod
    def tearDownClass(cls):
        cls.srv.__exit__(None, None, None)
        cls.tmp.cleanup()

    def run_cli(self, *args, stdin=None, ok=True):
        p = subprocess.run([sys.executable, str(CLI), *map(str, args)], env=self.env, input=stdin,
                           capture_output=True, text=True, timeout=60)
        if ok:
            self.assertEqual(p.returncode, 0, p.stderr)
        return p

    def test_me_and_recipes(self):
        self.assertEqual(json.loads(self.run_cli("me").stdout)["role"], "anleger")
        out = self.run_cli("recipes").stdout
        self.assertIn("Tomaten-Pasta", out)

    def test_new_save_publish_roundtrip(self):
        new = {"title": "CLI-Suppe", "portions": 2, "ingredients": [{"name": "Wasser", "price": 0.1}],
               "steps": [{"text": "Kochen", "minutes": 5}]}
        out = self.run_cli("new", "-", stdin=json.dumps({"recipe": {**new, "id": 123}})).stdout
        self.assertRegex(out, r"Gespeichert: #\d+ CLI-Suppe \(Entwurf\)")
        rid = int(out.split("#")[1].split()[0])

        rec = json.loads(self.run_cli("recipe", rid).stdout)
        rec["subtitle"] = "geändert"
        self.run_cli("save", "-", stdin=json.dumps(rec))
        self.assertEqual(self.admin.get("recipe", id=rid).json["recipe"]["subtitle"], "geändert")

        summary = self.run_cli("recipe", rid, "--summary").stdout
        self.assertIn("Tüte 0,10 €", summary)
        self.assertIn("1. Kochen [5 Min.]", summary)

        self.assertIn("veröffentlicht", self.run_cli("publish", rid).stdout)
        self.assertIn("Entwurf", self.run_cli("unpublish", rid).stdout)

        p = self.run_cli("save", "-", stdin=json.dumps({"title": "ohne id"}), ok=False)
        self.assertEqual(p.returncode, 1)
        self.assertIn("keine id", p.stderr)

        self.run_cli("delete-recipe", rid)
        self.assertEqual(self.admin.get("recipe", id=rid).status, 404)

    def test_product_set_updates_existing(self):
        self.run_cli("product-set", "CLI-Reis", "1,99", "--category", "Kohlenhydrat")
        self.run_cli("product-set", "cli-reis", "2,29")  # gleicher Name → aktualisieren, Kategorie behalten
        rows = [p for p in self.admin.get("products").json["products"] if p["name"].lower() == "cli-reis"]
        self.assertEqual(len(rows), 1)
        self.assertEqual((rows[0]["price"], rows[0]["category"]), (2.29, "Kohlenhydrat"))
        self.assertIn("cli-reis", self.run_cli("products", "--search", "CLI-R").stdout)  # Name in neuer Schreibweise
        self.run_cli("product-delete", rows[0]["id"])

    def test_comments_and_approve(self):
        rid = self.admin.post("recipe_save", {"recipe": {"title": "Kommentiert", "status": "fertig",
                                                          "steps": [{"text": "A"}, {"text": "B"}]}}).json["recipe"]["id"]
        self.run_cli("comment", rid, "Von Claude", "--step", 2)
        rec = self.admin.get("recipe", id=rid).json["recipe"]
        self.assertEqual(rec["comments"][0]["step_id"], rec["steps"][1]["id"])
        p = self.run_cli("comment", rid, "x", "--step", 5, ok=False)
        self.assertIn("nur 2 Schritte", p.stderr)

        guest = self.srv.client()
        guest.start()
        guest.post("comment_add", {"recipe_id": rid, "text": "Gast sagt", "name": "Gerda"})
        pend = self.run_cli("pending").stdout
        self.assertIn("Gast sagt", pend)
        cid = int(pend.split("Gast sagt")[0].rsplit("#", 1)[1].split()[0])
        self.assertIn("1 freigegeben", self.run_cli("approve", cid).stdout)
        self.run_cli("comment-done", cid)
        self.assertTrue(next(c for c in self.admin.get("recipe", id=rid).json["recipe"]["comments"] if c["id"] == cid)["done"])
        self.run_cli("comment-delete", cid)

    def test_upload_media_commands(self):
        rid = self.admin.post("recipe_save", {"recipe": {"title": "Mit Foto", "steps": [{"text": "A"}]}}).json["recipe"]["id"]
        img = APP / "icons" / "icon-512.png"
        out = self.run_cli("upload", rid, img, "--step", 1, "--caption", "Schritt eins").stdout
        self.assertIn("Hochgeladen", out)
        self.assertIn("Schritt 1", out)
        self.run_cli("upload", rid, img, "--slot", "cover")
        media = self.admin.get("recipe", id=rid).json["recipe"]["media"]
        self.assertEqual(len(media), 2)
        self.assertEqual(media[0]["caption"], "Schritt eins")

        listing = self.run_cli("media", rid).stdout
        self.assertIn("Schritt 1", listing)
        self.assertIn(self.srv.base + "/uploads/", listing)

        p = self.run_cli("upload", rid, img, ok=False)
        self.assertIn("--step N oder --slot", p.stderr)

        self.run_cli("media-caption", media[1]["id"], "Titelbild")
        self.run_cli("media-delete", media[0]["id"])
        media = self.admin.get("recipe", id=rid).json["recipe"]["media"]
        self.assertEqual([m["caption"] for m in media], ["Titelbild"])

    def test_media_trim(self):
        rid = self.admin.post("recipe_save", {"recipe": {"title": "Mit Video", "steps": [{"text": "A"}]}}).json["recipe"]["id"]
        with tempfile.TemporaryDirectory() as d:
            vid = Path(d) / "clip.mp4"
            vid.write_bytes(tiny_mp4())
            self.run_cli("upload", rid, vid, "--step", 1)
        mid = self.admin.get("recipe", id=rid).json["recipe"]["media"][0]["id"]
        self.assertIn("von 1.5 s bis 4 s", self.run_cli("media-trim", mid, "1.5", "4").stdout)
        self.assertIn("[Schnitt 1.5–4 s]", self.run_cli("media", rid).stdout)
        self.assertIn("bis zum Schluss", self.run_cli("media-trim", mid, "2").stdout)
        self.assertIn("läuft wieder ganz", self.run_cli("media-trim", mid, "--reset").stdout)
        self.assertNotIn("Schnitt", self.run_cli("media", rid).stdout)
        self.assertIn("START", self.run_cli("media-trim", mid, ok=False).stderr)

    def test_call_and_errors(self):
        p = self.run_cli("call", "recipe", "--param", "id=999999", ok=False)
        self.assertIn("HTTP 404", p.stderr)
        data = json.loads(self.run_cli("call", "me").stdout)
        self.assertEqual(data["user"]["role"], "anleger")

    def test_bad_token(self):
        bad = Path(self.tmp.name) / "bad"
        bad.write_text("fb_falsch")
        p = subprocess.run([sys.executable, str(CLI), "me"], env={**self.env, "FOODBOX_TOKEN_FILE": str(bad)},
                           capture_output=True, text=True, timeout=30)
        self.assertEqual(p.returncode, 1)
        self.assertIn("HTTP 401", p.stderr)


if __name__ == "__main__":
    unittest.main()
