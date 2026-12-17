# MyStack: cấu trúc thư mục

App quản lý Apache + PHP (nhiều bản) + MariaDB + dịch vụ tuỳ chỉnh, chạy portable trên Windows.
Gồm 67 file, 28 thư mục. Dấu ✔ là file đã có nội dung, các file còn lại đang để trống chờ viết.

## Mã nguồn app (nằm trong file .exe)

```
MyStack/
│
├─ main.js · preload.js                 cửa sổ app, tray, cầu nối giao diện ↔ lõi
├─ package.json ✔ · .gitignore ✔
├─ README.md · LICENSE · THIRD-PARTY-LICENSES.md
│
├─ core/                                 PHẦN LÕI (không phụ thuộc giao diện)
│  ├─ paths.js ✔      xác định thư mục, chạy được khi copy sang máy khác
│  ├─ settings.js ✔   cổng, đuôi domain, PHP mặc định, dịch vụ tự chạy
│  ├─ template.js ✔   thay {{biến}} trong file cấu hình mẫu
│  ├─ registry.js ✔   đọc danh sách dịch vụ từ các file JSON
│  ├─ installer.js ✔  tải / giải nén / nhập từ file ZIP
│  ├─ vhosts.js ✔     virtual host theo site + sửa file hosts
│  ├─ manager.js      bật/tắt dịch vụ, chờ cổng, ghi log
│  ├─ sites.js        cấu hình riêng từng site (PHP, HTTPS, thư mục gốc)
│  ├─ ssl.js          tạo chứng chỉ HTTPS cho *.test
│  ├─ database.js     tạo / backup / restore database
│  ├─ terminal.js     mở terminal với đúng PHP/Composer/Node của site
│  ├─ profile.js      xuất / nhập cấu hình để chia sẻ cho bạn bè
│  ├─ ports.js        tìm cổng trống, xem chương trình nào đang chiếm cổng
│  ├─ health.js       kiểm tra sức khoẻ (thiếu VC++, thiếu extension...)
│  └─ logger.js       ghi log, giữ đoạn cuối để hiện lên giao diện
│
├─ services/                             MANIFEST DỊCH VỤ CÓ SẴN (1 file JSON / 1 thứ)
│  ├─ apache.json · mod_fcgid.json       web server + cầu nối PHP
│  ├─ php82.json · php83.json · php84.json   mỗi bản PHP một file, cài cạnh nhau
│  ├─ mariadb.json · phpmyadmin.json
│  ├─ mailpit.json                       hộp thư giả để test gửi mail
│  └─ composer.json · nodejs.json        công cụ dòng lệnh portable
│
├─ templates/                            FILE CẤU HÌNH MẪU (app tự sinh lúc chạy)
│  ├─ httpd.conf.tpl · php.ini.tpl · my.ini.tpl
│  ├─ pma.config.tpl · www-index.php.tpl · terminal-env.cmd.tpl
│  └─ ssl/openssl.cnf.tpl
│
├─ ui/                                   GIAO DIỆN (HTML/CSS/JS thuần, chạy offline)
│  ├─ index.html · app.js · style.css
│  ├─ views/      services · sites · databases · tools · logs · settings
│  └─ components/ dialog · toast · led
│
├─ assets/        icon.ico · tray.png
├─ scripts/       dev-setup.bat · build-portable.bat · clean-runtime.bat
├─ docs/          adding-a-service · per-site-php · https-local · packaging-and-sharing
├─ examples/services.d/                  mẫu dịch vụ tự thêm: node-app · redis · laravel-queue
└─ test/          core · vhosts · installer (+ fixtures/fake-server.js)
```

## Dữ liệu của bạn (nằm cạnh file .exe, không đóng gói)

Nâng cấp app không làm mất các thư mục này. Copy cả thư mục cho bạn bè là chạy.

```
├─ bin/              chương trình tải về, mỗi thứ một thư mục, tạo khi cài
│                    (apache/ mod_fcgid/ php82/ php83/ php84/ mariadb/ mailpit/ composer/ nodejs/)
├─ data/
│  ├─ settings.json      cài đặt chung
│  ├─ sites.json         cấu hình từng site (PHP nào, có HTTPS không)
│  ├─ mariadb/db/        dữ liệu database
│  ├─ backups/           file backup .sql
│  ├─ ssl/               chứng chỉ HTTPS đã tạo
│  ├─ profiles/          file cấu hình xuất để chia sẻ
│  ├─ downloads/         file zip đã tải (xoá đi được)
│  └─ tmp/
├─ www/              source code web, mỗi thư mục con là một site
├─ runtime/          cấu hình app sinh ra, xoá đi sẽ tự tạo lại
├─ logs/             log từng dịch vụ
└─ services.d/       dịch vụ bạn tự thêm (ghi đè cùng id với bản có sẵn)
   └─ templates/     mẫu cấu hình riêng cho dịch vụ của bạn
```

## Quy ước chính

- **Mỗi thư mục con của `www/` là một site**, địa chỉ dạng `ten-thu-muc.test`. Nếu có `public/index.php` (Laravel...) thì Apache trỏ vào `public/`.
- **PHP chọn riêng cho từng site** qua mod_fcgid: mỗi bản PHP cài trong `bin/phpXX/` (dùng bản Non-Thread-Safe), mỗi site trỏ tới `php-cgi.exe` của bản mình chọn. Đổi PHP của site xong thì khởi động lại Apache.
- **Thêm dịch vụ mới** bằng cách thả một file JSON vào `services.d/`, không cần sửa code. Xem mẫu trong `examples/services.d/`.
- **Dữ liệu tách khỏi chương trình**: `bin/`, `data/`, `www/` luôn nằm ngoài file .exe.
