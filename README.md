# Tuyển Dụng AI

Ứng dụng tiếng Việt cho đội tuyển công nhân và lao động phổ thông. Demo có hai tổ chức độc lập, dữ liệu doanh nghiệp hư cấu, Facebook Page mô phỏng và bộ phân loại tiếng Việt cục bộ.

## Cài đặt trên Linux, macOS hoặc WSL2

Cần Node.js 24 LTS và pnpm 11.25.0. Trên Windows, mở WSL2 Ubuntu và cài Node/pnpm trong WSL. Đặt repo trong hệ thống file Linux, ví dụ thư mục ~/tuyen-dung-ai. Nếu dùng Docker Desktop, bật WSL integration cho Ubuntu.

```sh
npm install -g pnpm@11.25.0
pnpm install --frozen-lockfile
pnpm build
pnpm start
```

Mở http://localhost:3000. Lần khởi động đầu tiên chạy migration và tạo dữ liệu trong thư mục .data/postgres. Giữ thư mục để dữ liệu còn sau khi khởi động lại. Dùng PORT để đổi cổng và DEMO_DB_DIR để chọn thư mục riêng. Một thư mục PostgreSQL nhúng chỉ dùng cho một tiến trình tại một thời điểm.

| Mã tổ chức | Email | Vai trò |
| --- | --- | --- |
| an-phat | admin@tuyendung.demo | Chủ tổ chức |
| an-phat | manager@tuyendung.demo | Quản lý |
| an-phat | linh@tuyendung.demo | Nhân viên |
| an-phat | report@tuyendung.demo | Xem báo cáo |
| minh-ha | admin@tuyendung.demo | Chủ tổ chức khác |

Mật khẩu dùng chung là **Demo2026@Ai**. Có thể chọn nhanh tài khoản từ màn hình đăng nhập.

## Thử luồng tuyển dụng

1. Đăng nhập An Phát. Mở **Đơn tuyển dụng** để xem dữ kiện và thử tạo đơn. Điền ngày xác minh, gửi duyệt rồi duyệt.
2. Mở **Hộp thư → Mô phỏng sự kiện**. Chọn **Công nhân lắp ráp**, hỏi lương hoặc tăng ca. Thử với bình luận để xem phản hồi công khai.
3. Trong hội thoại riêng, mô phỏng “Em muốn đăng ký”. Sau khi nhận thông báo, mô phỏng “Đồng ý gọi 0912345678”. CRM ghi nguồn đồng ý và tạo tác vụ. Dùng **Tiếp quản** để gửi qua kênh DEMO.
4. Mở **Ứng viên** để cập nhật giai đoạn. Chọn khung giờ hoặc tạo yêu cầu sắp xếp. Màn hình **Lịch tuyển dụng** có nhắc việc nội bộ.
5. Mở **Nội dung & lịch đăng**, chọn đơn đang hiệu lực và Trang DEMO. Tạo gợi ý, sửa, lưu, gửi duyệt, duyệt và chọn giờ. Worker cập nhật kết quả.
6. Đổi sang Minh Hà để thử cách ly dữ liệu. Kiểm tra **Nhật ký**, **Thiết lập AI** và **Kết nối** từ tài khoản có quyền.

## Phát triển và kiểm thử

Dùng pnpm setup để cài, migrate và seed. Với DB nhúng, dừng ứng dụng trước khi chạy migration, seed hoặc retention thủ công.

```sh
pnpm dev:api
# Terminal khác
pnpm dev
```

Vite chạy trên cổng 5173 và proxy API tới cổng 3000.

```sh
pnpm test
pnpm build
pnpm exec playwright install chromium
pnpm test:e2e
```

Nếu Chromium đã cài, dùng CHROMIUM_PATH=/usr/bin/chromium pnpm test:e2e. Playwright phục vụ ứng dụng test riêng ở cổng 3101 với DB nhúng trong bộ nhớ.

## PostgreSQL và Redis qua Compose

```sh
docker compose up -d --build
docker compose ps
curl -fsS http://localhost:3000/api/ready
```

Compose chạy **demo** với PostgreSQL 17, Redis 7.4 và worker riêng. Cổng mặc định chỉ ánh xạ tới loopback. Đặt DEMO_PORT=3102 nếu cổng 3000 đang được dùng. Volume pgdata giữ dữ liệu sau khi chạy docker compose down.

## Tài liệu

- [Kiến trúc và phân quyền](docs/architecture.md)
- [Ma trận tích hợp theo ngày kiểm tra](docs/integration-matrix.md)
- [OAuth, vận hành, dừng hệ thống và quyền riêng tư](docs/runbook.md)
- [Backup và restore](docs/backup-restore.md)
- [Kết quả kiểm thử và giới hạn](docs/test-results.md)
- [CHANGELOG](CHANGELOG.md)
- [NEXT_STEPS và backlog](NEXT_STEPS.md)

OpenAPI có tại GET /api/openapi.json và bản [OpenAPI JSON](docs/openapi.json). API ghi dữ liệu dùng cookie phiên, cùng nguồn và header X-Recruitment-Request có giá trị 1. Đăng bài và gửi tin thật cần người vận hành cấu hình và bật quyền rõ ràng.
