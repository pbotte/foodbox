<?php
declare(strict_types=1);

require __DIR__ . '/lib/bootstrap.php';
require __DIR__ . '/lib/recipes.php';
require __DIR__ . '/lib/media.php';

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');

// Versionsabfrage der App: ohne Sitzung und Datenbank, damit sie billig ist und immer antwortet.
if (($_GET['action'] ?? '') === 'version') json_out(['version' => app_version()]);

if (!cfg()) fail('Die App ist noch nicht eingerichtet – bitte install.php aufrufen.', 503);

start_session();
try {
    migrate();
} catch (Throwable $e) {
    error_log('[foodbox] migrate: ' . $e->getMessage());
}
$action = (string)($_GET['action'] ?? '');
$isPost = $_SERVER['REQUEST_METHOD'] === 'POST';
$in = [];
if ($isPost) {
    if (empty($_POST) && empty($_FILES) && (int)($_SERVER['CONTENT_LENGTH'] ?? 0) > 0
        && !str_starts_with($_SERVER['CONTENT_TYPE'] ?? '', 'application/json')) {
        fail('Upload zu groß für den Server.', 413);
    }
    if (!token_user()) check_csrf(); // Mit API-Schlüssel gibt es kein Cookie – und damit kein CSRF-Risiko
    $in = str_starts_with($_SERVER['CONTENT_TYPE'] ?? '', 'application/json')
        ? (json_decode((string)file_get_contents('php://input'), true) ?: [])
        : $_POST;
}

function need_post(): void
{
    global $isPost;
    if (!$isPost) fail('POST erwartet.', 405);
}

function public_user(?array $u): ?array
{
    return $u ? ['id' => (int)$u['id'], 'name' => $u['name'], 'email' => $u['email'], 'role' => $u['role']] : null;
}

function is_anleger(): bool
{
    $u = current_user();
    return $u !== null && $u['role'] === 'anleger';
}

function pending_count(): int
{
    if (!is_anleger()) return 0;
    try {
        return (int)q('SELECT COUNT(*) FROM fb_comments WHERE approved = 0')->fetchColumn();
    } catch (PDOException $e) {
        return 0;
    }
}

function recipe_exists(int $id): void
{
    if (!q('SELECT id FROM fb_recipes WHERE id = ?', [$id])->fetch()) fail('Rezept nicht gefunden.', 404);
}

try {
    switch ($action) {

        // ---------- Anmeldung ----------
        case 'me':
            json_out(['user' => public_user(current_user()), 'csrf' => csrf_token(), 'chunk' => chunk_size(),
                'max_mb' => (int)(cfg('max_upload_mb') ?? 500), 'guest_name' => $_SESSION['guest_name'] ?? null,
                'pending' => pending_count()]);

        case 'login':
            need_post();
            $u = q('SELECT * FROM fb_users WHERE email = ?', [mb_strtolower(trim((string)($in['email'] ?? '')))])->fetch();
            if (!$u || !password_verify((string)($in['password'] ?? ''), $u['pass_hash'])) {
                usleep(800000);
                fail('E-Mail oder Passwort falsch.', 401);
            }
            session_regenerate_id(true);
            $_SESSION['uid'] = (int)$u['id'];
            json_out(['user' => public_user($u)]);

        case 'logout':
            need_post();
            $_SESSION = [];
            session_regenerate_id(true);
            json_out(['ok' => true, 'csrf' => csrf_token()]);

        case 'password':
            need_post();
            $u = require_login();
            $row = q('SELECT pass_hash FROM fb_users WHERE id = ?', [$u['id']])->fetch();
            if (!password_verify((string)($in['old'] ?? ''), $row['pass_hash'])) fail('Altes Passwort stimmt nicht.');
            $new = (string)($in['new'] ?? '');
            if (mb_strlen($new) < 8) fail('Das neue Passwort braucht mindestens 8 Zeichen.');
            q('UPDATE fb_users SET pass_hash = ? WHERE id = ?', [password_hash($new, PASSWORD_DEFAULT), $u['id']]);
            json_out(['ok' => true]);

        // ---------- API-Schlüssel (nur aus der App heraus verwaltbar) ----------
        case 'tokens':
            $u = require_login();
            if (token_user()) fail('Schlüssel nur in der App verwalten.', 403);
            json_out(['tokens' => array_map(fn($t) => [
                'id' => (int)$t['id'], 'name' => $t['name'], 'prefix' => $t['prefix'],
                'created_at' => $t['created_at'], 'last_used' => $t['last_used'],
            ], q('SELECT * FROM fb_tokens WHERE user_id = ? ORDER BY id DESC', [$u['id']])->fetchAll())]);

        case 'token_create':
            need_post();
            $u = require_login();
            if (token_user()) fail('Schlüssel nur in der App verwalten.', 403);
            $name = str_or_null($in['name'] ?? null, 60) ?? 'Claude';
            $tok = 'fb_' . bin2hex(random_bytes(24));
            q('INSERT INTO fb_tokens (user_id, name, token_hash, prefix, created_at) VALUES (?,?,?,?,?)',
                [$u['id'], $name, hash('sha256', $tok), substr($tok, 0, 7), now()]);
            json_out(['token' => $tok, 'id' => (int)db()->lastInsertId()]);

        case 'token_delete':
            need_post();
            $u = require_login();
            if (token_user()) fail('Schlüssel nur in der App verwalten.', 403);
            q('DELETE FROM fb_tokens WHERE id = ? AND user_id = ?', [(int)($in['id'] ?? 0), $u['id']]);
            json_out(['ok' => true]);

        // ---------- Rezepte ----------
        // Ansehen darf jeder – ohne Anmeldung
        case 'recipes':
            $list = list_recipes();
            // Entwürfe sehen nur angemeldete Nutzer
            if (!current_user()) $list = array_values(array_filter($list, fn($it) => $it['status'] === 'fertig'));
            if (!is_anleger()) foreach ($list as &$it) $it['pending_comments'] = 0;
            unset($it);
            // Grundausstattung (Preisliste, Gruppe „Grundausstattung“): setzen alle Rezepte voraus
            json_out(['recipes' => $list, 'basics' => basics()]);

        case 'recipe':
            $r = load_recipe((int)($_GET['id'] ?? 0));
            if (!$r || ($r['status'] !== 'fertig' && !current_user())) fail('Rezept nicht gefunden.', 404);
            $u = current_user();
            $mine = $_SESSION['my_comments'] ?? [];
            foreach ($r['comments'] as &$c) {
                $c['mine'] = in_array($c['id'], $mine, true) || ($u && !$c['guest'] && $c['user_id'] === $u['id']);
            }
            unset($c);
            // Nicht freigegebene Kommentare sieht nur der Anleger – und wer sie geschrieben hat
            if (!is_anleger()) $r['comments'] = array_values(array_filter($r['comments'], fn($c) => $c['approved'] || $c['mine']));
            // Reste: andere Rezepte mit derselben Zutat (Entwürfe nur für Angemeldete)
            $r['leftovers'] = leftover_tips($r, (bool)$u);
            json_out(['recipe' => $r]);

        case 'recipe_save':
            need_post();
            $u = require_anleger();
            $id = save_recipe((array)($in['recipe'] ?? []), $u);
            json_out(['recipe' => load_recipe($id)]);

        case 'recipe_publish':
            need_post();
            require_anleger();
            $id = (int)($in['id'] ?? 0);
            recipe_exists($id);
            q('UPDATE fb_recipes SET status = ?, updated_at = ? WHERE id = ?', [empty($in['publish']) ? 'entwurf' : 'fertig', now(), $id]);
            json_out(['recipe' => load_recipe($id)]);

        case 'recipe_collage':
            // Alle Zutatenfotos auf der Karte zu einem Bild zusammenfassen (an/aus)
            need_post();
            require_anleger();
            $id = (int)($in['id'] ?? 0);
            recipe_exists($id);
            q('UPDATE fb_recipes SET zutaten_collage = ?, updated_at = ? WHERE id = ?', [empty($in['on']) ? 0 : 1, now(), $id]);
            json_out(['recipe' => load_recipe($id)]);

        case 'recipe_delete':
            need_post();
            require_anleger();
            delete_recipe((int)($in['id'] ?? 0));
            json_out(['ok' => true]);

        // ---------- Ladenartikel / Preisliste ----------
        case 'products':
            require_login();
            json_out(['products' => array_map(fn($p) => [
                'id' => (int)$p['id'], 'name' => $p['name'],
                'price' => $p['price'] === null ? null : (float)$p['price'], 'category' => $p['category'],
                'pack' => $p['pack'] ?? null,
            ], q('SELECT * FROM fb_products ORDER BY category, name')->fetchAll())]);

        case 'product_save':
            need_post();
            require_anleger();
            $name = str_or_null($in['name'] ?? null, 200);
            if (!$name) fail('Name fehlt.');
            $vals = [$name, num_or_null($in['price'] ?? null), str_or_null($in['category'] ?? null, 50), str_or_null($in['pack'] ?? null, 50)];
            $id = int_or_null($in['id'] ?? null);
            if ($id) q('UPDATE fb_products SET name = ?, price = ?, category = ?, pack = ? WHERE id = ?', [...$vals, $id]);
            else {
                q('INSERT INTO fb_products (name, price, category, pack) VALUES (?,?,?,?)', $vals);
                $id = (int)db()->lastInsertId();
            }
            json_out(['id' => $id]);

        case 'product_delete':
            need_post();
            require_anleger();
            q('DELETE FROM fb_products WHERE id = ?', [(int)($in['id'] ?? 0)]);
            json_out(['ok' => true]);

        // ---------- Fotos & Videos ----------
        case 'upload':
            // Häppchenweise hochladen: der Client schickt ab Byte "offset" das nächste Stück.
            need_post();
            $u = require_anleger();
            $uploadId = (string)($in['upload_id'] ?? '');
            if (!preg_match('/^[a-f0-9]{16,64}$/D', $uploadId)) fail('Ungültige Upload-ID.');
            $recipeId = (int)($in['recipe_id'] ?? 0);
            recipe_exists($recipeId);
            $slot = (string)($in['slot'] ?? '');
            if (!valid_slot($slot)) fail('Ungültiger Platz für das Bild.');
            $stepId = int_or_null($in['step_id'] ?? null);
            if ($stepId && !q('SELECT id FROM fb_steps WHERE id = ? AND recipe_id = ?', [$stepId, $recipeId])->fetch()) {
                fail('Schritt nicht gefunden.');
            }
            if ($slot === 'step' && !$stepId) fail('Für ein Schrittfoto fehlt der Schritt.');
            if ($slot !== 'step' && $slot !== 'extra') $stepId = null;
            $total = (int)($in['total'] ?? 0);
            $offset = (int)($in['offset'] ?? -1);
            $maxBytes = (int)(cfg('max_upload_mb') ?? 500) * 1024 * 1024;
            if ($total <= 0 || $total > $maxBytes) fail('Datei zu groß (max. ' . ($maxBytes >> 20) . ' MB).', 413);
            $f = $_FILES['chunk'] ?? null;
            if (!$f || $f['error'] !== UPLOAD_ERR_OK) fail('Upload-Stück fehlt (Fehler ' . ($f['error'] ?? '?') . ').');

            $tmpDir = upload_dir() . '/tmp';
            if (!is_dir($tmpDir)) mkdir($tmpDir, 0755, true);
            if (random_int(1, 50) === 1) {
                foreach (glob($tmpDir . '/*.part') ?: [] as $old) if (filemtime($old) < time() - 86400) @unlink($old);
            }
            $part = $tmpDir . '/' . $uploadId . '.part';
            clearstatcache();
            $have = is_file($part) ? filesize($part) : 0;
            if ($offset !== $have) json_out(['received' => $have]); // Wiederholung oder Lücke: Client macht ab hier weiter
            $data = file_get_contents($f['tmp_name']);
            if ($have + strlen($data) > $total) fail('Upload größer als angekündigt.');
            file_put_contents($part, $data, FILE_APPEND | LOCK_EX);
            $have += strlen($data);
            if ($have < $total) json_out(['received' => $have]);
            $media = store_media($part, $recipeId, $stepId, $slot, $u['id'],
                int_or_null($in['width'] ?? null), int_or_null($in['height'] ?? null));
            q('UPDATE fb_recipes SET updated_at = ? WHERE id = ?', [now(), $recipeId]);
            json_out(['media' => $media]);

        case 'media_update':
            need_post();
            require_anleger();
            $m = q('SELECT * FROM fb_media WHERE id = ?', [(int)($in['id'] ?? 0)])->fetch();
            if (!$m) fail('Medium nicht gefunden.', 404);
            if (array_key_exists('caption', $in)) {
                q('UPDATE fb_media SET caption = ? WHERE id = ?', [str_or_null($in['caption'], 120), $m['id']]);
            }
            if (array_key_exists('trim_start', $in) || array_key_exists('trim_end', $in)) {
                [$a, $b] = media_trim($m, $in);
                q('UPDATE fb_media SET trim_start = ?, trim_end = ? WHERE id = ?', [$a, $b, $m['id']]);
            }
            if (array_key_exists('slot', $in)) {
                $slot = (string)$in['slot'];
                if (!valid_slot($slot)) fail('Ungültiger Platz.');
                $stepId = $slot === 'step' ? int_or_null($in['step_id'] ?? null) : null;
                if ($slot === 'step' && !q('SELECT id FROM fb_steps WHERE id = ? AND recipe_id = ?', [$stepId, $m['recipe_id']])->fetch()) {
                    fail('Schritt nicht gefunden.');
                }
                $pos = next_media_pos((int)$m['recipe_id'], $slot, $stepId);
                q('UPDATE fb_media SET slot = ?, step_id = ?, pos = ? WHERE id = ?', [$slot, $stepId, $pos, $m['id']]);
            }
            json_out(['media' => media_out(q('SELECT * FROM fb_media WHERE id = ?', [$m['id']])->fetch())]);

        case 'media_rotate':
            // Foto/Video um 90°, 180° oder 270° im Uhrzeigersinn drehen
            need_post();
            require_anleger();
            $m = q('SELECT * FROM fb_media WHERE id = ?', [(int)($in['id'] ?? 0)])->fetch();
            if (!$m) fail('Medium nicht gefunden.', 404);
            $row = rotate_media($m, (int)($in['deg'] ?? 0));
            q('UPDATE fb_recipes SET updated_at = ? WHERE id = ?', [now(), $m['recipe_id']]);
            json_out(['media' => media_out($row)]);

        case 'media_order':
            // Reihenfolge innerhalb eines Platzes (z. B. Fotos eines Schritts)
            need_post();
            require_anleger();
            $ids = array_values(array_map('intval', (array)($in['ids'] ?? [])));
            if (!$ids) fail('Keine Fotos angegeben.');
            $rows = q('SELECT id, recipe_id FROM fb_media WHERE id IN (' . implode(',', array_fill(0, count($ids), '?')) . ')', $ids)->fetchAll();
            if (count($rows) !== count($ids) || count(array_unique(array_column($rows, 'recipe_id'))) !== 1) fail('Ungültige Auswahl.');
            foreach ($ids as $i => $mid) q('UPDATE fb_media SET pos = ? WHERE id = ?', [$i, $mid]);
            json_out(['ok' => true]);

        case 'media_delete':
            need_post();
            require_anleger();
            $m = q('SELECT * FROM fb_media WHERE id = ?', [(int)($in['id'] ?? 0)])->fetch();
            if ($m) {
                @unlink(upload_dir() . '/' . $m['file']);
                q('DELETE FROM fb_media WHERE id = ?', [$m['id']]);
            }
            json_out(['ok' => true]);

        // ---------- Kommentare ----------
        case 'comment_add':
            // Angemeldete kommentieren mit ihrem Namen, Gäste geben einen Namen an.
            need_post();
            $u = current_user();
            if (trim((string)($in['website'] ?? '')) !== '') json_out(['ok' => true]); // Falle für Spam-Bots
            $name = $u ? $u['name'] : str_or_null($in['name'] ?? null, 60);
            if (!$u && (!$name || mb_strlen($name) < 2)) fail('Bitte deinen Namen angeben.');
            $ipHash = hash('sha256', ($_SERVER['REMOTE_ADDR'] ?? '') . '|' . cfg('db_dsn'));
            if (!$u) {
                $since = date('Y-m-d H:i:s', time() - 600);
                $n = (int)q('SELECT COUNT(*) FROM fb_comments WHERE ip_hash = ? AND created_at > ?', [$ipHash, $since])->fetchColumn();
                if ($n >= 8) fail('Zu viele Kommentare in kurzer Zeit – bitte etwas warten.', 429);
                $_SESSION['guest_name'] = $name;
            }
            $recipeId = (int)($in['recipe_id'] ?? 0);
            $st = q('SELECT status FROM fb_recipes WHERE id = ?', [$recipeId])->fetchColumn();
            if ($st === false || ($st !== 'fertig' && !$u)) fail('Rezept nicht gefunden.', 404);
            $stepId = int_or_null($in['step_id'] ?? null);
            if ($stepId && !q('SELECT id FROM fb_steps WHERE id = ? AND recipe_id = ?', [$stepId, $recipeId])->fetch()) {
                fail('Schritt nicht gefunden.');
            }
            $text = str_or_null($in['text'] ?? null, 2000);
            if (!$text) fail('Kommentar ist leer.');
            // Gäste: erst nach Freigabe öffentlich. Angemeldete Nutzer: sofort sichtbar.
            $approved = $u ? 1 : 0;
            q('INSERT INTO fb_comments (recipe_id, step_id, user_id, text, done, created_at, author_name, ip_hash, approved) VALUES (?,?,?,?,0,?,?,?,?)',
                [$recipeId, $stepId, $u ? $u['id'] : 0, $text, now(), $name, $ipHash, $approved]);
            $_SESSION['my_comments'][] = (int)db()->lastInsertId();
            json_out(['ok' => true, 'pending' => !$approved]);

        case 'comment_approve':
            need_post();
            require_anleger();
            $ids = array_map('intval', (array)($in['ids'] ?? [$in['id'] ?? 0]));
            foreach ($ids as $cid) q('UPDATE fb_comments SET approved = 1 WHERE id = ?', [$cid]);
            json_out(['ok' => true, 'pending' => pending_count()]);

        case 'pending':
            require_anleger();
            json_out(['comments' => array_map(fn($c) => [
                'id' => (int)$c['id'], 'recipe_id' => (int)$c['recipe_id'], 'recipe_title' => $c['recipe_title'],
                'step_nr' => $c['step_pos'] === null ? null : (int)$c['step_pos'] + 1, 'step_text' => $c['step_text'],
                'user_name' => $c['author_name'] ?: 'Gast', 'text' => $c['text'], 'created_at' => $c['created_at'],
            ], q('SELECT c.*, r.title AS recipe_title, s.pos AS step_pos, s.text AS step_text FROM fb_comments c
                  JOIN fb_recipes r ON r.id = c.recipe_id LEFT JOIN fb_steps s ON s.id = c.step_id
                  WHERE c.approved = 0 ORDER BY c.id')->fetchAll())]);

        case 'comment_done':
            need_post();
            require_anleger();
            q('UPDATE fb_comments SET done = ? WHERE id = ?', [empty($in['done']) ? 0 : 1, (int)($in['id'] ?? 0)]);
            json_out(['ok' => true]);

        case 'comment_delete':
            need_post();
            $u = current_user();
            $c = q('SELECT * FROM fb_comments WHERE id = ?', [(int)($in['id'] ?? 0)])->fetch();
            $own = $c && (in_array((int)$c['id'], $_SESSION['my_comments'] ?? [], true)
                || ($u && (int)$c['user_id'] !== 0 && (int)$c['user_id'] === $u['id']));
            if ($c && ($own || ($u && $u['role'] === 'anleger'))) {
                q('DELETE FROM fb_comments WHERE id = ?', [$c['id']]);
            } elseif ($c) {
                fail('Nur eigene Kommentare löschen.', 403);
            }
            json_out(['ok' => true]);

        // ---------- Nutzer ----------
        case 'users':
            require_anleger();
            json_out(['users' => array_map('public_user',
                q('SELECT id, name, email, role FROM fb_users ORDER BY role, name')->fetchAll())]);

        case 'user_save':
            need_post();
            require_anleger();
            $name = str_or_null($in['name'] ?? null, 100);
            $email = mb_strtolower((string)str_or_null($in['email'] ?? null, 190));
            $role = (string)($in['role'] ?? '');
            if (!$name || !filter_var($email, FILTER_VALIDATE_EMAIL)) fail('Name und gültige E-Mail angeben.');
            if (!in_array($role, ROLES, true)) fail('Unbekannte Rolle.');
            $pw = (string)($in['password'] ?? '');
            if ($pw !== '' && mb_strlen($pw) < 8) fail('Passwort braucht mindestens 8 Zeichen.');
            $id = int_or_null($in['id'] ?? null);
            $dupe = q('SELECT id FROM fb_users WHERE email = ? AND id <> ?', [$email, $id ?? 0])->fetch();
            if ($dupe) fail('Diese E-Mail ist schon vergeben.');
            if ($id) {
                $old = q('SELECT role FROM fb_users WHERE id = ?', [$id])->fetch();
                if (!$old) fail('Nutzer nicht gefunden.', 404);
                $anleger = (int)q("SELECT COUNT(*) FROM fb_users WHERE role = 'anleger'")->fetchColumn();
                if ($old['role'] === 'anleger' && $role !== 'anleger' && $anleger <= 1) fail('Es muss mindestens einen Anleger geben.');
                q('UPDATE fb_users SET name = ?, email = ?, role = ? WHERE id = ?', [$name, $email, $role, $id]);
                if ($pw !== '') q('UPDATE fb_users SET pass_hash = ? WHERE id = ?', [password_hash($pw, PASSWORD_DEFAULT), $id]);
            } else {
                if ($pw === '') fail('Für neue Nutzer bitte ein Passwort vergeben.');
                q('INSERT INTO fb_users (name, email, pass_hash, role, created_at) VALUES (?,?,?,?,?)',
                    [$name, $email, password_hash($pw, PASSWORD_DEFAULT), $role, now()]);
                $id = (int)db()->lastInsertId();
            }
            json_out(['id' => $id]);

        case 'user_delete':
            need_post();
            $me = require_anleger();
            $id = (int)($in['id'] ?? 0);
            if ($id === $me['id']) fail('Du kannst dich nicht selbst löschen.');
            q('DELETE FROM fb_users WHERE id = ?', [$id]);
            json_out(['ok' => true]);

        default:
            fail('Unbekannte Aktion.', 404);
    }
} catch (PDOException $e) {
    error_log('[foodbox] ' . $e->getMessage());
    fail('Datenbankfehler.', 500);
}
