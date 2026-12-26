<p align="center">
  <img src="assets/icon.png" alt="MyStack Logo" width="84" />
</p>

<h1 align="center">MyStack — Portable Local Dev Suite cho Windows</h1>

<p align="center">
  Ứng dụng quản lý môi trường phát triển web local gọn nhẹ, chạy portable trên Windows với Apache, đa phiên bản PHP, MySQL/MariaDB, Virtual Host HTTPS và công cụ khởi tạo dự án siêu tốc.
</p>

---

## ✨ Tính năng nổi bật

### 1. Quản lý dịch vụ & Đa phiên bản PHP
- Bật / tắt nhanh **Apache**, **MySQL / MariaDB**, **Mailpit** theo thời gian thực.
- Hỗ trợ cài đặt và chuyển đổi nhiều phiên bản **PHP** (`PHP 8.2`, `8.3`, `8.4`, `8.5`...) độc lập cho từng website thông qua `mod_fcgid`.
- Theo dõi trạng thái cổng, PID, nhật ký (logs) và tự động dọn tiến trình khi thoát.

### 2. Quản lý Sites, Virtual Host & HTTPS cục bộ
- Tự động quét và nhận diện mã nguồn trong `www/` (**PHP**, **Laravel**, **WordPress**).
- Tự động cấu hình **Virtual Host** (`*.test`), đồng bộ file `hosts` Windows chỉ với 1 nút bấm (hỗ trợ UAC).
- Tích hợp **HTTPS cục bộ** với chứng chỉ SSL tự ký (CA + SAN theo từng domain) và nút tin cậy CA trên Windows.

![Quản lý Sites & Virtual Host](docs/images/sites.png)

### 3. Tạo nhanh dự án mới (Scaffold)
- Tạo dự án vào thư mục gốc `www/` hoặc phân nhóm theo tháng/thư mục cha (`26t12/...`).
- **Chọn kiểu đường dẫn truy cập**:
  - **Domain ảo (`vhost`)**: Tự cấu hình `.env` với `SITE_PATH=/` và `APP_URL="https://<ten-du-an>.test${SITE_PATH}"`.
  - **Đường dẫn đích (`path`)**: Tự cấu hình `.env` với `SITE_PATH=/<thu-muc-cha>/<ten-du-an>/` và `APP_URL="http://localhost${SITE_PATH}"`.
- **Clone siêu tốc**: Dùng `robocopy /MT:64` kết hợp **Junction** cho `vendor` & `node_modules` (hoặc giải nén từ `.zip`), tự sinh `RANDOMKEY` và xem trước file `.env` trực tiếp.
- **Khởi tạo CSDL tự động**: Tạo DB rỗng hoặc nạp ngay từ thư mục CSDL mẫu `data/sql_samples` (hoặc chọn file `.sql` bất kỳ).

![Tạo nhanh dự án mới](docs/images/scaffold.png)

### 4. Quản lý Cơ sở dữ liệu & Công cụ tích hợp
- Tạo mới, xóa (có hộp thoại xác nhận tên DB), sao lưu (`.sql`) và phục hồi database trực tiếp trên giao diện.
- Tích hợp sẵn **phpMyAdmin**, **Mailpit** (bắt email local), **Composer**, **Node.js** và **Terminal** mở đúng phiên bản PHP của từng site.
- Kiểm tra sức khỏe hệ thống (**Health Check**), xuất/nhập cấu hình (**Profile**) để đồng bộ giữa các máy.

### 5. Tác vụ nền, Sao lưu tự động & Deploy / Rollback an toàn
- **Hàng đợi tác vụ nền (`core/jobs.js`)**: Xếp hàng tuần tự backup và deploy, tránh trùng lặp lịch, hiển thị tiến độ và cho hủy an toàn trên Dashboard. Khi mở lại ứng dụng sau sự cố, phiên dở dang được đánh dấu `Gián đoạn` và không tự ghi tiếp lên host. Nhật ký tự động che mật khẩu/token.
- **Lịch sao lưu theo dự án (`core/backup-scheduler.js`)**: Lập lịch riêng cho từng dự án kèm phạm vi (`full`, `source`, `database`), chu kỳ và số bản giữ lại (`retention`). Chỉ dọn bản cũ sau khi bản mới đạt kiểm tra SHA-256. Hỗ trợ **Thử phục hồi** vào thư mục và DB tạm an toàn.
- **Deploy & Rollback file an toàn (`core/deploy.js`)**: Tách biệt so sánh Manifest và kiểm tra trực tiếp trên host. Tự tải bản gốc về `data/deploy-backups/<deployId>/` kèm `backup-meta.json` trước khi ghi đè (cả chế độ từng file và ZIP). Khi khôi phục, kiểm tra host, thư mục đích, SHA-256, cảnh báo thay đổi sau deploy và tách riêng xác nhận xóa file mới. **Lưu ý:** Rollback chỉ áp dụng cho file, không hoàn tác DB.
- Xem thêm hướng dẫn xử lý sự cố tại [docs/TROUBLESHOOTING.md](docs/TROUBLESHOOTING.md).

---

## 🚀 Cài đặt & Chạy từ mã nguồn

Yêu cầu **Node.js >= 20** trên Windows:

```bash
npm install
npm start
```

### Đóng gói bản Portable (`.exe`)

```bash
npm run dist
```

File cài đặt portable sẽ được xuất ra tại thư mục `release/`.

### Chạy kiểm thử

```bash
npm test
```

---

## 📁 Cấu trúc thư mục chính

- `core/` — Lõi xử lý (services, sites, vhosts, SSL, database, scaffold, health).
- `services/` — Khai báo manifest JSON cho Apache, PHP, MySQL, MariaDB, phpMyAdmin, Mailpit...
- `ui/` — Giao diện Electron (HTML/CSS/JS offline).
- `templates/` — Template cấu hình `httpd.conf`, `my.ini`, `php.ini`.
- `data/sql_samples/` — Thư mục chứa các file `.sql` mẫu cho tính năng Tạo nhanh dự án.
- `www/` — Thư mục chứa mã nguồn các website local.
- `test/` — Bộ kiểm thử tự động (`node --test`).
