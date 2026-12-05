<?php
// Wird normalerweise von install.php angelegt. Nur nötig, wenn der Server config.php nicht schreiben darf.
return [
    'db_dsn' => 'mysql:host=localhost;dbname=DATENBANKNAME;charset=utf8mb4',
    'db_user' => 'BENUTZER',
    'db_pass' => 'PASSWORT',
    // Ohne Datenbankserver: 'db_dsn' => 'sqlite:' . __DIR__ . '/data/foodbox.sqlite', 'db_user' => null, 'db_pass' => null,
    'max_upload_mb' => 500,
];
