# MyStack

MyStack là ứng dụng quản lý môi trường phát triển local portable trên Windows, tập trung vào Apache, nhiều phiên bản PHP, MariaDB/MySQL và các site trong `www/`.

## Tiến độ hiện tại

Cập nhật lần cuối: 17/12/2026.

| Giai đoạn | Trạng thái | Nội dung đã có |
|---|---|---|
| Giai đoạn 0: Khung dự án | Hoàn thành phần nền | `package.json`, cấu trúc `core/`, `services/`, `ui/`, `test/`, tài liệu và quy ước chạy dự án |
| Giai đoạn 1: Lõi vận hành | Hoàn thành phần lõi | Quản lý tiến trình, trạng thái dịch vụ, logger, kiểm tra cổng, registry manifest, settings, template, installer ZIP, quét site, virtual host và test Node thuần |
| Giai đoạn 2: Manifest và chạy dịch vụ thật | Hoàn thành phần mã và kiểm tra tự động | Có manifest Apache/mod_fcgid, PHP 8.2/8.3/8.4, MariaDB/MySQL; template cấu hình, script `dev:setup`; cần chạy checklist với binary ZIP trên Windows thật |
| Giai đoạn 3: Electron và giao diện cơ bản | Hoàn thành phần mã và kiểm tra tự động | Single instance, tray, IPC có kiểm tra sender/tham số, thoát sạch, màn hình Dịch vụ/Nhật ký/Cài đặt và cài ZIP |
| Giai đoạn 4: Sites, PHP riêng, hosts | Hoàn thành mã nguồn và kiểm chứng Apache/PHP thật | Bảng Sites, PHP riêng, document root, mở site/thư mục, cảnh báo hosts, đồng bộ qua UAC và nhắc khởi động lại Apache; còn nghiệm thu UAC qua giao diện trên Windows sạch |
| Giai đoạn 5: Công cụ và terminal | Hoàn thành phần mã và kiểm thử | Có manifest phpMyAdmin, Mailpit, Composer, Node.js portable; cấu hình SMTP Mailpit; màn hình Công cụ và terminal theo PHP của site |
| Giai đoạn 6: Database | Hoàn thành phần mã và kiểm thử | Có API MariaDB/MySQL list/create/drop/backup/restore, backup atomic, restore theo stream, progress và màn hình Cơ sở dữ liệu |
| Giai đoạn 7: HTTPS cục bộ | Hoàn thành mã và kiểm chứng HTTPS thật | CA/chứng chỉ SAN theo site, SSL vhost, nút nhập CA Windows và hướng dẫn Firefox; còn nghiệm thu nhập CA qua UI và Chrome/Edge |
| Giai đoạn 8: Health và chia sẻ | Hoàn thành mã nguồn và kiểm thử tự động | Health check, preview/duyệt profile, autostart/tray, theo dõi và dọn tiến trình, nạp lại manifest và mẫu dịch vụ; còn checklist UI trên Windows sạch |
| Giai đoạn 9: Đóng gói và phát hành | Có bản Portable Windows x64 | Build bằng `npm run dist`. Còn nghiệm thu trên máy Windows sạch. |

## Đang chuẩn bị triển khai

Xem hướng dẫn đóng gói bản Windows x64 tại [docs/packaging-and-sharing.md](docs/packaging-and-sharing.md). Hướng dẫn health check và checklist Windows/Electron nằm trong [docs/health-and-sharing.md](docs/health-and-sharing.md).

Trong Sites, thêm dự án bằng cách tạo thư mục trong `www/`. Ứng dụng tự nhận diện Laravel, WordPress và PHP, tự chọn `public/` khi có `public/index.php`. Chọn PHP hoặc nhập document root tương đối, bấm Lưu rồi khởi động lại Apache. Chọn “Mặc định” hoặc để trống document root để quay lại cấu hình tự động. Khi thêm/xóa/đổi tên site hoặc đổi đuôi domain, bấm Đồng bộ hosts và chấp nhận UAC. Các dòng ngoài block MyStack được giữ nguyên; domain xung đột được cảnh báo.

Để kiểm chứng binary thật của Giai đoạn 2 trên Windows:

1. Chép Apache, mod_fcgid, PHP 8.2/8.3/8.4 và MariaDB vào `bin/` theo manifest.
2. Chạy `npm run dev:setup` để sinh `runtime/apache/httpd.conf` và `runtime/mariadb/my.ini`.
3. Chạy `scripts/dev-setup.bat --strict` để kiểm tra đủ binary.
4. Kiểm chứng cổng, đường dẫn có dấu cách/tiếng Việt, nhiều PHP và dừng tiến trình sạch.

## Chạy kiểm tra hiện tại

Để dùng MySQL, cài gói MySQL Community Server Windows x64 ZIP trong Dịch vụ. Dừng dịch vụ, chọn **Cài đặt → Kiểu máy chủ → MySQL**, lưu rồi chạy MySQL. Cơ sở dữ liệu và terminal dùng công cụ của máy chủ được chọn; phpMyAdmin kết nối cùng cổng database. MariaDB và MySQL có thể được cài cùng lúc nhưng chạy luân phiên trên cổng `mysqlPort`; “Chạy tất cả” chỉ chạy máy chủ được chọn.

Dữ liệu MySQL nằm riêng ở `data/mysql/data`, cấu hình ở `runtime/mysql/my.ini`. Lần khởi tạo đầu dùng `root` không mật khẩu cho môi trường local. Không dùng chung thư mục dữ liệu MariaDB và MySQL; chuyển dữ liệu bằng SQL phù hợp phiên bản. MySQL chưa có binary trên máy hiện tại để nghiệm thu thực tế.

```text
npm install
npm test
node scripts/dev-check.js
npm run dev:setup
npm run dev:probe
npm run dev:sites
npm run dev:https
npm start
```

`npm test` hiện có 35 kiểm thử, gồm kiểm tra hosts trên file tạm và chứng chỉ SAN bằng OpenSSL nếu đã cài. `npm run dev:sites` kiểm chứng nhiều PHP và đường dẫn tiếng Việt có dấu cách. `npm run dev:https` kiểm chứng Apache/PHP qua HTTPS với CA và hostname được xác minh, rồi tắt HTTPS sau restart; probe dùng dữ liệu tạm và không nhập CA vào Windows. `npm run dev:probe` kiểm tra Apache và MariaDB nếu đã cài. `npm start` mở giao diện Electron; các binary không được đóng gói sẵn. Hướng dẫn bật HTTPS và nhập CA cho Firefox nằm trong [docs/https-local.md](docs/https-local.md).

## Cấu trúc chính

- `core/`: logic độc lập với Electron.
- `services/`: manifest JSON mô tả dịch vụ.
- `ui/`: giao diện HTML/CSS/JS offline.
- `test/`: kiểm thử tự động.
- `scripts/`: công cụ kiểm tra và thiết lập.
- `data/`, `bin/`, `www/`, `runtime/`, `logs/`: dữ liệu và runtime tạo trong quá trình sử dụng.

Chi tiết kiến trúc nằm trong [MyStack-ke-hoach-du-an.md](MyStack-ke-hoach-du-an.md) và [MyStack-cau-truc-thu-muc.md](MyStack-cau-truc-thu-muc.md).
# devtool
