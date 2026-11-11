# Pumo · Trợ lý Pumi

Dự án Nhập môn Công nghệ Phần mềm, CNTN2024, Nhóm 9. Định danh và danh sách thành viên được quản lý tại [project.config.json](project.config.json).

Frontend dùng React, TypeScript, Vite và Tailwind CSS. Backend dùng ASP.NET Core trên .NET 10 với C# và EF Core qua Npgsql. API hiện phục vụ `GET /health`. PostgreSQL 18 dùng được cho phát triển cục bộ khi cung cấp cấu hình kết nối; các module nghiệp vụ và migration sẽ được bổ sung theo thiết kế đã duyệt.

| Đường dẫn                | Vai trò                                               |
| ------------------------ | ----------------------------------------------------- |
| `apps/web/`              | Frontend prototype React, dữ liệu demo cục bộ         |
| `apps/api/`              | API ASP.NET Core, EF Core và các module dự kiến       |
| `packages/shared/`       | Schema TypeScript/Zod cho dữ liệu phía web            |
| `database/`              | Hướng dẫn PostgreSQL và thư mục dự kiến cho migration |
| `docs/`                  | Báo cáo, AI Log, handbook và traceability             |
| `scripts/`               | Công cụ kiểm tra, xuất báo cáo và đóng gói            |
| `tests/`                 | Kiểm thử API .NET, browser smoke test và fixture      |
| `.github/`               | CI, Issue và PR templates                             |
| `references/`            | Nguồn đối chiếu cần bảo toàn                          |
| `build/`, `submissions/` | Output sinh ra, không phải nội dung nguồn             |

Cần .NET 10 SDK, Node.js 24 và pnpm 12.14.0 trong PATH. Kiểm tra SDK bằng `dotnet --version` trước khi chạy lệnh từ thư mục gốc.

```bash
pnpm install --frozen-lockfile
pnpm build
pnpm dev
```

Web dùng `http://127.0.0.1:5173/Pumo/` và API dùng `http://127.0.0.1:3001/health`. Có thể đặt `HOST` và `PORT` qua biến môi trường. `GET /health` kiểm tra tiến trình API và chạy được khi chưa có database.

Có thể chạy riêng từng thành phần từ thư mục gốc:

```bash
# Frontend: chuẩn bị package dùng chung trước lần chạy đầu
pnpm --filter @pumo/shared build
pnpm --filter @pumo/web dev

# Backend: chạy ASP.NET Core trong terminal khác
dotnet run --project apps/api/Pumo.Api.csproj
```

## Frontend demo

Frontend chạy độc lập với API/database. Dùng tài khoản mẫu `kimhuu@example.com`, mật khẩu `PumoDemo!2026`; gõ vào form đăng nhập để bắt đầu. Hồ sơ demo hiển thị Kim Hữu.

Từ Tổng quan, mở Kế hoạch để bổ sung 200.000 ₫ vào Ăn uống, rồi Ghi chi 50.000 ₫ từ Tiền mặt, chọn Ăn uống và ghi chú Ăn trưa. Lịch sử, ngân sách và báo cáo cùng lấy dữ liệu đã lưu. Form hiển thị số dư dự kiến và dùng Lưu khoản chi trực tiếp. Có thể nhập số tiền hợp lệ khác để xem kết quả tương ứng.

Đồng hồ demo cố định 30/11/2026 18:00; khoản chi nhận ngày 01–30/11/2026. Biểu đồ Tổng quan/Báo cáo mặc định 01–11/11, có 11 điểm cho từng chuỗi Thu/Chi; chọn đủ tháng vẫn có 30 điểm. Mốc xem biểu đồ không đổi đồng hồ hoặc ngày giao dịch đã lưu. Đường cubic monotone giữ nguyên số liệu, tính từ cùng sổ giao dịch; rê chuột/chạm hoặc dùng phím mũi tên, Home/End để xem số liệu từng ngày. Dữ liệu và phiên được lưu trên trình duyệt hiện tại, reload vẫn còn. Mặc định UI không hiện thông tin tài khoản demo hoặc reset. Để lặp lại kịch bản, mở `/Pumo/?demoTools=1#/overview`, vào menu Kim Hữu → Đặt lại dữ liệu mẫu và xác nhận. Query nằm trước dấu `#`; bỏ query để tắt công cụ. Đăng xuất giữ dữ liệu tài chính. Snapshot cũ ngày 06/11 được kiểm tra rồi nâng đồng hồ, giữ nguyên tất cả giao dịch/phân bổ đã lưu; không tự đổi sang fixture mới. Fixture 10 giao dịch trải tháng chỉ dùng khi chưa có dữ liệu hoặc sau reset được xác nhận. Lỗi tải có Thử lại/Khôi phục dữ liệu với xác nhận, không tự xóa dữ liệu. Các mục chưa thuộc kịch bản được ghi rõ chưa có trong demo.

Để kiểm tra bản build có cùng base path với GitHub Pages:

```bash
pnpm --filter @pumo/shared build
pnpm --filter @pumo/web build
pnpm --filter @pumo/web preview
```

Mở `http://127.0.0.1:4173/Pumo/`. Hash route như `/Pumo/#/reports` hỗ trợ direct link, reload và Back/Forward. Dữ liệu ở localhost và Pages thuộc các origin khác nhau, không tự đồng bộ. Credential demo không là cơ chế bảo mật; chỉ dùng dữ liệu mẫu, không nhập thông tin tài chính thật.

UI theo Pumo Version 2; logo, Pumi, avatar và icon lấy từ file Figma gốc. Inter Variable được self-host trong asset web, có [license SIL OFL](apps/web/src/assets/fonts/OFL.txt). Chi tiết phạm vi và fixture nằm trong [spec](docs/plans/frontend-prototype-spec.md), cách triển khai và điều kiện phát hành trong [plan](docs/plans/frontend-prototype-plan.md).

Workflow `deploy-web.yml` chuẩn bị artifact `apps/web/dist` từ `main` sau các check và phát hành bằng GitHub Actions. Việc bật Pages và chạy phát hành cần quyền riêng; repository private cần quyền lợi GitHub phù hợp còn hiệu lực. Site demo thông thường có thể công khai dù source private.

Để dùng database cục bộ, tạo `.env` từ `.env.example` nếu chưa có, đặt `POSTGRES_PASSWORD` rồi chạy `docker compose up -d db`. Cấp cấu hình `ConnectionStrings__Pumo` cho tiến trình API theo [hướng dẫn PostgreSQL](database/README.md). Docker Compose dùng `.env`; ASP.NET Core nhận chuỗi kết nối qua biến môi trường hoặc cấu hình .NET.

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
