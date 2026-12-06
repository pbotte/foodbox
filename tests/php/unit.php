<?php
// Unit-Tests für die PHP-Hilfsfunktionen (ohne Webserver). Aufruf: php tests/php/unit.php
declare(strict_types=1);

require __DIR__ . '/../../app/lib/bootstrap.php';
require __DIR__ . '/../../app/lib/recipes.php';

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

echo "$count Prüfungen, $fails Fehler\n";
exit($fails ? 1 : 0);
