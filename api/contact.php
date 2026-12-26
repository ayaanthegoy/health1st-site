<?php
// Contact us: checks the form, saves it to data/enquiries.csv and emails it to you (runs on Namecheap's PHP).
// The local Node server (server.mjs, handleContact) mirrors these checks for testing.
declare(strict_types=1);

require __DIR__ . '/common.php';

const ENQUIRY_RATE_LIMIT = 5; // messages per visitor per hour

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');

guard_form_request();

$e = [
    'name' => clean_text($_POST['name'] ?? '', 120),
    'email' => clean_text($_POST['email'] ?? '', 200),
    'organisation' => clean_text($_POST['organisation'] ?? '', 160),
    'reason' => clean_text($_POST['reason'] ?? '', 60),
    'message' => clean_text($_POST['message'] ?? '', 4000, true),
];

if ($e['name'] === '') {
    reply(400, ['ok' => false, 'error' => 'Please fill in your name.']);
}
if (!filter_var($e['email'], FILTER_VALIDATE_EMAIL)) {
    reply(400, ['ok' => false, 'error' => 'Please enter a valid email address.']);
}
if (!in_array($e['reason'], ENQUIRY_REASONS, true)) {
    reply(400, ['ok' => false, 'error' => 'Please choose what your message is about.']);
}
if ($e['message'] === '') {
    reply(400, ['ok' => false, 'error' => 'Please write your message.']);
}

$ip = client_ip();
if (!rate_limit_ok('enquiry-limits', $ip, ENQUIRY_RATE_LIMIT, 3600)) {
    reply(429, ['ok' => false, 'error' => "You've sent several messages already. Please wait an hour, or email us."]);
}

/* ---------- Save ---------- */
$row = $e + ['submitted_at' => gmdate('Y-m-d\TH:i:s\Z'), 'ip' => $ip];
if (!append_csv('enquiries.csv', ENQUIRY_COLUMNS, $row)) {
    reply(500, ['ok' => false, 'error' => 'Something went wrong sending your message.']);
}

/* ---------- Email (the message is already saved, so a mail problem never loses it) ---------- */
$lines = [
    'New message from the Health1st website contact form.',
    '',
    'Name:         ' . $e['name'],
    'Email:        ' . $e['email'],
    'Organisation: ' . ($e['organisation'] !== '' ? $e['organisation'] : '-'),
    'About:        ' . $e['reason'],
    '',
    'Message:',
    $e['message'],
    '',
    'Reply to this email to answer them directly.',
];

send_notification('Website enquiry (' . $e['reason'] . '): ' . $e['name'], $lines, $e['email'], $e['name']);

reply(200, ['ok' => true]);
