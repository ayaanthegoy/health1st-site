<?php
// Shared helpers for book.php, contact.php and bookings.php. Not a page: .htaccess blocks direct access.
declare(strict_types=1);

use PHPMailer\PHPMailer\PHPMailer;

// New columns go at the END, so older rows still line up (read_csv_rows pads them).
const BOOKING_COLUMNS = ['submitted_at', 'name', 'email', 'organisation', 'country', 'role', 'preferred_date', 'timezone', 'message', 'ip', 'preferred_time'];
const BOOKING_ROLES = [
    'General practitioner', 'Specialist / physician', 'Nurse / allied health', 'Practice or clinic manager',
    'Health system leader', 'Diagnostic laboratory', 'Employer / workplace health', 'Researcher', 'Other',
];
const ENQUIRY_COLUMNS = ['submitted_at', 'name', 'email', 'organisation', 'reason', 'message', 'ip'];
const ENQUIRY_REASONS = ['Partnership or distribution', "I'm a patient", 'Press or media', 'Something else'];

// Blocks web access on both old and new Apache/LiteSpeed setups.
const DENY_ALL_HTACCESS = "<IfModule mod_authz_core.c>\n  Require all denied\n</IfModule>\n<IfModule !mod_authz_core.c>\n  Deny from all\n</IfModule>\n";

/** Settings from api/config.php (copy it from config.example.php). Empty if it doesn't exist yet. */
function booking_config(): array
{
    static $config = null;
    if ($config === null) {
        $file = __DIR__ . '/config.php';
        $config = is_file($file) ? (array) require $file : [];
    }
    return $config;
}

/** The private data folder, created on first use and closed to web visitors. */
function data_dir(): string
{
    $dir = dirname(__DIR__) . '/data';
    if (!is_dir($dir)) {
        @mkdir($dir, 0750, true);
    }
    if (!is_file($dir . '/.htaccess')) {
        @file_put_contents($dir . '/.htaccess', DENY_ALL_HTACCESS);
    }
    if (!is_file($dir . '/index.html')) {
        @file_put_contents($dir . '/index.html', '');
    }
    return $dir;
}

function client_ip(): string
{
    return (string) ($_SERVER['REMOTE_ADDR'] ?? 'unknown');
}

/**
 * Counts one hit for $key and returns false once it has had $limit hits within $windowSeconds.
 * Kept in data/<name>.json, locked so simultaneous requests can't both slip through.
 */
function rate_limit_ok(string $name, string $key, int $limit, int $windowSeconds): bool
{
    $fh = @fopen(data_dir() . "/$name.json", 'c+');
    if (!$fh) {
        return true; // can't track: don't block real visitors
    }
    flock($fh, LOCK_EX);
    $hits = json_decode((string) stream_get_contents($fh), true);
    $hits = is_array($hits) ? $hits : [];
    $now = time();
    foreach ($hits as $k => $times) {
        $hits[$k] = array_values(array_filter((array) $times, fn($t) => $now - (int) $t < $windowSeconds));
        if (!$hits[$k]) {
            unset($hits[$k]);
        }
    }
    $ok = count($hits[$key] ?? []) < $limit;
    if ($ok) {
        $hits[$key][] = $now;
    }
    ftruncate($fh, 0);
    rewind($fh);
    fwrite($fh, (string) json_encode($hits));
    fflush($fh);
    flock($fh, LOCK_UN);
    fclose($fh);
    return $ok;
}

function log_line(string $file, string $message): void
{
    @file_put_contents(data_dir() . "/$file", gmdate('c') . ' ' . $message . "\n", FILE_APPEND | LOCK_EX);
}

/** JSON form handlers: send the response and stop. */
function reply(int $status, array $data): void
{
    http_response_code($status);
    echo json_encode($data);
    exit;
}

/** Trimmed text with control characters removed; single-line fields also lose line breaks. */
function clean_text($value, int $max, bool $multiline = false): string
{
    $text = is_string($value) ? $value : '';
    if (!preg_match('//u', $text)) {
        $text = ''; // not valid UTF-8
    }
    $text = $multiline
        ? preg_replace('/[\x00-\x09\x0B-\x1F\x7F]/', '', str_replace(["\r\n", "\r"], "\n", $text))
        : preg_replace('/[\x00-\x1F\x7F]+/', ' ', $text);
    $text = trim((string) $text);
    return function_exists('mb_substr') ? mb_substr($text, 0, $max, 'UTF-8') : substr($text, 0, $max);
}

/** Cells that Excel would treat as a formula get a leading apostrophe. */
function csv_safe(string $cell): string
{
    return preg_match('/^[=+\-@\t\r]/', $cell) ? "'" . $cell : $cell;
}

/** Shared checks for the website's forms: POST only, from this site, and not an obvious bot. */
function guard_form_request(): void
{
    if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') {
        reply(405, ['ok' => false, 'error' => 'Method not allowed.']);
    }

    // Browsers send an Origin header on POST; only accept requests from this site itself.
    $origin = (string) ($_SERVER['HTTP_ORIGIN'] ?? '');
    if ($origin !== '') {
        $parts = parse_url($origin);
        $originHost = ($parts['host'] ?? '') . (isset($parts['port']) ? ':' . $parts['port'] : '');
        if (strcasecmp($originHost, (string) ($_SERVER['HTTP_HOST'] ?? '')) !== 0) {
            reply(403, ['ok' => false, 'error' => 'Please use the form on the website.']);
        }
    }

    // Bots: a filled hidden field or an instant submit gets a quiet "ok" and is not saved.
    $elapsed = $_POST['elapsed'] ?? '';
    if (!empty($_POST['_gotcha']) || !is_numeric($elapsed) || (float) $elapsed < 3000) {
        reply(200, ['ok' => true]);
    }
}

/**
 * Appends one row to data/<file>, writing the header first if the file is new. False if it can't be opened.
 * If the file has an older header that is a prefix of $columns (a column was added since), the header is upgraded.
 */
function append_csv(string $file, array $columns, array $row): bool
{
    $fh = @fopen(data_dir() . '/' . $file, 'c+');
    if (!$fh) {
        log_line('mail-errors.log', "Could not open data/$file for writing. Check the data folder permissions.");
        return false;
    }
    flock($fh, LOCK_EX);
    if (fstat($fh)['size'] === 0) {
        fputcsv($fh, $columns, ',', '"', '');
    } else {
        $header = fgetcsv($fh, 0, ',', '"', '');
        if (is_array($header) && $header !== $columns && $header === array_slice($columns, 0, count($header))) {
            rewind($fh);
            $all = (string) stream_get_contents($fh);
            $firstBreak = strpos($all, "\n");
            $rest = $firstBreak === false ? '' : substr($all, $firstBreak + 1);
            $out = fopen('php://temp', 'r+');
            fputcsv($out, $columns, ',', '"', '');
            rewind($out);
            $newHeader = (string) stream_get_contents($out);
            fclose($out);
            ftruncate($fh, 0);
            rewind($fh);
            fwrite($fh, $newHeader . $rest);
        }
        fseek($fh, 0, SEEK_END);
    }
    fputcsv($fh, array_map(fn($c) => csv_safe((string) ($row[$c] ?? '')), $columns), ',', '"', '');
    fflush($fh);
    flock($fh, LOCK_UN);
    fclose($fh);
    return true;
}

/**
 * Every row of data/<file> as [column => value], oldest first. Rows written before a column was added
 * get '' for it; a header older than $columns is read as $columns.
 */
function read_csv_rows(string $file, array $columns): array
{
    $rows = [];
    $path = data_dir() . '/' . $file;
    if (!is_file($path) || !($fh = fopen($path, 'r'))) {
        return $rows;
    }
    flock($fh, LOCK_SH);
    $header = fgetcsv($fh, 0, ',', '"', '');
    if (is_array($header) && $header === array_slice($columns, 0, count($header))) {
        $header = $columns;
    }
    if (is_array($header)) {
        while (($r = fgetcsv($fh, 0, ',', '"', '')) !== false) {
            if ($r === [null]) {
                continue; // blank line
            }
            if (count($r) < count($header)) {
                $r = array_pad($r, count($header), '');
            }
            if (count($r) === count($header)) {
                $rows[] = array_combine($header, $r);
            }
        }
    }
    flock($fh, LOCK_UN);
    fclose($fh);
    return $rows;
}

/** Emails a form submission to notify_to. Problems are logged, never shown to the visitor. */
function send_notification(string $subject, array $lines, string $replyEmail, string $replyName): void
{
    $config = booking_config();
    if (empty($config['smtp_host']) || empty($config['smtp_user']) || empty($config['smtp_pass']) || empty($config['notify_to'])) {
        log_line('mail-errors.log', 'Email not sent: fill in api/config.php (smtp_host, smtp_user, smtp_pass, notify_to).');
        return;
    }

    require_once __DIR__ . '/lib/PHPMailer/Exception.php';
    require_once __DIR__ . '/lib/PHPMailer/PHPMailer.php';
    require_once __DIR__ . '/lib/PHPMailer/SMTP.php';

    try {
        $mail = new PHPMailer(true);
        $mail->isSMTP();
        $mail->Host = (string) ($config['smtp_host'] ?? '');
        $mail->Port = (int) ($config['smtp_port'] ?? 465);
        $mail->SMTPSecure = $mail->Port === 465 ? PHPMailer::ENCRYPTION_SMTPS : PHPMailer::ENCRYPTION_STARTTLS;
        $mail->SMTPAuth = true;
        $mail->Username = (string) $config['smtp_user'];
        $mail->Password = (string) $config['smtp_pass'];
        $mail->Timeout = 20;
        $mail->CharSet = PHPMailer::CHARSET_UTF8;
        $mail->setFrom((string) $config['smtp_user'], (string) ($config['from_name'] ?? 'Health1st website'));
        $mail->addAddress((string) $config['notify_to']);
        $mail->addReplyTo($replyEmail, $replyName);
        $mail->Subject = $subject;
        $mail->Body = implode("\n", $lines);
        $mail->send();
    } catch (Throwable $e) {
        log_line('mail-errors.log', 'Email not sent: ' . (isset($mail) && $mail->ErrorInfo ? $mail->ErrorInfo : $e->getMessage()));
    }
}
