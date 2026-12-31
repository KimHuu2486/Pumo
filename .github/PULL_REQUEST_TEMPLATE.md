## Thay đổi và lý do

<!-- Mô tả phạm vi và hành vi hoặc tài liệu thay đổi. -->

## Issue liên quan

Closes #<!-- Điền số Issue; nếu không có, giải thích lý do. -->

## Kiểm chứng

<!-- Ghi lệnh đã chạy và kết quả thực tế. Tách rõ: (1) Đã chạy thật, (2) Chưa kiểm tra, (3) Rủi ro còn lại. Không đánh dấu nếu chưa kiểm tra. -->

- [ ] Code chạy được trong phạm vi thay đổi.
- [ ] Đã kiểm tra trường hợp chính, trường hợp lỗi và biên liên quan.
- [ ] Đã chạy `pnpm format:check` và `pnpm docs:check` (hoặc ghi rõ nếu môi trường thiếu Pandoc để CI `docs-check.yml` kiểm tra).
- [ ] Nếu thêm/đổi/xóa endpoint API: đã cập nhật `apps/web/src/lab/core-contracts.json` hoặc `api-catalog.ts` (`api-catalog.test.ts` xanh).
- [ ] Đã cập nhật tài liệu liên quan hoặc giải thích vì sao không cần.
- [ ] Đã kiểm tra diff, không có secrets hoặc dữ liệu nhạy cảm.

## AI và phạm vi

<!-- Khai báo trợ giúp AI và log tương ứng; nêu nội dung cần nhóm xác nhận. -->

## Review

<!-- Chỉ định reviewer và ghi vấn đề còn chờ xử lý. -->

- [ ] Reviewer đã xác nhận; kiểm tra bắt buộc đạt trước khi merge.
