# Kiểm thử

Chọn unit/integration cho logic và contract; dùng Playwright cho luồng trình duyệt khi ứng dụng đã sẵn sàng. Mỗi thành viên xây dựng và thực hiện test, lưu bằng chứng gắn với Issue và requirement. Fixture chỉ là dữ liệu thử, không phải kết quả thực tế.

Ví dụ tình huống cần phân tích khi nghiệp vụ được duyệt: giao dịch nháp không thay đổi số dư trước xác nhận; xác nhận thất bại không cập nhật một phần dữ liệu. Không coi ví dụ này là test case đã đặc tả hoặc đã chạy.

```sh
pnpm test
pnpm test:api
pnpm test:e2e
```

Vitest kiểm tra mã TypeScript. `pnpm test:api` chạy kiểm thử ASP.NET Core qua .NET SDK. Dependencies, trình duyệt Playwright và dịch vụ cần thiết phải có trước; chỉ cài khi được cho phép. Ghi lệnh, môi trường, dữ liệu, actual result và bằng chứng sau khi chạy. Chưa chạy thì giữ trạng thái chưa thực hiện, không điền PASS/FAILED.

Để kiểm thử thủ công U501–U506 với Gemini, PostgreSQL cục bộ và camera Android, xem [hướng dẫn kiểm thử Pumi](pumi-testing-guide.md).

Dùng [mẫu test case](../template3-testing/test-cases/test-case.template.md). Template 3 yêu cầu đặc tả ít nhất 5 chức năng, mỗi chức năng ít nhất 5 cases theo DOCX. Liên kết Requirement ID, Use Case và test trong [RTM](../traceability/requirements-traceability-matrix.md).
