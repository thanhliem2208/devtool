# MyStack

MyStack là ứng dụng quản lý môi trường phát triển local portable trên Windows, tập trung vào Apache, nhiều phiên bản PHP, MariaDB và các site trong `www/`.

## Tiến độ hiện tại

Cập nhật lần cuối: 16/12/2026.

| Giai đoạn | Trạng thái | Nội dung đã có |
|---|---|---|
| Giai đoạn 0: Khung dự án | Hoàn thành phần nền | `package.json`, cấu trúc `core/`, `services/`, `ui/`, `test/`, tài liệu và quy ước chạy dự án |
| Giai đoạn 1: Lõi vận hành | Hoàn thành phần lõi | Quản lý tiến trình, trạng thái dịch vụ, logger, kiểm tra cổng, registry manifest, settings, template, installer ZIP, quét site, virtual host và test Node thuần |
| Giai đoạn 2: Manifest và chạy dịch vụ thật | Chưa hoàn thành | Đã có manifest mẫu Apache, MariaDB, PHP 8.4; chưa kiểm chứng binary thật trên Windows |
| Giai đoạn 3: Electron và giao diện cơ bản | Đang làm một phần | Đã có `main.js`, `preload.js`, IPC an toàn và màn hình Dịch vụ tối thiểu |
| Giai đoạn 4: Sites, PHP riêng, hosts | Có lõi, chưa có UI đầy đủ | Đã có phát hiện site và sinh vhost; chưa hoàn thiện màn hình Sites và đồng bộ hosts qua giao diện |
| Giai đoạn 5: Công cụ và terminal | Chưa làm | Chưa có phpMyAdmin, Mailpit, Composer, Node.js portable và terminal theo site |
| Giai đoạn 6: Database | Có lõi, chưa có UI | Đã có kiểm tra tên DB và API list/create/drop/backup/restore; chưa có màn hình Database |
| Giai đoạn 7: HTTPS cục bộ | Chưa làm | Chưa có CA, chứng chỉ site và SSL vhost |
| Giai đoạn 8: Health và chia sẻ | Có phần đầu | Đã có export/import profile; chưa có health check, tray và dọn tiến trình mồ côi |
| Giai đoạn 9: Đóng gói và phát hành | Chưa làm | Chưa có cấu hình build portable, tài liệu phát hành và kiểm thử máy Windows sạch |

## Đang chuẩn bị triển khai

Bước tiếp theo là **Giai đoạn 2: kiểm chứng Apache + mod_fcgid + PHP CGI + MariaDB trên Windows thật**. Công việc kế tiếp:

1. Bổ sung manifest `mod_fcgid`, PHP 8.2/8.3 và các trường cấu hình còn thiếu.
2. Viết template `httpd.conf`, `php.ini`, `my.ini` và trang kiểm tra mặc định.
3. Thêm script chạy thử bằng dòng lệnh, không phụ thuộc Electron.
4. Kiểm chứng cổng, đường dẫn có dấu cách/tiếng Việt, nhiều PHP và dừng tiến trình sạch.
5. Sau khi dịch vụ thật ổn định, hoàn thiện Giai đoạn 3 và Giai đoạn 4: giao diện Sites, chọn PHP riêng và đồng bộ hosts.

## Chạy kiểm tra hiện tại

```text
npm install
npm test
node scripts/dev-check.js
npm start
```

`npm test` hiện có 9 kiểm thử Node thuần. `npm start` cần Electron sau khi chạy `npm install`; các binary Apache, PHP và MariaDB chưa được đóng gói sẵn.

## Cấu trúc chính

- `core/`: logic độc lập với Electron.
- `services/`: manifest JSON mô tả dịch vụ.
- `ui/`: giao diện HTML/CSS/JS offline.
- `test/`: kiểm thử tự động.
- `scripts/`: công cụ kiểm tra và thiết lập.
- `data/`, `bin/`, `www/`, `runtime/`, `logs/`: dữ liệu và runtime tạo trong quá trình sử dụng.

Chi tiết kiến trúc nằm trong [MyStack-ke-hoach-du-an.md](MyStack-ke-hoach-du-an.md) và [MyStack-cau-truc-thu-muc.md](MyStack-cau-truc-thu-muc.md).
# devtool
