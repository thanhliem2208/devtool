# Đóng gói MyStack Portable

## Tạo file `.exe`

Chạy trên Windows:

```text
npm install
npm test
npm run dist
```

File phát hành được tạo trong thư mục `release/` với tên dạng `MyStack-0.1.0-portable.exe`.

## Chia sẻ

Gửi file `.exe` cho người dùng. Khi chạy lần đầu, MyStack tạo các thư mục `bin/`, `data/`, `runtime/`, `www/` và `logs/` cạnh file `.exe`.

Bản portable không chứa binary Apache, PHP, MariaDB hoặc dữ liệu database. Người dùng cài các thành phần cần thiết trong giao diện MyStack.

Không di chuyển riêng thư mục dữ liệu ra khỏi vị trí của file `.exe`. Khi chuyển máy, có thể chép cả file `.exe` và các thư mục dữ liệu cạnh nó.

## Kiểm tra trước khi phát hành

- Chạy `npm test` và bảo đảm toàn bộ test đạt.
- Chạy file `.exe` trên máy Windows sạch.
- Cài một service, tạo một site và khởi động lại ứng dụng để kiểm tra dữ liệu được giữ lại.
- Xác nhận file `.exe` không chứa `bin/`, `data/`, `www/`, `runtime/` hoặc `logs/` từ máy build.
