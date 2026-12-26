# MyStack · Kế hoạch chuyển từ Electron sang Rust và Tauri

**Trạng thái** — Đề xuất, chưa triển khai. Nền tảng mục tiêu là Windows x64 portable. Kế hoạch này bổ sung cho [các giai đoạn 14–16](PLAN-NANG-CAP-MYSTACK.md).

**Quyết định đầu tiên** — Làm bản thử nghiệm nhỏ với Dashboard và khay hệ thống. Chỉ chuyển toàn bộ backend khi số đo trên cùng máy cho thấy lợi ích đủ lớn. Giữ bản Electron hoạt động trong suốt quá trình.

## 1. Mục tiêu và tiêu chí quyết định

Ưu tiên giảm RAM khi MyStack chạy nền cả ngày, sau đó là thời gian mở Dashboard và độ phản hồi khi quản lý dịch vụ. Giữ giao diện HTML, CSS, JavaScript hiện có và cách sử dụng bản portable.

Các ngưỡng sau là đề xuất nghiệm thu. Chưa có kết quả đo thực tế.

| Chỉ số | Điều kiện để tiếp tục |
|---|---|
| RAM khi đóng xuống khay | Giảm ít nhất 30% so với Electron sau 60 giây ổn định |
| RAM khi mở Dashboard | Giảm ít nhất 15% với cùng dữ liệu và chức năng hiển thị |
| Mở ứng dụng và mở lại từ khay | Trung vị từng thao tác không chậm hơn bản cũ quá 10% |
| CPU khi chạy nền | Trung bình không tăng quá 1 điểm phần trăm trong 5 phút |
| Độ ổn định | Sau 30 lần mở và đóng, RAM nền ổn định trong phạm vi 10% so với sau 5 lần đầu, không tích lũy tiến trình hoặc sự kiện |
| Dữ liệu và chức năng | Mọi luồng quan trọng đều qua kiểm thử, có thể quay lại Electron mà không mất dữ liệu |

Nếu chưa đạt, phân tích phần chi phí của giao diện, dịch vụ và tác vụ nền riêng biệt. Thử tối ưu nguyên nhân lớn nhất rồi đo lại trước khi quyết định viết tiếp. Nếu dịch vụ chiếm phần lớn tổng RAM, ghi rõ mức tiết kiệm tính trên cả máy khi đánh giá hiệu quả.

## 2. Đo bản gốc trước khi viết lại

Trong `main.js`, tùy chọn `startMinimized` đã cho phép khởi động không tạo cửa sổ. Khi bật `closeToTray`, đóng cửa sổ có thể giữ ứng dụng chạy nền. Thu nhỏ bằng nút Minimize vẫn giữ cửa sổ. Cần đo riêng từng trạng thái để so sánh công bằng.

- [ ] Ghi lại commit, phiên bản Windows, CPU, RAM, chế độ nguồn, phiên bản Electron và WebView2. Dùng bản phát hành tối ưu của cả hai ứng dụng, tắt công cụ phát triển.
- [ ] Chuẩn bị hai bản sao dữ liệu thử giống nhau, loại bỏ bí mật và vô hiệu hóa lịch chạy thật. Chạy lần lượt, cố định danh sách site, dịch vụ, phiên bản PHP và cơ sở dữ liệu.
- [ ] Đo khởi động trực tiếp vào khay, mở Dashboard, thu nhỏ, đóng xuống khay, mở lại, chạy Apache + PHP + một máy chủ DB, xem log và sao lưu cùng một dự án mẫu.
- [ ] Dùng Performance Monitor hoặc PowerShell lấy mẫu mỗi giây. Cộng bộ nhớ riêng đang nằm trong RAM (`Working Set - Private`) của nhóm tiến trình ứng dụng, gồm cả renderer, GPU và WebView2 thuộc phiên đó. Theo dõi thêm `Private Bytes` để phát hiện tăng bộ nhớ qua thời gian.
- [ ] Ghi riêng Apache, PHP, MySQL hoặc MariaDB và các công cụ con. Báo cáo cả tổng ứng dụng cộng dịch vụ. Đối chiếu PID, thời điểm tạo và cây tiến trình để tránh tính nhầm WebView2 của ứng dụng khác.
- [ ] Mỗi kịch bản chạy 5 lần, xen kẽ hai bản. Sau 60 giây ổn định, lấy trung vị RAM trong 60 giây tiếp theo. Ghi đỉnh RAM khi sao lưu. Đo thời gian từ lúc khởi chạy hoặc nhấp khay tới khi Dashboard có dữ liệu và nhận thao tác.
- [ ] Lưu số đo thô theo từng lần chạy và tổng hợp vào `docs/BENCHMARK-MYSTACK.md`. Dùng công thức giảm RAM = (bản cũ − bản mới) / bản cũ × 100%.

| Kịch bản | Electron | Rust + Tauri | Chênh lệch |
|---|---:|---:|---:|
| Khởi động vào khay (MiB) | — | — | — |
| Dashboard (MiB) | — | — | — |
| Thu nhỏ (MiB) | — | — | — |
| Đóng xuống khay (MiB) | — | — | — |
| Tổng app và dịch vụ (MiB) | — | — | — |
| Mở lần đầu / mở lại (ms) | — | — | — |
| Sao lưu (giây / MiB đỉnh) | — | — | — |

## 3. Kiến trúc dự kiến

| Thành phần hiện tại | Hướng chuyển đổi |
|---|---|
| `ui/`, `assets/` | Giữ giao diện. Kiểm tra thanh tiêu đề, phím tắt, hộp thoại, cuộn và DPI trên WebView2 |
| `preload.js`, `core/ipc-extra.js`, `main.js` | Giữ giao diện lập trình `window.api`. Tạo lớp kết nối Tauri chuyển lời gọi sang lệnh Rust và chuyển sự kiện về UI |
| `main.js` | Đưa vòng đời ứng dụng, khay, khóa một phiên và trạng thái dùng chung vào `src-tauri/src/` |
| `core/*.js` | Chuyển theo từng nhóm nghiệp vụ. Giữ bộ kiểm thử Node để đối chiếu đầu ra Rust trên cùng dữ liệu mẫu |
| `services/`, `templates/` | Đóng gói dưới dạng tài nguyên đi kèm, tiếp tục đọc dịch vụ tùy chỉnh từ `services.d/` |
| `bin/`, `data/`, `www/`, `runtime/`, `logs/` | Giữ cấu trúc bên cạnh file chạy portable theo `core/paths.js`, tách khỏi thư mục tài nguyên |

Khi đóng cửa sổ, Rust giữ trạng thái dịch vụ, lịch sao lưu và hàng đợi. Khi mở lại, giao diện đăng ký sự kiện và đọc lại trạng thái mới nhất. Thử nghiệm việc giải phóng WebView2 bằng số đo thực tế. Không khởi chạy thêm Electron hoặc Node thường trực để phục vụ backend mới. Node do người dùng cài để phát triển dự án vẫn được hỗ trợ.

## 4. Lộ trình triển khai

### Giai đoạn 0 · Chốt bản đối chiếu

- [ ] Ghi lại kết quả `npm test`, các lỗi có sẵn và số đo Electron ở mục 2. Giữ bản portable tương ứng để kiểm tra quay lui.
- [ ] Lập bảng ánh xạ từng hàm `window.api` với tham số, kết quả, lỗi, sự kiện, cách hủy đăng ký và bài kiểm thử. Đối chiếu cả handler trong `main.js` và `core/ipc-extra.js`.
- [ ] Kiểm tra Rust, Cargo, bộ công cụ biên dịch Windows và WebView2 trên máy phát triển. Chốt phiên bản Tauri 2 và khóa phụ thuộc khi dựng bản thử.

**Hoàn thành khi** có bộ dữ liệu thử, báo cáo bản gốc và danh sách chức năng cần giữ.

### Giai đoạn 1 · Thử nghiệm Dashboard và khay hệ thống

- [ ] Tạo `src-tauri/` và lệnh chạy riêng. Giữ nguyên `npm start` và quy trình đóng gói Electron.
- [ ] Đọc cấu hình và danh sách dịch vụ từ bản sao. Triển khai các hàm chỉ đọc cần cho Dashboard, gồm `state`, `health` và cập nhật trạng thái. Khóa các nút chưa hỗ trợ.
- [ ] Thử khởi động vào khay, mở lại, đóng cửa sổ, thoát hẳn và mở ứng dụng lần hai. Kiểm tra không nhân đôi bộ hẹn giờ hoặc trình lắng nghe.
- [ ] Đo hai bản với cùng Dashboard và cùng khối lượng công việc nền. Đánh dấu kịch bản chưa tương đương và đo lại sau khi chuyển đủ chức năng.

**Điểm quyết định** — Chỉ sang giai đoạn 2 khi các chỉ số có thể so sánh ở mục 1 đạt yêu cầu. Nếu chưa đạt, ghi nguyên nhân và kết quả đo lại.

### Giai đoạn 2 · Quản lý dịch vụ và môi trường PHP

- [ ] Chuyển `paths`, `settings`, `registry`, `manager`, `ports`, `health`, `installer`, `logger` và `telemetry`. Kiểm tra thứ tự phụ thuộc, xung đột cổng và khởi động lại khi dịch vụ lỗi.
- [ ] Chuyển cấu hình PHP, môi trường từng site, Apache, virtual host, hosts và SSL. Tách thao tác cần UAC, kiểm thử khi người dùng từ chối.
- [ ] Xác thực quyền sở hữu tiến trình trước khi dừng hoặc dọn tiến trình cũ. Thử PID được tái sử dụng, hai bản MySQL và trường hợp app bị đóng đột ngột.

**Hoàn thành khi** có thể bật, tắt, khởi động lại nhóm dịch vụ nhiều lần, giữ đúng PHP của từng site và không dừng nhầm tiến trình ngoài MyStack.

### Giai đoạn 3 · Dự án và công cụ làm việc

- [ ] Chuyển quản lý site, tạo dự án, mẫu, junction, cấu hình môi trường, Git, editor, terminal, nhật ký PHP và công cụ đi kèm.
- [ ] Chuyển quản lý DB, nhập và xuất SQL, lịch sử thao tác. Đọc ghi theo luồng để giới hạn RAM khi xử lý tệp lớn.
- [ ] Kiểm tra đường dẫn có dấu, khoảng trắng, đổi ổ đĩa, hủy thao tác và mở đúng file tại dòng gây lỗi. Kiểm tra phiên terminal khi đóng và mở lại cửa sổ.

**Hoàn thành khi** tạo được dự án thử, chạy đúng PHP, nhập và xuất lại DB, xem log và mở đúng vị trí lỗi như bản cũ.

### Giai đoạn 4 · Tác vụ nền, sao lưu và triển khai

- [ ] Chuyển hàng đợi, lịch sao lưu, giới hạn số bản lưu, kiểm tra toàn vẹn và phục hồi thử. Chạy lịch khi không mở cửa sổ.
- [ ] Chuyển FTP, SFTP, so sánh thay đổi trên host, sao lưu trước khi ghi và khôi phục file. Chỉ kiểm thử trên máy chủ thử nghiệm.
- [ ] Mô phỏng mất mạng, hết dung lượng, dừng giữa chừng và mở lại sau sự cố. Không tự chạy lại thao tác ghi dở dang lên host.
- [ ] Đối chiếu trường hợp file trên host thay đổi sau khi xem trước. Giữ giới hạn hiện tại của rollback file, không tự hoàn tác DB.

**Hoàn thành khi** khôi phục thành công trên dữ liệu thử, không chạy trùng lịch, không ghi đè thay đổi ngoài dự kiến và không lộ bí mật trong log.

### Giai đoạn 5 · Hoàn thiện tương thích

- [ ] Chuyển Nasani, đa ngôn ngữ, trợ lý, công cụ trợ lý, hồ sơ cấu hình, lịch sử hoạt động, thiết lập và xác thực VIP. Kiểm tra với dữ liệu thử hợp lệ.
- [ ] Đối chiếu đủ từng dòng trong bảng `window.api`. Kiểm tra cả trường hợp lỗi, hủy, mất quyền truy cập và mở lại UI.
- [ ] Chỉ cấp cho giao diện các lệnh cần thiết. Kiểm tra đường dẫn, tham số tiến trình và quyền thao tác ở backend.
- [ ] Chạy `npm test`, `cargo test --manifest-path src-tauri/Cargo.toml` và các luồng giao diện trên bản đóng gói. So sánh với bản đối chiếu giai đoạn 0.

**Hoàn thành khi** mọi chức năng có kết quả đối chiếu, mọi khác biệt đã được xử lý hoặc ghi nhận để quyết định trước phát hành.

### Giai đoạn 6 · Bản portable và phát hành thử

- [ ] Kiểm tra trên máy Windows sạch, tài khoản thường, có và thiếu WebView2, có và không có mạng. Chuẩn bị thông báo và phương án cài runtime khi thiếu.
- [ ] Thử di chuyển thư mục, chạy từ ổ khác và xử lý thư mục không có quyền ghi. Kiểm tra cơ chế ngăn hai bản cùng quản lý một thư mục dữ liệu.
- [ ] Chạy liên tục 8 giờ với dịch vụ, log và lịch sao lưu. Đo lại toàn bộ mục 2 trên bản đầy đủ, kiểm tra RAM, CPU, tiến trình sót và tác vụ bị lặp.
- [ ] Diễn tập chuyển bản và quay lui theo mục 5. Phát hành thử riêng trước khi thay thế bản chính.

**Hoàn thành khi** đạt toàn bộ tiêu chí mục 1 trên bản đầy đủ và có biên bản phục hồi thành công.

## 5. Bảo toàn dữ liệu và quay lại Electron

1. **Trước khi chuyển**, đợi hàng đợi rảnh, xuất DB khi dịch vụ còn hoạt động, kiểm tra phục hồi thử, sau đó thoát hẳn Electron. Sao lưu dữ liệu, cấu hình, mã nguồn và thư mục dữ liệu DB khi DB đã dừng. Ghi lại phiên bản dịch vụ và vị trí thật của các junction.
2. **Khi thử nghiệm**, dùng thư mục riêng và xác minh junction, đường dẫn tuyệt đối, cổng, tên miền và lịch tác vụ không trỏ về môi trường đang dùng. Không cho hai bản ghi chung dữ liệu.
3. **Với cấu hình**, giữ nguyên tên trường và các trường lạ trong JSON. Ghi qua file tạm, kiểm tra đọc lại trước khi thay thế. Không dùng lại PID từ bản sao cũ.
4. **Với mật khẩu deploy**, `core/deploy.js` dùng Electron `safeStorage` cho giá trị `enc:`. Kiểm tra khả năng tương thích bằng tài khoản thử. Nếu không đọc được, giữ nguyên dữ liệu cũ và yêu cầu nhập lại trên bản mới. Không xuất mật khẩu ra file văn bản hoặc log.
5. **Với dữ liệu giao diện**, danh sách site ghim và lịch sử trợ lý nằm trong `localStorage`. Chuẩn bị cách chuyển danh sách ghim. Chỉ chuyển lịch sử trò chuyện khi người dùng chọn.
6. **Khi cần quay lại**, dừng tác vụ và dịch vụ bản mới, lưu riêng mọi thay đổi phát sinh sau thời điểm chuyển. Đối chiếu và chuyển lại dữ liệu mới cần giữ trước khi mở Electron. Chỉ khôi phục bản sao cũ sau khi xác nhận không làm mất thay đổi. Kiểm tra site, DB, PHP, lịch sao lưu và thông tin kết nối.

## 6. Công việc đầu tiên

Mốc đầu tiên cần bàn giao gồm báo cáo RAM của Electron, bảng ánh xạ `window.api` và bản thử Dashboard chạy từ khay. Dùng kết quả này để ước lượng thời gian cho từng nhóm module và quyết định có tiếp tục chuyển toàn bộ ứng dụng hay không.
