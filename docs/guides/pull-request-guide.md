# Pull Request

Đẩy branch công việc rồi mở PR vào `main`. Tiêu đề mô tả thay đổi; nội dung ghi mục đích, Issue liên quan, cách kiểm tra và hạn chế còn lại. Ví dụ: “Bổ sung đặc tả đăng nhập; liên kết Issue #21; kiểm tra actors, preconditions và luồng lỗi”.

Trước khi yêu cầu review:

- Đọc lại diff, bỏ thay đổi không liên quan và thông tin nhạy cảm.
- Chạy kiểm tra liên quan; ghi rõ lệnh đã chạy, kết quả hoặc lý do chưa chạy.
- Cập nhật tài liệu, traceability, AI Log và bằng chứng khi có thay đổi tương ứng.

Trên GitHub Actions, PR vào `main` cần vượt qua hai cổng kiểm tra tự động tương ứng với phạm vi thay đổi:

- **Documentation checks ([docs-check.yml](../../.github/workflows/docs-check.yml)):** `pnpm format:check`, `pnpm docs:check` (kiểm tra JSDoc/XML doc/Python docstring và liên kết nội bộ) và `pnpm test:python`.
- **Application checks ([ci.yml](../../.github/workflows/ci.yml)):** vận hành theo mô hình **Fast CI 2 chế độ** dựa trên job phân tích phạm vi `changes` — tự động bỏ qua `dotnet-api-postgres` + `docker-build` nếu PR chỉ sửa frontend, hoặc bỏ qua `web-quality` + `e2e-browser` nếu PR chỉ sửa backend. Khi frontend thay đổi trên PR/`push` thường, `web-quality` kiểm tra lint, typecheck, Vitest và build cả 2 chế độ (quét chống rò rỉ dữ liệu mẫu trong `apps/web/dist/`), còn `e2e-browser` chạy **Fast E2E** (`86` ca chức năng `desktop-chromium` với `2 workers` + `13/13` ca `pnpm test:e2e:api`); ma trận đầy đủ `232` lượt chạy desktop + mobile chạy qua `workflow_dispatch` (`full_e2e: true`) và trước khi phát hành Production (`deploy-prod.yml`).

Reviewer kiểm tra contract, trường hợp lỗi, tính nhất quán dữ liệu và nội dung báo cáo. Tác giả xử lý góp ý; chỉ merge khi review và các kiểm tra bắt buộc đạt. Không đánh dấu checklist đã chạy nếu chưa thực hiện.
