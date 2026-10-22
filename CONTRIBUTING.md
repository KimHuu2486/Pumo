# Đóng góp

Đọc [kế hoạch](PLAN.md) và [handbook](docs/guides/README.md) trước khi sửa. Hiện tại là Template 0; phạm vi nghiệp vụ còn chờ phê duyệt, không suy ra yêu cầu từ tên thư mục module.

Quy trình chung là Issue → branch → thay đổi → kiểm tra → commit → PR → review/merge:

1. Tạo hoặc nhận Issue, xác định phạm vi và tiêu chí nghiệm thu; dùng template bug, feature hoặc documentation phù hợp.
2. Tạo branch công việc theo [quy tắc đặt tên](docs/guides/branch-naming.md) và [quy trình Git](docs/guides/git-workflow.md), bảo toàn thay đổi đang làm.
3. Thực hiện phạm vi nhỏ, cập nhật tài liệu và AI Log liên quan. Tuân thủ [code style](docs/guides/code-style.md) và [documentation style](docs/guides/documentation-style.md): file code có header trách nhiệm, hàm có mô tả, tham số và giá trị trả về.
4. Chạy lint, typecheck, test, build và docs:check; chạy test:e2e khi sửa giao diện. Ghi lệnh và kết quả thực tế theo [hướng dẫn kiểm thử](docs/guides/testing-guide.md).
5. Đọc lại diff, chọn đúng file rồi commit theo [commit convention](docs/guides/commit-convention.md); tránh thay đổi không liên quan.
6. Mở PR liên kết Issue, mô tả lý do, phạm vi, kiểm chứng và hạn chế theo [hướng dẫn PR](docs/guides/pull-request-guide.md).
7. Reviewer kiểm tra, tác giả xử lý góp ý; chỉ merge khi review và kiểm tra bắt buộc đạt.

Không commit secret, node_modules, output sinh ra hoặc khai giả minh chứng. Giữ nguyên nguồn trong `references/`. Ghi lại AI đã sử dụng trong AI Log cá nhân theo [hướng dẫn AI](docs/guides/ai-usage-guide.md); nhóm tự xác nhận nội dung, đóng góp và chữ ký. Không tự điền Git identity hoặc tỷ lệ đóng góp cho thành viên khác.
