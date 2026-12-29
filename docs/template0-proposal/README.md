# Project Proposal

Đây là bản nháp để nhóm đọc, chỉnh sửa và chịu trách nhiệm. [Thứ tự báo cáo](index.md) là danh sách file được ghép, không phải mục lục viết tay. Năm file section gốc giữ heading cấp 1; nội dung lớn nằm trong thư mục cùng tên, dùng heading cấp 2–4.

| Nội dung                         | Nguồn và tình trạng                                                               |
| -------------------------------- | --------------------------------------------------------------------------------- |
| Đánh giá thành viên              | Danh tính theo `project.config.json`; tỷ lệ và chữ ký để trống.                   |
| Phát biểu bài toán               | Word proposal, Phần I — mục 1; môi trường và ràng buộc còn TODO.                  |
| Giải pháp và danh mục chức năng  | Word, Phần I — mục 2, 3, 6 và Phần II; chưa chốt phạm vi.                         |
| Tình huống và sản phẩm liên quan | Word, Phần I — mục 4, 5; chưa kiểm chứng các con số, nhận định.                   |
| Kiến trúc, phần cứng             | Chỉ giữ vai trò backend/AI đã nêu trong Word; phần thiết kế và cấu hình còn TODO. |
| Kế hoạch, nhân sự, lịch, chi phí | Dàn ý theo DOCX chính thức; Word chưa có nội dung để điền.                        |

Nguồn ưu tiên: [Requirement](https://github.com/KimHuu2486/Pumo/blob/archive/course-references/references/Requirement.txt), [DOCX Template 0](https://github.com/KimHuu2486/Pumo/blob/archive/course-references/references/Template0-ProjectProposal.docx), rồi [Word proposal](https://github.com/KimHuu2486/Pumo/blob/archive/course-references/references/%5BNMCNPM%20-%20CNTN2024%20-%20Nh%C3%B3m%201%5D%20B%E1%BA%A3n%20Propose%20D%E1%BB%B1%20%C3%81n_%20V%C3%AD%20Nh%E1%BB%8F.docx). Giữ nguyên tài liệu gốc; dùng Pumo, Pumi và Nhóm 9 trong bản nháp. Các phần còn thiếu được ghi TODO, không suy ra quyết định từ scaffold.

Khi cộng tác:

- Sửa file nội dung liên quan; chỉ đổi `index.md` khi thêm, bớt hoặc đổi thứ tự file.
- Liệt kê file con ngay sau file chính tương ứng trong `index.md`. Thư mục con lấy cùng tên file chính, bỏ `.md`; không có cơ chế include ngầm hoặc tự quét thư mục.
- Không lặp heading cấp 1 trong file con, không bỏ qua cấp heading và không gõ số mục vào heading.
- Lưu ảnh trong `assets/`; đường dẫn link và ảnh tính từ file đang viết, ví dụ `../assets/figure.png` trong file con. Chỉ liên kết ảnh có thật.

Bảng đánh giá cần nhóm xác nhận tỷ lệ và chữ ký. Không điền trước kết quả hoặc mô hình chưa duyệt. Mỗi thành viên tham gia phân tích, thiết kế, lập trình, kiểm thử và viết báo cáo.

Build HTML bằng công cụ hiện tại theo [hướng dẫn nộp bài](../guides/submission-guide.md). Kết quả tại `build/reports/template0/report.html`, kèm `report.md` cùng nguồn. Bìa và mục lục không được đánh số; số mục nội dung và TOC do Pandoc tạo.

Trước khi nộp, nhóm cần xử lý cách tính nhóm chức năng, hoàn thiện TODO và user stories, kiểm chứng các nhận định từ Word, xác nhận guideline AI của NMCNPM và cập nhật [AI Log](../ai-logs/README.md). Không dùng bản nháp này như báo cáo đã được duyệt.
