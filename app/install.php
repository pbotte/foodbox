<?php
declare(strict_types=1);

require __DIR__ . '/lib/bootstrap.php';
require __DIR__ . '/lib/recipes.php';

header('Content-Type: text/html; charset=utf-8');

$msg = '';
$done = false;
$h = fn($s) => htmlspecialchars((string)$s, ENT_QUOTES, 'UTF-8');

function installed(): bool
{
    if (!cfg()) return false;
    try {
        return (int)q('SELECT COUNT(*) FROM fb_users')->fetchColumn() > 0;
    } catch (Throwable $e) {
        return false;
    }
}

function import_seed(int $userId): void
{
    $seed = json_decode((string)file_get_contents(__DIR__ . '/seed/seed.json'), true);
    foreach ($seed['products'] as $p) {
        q('INSERT INTO fb_products (name, price, category, pack) VALUES (?,?,?,?)', [$p['name'], $p['price'], $p['category'], $p['pack'] ?? null]);
    }
    foreach ($seed['recipes'] as $r) {
        $id = save_recipe($r, ['id' => $userId]);
        if (!empty($r['cover'])) {
            $tmp = upload_dir() . '/tmp/seed-' . bin2hex(random_bytes(4));
            if (!is_dir(dirname($tmp))) mkdir(dirname($tmp), 0755, true);
            copy(__DIR__ . '/seed/' . basename($r['cover']), $tmp);
            store_media($tmp, $id, null, 'cover', $userId, null, null);
        }
    }
}

if (installed()) {
    $msg = 'Die App ist bereits eingerichtet. Lösche install.php am besten vom Server.';
    $done = true;
} elseif ($_SERVER['REQUEST_METHOD'] === 'POST') {
    try {
        if (!cfg()) {
            $type = $_POST['db_type'] ?? 'mysql';
            if ($type === 'sqlite') {
                $dsn = 'sqlite:' . APP_ROOT . '/data/foodbox.sqlite';
                $user = $pass = null;
            } else {
                $dsn = sprintf('mysql:host=%s;dbname=%s;charset=utf8mb4', trim($_POST['db_host'] ?? 'localhost'), trim($_POST['db_name'] ?? ''));
                $user = (string)($_POST['db_user'] ?? '');
                $pass = (string)($_POST['db_pass'] ?? '');
            }
            new PDO($dsn, $user, $pass, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]); // Verbindung testen
            $conf = "<?php\nreturn " . var_export([
                'db_dsn' => $dsn, 'db_user' => $user, 'db_pass' => $pass, 'max_upload_mb' => 500,
            ], true) . ";\n";
            if (@file_put_contents(APP_ROOT . '/config.php', $conf) === false) {
                throw new RuntimeException('config.php konnte nicht geschrieben werden. Lege sie mit diesem Inhalt selbst an:<pre>' . $h($conf) . '</pre>');
            }
            header('Location: install.php?db=ok');
            exit;
        }
        $name = trim((string)($_POST['name'] ?? ''));
        $email = mb_strtolower(trim((string)($_POST['email'] ?? '')));
        $pw = (string)($_POST['password'] ?? '');
        if ($name === '' || !filter_var($email, FILTER_VALIDATE_EMAIL) || mb_strlen($pw) < 8) {
            throw new RuntimeException('Bitte Name, gültige E-Mail und ein Passwort mit mindestens 8 Zeichen angeben.');
        }
        $tables = [];
        try {
            q('SELECT COUNT(*) FROM fb_recipes')->fetchColumn();
            $tables = ['vorhanden'];
        } catch (Throwable $e) {
        }
        if (!$tables) foreach (schema_statements(driver()) as $sql) db()->exec($sql);
        q('INSERT INTO fb_users (name, email, pass_hash, role, created_at) VALUES (?,?,?,?,?)',
            [$name, $email, password_hash($pw, PASSWORD_DEFAULT), 'anleger', now()]);
        $uid = (int)db()->lastInsertId();
        if (!empty($_POST['seed'])) import_seed($uid);
        $msg = 'Fertig! Du kannst dich jetzt anmelden. Lösche danach install.php vom Server.';
        $done = true;
    } catch (Throwable $e) {
        $msg = 'Fehler: ' . ($e instanceof RuntimeException ? $e->getMessage() : $h($e->getMessage()));
    }
}
?><!DOCTYPE html>
<html lang="de">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Food Box – Einrichtung</title>
<link rel="stylesheet" href="app.css">
</head>
<body>
<main class="wrap narrow">
  <h1>Food Box einrichten</h1>
  <?php if ($msg): ?><div class="notice <?= $done ? 'ok' : 'err' ?>"><?= $msg ?></div><?php endif; ?>
  <?php if ($done): ?>
    <p><a class="btn primary" href="./">Zur App</a></p>
  <?php elseif (!cfg()): ?>
    <form method="post" class="card form">
      <h2>1 · Datenbank</h2>
      <p class="muted">Die Zugangsdaten stehen im Kundenmenü deines Hosters.</p>
      <label>Datenbank-Typ
        <select name="db_type" onchange="document.getElementById('mysql').hidden = this.value !== 'mysql'">
          <option value="mysql">MySQL / MariaDB (empfohlen)</option>
          <option value="sqlite">SQLite (Datei, ohne Datenbankserver)</option>
        </select></label>
      <div id="mysql">
        <label>Server <input name="db_host" value="localhost"></label>
        <label>Datenbankname <input name="db_name"></label>
        <label>Benutzer <input name="db_user" autocomplete="off"></label>
        <label>Passwort <input name="db_pass" type="password" autocomplete="off"></label>
      </div>
      <button class="btn primary">Verbindung prüfen &amp; speichern</button>
    </form>
  <?php else: ?>
    <form method="post" class="card form">
      <h2>2 · Dein Zugang (Anleger)</h2>
      <label>Name <input name="name" required></label>
      <label>E-Mail <input name="email" type="email" required></label>
      <label>Passwort (mind. 8 Zeichen) <input name="password" type="password" minlength="8" required></label>
      <label class="check"><input type="checkbox" name="seed" value="1" checked>
        Beispielrezepte und Beispiel-Preisliste übernehmen</label>
      <button class="btn primary">Einrichten</button>
    </form>
  <?php endif; ?>
</main>
</body>
</html>
