<?php
$dbOk = false;
$dbVersion = 'Chưa kết nối';
if (function_exists('mysqli_connect')) {
    try {
        $conn = @mysqli_connect('127.0.0.1', 'root', '', '', {{mysqlPort}});
        if ($conn) {
            $dbOk = true;
            $dbVersion = mysqli_get_server_info($conn) ?: 'Đã kết nối';
            mysqli_close($conn);
        }
    } catch (Throwable $e) {
        $dbVersion = 'Chưa kết nối';
    }
}
$docRoot = htmlspecialchars(__DIR__, ENT_QUOTES, 'UTF-8');
$phpVer = htmlspecialchars(PHP_VERSION, ENT_QUOTES, 'UTF-8');
$phpSapi = htmlspecialchars(PHP_SAPI, ENT_QUOTES, 'UTF-8');
$memLimit = htmlspecialchars((string) ini_get('memory_limit'), ENT_QUOTES, 'UTF-8');
$serverSoft = htmlspecialchars($_SERVER['SERVER_SOFTWARE'] ?? 'Apache', ENT_QUOTES, 'UTF-8');
$tld = '{{tld}}';

$checkExts = ['mysqli', 'pdo_mysql', 'mbstring', 'openssl', 'curl', 'gd', 'zip', 'intl', 'fileinfo'];
$projects = [];
foreach (scandir(__DIR__) ?: [] as $entry) {
    if ($entry === '.' || $entry === '..' || $entry[0] === '.') continue;
    $full = __DIR__ . DIRECTORY_SEPARATOR . $entry;
    if (!is_dir($full)) continue;
    $type = 'PHP';
    if (file_exists($full . DIRECTORY_SEPARATOR . 'artisan')) $type = 'Laravel';
    elseif (file_exists($full . DIRECTORY_SEPARATOR . 'wp-config.php') || file_exists($full . DIRECTORY_SEPARATOR . 'wp-load.php')) $type = 'WordPress';
    $projects[] = ['name' => $entry, 'type' => $type];
}
?><!doctype html>
<html class="doc" lang="vi">
<head class="doc__head">
  <meta class="doc__meta" charset="utf-8">
  <meta class="doc__meta" name="viewport" content="width=device-width, initial-scale=1">
  <title class="doc__title">MyStack · Localhost</title>
  <style class="doc__style">
    .doc {
      color-scheme: dark;
      background: #070a11;
    }
    .page {
      margin: 0;
      min-block-size: 100vh;
      padding: clamp(18px, 3.5vw, 40px);
      color: #f8fafc;
      font: clamp(13px, 1.15vw, 14px)/1.55 "Segoe UI", system-ui, -apple-system, sans-serif;
      background:
        radial-gradient(ellipse 68% 42% at 55% -12%, rgba(139, 119, 255, 0.22), transparent 65%),
        radial-gradient(ellipse 45% 32% at 95% 12%, rgba(56, 189, 248, 0.1), transparent 60%),
        radial-gradient(rgba(148, 163, 184, 0.06) 1px, transparent 1px) 0 0 / 22px 22px,
        #070a11;
      -webkit-font-smoothing: antialiased;
    }
    .shell {
      inline-size: 100%;
      max-inline-size: 66rem;
      margin-inline: auto;
      display: grid;
      gap: 18px;
    }
    .navbar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 12px;
      padding: 10px 16px;
      border-radius: 14px;
      border: 1px solid rgba(148, 163, 184, 0.14);
      background: rgba(15, 20, 31, 0.72);
      backdrop-filter: blur(14px);
    }
    .brand {
      display: flex;
      align-items: center;
      gap: 10px;
    }
    .brand__mark {
      display: grid;
      place-items: center;
      padding: 0.65em;
      border-radius: 10px;
      background: linear-gradient(135deg, #c4b5fd, #7c3aed);
      color: #0e0920;
      box-shadow: 0 6px 18px rgba(124, 58, 237, 0.35);
    }
    .brand__mark::before {
      content: "";
      inline-size: 0.7em;
      block-size: 0.7em;
      border: 2px solid currentColor;
      border-radius: 3px;
      transform: rotate(45deg);
      box-shadow: 3px 3px 0 -1px currentColor;
    }
    .brand__name {
      font-size: clamp(16px, 1.6vw, 19px);
      letter-spacing: -0.03em;
    }
    .nav-actions {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 8px;
    }
    .badge {
      display: inline-flex;
      align-items: center;
      gap: 7px;
      padding: 4px 11px;
      border-radius: 99px;
      background: rgba(16, 185, 129, 0.14);
      color: #34d399;
      font-size: clamp(11.5px, 1vw, 12.5px);
      font-weight: 600;
    }
    .badge__dot {
      inline-size: 0.5em;
      block-size: 0.5em;
      border-radius: 50%;
      background: #34d399;
      box-shadow: 0 0 8px #34d399;
    }
    .hero {
      padding: clamp(22px, 3vw, 34px);
      border-radius: 18px;
      border: 1px solid rgba(167, 151, 255, 0.28);
      background:
        radial-gradient(circle at 0% 0%, rgba(167, 151, 255, 0.14), transparent 55%),
        radial-gradient(circle at 100% 100%, rgba(52, 211, 153, 0.08), transparent 55%),
        rgba(20, 26, 40, 0.78);
      backdrop-filter: blur(16px);
      box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.07), 0 18px 42px rgba(0, 0, 0, 0.36);
      display: flex;
      align-items: center;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 18px;
    }
    .hero__content {
      display: grid;
      gap: 8px;
      max-inline-size: 38rem;
    }
    .hero__eyebrow {
      color: #c4b5fd;
      font-size: clamp(11px, 1vw, 12px);
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.08em;
    }
    .hero__title {
      margin: 0;
      font-size: clamp(24px, 3vw, 34px);
      line-height: 1.15;
      letter-spacing: -0.035em;
    }
    .hero__desc {
      margin: 0;
      color: #94a3b8;
      font-size: clamp(13px, 1.15vw, 14.5px);
    }
    .hero__actions {
      display: flex;
      flex-wrap: wrap;
      gap: 10px;
    }
    .btn {
      display: inline-flex;
      align-items: center;
      gap: 7px;
      padding: 9px 15px;
      border-radius: 9px;
      border: 1px solid rgba(148, 163, 184, 0.22);
      background: rgba(13, 18, 29, 0.9);
      color: #f8fafc;
      font-weight: 600;
      text-decoration: none;
      font-size: clamp(12.5px, 1.05vw, 13.5px);
      transition: border-color 0.15s ease, transform 0.15s ease;
    }
    .btn:hover {
      border-color: rgba(167, 151, 255, 0.55);
      transform: translateY(-1px);
    }
    .btn--primary {
      border-color: rgba(196, 181, 253, 0.35);
      background: linear-gradient(180deg, #b6a6ff, #8b74f9);
      color: #120b28;
      box-shadow: 0 4px 16px rgba(139, 116, 249, 0.28);
    }
    .btn--compact {
      padding: 5px 10px;
      font-size: clamp(11.5px, 1vw, 12.5px);
      border-radius: 7px;
    }
    .grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(14rem, 1fr));
      gap: 12px;
    }
    .card {
      padding: 16px 18px;
      border-radius: 15px;
      border: 1px solid rgba(148, 163, 184, 0.14);
      background: rgba(20, 26, 40, 0.78);
      box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.04);
      display: grid;
      gap: 4px;
    }
    .card__label {
      color: #94a3b8;
      font-size: clamp(11px, 1vw, 12px);
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.04em;
    }
    .card__value {
      font-size: clamp(16px, 1.5vw, 19px);
      font-weight: 700;
      word-break: break-word;
    }
    .card__sub {
      color: #94a3b8;
      font-size: clamp(11.5px, 1vw, 12.5px);
    }
    .card__value--ok {
      color: #34d399;
    }
    .card__value--warn {
      color: #fbbf24;
    }
    .panel {
      padding: 18px 20px;
      border-radius: 16px;
      border: 1px solid rgba(148, 163, 184, 0.14);
      background: rgba(15, 20, 31, 0.76);
      display: grid;
      gap: 14px;
    }
    .panel__head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 10px;
    }
    .panel__title {
      margin: 0;
      font-size: clamp(15px, 1.4vw, 17px);
    }
    .panel__count {
      padding: 2px 9px;
      border-radius: 99px;
      border: 1px solid rgba(148, 163, 184, 0.2);
      color: #cbd5e1;
      font-size: clamp(11px, 1vw, 12px);
      font-weight: 600;
    }
    .projects-grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(15.5rem, 1fr));
      gap: 12px;
    }
    .project-card {
      padding: 14px 16px;
      border-radius: 13px;
      border: 1px solid rgba(148, 163, 184, 0.14);
      background: rgba(20, 26, 40, 0.85);
      display: grid;
      gap: 10px;
      transition: border-color 0.15s ease, transform 0.15s ease;
    }
    .project-card:hover {
      border-color: rgba(167, 151, 255, 0.4);
      transform: translateY(-1px);
    }
    .project-card__top {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }
    .project-card__name {
      font-size: clamp(14.5px, 1.3vw, 16px);
      font-weight: 650;
    }
    .project-card__type {
      padding: 2px 8px;
      border-radius: 6px;
      background: rgba(167, 151, 255, 0.14);
      color: #c4b5fd;
      font-size: clamp(10.5px, 0.95vw, 11.5px);
      font-weight: 650;
    }
    .project-card__links {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
    }
    .ext-list {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
    }
    .ext-pill {
      padding: 4px 10px;
      border-radius: 8px;
      font-size: clamp(11.5px, 1vw, 12.5px);
      font-weight: 600;
      border: 1px solid rgba(16, 185, 129, 0.25);
      background: rgba(16, 185, 129, 0.1);
      color: #34d399;
    }
    .ext-pill--off {
      border-color: rgba(245, 158, 11, 0.25);
      background: rgba(245, 158, 11, 0.1);
      color: #fbbf24;
    }
    .empty-note {
      margin: 0;
      color: #94a3b8;
      font-size: clamp(12.5px, 1.05vw, 13.5px);
    }
    .code {
      padding: 1px 6px;
      border-radius: 5px;
      background: rgba(255, 255, 255, 0.06);
      font: 500 clamp(11.5px, 1vw, 12.5px)/1.4 "Cascadia Mono", Consolas, monospace;
    }
  </style>
</head>
<body class="page">
  <main class="shell">
    <header class="navbar">
      <div class="brand">
        <span class="brand__mark" aria-hidden="true"></span>
        <strong class="brand__name">MyStack</strong>
      </div>
      <div class="nav-actions">
        <span class="badge"><span class="badge__dot" aria-hidden="true"></span>Localhost Online</span>
      </div>
    </header>

    <section class="hero">
      <div class="hero__content">
        <span class="hero__eyebrow">Local Development Environment</span>
        <h1 class="hero__title">Môi trường web cục bộ đã sẵn sàng</h1>
        <p class="hero__desc">Máy chủ đang chạy trên <code class="code"><?php echo $serverSoft; ?></code>. Chọn nhanh công cụ quản trị hoặc mở dự án bên dưới.</p>
      </div>
      <div class="hero__actions">
        <a class="btn btn--primary" href="/phpmyadmin/">Mở phpMyAdmin ↗</a>
        <a class="btn" href="http://127.0.0.1:8025/" target="_blank" rel="noopener">Mở Mailpit ↗</a>
      </div>
    </section>

    <div class="grid">
      <article class="card">
        <span class="card__label">PHP Runtime</span>
        <strong class="card__value"><?php echo $phpVer; ?></strong>
        <span class="card__sub">SAPI: <?php echo $phpSapi; ?> · RAM <?php echo $memLimit; ?></span>
      </article>
      <article class="card">
        <span class="card__label">Database (:{{mysqlPort}})</span>
        <strong class="card__value <?php echo $dbOk ? 'card__value--ok' : 'card__value--warn'; ?>"><?php echo $dbOk ? 'Đã kết nối' : 'Chưa khởi động'; ?></strong>
        <span class="card__sub"><?php echo htmlspecialchars($dbVersion, ENT_QUOTES, 'UTF-8'); ?></span>
      </article>
      <article class="card">
        <span class="card__label">Document Root</span>
        <strong class="card__value"><?php echo $docRoot; ?></strong>
        <span class="card__sub">Domain mặc định: .<?php echo htmlspecialchars($tld, ENT_QUOTES, 'UTF-8'); ?></span>
      </article>
    </div>

    <section class="panel">
      <div class="panel__head">
        <h2 class="panel__title">Dự án trong www</h2>
        <span class="panel__count"><?php echo count($projects); ?> dự án</span>
      </div>
      <?php if ($projects): ?>
      <div class="projects-grid">
        <?php foreach ($projects as $p): $safe = htmlspecialchars($p['name'], ENT_QUOTES, 'UTF-8'); $urlSafe = rawurlencode($p['name']); ?>
        <article class="project-card">
          <div class="project-card__top">
            <strong class="project-card__name"><?php echo $safe; ?></strong>
            <span class="project-card__type"><?php echo htmlspecialchars($p['type'], ENT_QUOTES, 'UTF-8'); ?></span>
          </div>
          <div class="project-card__links">
            <a class="btn btn--primary btn--compact" href="http://<?php echo $safe . '.' . htmlspecialchars($tld, ENT_QUOTES, 'UTF-8'); ?>" target="_blank" rel="noopener"><?php echo $safe . '.' . htmlspecialchars($tld, ENT_QUOTES, 'UTF-8'); ?> ↗</a>
            <a class="btn btn--compact" href="/<?php echo $urlSafe; ?>/">/<?php echo $safe; ?>/</a>
          </div>
        </article>
        <?php endforeach; ?>
      </div>
      <?php else: ?>
      <p class="empty-note">Chưa có dự án nào trong <code class="code">www</code>. Bấm <strong class="card__label">+ Tạo site</strong> trong ứng dụng MyStack để tạo mới từ mẫu hoặc file <code class="code">.zip</code>.</p>
      <?php endif; ?>
    </section>

    <section class="panel">
      <div class="panel__head">
        <h2 class="panel__title">PHP Extensions</h2>
      </div>
      <div class="ext-list">
        <?php foreach ($checkExts as $ext): $loaded = extension_loaded($ext); ?>
        <span class="ext-pill <?php echo $loaded ? '' : 'ext-pill--off'; ?>"><?php echo $loaded ? '✓ ' : '✕ '; ?><?php echo htmlspecialchars($ext, ENT_QUOTES, 'UTF-8'); ?></span>
        <?php endforeach; ?>
      </div>
    </section>
  </main>
</body>
</html>
