<?php
declare(strict_types=1);

const RECIPE_TEXT_FIELDS = ['title', 'subtitle', 'duration', 'style', 'kcal', 'prep_time', 'cook_time',
    'cook_label', 'equipment', 'pantry', 'video_url', 'accent', 'status'];

function num_or_null($v): ?float
{
    if ($v === null || $v === '') return null;
    $v = str_replace(',', '.', (string)$v);
    return is_numeric($v) ? round((float)$v, 2) : null;
}

function int_or_null($v): ?int
{
    return ($v === null || $v === '' || !is_numeric($v)) ? null : (int)$v;
}

function str_or_null($v, int $max = 500): ?string
{
    if ($v === null) return null;
    $v = trim((string)$v);
    return $v === '' ? null : mb_substr($v, 0, $max);
}

/** Art einer Zutat aus den Eingabedaten: „kind“ (tuete/optional/vorrat) oder die Schalter optional/pantry. */
function ingredient_kind(array $ing): string
{
    $k = $ing['kind'] ?? null;
    if (in_array($k, ['tuete', 'optional', 'vorrat'], true)) return $k;
    if (!empty($ing['pantry'])) return 'vorrat';
    return empty($ing['optional']) ? 'tuete' : 'optional';
}

/** Verbrauchter Anteil der Packung in Prozent (1–99); null = ganze Packung. */
function share_or_null($v): ?int
{
    if ($v === null || $v === '') return null;
    $v = str_replace(',', '.', trim((string)$v, " %\t"));
    if (!is_numeric($v)) return null;
    $n = (int)round((float)$v);
    return $n >= 1 && $n < 100 ? $n : null;
}

function ingredient_out(array $i): array
{
    return [
        'id' => (int)$i['id'], 'amount' => $i['amount'], 'name' => $i['name'],
        'price' => $i['price'] === null ? null : (float)$i['price'], 'price_text' => $i['price_text'],
        'optional' => (bool)$i['optional'] && empty($i['pantry']), 'pantry' => !empty($i['pantry']),
        'pack' => $i['pack'] ?? null, 'share' => int_or_null($i['share'] ?? null),
    ];
}

/** Zutaten in der Tüte: weder optional noch aus dem Vorrat. */
function is_bag_ingredient(array $i): bool
{
    return !(int)$i['optional'] && empty($i['pantry']);
}

/** Preise einer Zutatenliste: Einkauf (ganze Packungen) und Verbrauch (nur der genutzte Anteil). */
function bag_prices(array $ings, int $portions): array
{
    $core = array_values(array_filter($ings, 'is_bag_ingredient'));
    $buy = array_sum(array_map(fn($i) => (float)$i['price'], $core));
    $use = array_sum(array_map(fn($i) => (float)$i['price'] * (($i['share'] ?? null) === null ? 100 : (int)$i['share']) / 100, $core));
    return [
        'bag_price' => $core ? round($buy, 2) : null,
        'use_price' => $core ? round($use, 2) : null,
        'price_portion' => $core ? round($use / max(1, $portions), 2) : null,
        'price_missing' => (bool)array_filter($core, fn($i) => $i['price'] === null),
    ];
}

/** „Olivenöl, Salz und Pfeffer“ → ['Olivenöl', 'Salz', 'Pfeffer'] */
function pantry_split(string $text): array
{
    $parts = preg_split('/\s*(?:[,;\/\n&+]|\bund\b)\s*/u', $text) ?: [];
    return array_values(array_filter(array_map(fn($p) => mb_substr(trim($p, " .\t"), 0, 200), $parts), fn($p) => $p !== ''));
}

/** Freitext „Aus dem Vorrat“ als Vorrats-Zutaten ans Rezept hängen (ohne doppelte Namen) und das Feld leeren. */
function pantry_text_to_ingredients(int $recipeId, string $text): void
{
    $have = array_map(fn($n) => mb_strtolower(trim($n)), array_column(q('SELECT name FROM fb_ingredients WHERE recipe_id = ?', [$recipeId])->fetchAll(), 'name'));
    $pos = (int)q('SELECT COALESCE(MAX(pos), -1) + 1 FROM fb_ingredients WHERE recipe_id = ?', [$recipeId])->fetchColumn();
    foreach (pantry_split($text) as $name) {
        if (in_array(mb_strtolower($name), $have, true)) continue;
        $have[] = mb_strtolower($name);
        q('INSERT INTO fb_ingredients (recipe_id, pos, amount, name, price, price_text, optional, pantry) VALUES (?,?,?,?,?,?,?,?)',
            [$recipeId, $pos++, null, $name, null, null, 0, 1]);
    }
    q('UPDATE fb_recipes SET pantry = NULL WHERE id = ?', [$recipeId]);
}

/** Namen der Grundausstattung: Artikel der Preisliste in der Gruppe „Grundausstattung“. */
function basics(): array
{
    $names = array_column(q("SELECT name FROM fb_products WHERE LOWER(category) = 'grundausstattung'")->fetchAll(), 'name');
    // Umlaute wie ihre Grundbuchstaben sortieren („Öl“ bei O, nicht hinter Z)
    $key = fn($n) => strtr(mb_strtolower($n), ['ä' => 'a', 'ö' => 'o', 'ü' => 'u', 'ß' => 'ss']);
    usort($names, fn($a, $b) => strcmp($key($a), $key($b)));
    return $names;
}

/**
 * Resteverwertung: Für Zutaten, von denen nur ein Teil der Packung verbraucht wird,
 * andere Rezepte mit derselben Zutat vorschlagen.
 */
function leftover_tips(array $r, bool $drafts): array
{
    $out = [];
    foreach ($r['ingredients'] as $i) {
        if ($i['share'] === null || $i['optional'] || $i['pantry']) continue;
        $rows = q('SELECT DISTINCT r.id, r.nr, r.title, r.status FROM fb_ingredients i JOIN fb_recipes r ON r.id = i.recipe_id
                   WHERE LOWER(i.name) = ? AND r.id <> ? ORDER BY r.title', [mb_strtolower(trim($i['name'])), $r['id']])->fetchAll();
        $rows = array_values(array_filter($rows, fn($x) => $drafts || $x['status'] === 'fertig'));
        if ($rows) $out[] = ['name' => $i['name'], 'recipes' => array_map(fn($x) => [
            'id' => (int)$x['id'], 'nr' => int_or_null($x['nr']), 'title' => $x['title'],
        ], $rows)];
    }
    return $out;
}

function media_out(array $m): array
{
    return [
        'id' => (int)$m['id'], 'recipe_id' => (int)$m['recipe_id'],
        'step_id' => $m['step_id'] === null ? null : (int)$m['step_id'],
        'slot' => $m['slot'], 'kind' => $m['kind'], 'url' => upload_url($m['file']),
        'mime' => $m['mime'], 'size' => (int)$m['size'],
        'width' => int_or_null($m['width']), 'height' => int_or_null($m['height']),
        'pos' => (int)($m['pos'] ?? 0), 'caption' => $m['caption'] ?? null,
        'trim_start' => isset($m['trim_start']) ? round((float)$m['trim_start'], 2) : null,
        'trim_end' => isset($m['trim_end']) ? round((float)$m['trim_end'], 2) : null,
        'created_at' => $m['created_at'],
    ];
}

function recipe_row_out(array $r): array
{
    $out = ['id' => (int)$r['id'], 'nr' => int_or_null($r['nr']), 'portions' => (int)$r['portions'],
        'created_at' => $r['created_at'], 'updated_at' => $r['updated_at']];
    foreach (RECIPE_TEXT_FIELDS as $f) $out[$f] = $r[$f];
    // Zutatenfotos auf der Karte als Collage statt nur das letzte Foto
    $out['zutaten_collage'] = !empty($r['zutaten_collage']);
    foreach (['target_groups', 'group_tips', 'variations'] as $f) {
        $out[$f] = json_decode((string)$r[$f], true) ?: [];
    }
    return $out;
}

function load_recipe(int $id): ?array
{
    $r = q('SELECT * FROM fb_recipes WHERE id = ?', [$id])->fetch();
    if (!$r) return null;
    $out = recipe_row_out($r);
    $out['ingredients'] = array_map('ingredient_out',
        q('SELECT * FROM fb_ingredients WHERE recipe_id = ? ORDER BY pos, id', [$id])->fetchAll());
    $out['steps'] = array_map(fn($s) => [
        'id' => (int)$s['id'], 'text' => $s['text'], 'minutes' => int_or_null($s['minutes']), 'timer' => !empty($s['timer']),
    ], q('SELECT * FROM fb_steps WHERE recipe_id = ? ORDER BY pos, id', [$id])->fetchAll());
    $out['media'] = array_map('media_out',
        q('SELECT * FROM fb_media WHERE recipe_id = ? ORDER BY pos, id', [$id])->fetchAll());
    $out['comments'] = array_map(fn($c) => [
        'id' => (int)$c['id'], 'step_id' => $c['step_id'] === null ? null : (int)$c['step_id'],
        'user_id' => (int)$c['user_id'], 'guest' => (int)$c['user_id'] === 0,
        'user_name' => ($c['author_name'] ?? '') !== '' ? $c['author_name'] : ($c['user_name'] ?? 'Gelöscht'),
        'text' => $c['text'], 'done' => (bool)$c['done'], 'approved' => (bool)$c['approved'], 'created_at' => $c['created_at'],
    ], q('SELECT c.*, u.name AS user_name FROM fb_comments c LEFT JOIN fb_users u ON u.id = c.user_id
          WHERE c.recipe_id = ? ORDER BY c.id', [$id])->fetchAll());
    return $out;
}

function list_recipes(): array
{
    $rows = q('SELECT * FROM fb_recipes ORDER BY CASE WHEN nr IS NULL THEN 1 ELSE 0 END, nr, id')->fetchAll();
    $media = q('SELECT * FROM fb_media ORDER BY id')->fetchAll();
    $steps = q('SELECT id, recipe_id, minutes FROM fb_steps')->fetchAll();
    $ings = q('SELECT recipe_id, name, price, optional, pantry, share FROM fb_ingredients ORDER BY pos')->fetchAll();
    $open = q('SELECT recipe_id, COUNT(*) AS n FROM fb_comments WHERE done = 0 AND approved = 1 GROUP BY recipe_id')->fetchAll();
    $openBy = array_column($open, 'n', 'recipe_id');
    $pend = q('SELECT recipe_id, COUNT(*) AS n FROM fb_comments WHERE approved = 0 GROUP BY recipe_id')->fetchAll();
    $pendBy = array_column($pend, 'n', 'recipe_id');
    $out = [];
    foreach ($rows as $r) {
        $id = (int)$r['id'];
        $rm = array_values(array_filter($media, fn($m) => (int)$m['recipe_id'] === $id));
        $stepIds = array_map(fn($s) => (int)$s['id'], array_filter($steps, fn($s) => (int)$s['recipe_id'] === $id));
        $cover = null;
        $done = 0;
        $has = fn($slot, $stepId = null) => (bool)array_filter($rm, fn($m) => $m['kind'] === 'image'
            && $m['slot'] === $slot && ($stepId === null || (int)$m['step_id'] === $stepId));
        foreach ($rm as $m) if ($m['slot'] === 'cover' && $m['kind'] === 'image') $cover = upload_url($m['file']);
        $done += $has('cover') ? 1 : 0;
        $done += $has('zutaten') ? 1 : 0;
        // Schritte: Foto oder Video zählt (in der Checkliste gibt es dazu einen Tipp, wenn nur ein Video da ist)
        $hasStep = fn($sid) => (bool)array_filter($rm, fn($m) => $m['slot'] === 'step' && (int)$m['step_id'] === $sid);
        foreach ($stepIds as $sid) $done += $hasStep($sid) ? 1 : 0;
        $item = recipe_row_out($r);
        $item['cover_url'] = $cover;
        $item['photos_done'] = $done;
        $item['photos_total'] = 2 + count($stepIds);
        $item['videos'] = count(array_filter($rm, fn($m) => $m['kind'] === 'video'));
        $item['open_comments'] = (int)($openBy[$id] ?? $openBy[(string)$id] ?? 0);
        $item['pending_comments'] = (int)($pendBy[$id] ?? $pendBy[(string)$id] ?? 0);
        // Für den Filter: Gesamtzeit in Minuten, Preis pro Portion, Zutatennamen
        $mins = array_sum(array_map(fn($s) => (int)$s['minutes'], array_filter($steps, fn($s) => (int)$s['recipe_id'] === $id)));
        if (!$mins && preg_match_all('/\d+/', (string)$r['duration'], $m)) $mins = (int)max($m[0]);
        $item['total_minutes'] = $mins ?: null;
        $ri = array_values(array_filter($ings, fn($i) => (int)$i['recipe_id'] === $id));
        // Tüte = Einkauf (ganze Packungen); pro Portion = Verbrauch (nur der genutzte Anteil)
        $item = array_merge($item, bag_prices($ri, (int)$r['portions']));
        $item['ingredient_names'] = array_values(array_map(fn($i) => $i['name'], $ri));
        $out[] = $item;
    }
    return $out;
}

function save_recipe(array $in, array $user): int
{
    $title = str_or_null($in['title'] ?? null, 200);
    if (!$title) fail('Bitte einen Namen für das Rezept angeben.');
    $vals = [];
    foreach (RECIPE_TEXT_FIELDS as $f) $vals[$f] = str_or_null($in[$f] ?? null, $f === 'video_url' ? 500 : 300);
    $vals['title'] = $title;
    $vals['status'] = in_array($vals['status'], ['entwurf', 'fertig'], true) ? $vals['status'] : 'entwurf';
    if ($vals['video_url'] && !preg_match('~^https?://~i', $vals['video_url'])) $vals['video_url'] = 'https://' . $vals['video_url'];
    if ($vals['accent'] && !preg_match('/^#[0-9a-fA-F]{6}$/', $vals['accent'])) $vals['accent'] = null;
    $vals['nr'] = int_or_null($in['nr'] ?? null);
    $vals['portions'] = max(1, min(50, int_or_null($in['portions'] ?? null) ?? 4));
    $clean = fn($list) => array_values(array_filter(array_map(fn($x) => is_string($x) ? trim($x) : $x, (array)$list)));
    $vals['target_groups'] = json_encode($clean($in['target_groups'] ?? []), JSON_UNESCAPED_UNICODE);
    $tips = [];
    foreach ((array)($in['group_tips'] ?? []) as $k => $v) {
        if (trim((string)$v) !== '') $tips[mb_substr((string)$k, 0, 60)] = mb_substr(trim((string)$v), 0, 500);
    }
    $vals['group_tips'] = json_encode((object)$tips, JSON_UNESCAPED_UNICODE);
    $vars = [];
    foreach ((array)($in['variations'] ?? []) as $v) {
        $t = str_or_null($v['title'] ?? null, 80);
        $x = str_or_null($v['text'] ?? null, 400);
        if ($t || $x) $vars[] = ['title' => $t ?? '', 'text' => $x ?? ''];
    }
    $vals['variations'] = json_encode($vars, JSON_UNESCAPED_UNICODE);
    // Nur ändern, wenn mitgeschickt – sonst würde z. B. ein Speichern per CLI den Haken löschen
    if (array_key_exists('zutaten_collage', $in)) $vals['zutaten_collage'] = empty($in['zutaten_collage']) ? 0 : 1;
    $vals['updated_at'] = now();

    $pdo = db();
    $pdo->beginTransaction();
    try {
        $id = int_or_null($in['id'] ?? null);
        if ($id) {
            if (!q('SELECT id FROM fb_recipes WHERE id = ?', [$id])->fetch()) fail('Rezept nicht gefunden.', 404);
            $sets = implode(', ', array_map(fn($k) => "$k = ?", array_keys($vals)));
            q("UPDATE fb_recipes SET $sets WHERE id = ?", [...array_values($vals), $id]);
        } else {
            $vals['created_by'] = $user['id'];
            $vals['created_at'] = now();
            $cols = implode(', ', array_keys($vals));
            $qs = implode(', ', array_fill(0, count($vals), '?'));
            q("INSERT INTO fb_recipes ($cols) VALUES ($qs)", array_values($vals));
            $id = (int)$pdo->lastInsertId();
        }

        // Zutaten: komplett ersetzen
        q('DELETE FROM fb_ingredients WHERE recipe_id = ?', [$id]);
        $pos = 0;
        foreach ((array)($in['ingredients'] ?? []) as $ing) {
            $name = str_or_null($ing['name'] ?? null, 200);
            if (!$name) continue;
            $kind = ingredient_kind($ing);
            q('INSERT INTO fb_ingredients (recipe_id, pos, amount, name, price, price_text, optional, pantry, pack, share) VALUES (?,?,?,?,?,?,?,?,?,?)', [
                $id, $pos++, str_or_null($ing['amount'] ?? null, 50), $name, num_or_null($ing['price'] ?? null),
                str_or_null($ing['price_text'] ?? null, 50), $kind === 'optional' ? 1 : 0, $kind === 'vorrat' ? 1 : 0,
                str_or_null($ing['pack'] ?? null, 50), share_or_null($ing['share'] ?? null),
            ]);
        }
        // Alte Schreibweise „pantry“ als Freitext: wird zu Vorrats-Zutaten
        if ($vals['pantry']) pantry_text_to_ingredients($id, $vals['pantry']);

        // Schritte: abgleichen, damit Fotos und Kommentare an ihren Schritten hängen bleiben
        $existing = array_map('intval', array_column(q('SELECT id FROM fb_steps WHERE recipe_id = ?', [$id])->fetchAll(), 'id'));
        $keep = [];
        $pos = 0;
        foreach ((array)($in['steps'] ?? []) as $s) {
            $text = str_or_null($s['text'] ?? null, 2000);
            if (!$text) continue;
            $sid = int_or_null($s['id'] ?? null);
            $min = int_or_null($s['minutes'] ?? null);
            $tmr = (!empty($s['timer']) && $min) ? 1 : 0; // Timer nur mit Minutenangabe
            if ($sid && in_array($sid, $existing, true)) {
                q('UPDATE fb_steps SET pos = ?, text = ?, minutes = ?, timer = ? WHERE id = ?', [$pos++, $text, $min, $tmr, $sid]);
                $keep[] = $sid;
            } else {
                q('INSERT INTO fb_steps (recipe_id, pos, text, minutes, timer) VALUES (?,?,?,?,?)', [$id, $pos++, $text, $min, $tmr]);
            }
        }
        foreach (array_diff($existing, $keep) as $gone) {
            q("UPDATE fb_media SET step_id = NULL, slot = 'extra' WHERE step_id = ?", [$gone]);
            q('UPDATE fb_comments SET step_id = NULL WHERE step_id = ?', [$gone]);
            q('DELETE FROM fb_steps WHERE id = ?', [$gone]);
        }
        $pdo->commit();
    } catch (Throwable $e) {
        $pdo->rollBack();
        throw $e;
    }
    return $id;
}

function delete_recipe(int $id): void
{
    foreach (q('SELECT file FROM fb_media WHERE recipe_id = ?', [$id])->fetchAll() as $m) {
        @unlink(upload_dir() . '/' . $m['file']);
    }
    @rmdir(upload_dir() . '/r' . $id);
    foreach (['fb_media', 'fb_comments', 'fb_steps', 'fb_ingredients'] as $t) q("DELETE FROM $t WHERE recipe_id = ?", [$id]);
    q('DELETE FROM fb_recipes WHERE id = ?', [$id]);
}

/** Datei endgültig ablegen und als Medium eintragen. */
function store_media(string $tmpPath, int $recipeId, ?int $stepId, string $slot, int $userId, ?int $w, ?int $h): array
{
    $allowed = [
        'image/jpeg' => 'jpg', 'image/png' => 'png', 'image/webp' => 'webp', 'image/gif' => 'gif',
        'video/mp4' => 'mp4', 'video/quicktime' => 'mov', 'video/webm' => 'webm', 'video/x-m4v' => 'm4v',
        'video/3gpp' => '3gp',
    ];
    $mime = (new finfo(FILEINFO_MIME_TYPE))->file($tmpPath) ?: '';
    if (!isset($allowed[$mime])) {
        @unlink($tmpPath);
        fail('Dateityp nicht erlaubt (' . $mime . '). Erlaubt sind Fotos (JPG, PNG, WebP) und Videos (MP4, MOV, WebM).');
    }
    $kind = str_starts_with($mime, 'video/') ? 'video' : 'image';
    if ($kind === 'image' && ($info = @getimagesize($tmpPath))) {
        [$w, $h] = [$info[0], $info[1]];
    }
    $dir = upload_dir() . '/r' . $recipeId;
    if (!is_dir($dir)) mkdir($dir, 0755, true);
    $file = 'r' . $recipeId . '/' . bin2hex(random_bytes(12)) . '.' . $allowed[$mime];
    if (!rename($tmpPath, upload_dir() . '/' . $file)) fail('Datei konnte nicht gespeichert werden.', 500);
    @chmod(upload_dir() . '/' . $file, 0644);
    $pos = next_media_pos($recipeId, $slot, $stepId);
    q('INSERT INTO fb_media (recipe_id, step_id, slot, kind, file, mime, size, width, height, created_by, created_at, pos)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?)', [
        $recipeId, $stepId, $slot, $kind, $file, $mime, filesize(upload_dir() . '/' . $file), $w, $h, $userId, now(), $pos,
    ]);
    return media_out(q('SELECT * FROM fb_media WHERE id = ?', [(int)db()->lastInsertId()])->fetch());
}

/** Neue Fotos/Videos kommen hinten an die Reihe ihres Platzes. */
function next_media_pos(int $recipeId, string $slot, ?int $stepId): int
{
    $sql = 'SELECT COALESCE(MAX(pos), -1) + 1 FROM fb_media WHERE recipe_id = ? AND slot = ? AND ' . ($stepId === null ? 'step_id IS NULL' : 'step_id = ?');
    return (int)q($sql, $stepId === null ? [$recipeId, $slot] : [$recipeId, $slot, $stepId])->fetchColumn();
}

function valid_slot(string $slot): bool
{
    return (bool)preg_match('/^(cover|zutaten|step|extra|szene:[a-z0-9_-]{1,30})$/D', $slot);
}
