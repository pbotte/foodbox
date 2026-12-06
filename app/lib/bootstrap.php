<?php
declare(strict_types=1);

const APP_ROOT = __DIR__ . '/..';
const ROLES = ['anleger', 'anschauer'];

function cfg(?string $key = null)
{
    static $c = null;
    if ($c === null) {
        $f = APP_ROOT . '/config.php';
        $c = is_file($f) ? require $f : false;
    }
    if ($c === false) return null;
    return $key === null ? $c : ($c[$key] ?? null);
}

function db(): PDO
{
    static $pdo = null;
    if ($pdo === null) {
        $pdo = new PDO((string)cfg('db_dsn'), cfg('db_user'), cfg('db_pass'), [
            PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
            PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
        ]);
        if (driver() === 'sqlite') $pdo->exec('PRAGMA journal_mode=WAL');
    }
    return $pdo;
}

function driver(): string
{
    return db()->getAttribute(PDO::ATTR_DRIVER_NAME);
}

function q(string $sql, array $params = []): PDOStatement
{
    $st = db()->prepare($sql);
    $st->execute($params);
    return $st;
}

function now(): string
{
    return date('Y-m-d H:i:s');
}

function upload_dir(): string
{
    return rtrim((string)(cfg('upload_dir') ?? APP_ROOT . '/uploads'), '/');
}

function upload_url(string $file): string
{
    return rtrim((string)(cfg('upload_url') ?? 'uploads'), '/') . '/' . $file;
}

/** Größe eines Upload-Häppchens, passend zu den PHP-Limits des Hosters. */
function chunk_size(): int
{
    $toBytes = function (string $v): int {
        $v = trim($v);
        if ($v === '') return PHP_INT_MAX;
        $n = (int)$v;
        switch (strtolower(substr($v, -1))) {
            case 'g': $n *= 1024;
            case 'm': $n *= 1024;
            case 'k': $n *= 1024;
        }
        return $n > 0 ? $n : PHP_INT_MAX;
    };
    $limit = min($toBytes((string)ini_get('upload_max_filesize')), $toBytes((string)ini_get('post_max_size')));
    return (int)max(256 * 1024, min(4 * 1024 * 1024, $limit - 64 * 1024));
}

/** Fingerabdruck aller App-Dateien: ändert sich mit jedem Hochladen einer neuen Version. */
function app_version(): string
{
    $files = array_merge(
        preg_grep('/\.(js|css|html|php|webmanifest)$/', glob(APP_ROOT . '/*') ?: []), // ohne GLOB_BRACE, das nicht jedes System kennt
        glob(APP_ROOT . '/lib/*.php') ?: [],
        glob(APP_ROOT . '/vendor/*/*.js') ?: []
    );
    $files = array_filter($files, fn($p) => basename($p) !== 'config.php');
    sort($files);
    $ctx = hash_init('sha256');
    foreach ($files as $p) {
        hash_update($ctx, substr($p, strlen(APP_ROOT)) . "\0");
        hash_update_file($ctx, $p);
    }
    return substr(hash_final($ctx), 0, 16);
}

// ---------- Antworten ----------

function json_out($data, int $code = 200): void
{
    http_response_code($code);
    echo json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

function fail(string $msg, int $code = 400): void
{
    json_out(['error' => $msg], $code);
}

// ---------- Sitzung & Rechte ----------

function start_session(): void
{
    if (session_status() === PHP_SESSION_ACTIVE) return;
    $days = 30;
    ini_set('session.gc_maxlifetime', (string)($days * 86400));
    session_name('foodbox');
    session_set_cookie_params([
        'lifetime' => $days * 86400,
        'path' => '/',
        'httponly' => true,
        'samesite' => 'Lax',
        'secure' => !empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off',
    ]);
    session_start();
}

function csrf_token(): string
{
    if (empty($_SESSION['csrf'])) $_SESSION['csrf'] = bin2hex(random_bytes(16));
    return $_SESSION['csrf'];
}

function check_csrf(): void
{
    $sent = $_SERVER['HTTP_X_CSRF'] ?? '';
    if (empty($_SESSION['csrf']) || !hash_equals($_SESSION['csrf'], $sent)) {
        fail('Sitzung abgelaufen – bitte Seite neu laden.', 419);
    }
}

/**
 * Anmeldung per API-Schlüssel (für Claude / Skripte): Header "X-Foodbox-Token: fb_…"
 * oder "Authorization: Bearer fb_…". Der Schlüssel liegt nur als SHA-256-Hash in der Datenbank.
 */
function token_user(): ?array
{
    static $done = false, $u = null;
    if ($done) return $u;
    $done = true;
    $tok = trim((string)($_SERVER['HTTP_X_FOODBOX_TOKEN'] ?? ''));
    $auth = (string)($_SERVER['HTTP_AUTHORIZATION'] ?? $_SERVER['REDIRECT_HTTP_AUTHORIZATION'] ?? '');
    if ($tok === '' && preg_match('/^Bearer\s+(\S+)$/', $auth, $m)) $tok = $m[1];
    if ($tok === '') return null;
    $row = q('SELECT t.id AS tid, u.id, u.name, u.email, u.role FROM fb_tokens t JOIN fb_users u ON u.id = t.user_id
              WHERE t.token_hash = ?', [hash('sha256', $tok)])->fetch();
    if (!$row) {
        usleep(500000);
        fail('API-Schlüssel ungültig oder widerrufen.', 401);
    }
    q('UPDATE fb_tokens SET last_used = ? WHERE id = ?', [now(), $row['tid']]);
    $u = ['id' => (int)$row['id'], 'name' => $row['name'], 'email' => $row['email'], 'role' => $row['role']];
    return $u;
}

function current_user(): ?array
{
    static $u = false;
    if ($u === false) {
        $u = token_user();
        if (!$u && !empty($_SESSION['uid'])) {
            $u = q('SELECT id, name, email, role FROM fb_users WHERE id = ?', [$_SESSION['uid']])->fetch() ?: null;
            if ($u) $u['id'] = (int)$u['id'];
        }
    }
    return $u;
}

function require_login(): array
{
    $u = current_user();
    if (!$u) fail('Bitte anmelden.', 401);
    return $u;
}

function require_anleger(): array
{
    $u = require_login();
    if ($u['role'] !== 'anleger') fail('Nur für Anleger.', 403);
    return $u;
}

// ---------- Datenbankschema ----------

/** Ältere Installationen nachrüsten (Gast-Kommentare mit Namen, Freigabe). */
function migrate(): void
{
    try {
        q('SELECT id FROM fb_tokens WHERE 1 = 0');
    } catch (PDOException $e) {
        $pk = driver() === 'mysql' ? 'INT AUTO_INCREMENT PRIMARY KEY' : 'INTEGER PRIMARY KEY AUTOINCREMENT';
        $tail = driver() === 'mysql' ? ' ENGINE=InnoDB DEFAULT CHARSET=utf8mb4' : '';
        db()->exec("CREATE TABLE fb_tokens (id $pk, user_id INT NOT NULL, name VARCHAR(60) NOT NULL,
            token_hash CHAR(64) NOT NULL UNIQUE, prefix VARCHAR(12) NOT NULL, created_at DATETIME NOT NULL, last_used DATETIME NULL)$tail");
    }
    try {
        q('SELECT author_name, ip_hash, approved FROM fb_comments WHERE 1 = 0');
    } catch (PDOException $e) {
        // Bestehende Kommentare bleiben sichtbar (DEFAULT 1)
        foreach (['author_name VARCHAR(100) NULL', 'ip_hash VARCHAR(64) NULL', 'approved INT NOT NULL DEFAULT 1'] as $col) {
            try {
                db()->exec("ALTER TABLE fb_comments ADD COLUMN $col");
            } catch (PDOException $e2) {
                // Spalte gibt es schon
            }
        }
    }
    try {
        q('SELECT pos, caption FROM fb_media WHERE 1 = 0');
    } catch (PDOException $e) {
        foreach (['pos INT NOT NULL DEFAULT 0', 'caption VARCHAR(120) NULL'] as $col) {
            try {
                db()->exec("ALTER TABLE fb_media ADD COLUMN $col");
            } catch (PDOException $e2) {
                // Spalte gibt es schon
            }
        }
    }
    try {
        q('SELECT trim_start, trim_end FROM fb_media WHERE 1 = 0');
    } catch (PDOException $e) {
        foreach (['trim_start DOUBLE NULL', 'trim_end DOUBLE NULL'] as $col) {
            try {
                db()->exec("ALTER TABLE fb_media ADD COLUMN $col");
            } catch (PDOException $e2) {
                // Spalte gibt es schon
            }
        }
    }
    try {
        q('SELECT zutaten_collage FROM fb_recipes WHERE 1 = 0');
    } catch (PDOException $e) {
        try {
            db()->exec('ALTER TABLE fb_recipes ADD COLUMN zutaten_collage INT NOT NULL DEFAULT 0');
        } catch (PDOException $e2) {
            // Spalte gibt es schon
        }
    }
    try {
        q('SELECT pack FROM fb_products WHERE 1 = 0');
    } catch (PDOException $e) {
        try {
            db()->exec('ALTER TABLE fb_products ADD COLUMN pack VARCHAR(50) NULL');
        } catch (PDOException $e2) {
            // Spalte gibt es schon
        }
    }
    try {
        q('SELECT pantry, pack, share FROM fb_ingredients WHERE 1 = 0');
    } catch (PDOException $e) {
        // Vorrat (pantry): steht mit Menge in der Zutatenliste, ist aber nicht in der Tüte.
        // Packung (pack) und verbrauchter Anteil in Prozent (share): für große Packungen, aus denen das Rezept wenig braucht.
        foreach (['pantry INT NOT NULL DEFAULT 0', 'pack VARCHAR(50) NULL', 'share INT NULL'] as $col) {
            try {
                db()->exec("ALTER TABLE fb_ingredients ADD COLUMN $col");
            } catch (PDOException $e2) {
                // Spalte gibt es schon
            }
        }
        // Bisheriges Freitextfeld „Aus dem Vorrat“ einmalig in Vorrats-Zutaten umwandeln
        if (function_exists('pantry_text_to_ingredients')) {
            foreach (q("SELECT id, pantry FROM fb_recipes WHERE pantry IS NOT NULL AND pantry <> ''")->fetchAll() as $r) {
                pantry_text_to_ingredients((int)$r['id'], (string)$r['pantry']);
            }
        }
    }
    try {
        q('SELECT timer FROM fb_steps WHERE 1 = 0');
    } catch (PDOException $e) {
        try {
            db()->exec('ALTER TABLE fb_steps ADD COLUMN timer INT NOT NULL DEFAULT 0');
        } catch (PDOException $e2) {
            // Spalte gibt es schon
        }
    }
}

function schema_statements(string $driver): array
{
    $pk = $driver === 'mysql' ? 'INT AUTO_INCREMENT PRIMARY KEY' : 'INTEGER PRIMARY KEY AUTOINCREMENT';
    $tail = $driver === 'mysql' ? ' ENGINE=InnoDB DEFAULT CHARSET=utf8mb4' : '';
    $tables = [
        "fb_users (id $pk, name VARCHAR(100) NOT NULL, email VARCHAR(190) NOT NULL UNIQUE,
            pass_hash VARCHAR(255) NOT NULL, role VARCHAR(20) NOT NULL, created_at DATETIME NOT NULL)",
        "fb_products (id $pk, name VARCHAR(200) NOT NULL, price DECIMAL(8,2) NULL, category VARCHAR(50) NULL, pack VARCHAR(50) NULL)",
        "fb_recipes (id $pk, nr INT NULL, title VARCHAR(200) NOT NULL, subtitle VARCHAR(300) NULL,
            portions INT NOT NULL DEFAULT 4, duration VARCHAR(50) NULL, style VARCHAR(50) NULL, kcal VARCHAR(30) NULL,
            prep_time VARCHAR(50) NULL, cook_time VARCHAR(50) NULL, cook_label VARCHAR(50) NULL, equipment VARCHAR(300) NULL,
            pantry VARCHAR(300) NULL, target_groups TEXT NULL, group_tips TEXT NULL, variations TEXT NULL,
            video_url VARCHAR(500) NULL, accent VARCHAR(20) NULL, status VARCHAR(20) NOT NULL DEFAULT 'entwurf',
            zutaten_collage INT NOT NULL DEFAULT 0, created_by INT NULL, created_at DATETIME NOT NULL, updated_at DATETIME NOT NULL)",
        "fb_ingredients (id $pk, recipe_id INT NOT NULL, pos INT NOT NULL, amount VARCHAR(50) NULL,
            name VARCHAR(200) NOT NULL, price DECIMAL(8,2) NULL, price_text VARCHAR(50) NULL, optional INT NOT NULL DEFAULT 0,
            pantry INT NOT NULL DEFAULT 0, pack VARCHAR(50) NULL, share INT NULL)",
        "fb_steps (id $pk, recipe_id INT NOT NULL, pos INT NOT NULL, text TEXT NOT NULL, minutes INT NULL, timer INT NOT NULL DEFAULT 0)",
        "fb_media (id $pk, recipe_id INT NOT NULL, step_id INT NULL, slot VARCHAR(40) NOT NULL, kind VARCHAR(10) NOT NULL,
            file VARCHAR(255) NOT NULL, mime VARCHAR(100) NOT NULL, size BIGINT NOT NULL, width INT NULL, height INT NULL,
            created_by INT NULL, created_at DATETIME NOT NULL, pos INT NOT NULL DEFAULT 0, caption VARCHAR(120) NULL,
            trim_start DOUBLE NULL, trim_end DOUBLE NULL)",
        "fb_comments (id $pk, recipe_id INT NOT NULL, step_id INT NULL, user_id INT NOT NULL, text TEXT NOT NULL,
            done INT NOT NULL DEFAULT 0, created_at DATETIME NOT NULL, author_name VARCHAR(100) NULL, ip_hash VARCHAR(64) NULL,
            approved INT NOT NULL DEFAULT 1)",
    ];
    $out = array_map(fn($t) => "CREATE TABLE $t$tail", $tables);
    foreach (['fb_ingredients', 'fb_steps', 'fb_media', 'fb_comments'] as $t) {
        $out[] = "CREATE INDEX idx_{$t}_recipe ON $t (recipe_id)";
    }
    return $out;
}
