<?php
// Bookings list: every demo request, newest first. Password from api/config.php (admin_password).
// Signed in, you can also change a demo's time or cancel it; the WhatsApp reminders (reminders.php) follow.
declare(strict_types=1);

require __DIR__ . '/schedule.php';

header('X-Content-Type-Options: nosniff');
header('X-Frame-Options: DENY');
header('Referrer-Policy: no-referrer');
header('X-Robots-Tag: noindex, nofollow');
header('Cache-Control: no-store');

$https = ($_SERVER['HTTPS'] ?? '') !== '' && ($_SERVER['HTTPS'] ?? '') !== 'off';
session_name('h1_admin');
session_set_cookie_params(['lifetime' => 0, 'path' => '/', 'secure' => $https, 'httponly' => true, 'samesite' => 'Strict']);
session_start();

$config = booking_config();
$password = (string) ($config['admin_password'] ?? '');
$error = '';

function h(string $s): string
{
    return htmlspecialchars($s, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
}

if (isset($_GET['logout'])) {
    $_SESSION = [];
    session_destroy();
    header('Location: ' . strtok((string) $_SERVER['REQUEST_URI'], '?'));
    exit;
}

if (($_SERVER['REQUEST_METHOD'] ?? '') === 'POST' && isset($_POST['password'])) {
    if (strlen($password) < 8) {
        $error = 'Set admin_password (8+ characters) in api/config.php first.';
    } elseif (!rate_limit_ok('login-limits', client_ip(), 10, 900)) {
        $error = 'Too many attempts. Please wait 15 minutes.';
    } elseif (hash_equals($password, (string) $_POST['password'])) {
        session_regenerate_id(true);
        $_SESSION['admin'] = true;
        header('Location: ' . (string) $_SERVER['REQUEST_URI']);
        exit;
    } else {
        sleep(1);
        $error = 'Wrong password.';
    }
}

$loggedIn = !empty($_SESSION['admin']) && strlen($password) >= 8;
$csvFile = data_dir() . '/bookings.csv';

if ($loggedIn && isset($_GET['download'])) {
    header('Content-Type: text/csv; charset=utf-8');
    header('Content-Disposition: attachment; filename="health1st-bookings-' . gmdate('Y-m-d') . '.csv"');
    echo "\xEF\xBB\xBF"; // so Excel reads names with accents correctly
    if (is_file($csvFile)) {
        readfile($csvFile);
    }
    exit;
}

if (empty($_SESSION['csrf'])) {
    $_SESSION['csrf'] = bin2hex(random_bytes(16));
}
$ownerZone = owner_zone();

/* ---------- Change time / cancel (POST, then back to the list) ---------- */
if ($loggedIn && ($_SERVER['REQUEST_METHOD'] ?? '') === 'POST' && isset($_POST['action'])) {
    $flash = '';
    $byId = [];
    foreach (read_csv_rows('bookings.csv', BOOKING_COLUMNS) as $r) {
        $byId[booking_id($r)] = $r;
    }
    $id = (string) ($_POST['id'] ?? '');
    if (!hash_equals((string) $_SESSION['csrf'], (string) ($_POST['csrf'] ?? ''))) {
        $flash = 'Your session expired. Please try again.';
    } elseif (!isset($byId[$id])) {
        $flash = 'That booking was not found.';
    } else {
        $now = time();
        [$fh, $state] = schedule_open();
        $entry = $state[$id] ?? schedule_new_entry($byId[$id], $now);
        if ($_POST['action'] === 'cancel') {
            $entry = schedule_cancel($entry);
            $flash = 'Cancelled ' . who($byId[$id]) . '. A WhatsApp confirmation is on its way.';
        } elseif ($_POST['action'] === 'reschedule') {
            $when = DateTimeImmutable::createFromFormat('!Y-m-d\TH:i', (string) ($_POST['when'] ?? ''), $ownerZone);
            if (!$when) {
                $flash = 'Please pick a date and time.';
            } elseif ($when->getTimestamp() <= $now) {
                $flash = 'Please pick a time in the future.';
            } else {
                $entry = schedule_reschedule($entry, $when->getTimestamp(), $now);
                $flash = 'Moved ' . who($byId[$id]) . ' to ' . fmt_when($when->getTimestamp(), $ownerZone) . '. Reminders will follow the new time.';
            }
        }
        $state[$id] = $entry;
        schedule_save($fh, $state);
    }
    $_SESSION['flash'] = $flash;
    header('Location: ' . strtok((string) $_SERVER['REQUEST_URI'], '?'), true, 303);
    exit;
}
$flash = (string) ($_SESSION['flash'] ?? '');
unset($_SESSION['flash']);

$rows = [];
$schedule = [];
if ($loggedIn) {
    $rows = array_reverse(read_csv_rows('bookings.csv', BOOKING_COLUMNS));
    if (is_file(data_dir() . '/demo-reminders.json')) {
        [$fh, $schedule] = schedule_open();
        schedule_close($fh);
    }
}

/** Demo time (your time) and status for one row. */
function demo_status(array $row, array $schedule): array
{
    $entry = $schedule[booking_id($row)] ?? schedule_new_entry($row, time());
    if (!empty($entry['cancelled'])) {
        return [$entry, 'Cancelled'];
    }
    if ($entry['start'] === null) {
        return [$entry, 'No time set'];
    }
    if ($entry['start'] <= time()) {
        return [$entry, 'Done'];
    }
    $next = '';
    foreach (REMINDERS as $key => [$before, $label]) {
        if (!isset($entry['sent'][$key])) {
            $next = 'next reminder ' . fmt_when($entry['start'] - $before, owner_zone());
            break;
        }
    }
    $by = ($entry['set_by'] ?? '') === 'you' ? 'Confirmed by you' : 'Their request';
    return [$entry, $by . ($next !== '' ? " · $next" : '')];
}

$mailNote = '';
$mailLog = data_dir() . '/mail-errors.log';
if ($loggedIn && is_file($mailLog)) {
    $lines = file($mailLog, FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES) ?: [];
    $mailNote = (string) end($lines);
}
?><!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex, nofollow">
  <title>Bookings — Health1st</title>
  <style>
    :root { --bg: #05070D; --card: #0B1020; --line: rgba(255,255,255,.09); --text: #E8EEF7; --muted: #8A94A7; --cyan: #4FF3D2; --coral: #FF5C7A; }
    * { box-sizing: border-box; }
    body { margin: 0; background: var(--bg); color: var(--text); font: 15px/1.5 Inter, system-ui, -apple-system, "Segoe UI", sans-serif; }
    main { max-width: 1280px; margin: 0 auto; padding: 32px 16px 64px; }
    h1 { font-size: 1.6rem; margin: 0; letter-spacing: -.02em; }
    a { color: var(--cyan); }
    .top { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 20px; }
    .actions { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; }
    .btn { display: inline-block; padding: 9px 16px; border-radius: 999px; border: 1px solid var(--line); background: transparent; color: var(--text); font: inherit; text-decoration: none; cursor: pointer; }
    .btn-primary { background: var(--cyan); color: #04110E; border-color: var(--cyan); font-weight: 600; }
    input { padding: 10px 14px; border-radius: 12px; border: 1px solid var(--line); background: var(--card); color: var(--text); font: inherit; }
    input:focus { outline: 2px solid var(--cyan); outline-offset: 1px; }
    .card { background: var(--card); border: 1px solid var(--line); border-radius: 18px; }
    .login { max-width: 380px; margin: 12vh auto 0; padding: 28px; display: flex; flex-direction: column; gap: 14px; }
    .error { color: var(--coral); margin: 0; }
    .note { color: var(--muted); font-size: .85rem; margin: 0 0 16px; }
    .note.warn { color: #FFC56B; }
    .table-wrap { overflow-x: auto; }
    table { width: 100%; border-collapse: collapse; font-size: .9rem; }
    th, td { text-align: left; padding: 12px 14px; border-bottom: 1px solid var(--line); vertical-align: top; }
    th { color: var(--muted); font-weight: 500; white-space: nowrap; position: sticky; top: 0; background: var(--card); }
    td.msg { min-width: 240px; white-space: pre-wrap; color: #C4CCDA; }
    td.nowrap { white-space: nowrap; }
    .empty { padding: 40px; text-align: center; color: var(--muted); }
    .flash { color: var(--cyan); margin: 0 0 16px; }
    .demo-time { white-space: nowrap; font-weight: 600; }
    .status { display: block; color: var(--muted); font-size: .8rem; margin-top: 4px; white-space: normal; min-width: 160px; }
    .status.off { color: var(--coral); }
    .manage { display: flex; flex-direction: column; gap: 8px; min-width: 210px; }
    .manage form { display: flex; gap: 6px; flex-wrap: wrap; margin: 0; }
    .manage input[type=datetime-local] { padding: 6px 10px; border-radius: 10px; font-size: .85rem; color-scheme: dark; }
    .btn-sm { padding: 6px 12px; font-size: .82rem; }
    .btn-danger { color: var(--coral); border-color: rgba(255,92,122,.4); }
  </style>
</head>
<body>
<main>
<?php if (!$loggedIn): ?>
  <form method="post" class="card login">
    <h1>Bookings</h1>
    <label for="pw" class="note" style="margin:0">Password</label>
    <input id="pw" type="password" name="password" autocomplete="current-password" required autofocus>
    <button class="btn btn-primary" type="submit">Sign in</button>
    <?php if ($error): ?><p class="error"><?= h($error) ?></p><?php endif; ?>
  </form>
<?php else: ?>
  <div class="top">
    <h1>Demo requests <span class="note">(<?= count($rows) ?>)</span></h1>
    <div class="actions">
      <input type="search" id="filter" placeholder="Filter…" aria-label="Filter bookings">
      <a class="btn" href="?download=1">Download CSV</a>
      <a class="btn" href="?logout=1">Sign out</a>
    </div>
  </div>
  <?php if ($flash !== ''): ?>
    <p class="flash" role="status"><?= h($flash) ?></p>
  <?php endif; ?>
  <p class="note">Demo times are shown in your timezone (<?= h(str_replace('_', ' ', $ownerZone->getName())) ?>). Change a time after you agree it with the visitor, and the WhatsApp reminders follow it.</p>
  <?php if ($mailNote !== ''): ?>
    <p class="note warn">Last email problem: <?= h($mailNote) ?></p>
  <?php endif; ?>
  <div class="card table-wrap">
    <?php if (!$rows): ?>
      <p class="empty">No requests yet.</p>
    <?php else: ?>
    <table>
      <thead><tr><th>Demo (your time)</th><th>Change time</th><th>Name</th><th>Email</th><th>Organisation</th><th>Country</th><th>Role</th><th>They asked for</th><th>Message</th><th>Received (UTC)</th></tr></thead>
      <tbody id="rows">
      <?php foreach ($rows as $r): [$entry, $statusText] = demo_status($r, $schedule); $rid = booking_id($r); ?>
        <tr>
          <td>
            <span class="demo-time"><?= $entry['start'] === null ? '—' : h(fmt_when($entry['start'], $ownerZone)) ?></span>
            <span class="status<?= !empty($entry['cancelled']) ? ' off' : '' ?>"><?= h($statusText) ?></span>
          </td>
          <td>
            <div class="manage">
              <form method="post">
                <input type="hidden" name="csrf" value="<?= h($_SESSION['csrf']) ?>">
                <input type="hidden" name="id" value="<?= h($rid) ?>">
                <input type="hidden" name="action" value="reschedule">
                <input type="datetime-local" name="when" required aria-label="New demo time for <?= h($r['name'] ?? '') ?>"
                       value="<?= $entry['start'] === null ? '' : h((new DateTimeImmutable('@' . $entry['start']))->setTimezone($ownerZone)->format('Y-m-d\TH:i')) ?>">
                <button class="btn btn-sm" type="submit">Save time</button>
              </form>
              <?php if (empty($entry['cancelled'])): ?>
              <form method="post" onsubmit="return confirm('Cancel this demo? You will get no more reminders for it.');">
                <input type="hidden" name="csrf" value="<?= h($_SESSION['csrf']) ?>">
                <input type="hidden" name="id" value="<?= h($rid) ?>">
                <input type="hidden" name="action" value="cancel">
                <button class="btn btn-sm btn-danger" type="submit">Cancel demo</button>
              </form>
              <?php endif; ?>
            </div>
          </td>
          <td><?= h($r['name'] ?? '') ?></td>
          <td><a href="mailto:<?= h($r['email'] ?? '') ?>"><?= h($r['email'] ?? '') ?></a></td>
          <td><?= h($r['organisation'] ?? '') ?></td>
          <td><?= h($r['country'] ?? '') ?></td>
          <td><?= h($r['role'] ?? '') ?></td>
          <td class="nowrap"><?= h(trim(($r['preferred_date'] ?? '') . ' ' . ($r['preferred_time'] ?? ''))) ?><br><span class="note"><?= h(str_replace('_', ' ', $r['timezone'] ?? '')) ?></span></td>
          <td class="msg"><?= h($r['message'] ?? '') ?></td>
          <td class="nowrap"><?= h(str_replace(['T', 'Z'], [' ', ''], $r['submitted_at'] ?? '')) ?></td>
        </tr>
      <?php endforeach; ?>
      </tbody>
    </table>
    <?php endif; ?>
  </div>
  <script>
    document.getElementById('filter').addEventListener('input', function () {
      var q = this.value.trim().toLowerCase();
      document.querySelectorAll('#rows tr').forEach(function (tr) {
        tr.hidden = q !== '' && tr.textContent.toLowerCase().indexOf(q) === -1;
      });
    });
  </script>
<?php endif; ?>
</main>
</body>
</html>
