# MyStack: kế hoạch thực hiện dự án

Phiên bản tài liệu: 1.0 · Ngày lập: 14/12/2026 · Nền tảng mục tiêu: Windows 10/11 x64

---

## 1. Tóm tắt dự án

**MyStack** là một ứng dụng desktop tự xây dựng, thay thế XAMPP/Laragon cho nhu cầu cá nhân và chia sẻ cho bạn bè. Ứng dụng quản lý Apache, nhiều phiên bản PHP, MariaDB và các dịch vụ chạy nền khác trên localhost, với giao diện bật/tắt, tự tạo site theo thư mục, và cho phép thêm dịch vụ mới chỉ bằng một file JSON.

**Lý do làm riêng:** các công cụ miễn phí hiện có thiếu một số tính năng cần thiết, bản trả phí có giá cao. Mục tiêu là một công cụ đủ dùng cho công việc Laravel/PHP hằng ngày, có thể mở rộng sau này mà không phải viết lại.

**Ba nguyên tắc thiết kế**

1. **Dữ liệu tách khỏi chương trình.** `bin/`, `data/`, `www/` luôn nằm cạnh file `.exe`. Nâng cấp app không làm mất database. Copy cả thư mục sang máy khác là chạy.
2. **Mọi dịch vụ là dữ liệu, không phải code.** Apache, PHP, MariaDB, Mailpit... đều mô tả bằng manifest JSON. Thêm Redis hay một app Node chỉ cần thả file JSON vào `services.d/`.
3. **Không đóng gói sẵn binary của bên thứ ba.** App tải về hoặc nhập từ file ZIP ngay trên máy người dùng. App nhẹ và tránh vướng giấy phép khi chia sẻ.

---

## 2. Phạm vi

### 2.1. Trong phạm vi v1.0

| # | Tính năng | Ưu tiên |
|---|-----------|---------|
| 1 | Cài/gỡ thành phần (Apache, PHP, MariaDB...) bằng tải tự động, dán link, hoặc chọn file ZIP | Bắt buộc |
| 2 | Bật/tắt/khởi động lại từng dịch vụ, hiện trạng thái, log, kiểm tra cổng | Bắt buộc |
| 3 | Mỗi thư mục con của `www/` là một site `ten.test`, tự sinh virtual host | Bắt buộc |
| 4 | Nhiều phiên bản PHP cài song song, **chọn PHP riêng cho từng site** | Bắt buộc |
| 5 | Đồng bộ file `hosts` (xin quyền Admin một lần) | Bắt buộc |
| 6 | Tắt sạch mọi tiến trình khi đóng app, không để process mồ côi | Bắt buộc |
| 7 | phpMyAdmin và Mailpit tích hợp sẵn | Nên có |
| 8 | Composer, Node.js portable và nút mở terminal đúng môi trường của site | Nên có |
| 9 | Quản lý database: tạo, xoá, backup, restore cho MariaDB/MySQL | Nên có |
| 10 | HTTPS cho site (chứng chỉ cục bộ) | Nên có |
| 11 | Thêm dịch vụ tuỳ chỉnh qua `services.d/*.json` | Bắt buộc |
| 12 | Xuất/nhập cấu hình để chia sẻ cho bạn bè | Nên có |
| 13 | Kiểm tra sức khoẻ: thiếu Visual C++, cổng bị chiếm, thiếu extension | Nên có |
| 14 | Tray icon, tự chạy dịch vụ khi mở app | Nên có |
| 15 | Đóng gói thành file `.exe` portable | Bắt buộc |

### 2.2. Ngoài phạm vi v1.0 (để backlog)

Linux/macOS, cài app như Windows Service, tự cập nhật app, quản lý nhiều phiên bản MariaDB cùng lúc, SSL công khai (Let's Encrypt), tunnel ra internet, giao diện đa ngôn ngữ ngoài tiếng Việt, quản lý Redis/PostgreSQL có giao diện riêng (vẫn chạy được qua manifest tuỳ chỉnh).

### 2.3. Người dùng và kịch bản chính

- **Bạn (chủ dự án):** dev web Laravel/PHP, làm nhiều site cùng lúc, mỗi site cần một bản PHP khác nhau.
- **Bạn bè của bạn:** không rành kỹ thuật. Nhận file `.exe` (hoặc thư mục), nhập một file cấu hình, bấm "Cài" ở các thành phần còn thiếu và dùng được ngay.

**Kịch bản mẫu:** nhận source Laravel từ một bên khác → thả vào `www/duan1` → chọn PHP 8.2 cho site này → import file `.sql` qua giao diện database → mở `http://duan1.test:8080`.

---

## 3. Quyết định kiến trúc

### 3.1. Đã chốt

| Quyết định | Lý do |
|------------|-------|
| **Windows x64 duy nhất** ở v1 | Đây là môi trường thật của dự án, bỏ được toàn bộ nhánh đa nền tảng |
| **Electron** làm vỏ app | JS/HTML/CSS khớp với kỹ năng web hiện có, không cần học thêm ngôn ngữ. Đổi lại app nặng khoảng vài chục MB |
| **UI bằng HTML/CSS/JS thuần**, không framework | Không cần build step, chạy offline, ít phụ thuộc |
| **Apache + mod_fcgid + php-cgi** thay cho mod_php | mod_php chỉ nạp được một bản PHP mỗi lần chạy Apache. FastCGI cho phép mỗi site một bản PHP |
| **MariaDB** làm cơ sở dữ liệu | Nhẹ hơn MySQL, tương thích Laravel, có bản ZIP không cần installer |
| **Manifest JSON** mô tả mọi thành phần | Thêm dịch vụ không cần sửa code |
| **Bind 127.0.0.1** cho mọi dịch vụ | Không lộ ra mạng LAN, tránh popup Windows Firewall |
| **Cổng mặc định 8080 (web) và 3307 (DB)** | Tránh đụng IIS/Skype/MySQL có sẵn. Người dùng đổi được |
| **Không dùng driver MySQL của npm** | Dùng `mariadb.exe`/`mariadb-dump.exe` đi kèm, tránh module native khó đóng gói |
| **Chỉ cần PHP bản Non-Thread-Safe** | Cùng một file zip dùng được cho Apache (php-cgi) và dòng lệnh |

### 3.2. Cần bạn chốt trước khi bắt đầu Giai đoạn 3

| # | Câu hỏi | Gợi ý mặc định |
|---|---------|----------------|
| 1 | Tên app cuối cùng? | MyStack (đổi được, chỉ là chuỗi cấu hình) |
| 2 | Cổng web mặc định là 80 hay 8080? | 8080 cho an toàn, có thể đổi trong Cài đặt |
| 3 | Có cần HTTPS ngay v1 không? | Có, nhưng đặt ở Giai đoạn 7 để MVP ra sớm |
| 4 | Hỗ trợ sẵn những bản PHP nào? | 8.2, 8.3, 8.4. Thêm bản cũ như 7.4 bằng cách copy manifest |
| 5 | Muốn MariaDB hay MySQL? | MariaDB |
| 6 | Chia sẻ cho bạn bè bằng `.exe` portable hay thư mục giải nén? | Xem mục 13.2 |
| 7 | Giao diện chỉ tiếng Việt? | Có |

---

## 4. Kiến trúc tổng thể

### 4.1. Các tầng

```
┌──────────────────────────────────────────────────────────────┐
│ ui/  (renderer, HTML/CSS/JS thuần, sandbox)                   │
│   views: services · sites · databases · tools · logs · settings│
└───────────────▲──────────────────────────────────────────────┘
                │ window.api (preload.js, contextBridge)
                │ IPC: invoke  ⇄  { ok, data | error }
                │ Sự kiện đẩy xuống: status · log · progress
┌───────────────┴──────────────────────────────────────────────┐
│ main.js  (Electron main): cửa sổ, tray, đăng ký IPC, vòng đời │
└───────────────▲──────────────────────────────────────────────┘
                │ gọi trực tiếp (không phụ thuộc Electron)
┌───────────────┴──────────────────────────────────────────────┐
│ core/  (Node thuần, test được độc lập)                        │
│  paths · settings · registry · template · installer · manager │
│  sites · vhosts · ssl · database · terminal · profile          │
│  ports · health · logger                                      │
└───────────────▲──────────────────────────────────────────────┘
                │ spawn / fs / net
┌───────────────┴──────────────────────────────────────────────┐
│ bin/  Apache · mod_fcgid · phpXX · MariaDB · Mailpit · ...    │
└──────────────────────────────────────────────────────────────┘
```

**Quy tắc quan trọng:** thư mục `core/` không được `require('electron')`. Nhờ vậy toàn bộ logic chạy test được bằng Node thuần, kể cả trên máy không có giao diện.

### 4.2. Mô hình tiến trình khi chạy

```
MyStack.exe (Electron main)
 ├─ renderer (giao diện)
 ├─ mariadbd.exe            ← port 3307
 ├─ httpd.exe (cha + con)   ← port 8080, 8443
 │    └─ php-cgi.exe × N    ← do mod_fcgid tự bật/tắt, mỗi bản PHP một nhóm
 └─ mailpit.exe             ← web 8025, SMTP 1025
```

Mọi tiến trình con được app theo dõi PID. Khi tắt, app dùng lệnh dừng riêng của dịch vụ (ví dụ `mariadb-admin shutdown`) rồi mới `taskkill /T /F` làm phương án cuối.

### 4.3. Thư mục chạy thực tế

`root` được xác định theo thứ tự:

1. Biến môi trường `PORTABLE_EXECUTABLE_DIR` (file `.exe` portable do electron-builder tạo).
2. Thư mục chứa `.exe` khi đã đóng gói.
3. Thư mục dự án khi chạy `npm start`.

Cấu trúc đầy đủ xem file `MyStack-cau-truc-thu-muc.md` / `docs/STRUCTURE.md`.

---

## 5. Đặc tả dữ liệu

### 5.1. Manifest dịch vụ (`services/*.json`, `services.d/*.json`)

Manifest trong `services.d/` ghi đè manifest có sẵn cùng `id`. File lỗi JSON không làm sập app, chỉ hiện cảnh báo ở màn hình Cài đặt.

| Trường | Kiểu | Bắt buộc | Ý nghĩa |
|--------|------|----------|---------|
| `id` | string | có | Chữ, số, `-`, `_`. Cũng là tên thư mục trong `bin/` và `data/` |
| `name` | string | không | Tên hiển thị, mặc định bằng `id` |
| `type` | `service` \| `runtime` \| `webapp` | không | `service`: chạy nền. `runtime`: chỉ cài để dùng (PHP, Node, Composer). `webapp`: cài vào `www/` (phpMyAdmin). Mặc định `service` |
| `kind` | string | không | Nhóm của runtime. `"php"` để xuất hiện trong ô chọn PHP |
| `icon`, `desc`, `category`, `order` | | không | Hiển thị và sắp xếp |
| `exe` | string \| string[] | với `service`, `runtime` | File chạy, tương đối so với thư mục cài. Mảng nghĩa là danh sách ứng viên, lấy cái đầu tiên tồn tại (dùng khi tên file khác nhau giữa các bản) |
| `check` | string | không | File dùng để xác nhận đã cài (bắt buộc với `webapp`). Mặc định dùng `exe` |
| `system` | bool | không | `true` nghĩa là dùng lệnh có sẵn trong hệ thống, không cần cài |
| `command` | string | không | Chạy bằng shell thay cho `exe` + `args` (cho lệnh có pipe, tham số phức tạp) |
| `args` | string[] | không | Tham số, hỗ trợ `{{biến}}` |
| `cwd`, `env` | | không | Thư mục làm việc và biến môi trường |
| `port` | number \| string | không | Cổng để chờ khi khởi động và kiểm tra xung đột. Hỗ trợ `{{apachePort}}` |
| `open` | string | không | URL của nút "Mở" |
| `requires` | string[] | không | Thành phần phải có trước khi chạy. Giá trị `"php"` nghĩa là bản PHP mặc định |
| `templates` | `{from,to}[]` | không | File mẫu cần sinh vào `runtime/<id>/` trước khi chạy |
| `init` | `{exe,args}` | không | Lệnh chạy **một lần duy nhất** (đánh dấu bằng `data/<id>/.initialized`) |
| `stop` | `{exe,args}` | không | Lệnh dừng nhẹ nhàng. Thiếu thì dùng `taskkill` |
| `startTimeout`, `stopTimeout`, `settleMs` | number (ms) | không | Thời gian chờ mở cổng, chờ dừng, chờ dịch vụ không có cổng |
| `vhosts` | bool | không | `true` nghĩa là template này nhận biến `{{vhosts}}` (chỉ Apache) |
| `zipRoot` | string | không | Thư mục gốc bên trong file zip (ví dụ `Apache24`). Không khai thì tự nhận diện nếu zip chỉ có một thư mục |
| `installDir` | string | không | Cài vào chỗ khác `bin/<id>` (phpMyAdmin dùng `www/phpmyadmin`) |
| `download` | `{url, page, headers, note}` | không | `url` tải tự động, `page` là trang mở bằng trình duyệt khi không có link trực tiếp, `headers` ví dụ `Referer` |
| `postInstall` | `{templates, downloads}` | không | Sau khi giải nén: sinh file cấu hình (như `php.ini`) và tải file phụ (như `cacert.pem`) |

**Biến dùng trong template và tham số**

| Biến | Giá trị |
|------|---------|
| `{{root}}`, `{{www}}`, `{{logs}}` | Thư mục gốc, `www/`, `logs/` (luôn dùng dấu `/`) |
| `{{bin}}` | Thư mục cài của chính thành phần này |
| `{{data}}`, `{{runtime}}` | `data/<id>`, `runtime/<id>` |
| `{{php}}` | Thư mục bản PHP mặc định |
| `{{apachePort}}`, `{{mysqlPort}}`, `{{tld}}` | Lấy từ settings. Mọi khoá trong settings đều dùng được |
| `{{vhosts}}` | Khối virtual host đã sinh (chỉ khi `vhosts: true`) |
| `{{secret}}` | Chuỗi ngẫu nhiên 32 ký tự (cho `blowfish_secret` của phpMyAdmin) |

### 5.2. `data/settings.json`

```json
{
  "apachePort": 8080,
  "apacheSslPort": 8443,
  "mysqlPort": 3307,
  "tld": "test",
  "phpRuntime": "php84",
  "autostart": ["mariadb", "apache"],
  "closeToTray": true,
  "startMinimized": false
}
```

Hiện tại code đã có `apachePort`, `mysqlPort`, `tld`, `phpRuntime`, `autostart`. Các khoá còn lại thêm ở Giai đoạn 7 và 8.

### 5.3. `data/sites.json` (cấu hình riêng từng site)

Khoá là **tên thư mục** trong `www/`. Site không có trong file này dùng giá trị mặc định.

```json
{
  "maichocolate": { "php": "php83", "https": true },
  "demo":         { "php": "php84", "docroot": "web" }
}
```

| Trường | Ý nghĩa | Mặc định |
|--------|---------|----------|
| `php` | id của runtime `kind: "php"` | `settings.phpRuntime` |
| `https` | bật virtual host cổng SSL | `false` |
| `docroot` | thư mục gốc con (ví dụ `web`, `public_html`) | `public` nếu có `public/index.php`, ngược lại là gốc site |

### 5.4. File chia sẻ `*.mystack-profile.json`

```json
{
  "format": 1,
  "createdAt": "2026-12-14T09:00:00Z",
  "settings": { "tld": "test", "phpRuntime": "php84", "apachePort": 8080 },
  "sites": { "demo": { "php": "php83" } },
  "components": [
    { "id": "php83", "url": "https://..." },
    { "id": "mariadb", "url": "https://..." }
  ],
  "customServices": [ { "id": "queue", "...": "..." } ]
}
```

**Không chứa** binary, dữ liệu database hay nội dung `www/`. Khi nhập, app chỉ gợi ý tải các thành phần còn thiếu. Xem phần bảo mật (mục 12) về `customServices`.

---

## 6. Đặc tả các luồng nghiệp vụ

### 6.1. Cài một thành phần

1. Người dùng chọn một trong ba cách: *Tải tự động* (khi manifest có `download.url`), *Dán link*, *Chọn file ZIP*. Nếu manifest chỉ có `download.page` thì hiện nút *Mở trang tải*.
2. Tải về `data/downloads/`, theo dõi redirect (tối đa 8 lần), đẩy tiến độ lên giao diện.
3. Giải nén vào thư mục tạm `.extract-<id>-<timestamp>`.
4. Xác định thư mục gốc: dùng `zipRoot` nếu có, nếu không thì tự nhận diện khi zip chỉ có đúng một thư mục.
5. Xoá bản cũ trong `bin/<id>` (dữ liệu nằm ở `data/` nên không mất), di chuyển bản mới vào.
6. Kiểm tra `check`/`exe` tồn tại. Nếu không, xoá và báo "File ZIP không đúng loại cho X".
7. Chạy `postInstall`: sinh `php.ini` từ template, tải `cacert.pem`. Lỗi tải file phụ chỉ là cảnh báo, không làm hỏng việc cài.
8. Dọn thư mục tạm, cập nhật giao diện.

**Chặn cài đè khi dịch vụ đang chạy.** Phải dừng trước.

### 6.2. Khởi động một dịch vụ

1. Kiểm tra đã cài. Kiểm tra các thành phần trong `requires`.
2. Đặt trạng thái `starting`.
3. Tạo `data/<id>/` và `runtime/<id>/`, sinh các file `templates`.
4. Nếu có `init` và chưa có `.initialized`: chạy xong (tối đa 120 giây) rồi ghi file đánh dấu. Khởi tạo thất bại thì **không** ghi dấu để lần sau thử lại.
5. Nếu có `port`, kiểm tra cổng đang rảnh. Bị chiếm thì báo rõ cổng nào và gợi ý đổi cổng.
6. `spawn` với `windowsHide`, đưa thư mục PHP và thư mục của chính nó vào `PATH`. Ghi stdout/stderr vào `logs/<id>.log` và đẩy lên giao diện.
7. Chờ cổng mở (mặc định 30 giây, MariaDB 60 giây). Dịch vụ không có cổng thì chờ `settleMs` rồi kiểm tra tiến trình còn sống.
8. Thành công: `running`. Thất bại hoặc thoát sớm: `error` kèm vài dòng log cuối.

### 6.3. Dừng một dịch vụ

1. Đặt `stopping`, đánh dấu để handler `exit` hiểu đây là dừng chủ động.
2. Có `stop` thì chạy lệnh đó (ví dụ `mariadb-admin shutdown`) rồi chờ tối đa 15 giây.
3. Còn sống thì `taskkill /PID <pid> /T /F`.
4. Đặt `stopped`.

**Thứ tự khi "Dừng tất cả"/thoát app:** ngược với thứ tự khởi động (Apache trước, MariaDB sau).

### 6.4. Tạo site và chọn PHP riêng

1. Quét `www/`. Mỗi thư mục con (không bắt đầu bằng `.`) là một site. Tên được chuyển thành `slug` chữ thường, ký tự lạ thành `-`.
2. Tính `docroot` theo mục 5.3.
3. Với mỗi site, đọc `sites.json` để biết bản PHP, tra `bin/<phpId>` để lấy đường dẫn.
4. Sinh khối virtual host. Cấu hình PHP cho site gồm:
   - `FcgidInitialEnv PHPRC "<thư mục php>"` để dùng đúng `php.ini` của bản đó.
   - `Options +ExecCGI`, `AddHandler fcgid-script .php`.
   - `FcgidWrapper "<thư mục php>/php-cgi.exe" .php`.
5. Virtual host đầu tiên luôn là `localhost` trỏ vào `www/` để làm site mặc định.
6. Đổi PHP của site xong, giao diện hiện nút **Khởi động lại Apache**. Apache không tự nạp lại vì chạy ở chế độ console.

**Cấu hình Apache chung bắt buộc phải có** (dễ quên, gây lỗi khó hiểu):

- `LoadModule fcgid_module "{{root}}/bin/mod_fcgid/mod_fcgid.so"`.
- `FcgidMaxRequestLen` đặt lớn (ví dụ 1 GB). Mặc định rất nhỏ nên upload file sẽ lỗi.
- `FcgidIOTimeout`, `FcgidBusyTimeout`, `FcgidConnectTimeout` đặt khoảng 300 giây để request nặng không bị cắt.
- `FcgidPassHeader Authorization` để API Laravel nhận được header xác thực.
- `PHP_FCGI_MAX_REQUESTS` và `FcgidMaxRequestsPerProcess` đặt hợp lý theo tài liệu mod_fcgid.
- Các module: `rewrite`, `headers`, `deflate`, `expires`, `dir`, `mime`, `alias`, `env`, `authz_core`, `authz_host`, `log_config`, `setenvif`.
- `EnableSendfile Off`, `EnableMMAP Off`, `AcceptFilter http none` (tránh lỗi trên ổ mạng/VM).

### 6.5. Đồng bộ file hosts

1. Ghi block giữa hai dấu `# >>> MyStack` và `# <<< MyStack` vào file tạm.
2. Chạy PowerShell nâng quyền (`Start-Process -Verb RunAs`). Windows hiện hộp thoại UAC.
3. Script xoá block cũ (nếu có), ghi block mới ở cuối file hosts. Các dòng ngoài block được giữ nguyên.
4. Chỉ cần làm lại khi **thêm/xoá/đổi tên thư mục site**. Đổi PHP hay HTTPS không cần.

### 6.6. HTTPS cho site (Giai đoạn 7)

1. Lần đầu: tạo **CA cục bộ** (khoá + chứng chỉ gốc) lưu ở `data/ssl/ca/`.
2. Nhập CA vào kho chứng chỉ **của người dùng hiện tại** (`certutil -addstore -user Root`). Windows hiện hộp thoại xác nhận một lần. Cách này không cần quyền Admin.
3. Với mỗi site bật HTTPS, ký một chứng chỉ riêng có `subjectAltName` đúng tên host, lưu ở `data/ssl/sites/<tên>/`.
4. Sinh thêm virtual host cổng `apacheSslPort` kèm `SSLEngine on` và đường dẫn chứng chỉ.
5. Công cụ tạo chứng chỉ: dùng `openssl.exe` đi kèm bản Apache Lounge với template `templates/ssl/openssl.cnf.tpl`. Đã xác minh binary trên máy hiện tại; nếu thiếu thì báo cài bản Apache có OpenSSL, không thêm dependency npm.
6. Firefox dùng kho chứng chỉ riêng: ghi chú trong tài liệu cách nhập CA thủ công.

### 6.7. Quản lý database (Giai đoạn 6)

| Thao tác | Cách thực hiện |
|----------|----------------|
| Liệt kê DB | `mariadb.exe -e "SHOW DATABASES"` rồi đọc kết quả |
| Tạo DB | `CREATE DATABASE <tên> CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci` |
| Xoá DB | Có hộp xác nhận, bắt buộc gõ lại tên DB |
| Backup | `mariadb-dump.exe` ra `data/backups/<db>-<yyyyMMdd-HHmmss>.sql` |
| Restore | Đọc file `.sql` truyền qua stdin vào `mariadb.exe`, hiện tiến độ theo số byte đã đọc |
| Import file lớn | Cùng cơ chế restore, không đi qua phpMyAdmin nên không vướng giới hạn upload |

**Lưu ý bảo mật:** tên database và tên file được kiểm tra chặt (chỉ chữ, số, `_`, `-`) trước khi đưa vào lệnh, không ghép chuỗi tự do vào dòng lệnh.

### 6.8. Mở terminal đúng môi trường (Giai đoạn 5)

1. Sinh file `.cmd` tạm từ `terminal-env.cmd.tpl`, đặt `PATH` gồm: PHP của site, Composer, Node.js, `bin` của MariaDB.
2. Mở `cmd.exe /k` với thư mục làm việc là thư mục site.
3. Kết quả: `php -v` đúng bản của site, `composer`, `php artisan`, `npm` đều chạy được mà không phải cài toàn cục.

### 6.9. Xuất / nhập cấu hình (Giai đoạn 8)

- **Xuất:** gom settings, sites, danh sách thành phần đã cài (kèm link tải), manifest tuỳ chỉnh vào một file.
- **Nhập:** đọc file, hiện bảng xem trước ("sẽ đặt cổng 8080, thêm 3 site, cần cài 4 thành phần") và hỏi xác nhận. Phần manifest tuỳ chỉnh hiện **nguyên văn các lệnh sẽ được phép chạy** để người dùng duyệt (xem mục 12).

### 6.10. Vòng đời app

- **Mở app:** nạp settings → nạp registry → kiểm tra sức khoẻ → tự chạy các dịch vụ trong `autostart` theo `order`.
- **Đóng cửa sổ:** thu nhỏ xuống tray nếu bật `closeToTray`.
- **Thoát từ tray:** chặn thoát, dừng tất cả dịch vụ, rồi mới thoát hẳn.
- **App bị kill đột ngột:** lần mở sau, phát hiện cổng đang bị tiến trình cũ chiếm và đề nghị dọn (xem `ports.js`).

---

## 7. Máy trạng thái của dịch vụ

```
missing ──(cài xong)──► stopped ──(start)──► starting ──(mở cổng)──► running
   ▲                       ▲                     │                      │
   │                       │                  (lỗi/thoát sớm)        (stop)
   └──(gỡ)─────────────────┤                     ▼                      ▼
                           │                  error ◄──(thoát bất ngờ)─┤
                           │                                          ▼
                           └─────────────────────────────────────── stopping
```

| Trạng thái | Giao diện |
|------------|-----------|
| `missing` | Đèn xám, hiện các nút cài |
| `stopped` | Đèn tắt, nút Khởi động |
| `starting` / `stopping` | Đèn nhấp nháy, vô hiệu hoá nút |
| `running` | Đèn xanh, hiện PID và cổng, nút Dừng/Khởi động lại/Mở |
| `error` | Đèn đỏ, hiện thông điệp lỗi và vài dòng log cuối |

---

## 8. Giao diện IPC

Mọi kênh dùng `ipcRenderer.invoke` và trả về `{ ok: true, data }` hoặc `{ ok: false, error }`, tránh việc Electron chèn tiền tố lạ vào thông báo lỗi.

| Kênh | Tham số | Trả về | Ghi chú |
|------|---------|--------|---------|
| `state` | | services, settings, sites, errors | Toàn bộ trạng thái cho màn hình |
| `start` / `stop` / `restart` | `{id}` | | |
| `startAll` / `stopAll` | | | Theo thứ tự `order` / ngược lại |
| `install` | `{id, url?, zip?}` | `{warnings}` | Đẩy sự kiện `progress` |
| `pickZip` | | đường dẫn hoặc null | Hộp thoại chọn file |
| `uninstall` | `{id}` | | Chỉ xoá `bin/<id>`, giữ nguyên `data/` |
| `settings:set` | `{...}` | settings mới | Kiểm tra: cổng 1024–65535, `tld` chữ thường |
| `sites:set` | `{name, php?, https?, docroot?}` | | Gợi ý khởi động lại Apache |
| `hosts:sync` | | | Mở UAC |
| `db:list` / `db:create` / `db:drop` / `db:backup` / `db:restore` | | | Giai đoạn 6 |
| `terminal:open` | `{site}` | | |
| `ssl:trust` | | Đường dẫn CA công khai | Nhập CA vào kho người dùng; bật HTTPS qua `sites:set` |
| `profile:export` / `profile:import` | | | Giai đoạn 8 |
| `health` | | danh sách vấn đề | |
| `open:url` | `{url}` | | Chỉ chấp nhận `http`/`https` |
| `open:path` | `{key}` | | Chỉ nhận khoá trong danh sách trắng (`www`, `bin`, `logs`, `root`, `services.d`) |
| `tail` | `{id}` | 20 KB log cuối | |
| `registry:reload` | | | Sau khi thêm manifest mới |

**Sự kiện đẩy xuống giao diện:** `evt:status` (đổi trạng thái), `evt:log` (dòng log mới), `evt:progress` (tiến độ tải/giải nén).

---

## 9. Thiết kế giao diện

**Hướng thẩm mỹ:** bảng điều khiển công cụ nhà phát triển, sáng, gọn. Sidebar tối làm điểm tựa, vùng làm việc nền sáng. Dịch vụ hiển thị **dạng hàng** (không phải lưới thẻ) với đèn trạng thái và số cổng bằng font monospace làm điểm nhấn chính. Dùng font hệ thống (`Segoe UI Variable`, `Cascadia Mono`), không tải font ngoài để chạy được offline.

### 9.1. Các màn hình

| Màn hình | Nội dung | Thao tác chính |
|----------|----------|----------------|
| **Dịch vụ** | Mỗi hàng: đèn, tên, mô tả, cổng, PID. Nhóm theo `category` | Khởi động/dừng/khởi động lại, Mở, Cài/Gỡ, tick "Tự chạy", nút Chạy tất cả/Dừng tất cả |
| **Sites** | Bảng: tên, địa chỉ, loại (Laravel/WordPress/PHP), thư mục gốc, **ô chọn PHP**, ô HTTPS | Đổi PHP, bật HTTPS, mở site, mở thư mục, mở terminal, **Đồng bộ hosts**, Khởi động lại Apache |
| **Cơ sở dữ liệu** | Danh sách DB, dung lượng, danh sách backup | Tạo, xoá, backup, restore, mở phpMyAdmin |
| **Công cụ** | Composer, Node.js, phpMyAdmin, Mailpit: trạng thái cài | Cài/gỡ, mở terminal |
| **Log** | Chọn dịch vụ, xem log trực tiếp, tự cuộn | Xoá log, mở file log |
| **Cài đặt** | Cổng, đuôi domain, PHP mặc định, đóng xuống tray, lỗi manifest, kiểm tra sức khoẻ | Xuất/nhập cấu hình, mở thư mục gốc |

### 9.2. Nguyên tắc nội dung

- Nút nói đúng việc sẽ xảy ra: "Khởi động", "Dừng", "Đồng bộ hosts", không dùng "OK/Submit".
- Thông báo lỗi nêu **chuyện gì đã sai và cách sửa**: "Cổng 8080 đang bị chương trình khác chiếm. Đổi cổng trong Cài đặt hoặc tắt chương trình đó". Không xin lỗi chung chung.
- Trạng thái rỗng là lời mời hành động: "Chưa có site nào. Thả một thư mục vào `www/` để tạo site đầu tiên", kèm nút mở thư mục.
- Hành động phá huỷ (xoá DB, gỡ thành phần) luôn có hộp xác nhận. Xoá DB buộc gõ lại tên.
- Hỗ trợ bàn phím và hiển thị rõ khi focus. Tôn trọng `prefers-reduced-motion`.

### 9.3. Tray

Menu: Mở MyStack · Chạy tất cả · Dừng tất cả · Thoát. Biểu tượng đổi màu theo tình trạng chung (có dịch vụ chạy / không).

---

## 10. Kế hoạch theo giai đoạn

**Quy ước ước lượng:** số giờ là công làm việc tập trung của một người, tính cả viết test và sửa lỗi cơ bản, **không** tính thời gian chờ tải file hay thử nghiệm chéo trên nhiều máy. Giai đoạn 2 và 7 có độ bất định cao nhất vì phụ thuộc hành vi thực tế của phần mềm bên thứ ba trên Windows.

### Giai đoạn 0: Khung dự án (đã xong)

**Kết quả:** cấu trúc thư mục 67 file, các module nền.

- [x] `package.json`, `.gitignore`
- [x] `core/paths.js`, `settings.js`, `template.js`, `registry.js`
- [x] `core/installer.js` (tải, giải nén, nhập ZIP, postInstall)
- [x] `core/vhosts.js` (quét site, sinh vhost có PHP riêng, đồng bộ hosts)
- [x] Cấu trúc thư mục đầy đủ và tài liệu cấu trúc

**Việc cần chỉnh lại các module đã viết** (làm ở Giai đoạn 1):

- `registry.js`: thêm `listByKind('php')`, chuẩn hoá `requires: ["php"]`.
- `vhosts.js`: nhận cấu hình từ `sites.js` thay vì tự suy ra, hỗ trợ `docroot` tuỳ chỉnh và khối HTTPS.
- `installer.js`: thêm kiểm tra dung lượng đĩa trước khi tải, tuỳ chọn kiểm tra SHA-256 khi manifest khai báo.
- `settings.js`: kiểm tra giá trị (cổng, `tld`) ngay tại đây thay vì chỉ ở IPC.

### Giai đoạn 1: Lõi vận hành (≈ 8–12 giờ)

**Mục tiêu:** chạy được một dịch vụ bất kỳ từ manifest, kiểm chứng bằng test tự động.

| Việc | File | Ghi chú |
|------|------|---------|
| Quản lý vòng đời tiến trình, máy trạng thái, `init`, `stop`, `taskkill` | `core/manager.js` | Phần phức tạp nhất của lõi |
| Kiểm tra cổng, tìm tiến trình chiếm cổng | `core/ports.js` | Đọc `netstat -ano` và `tasklist` |
| Ghi log, giữ đoạn cuối trong bộ nhớ | `core/logger.js` | Giới hạn kích thước, xoay vòng file log |
| Đọc/ghi cấu hình site | `core/sites.js` | Hợp nhất `scanSites` + `sites.json` |
| Cập nhật `registry`, `vhosts`, `installer`, `settings` | như trên | Theo danh sách chỉnh lại ở Giai đoạn 0 |
| Test tự động | `test/core.test.js`, `vhosts.test.js`, `installer.test.js`, `fixtures/fake-server.js` | Xem mục 11 |

**Nghiệm thu:**
- Test chạy xanh bằng `npm test`.
- Một dịch vụ giả (HTTP server nhỏ) khởi động, mở cổng, dừng sạch, không để lại tiến trình.
- Khởi động trên cổng đang bị chiếm báo lỗi đúng, không treo.
- Cài một file ZIP giả có thư mục gốc lồng nhau thành công. Cài ZIP sai loại báo lỗi và dọn sạch.

### Giai đoạn 2: Manifest, template và chạy thử thật (≈ 8–14 giờ)

**Mục tiêu:** Apache + PHP + MariaDB chạy thật trên Windows qua manifest. Đây là giai đoạn kiểm chứng giả định kỹ thuật, nên làm **trước khi** đầu tư vào giao diện.

| Việc | File |
|------|------|
| Manifest Apache, mod_fcgid | `services/apache.json`, `mod_fcgid.json` |
| Manifest PHP 8.2/8.3/8.4 (`kind: php`, `postInstall` sinh `php.ini` và tải `cacert.pem`) | `services/php82.json`, `php83.json`, `php84.json` |
| Manifest MariaDB (`init`, `stop`, ứng viên `exe` nhiều tên) | `services/mariadb.json` |
| Template cấu hình | `templates/httpd.conf.tpl`, `php.ini.tpl`, `my.ini.tpl` |
| Trang chào mặc định (hiện bản PHP, trạng thái kết nối DB, danh sách site) | `templates/www-index.php.tpl` |
| Script kiểm tra nhanh bằng dòng lệnh (không cần giao diện) | `scripts/dev-setup.bat` |

**Việc cần xác minh trên máy Windows thật:**
1. Tên chính xác của các file chạy trong gói MariaDB bản đang dùng (`mariadbd.exe` hay `mysqld.exe`, `mariadb-install-db.exe` hay `mysql_install_db.exe`, `mariadb-admin.exe` hay `mysqladmin.exe`). Manifest dùng danh sách ứng viên để chịu được cả hai.
2. Cấu trúc thư mục bên trong gói Apache Lounge (dự kiến `Apache24/`) và mod_fcgid (nơi đặt `mod_fcgid.so`).
3. Link tải trực tiếp còn hiệu lực cho PHP, MariaDB, Mailpit, phpMyAdmin. **Các link chưa được kiểm chứng ở thời điểm lập kế hoạch**, nên với mỗi thành phần luôn giữ đường lui là nút "Mở trang tải" và "Chọn file ZIP".
4. Apache Lounge có chặn tải tự động (hotlink) hay không, và có cần header `Referer`.
5. Hai bản PHP khác nhau chạy song song qua hai site khác nhau và `phpversion()` trả đúng.
6. Yêu cầu Visual C++ Redistributable của gói Apache đang dùng.

**Nghiệm thu:**
- Chạy thủ công bằng script: MariaDB lên ở cổng 3307, Apache lên ở cổng 8080.
- `http://localhost:8080/` hiện trang chào với đúng bản PHP và "kết nối DB thành công".
- Hai site `a` (PHP 8.3) và `b` (PHP 8.4) in ra hai bản PHP khác nhau (kiểm tra bằng `curl` với header `Host`).
- Upload file 20 MB và request chạy 60 giây không bị cắt.
- Tắt bằng lệnh không để lại `httpd.exe`/`mariadbd.exe` mồ côi.

### Giai đoạn 3: Vỏ Electron và giao diện cơ bản (≈ 10–16 giờ)

**Mục tiêu:** điều khiển mọi thứ ở Giai đoạn 2 bằng giao diện.

| Việc | File |
|------|------|
| Cửa sổ, đăng ký IPC, tray, khoá một bản chạy (single instance), thoát an toàn | `main.js` |
| Cầu nối `window.api` | `preload.js` |
| Khung trang, sidebar, theme | `ui/index.html`, `ui/style.css`, `ui/app.js` |
| Màn hình Dịch vụ, Log, Cài đặt | `ui/views/services.js`, `logs.js`, `settings.js` |
| Thành phần dùng chung | `ui/components/dialog.js`, `toast.js`, `led.js` |
| Icon app và tray | `assets/icon.ico`, `assets/tray.png` |

**Yêu cầu bảo mật của renderer:** `contextIsolation: true`, `nodeIntegration: false`, có Content-Security-Policy chặn script ngoài, không dùng `eval`, không nhúng nội dung từ internet.

**Nghiệm thu:**
- Cài, chạy, dừng từng dịch vụ hoàn toàn bằng giao diện.
- Thanh tiến độ khi tải. Thông báo lỗi dễ hiểu khi cổng bị chiếm hoặc zip sai.
- Đóng app: mọi tiến trình con bị tắt sạch.
- Mở app lần hai khi đang chạy thì focus vào cửa sổ cũ, không mở thêm.

### Giai đoạn 4: Sites, PHP riêng từng site, hosts (≈ 8–12 giờ)

**Mục tiêu:** hoàn thành giá trị cốt lõi của dự án. **Kết thúc giai đoạn này là có MVP (v0.1) dùng được hằng ngày.**

| Việc | File |
|------|------|
| Màn hình Sites: bảng, ô chọn PHP, mở site/thư mục, nút đồng bộ hosts, nút khởi động lại Apache | `ui/index.html`, `ui/app.js` |
| Lưu cấu hình site, sinh lại vhost khi đổi | `core/sites.js`, `core/vhosts.js` |
| Phát hiện loại site (Laravel/WordPress/PHP) và `docroot` | `core/sites.js` |
| Kiểm tra hosts đã đủ chưa, cảnh báo site chưa có trong hosts | `core/vhosts.js`, UI |

**Cập nhật 17/12/2026:** Đã triển khai các hạng mục trên trong cấu trúc UI hiện có; thêm `core/hosts.js` cho UAC. `npm test` qua 21/21 kiểm thử, gồm PowerShell trên hosts tạm và kiểm tra đường dẫn/namespace đầu vào. `npm run dev:sites` đã kiểm chứng Apache thật: hai site trả PHP 8.3.14 và 8.4.28; đổi site đầu sang 8.4 rồi restart trả 8.4.28, `localhost` vẫn đúng. Probe chạy trong đường dẫn có dấu cách và tiếng Việt, dọn tiến trình và dữ liệu sau khi chạy. Wrapper mod_fcgid đã được sửa quoting cho đường dẫn có dấu cách.

**Còn nghiệm thu thủ công:** chấp nhận/hủy UAC trong Electron, mở site/thư mục bằng nút, thử route `.htaccess` của dự án Laravel thật và toàn bộ kịch bản MVP bên dưới trên Windows sạch (máy hiện tại chưa cài MariaDB).

**Nghiệm thu MVP (kịch bản đầu-cuối trên Windows sạch):**
1. Giải nén app, mở `MyStack.exe`.
2. Cài Apache, mod_fcgid, PHP 8.3, PHP 8.4, MariaDB bằng cách chọn file ZIP.
3. Bấm "Chạy tất cả": đèn xanh cả hai dịch vụ.
4. Tạo thư mục `www/demo/index.php` có `<?= phpversion() ?>`. Sau khi bấm "Đồng bộ hosts", mở `http://demo.test:8080` thấy đúng bản PHP mặc định.
5. Đổi PHP của `demo` sang 8.3, khởi động lại Apache, tải lại trang thấy `8.3.x`.
6. Thả một dự án Laravel vào `www/` (có `public/`), site chạy được `.htaccess` và route.
7. Đóng app: không còn tiến trình `httpd`, `php-cgi`, `mariadbd` trong Task Manager.

### Giai đoạn 5: Công cụ và terminal (≈ 6–10 giờ)

| Việc | File |
|------|------|
| phpMyAdmin (`webapp`, `postInstall` sinh `config.inc.php` trỏ đúng cổng DB) | `services/phpmyadmin.json`, `templates/pma.config.tpl` |
| Mailpit (hộp thư giả, SMTP 1025, web 8025) | `services/mailpit.json` |
| Composer (`composer.phar` chạy bằng PHP của site) và Node.js portable | `services/composer.json`, `nodejs.json` |
| Mở terminal đúng môi trường | `core/terminal.js`, `templates/terminal-env.cmd.tpl` |
| Màn hình Công cụ | `ui/views/tools.js` |
| `php.ini` mặc định trỏ SMTP về Mailpit | `templates/php.ini.tpl` |

**Nghiệm thu:** trong terminal mở từ site dùng PHP 8.3, `php -v` ra 8.3, `composer --version` và `node -v` chạy được. Gửi mail từ PHP thấy xuất hiện trong Mailpit. phpMyAdmin đăng nhập được bằng `root` và mật khẩu rỗng.

### Giai đoạn 6: Quản lý database (≈ 6–9 giờ)

| Việc | File |
|------|------|
| Tạo/xoá/liệt kê DB, backup, restore (mục 6.7) | `core/database.js`, `main.js`, `preload.js` |
| Màn hình Cơ sở dữ liệu | `ui/index.html`, `ui/app.js`, `ui/style.css`, `ui/media.css` |
| Kiểm tra tên DB/tên file an toàn trước khi chạy lệnh | `core/database.js` |

**Nghiệm thu:** backup rồi restore một DB có tiếng Việt, dữ liệu giống hệt (kiểm tra `utf8mb4`). Restore file `.sql` khoảng 500 MB không treo giao diện. Tên DB chứa ký tự nguy hiểm bị từ chối.

### Giai đoạn 7: HTTPS cục bộ (≈ 8–12 giờ, độ bất định cao)

| Việc | File |
|------|------|
| Tạo CA, ký chứng chỉ theo site, nhập CA vào kho người dùng | `core/ssl.js`, `templates/ssl/openssl.cnf.tpl` |
| Vhost cổng SSL, module `ssl` trong Apache | `core/vhosts.js` (sinh vào `runtime/apache/vhosts.conf`, được include bởi `httpd.conf`) |
| Ô HTTPS trong màn hình Sites, cổng HTTPS trong Cài đặt | `ui/index.html`, `ui/app.js`, `main.js`, `preload.js` |
| Tài liệu cách nhập CA vào Firefox | `docs/https-local.md` |

**Đã xác minh:** Apache/OpenSSL/PHP 8.3 thật phục vụ HTTPS, xác minh CA và SAN, đường dẫn tiếng Việt có dấu cách, tắt HTTPS sau restart qua `npm run dev:https`. Còn nghiệm thu nút nhập CA qua certutil trên Windows 10/11 và Chrome/Edge.

**Nghiệm thu:** `https://demo.test:8443` hiển thị ổ khoá hợp lệ trên Chrome/Edge, không còn cảnh báo chứng chỉ.

### Giai đoạn 8: Sức khoẻ, chia sẻ, hoàn thiện (≈ 8–12 giờ)

**Đã triển khai 17/12/2026:** health check VC++/cổng/hosts/extension và phiên bản PHP; profile có xem trước, duyệt riêng manifest, rollback khi ghi lỗi và tắt autostart sau nhập; ghi danh tính tiến trình và dọn trong bin; autostart tuần tự, tray/startMinimized; nạp lại registry, manifest mẫu và cải thiện focus/trạng thái rỗng. Có test Giai đoạn 8 trong npm test. Health check trên máy thật phát hiện đúng VC++ và PHP thiếu extension. Checklist nghiệm thu UI/Windows sạch: `docs/health-and-sharing.md`.

| Việc | File |
|------|------|
| Kiểm tra sức khoẻ: Visual C++ Redistributable, cổng, quyền ghi hosts, extension PHP bắt buộc, phiên bản bị lệch | `core/health.js` |
| Xuất/nhập cấu hình, bảng xem trước, duyệt lệnh tuỳ chỉnh | `core/profile.js`, UI Cài đặt |
| Dọn tiến trình mồ côi từ lần chạy trước | `core/ports.js` |
| Tự chạy dịch vụ khi mở app, thu nhỏ xuống tray, `startMinimized` | `main.js` |
| Mẫu dịch vụ tuỳ chỉnh | `examples/services.d/*.json` |
| Hoàn thiện bàn phím, trạng thái rỗng, văn bản lỗi | toàn bộ UI |

**Nghiệm thu:** máy thiếu Visual C++ hiện cảnh báo kèm link tải trước khi bấm chạy. Nhập profile từ máy khác dựng lại đúng danh sách site và liệt kê đúng các thành phần cần cài. Thêm `redis.json` vào `services.d/` rồi bấm "Nạp lại" thì hiện ra dịch vụ mới mà không cần khởi động lại app.

### Giai đoạn 9: Đóng gói, tài liệu, phát hành (≈ 6–10 giờ)

| Việc | File |
|------|------|
| Build `.exe` portable bằng electron-builder | `scripts/build-portable.bat`, `package.json` |
| Tài liệu hướng dẫn | `README.md`, `docs/*.md` |
| Liệt kê giấy phép bên thứ ba | `THIRD-PARTY-LICENSES.md`, `LICENSE` |
| Kiểm thử trên máy Windows sạch (VM hoặc Windows Sandbox) | checklist mục 11.4 |
| Hướng dẫn cho bạn bè (một trang, có ảnh) | `docs/packaging-and-sharing.md` |

### Tổng hợp tiến độ

| Mốc | Gồm | Ước lượng tích luỹ |
|-----|-----|---------------------|
| **v0.1 (MVP dùng được)** | Giai đoạn 1–4 | ≈ 34–54 giờ |
| **v0.5 (đủ công cụ)** | + Giai đoạn 5–6 | ≈ 46–73 giờ |
| **v1.0 (phát hành)** | + Giai đoạn 7–9 | ≈ 72–119 giờ |

Khoảng ước lượng rộng vì chưa kiểm chứng hành vi thật của Apache/mod_fcgid/MariaDB trên máy Windows của bạn. Sau Giai đoạn 2, con số sẽ chính xác hơn nhiều và nên được cập nhật lại trong tài liệu này.

---

## 11. Kế hoạch kiểm thử

### 11.1. Kiểm thử tự động (Node thuần, chạy bằng `npm test`)

| Nhóm | Nội dung kiểm tra |
|------|-------------------|
| `template` | Thay biến, biến thiếu thành rỗng, đệ quy trong mảng/đối tượng |
| `registry` | Đọc manifest hợp lệ, bỏ qua file JSON hỏng nhưng ghi lỗi, ghi đè theo `id`, ứng viên `exe` |
| `settings` | Giá trị mặc định, lưu/đọc, từ chối giá trị sai |
| `vhosts` | Quét site, chuẩn hoá tên, `docroot` Laravel, khối vhost có/không có PHP riêng, block hosts |
| `installer` | ZIP có thư mục gốc đơn, nhiều mục, `zipRoot`, ZIP sai loại, `postInstall` |
| `manager` | Khởi động/dừng dịch vụ giả, cổng bị chiếm, thoát sớm, `init` chỉ chạy một lần, dừng bằng lệnh `stop`, dừng cưỡng bức |
| `ports` | Phân tích đầu ra `netstat` mẫu (file fixture) |
| `database` | Từ chối tên nguy hiểm, dựng đúng dòng lệnh |
| `profile` | Xuất rồi nhập cho kết quả khớp, từ chối `format` lạ |

Các test này chạy được trên cả Linux lẫn Windows vì không phụ thuộc Electron.

### 11.2. Phần không test tự động được

Mọi thứ phụ thuộc vào Windows hoặc Electron thật: `taskkill`, UAC và sửa file hosts, `certutil`, tray, hộp thoại chọn file, `mod_fcgid`, hành vi của Apache/MariaDB. Các phần này kiểm bằng checklist thủ công ở mục 11.4.

### 11.3. Kiểm thử tích hợp bằng dịch vụ giả

`test/fixtures/fake-server.js` là một HTTP server nhỏ nhận cổng qua tham số. Manifest giả dùng `system: true` + `exe: process.execPath` để mô phỏng một dịch vụ thật, nên toàn bộ luồng khởi động/dừng được kiểm tra mà không cần cài Apache.

### 11.4. Checklist thủ công trên Windows sạch

Chạy trên máy ảo hoặc Windows Sandbox, mỗi bản phát hành:

- [ ] Mở app lần đầu: không lỗi, thư mục dữ liệu được tạo cạnh `.exe`.
- [ ] Cài từng thành phần bằng cả ba cách (tải, dán link, chọn ZIP).
- [ ] Cổng 8080 bị chiếm sẵn: báo lỗi đúng và đổi cổng được.
- [ ] Hai bản PHP cho hai site cho kết quả đúng.
- [ ] Đồng bộ hosts: UAC hiện, từ chối UAC không làm hỏng file hosts, chấp nhận thì thêm đúng block.
- [ ] Upload 20 MB, request 60 giây, header `Authorization` đến được Laravel.
- [ ] Dùng bình thường 30 phút rồi đóng: không còn tiến trình mồ côi.
- [ ] Kill app bằng Task Manager rồi mở lại: app phát hiện và dọn tiến trình cũ.
- [ ] Thư mục cài có dấu cách hoặc tiếng Việt trong đường dẫn vẫn chạy.
- [ ] Copy cả thư mục sang ổ đĩa khác: vẫn chạy (đường dẫn tương đối).
- [ ] Đổi cổng, đổi `tld`, đổi PHP mặc định có hiệu lực sau khi khởi động lại.
- [ ] Antivirus mặc định của Windows (Defender) không chặn.

---

## 12. Bảo mật và an toàn dữ liệu

| Rủi ro | Biện pháp |
|--------|-----------|
| Dịch vụ lộ ra mạng LAN | Mọi dịch vụ bind `127.0.0.1`. Không tạo luật tường lửa |
| MariaDB `root` không mật khẩu | Chấp nhận vì chỉ nghe localhost. Ghi rõ trong tài liệu. Có tuỳ chọn đặt mật khẩu ở backlog |
| Renderer bị lợi dụng để chạy lệnh | `contextIsolation`, `nodeIntegration: false`, CSP chặt, mọi IPC kiểm tra tham số, `open:url` chỉ nhận http(s), `open:path` chỉ nhận khoá trong danh sách trắng |
| **Nhập profile của người khác chứa lệnh độc hại** | Manifest tuỳ chỉnh có `command`/`exe` thực thi được trên máy bạn. Khi nhập profile, **hiện nguyên văn các lệnh** và yêu cầu xác nhận từng manifest. Không bao giờ tự chạy dịch vụ vừa nhập |
| Tải file từ internet | Chỉ tải qua HTTPS khi có thể, hiện rõ nguồn, tuỳ chọn kiểm tra SHA-256 nếu manifest khai báo |
| Chèn lệnh qua tên DB, tên site, tên file | Kiểm tra bằng danh sách ký tự cho phép, truyền tham số dạng mảng cho `spawn` (không ghép chuỗi vào shell) |
| Sửa file hosts | Chỉ sửa trong khối có dấu `# >>> MyStack`, giữ nguyên phần còn lại, từ chối nếu UAC bị huỷ |
| Mất dữ liệu | Gỡ thành phần chỉ xoá `bin/`, không xoá `data/`. Xoá DB buộc gõ lại tên. Backup có dấu thời gian, không ghi đè |
| CA cục bộ bị lấy cắp | Khoá riêng của CA nằm trong `data/ssl/ca/`. Ghi cảnh báo không chia sẻ thư mục này. Profile **không** chứa chứng chỉ |

---

## 13. Đóng gói, phát hành và chia sẻ

### 13.1. Build

- Công cụ: `electron-builder`, mục tiêu `portable` cho Windows (`npm run dist`).
- File đóng gói gồm `main.js`, `preload.js`, `core/`, `services/`, `templates/`, `ui/`, `assets/`. **Không** gồm `bin/`, `data/`, `www/`, `logs/`, `runtime/`.
- Khi chạy bản portable, electron-builder đặt `PORTABLE_EXECUTABLE_DIR` để app lưu dữ liệu cạnh file `.exe` thay vì trong thư mục tạm.
- Build `.exe` Windows cần chạy trên Windows (hoặc dùng CI Windows), không build được trên Linux.

### 13.2. Hai cách chia sẻ cho bạn bè

| Cách | Ưu | Nhược |
|------|----|-------|
| **Một file `MyStack.exe` portable** | Gọn, gửi một file | Mỗi lần mở phải tự giải nén ra thư mục tạm nên khởi động chậm hơn vài giây |
| **Thư mục đã giải nén (zip)** | Mở nhanh, dễ nâng cấp từng file | Nhiều file hơn, cần giải nén trước |

Đề xuất: phát hành cả hai, mặc định giới thiệu bản thư mục cho người dùng dùng thường xuyên.

### 13.3. Quy trình phát hành

1. Cập nhật số phiên bản trong `package.json`, ghi `CHANGELOG`.
2. Chạy `npm test` (toàn bộ xanh).
3. Build trên Windows, chạy checklist mục 11.4 trên máy sạch.
4. Nén thư mục phát hành, ghi kèm SHA-256 của file.
5. Gửi kèm `docs/packaging-and-sharing.md` (trang hướng dẫn một mặt).

### 13.4. Điều bạn bè cần biết

- Windows SmartScreen có thể hiện cảnh báo "Unknown publisher" vì file chưa ký số. Chọn *More info* → *Run anyway*. Ký số cần mua chứng chỉ, không bắt buộc cho dùng cá nhân.
- Một số phần mềm diệt virus có thể cảnh báo nhầm vì app sửa file hosts và chạy tiến trình con. Thêm thư mục MyStack vào danh sách loại trừ nếu cần.
- Nhớ cài Visual C++ Redistributable (app sẽ nhắc và dẫn link khi phát hiện thiếu).

---

## 14. Giấy phép

Đây là tóm tắt thông tin, không phải tư vấn pháp lý.

| Thành phần | Giấy phép | Ghi chú khi chia sẻ |
|------------|-----------|---------------------|
| Apache HTTP Server, mod_fcgid | Apache 2.0 | Giữ thông báo bản quyền nếu phân phối lại |
| PHP | PHP License | Cho phép phân phối lại |
| MariaDB | GPL v2 | Nếu **phân phối kèm binary** phải kèm giấy phép và thông tin nguồn |
| phpMyAdmin | GPL v2 | Như trên |
| Mailpit, Composer, Node.js, Electron | MIT | Giữ thông báo bản quyền |

**Vì app không đóng gói sẵn binary** mà tải về trên máy người dùng nên phần lớn nghĩa vụ phân phối lại không phát sinh. Nếu sau này bạn quyết định kèm sẵn binary vào gói chia sẻ, cần cập nhật `THIRD-PARTY-LICENSES.md` và kèm đủ văn bản giấy phép. Mã nguồn MyStack tự chọn giấy phép riêng ở file `LICENSE`.

---

## 15. Rủi ro và phương án

| # | Rủi ro | Mức | Cách giảm thiểu |
|---|--------|-----|-----------------|
| R1 | Link tải trực tiếp đổi hoặc bị chặn (Apache Lounge, windows.php.net) | Cao | Luôn có "Dán link" và "Chọn file ZIP". Link lưu trong manifest, sửa được không cần build lại |
| R2 | mod_fcgid cho kết quả khác mod_php (hiệu năng, header, giới hạn upload) | Trung bình | Kiểm chứng ngay ở Giai đoạn 2 với danh sách cấu hình bắt buộc ở mục 6.4 |
| R3 | Tên file trong gói MariaDB khác giữa các bản | Trung bình | `exe` nhận danh sách ứng viên. Ghi chú bản đã kiểm chứng trong manifest |
| R4 | Tiến trình mồ côi sau khi app crash | Trung bình | Theo dõi PID, `taskkill /T`, và dọn khi mở lại (`ports.js`) |
| R5 | UAC bị từ chối hoặc bị antivirus chặn khi sửa hosts | Trung bình | Báo rõ lý do, cho phép sao chép khối hosts để dán thủ công |
| R6 | Cổng 80/443 bị IIS/Skype chiếm nếu người dùng đổi sang cổng thấp | Trung bình | Mặc định 8080/8443, `ports.js` chỉ ra chương trình đang chiếm |
| R7 | Đường dẫn có dấu cách, tiếng Việt, hoặc quá dài làm Apache/MariaDB lỗi | Trung bình | Luôn đặt đường dẫn trong dấu nháy, dùng `/`, thêm vào checklist mục 11.4, cảnh báo ở health check nếu đường dẫn quá dài |
| R8 | Thiếu Visual C++ Redistributable | Trung bình | Health check phát hiện trước khi chạy và dẫn link tải |
| R9 | HTTPS: Firefox không tin CA, hoặc Apache không có openssl.exe | Thấp–TB | Phương án thư viện JS, tài liệu hướng dẫn nhập CA cho Firefox |
| R10 | Phạm vi phình to (thêm tính năng liên tục) | Cao | Giữ v1.0 đúng mục 2.1. Mọi ý tưởng mới vào backlog mục 16 |
| R11 | Khó debug vì không thấy giao diện ở môi trường phát triển | Trung bình | Lõi test được bằng Node thuần. Các phần phụ thuộc Windows có checklist thủ công |
| R12 | Phiên bản Electron cũ có lỗ hổng bảo mật | Thấp | Cập nhật Electron mỗi lần phát hành, renderer không tải nội dung từ internet |

---

## 16. Backlog sau v1.0

1. Đặt mật khẩu cho MariaDB `root` và tự cập nhật phpMyAdmin/`.env`.
2. Tự cập nhật app và kiểm tra phiên bản mới của các thành phần.
3. Nhiều phiên bản MariaDB/MySQL chạy cùng lúc, mỗi site một DB server.
4. Tạo site mới từ mẫu (Laravel, WordPress) có sẵn nút "Tạo dự án".
5. Alias domain và wildcard cho từng site (ví dụ `*.demo.test`).
6. Quản lý Redis, PostgreSQL, Meilisearch có giao diện riêng.
7. Chia sẻ site ra internet qua tunnel.
8. Trình xem log nâng cao (lọc theo mức độ, tìm kiếm).
9. Ký số `.exe`.
10. Cài app thành Windows Service.
11. Hỗ trợ Linux/macOS.

---

## 17. Định nghĩa "xong" (Definition of Done)

Một tính năng được coi là xong khi **tất cả** đều đạt:

- [ ] Hoạt động đúng theo tiêu chí nghiệm thu của giai đoạn.
- [ ] Có test tự động cho phần lõi, hoặc có dòng trong checklist thủ công nếu phụ thuộc Windows/Electron.
- [ ] Thông báo lỗi nói rõ chuyện gì sai và cách sửa.
- [ ] Không để lại tiến trình hoặc file tạm sau khi dừng/gỡ.
- [ ] Đường dẫn có dấu cách và tiếng Việt vẫn chạy.
- [ ] Đã cập nhật tài liệu liên quan trong `docs/`.
- [ ] Không thêm phụ thuộc npm mới nếu chưa cần (hiện chỉ có `extract-zip`).

---

## Phụ lục A: Trạng thái các file

| File | Giai đoạn | Trạng thái |
|------|-----------|------------|
| `package.json`, `.gitignore` | 0 | Xong |
| `core/paths.js`, `settings.js`, `template.js`, `registry.js` | 0 | Xong (cần chỉnh nhẹ ở GĐ1) |
| `core/installer.js`, `core/vhosts.js` | 0 | Xong (cần chỉnh ở GĐ1, GĐ4, GĐ7) |
| `core/manager.js`, `ports.js`, `logger.js`, `sites.js` | 1 | Chưa viết |
| `test/*` | 1 | Chưa viết |
| `services/apache.json`, `mod_fcgid.json`, `php82/83/84.json`, `mariadb.json` | 2 | Chưa viết |
| `templates/httpd.conf.tpl`, `php.ini.tpl`, `my.ini.tpl`, `www-index.php.tpl` | 2 | Chưa viết |
| `main.js`, `preload.js`, `ui/*` (cơ bản) | 3 | Chưa viết |
| `ui/index.html`, `ui/app.js`, `core/sites.js`, `core/vhosts.js`, `core/hosts.js` | 4 | Xong mã nguồn, 21 test và probe Apache/PHP thật; còn nghiệm thu UAC/giao diện trên Windows sạch |
| `services/phpmyadmin.json`, `mailpit.json`, `composer.json`, `nodejs.json`, `core/terminal.js`, `core/tools.js`, `ui/index.html`, `ui/app.js` | 5 | Đã viết và có test tự động; cần nghiệm thu binary thật trên Windows |
| `core/database.js`, `ui/index.html`, `ui/app.js`, `preload.js`, `main.js` | 6 | Đã viết và có test tự động; cần nghiệm thu MariaDB thật trên Windows |
| `core/ssl.js`, `core/vhosts.js`, `core/sites.js`, `templates/ssl/openssl.cnf.tpl`, `docs/https-local.md` | 7 | Đã viết và có test tự động; cần nghiệm thu certutil/Chrome trên Windows |
| `core/health.js`, `core/profile.js`, `core/ports.js`, `main.js`, `preload.js`, `ui/*`, `examples/services.d/*`, `docs/health-and-sharing.md` | 8 | Đã viết và có kiểm thử tự động; còn nghiệm thu UI/tray/crash trên Windows sạch |
| `scripts/*`, `docs/*`, `README.md`, `LICENSE`, `THIRD-PARTY-LICENSES.md`, `assets/*` | 8–9 | Chưa viết |

## Phụ lục B: Thứ tự làm việc khuyến nghị

1. **Giai đoạn 1 và 2 trước, giao diện sau.** Chứng minh Apache + mod_fcgid + nhiều PHP + MariaDB chạy thật trên máy bạn bằng script, rồi mới dựng giao diện lên trên. Nếu giả định kỹ thuật sai, sửa ở lõi rẻ hơn nhiều so với sửa sau khi đã có giao diện.
2. Sau mỗi giai đoạn, **dùng thử bằng chính công việc thật** (một dự án Laravel của bạn) và ghi lại điểm vướng vào backlog.
3. Cập nhật lại bảng ước lượng giờ ở mục 10 sau Giai đoạn 2, khi đã có dữ liệu thực tế.
