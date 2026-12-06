<?php
// Unit-Tests für die PHP-Hilfsfunktionen (ohne Webserver). Aufruf: php tests/php/unit.php
declare(strict_types=1);

require __DIR__ . '/../../app/lib/bootstrap.php';
require __DIR__ . '/../../app/lib/recipes.php';
require __DIR__ . '/../../app/lib/media.php';

$fails = 0;
$count = 0;
function check(string $name, $expected, $actual): void
{
    global $fails, $count;
    $count++;
    if ($expected !== $actual) {
        $fails++;
        fwrite(STDERR, "FAIL $name: erwartet " . var_export($expected, true) . ', bekommen ' . var_export($actual, true) . "\n");
    }
}

// num_or_null
check('num komma', 2.49, num_or_null('2,49'));
check('num punkt', 1.5, num_or_null('1.5'));
check('num rundet', 1.24, num_or_null('1.235'));
check('num int', 3.0, num_or_null(3));
check('num leer', null, num_or_null(''));
check('num null', null, num_or_null(null));
check('num text', null, num_or_null('teuer'));

// int_or_null
check('int', 7, int_or_null('7'));
check('int float', 7, int_or_null('7.9'));
check('int leer', null, int_or_null(''));
check('int text', null, int_or_null('abc'));
check('int null', null, int_or_null(null));

// str_or_null
check('str trim', 'abc', str_or_null('  abc '));
check('str leer', null, str_or_null('   '));
check('str max', 'äöü', str_or_null('äöüß', 3));
check('str zahl', '5', str_or_null(5));

// Vorrat, Packung, Anteil
check('pantry_split', ['Olivenöl', 'Salz', 'Pfeffer'], pantry_split('Olivenöl, Salz und Pfeffer.'));
check('pantry_split leer', [], pantry_split(' , '));
check('pantry_split Wortteil', ['Gemüsebrühe', 'Zucker'], pantry_split('Gemüsebrühe; Zucker'));
check('share prozent', 10, share_or_null('10 %'));
check('share komma', 13, share_or_null('12,6'));
foreach (['', null, '0', '100', 150, 'viel'] as $v) check('share ' . json_encode($v), null, share_or_null($v));
check('kind vorrat', 'vorrat', ingredient_kind(['pantry' => true, 'optional' => true]));
check('kind optional', 'optional', ingredient_kind(['optional' => 1]));
check('kind tuete', 'tuete', ingredient_kind([]));
check('kind explizit', 'optional', ingredient_kind(['kind' => 'optional', 'pantry' => true]));

// valid_slot
foreach (['cover', 'zutaten', 'step', 'extra', 'szene:uhr', 'szene:laden-schwenk_2'] as $ok) check("slot $ok", true, valid_slot($ok));
foreach (['', 'Cover', 'szene:', 'szene:' . str_repeat('a', 31), 'szene:../x', 'step ', "cover\n"] as $bad) {
    check('slot ' . json_encode($bad), false, valid_slot($bad));
}

// chunk_size: zwischen 256 KB und 4 MB, 64 KB unter dem Limit
ini_set('upload_max_filesize', '2M');
ini_set('post_max_size', '8M');
$c = chunk_size();
check('chunk im Rahmen', true, $c >= 256 * 1024 && $c <= 4 * 1024 * 1024);

// schema_statements: beide Treiber, gleiche Tabellen
foreach (['sqlite', 'mysql'] as $drv) {
    $st = schema_statements($drv);
    check("schema $drv anzahl", 11, count($st));
    check("schema $drv users", true, str_contains($st[0], 'CREATE TABLE fb_users'));
}
check('schema mysql engine', true, str_contains(schema_statements('mysql')[0], 'ENGINE=InnoDB'));
check('schema sqlite autoinc', true, str_contains(schema_statements('sqlite')[0], 'AUTOINCREMENT'));

// Schema läuft auf einer frischen SQLite-Datenbank durch
$pdo = new PDO('sqlite::memory:', null, null, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
foreach (schema_statements('sqlite') as $sql) $pdo->exec($sql);
check('schema sqlite gültig', 7, (int)$pdo->query("SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name LIKE 'fb_%'")->fetchColumn());

// ---------- Drehen: MP4-Matrix ----------
function box(string $type, string $payload): string { return pack('N', 8 + strlen($payload)) . $type . $payload; }
function tkhd(array $m, int $w, int $h): string
{
    return box('tkhd', "\0\0\0\x03" . str_repeat("\0", 20) . str_repeat("\0", 8) . str_repeat("\0", 8)
        . pack('N9', ...array_map(fn($x) => $x & 0xFFFFFFFF, $m)) . pack('NN', $w << 16, $h << 16));
}
function hdlr(string $kind): string { return box('hdlr', "\0\0\0\0" . "\0\0\0\0" . $kind . str_repeat("\0", 13)); }
function mp4_file(array $m): string
{
    $id = [0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000];
    return box('ftyp', 'isom' . "\0\0\0\x01" . 'isom')
        . box('moov', box('trak', tkhd($m, 320, 240) . box('mdia', hdlr('vide')))
            . box('trak', tkhd($id, 0, 0) . box('mdia', hdlr('soun'))))
        . box('mdat', str_repeat("\x55", 64));
}
function matrices(string $path): array
{
    $d = file_get_contents($path);
    $out = [];
    for ($p = 0; ($p = strpos($d, 'tkhd', $p)) !== false; $p += 4) {
        $v = array_values(unpack('N9', substr($d, $p + 4 + 40, 36)));
        $out[] = array_map(fn($x) => $x >= 0x80000000 ? $x - 0x100000000 : $x, $v);
    }
    return $out;
}
$identity = [0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000];
$tmp = tempnam(sys_get_temp_dir(), 'fbmp4');
file_put_contents($tmp, mp4_file($identity));
$before = file_get_contents($tmp);
mp4_rotate($tmp, 90);
[$vid, $aud] = matrices($tmp);
check('mp4 90 matrix', [0, 0x10000, 0, -0x10000, 0, 0, 240 << 16, 0, 0x40000000], $vid);
check('mp4 audio unverändert', $identity, $aud);
check('mp4 länge gleich', strlen($before), filesize($tmp));
mp4_rotate($tmp, 270);
check('mp4 90+270 = 0', $identity, matrices($tmp)[0]);
mp4_rotate($tmp, 180);
check('mp4 180', [-0x10000, 0, 0, 0, -0x10000, 0, 320 << 16, 240 << 16, 0x40000000], matrices($tmp)[0]);
// iPhone-Hochkant (90°) noch einmal um 90° → 180°
file_put_contents($tmp, mp4_file([0, 0x10000, 0, -0x10000, 0, 0, 240 << 16, 0, 0x40000000]));
mp4_rotate($tmp, 90);
check('mp4 hochkant +90', [-0x10000, 0, 0, 0, -0x10000, 0, 320 << 16, 240 << 16, 0x40000000], matrices($tmp)[0]);
file_put_contents($tmp, box('ftyp', 'isom') . box('mdat', 'x'));
$err = null;
try { mp4_rotate($tmp, 90); } catch (RuntimeException $e) { $err = $e->getMessage(); }
check('mp4 ohne moov', true, str_contains((string)$err, 'moov'));
file_put_contents($tmp, box('ftyp', 'isom') . pack('N', 999) . 'moov');
$err = null;
try { mp4_rotate($tmp, 90); } catch (RuntimeException $e) { $err = $e->getMessage(); }
check('mp4 kaputt', true, str_contains((string)$err, 'beschädigt'));
unlink($tmp);

// ---------- Drehen: Fotos (GD) ----------
if (function_exists('imagerotate')) {
    $isRed = function (string $path, int $x, int $y): bool {
        $im = imagecreatefromstring(file_get_contents($path));
        $c = imagecolorat($im, $x, $y);
        return (($c >> 16) & 255) > 180 && (($c >> 8) & 255) < 90;
    };
    // 40×20, rotes Feld oben links
    $im = imagecreatetruecolor(40, 20);
    imagefill($im, 0, 0, imagecolorallocate($im, 255, 255, 255));
    imagefilledrectangle($im, 0, 0, 9, 9, imagecolorallocate($im, 255, 0, 0));
    $src = tempnam(sys_get_temp_dir(), 'fbimg');
    $dst = $src . '.out';
    imagepng($im, $src);
    rotate_image_file($src, $dst, 'image/png', 90);
    check('png 90 maße', [20, 40], array_slice(getimagesize($dst), 0, 2));
    check('png 90 rot oben rechts', true, $isRed($dst, 15, 5));
    rotate_image_file($src, $dst, 'image/png', 270);
    check('png 270 rot unten links', true, $isRed($dst, 5, 35));

    // JPEG mit EXIF-Ausrichtung 6 (Handy hochkant): erst EXIF anwenden, dann drehen
    ob_start(); imagejpeg($im, null, 95); $jpg = ob_get_clean();
    $tiff = 'MM' . pack('nN', 42, 8) . pack('n', 1) . pack('nnNnn', 0x0112, 3, 1, 6, 0) . pack('N', 0);
    $app1 = "\xFF\xE1" . pack('n', 2 + 6 + strlen($tiff)) . "Exif\0\0" . $tiff;
    file_put_contents($src, substr($jpg, 0, 2) . $app1 . substr($jpg, 2));
    check('exif orientation', 6, jpeg_orientation($src));
    rotate_image_file($src, $dst, 'image/jpeg', 90);
    check('jpg exif6 +90 maße', [40, 20], array_slice(getimagesize($dst), 0, 2));
    check('jpg exif6 +90 rot unten rechts', true, $isRed($dst, 35, 15));
    check('jpg ohne exif', 1, jpeg_orientation($dst));
    @unlink($src); @unlink($dst);
} else {
    fwrite(STDERR, "Hinweis: GD fehlt – Foto-Drehtests übersprungen\n");
}

// app_version: stabil und 16 Hex-Zeichen
check('app_version format', 1, preg_match('/^[0-9a-f]{16}$/', app_version()));
check('app_version stabil', app_version(), app_version());

echo "$count Prüfungen, $fails Fehler\n";
exit($fails ? 1 : 0);
