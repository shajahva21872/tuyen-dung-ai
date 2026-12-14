# Backup và khôi phục

## PostgreSQL

Dùng công cụ client cùng major version hoặc mới hơn server. Nạp kết nối có quyền backup từ môi trường quản lý bí mật. Lưu dump vào thư mục hạn chế quyền, có mã hóa nơi lưu, quản lý thời hạn riêng khỏi DB đang chạy.

```sh
umask 077
pg_dump -Fc --file recruit.dump "$DATABASE_URL"
pg_restore --list recruit.dump
pg_restore --exit-on-error --no-owner --dbname "$RESTORE_DATABASE_URL" recruit.dump
```

Dùng database đích mới. DB staging phục hồi phải tắt tác động thật, đồng thời ngắt outbound network nếu dùng dữ liệu production. Không khởi động worker production trên bản sao. Kiểm tra schema_migrations, số bản ghi tenant, phiên bản đơn, hồ sơ mẫu và dữ liệu kiểm soát quyền trước khi chuyển lưu lượng. Khôi phục khóa token từ secret manager nếu được phép bật lại provider.

### Compose demo

```sh
umask 077
docker compose exec -T database pg_dump -U recruit -d recruit -Fc > recruit-demo.dump
docker compose exec -T database createdb -U recruit recruit_restore_check
docker compose exec -T database pg_restore -U recruit --exit-on-error --no-owner -d recruit_restore_check < recruit-demo.dump
docker compose exec -T database psql -U recruit -d recruit_restore_check -c 'SELECT count(*) FROM organizations'
```

Kiểm tra count theo tenant, dữ liệu ứng viên, toàn vẹn file và bản ghi outbox trước khi đổi DB. Kế hoạch chuyển production cần điểm khôi phục, cửa sổ ghi và quy trình đưa không gian thật về trạng thái an toàn.

## Demo nhúng

Dừng app trước khi sao lưu toàn bộ thư mục .data/postgres. Khôi phục vào thư mục khác và trỏ DEMO_DB_DIR tới thư mục đó. Không sao chép thư mục trong khi tiến trình còn ghi PGlite.

## Ngay sau khi khôi phục

1. Giữ worker dừng. Vô hiệu tự động, khóa kết nối cần kiểm tra và kiểm kê các tác vụ đang SENDING hoặc PENDING từ trước mốc restore.
2. Đối soát việc đã thực sự gửi ở bên ngoài sau mốc dump. Không đưa bản chụp cũ về chế độ hoạt động mà chưa kiểm tra. Xử lý yêu cầu xóa và ngừng liên hệ phát sinh sau mốc dump.
3. Khôi phục cơ chế giám sát và cron retention. Theo dõi từng kết nối khi bật lại.
4. Hủy bản sao chứa dữ liệu cá nhân khi hết thời hạn. Cùng một chính sách lưu giữ áp dụng cho dump, replica và snapshot.
