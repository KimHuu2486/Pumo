# Pumo · Trợ lý Pumi

Dự án Nhập môn Công nghệ Phần mềm, CNTN2024, Nhóm 1. Định danh và danh sách thành viên được quản lý tại [project.config.json](project.config.json).

Frontend dùng React, TypeScript, Vite và Tailwind CSS. Backend dùng ASP.NET Core trên .NET 10 với C# và EF Core qua Npgsql. Sườn backend có sáu module, hợp đồng, route và migration. Các use case nghiệp vụ có `TODO` để từng thành viên triển khai. Web mặc định chạy sandbox trong trình duyệt.

| Đường dẫn                | Vai trò                                                            |
| ------------------------ | ------------------------------------------------------------------ |
| `apps/web/`              | Giao diện React từ prototype                                       |
| `apps/Program.cs`        | Điểm khởi chạy và đăng ký API                                      |
| `apps/modules/`          | Khung Identity, Ledger, Planning, Recurring, Notifications và Pumi |
| `docs/`                  | Báo cáo, AI Log, handbook và traceability                          |
| `scripts/`               | Công cụ kiểm tra, xuất báo cáo và đóng gói                         |
| `tests/`                 | Kiểm thử API .NET, browser smoke test và fixture                   |
| `.github/`               | CI, Issue và PR templates                                          |
| `references/`            | Nguồn đối chiếu cần bảo toàn                                       |
| `build/`, `submissions/` | Output sinh ra, không phải nội dung nguồn                          |

Cần .NET 10 SDK, Aspire CLI 17, Node.js 24, pnpm 12.14.0 và Docker đang chạy. Chạy các lệnh sau từ thư mục gốc.

```bash
pnpm install --frozen-lockfile
pnpm build
pnpm dev
```

Aspire khởi động PostgreSQL 18, API và web. Mở [giao diện sandbox](http://127.0.0.1:5173/Pumo/) hoặc [kiểm tra API](http://127.0.0.1:3001/health). Để tích hợp từng module, đặt `VITE_PUMO_API_MODE=true` trước khi chạy Aspire. Khi chạy riêng API, có thể đặt `HOST` và `PORT` qua biến môi trường.

Có thể chạy riêng từng thành phần từ thư mục gốc:

```bash
# Frontend: chạy sandbox mà không cần API
pnpm --filter @pumo/web dev

# Backend: chạy ASP.NET Core trong terminal khác
dotnet run --project apps/Pumo.Api.csproj
```

Aspire cấp chuỗi kết nối PostgreSQL và áp dụng migration của từng module trong Development. Mỗi module có một migration khởi tạo sinh từ `DbContext` của sườn, nằm trong thư mục `*.Infrastructure/Migrations`. AppHost dùng volume `pumo-main-postgres18` cho lịch sử migration của sườn. Khi chạy API với một PostgreSQL đã có sẵn, truyền `ConnectionStrings__Pumo` của database dành cho bản sườn qua biến môi trường. Để API áp dụng migration, đặt thêm `ASPNETCORE_ENVIRONMENT=Development` và `Database__MigrateOnStartup=true`.

```bash
pnpm lint
pnpm typecheck
pnpm test
pnpm test:api
pnpm test:python
pnpm test:e2e
pnpm format:check
pnpm docs:check
pnpm report:build
pnpm report:ai
pnpm contributions
pnpm submission:check
pnpm submission:zip
```

Báo cáo HTML mặc định cần Pandoc; thêm `$PWD/.tools/pandoc/bin` vào PATH nếu dùng bản cục bộ. Cả bốn template dùng bìa lấy từ cấu hình, mục lục và số mục tự động; CSS/ảnh được nhúng để đọc offline và có bố cục in A4. Thứ tự file chính và file con lấy từ `index.md`; xem [quy tắc viết tài liệu](docs/guides/documentation-style.md). `pnpm submission:zip` in ba PDF từ HTML bằng Playwright/Chromium đã cài, thay lại thư mục `submissions/templateN/9/` và ZIP tương ứng; dùng `--draft` để thử. Luồng PDF trực tiếp qua Pandoc vẫn cần engine được chỉ định riêng. Kết quả báo cáo nằm trong `build/reports/templateN/`; xem [hướng dẫn đóng gói](docs/guides/submission-guide.md). Công cụ không tự cài dependency. Kiểm tra sẵn sàng nộp sẽ thất bại khi còn placeholder hoặc thiếu minh chứng; đó là trạng thái dự kiến của bản nháp.

Xem [hướng dẫn](docs/guides/README.md), [đóng góp](CONTRIBUTING.md) và [kế hoạch](PLAN.md). Nhóm tự viết nội dung học thuật, xác nhận đóng góp và khai báo AI trung thực; scaffold không chứng minh tính hoàn thành của báo cáo.
