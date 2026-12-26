<?php
// Demo schedule shared by reminders.php (the cron job) and bookings.php (change time / cancel).
// State lives in data/demo-reminders.json. Not a page: .htaccess blocks direct access.
declare(strict_types=1);

require_once __DIR__ . '/common.php';

/** Reminders before each demo: key => [seconds before the start, wording]. Largest first. */
const REMINDERS = [
    '2d' => [2 * 86400, 'in 2 days'],
    '1d' => [86400, 'tomorrow'],
    '1h' => [3600, 'in 1 hour'],
];
const MAX_SEND_ATTEMPTS = 6;
const SITE_BOOKINGS_URL = 'https://thehealth1st.com/bookings';

/** Stable id for a booking row (the CSV has no id column). */
function booking_id(array $row): string
{
    return substr(sha1(($row['submitted_at'] ?? '') . '|' . strtolower($row['email'] ?? '')), 0, 16);
}

function owner_zone(): DateTimeZone
{
    try {
        return new DateTimeZone((string) (booking_config()['owner_timezone'] ?? 'Asia/Karachi'));
    } catch (Exception $e) {
        return new DateTimeZone('Asia/Karachi');
    }
}

function zone_or_utc(string $name): DateTimeZone
{
    try {
        return new DateTimeZone($name);
    } catch (Exception $e) {
        return new DateTimeZone('UTC');
    }
}

/** The visitor's requested start as a Unix time, or null if the row has no (valid) time. */
function requested_start(array $row): ?int
{
    $date = (string) ($row['preferred_date'] ?? '');
    $time = (string) ($row['preferred_time'] ?? '');
    if (!preg_match('~^\d{4}-\d{2}-\d{2}$~', $date) || !preg_match('~^([01]\d|2[0-3]):[0-5]\d$~', $time)) {
        return null;
    }
    $dt = DateTimeImmutable::createFromFormat('!Y-m-d H:i', "$date $time", zone_or_utc((string) ($row['timezone'] ?? '')));
    return $dt ? $dt->getTimestamp() : null;
}

/**
 * Opens data/demo-reminders.json locked for writing and returns [handle, state].
 * Always pair with schedule_save() or schedule_close().
 */
function schedule_open(): array
{
    $fh = fopen(data_dir() . '/demo-reminders.json', 'c+');
    if (!$fh) {
        throw new RuntimeException('Could not open data/demo-reminders.json');
    }
    flock($fh, LOCK_EX);
    $state = json_decode((string) stream_get_contents($fh), true);
    return [$fh, is_array($state) ? $state : []];
}

function schedule_save($fh, array $state): void
{
    ftruncate($fh, 0);
    rewind($fh);
    fwrite($fh, (string) json_encode($state, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE));
    fflush($fh);
    schedule_close($fh);
}

function schedule_close($fh): void
{
    flock($fh, LOCK_UN);
    fclose($fh);
}

/**
 * A fresh entry for a booking seen for the first time.
 * Bookings older than a day (from before this feature) are marked as already announced.
 */
function schedule_new_entry(array $row, int $now): array
{
    $submitted = strtotime((string) ($row['submitted_at'] ?? '')) ?: $now;
    $entry = [
        'start' => requested_start($row),
        'set_by' => 'visitor',
        'cancelled' => false,
        'sent' => [],
        'fails' => [],
        'notify' => null, // 'changed' or 'cancelled': a confirmation still to send
    ];
    if ($now - $submitted > 86400) {
        $entry['sent']['new'] = 'skipped';
    }
    return schedule_skip_overdue($entry, $now);
}

/** Marks reminders whose moment has already passed as skipped, so they are never sent late. */
function schedule_skip_overdue(array $entry, int $now): array
{
    if ($entry['start'] === null) {
        return $entry;
    }
    foreach (REMINDERS as $key => [$before]) {
        if (!isset($entry['sent'][$key]) && $entry['start'] - $before <= $now) {
            $entry['sent'][$key] = 'skipped';
        }
    }
    return $entry;
}

/** The user set a new time (Unix) on /bookings: reminders follow the new time. */
function schedule_reschedule(array $entry, int $start, int $now): array
{
    $entry['start'] = $start;
    $entry['set_by'] = 'you';
    $entry['cancelled'] = false;
    foreach (array_keys(REMINDERS) as $key) {
        unset($entry['sent'][$key], $entry['fails'][$key]);
    }
    unset($entry['fails']['notify']);
    $entry['notify'] = 'changed';
    return schedule_skip_overdue($entry, $now);
}

function schedule_cancel(array $entry): array
{
    $entry['cancelled'] = true;
    unset($entry['fails']['notify']);
    $entry['notify'] = 'cancelled';
    return $entry;
}

/** "Tue 15 Dec, 3:00 PM" in a zone. */
function fmt_when(int $ts, DateTimeZone $zone): string
{
    return (new DateTimeImmutable('@' . $ts))->setTimezone($zone)->format('D j M, g:i A');
}

/** The "When:" line: your time first, then the visitor's. */
function when_line(array $row, array $entry): string
{
    if ($entry['start'] === null) {
        $date = DateTimeImmutable::createFromFormat('!Y-m-d', (string) ($row['preferred_date'] ?? ''));
        return 'When: ' . ($date ? $date->format('D j M') : '?') . ', no time given yet. Set one at ' . SITE_BOOKINGS_URL;
    }
    $theirZone = (string) ($row['timezone'] ?? '');
    $line = 'When: ' . fmt_when($entry['start'], owner_zone()) . ' your time';
    if ($theirZone !== '' && zone_or_utc($theirZone)->getName() !== owner_zone()->getName()) {
        $line .= ' (' . fmt_when($entry['start'], zone_or_utc($theirZone)) . ' ' . str_replace('_', ' ', $theirZone) . ', their time)';
    }
    return $line;
}

/** The details every message ends with. */
function booking_details(array $row): array
{
    $lines = ['Email: ' . ($row['email'] ?? '')];
    $bits = [];
    if (($row['role'] ?? '') !== '') {
        $bits[] = 'Role: ' . $row['role'];
    }
    if (($row['country'] ?? '') !== '') {
        $bits[] = 'Country: ' . $row['country'];
    }
    if ($bits) {
        $lines[] = implode(' · ', $bits);
    }
    $note = trim((string) ($row['message'] ?? ''));
    if ($note !== '') {
        $short = clean_text($note, 400, true);
        $lines[] = 'Note: ' . ($short !== $note ? $short . '…' : $note);
    }
    return $lines;
}

function who(array $row): string
{
    $name = ltrim((string) ($row['name'] ?? ''), "'");
    $org = ltrim((string) ($row['organisation'] ?? ''), "'");
    return $name . ($org !== '' ? " ($org)" : '');
}

/** The WhatsApp text for one message kind: new, changed, cancelled, or a REMINDERS key. */
function message_text(string $kind, array $row, array $entry): string
{
    if ($kind === 'new') {
        $head = '🆕 New demo booking: ' . who($row);
        $time = $entry['start'] === null || ($entry['set_by'] ?? '') !== 'visitor' ? [] : ['Their preferred time. Change it at ' . SITE_BOOKINGS_URL . ' if you agree a different one.'];
        return implode("\n", array_merge([$head, when_line($row, $entry)], booking_details($row), $time));
    }
    if ($kind === 'changed') {
        return implode("\n", array_merge(['🔁 Demo time changed: ' . who($row), when_line($row, $entry), 'Reminders will follow the new time.'], booking_details($row)));
    }
    if ($kind === 'cancelled') {
        return implode("\n", ['❌ Demo cancelled: ' . who($row), 'No more reminders for this one.']);
    }
    $label = REMINDERS[$kind][1];
    return implode("\n", array_merge(['📅 Demo ' . $label . ': ' . who($row), when_line($row, $entry)], booking_details($row)));
}

/**
 * What to send for this entry right now, in order. Returns [kind, ...].
 * Only the most urgent due reminder is sent; earlier due ones are skipped so you never get a burst.
 */
function due_messages(array &$entry, int $now): array
{
    $out = [];
    if (!isset($entry['sent']['new'])) {
        $out[] = 'new';
    }
    if ($entry['notify'] !== null) {
        $out[] = 'notify';
    }
    if ($entry['cancelled'] || $entry['start'] === null || $entry['start'] <= $now) {
        return $out;
    }
    $due = [];
    foreach (REMINDERS as $key => [$before]) {
        if (!isset($entry['sent'][$key]) && $entry['start'] - $before <= $now) {
            $due[] = $key;
        }
    }
    if ($due) {
        $last = array_pop($due); // the closest to the demo
        foreach ($due as $key) {
            $entry['sent'][$key] = 'skipped';
        }
        if ($out) {
            // An alert going out now already shows the time: no separate reminder.
            $entry['sent'][$last] = 'skipped';
        } else {
            $out[] = $last;
        }
    }
    return $out;
}
