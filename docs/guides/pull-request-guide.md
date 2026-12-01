# Pull Request

Đẩy branch công việc rồi mở PR vào `main`. Tiêu đề mô tả thay đổi; nội dung ghi mục đích, Issue liên quan, cách kiểm tra và hạn chế còn lại. Ví dụ: “Bổ sung đặc tả đăng nhập; liên kết Issue #21; kiểm tra actors, preconditions và luồng lỗi”.

Trước khi yêu cầu review:

- Đọc lại diff, bỏ thay đổi không liên quan và thông tin nhạy cảm.
- Chạy kiểm tra liên quan; ghi rõ lệnh đã chạy, kết quả hoặc lý do chưa chạy.
- Cập nhật tài liệu, traceability, AI Log và bằng chứng khi có thay đổi tương ứng.

Trên GitHub Actions, PR vào `main` cần vượt qua hai cổng kiểm tra tự động tương ứng với phạm vi thay đổi:

- **Documentation checks ([docs-check.yml](../../.github/workflows/docs-check.yml)):** `pnpm format:check`, `pnpm docs:check` (kiểm tra JSDoc/XML doc/Python docstring và liên kết nội bộ) và `pnpm test:python`.
- **Application checks ([ci.yml](../../.github/workflows/ci.yml)):** chạy khi có thay đổi mã nguồn/cấu hình ngoài tài liệu, gồm `web-quality` (lint, typecheck, Vitest, build cả Sandbox lẫn API mode kèm quét chống rò rỉ dữ liệu mẫu trong `apps/web/dist/`), `dotnet-api-postgres` (PostgreSQL 18, bắt buộc `notExecuted = 0` không skip test), `e2e-browser` (`pnpm test:e2e` với `2 workers` khớp giới hạn 2 vCPU của GitHub Private runner và `pnpm test:e2e:api`), và `docker-build`.

Reviewer kiểm tra contract, trường hợp lỗi, tính nhất quán dữ liệu và nội dung báo cáo. Tác giả xử lý góp ý; chỉ merge khi review và các kiểm tra bắt buộc đạt. Không đánh dấu checklist đã chạy nếu chưa thực hiện.
