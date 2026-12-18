---
name: build-app
description: Quy chuẩn đánh số phiên bản, kiểm tra trước khi đóng gói và dọn dẹp bản build cũ cho ứng dụng MyStack (`npm run dist`). Sử dụng mỗi khi cần build hoặc phát hành bản `.exe` mới.
---

# Quy chuẩn Build & Nâng Phiên Bản MyStack

## 1. Quy tắc nâng phiên bản (Semantic Versioning)
Áp dụng cho `version` trong `package.json` và badge hiển thị trong `ui/index.html` (`<span class="brand__badge">vX.Y.Z</span>`):

- **Fix lỗi rất nhỏ / chỉnh sửa lặt vặt (hotfix nhỏ)**: **Không nâng phiên bản** (giữ nguyên `X.Y.Z`).
- **Fix lỗi nhỏ / cải tiến nhỏ**: **Nâng `.1` ở số cuối** (`Z + 1`, ví dụ `0.3.5` → `0.3.6`).
- **Fix lỗi nặng / tính năng lớn**: **Lên 1 phiên bản** (`Y + 1` và reset `Z = 0`, ví dụ `0.3.5` → `0.4.0`; hoặc thay đổi kiến trúc lớn thì lên `X + 1`).

## 2. Quy trình kiểm tra trước khi build
1. Đồng bộ chuỗi phiên bản trong `package.json` (`"version"`) và `ui/index.html` (`.brand__badge`).
2. Chạy toàn bộ unit test (`npm test`) và đảm bảo **100% pass**.
3. Nếu có thay đổi liên quan đến Apache/PHP/vhosts, chạy kiểm tra cú pháp `httpd.exe -t` (`Syntax OK`) và test thực tế trước khi đóng gói.

## 3. Đóng gói & Dọn bản cũ
1. Chạy lệnh build portable:
   ```powershell
   npm run dist
   ```
2. Sau khi build thành công, **xóa các file `.exe` phiên bản cũ** trong thư mục `release/` (chỉ giữ lại duy nhất file `MyStack-<version>-portable.exe` mới nhất; tuyệt đối không xóa `release/www`, `release/data`, `release/bin`, `release/logs`, `release/runtime`).
   ```powershell
   Get-ChildItem "release" -Filter "MyStack-*.exe" | Where-Object { $_.Name -ne "MyStack-$version-portable.exe" } | Remove-Item -Force
   ```
