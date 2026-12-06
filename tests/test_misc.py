"""PHP-Unit-Tests, Migration älterer Datenbanken und statische Prüfungen der App-Dateien."""
import json
import re
import sqlite3
import subprocess
import unittest

from server import APP, PHP, ROOT, AppServer


@unittest.skipUnless(PHP, "php nicht installiert")
class PhpUnitTest(unittest.TestCase):
    def test_php_unit(self):
        p = subprocess.run([PHP, str(ROOT / "tests" / "php" / "unit.php")], capture_output=True, text=True, timeout=60)
        self.assertEqual(p.returncode, 0, p.stdout + p.stderr)

    def test_php_syntax(self):
        for f in sorted(APP.rglob("*.php")):
            if f.name == "config.php":
                continue
            p = subprocess.run([PHP, "-l", str(f)], capture_output=True, text=True)
            self.assertEqual(p.returncode, 0, f"{f}: {p.stdout}{p.stderr}")


@unittest.skipUnless(PHP, "php nicht installiert")
class MigrationTest(unittest.TestCase):
    """Eine Installation aus der Zeit vor Gast-Kommentaren, API-Schlüsseln, Bildkommentaren und Timern
    wird beim ersten API-Aufruf nachgerüstet, ohne Daten zu verlieren."""

    def test_old_database_is_migrated(self):
        with AppServer(seed=False) as srv:
            admin = srv.admin()
            rid = admin.post("recipe_save", {"recipe": {"title": "Alt", "status": "fertig", "steps": [{"text": "A"}]}}).json["recipe"]["id"]
            admin.post("comment_add", {"recipe_id": rid, "text": "alter Kommentar"})

            db = sqlite3.connect(srv.app_dir / "data" / "foodbox.sqlite")
            db.executescript("""
                DROP TABLE fb_tokens;
                ALTER TABLE fb_comments DROP COLUMN approved;
                ALTER TABLE fb_comments DROP COLUMN author_name;
                ALTER TABLE fb_comments DROP COLUMN ip_hash;
                ALTER TABLE fb_media DROP COLUMN pos;
                ALTER TABLE fb_media DROP COLUMN caption;
                ALTER TABLE fb_media DROP COLUMN trim_start;
                ALTER TABLE fb_media DROP COLUMN trim_end;
                ALTER TABLE fb_steps DROP COLUMN timer;
            """)
            db.commit()
            db.close()

            rec = srv.client().get("recipe", id=rid)
            self.assertEqual(rec.status, 200, rec.text)
            comments = rec.json["recipe"]["comments"]
            self.assertEqual(len(comments), 1)
            self.assertTrue(comments[0]["approved"])  # Altbestand bleibt sichtbar
            self.assertEqual(rec.json["recipe"]["steps"][0]["timer"], False)

            db = sqlite3.connect(srv.app_dir / "data" / "foodbox.sqlite")
            cols = lambda t: {r[1] for r in db.execute(f"PRAGMA table_info({t})")}
            self.assertLessEqual({"approved", "author_name", "ip_hash"}, cols("fb_comments"))
            self.assertLessEqual({"pos", "caption", "trim_start", "trim_end"}, cols("fb_media"))
            self.assertIn("timer", cols("fb_steps"))
            self.assertIn("token_hash", cols("fb_tokens"))
            db.close()

            self.assertEqual(admin.post("token_create", {}).status, 200)


class StaticFilesTest(unittest.TestCase):
    def test_service_worker_shell_files_exist(self):
        sw = (APP / "sw.js").read_text()
        shell = re.search(r"const SHELL = \[(.*?)\];", sw, re.S).group(1)
        files = re.findall(r"'([^']+)'", shell)
        self.assertIn("index.html", files)
        for f in files:
            if f == "./":
                continue
            self.assertTrue((APP / f).is_file(), f"sw.js SHELL verweist auf fehlende Datei {f}")

    def test_manifest_icons_exist(self):
        m = json.loads((APP / "manifest.webmanifest").read_text())
        for icon in m.get("icons", []):
            self.assertTrue((APP / icon["src"]).is_file(), icon["src"])

    def test_index_html_references_exist(self):
        html = (APP / "index.html").read_text()
        for ref in re.findall(r'(?:src|href)="([^"#?:]+)"', html):
            if ref.startswith(("/", "http")) or ref in ("./", "."):
                continue
            self.assertTrue((APP / ref).exists(), f"index.html verweist auf fehlende Datei {ref}")

    def test_seed_is_valid(self):
        seed = json.loads((APP / "seed" / "seed.json").read_text())
        self.assertTrue(seed["products"])
        for r in seed["recipes"]:
            self.assertTrue(r["title"])
            self.assertTrue(r["steps"])
            if r.get("cover"):
                self.assertTrue((APP / "seed" / r["cover"]).is_file(), r["cover"])

    def test_htaccess_protects_sensitive_dirs(self):
        for d in ["lib", "data", "seed", "uploads", "uploads/tmp"]:
            self.assertTrue((APP / d / ".htaccess").is_file(), d)
        self.assertIn("config", (APP / ".htaccess").read_text())


if __name__ == "__main__":
    unittest.main()
