# Kiến trúc

Ứng dụng dùng TypeScript strict, React/Vite, Fastify và migration SQL PostgreSQL. PGlite chạy PostgreSQL nhúng cho demo nhẹ. PostgreSQL qua pg phục vụ worker riêng và nhiều tiến trình. React và REST API dùng chung origin sau build. Redis/BullMQ đánh thức consumer bằng tác vụ trống. Worker vẫn lấy việc tới hạn từ PostgreSQL khi Redis gián đoạn.

React/Vite và Fastify giữ một bản build tĩnh và một máy chủ REST. SQL và cùng tập migration cho phép demo nhúng dùng schema, constraints và truy vấn cùng dạng PostgreSQL riêng. Tệp ảnh nhỏ lưu bytea cùng tenant, kiểm soát truy cập và backup. Các module nằm trong apps/api.

## Đường dữ liệu

```mermaid
flowchart LR
  FB[Facebook Page hoặc Simulator] --> API[Fastify và xác thực webhook]
  UI[React tiếng Việt] --> API
  API --> PG[(PostgreSQL hoặc PGlite)]
  API -. tín hiệu rỗng .-> R[(Redis / BullMQ)]
  R -. đánh thức .-> W[Worker]
  PG <--> W
  W --> C[SocialConnector]
  W --> AI[AiProvider]
  API -. SSE .-> UI
```

- Backend lấy tổ chức và vai trò từ phiên lưu DB hoặc Page đã được xác thực. Các bảng nghiệp vụ dùng khóa chính và khóa ngoại ghép với org_id. Đọc dữ liệu ứng viên của nhân viên kiểm tra assignee_id.
- Kết nối duy nhất theo provider, app và Page. Liên kết được giữ khi ngắt cục bộ để ngăn ánh xạ nhầm tenant. Chuyển Page giữa tổ chức cần xử lý vận hành.
- Transaction khóa hàng tổ chức trước khi nhận sự kiện, đổi trạng thái, chọn nhân viên, giữ chỗ hoặc claim gửi. Gọi provider sau transaction để tránh giữ khóa qua mạng.
- Worker lưu SENDING trước khi gọi kênh. Kết quả bất định chuyển DELIVERY_UNKNOWN. Worker chỉ thử lại lỗi rate-limit xác định, trong giới hạn và thời hạn áp dụng. Khi gián đoạn, tác vụ AI có thể được xử lý lại và tác động bên ngoài có thể cần đối soát.
- SSE phát tín hiệu làm mới rỗng. Các lần đọc tiếp tục qua xác thực và giới hạn phạm vi.
- Đơn đang hiệu lực được truy vấn dựa trên trạng thái, thời gian và phiên bản đã duyệt. Sửa đơn tạo bản nháp và vô hiệu việc chưa gửi. Đóng đơn lưu lịch sử và loại phiên bản khỏi dữ kiện tư vấn đang tuyển.
- AI chỉ chọn ý định. Bộ điều phối chèn dữ kiện đã duyệt vào mẫu. referenced_fact_ids giữ job_id, version và khóa dữ kiện. CRM nhận thay đổi qua nghiệp vụ kiểm tra do backend điều phối.
- SocialConnector có send/publish, webhook chuẩn hóa Event. AiProvider thay bộ phân loại. Kênh mới đăng ký capability riêng. Banner/video có thể bổ sung worker riêng. Tenant và quyền là nền cho tính năng SaaS.

## Mô hình dữ liệu

| Nhóm | Bảng |
| --- | --- |
| Tổ chức và truy cập | organizations, members, sessions |
| Đơn tuyển | jobs, job_versions |
| Kết nối | connections, oauth_flows, inbound_events |
| Hội thoại | identities, conversations, messages |
| CRM | candidates, applications, application_history, consents |
| Lịch | slots, appointments, appointment_history, tasks |
| Nội dung | posts, assets |
| Vận hành | outbox, audit, ai_usage, worker_heartbeat |

Dữ kiện chưa xác minh lưu null. Số tiền là VND. UI nhập và trình bày lịch theo Asia/Ho_Chi_Minh, database lưu thời điểm tuyệt đối.

## Quyền

| Hành động | Chủ | Quản lý | Nhân viên | Xem báo cáo |
| --- | --- | --- | --- | --- |
| Báo cáo và đơn tuyển | Có | Có | Đơn hiệu lực, báo cáo theo phạm vi | Có |
| Tạo, duyệt, đóng đơn | Có | Có | — | — |
| Đọc hồ sơ, gửi khi tiếp quản, đặt lịch | Có | Có | Hồ sơ được giao | — |
| Phân công, xác nhận nhận việc/bắt đầu làm | Có | Có | — | — |
| CSV, xóa hồ sơ, audit, thiết lập, tệp | Có | Có | — | — |
| Tạo thành viên và vai trò ban đầu | Có | — | — | — |

Phân công và tiếp quản có trường riêng. Phân công tự động cân nhắc khu vực, kinh nghiệm theo đơn, đang trực, tải mở và thời điểm giao gần nhất. MVP giao trực tiếp cho nhân viên. Phạm vi đội và lịch trực lặp lại nằm trong backlog.
