# Sức khỏe và chia sẻ cấu hình

Trong **Cài đặt**, bấm **Kiểm tra sức khỏe** để kiểm tra Visual C++ 2015–2022 x64, cổng dịch vụ, quyền ghi hosts, phiên bản và extension của PHP đã cài. Kiểm tra cũng chạy khi mở app; thiếu Visual C++ sẽ chặn khởi động dịch vụ và có nút mở trang tải Microsoft. Cảnh báo quyền hosts hướng dẫn dùng Đồng bộ hosts qua UAC.

PHP được kiểm tra bằng CLI của từng runtime với php.ini cùng thư mục. Các extension cần có là curl, openssl, mbstring, pdo_mysql và fileinfo. Bật extension trong php.ini của runtime, kiểm tra extension_dir và DLL trong ext, rồi kiểm tra lại. App chỉ cảnh báo, không sửa php.ini đang dùng.

**Xuất cấu hình** tạo JSON chứa settings, cấu hình site và danh sách thành phần; manifest trong services.d được xuất đầy đủ. File không chứa source, database, chứng chỉ hoặc khóa CA. Manifest tùy chỉnh có thể chứa biến môi trường nhạy cảm; đọc file trước khi chia sẻ.

**Nhập cấu hình** mở bảng xem trước settings, site, thành phần cần cài và manifest còn thiếu. Mỗi manifest tùy chỉnh được hiện nguyên văn và có ô duyệt riêng. Bỏ chọn để bỏ qua manifest đó. Khi nhập, cấu hình site trùng tên được cập nhật, site khác được giữ lại; thư mục site/document root còn thiếu được tạo rỗng. Không tải binary, chạy lệnh hoặc đồng bộ hosts tự động. Autostart được tắt; cài thành phần còn thiếu, chép source rồi đồng bộ hosts trước khi chạy.

Trong Cài đặt, chọn các dịch vụ tự chạy khi mở app. Dịch vụ được chạy lần lượt theo thứ tự manifest, chỉ chạy máy chủ database đang chọn. Lỗi tự chạy hiển thị ở màn hình Dịch vụ. Đóng cửa sổ xuống tray và khởi động thu nhỏ dùng hai tùy chọn riêng; Thoát trong tray dừng dịch vụ rồi đóng app.

Để thêm dịch vụ, sao chép JSON từ examples/services.d sang services.d, chỉnh đường dẫn và tham số rồi bấm **Nạp lại manifest** khi đã dừng dịch vụ. Redis cần binary Windows portable do bạn cung cấp trong bin/redis; queue mẫu cần site www/demo và PHP 8.4. Cả hai mẫu không tự chạy sau khi nạp lại.

App ghi PID, đường dẫn executable và thời điểm tạo tiến trình vào data/processes.json ngay sau spawn và định kỳ để theo dõi cả tiến trình con. Khi mở lại hoặc thoát, chỉ dọn tiến trình còn khớp cả ba thông tin và có binary nằm trong bin của bản MyStack này. Không dọn chỉ dựa vào cổng hoặc tên executable. Lệnh tùy chỉnh chạy bằng chương trình hệ thống ngoài bin không thuộc phạm vi dọn tự động này. Crash ngay trước khi lần ghi đầu hoàn tất có thể cần dừng tiến trình thủ công.

## Checklist nghiệm thu Windows/Electron

- [ ] Máy thiếu VC++: thấy cảnh báo và nút tải trước khi chạy; cài VC++ rồi kiểm tra lại.
- [ ] Chiếm cổng 8080 bằng chương trình khác: thấy cổng/PID và hướng dẫn đổi cổng.
- [ ] Đổi php.ini để thiếu extension hoặc đặt PHP sai phiên bản vào runtime: thấy đúng cảnh báo.
- [ ] Xuất profile và nhập trên thư mục app mới: đúng danh sách site, cần cài và manifest thiếu; không tự chạy dịch vụ.
- [ ] Manifest có command/init/stop/postInstall: đọc đầy đủ được, bỏ chọn thì không ghi file, chọn thì nạp được.
- [ ] Chép redis.json vào services.d, Nạp lại: hiện dịch vụ mới; JSON hỏng chỉ hiện lỗi.
- [ ] Autostart, startMinimized, đóng xuống tray, mở lại bằng tray và Thoát đều hoạt động.
- [ ] Kill app qua Task Manager khi Apache/PHP đang chạy, mở lại: dọn đúng binary trong bin; tiến trình ngoài thư mục vẫn còn.
- [ ] Tab/Shift+Tab/Enter/Space, Escape đóng dialog, focus sau chuyển màn hình và trạng thái rỗng đều dùng được.
