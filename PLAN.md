# Kế hoạch scaffold Pumo

## Thông tin đã duyệt

- Pumo, trợ lý Pumi; Nhập môn Công nghệ Phần mềm, CNTN2024, Nhóm 1.
- GroupID `1`; mỗi đợt xuất `submissions/templateN/1.zip`.
- Template 0 là giai đoạn hiện tại. Chỉ chuẩn bị cấu trúc và công cụ; nhóm tự viết nội dung học thuật.
- Thành viên và GitHub: 24120011 Nguyễn Đắc Nhất (`ncnhh`), 24120059 Trần Kim Hữu (`KimHuu2486`), 24120228 Phan Ngọc Thức (`pnthuc`), 24120502 Bùi Phương Nam (`Vodanhcc6`). Không tự điền Git author identity, tỷ lệ đóng góp hoặc chữ ký.

## Công việc

1. Tạo monorepo pnpm: React/TypeScript/Vite/Tailwind, ASP.NET Core/C# trên .NET 10, PostgreSQL 18/EF Core qua Npgsql và schema dùng ở phía web; module dự kiến chưa có nghiệp vụ.
2. Tạo bốn template theo DOCX; Template 0 đủ heading và placeholder, Template 1–3 chỉ skeleton. Không tự viết Use Case, ERD, Class Diagram, Test Case hoặc kết quả.
3. Tạo bốn AI Log Template 0 chỉ có định danh và biểu mẫu trống; chuẩn bị mẫu dùng chung cho các đợt sau.
4. Tạo handbook, GitHub templates, RTM, change log và ADR template; giữ nội dung ngắn và nghĩa vụ khai báo AI trung thực.
5. Dùng Python standard library cho file/Git/ZIP, Pandoc cho HTML mặc định; PDF chỉ khi có engine được chỉ định.
6. Tách kiểm tra cấu trúc, sẵn sàng nộp và cảnh báo dung lượng. ZIP trên 20.000.000 byte vẫn được tạo; không tự chia hoặc upload.
7. Thiết lập CI lint/typecheck/test/build, docs-check và build báo cáo thủ công; kiểm chứng bằng fixture an toàn, không ghi giả minh chứng.

## Ràng buộc

- Tài liệu AI được cung cấp thuộc Tư duy tính toán – CS10014; chỉ tham khảo trường khai báo tương thích, không coi lệnh cấm hoặc chế tài là quy định NMCNPM.
- Requirement và bốn DOCX NMCNPM là nguồn chính; proposal chỉ là draft. Phạm vi nghiệp vụ và phân nhóm chức năng chưa duyệt.
- Bảo toàn toàn bộ nguồn trong `references/`; không tự tải hoặc di chuyển nguồn.
- Script chỉ ghi trong output của dự án, xử lý đường dẫn an toàn; bản Markdown và HTML dùng cùng nguồn và assets.
- Mọi file code có documentation header. Dùng JSDoc, docstring hoặc XML documentation theo ngôn ngữ để mô tả chức năng, đầu vào và đầu ra.
- Dependency chỉ cài sau khi trình danh sách và được đồng ý; không tự cài PDF engine, tạo Git repository, commit, push hoặc sửa remote.

## Tiêu chí nghiệm thu

- Kiểm tra đủ cấu trúc, section, handbook, roster và AI Log; không tự đánh dấu nội dung hoàn thành.
- Kiểm thử ghép báo cáo, nguồn ảnh/link, dữ liệu thiếu, Git history/author mapping, output an toàn và ZIP vượt ngưỡng.
- Chạy lint/typecheck/test/build nếu công cụ có sẵn; ghi rõ phần chưa chạy và lý do.
- Xuất cây thư mục, liệt kê thay đổi và hạn chế thực tế. Hồ sơ chưa có nội dung/minh chứng thật phải thất bại ở kiểm tra sẵn sàng nộp.
