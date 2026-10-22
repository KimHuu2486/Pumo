# Database

PostgreSQL local dùng Docker Compose ở project root. Prisma mới khai báo provider; chưa có mô hình nghiệp vụ được duyệt, migration, seed hoặc generated client.

Giữ migration trong `migrations/` và dữ liệu seed an toàn trong `seeds/` khi nhóm duyệt mô hình. Không dùng dữ liệu tài chính thật hoặc tự chạy migration khi khởi động API. Xem [thiết lập môi trường](../README.md).
