<?php
$downloadDir = __DIR__ . DIRECTORY_SEPARATOR . 'downloads';
$downloadFile = '';
$downloadSize = '';
if (is_dir($downloadDir)) {
    $files = glob($downloadDir . DIRECTORY_SEPARATOR . '*.exe') ?: [];
    if (!empty($files)) {
        rsort($files);
        $downloadFile = 'downloads/' . basename($files[0]);
        $bytes = @filesize($files[0]);
        if ($bytes) {
            $downloadSize = number_format($bytes / 1048576, 1) . ' MB';
        }
    }
}
$scheme = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off') ? 'https' : 'http';
$host = $_SERVER['HTTP_HOST'] ?? 'localhost';
$path = strtok($_SERVER['REQUEST_URI'] ?? '/', '?') ?: '/';
$canonicalUrl = $scheme . '://' . $host . $path;
$pageTitle = 'MyStack v0.4.1 — Môi trường Dev Web Local Portable cho Windows & Cổng Key VIP';
$pageDesc = 'Tải MyStack Portable cho Windows: tích hợp Apache, đa phiên bản PHP (8.2–8.4), MariaDB/MySQL, Virtual Host HTTPS, tạo nhanh dự án, đa ngôn ngữ DB và Deploy FTP lên host.';
?>
<!doctype html>
<html class="portal-doc" lang="vi">
<head class="portal-head">
  <meta class="portal-meta" charset="utf-8">
  <meta class="portal-meta" name="viewport" content="width=device-width, initial-scale=1">
  <title class="portal-title"><?php echo htmlspecialchars($pageTitle, ENT_QUOTES, 'UTF-8'); ?></title>
  <meta class="portal-meta" name="description" content="<?php echo htmlspecialchars($pageDesc, ENT_QUOTES, 'UTF-8'); ?>">
  <meta class="portal-meta" name="keywords" content="MyStack, local dev windows, apache php mysql portable, virtual host https, deploy ftp, phpmyadmin, nasani">
  <meta class="portal-meta" name="robots" content="index, follow">
  <link class="portal-link" rel="canonical" href="<?php echo htmlspecialchars($canonicalUrl, ENT_QUOTES, 'UTF-8'); ?>">
  <meta class="portal-meta" property="og:type" content="website">
  <meta class="portal-meta" property="og:locale" content="vi_VN">
  <meta class="portal-meta" property="og:site_name" content="MyStack">
  <meta class="portal-meta" property="og:title" content="<?php echo htmlspecialchars($pageTitle, ENT_QUOTES, 'UTF-8'); ?>">
  <meta class="portal-meta" property="og:description" content="<?php echo htmlspecialchars($pageDesc, ENT_QUOTES, 'UTF-8'); ?>">
  <meta class="portal-meta" property="og:url" content="<?php echo htmlspecialchars($canonicalUrl, ENT_QUOTES, 'UTF-8'); ?>">
  <meta class="portal-meta" name="twitter:card" content="summary_large_image">
  <meta class="portal-meta" name="twitter:title" content="<?php echo htmlspecialchars($pageTitle, ENT_QUOTES, 'UTF-8'); ?>">
  <meta class="portal-meta" name="twitter:description" content="<?php echo htmlspecialchars($pageDesc, ENT_QUOTES, 'UTF-8'); ?>">
  <link class="portal-link" rel="stylesheet" href="style.css">
  <link class="portal-link" rel="stylesheet" href="media.css">
  <script class="portal-schema" type="application/ld+json">
  {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "SoftwareApplication",
        "name": "MyStack",
        "operatingSystem": "Windows 10, Windows 11 (x64)",
        "applicationCategory": "DeveloperApplication",
        "softwareVersion": "0.4.1",
        "description": "Bộ công cụ phát triển web local portable trên Windows gồm Apache, PHP 8.2-8.4, MariaDB/MySQL, Virtual Host HTTPS, quản lý CSDL và Deploy FTP.",
        "offers": {
          "@type": "Offer",
          "price": "0",
          "priceCurrency": "VND"
        }
      },
      {
        "@type": "FAQPage",
        "mainEntity": [
          {
            "@type": "Question",
            "name": "MyStack Portable có cần cài đặt vào hệ thống Windows không?",
            "acceptedAnswer": {
              "@type": "Answer",
              "text": "Không. Bạn chỉ cần tải file .exe đặt vào thư mục bất kỳ và chạy trực tiếp, toàn bộ dữ liệu nằm gọn trong thư mục đó."
            }
          },
          {
            "@type": "Question",
            "name": "Không có Key VIP thì sử dụng được những tính năng nào?",
            "acceptedAnswer": {
              "@type": "Answer",
              "text": "Bạn dùng được toàn bộ tính năng local gồm Apache, đa phiên bản PHP, MariaDB/MySQL, Virtual Host HTTPS, Tạo nhanh dự án, Đa ngôn ngữ DB và Trợ lý AI. Key VIP chỉ mở khóa phân hệ Deploy FTP."
            }
          },
          {
            "@type": "Question",
            "name": "Làm sao để kích hoạt Key VIP trong MyStack?",
            "acceptedAnswer": {
              "@type": "Answer",
              "text": "Tạo Key VIP tại mục Lấy Key VIP trên trang này, sau đó mở MyStack, vào Cài đặt, dán key vào ô Key VIP và bấm Lưu cài đặt."
            }
          }
        ]
      }
    ]
  }
  </script>
</head>
<body class="portal-body">
  <header class="site-header">
    <div class="site-header__inner">
      <a class="brand-link" href="#top">
        <span class="brand-link__dot" aria-hidden="true"></span>
        <span class="brand-link__name">MyStack</span>
        <span class="brand-link__ver">v0.4.1</span>
      </a>
      <nav class="main-nav" aria-label="Điều hướng chính">
        <a class="main-nav__link" href="#download">Tải xuống</a>
        <a class="main-nav__link" href="#features">Tính năng</a>
        <a class="main-nav__link" href="#get-key">Lấy Key VIP</a>
        <a class="main-nav__link" href="#specs">Thông số</a>
        <a class="main-nav__link" href="#faq">FAQ</a>
      </nav>
      <a class="btn-primary btn-primary--sm" href="#download">Tải bản Portable</a>
    </div>
  </header>

  <main class="portal-main" id="top">
    <section class="hero-section" id="download" aria-labelledby="hero-title">
      <div class="hero-section__grid">
        <div class="hero-copy">
          <span class="eyebrow-tag">Windows 10 / 11 · Portable x64</span>
          <h1 class="hero-copy__title" id="hero-title">Môi trường dev web local gọn nhẹ, mở lên là chạy.</h1>
          <p class="hero-copy__desc">Tích hợp sẵn Apache, đa phiên bản PHP (8.2 – 8.4), MariaDB/MySQL, Virtual Host HTTPS và công cụ Deploy FTP trực tiếp lên host.</p>
          <div class="hero-actions">
            <?php if ($downloadFile !== '') : ?>
              <a class="btn-primary" href="<?php echo htmlspecialchars($downloadFile, ENT_QUOTES, 'UTF-8'); ?>" download>
                <span class="btn-primary__text">Tải MyStack Portable (.exe)</span>
                <?php if ($downloadSize !== '') : ?>
                  <span class="btn-primary__meta"><?php echo htmlspecialchars($downloadSize, ENT_QUOTES, 'UTF-8'); ?></span>
                <?php endif; ?>
              </a>
            <?php else : ?>
              <button class="btn-primary" type="button" id="missing-build-btn">
                <span class="btn-primary__text">Tải MyStack Portable (.exe)</span>
              </button>
            <?php endif; ?>
            <a class="btn-secondary" href="#get-key">Lấy Key VIP</a>
          </div>
          <p class="hero-note" id="download-hint" hidden>Chưa có file cài đặt trong thư mục downloads/ trên host.</p>
        </div>

        <div class="console-card" aria-label="Xem trước trạng thái hệ thống">
          <div class="console-card__bar">
            <span class="console-card__title">MyStack Runtime</span>
            <span class="console-card__pill">Online</span>
          </div>
          <div class="console-card__rows">
            <div class="console-row">
              <span class="console-row__name">Apache HTTPD</span>
              <span class="console-row__meta">:80 · :443 SSL</span>
              <span class="console-row__state console-row__state--ok">Running</span>
            </div>
            <div class="console-row">
              <span class="console-row__name">MariaDB / MySQL</span>
              <span class="console-row__meta">:3306 · utf8mb4</span>
              <span class="console-row__state console-row__state--ok">Running</span>
            </div>
            <div class="console-row">
              <span class="console-row__name">PHP FCGID</span>
              <span class="console-row__meta">8.2 · 8.3 · 8.4</span>
              <span class="console-row__state console-row__state--ok">Ready</span>
            </div>
            <div class="console-row">
              <span class="console-row__name">Deploy FTP</span>
              <span class="console-row__meta">FTP / FTPS · DB Sync</span>
              <span class="console-row__state console-row__state--vip">VIP Key</span>
            </div>
          </div>
        </div>
      </div>
    </section>

    <section class="features-section" id="features" aria-labelledby="features-title">
      <div class="section-head">
        <span class="eyebrow-tag">Kiến trúc &amp; Công cụ</span>
        <h2 class="section-head__title" id="features-title">Đầy đủ công cụ cho quy trình dev PHP từ local đến host</h2>
      </div>
      <div class="features-grid">
        <article class="feature-card">
          <h3 class="feature-card__title">Đa phiên bản PHP độc lập</h3>
          <p class="feature-card__desc">Chạy song song PHP 8.2, 8.3, 8.4 qua mod_fcgid. Mỗi website tự chọn phiên bản PHP và thư mục DocumentRoot riêng.</p>
        </article>
        <article class="feature-card">
          <h3 class="feature-card__title">Virtual Host &amp; HTTPS cục bộ</h3>
          <p class="feature-card__desc">Tự động nhận diện dự án trong www/, cấu hình tên miền ảo *.test, cấp chứng chỉ SSL tự ký và đồng bộ file hosts chỉ với 1 bấm.</p>
        </article>
        <article class="feature-card">
          <h3 class="feature-card__title">Tạo nhanh dự án (Scaffold)</h3>
          <p class="feature-card__desc">Clone dự án siêu tốc bằng robocopy /MT:64 + Junction vendor/node_modules, tự sinh RANDOMKEY, .env và nạp SQL mẫu.</p>
        </article>
        <article class="feature-card">
          <h3 class="feature-card__title">Quản lý Cơ sở dữ liệu</h3>
          <p class="feature-card__desc">Tạo, kiểm tra trùng tên DB, xóa an toàn, backup/restore .sql và mở nhanh phpMyAdmin ngay trên giao diện.</p>
        </article>
        <article class="feature-card">
          <h3 class="feature-card__title">Đa ngôn ngữ &amp; Dọn Cache</h3>
          <p class="feature-card__desc">Quét bảng CSDL để thêm cột ngôn ngữ hoặc nhân bản dòng, đồng bộ config/app.php và xóa nhanh thumbs/caches của từng site.</p>
        </article>
        <article class="feature-card">
          <h3 class="feature-card__title">Deploy FTP/FTPS (VIP)</h3>
          <p class="feature-card__desc">Duyệt host như FileZilla, quét nhiều domain, chỉ đẩy file vừa sửa, nén ZIP giải nén nhanh và tự động đồng bộ SQL lên host.</p>
        </article>
      </div>
    </section>

    <section class="key-section" id="get-key" aria-labelledby="key-title">
      <div class="key-card">
        <div class="key-card__info">
          <span class="eyebrow-tag">Kích hoạt tính năng</span>
          <h2 class="key-card__title" id="key-title">Lấy Key VIP dùng cho Deploy FTP</h2>
          <p class="key-card__desc">Các tính năng quản lý Apache, PHP, MariaDB, Sites và Đa ngôn ngữ hoạt động mặc định. Nhập Key VIP để mở khóa thêm phân hệ đẩy code &amp; đồng bộ DB lên host qua FTP.</p>
          <ul class="feature-list">
            <li class="feature-list__item">Đẩy code &amp; tự cấu hình .env theo host</li>
            <li class="feature-list__item">Duyệt thư mục, tạo file/folder trên host như FileZilla</li>
            <li class="feature-list__item">Chỉ đẩy các file vừa chỉnh sửa (Incremental Sync)</li>
            <li class="feature-list__item">Kiểm tra trùng DB &amp; tự động nạp SQL lên host</li>
          </ul>
        </div>

        <div class="key-card__box">
          <form class="key-form" id="key-form">
            <label class="key-field" for="key-label">
              <span class="key-field__label">Tên hoặc mã gợi nhớ (tùy chọn)</span>
              <input class="key-field__input" id="key-label" name="label" type="text" maxlength="24" placeholder="vd: TEAM01 hoặc tên của bạn">
            </label>
            <button class="btn-primary btn-primary--full" id="issue-key-btn" type="submit">Tạo Key VIP ngay</button>
          </form>

          <div class="key-result" id="key-result" hidden>
            <span class="key-result__label">Key VIP của bạn</span>
            <div class="key-result__box">
              <code class="key-result__code" id="issued-key-text"></code>
              <button class="btn-secondary btn-secondary--sm" id="copy-key-btn" type="button">Sao chép</button>
            </div>
            <p class="key-result__hint" id="copy-status">Mở MyStack → Cài đặt → dán vào ô Key VIP và bấm Lưu cài đặt.</p>
          </div>
          <p class="key-error" id="key-error" hidden></p>
        </div>
      </div>
    </section>

    <section class="specs-section" id="specs" aria-labelledby="specs-title">
      <div class="section-head">
        <span class="eyebrow-tag">Yêu cầu &amp; Thành phần</span>
        <h2 class="section-head__title" id="specs-title">Thông số kỹ thuật bản Portable</h2>
      </div>
      <div class="specs-grid">
        <div class="spec-item">
          <span class="spec-item__label">Hệ điều hành</span>
          <span class="spec-item__value">Windows 10 / Windows 11 (64-bit)</span>
        </div>
        <div class="spec-item">
          <span class="spec-item__label">Web Server &amp; PHP</span>
          <span class="spec-item__value">Apache 2.4 · mod_fcgid · PHP 8.2 / 8.3 / 8.4</span>
        </div>
        <div class="spec-item">
          <span class="spec-item__label">Cơ sở dữ liệu</span>
          <span class="spec-item__value">MariaDB / MySQL 8.4 · phpMyAdmin</span>
        </div>
        <div class="spec-item">
          <span class="spec-item__label">Công cụ đi kèm</span>
          <span class="spec-item__value">Mailpit · Composer · Node.js · Terminal theo PHP</span>
        </div>
        <div class="spec-item">
          <span class="spec-item__label">Thư viện nền bắt buộc</span>
          <span class="spec-item__value">Microsoft Visual C++ Redistributable x64</span>
        </div>
        <div class="spec-item">
          <span class="spec-item__label">Hình thức chạy</span>
          <span class="spec-item__value">Portable (.exe), tối ưu RAM &amp; thu nhỏ xuống Tray</span>
        </div>
      </div>
    </section>

    <section class="guide-section" id="guide" aria-labelledby="guide-title">
      <div class="section-head">
        <h2 class="section-head__title" id="guide-title">Bắt đầu trong 3 bước</h2>
      </div>
      <div class="steps-grid">
        <article class="step-card">
          <span class="step-card__num">01</span>
          <h3 class="step-card__title">Tải bản Portable</h3>
          <p class="step-card__desc">Tải file .exe và đặt vào thư mục bạn muốn dùng (ví dụ D:\MyStack). Không cần cài đặt vào hệ thống.</p>
        </article>
        <article class="step-card">
          <span class="step-card__num">02</span>
          <h3 class="step-card__title">Cài dịch vụ cần thiết</h3>
          <p class="step-card__desc">Mở tab Dịch vụ để tải Apache, PHP, MariaDB chỉ với một lần bấm và bật chạy ngay.</p>
        </article>
        <article class="step-card">
          <span class="step-card__num">03</span>
          <h3 class="step-card__title">Nhập Key VIP</h3>
          <p class="step-card__desc">Lấy Key VIP ở phía trên, dán vào mục Cài đặt trong MyStack để bật tính năng Deploy FTP.</p>
        </article>
      </div>
    </section>

    <section class="faq-section" id="faq" aria-labelledby="faq-title">
      <div class="section-head">
        <h2 class="section-head__title" id="faq-title">Câu hỏi thường gặp</h2>
      </div>
      <div class="faq-list">
        <details class="faq-item">
          <summary class="faq-item__q">Chạy bản Portable có làm rác Windows hay ghi đè cấu hình cũ không?</summary>
          <p class="faq-item__a">Không. Toàn bộ cấu hình, database, chứng chỉ SSL và mã nguồn nằm gọn trong thư mục chứa file .exe.</p>
        </details>
        <details class="faq-item">
          <summary class="faq-item__q">Không nhập Key VIP thì có bị khóa tính năng local không?</summary>
          <p class="faq-item__a">Không. Khi chưa có Key VIP, chỉ riêng tab Deploy FTP bị ẩn đi; toàn bộ tính năng dev local vẫn hoạt động đầy đủ.</p>
        </details>
        <details class="faq-item">
          <summary class="faq-item__q">Khi sửa code dưới local, app có tự động đẩy lên host không?</summary>
          <p class="faq-item__a">Không. Code trên host chỉ thay đổi khi bạn chủ động bấm Deploy ngay hoặc Đồng bộ DB. Tính năng Chỉ đẩy file đổi giúp lọc riêng các file bạn vừa sửa.</p>
        </details>
      </div>
    </section>
  </main>

  <footer class="site-footer">
    <div class="site-footer__inner">
      <span class="site-footer__brand">MyStack Local Dev Suite</span>
      <span class="site-footer__meta">Portable Windows Build · v0.4.1</span>
    </div>
  </footer>

  <script class="portal-script" src="app.js"></script>
</body>
</html>
