# Code style

Dùng TypeScript cho frontend và C# cho API. Tách logic nghiệp vụ khỏi endpoint ASP.NET Core và React component. Kiểm tra dữ liệu đầu vào tại API. Giữ schema Zod phía web trong `apps/web/src/app/models/` và kiểm thử cấu trúc phản hồi từ backend. Không đưa database credentials hoặc AI secrets vào frontend.

Mỗi file code tự viết có header mô tả trách nhiệm. Mỗi hàm/phương thức, component, hook và hàm test có JSDoc, Python docstring hoặc XML documentation của C# ghi tác dụng, mọi input, output (`void`/`None` nếu phù hợp) và ngoại lệ đáng chú ý. Ví dụ mô tả contract: “Tính số dư sau giao dịch; nhận số dư và số tiền; trả số dư mới; từ chối số tiền không hợp lệ”.

JSON, YAML, Markdown, dữ liệu thuần và generated code được miễn comment không phù hợp định dạng. Không sửa generated code chỉ để thêm documentation.

Chạy từ root khi dependencies đã được cài với sự đồng ý của nhóm:

```sh
pnpm lint
pnpm typecheck
pnpm test
pnpm test:api
pnpm build
```

Dùng cấu hình ESLint/Prettier hiện có; tránh format toàn bộ file ngoài phạm vi thay đổi.
