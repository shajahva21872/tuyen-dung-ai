# NEXT_STEPS

## Checkpoint 14/12/2026

Workspace khởi tạo từ thư mục trống với Git nhánh main. Source nằm trong apps/, migration trong migrations/, kiểm thử trong tests/, hướng dẫn trong docs/. Các quyết định kỹ thuật được ghi ở tài liệu kiến trúc. Chạy demo trên :3000. Dữ liệu PGlite giữ trong thư mục đã cấu hình bằng DEMO_DB_DIR. Compose dùng PostgreSQL và worker riêng, Redis/BullMQ chỉ phát tín hiệu.

Kết quả lệnh và phạm vi xác minh có trong [Kết quả kiểm thử](docs/test-results.md). Credential, khóa token và dữ liệu ứng viên không đi vào checkpoint.

## Chờ tài khoản hoặc phạm vi vận hành

1. Cấp Meta test App, Page, ngữ cảnh Advanced Access và HTTPS webhook cho lần thử có giám sát. Xác nhận endpoint nhận payload thực tế, OAuth, token, quyền theo capability, người dùng ngoài vai trò ứng dụng, rate-limit và URL bài. Đóng riêng từng dòng trong integration matrix. Việc bật đăng/gửi thật theo phạm vi người vận hành.
2. Kiểm tra yêu cầu Privacy URL và Data Deletion Callback đối với app Meta thực tế. Tạo callback công khai và kiểm thử signed_request nếu Meta bắt buộc. Lưu quy trình xử lý thủ công và bằng chứng trong giai đoạn chưa mở app.
3. Khi có phạm vi chi phí được cấp, xác minh Responses API, quota, latency và hóa đơn OpenAI với truy vấn tiếng Việt đã giảm dữ liệu. Chạy lại test chất lượng ý định trên bộ mẫu đã phân quyền.
4. Thử có giám sát với một nhóm nhỏ. Quan sát backlog, handoff, sai lệch dữ kiện, lỗi kết nối và thời gian đáp ứng. Kiểm tra audit và restore trước khi mở rộng.

## Backlog

- Phân đội nhiều cấp, lịch trực có thời hạn nhận tác vụ và cơ chế thu hồi phân công quá hạn.
- Bản ghi consent và bản xuất riêng cho yêu cầu chủ thể dữ liệu, chính sách purge kỹ thuật theo mục đích, lịch tự động cho maintenance, quy trình xóa ảnh không còn gắn với bài.
- Đối soát tự động ở provider hỗ trợ truy vấn xác nhận đáng tin cậy. UI hiện lưu kết quả đối soát nội bộ và giữ trạng thái bất định khi chưa có provider ID.
- Tăng lớp bảo vệ bằng database row-level security và mô hình quyền API chuyên biệt cho tệp. Hiện tenant được kiểm tra ở truy vấn và khóa ngoại ghép.
- Storage S3-compatible khi khối lượng ảnh lớn hơn giới hạn hiện tại. Giữ quyền truy cập tenant trong cách ký URL.
- Hỗ trợ follow-up Facebook thật và Private Replies sau khi xác minh điều kiện về app, loại tin và consent. Bổ sung khôi phục quản lý token tự động và snapshot quyền định kỳ.
- Thêm imports, quản lý vai trò sau khi tạo, cấu hình theo vùng, bộ từ điển nhu cầu và nhận diện điểm hẹn chính xác.
- Zalo OA, TikTok, website/form, banner/video và SaaS theo các mốc sau. Đánh giá từng capability với tài liệu và tài khoản thật trước khi bật.
