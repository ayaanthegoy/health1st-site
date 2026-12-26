<?php
// The booking alert agent (Telegram and/or WhatsApp). Run by a cPanel cron job every 5 minutes:
//   /usr/local/bin/php -q /home/YOUR_CPANEL_USER/public_html/api/reminders.php
// (On Namecheap, /usr/bin/php is php-cgi, which ignores --dry-run; use DRY_RUN=1 with it instead.)
// Each run: a WhatsApp alert for every new demo booking, reminders 2 days, 1 day and 1 hour before each demo,
// and a confirmation when you change or cancel a demo on /bookings.
// Add --dry-run to print what it would send without sending or saving anything.
declare(strict_types=1);

// Never from the web (.htaccess blocks it too). Some hosts run cron with php-cgi, so check for a web request
// rather than PHP_SAPI === 'cli'.
if (isset($_SERVER['REQUEST_METHOD']) || isset($_SERVER['HTTP_HOST'])) {
    http_response_code(404);
    exit;
}

require __DIR__ . '/schedule.php';
require __DIR__ . '/whatsapp.php';

$dryRun = in_array('--dry-run', $argv ?? $_SERVER['argv'] ?? [], true) || getenv('DRY_RUN') === '1';
$now = time();

if (!$dryRun && !alerts_configured()) {
    exit; // not set up yet: leave every booking pending so nothing is lost before the key is added
}

$rows = [];
foreach (read_csv_rows('bookings.csv', BOOKING_COLUMNS) as $row) {
    $rows[booking_id($row)] = $row;
}

[$fh, $state] = schedule_open();
$sentCount = 0;

foreach ($rows as $id => $row) {
    $entry = $state[$id] ?? schedule_new_entry($row, $now);

    foreach (due_messages($entry, $now) as $kind) {
        $msgKind = $kind === 'notify' ? (string) $entry['notify'] : $kind;
        $text = message_text($msgKind, $row, $entry);

        if ($dryRun) {
            echo "---- would send ($msgKind) ----\n$text\n\n";
            continue;
        }
        if ($sentCount > 0) {
            sleep(3); // CallMeBot asks for a gap between messages
        }
        if (send_alert($text)) {
            $sentCount++;
            if ($kind === 'notify') {
                $entry['notify'] = null;
                unset($entry['fails']['notify']);
            } else {
                $entry['sent'][$kind] = gmdate('c');
                unset($entry['fails'][$kind]);
            }
        } else {
            $fails = ($entry['fails'][$kind] ?? 0) + 1;
            $entry['fails'][$kind] = $fails;
            if ($fails >= MAX_SEND_ATTEMPTS) {
                log_line('whatsapp-errors.log', "Gave up on '$msgKind' for " . who($row) . " after $fails attempts.");
                if ($kind === 'notify') {
                    $entry['notify'] = null;
                } else {
                    $entry['sent'][$kind] = 'failed';
                }
            }
            break; // try the rest next run, in order
        }
    }
    $state[$id] = $entry;
}

if ($dryRun) {
    schedule_close($fh);
    echo "Dry run: " . count($rows) . " bookings checked, nothing sent or saved.\n";
} else {
    schedule_save($fh, $state);
}
