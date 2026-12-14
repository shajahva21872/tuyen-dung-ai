# Ma trận tích hợp

Kiểm tra ngày **14/12/2026**. Đã mở tài liệu chính thức dưới đây bằng HTTP GET. Adapter Meta cố định Graph API **v25.0**. Trạng thái quyền tài khoản và thử live đều **chưa xác nhận** vì workspace chưa có Meta App, Trang, token và quyền App Review.

| Capability | Endpoint và webhook | Quyền, token và xét duyệt | Quota / cửa sổ | Kiểm thử |
| --- | --- | --- | --- | --- |
| OAuth | Login dialog, code exchange, long-lived user token, /me/permissions, /me/accounts, /debug_token, /{page-id}/subscribed_apps | pages_show_list, pages_manage_metadata, quyền Trang và Advanced Access theo trường hợp. Token Trang mã hóa AES-256-GCM. | App/Page, không giả định giới hạn cố định. | Có mã. OAuth và subscribe chờ test live. |
| can_publish | POST /{page-id}/feed, POST /{page-id}/photos | pages_manage_posts, Page token và xét duyệt cho tài khoản ngoài vai trò ứng dụng theo yêu cầu Meta. | Quota nội bộ, xử lý 429, mã rate-limit và Retry-After. | Demo có xác nhận, lỗi bất định. Chờ thử đăng thật. |
| can_receive_messages | Page webhook messages | pages_messaging, pages_manage_metadata, Page subscription. | Lưu trước ACK. Dedupe theo event ID. | Fixture Meta, HMAC, demo. Chờ delivery live. |
| can_reply_messages | POST /{page-id}/messages với RESPONSE | pages_messaging, Page token, recipient PSID. | Chính sách sản phẩm dùng tối đa 24 giờ từ tin đến người dùng. | Demo và contract route/payload. Chờ thử thật. |
| can_receive_comments | Page webhook feed, comment add | pages_manage_metadata, pages_read_engagement, pages_read_user_content theo trường hợp. | Dedupe theo comment ID. Ánh xạ post_id khi biết bài. | Fixture và demo. Chờ payload trực tiếp. |
| can_reply_comments | POST /{comment-id}/comments | pages_manage_engagement, pages_read_engagement, Page token. | Quy tắc sản phẩm áp dụng 24 giờ cho phản hồi công khai. | Demo và contract payload. Chờ thử thật. |
| can_private_reply | Meta có Private Replies với điều kiện riêng. | Cần xác minh quyền và quota của app thực tế. | Capability đang khóa. Bình luận có thể nhận trả lời công khai. | Chưa triển khai. |
| can_send_followup | Demo dùng consent nhắc lịch, lịch hiệu lực và tương tác riêng. | Capability thật đang khóa. | Một lần mỗi lịch, tối thiểu 12 giờ giữa các lần. Giờ nghỉ mặc định 20:00–08:00 giờ Việt Nam. | Demo và policy test. Chờ xác nhận loại tin thật. |

Echo, read và delivery được tách từ inbound. Echo có provider ID khớp được ghi riêng. Echo còn lại là thao tác native chưa xác định nhân viên. Các loại này không mở cửa sổ gửi. Bình luận và inbox Facebook có định danh riêng cho tới khi có bằng chứng liên kết đáng tin cậy.

| Nguồn chính thức | Kiểm tra |
| --- | --- |
| [Graph API Changelog](https://developers.facebook.com/documentation/development/graph-api/changelog) | HTTP 200, vòng đời version |
| [Meta Pages API](https://developers.facebook.com/documentation/pages-api/getting-started), [Pages Posts](https://developers.facebook.com/documentation/pages-api/posts), [Comments](https://developers.facebook.com/docs/graph-api/reference/object/comments/) | HTTP 200, endpoint và quyền |
| [Messenger Send Messages](https://developers.facebook.com/documentation/business-messaging/messenger-platform/send-messages), [Private Replies](https://developers.facebook.com/documentation/business-messaging/messenger-platform/private-replies) | HTTP 200, cửa sổ và loại tin |
| [Webhooks](https://developers.facebook.com/docs/graph-api/webhooks/getting-started/), [Access Tokens](https://developers.facebook.com/documentation/facebook-login/guides/access-tokens), [Token Debugging](https://developers.facebook.com/docs/graph-api/reference/debug_token/) | HTTP 200 |
| [App Review](https://developers.facebook.com/documentation/resp-plat-initiatives/individual-processes/app-review), [Data Deletion Callback](https://developers.facebook.com/documentation/development/create-an-app/app-dashboard/data-deletion-callback) | HTTP 200 |

## AI và mở rộng

| Capability | Tài liệu và quyền | Trạng thái |
| --- | --- | --- |
| Phân loại bằng OpenAI | [Responses API](https://developers.openai.com/api/reference/resources/responses/methods/create), [gpt-4.1-mini](https://developers.openai.com/api/docs/models/gpt-4.1-mini). HTTP 200. API key server, hạn mức tài khoản, ngân sách lượt gọi theo tổ chức. | Mock mặc định. Adapter có mã, chưa gọi thật. |
| Zalo OA | [Official Account API](https://developers.zalo.me/docs/api/official-account-api), HTTP 200. Xác minh loại OA, quyền, token, webhook và quota khi thử. | Chưa kích hoạt capability. |
| TikTok | [Content Posting API](https://developers.tiktok.com/docs/en/content-posting-api-get-started), HTTP 200. Đăng nội dung tùy xét duyệt và quyền app. | Chưa kích hoạt đăng, inbox hoặc bình luận. |
| Facebook Group, tài khoản cá nhân | Quy trình thủ công. | MANUAL_ONLY. |
