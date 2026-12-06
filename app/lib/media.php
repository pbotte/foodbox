<?php
declare(strict_types=1);

/*
 * Fotos und Videos drehen (in 90°-Schritten, im Uhrzeigersinn).
 * Fotos werden mit GD neu gespeichert, Videos (MP4/MOV) bekommen nur eine neue Drehangabe
 * im Dateikopf (tkhd-Matrix) – ohne Neuberechnung, ohne Qualitätsverlust.
 * Die Datei bekommt jeweils einen neuen Namen, weil Browser und Service Worker Uploads
 * dauerhaft nach Dateinamen zwischenspeichern.
 */

/** Medium um $deg (90/180/270) im Uhrzeigersinn drehen; gibt die aktualisierte Zeile zurück. */
function rotate_media(array $m, int $deg): array
{
    $deg = (($deg % 360) + 360) % 360;
    if (!in_array($deg, [90, 180, 270], true)) fail('Drehen geht nur in 90°-Schritten.');
    $old = upload_dir() . '/' . $m['file'];
    if (!is_file($old)) fail('Datei nicht gefunden.', 404);
    $ext = pathinfo($m['file'], PATHINFO_EXTENSION);
    $file = dirname($m['file']) . '/' . bin2hex(random_bytes(12)) . '.' . $ext;
    $new = upload_dir() . '/' . $file;

    if ($m['kind'] === 'image') {
        rotate_image_file($old, $new, (string)$m['mime'], $deg);
        @unlink($old);
    } else {
        if (!in_array($m['mime'], ['video/mp4', 'video/quicktime', 'video/x-m4v', 'video/3gpp'], true)) {
            fail('Dieses Videoformat lässt sich nicht drehen (nur MP4/MOV).');
        }
        // Erst umbenennen (sofort, auch bei großen Dateien), dann die Drehangabe in der Datei ändern.
        if (!rename($old, $new)) fail('Datei konnte nicht umbenannt werden.', 500);
        try {
            mp4_rotate($new, $deg);
        } catch (RuntimeException $e) {
            rename($new, $old);
            fail($e->getMessage());
        }
    }
    @chmod($new, 0644);
    clearstatcache();
    [$w, $h] = [$m['width'], $m['height']];
    if ($deg !== 180) [$w, $h] = [$h, $w];
    q('UPDATE fb_media SET file = ?, size = ?, width = ?, height = ? WHERE id = ?', [$file, filesize($new), $w, $h, $m['id']]);
    return q('SELECT * FROM fb_media WHERE id = ?', [$m['id']])->fetch();
}

function rotate_image_file(string $src, string $dst, string $mime, int $deg): void
{
    if (!function_exists('imagerotate')) fail('Auf dem Server fehlt die PHP-Erweiterung GD zum Drehen von Fotos.', 500);
    $img = match ($mime) {
        'image/jpeg' => @imagecreatefromjpeg($src),
        'image/png' => @imagecreatefrompng($src),
        'image/webp' => function_exists('imagecreatefromwebp') ? @imagecreatefromwebp($src) : false,
        default => fail('Dieses Bildformat lässt sich nicht drehen.'),
    };
    if (!$img) fail('Foto konnte nicht gelesen werden.', 500);
    // Browser zeigen JPEGs gemäß EXIF-Ausrichtung; GD ignoriert sie und speichert ohne EXIF.
    if ($mime === 'image/jpeg') $img = apply_exif_orientation($img, jpeg_orientation($src));
    if ($mime !== 'image/jpeg') {
        imagealphablending($img, false);
        imagesavealpha($img, true);
    }
    // imagerotate dreht gegen den Uhrzeigersinn
    $rot = imagerotate($img, 360 - $deg, $mime === 'image/jpeg' ? 0 : imagecolorallocatealpha($img, 0, 0, 0, 127));
    if (!$rot) fail('Drehen fehlgeschlagen.', 500);
    if ($mime !== 'image/jpeg') {
        imagealphablending($rot, false);
        imagesavealpha($rot, true);
    }
    $ok = match ($mime) {
        'image/jpeg' => imagejpeg($rot, $dst, 92),
        'image/png' => imagepng($rot, $dst),
        'image/webp' => imagewebp($rot, $dst, 92),
    };
    if (!$ok) fail('Foto konnte nicht gespeichert werden.', 500);
}

/** EXIF-Ausrichtung (1–8) eines JPEGs; 1 = normal. Ohne exif-Erweiterung, direkt aus dem APP1-Block. */
function jpeg_orientation(string $path): int
{
    $f = @fopen($path, 'rb');
    if (!$f) return 1;
    try {
        if (fread($f, 2) !== "\xFF\xD8") return 1;
        while (!feof($f)) {
            $hdr = fread($f, 4);
            if (strlen($hdr) < 4 || $hdr[0] !== "\xFF") return 1;
            $marker = ord($hdr[1]);
            $len = unpack('n', substr($hdr, 2))[1];
            if ($marker === 0xDA || $len < 2) return 1; // Bilddaten beginnen – kein EXIF gefunden
            if ($marker !== 0xE1) { fseek($f, $len - 2, SEEK_CUR); continue; }
            $d = fread($f, $len - 2);
            if (substr($d, 0, 6) !== "Exif\0\0") continue;
            $t = substr($d, 6);
            $le = substr($t, 0, 2) === 'II';
            $u16 = fn(int $o) => unpack($le ? 'v' : 'n', substr($t, $o, 2))[1] ?? 0;
            $u32 = fn(int $o) => unpack($le ? 'V' : 'N', substr($t, $o, 4))[1] ?? 0;
            if (strlen($t) < 8) return 1;
            $ifd = $u32(4);
            if ($ifd + 2 > strlen($t)) return 1;
            $n = $u16($ifd);
            for ($i = 0; $i < $n; $i++) {
                $e = $ifd + 2 + $i * 12;
                if ($e + 12 > strlen($t)) return 1;
                if ($u16($e) === 0x0112) {
                    $o = $u16($e + 8);
                    return $o >= 1 && $o <= 8 ? $o : 1;
                }
            }
            return 1;
        }
        return 1;
    } finally {
        fclose($f);
    }
}

/** GD-Bild so drehen/spiegeln, wie die EXIF-Ausrichtung es verlangt. */
function apply_exif_orientation($img, int $o)
{
    if ($o === 1) return $img;
    if (in_array($o, [2, 4, 5, 7], true)) imageflip($img, $o === 4 ? IMG_FLIP_VERTICAL : IMG_FLIP_HORIZONTAL);
    $ccw = match ($o) { 3, 4 => 180, 6, 5 => 270, 8, 7 => 90, default => 0 };
    return $ccw ? imagerotate($img, $ccw, 0) : $img;
}

// ---------- MP4/MOV: Drehangabe im Track-Header ----------

/** Liste der Boxen [typ, start der Nutzdaten, ende] im Bereich $from..$to einer Datei. */
function mp4_boxes($f, int $from, int $to): array
{
    $out = [];
    $pos = $from;
    while ($pos + 8 <= $to) {
        fseek($f, $pos);
        $hdr = fread($f, 8);
        if (strlen($hdr) < 8) break;
        $size = unpack('N', $hdr)[1];
        $type = substr($hdr, 4, 4);
        $head = 8;
        if ($size === 1) {
            $big = fread($f, 8);
            if (strlen($big) < 8) break;
            $size = unpack('J', $big)[1];
            $head = 16;
        } elseif ($size === 0) {
            $size = $to - $pos;
        }
        if ($size < $head || $pos + $size > $to) throw new RuntimeException('Videodatei ist beschädigt oder kein MP4/MOV.');
        $out[] = [$type, $pos + $head, $pos + $size];
        $pos += $size;
    }
    return $out;
}

/** Drehangabe aller Video-Spuren um $deg im Uhrzeigersinn weiterdrehen. Wirft RuntimeException. */
function mp4_rotate(string $path, int $deg): void
{
    $f = fopen($path, 'r+b');
    if (!$f) throw new RuntimeException('Video konnte nicht geöffnet werden.');
    try {
        $moov = null;
        foreach (mp4_boxes($f, 0, filesize($path)) as $b) if ($b[0] === 'moov') $moov = $b;
        if (!$moov) throw new RuntimeException('Video ohne Kopfdaten (moov) – Drehen nicht möglich.');
        $done = 0;
        foreach (mp4_boxes($f, $moov[1], $moov[2]) as $trak) {
            if ($trak[0] !== 'trak') continue;
            $tkhd = null;
            $isVideo = false;
            foreach (mp4_boxes($f, $trak[1], $trak[2]) as $b) {
                if ($b[0] === 'tkhd') $tkhd = $b;
                if ($b[0] !== 'mdia') continue;
                foreach (mp4_boxes($f, $b[1], $b[2]) as $c) {
                    if ($c[0] !== 'hdlr') continue;
                    fseek($f, $c[1] + 8);
                    $isVideo = fread($f, 4) === 'vide';
                }
            }
            if (!$tkhd || !$isVideo) continue;
            fseek($f, $tkhd[1]);
            $version = ord(fread($f, 1));
            $mOff = $tkhd[1] + ($version === 1 ? 52 : 40); // Matrix nach Zeiten, ID, Dauer, Layer, Lautstärke
            if ($mOff + 44 > $tkhd[2]) throw new RuntimeException('Track-Header unvollständig.');
            fseek($f, $mOff);
            $raw = fread($f, 44); // 9 Werte Matrix + Breite + Höhe
            $v = array_values(unpack('N11', $raw));
            $s = fn(int $x) => $x >= 0x80000000 ? $x - 0x100000000 : $x; // vorzeichenbehaftet
            [$a, $b, $c, $d] = array_map(fn($x) => intdiv($s($x), 0x10000), [$v[0], $v[1], $v[3], $v[4]]);
            foreach ([$v[0], $v[1], $v[3], $v[4]] as $x) {
                if ($s($x) % 0x10000 !== 0 || abs($s($x)) > 0x10000) throw new RuntimeException('Video hat eine ungewöhnliche Ausrichtung – Drehen nicht möglich.');
            }
            $w = $v[9] / 65536;
            $h = $v[10] / 65536;
            // Zeilenvektor-Konvention: (x, y) · [[a, b], [c, d]] + (tx, ty); 90° im Uhrzeigersinn = [[0, 1], [-1, 0]]
            for ($i = 0; $i < intdiv($deg, 90); $i++) [$a, $b, $c, $d] = [-$b, $a, -$d, $c];
            $xs = [0, $w * $a, $h * $c, $w * $a + $h * $c];
            $ys = [0, $w * $b, $h * $d, $w * $b + $h * $d];
            $tx = (int)round(-min($xs) * 65536);
            $ty = (int)round(-min($ys) * 65536);
            $u = fn(int $x) => $x & 0xFFFFFFFF;
            $vals = [$u($a * 0x10000), $u($b * 0x10000), $v[2], $u($c * 0x10000), $u($d * 0x10000), $v[5], $u($tx), $u($ty), $v[8]];
            fseek($f, $mOff);
            if (fwrite($f, pack('N9', ...$vals)) !== 36) throw new RuntimeException('Video konnte nicht geändert werden.');
            $done++;
        }
        if (!$done) throw new RuntimeException('Keine Videospur gefunden – Drehen nicht möglich.');
    } finally {
        fclose($f);
    }
}

/**
 * Neue Schnittgrenzen eines Videos aus der Anfrage (Sekunden; null/"" = nicht beschnitten).
 * Fehlt einer der Werte in der Anfrage, bleibt der bisherige. Die Datei selbst bleibt unverändert.
 */
function media_trim(array $m, array $in): array
{
    if ($m['kind'] !== 'video') fail('Nur Videos lassen sich beschneiden.');
    $val = function (string $key) use ($m, $in): ?float {
        $v = array_key_exists($key, $in) ? $in[$key] : $m[$key];
        if ($v === null || $v === '') return null;
        if (!is_numeric(str_replace(',', '.', (string)$v))) fail('Ungültige Zeitangabe.');
        $f = round((float)str_replace(',', '.', (string)$v), 2);
        if ($f < 0 || $f > 36000) fail('Ungültige Zeitangabe.');
        return $f;
    };
    $a = $val('trim_start');
    $b = $val('trim_end');
    if ($a !== null && $a <= 0) $a = null;
    if ($b !== null && $b < ($a ?? 0) + 0.5) fail('Das Ende muss mindestens 0,5 Sekunden nach dem Anfang liegen.');
    return [$a, $b];
}
