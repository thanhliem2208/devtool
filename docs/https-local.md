# HTTPS cục bộ

MyStack tạo CA cục bộ trong `data/ssl/ca/` và chứng chỉ riêng cho từng hostname trong `data/ssl/sites/`. Khóa riêng chỉ được lưu trong thư mục dữ liệu portable.

1. Cài Apache có `bin/openssl.exe` và `mod_ssl.so`.
2. Dừng dịch vụ, vào Cài đặt, bật **Bật HTTPS cho tất cả site**, rồi Lưu. Tất cả site trong `www/` sẽ dùng HTTPS; HTTP chuyển sang HTTPS tại cổng đã cấu hình. Có thể chọn HTTPS riêng trong Sites nếu không bật chế độ chung.
3. Bấm Tin cậy CA cục bộ và chấp nhận hộp thoại Windows.
4. Khởi động lại Apache, rồi mở `https://<site>.test:8443`.

Chrome và Edge dùng kho chứng chỉ Windows. Firefox dùng kho riêng: mở Settings, tìm Certificates, chọn View Certificates, Import, rồi chọn `data/ssl/ca/ca.crt`; bật quyền tin cậy CA cho website.

Khi đổi đuôi domain, MyStack tạo chứng chỉ mới có SAN đúng hostname mới. Không chia sẻ `data/ssl/ca/ca.key` hoặc khóa riêng trong `data/ssl/sites/`.

Site mới tự được cấp chứng chỉ khi đồng bộ hosts hoặc khởi động Apache. Khởi động lại Apache sau khi thêm site để nạp virtual host mới. Chế độ chung không ghi đè lựa chọn HTTPS riêng trong `sites.json`; tắt chế độ chung sẽ dùng lại các lựa chọn này. `localhost` vẫn phục vụ HTTP.
