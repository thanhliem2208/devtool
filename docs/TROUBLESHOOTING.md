# Hướng dẫn xử lý sự cố MyStack

Tài liệu này hướng dẫn xử lý các tình huống thường gặp với tác vụ nền, sao lưu tự động, thử phục hồi và deploy/rollback an toàn.

## 1. Tác vụ nền bị đánh dấu "Gián đoạn"

- **Nguyên nhân**: Ứng dụng bị đóng đột ngột hoặc mất điện khi một tác vụ sao lưu / deploy đang chạy hoặc đang đợi trong hàng đợi.
- **Hành vi an toàn**: Khi mở lại MyStack, các phiên chưa xong được đổi sang trạng thái `Gián đoạn`. MyStack **không tự ghi tiếp lên hosting**.
- **Cách xử lý**:
  1. Mở **Dashboard → Tác vụ nền**, bấm **Nhật ký** để xem bước cuối cùng đã chạy (thông tin đăng nhập/token đã được che tự động).
  2. Nếu là phiên **Deploy**, bấm **Chạy lại** để mở màn hình Deploy, kiểm tra lại thay đổi trực tiếp trên host và xác nhận trước khi chạy.

## 2. Lịch sao lưu cũ từ bản 1.0 chưa tự chạy

- **Nguyên nhân**: Cấu hình lịch bản 1.0 không gắn với dự án cụ thể.
- **Cách xử lý**:
  1. Mở **Backup Center → Lịch sao lưu tự động theo dự án**.
  2. Bạn sẽ thấy cảnh báo giữ lại thiết lập chu kỳ và số bản giữ lại từ bản 1.0.
  3. Chọn từng dự án, loại sao lưu (`Source + Database`, `Chỉ mã nguồn`, `Chỉ database`), chu kỳ và số bản giữ lại rồi bấm **Lưu lịch dự án**.

## 3. Sao lưu tự động báo lỗi hoặc không xóa bản cũ

- **Ổ đĩa sắp hết dung lượng**: Giải phóng dung lượng trống (MyStack giữ an toàn tối thiểu 200 MB). Các bản sao lưu cũ được giữ nguyên.
- **Máy chủ DB chưa chạy / mất kết nối**: Khởi động MariaDB/MySQL trước khi sao lưu chế độ `Source + Database` hoặc `Chỉ database`.
- **ZIP mới không đạt kiểm tra SHA-256**: MyStack tự xóa file ZIP lỗi và **không dọn bản sao lưu cũ**.

## 4. Kết quả "Thử phục hồi" thất bại

- Chức năng **Thử phục hồi** giải nén ra thư mục tạm và nạp SQL vào database tạm (`_mystack_test_*`), sau đó tự dọn sạch.
- Nếu báo **Sai checksum SHA-256**: File ZIP đã bị hỏng hoặc chỉnh sửa ngoài ứng dụng; không nên dùng bản này để ghi đè dữ liệu gốc.
- Nếu báo **Máy chủ database chưa bật**: Khởi động MariaDB/MySQL để kiểm tra thêm số bảng và dữ liệu mẫu.

## 5. Deploy dừng trước khi ghi đè file

- **Nguyên nhân**: Không tải được bản gốc của một hoặc nhiều file sắp ghi đè trên host để lưu vào `data/deploy-backups/<deployId>/`.
- **Hành vi an toàn**: MyStack dừng **trước khi tải bất kỳ file nào lên host** để tránh mất dữ liệu gốc.
- **Cách xử lý**: Kiểm tra quyền đọc FTP/FTPS/SFTP, kết nối mạng, sau đó bấm **Kiểm tra trên Host** và thử lại.

## 6. Rollback file deploy bị chặn hoặc có cảnh báo

- **Sai host hoặc sai thư mục đích**: Đảm bảo hồ sơ host đang chọn trùng đúng host và `remotePath` của phiên deploy đó.
- **Thiếu `backup-meta.json` hoặc sai SHA-256**: Phiên sao lưu không đầy đủ hoặc bị chỉnh sửa; MyStack từ chối khôi phục để không báo thành công sai.
- **File đã thay đổi sau deploy**: Nếu có người sửa trực tiếp trên host sau phiên deploy, MyStack cảnh báo rõ và yêu cầu bạn đánh dấu xác nhận ghi đè trước khi chạy.
- **Xóa file mới phát sinh**: Danh sách file mới được tách riêng và chỉ xóa khi bạn đánh dấu xác nhận.
- **Quan trọng**: Rollback chỉ khôi phục **tệp tin trên host**, **KHÔNG hoàn tác cơ sở dữ liệu (DB)**. Nếu cần hoàn tác DB, hãy phục hồi từ bản sao lưu `.sql` / Backup Center tương ứng.
