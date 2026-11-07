# Cơ sở dữ liệu

`docker-compose.yml` chạy PostgreSQL 18 cục bộ và chỉ mở cổng `127.0.0.1:5432`. `PumoDbContext` được cấu hình bằng EF Core và Npgsql khi API có chuỗi kết nối. Hiện chưa có model nghiệp vụ, migration hoặc seed.

Đặt `POSTGRES_PASSWORD` trong `.env` rồi chạy `docker compose up -d db`. Trước khi chạy API, đặt biến môi trường `ConnectionStrings__Pumo`. Chuỗi kết nối có dạng sau, với mật khẩu tương ứng cấu hình Docker Compose:

```text
Host=127.0.0.1;Port=5432;Database=pumo;Username=pumo;Password=<mật khẩu cục bộ>
```

Trên PowerShell, gán biến qua `$env:ConnectionStrings__Pumo`. Trên Bash, dùng `export ConnectionStrings__Pumo='...'`. Dùng chuỗi kết nối của môi trường đang chạy và giữ thông tin xác thực ngoài Git.

PostgreSQL 18 dùng volume `pumo_postgres18` tại `/var/lib/postgresql`. Nếu có dữ liệu trên PostgreSQL 17, xuất và nhập dữ liệu có chủ đích khi chuyển phiên bản.
