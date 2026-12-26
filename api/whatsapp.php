<?php
// Sends booking alerts to you on Telegram and/or WhatsApp. Not a page: .htaccess blocks direct access.
// Settings in api/config.php (fill in either or both):
//   Telegram: telegram_bot_token (from @BotFather) and telegram_chat_id (your chat with the bot).
//   WhatsApp: whatsapp_phone and callmebot_key (from CallMeBot, https://www.callmebot.com).
// Problems go to data/whatsapp-errors.log.
declare(strict_types=1);

require_once __DIR__ . '/common.php';

function telegram_configured(): bool
{
    $c = booking_config();
    return trim((string) ($c['telegram_bot_token'] ?? '')) !== '' && trim((string) ($c['telegram_chat_id'] ?? '')) !== '';
}

function whatsapp_configured(): bool
{
    $c = booking_config();
    return trim((string) ($c['whatsapp_phone'] ?? '')) !== '' && trim((string) ($c['callmebot_key'] ?? '')) !== '';
}

/** True once at least one way of sending alerts is set up. */
function alerts_configured(): bool
{
    return telegram_configured() || whatsapp_configured();
}

/**
 * Sends $text on every configured channel. True if at least one delivered it
 * (so a failing channel never causes duplicates on a working one).
 */
function send_alert(string $text): bool
{
    $ok = false;
    if (telegram_configured()) {
        $ok = send_telegram($text) || $ok;
    }
    if (whatsapp_configured()) {
        $ok = send_whatsapp($text) || $ok;
    }
    return $ok;
}

/** [HTTP status, body, transport error] for a GET or a form POST. */
function http_request(string $url, ?array $post = null): array
{
    if (function_exists('curl_init')) {
        $ch = curl_init($url);
        $opts = [
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_TIMEOUT => 20,
            CURLOPT_CONNECTTIMEOUT => 10,
            CURLOPT_USERAGENT => 'Health1st-reminders/1.0',
        ];
        if ($post !== null) {
            $opts[CURLOPT_POST] = true;
            $opts[CURLOPT_POSTFIELDS] = http_build_query($post);
        }
        curl_setopt_array($ch, $opts);
        $body = curl_exec($ch);
        $status = (int) curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
        $err = curl_error($ch);
        curl_close($ch);
        return [$status, is_string($body) ? $body : '', $err];
    }
    $http = ['timeout' => 20, 'ignore_errors' => true, 'user_agent' => 'Health1st-reminders/1.0'];
    if ($post !== null) {
        $http += ['method' => 'POST', 'header' => 'Content-Type: application/x-www-form-urlencoded', 'content' => http_build_query($post)];
    }
    $body = @file_get_contents($url, false, stream_context_create(['http' => $http]));
    $status = 0;
    if (isset($http_response_header[0]) && preg_match('~\s(\d{3})\s~', $http_response_header[0], $m)) {
        $status = (int) $m[1];
    }
    return [$status, is_string($body) ? $body : '', $body === false ? 'request failed' : ''];
}

function send_telegram(string $text): bool
{
    $c = booking_config();
    $token = trim((string) ($c['telegram_bot_token'] ?? ''));
    [$status, $body, $err] = http_request(
        'https://api.telegram.org/bot' . $token . '/sendMessage',
        ['chat_id' => trim((string) $c['telegram_chat_id']), 'text' => $text, 'disable_web_page_preview' => 'true']
    );
    $data = json_decode($body, true);
    $ok = $status === 200 && is_array($data) && ($data['ok'] ?? false) === true;
    if (!$ok) {
        $detail = $err !== '' ? $err : (is_array($data) ? (string) ($data['description'] ?? '') : substr($body, 0, 200));
        log_line('whatsapp-errors.log', "Telegram not sent (HTTP $status): " . substr($detail, 0, 300));
    }
    return $ok;
}

function send_whatsapp(string $text): bool
{
    $c = booking_config();
    $phone = preg_replace('~[^\d+]~', '', (string) ($c['whatsapp_phone'] ?? ''));
    $url = 'https://api.callmebot.com/whatsapp.php?' . http_build_query(
        ['phone' => $phone, 'text' => $text, 'apikey' => trim((string) ($c['callmebot_key'] ?? ''))],
        '',
        '&',
        PHP_QUERY_RFC3986
    );
    [$status, $body, $err] = http_request($url);
    // CallMeBot answers 200 with a short HTML page: "Message queued..." on success, or an error/invalid-key notice.
    $plain = strip_tags($body);
    $ok = $status === 200 && (
        stripos($plain, 'queued') !== false
        || (stripos($plain, 'error') === false && stripos($plain, 'invalid') === false)
    );
    if (!$ok) {
        $detail = $err !== '' ? $err : trim((string) preg_replace('~\s+~', ' ', $plain));
        log_line('whatsapp-errors.log', "WhatsApp not sent (HTTP $status): " . substr($detail, 0, 300));
    }
    return $ok;
}
