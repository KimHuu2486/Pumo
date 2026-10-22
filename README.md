# Pumo · Trợ lý Pumi

Dự án Nhập môn Công nghệ Phần mềm, CNTN2024, Nhóm 9. Định danh và danh sách thành viên được quản lý tại [project.config.json](project.config.json).

Hiện tại là scaffold Template 0: React/TypeScript/Vite/Tailwind, Express/Zod và shared contract `/health`. PostgreSQL/Prisma chỉ chuẩn bị cấu hình; chưa có mô hình nghiệp vụ hoặc migration. Các nhóm chức năng dự kiến gồm tài khoản, ví, giao dịch, ngân sách, phân tích, định kỳ và Pumi; đây là draft chờ duyệt.

Cấu trúc chính:

| Đường dẫn                | Vai trò                                         |
| ------------------------ | ----------------------------------------------- |
| `apps/web/`              | Giao diện React tối thiểu                       |
| `apps/api/`              | Express API và các module dự kiến               |
| `packages/shared/`       | Zod contract dùng chung                         |
| `database/`              | Prisma provider, chưa có model nghiệp vụ        |
| `docs/`                  | Báo cáo, AI Log, handbook và traceability       |
| `scripts/`               | Công cụ kiểm tra, xuất báo cáo và đóng gói      |
| `tests/`                 | Browser smoke test, fixture và kiểm thử công cụ |
| `.github/`               | CI, Issue và PR templates                       |
| `references/`            | Nguồn đối chiếu cần bảo toàn                    |
| `build/`, `submissions/` | Output sinh ra, không phải nội dung nguồn       |

Cần Node.js 24 và pnpm 12.14.0. Nếu dùng toolchain đã cài cục bộ trong workspace:

```bash
export PATH="$PWD/.tools/node/node_modules/.bin:$PATH"
export PLAYWRIGHT_BROWSERS_PATH="$PWD/.tools/ms-playwright"
pnpm install --frozen-lockfile
pnpm build
pnpm dev
```

Web dùng `http://127.0.0.1:5173`; API dùng `http://127.0.0.1:3001/health`. API nhận `HOST` và `PORT` qua môi trường. Test và web không yêu cầu database. Database tùy chọn: sao chép `.env.example` thành `.env`, tự chọn mật khẩu cục bộ và điền `DATABASE_URL` trước khi dùng Docker Compose. Không lưu mật khẩu thật vào Git. Server chưa tự đọc `.env`.

Có thể chạy riêng từng thành phần từ thư mục gốc trong các terminal khác nhau, sau bước cài dependency ở trên:

```bash
# Frontend
pnpm --filter @pumo/web dev
```

```bash
# Backend: build shared trước lần chạy đầu
pnpm --filter @pumo/shared build
pnpm --filter @pumo/api dev
```

```bash
# PostgreSQL tùy chọn; cần Docker với Compose đã có sẵn
cp -n .env.example .env
# Mở .env, tự đặt POSTGRES_PASSWORD và DATABASE_URL trước khi tiếp tục
# DATABASE_URL có dạng postgresql://pumo:<mat-khau-url-encoded>@127.0.0.1:5432/pumo
docker compose up -d db
```

Không chạy lệnh sao chép `.env` nếu đã có cấu hình riêng; giữ nguyên mật khẩu hiện có. Mỗi terminal cần PATH pnpm cục bộ như trên nếu chưa có pnpm trong PATH. Dừng PostgreSQL bằng `docker compose stop db`; volume dữ liệu được giữ lại.

```bash
pnpm lint
pnpm typecheck
pnpm test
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
