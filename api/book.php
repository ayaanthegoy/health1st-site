<?php
// Book a demo: checks the form, saves it to data/bookings.csv and emails it to you (runs on Namecheap's PHP).
// The local Node server (server.mjs, handleBooking) mirrors these checks for testing.
declare(strict_types=1);

require __DIR__ . '/common.php';

const BOOKING_RATE_LIMIT = 5; // requests per visitor per hour

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');

guard_form_request();

$b = [
    'name' => clean_text($_POST['name'] ?? '', 120),
    'email' => clean_text($_POST['email'] ?? '', 200),
    'organisation' => clean_text($_POST['organisation'] ?? '', 160),
    'country' => clean_text($_POST['country'] ?? '', 80),
    'role' => clean_text($_POST['role'] ?? '', 60),
    'preferred_date' => clean_text($_POST['date'] ?? '', 10),
    'preferred_time' => clean_text($_POST['time'] ?? '', 5),
    'timezone' => clean_text($_POST['timezone'] ?? '', 64),
    'message' => clean_text($_POST['message'] ?? '', 2000, true),
];

if ($b['name'] === '' || $b['country'] === '') {
    reply(400, ['ok' => false, 'error' => 'Please fill in your name and country.']);
}
if (!filter_var($b['email'], FILTER_VALIDATE_EMAIL)) {
    reply(400, ['ok' => false, 'error' => 'Please enter a valid email address.']);
}
if (!in_array($b['role'], BOOKING_ROLES, true)) {
    reply(400, ['ok' => false, 'error' => 'Please choose your role.']);
}
if (!preg_match('~^[A-Za-z]+(?:[/_+-][A-Za-z0-9]+)*$~', $b['timezone'])) {
    reply(400, ['ok' => false, 'error' => 'Please choose your timezone.']);
}
$date = DateTimeImmutable::createFromFormat('!Y-m-d', $b['preferred_date'], new DateTimeZone('UTC'));
if (!$date || $date->format('Y-m-d') !== $b['preferred_date']) {
    reply(400, ['ok' => false, 'error' => 'Please choose a preferred date.']);
}
if (!preg_match('~^([01]\d|2[0-3]):[0-5]\d$~', $b['preferred_time'])) {
    reply(400, ['ok' => false, 'error' => 'Please choose a preferred time.']);
}
// "Tomorrow onwards" is judged in the visitor's own timezone (UTC if PHP doesn't know it).
try {
    $zone = new DateTimeZone($b['timezone']);
} catch (Exception $e) {
    $zone = new DateTimeZone('UTC');
}
$today = (new DateTimeImmutable('now', $zone))->format('Y-m-d');
$latest = (new DateTimeImmutable($today, new DateTimeZone('UTC')))->modify('+400 days');
if ($b['preferred_date'] <= $today || $date > $latest) {
    reply(400, ['ok' => false, 'error' => 'Please choose a date from tomorrow onwards, within the next year.']);
}

$ip = client_ip();
if (!rate_limit_ok('booking-limits', $ip, BOOKING_RATE_LIMIT, 3600)) {
    reply(429, ['ok' => false, 'error' => "You've sent several requests already. Please wait an hour, or email us."]);
}

/* ---------- Save ---------- */
$row = $b + ['submitted_at' => gmdate('Y-m-d\TH:i:s\Z'), 'ip' => $ip];
if (!append_csv('bookings.csv', BOOKING_COLUMNS, $row)) {
    reply(500, ['ok' => false, 'error' => 'Something went wrong saving your request.']);
}

/* ---------- Email (the booking is already saved, so a mail problem never loses it) ---------- */
$lines = [
    'New demo request from the Health1st website.',
    '',
    'Name:           ' . $b['name'],
    'Email:          ' . $b['email'],
    'Organisation:   ' . ($b['organisation'] !== '' ? $b['organisation'] : '-'),
    'Country:        ' . $b['country'],
    'Role:           ' . $b['role'],
    'Preferred date: ' . $date->format('l j F Y'),
    'Preferred time: ' . $b['preferred_time'] . ' (their time)',
    'Timezone:       ' . $b['timezone'],
    '',
    'What they would like to see:',
    $b['message'] !== '' ? $b['message'] : '-',
    '',
    'Reply to this email to answer them directly.',
    'All requests: /bookings on your website.',
];

send_notification(
    'Demo request: ' . $b['name'] . ($b['organisation'] !== '' ? ' (' . $b['organisation'] . ')' : ''),
    $lines,
    $b['email'],
    $b['name']
);

reply(200, ['ok' => true]);
