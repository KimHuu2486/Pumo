**Tiếng Việt** · [English](en/CONTRIBUTING.md)

# Đóng góp

Đọc [handbook](docs/guides/README.md) và [README](README.md) trước khi sửa. Quy trình chung: Issue → branch → thay đổi → kiểm tra → commit → PR → review/merge.

1. Tạo hoặc nhận Issue, xác định phạm vi và tiêu chí nghiệm thu; dùng template bug, feature hoặc documentation phù hợp.
2. Tạo branch công việc từ `main` (bảo toàn thay đổi đang làm).
3. Thực hiện phạm vi nhỏ, cập nhật tài liệu và AI Log liên quan.
4. Chạy lint, typecheck, test, build và `docs:check`; chạy `test:e2e` khi sửa giao diện. Ghi lệnh và kết quả thực tế theo [hướng dẫn kiểm thử](docs/guides/testing-guide.md).
5. Đọc lại diff, chọn đúng file rồi commit; tránh thay đổi không liên quan.
6. Mở PR liên kết Issue, mô tả lý do, phạm vi, kiểm chứng và hạn chế.
7. Reviewer kiểm tra, tác giả xử lý góp ý; chỉ merge khi review và kiểm tra bắt buộc đạt. Không force push lên `main`.

## Quy ước branch, commit và PR

- **Branch:** `<type>/<issue-id>-<short-description>` bằng tiếng Anh, `kebab-case`, không dấu cách hoặc tiếng Việt (ví dụ `feat/186-optional-purpose`).
- **Commit:** `<type>(<scope>): <mô tả ngắn gọn>`. Một commit tương ứng một thay đổi logic; tránh “update”, “done”, “sửa code”.
- **Pull Request:** Tiêu đề mô tả thay đổi; nội dung gồm mục đích, Issue liên quan, cách kiểm tra đã chạy và hạn chế còn lại.

## Code style và đặt tên

- Dùng TypeScript cho frontend (`apps/web`), C# cho API `.NET 10` (`apps/`) và Python 3.12 cho Pumi Agent (`apps/pumi-agent`).
- Tách logic nghiệp vụ khỏi endpoint ASP.NET Core và React component. Kiểm tra dữ liệu đầu vào tại API; giữ schema Zod phía web trong `apps/web/src/app/models/`.
- Không đưa database credentials hoặc AI secrets vào frontend, commit, `node_modules` hay output build.
- Mọi file code có header mô tả trách nhiệm; hàm/class có JSDoc, XML doc hoặc Google-style Python docstring mô tả mục đích, tham số và giá trị trả về.

## Viết tài liệu

- Tài liệu hướng dẫn dùng tiếng Việt ngắn gọn, giữ thuật ngữ kỹ thuật và identifier tiếng Anh; tên Markdown dùng `kebab-case`.
- Đặt ảnh trong `assets/`, dùng link tương đối và caption có ý nghĩa.
- Tài liệu học thuật trong `docs/template0-proposal` đến `docs/template3-testing` tuân thủ cấu trúc `index.md` và không đánh số mục thủ công (Pandoc tự đánh số).

## Sử dụng AI

- Khai báo trung thực AI hỗ trợ phân tích, thiết kế, code, test và tài liệu trong AI Log cá nhân tại `docs/ai-logs/`.
- Mỗi thành viên chịu trách nhiệm hiểu, giải thích, kiểm chứng và hiệu chỉnh sản phẩm của mình. Giữ nguyên tài liệu nguồn trên nhánh `archive/course-references`. Không tự điền Git identity hoặc tỷ lệ đóng góp cho thành viên khác.

## Tài liệu song ngữ

Khi sửa một tệp Markdown tiếng Việt, cập nhật tệp cùng đường dẫn trong `en/` và kiểm tra liên kết chuyển ngôn ngữ hai chiều. Ví dụ, [Pumo Lab](docs/guides/lab.md) có bản tiếng Anh tại `en/docs/guides/lab.md`. Các bản dịch liên kết với nhau và dùng chung ảnh gốc. Giữ nguyên ID, tên trường, lệnh và dữ kiện có ngày. Xem [phạm vi kiểm tra](docs/audit.md).
