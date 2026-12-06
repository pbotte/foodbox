"""Testumgebung: kopiert app/ in ein Temp-Verzeichnis, startet `php -S` und richtet die App per install.php mit SQLite ein.

Das Repository selbst bleibt unberührt (config.php, data/, uploads/ entstehen nur in der Kopie).
"""
import http.cookiejar
import json
import os
import shutil
import socket
import subprocess
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
APP = ROOT / "app"
PHP = shutil.which("php")

ADMIN = {"name": "Anna Anleger", "email": "anna@example.org", "password": "geheim123"}


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


class Response:
    def __init__(self, status: int, body: bytes, headers):
        self.status = status
        self.body = body
        self.headers = headers

    @property
    def json(self):
        return json.loads(self.body)

    @property
    def text(self):
        return self.body.decode("utf-8", errors="replace")


class Client:
    """Browser-ähnlicher Client mit eigenem Cookie-Speicher (= eigene PHP-Sitzung) und CSRF-Token."""

    def __init__(self, base: str, token: str | None = None):
        self.base = base
        self.token = token
        self.csrf = None
        self.jar = http.cookiejar.CookieJar()
        self.opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(self.jar))

    def raw(self, path: str, data: bytes | None = None, headers: dict | None = None) -> Response:
        req = urllib.request.Request(self.base + path, data=data, headers=headers or {})
        try:
            with self.opener.open(req, timeout=30) as r:
                return Response(r.status, r.read(), r.headers)
        except urllib.error.HTTPError as e:
            with e:
                return Response(e.code, e.read(), e.headers)

    def _headers(self, extra=None):
        h = dict(extra or {})
        if self.token:
            h["X-Foodbox-Token"] = self.token
        if self.csrf:
            h["X-CSRF"] = self.csrf
        return h

    def get(self, action: str, **params) -> Response:
        qs = urllib.parse.urlencode({"action": action, **params})
        return self.raw(f"/api.php?{qs}", headers=self._headers())

    def post(self, action: str, body: dict | None = None) -> Response:
        return self.raw(f"/api.php?action={action}", data=json.dumps(body or {}).encode(),
                        headers=self._headers({"Content-Type": "application/json"}))

    def post_form(self, action: str, fields: dict, files: dict) -> Response:
        boundary = "----foodboxtest" + os.urandom(8).hex()
        parts = []
        for k, v in fields.items():
            parts.append(f'--{boundary}\r\nContent-Disposition: form-data; name="{k}"\r\n\r\n{v}\r\n'.encode())
        for k, (name, content) in files.items():
            parts.append(f'--{boundary}\r\nContent-Disposition: form-data; name="{k}"; filename="{name}"\r\n'
                         f'Content-Type: application/octet-stream\r\n\r\n'.encode() + content + b"\r\n")
        parts.append(f"--{boundary}--\r\n".encode())
        return self.raw(f"/api.php?action={action}", data=b"".join(parts),
                        headers=self._headers({"Content-Type": f"multipart/form-data; boundary={boundary}"}))

    def start(self) -> dict:
        """Sitzung öffnen und CSRF-Token holen (wie die App beim Laden)."""
        me = self.get("me").json
        self.csrf = me["csrf"]
        return me

    def login(self, email: str, password: str) -> Response:
        if not self.csrf:
            self.start()
        return self.post("login", {"email": email, "password": password})


class AppServer:
    def __init__(self, seed: bool = True):
        self.seed = seed
        self.tmp = None
        self.proc = None
        self.base = None

    @property
    def app_dir(self) -> Path:
        return Path(self.tmp.name) / "app"

    def __enter__(self):
        if not PHP:
            raise RuntimeError("php nicht gefunden")
        self.tmp = tempfile.TemporaryDirectory(prefix="foodbox-test-")
        shutil.copytree(APP, self.app_dir, ignore=shutil.ignore_patterns("config.php", "*.sqlite*"))
        sessions = Path(self.tmp.name) / "sessions"
        sessions.mkdir()
        port = free_port()
        self.base = f"http://127.0.0.1:{port}"
        self.log = open(Path(self.tmp.name) / "php.log", "wb")
        self.proc = subprocess.Popen(
            [PHP, "-d", f"session.save_path={sessions}", "-d", "display_errors=0", "-d", "log_errors=1",
             "-S", f"127.0.0.1:{port}", "-t", str(self.app_dir)],
            cwd=self.app_dir, stdout=self.log, stderr=subprocess.STDOUT)
        for _ in range(100):
            try:
                socket.create_connection(("127.0.0.1", port), timeout=0.1).close()
                break
            except OSError:
                time.sleep(0.05)
        else:
            self.__exit__(None, None, None)
            raise RuntimeError("php -S startet nicht")
        self.install()
        return self

    def install(self):
        c = Client(self.base)
        r = c.raw("/install.php", data=urllib.parse.urlencode({"db_type": "sqlite"}).encode())
        assert r.status == 200 and (self.app_dir / "config.php").is_file(), r.text
        fields = dict(ADMIN)
        if self.seed:
            fields["seed"] = "1"
        r = c.raw("/install.php", data=urllib.parse.urlencode(fields).encode())
        assert "Fertig!" in r.text, r.text

    def client(self, **kw) -> Client:
        return Client(self.base, **kw)

    def admin(self) -> Client:
        c = self.client()
        r = c.login(ADMIN["email"], ADMIN["password"])
        assert r.status == 200, r.text
        return c

    def php_log(self) -> str:
        return (Path(self.tmp.name) / "php.log").read_text(errors="replace")

    def __exit__(self, *exc):
        if self.proc:
            self.proc.terminate()
            self.proc.wait(timeout=5)
        if getattr(self, "log", None):
            self.log.close()
        if self.tmp:
            self.tmp.cleanup()
