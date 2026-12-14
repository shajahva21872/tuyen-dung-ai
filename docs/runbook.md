# Vận hành Tuyển Dụng AI

## Cấu hình môi trường thật

1. Dùng cơ sở dữ liệu PostgreSQL mới, cài chứng chỉ tin cậy cho kết nối DB và giữ Redis trong mạng riêng. Cấu hình DEMO_MODE=false, NODE_ENV=production, APP_ORIGIN là HTTPS origin, INLINE_WORKER=false và DATABASE_URL. Biến REDIS_URL là tùy chọn cho cơ chế đánh thức. Server và worker tự chạy migration dưới khóa advisory.
2. Nạp thông tin chủ tổ chức qua biến ORGANIZATION_NAME, ORGANIZATION_SLUG, OWNER_NAME, OWNER_EMAIL, OWNER_PASSWORD từ secret manager rồi chạy pnpm create-owner. Nếu dùng ảnh container đã build, chạy node dist/api/maintenance.js create-owner. Xóa biến mật khẩu bootstrap khỏi môi trường ứng dụng sau khi tạo.
3. Chạy pnpm start và pnpm worker dưới bộ quản lý tiến trình. Reverse proxy TLS chỉ chuyển vào API theo origin dự kiến. Giữ chế độ cùng origin cho cookie và CSRF. /api/health kiểm tra tiến trình. /api/ready yêu cầu DB truy cập được và heartbeat worker còn hiệu lực. Giữ buffer proxy tắt cho /api/events.
4. Meta và OpenAI mặc định tắt. Cấu hình đầy đủ ở .env.example. Dùng khóa AES 32 byte dạng base64 từ secret manager. Có thể tạo bằng openssl rand -base64 32 trên máy tin cậy. Cùng khóa trên API và worker, quản lý ngoài database.
5. Ứng dụng kiểm tra cấu hình production, cấm seed demo và từ chối database có Trang demo. Compose đi kèm dành cho demo và cần file cấu hình triển khai riêng để dùng thật.

## Kết nối Meta

1. Trong Meta App Dashboard, thêm sản phẩm cần thiết cho Facebook Login, Pages và Messenger. Đặt App Domains và **Valid OAuth Redirect URI** chính xác là APP_ORIGIN cộng /api/facebook/oauth/callback.
2. Đặt callback webhook HTTPS ở APP_ORIGIN cộng /api/webhooks/facebook. Cấu hình verify token riêng và đăng ký Page object. Webhook POST xác thực X-Hub-Signature-256 trên byte gốc.
3. Cấu hình **Privacy Policy URL** và yêu cầu xóa dữ liệu trong dashboard theo loại App. Công bố trang chính sách của đơn vị vận hành và cơ chế tiếp nhận yêu cầu xóa trước xét duyệt. Nếu Meta yêu cầu Data Deletion Callback có signed_request và confirmation URL, tích hợp và thử callback đó trước khi mở app thật. Route xóa nội bộ đã có xác thực và chưa thay thế callback công khai.
4. Xin quyền theo ma trận. Kiểm tra Business Verification, Advanced Access và vai trò Page đúng với tài khoản thực tế. Thử bằng Page test và tài khoản có quyền trước khi khai báo hỗ trợ người dùng bên ngoài vai trò ứng dụng.
5. Bật FACEBOOK_LIVE_ENABLED và nạp META_APP_ID, META_APP_SECRET, META_WEBHOOK_VERIFY_TOKEN, TOKEN_ENCRYPTION_KEY. Mở **Kết nối kênh**, qua OAuth, chọn Page và chỉ xác nhận xét duyệt khi đã đối chiếu bằng chứng. Kết nối mới hoặc kết nối lại ở chế độ MANUAL, Trang dừng và tự đăng tắt. Kiểm tra từng capability trước khi bật chế độ mong muốn.
6. Kết nối lại khi nhận TOKEN_EXPIRED. Nếu quyền bị thu hồi hoặc đổi vai trò Page, tắt Trang cũ, kiểm tra quyền bằng công cụ Meta rồi đi OAuth lại. Khi đổi key, kế hoạch hiện tại là dừng tác vụ và OAuth lại từng Page để mã hóa token mới. Việc ngắt trong ứng dụng xóa token và khóa gửi cục bộ. Gỡ subscription và thu hồi grant tại Meta khi ngừng dùng.
7. Kiểm tra test webhook của Meta, event thật, send id, post id, phân biệt echo, quyền reply, đăng ký fields và cửa sổ gửi. Nhật ký kiểm thử ghi app, Page, version và từng capability. Giữ token và nội dung ứng viên ngoài nhật ký. Ẩn query OAuth và debug_token trong nhật ký proxy hoặc giám sát mạng.

## Dừng và xử lý lỗi

| Tình huống | Thao tác |
| --- | --- |
| Cần dừng toàn tổ chức | Thiết lập AI → bỏ chọn cho phép tự động → Lưu. Việc bot, follow-up và đăng bài đang chờ bị chặn. Tắt Trang nếu muốn chặn cả gửi của người thật. |
| Cần chặn một Trang | Kết nối → Thiết lập kênh → Dừng gửi và đăng. Để nhận và xử lý thủ công, có thể mở Trang và chọn MANUAL. |
| Cần dừng một hội thoại | Tạm dừng hoặc Tiếp quản. Trả lại cho AI là thao tác chủ động. HANDOFF_PENDING chỉ có thể gửi xác nhận đã được kiểm chính sách. |
| DELIVERY_UNKNOWN | Kiểm tra tin hoặc bài ở giao diện Page theo thời điểm, đối tượng và nội dung. Lưu đối soát nội bộ ở màn hình bài. Giữ trạng thái bất định khi thiếu xác nhận. Chỉ tạo tác vụ khác khi đã hiểu nguy cơ gửi trùng. |
| TOKEN_EXPIRED | Tắt Trang, kết nối lại OAuth hoặc dùng Khôi phục DEMO trong môi trường demo. |
| RATE_LIMIT | Đọc blocked_until và Last Error. Worker chờ backoff có jitter và Retry-After, tối đa ba lần thử. Giảm nguồn tải và kiểm tra quota trước khi tạo lịch lại. |
| AI lỗi | Hội thoại vẫn lưu, tác vụ chuyển người được tạo. Nếu đủ chính sách gửi, worker gửi một xác nhận từ mẫu. Kiểm tra ai_usage và ngân sách lượt gọi. Circuit breaker mở một phút sau ba lỗi ở cùng worker. |
| Worker/Redis lỗi | Kiểm tra /api/ready, trạng thái tiến trình, kết nối DB và Redis. Khởi động worker. Redis chỉ đánh thức consumer. Outbox ở DB tiếp tục đến hạn và đánh giá lại. |
| Đơn bị đóng giữa luồng | Worker kiểm tra lại hiệu lực và phiên bản. Bài có dữ kiện cũ cần duyệt lại hoặc hủy. Các kết quả gửi trước khi đóng vẫn ở lịch sử. |
| Điều tra tác vụ | Tìm theo action_id, resource_id trong Nhật ký. FAILED, BLOCKED và DELIVERY_UNKNOWN tạo tập xử lý lỗi trong outbox và việc nội bộ khi phù hợp. Không sửa trạng thái thành SENT thủ công. |

Khi worker đã claim SENDING, yêu cầu đến kênh có thể còn in-flight. Stop, takeover và thay đổi đơn áp dụng với tác vụ chưa claim. Gửi thành công sau khi dừng vẫn xuất hiện với xác nhận của provider. Redis và DB không bảo đảm exactly-once cho tác dụng phụ từ nền tảng ngoài.

Theo mặc định, giờ nghỉ nội bộ là 20:00–08:00 Asia/Ho_Chi_Minh và áp dụng cho follow-up. Đây là thiết lập sản phẩm. Consent gọi tuyển dụng tách khỏi consent nhắc lịch và không được dùng cho marketing. Muốn xin consent nhắc lịch, nhân viên có thể gửi thông báo đúng nội dung ở GET /api/followup-notice trong hội thoại riêng. Bật AUTO, trả lại hội thoại cho AI theo phạm vi, đợi ứng viên xác nhận rồi lên lịch. Worker đánh giá lại consent, trạng thái và cửa sổ trước giờ gửi.

## Quyền riêng tư và lưu giữ

- Kiểm tra danh tính người yêu cầu bằng kênh tin cậy do tổ chức vận hành. Dùng Sửa hồ sơ để cập nhật và Xuất CSV bằng vai trò quản lý để kiểm tra dữ liệu trong phạm vi tổ chức. Chuyển giao có kiểm soát phần dữ liệu của chính người yêu cầu. Khi ngừng liên hệ, dùng thao tác hồ sơ hoặc ghi nhận tin nhắn “Ngừng liên hệ”.
- Khi xóa, backend rút đồng ý, hủy việc liên hệ chưa gửi, xóa dữ liệu nhận dạng trong hồ sơ, danh tính xã hội, nội dung, consent và payload outbox liên quan. Ứng dụng giữ trạng thái đã xóa và chỉ số lịch sử không chứa nội dung. Bằng chứng dedupe dạng event ID và audit kỹ thuật được quản lý riêng theo thời hạn.
- Chạy pnpm retention theo lịch của đội vận hành (ví dụ cron hằng đêm). Ở môi trường dùng PostgreSQL riêng, chạy maintenance trên cùng DB. Mỗi lượt xử lý tối đa 250 hồ sơ quá hạn mỗi tenant, dựa trên lần tạo hoặc cập nhật gần nhất và retention_days của tenant. Dọn inbound events, session và OAuth đã hết hạn theo lệnh. Với DB nhúng, dừng tiến trình app trước khi mở lệnh maintenance.
- Có cả ảnh và dữ liệu nghiệp vụ trong DB. Ảnh hiện là tài sản nội dung tuyển dụng. Giới hạn 2 MB, chỉ PNG/JPEG/WebP và chỉ vai trò được cấp quyền đọc nội bộ. Demo không nhận tệp hồ sơ, hình ảnh người ứng tuyển, CCCD hoặc dữ liệu sức khỏe.
- Chỉ giữ bản sao lưu theo kỳ đã công bố. Sau khi restore, áp dụng lại danh sách yêu cầu xóa/opt-out phát sinh sau mốc dump rồi bật tác vụ. Nếu cần xử lý dữ liệu đã chuyển sang Meta, thực hiện quy trình xóa tương ứng trên nền tảng.

### OpenAI

Bật OPENAI_ENABLED và đặt OPENAI_API_KEY server-side sau khi phạm vi chi phí đã được cho phép. Đặt ngân sách số lượt logical mỗi ngày ở Thiết lập AI. Bộ phân loại cục bộ ưu tiên trước. Adapter chỉ chuyển các từ chủ đề nằm trong allowlist, dùng Responses API, store=false và output schema. Mỗi request giới hạn thời gian. Có một lần thử lại khi gặp HTTP 5xx. Báo cáo ước tính USD theo token input, cached và output với biểu giá gpt-4.1-mini đã đọc ngày 14/12/2026. Hóa đơn và quota thật do OpenAI xác nhận. [OpenAI GPT-4.1 mini](https://developers.openai.com/api/docs/models/gpt-4.1-mini)
