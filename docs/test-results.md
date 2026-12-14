# Kết quả kiểm thử

Ngày 14/12/2026. Dữ liệu và kênh thử là demo. PostgreSQL, Redis, API, worker và Chromium đã thực sự chạy trong workspace.

| Kiểm tra | Lệnh | Kết quả |
| --- | --- | --- |
| Cài đặt theo lockfile | pnpm install --frozen-lockfile | Thành công trên máy làm việc và trong build ảnh Docker |
| Build | pnpm build | TypeScript strict, frontend và các entrypoint server/worker/maintenance thành công |
| Backend và contract | pnpm test | Node test báo 20 đạt, 0 lỗi |
| Luồng web | CHROMIUM_PATH=/usr/bin/chromium pnpm test:e2e | 3 đạt, 0 lỗi |
| PostgreSQL + Redis + worker riêng | docker compose up -d --build | API trả HTTP 200 ở /api/ready khi DB và heartbeat worker sẵn sàng |
| Phục hồi hàng đợi | DEMO_PORT=3102 COMPOSE_PROJECT_NAME=tdai-verification node tests/compose-smoke.mjs | Dừng worker và Redis, nhận cùng một event hai lần, thấy một inbound. Bật worker trong khi Redis vẫn dừng, thấy một outbound. Sau khi Redis quay lại, vẫn có một outbound. |
| Backup/restore | pg_dump -Fc, createdb, pg_restore --exit-on-error, SELECT trên DB phục hồi | DB phục hồi có 2 tổ chức, 5 đơn tuyển, 54 tin nhắn, 4 migration tại thời điểm chụp. |
| Retention | node dist/api/maintenance.js retention trong API container | Fixture 200 ngày tuổi được xóa phone và có redacted_at. |
| Preview | GET /api/ready và Chromium trên cổng 3000 | Database và worker inline khỏe. Màn hình tổng quan tải, không ghi nhận lỗi ứng dụng trong smoke. |

Cloud build cần CA cho proxy. Lần thử đầu tiên lỗi SELF_SIGNED_CERT_IN_CHAIN. Lần chạy tiếp theo gắn CA qua BuildKit secret và giữ xác thực TLS. Các lần đầu cũng phát hiện quyền tệp của user Node và thiếu Redis client cụ thể ở BullMQ ESM. Đã cập nhật Docker COPY chown và khai báo ioredis trực tiếp. Một selector Playwright ban đầu không khớp; đã chuyển sang truy vấn role và chạy lại.

## Ma trận nghiệp vụ

| Tiêu chí | Kiểm tra đã chạy |
| --- | --- |
| 1–3. Đơn đã duyệt, thời hạn, lương và dữ kiện thiếu | Phiên bản hoạt động, đơn đóng, đơn chưa tới hiệu lực, lương cơ bản và tăng ca trong câu trả lời với fact IDs, thiếu chỗ ở phải chuyển hỗ trợ. |
| 4–5. Hộp thư, comment, CRM và điện thoại | Comment mở hồ sơ; inbox nhận đồng ý gọi sau thông báo, lưu số chuẩn hóa và nguồn, phân công, tạo tác vụ. Hỏi lương không xin số. Luồng browser tiếp nhận, tiếp quản và đặt lịch tại 360 px. |
| 6–8. Duplicate, echo và tin sát nhau | Cùng event ID không tăng số nghiệp vụ. Echo không tự trả lời. Hai tin trong khoảng gần chỉ giữ câu theo revision mới. |
| 9–10. Takeover, đóng đơn trước gửi/đăng | Test với AI đang chờ và với tác vụ chờ gửi. Đóng đơn làm người dùng phải duyệt lại bài và ngăn tác vụ gửi dữ kiện cũ. |
| 11–12. Opt-out, chính sách và follow-up | Hủy follow-up đang chờ khi opt-out. Từ chối cửa sổ cũ hoặc thiếu quyền trước khi gọi connector. Gửi nhắc đúng consent riêng, lịch hợp lệ, khung giờ và một lượt mỗi lịch. |
| 13–16. AI timeout, khôi phục, timeout gửi và trạng thái kênh | Fallback có audit và task; mở lại DB nhúng không mất outbox; dừng Redis/worker trên Compose; mô phỏng timeout gửi ghi DELIVERY_UNKNOWN không thử mù; token hết hạn và rate-limit hiện trong kết nối. |
| 17–19. Cách ly tenant, phạm vi nhân viên và dữ liệu đưa vào AI | Thử ID ứng viên, hội thoại, đơn, file, CSV, SSE và simulator; nhân viên bị từ chối khi sửa role hoặc truy cập hồ sơ chưa giao; AI schema từ chối ý định lạ và topic filter loại dữ liệu định danh trong fixture. |
| 20–21. Đồng thời và định danh | Hai lịch cùng slot sức chứa 1 cho HTTP 200 và 409. Hai identity có cùng tên và số vẫn là hai hồ sơ. Hợp nhất cần thao tác có quyền và audit. |
| 22. Quyền riêng tư | Thử formula injection ở CSV, quyền file, xóa định danh và nội dung. Chạy retention trên PostgreSQL và kiểm tra redacted_at/phone. |
| 23–24. Mobile và demo sạch | Chromium headless ở 360 px và desktop. Thử đăng text DEMO, chuyển tổ chức, role báo cáo, không dùng API key. |

## Phạm vi xác minh provider

- Meta nhận HMAC trên raw body và trả challenge trong fixture, ánh xạ Page, dedupe, phân loại message/comment/echo/delivery, kiểm tra endpoint gửi và mã kết quả qua HTTP stub. OAuth, việc Meta chuyển webhook và quyền của tài khoản còn chờ thử thật.
- OpenAI dùng HTTP stub để kiểm schema, model, tham số store và dữ liệu chủ đề. Chưa gọi dịch vụ có tính phí.
- Windows/WSL2 có hướng dẫn. Các lệnh thực tế trong báo cáo chạy ở Linux. Không công bố số liệu hiệu năng API thật.
