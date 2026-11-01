# Requirements Analysis

Bản nháp Template 1 (Phân tích yêu cầu) của Nhóm 9. [Thứ tự báo cáo](index.md) là danh sách file được ghép, không phải mục lục viết tay. Năm file section gốc giữ heading cấp 1; nội dung lớn nằm trong thư mục cùng tên (bỏ `.md`), mỗi file con bắt đầu bằng heading đúng cấp thụt lề của nó trong `index.md`.

| Mục                         | File / thư mục                                               | Heading mở đầu | Phụ trách                      |
| --------------------------- | ------------------------------------------------------------ | -------------- | ------------------------------ |
| 1. Bảng đánh giá thành viên | `01-member-assessment.md`                                    | H1             | Cả nhóm xác nhận               |
| 2. Mô tả bài toán           | `02-problem-description.md`                                  | H1             | Bùi Phương Nam                 |
| 3.1 Stakeholder             | `03-requirements-overview/01-stakeholders.md`                | H2             | Bùi Phương Nam, Phan Ngọc Thức |
| 3.2.1 Yêu cầu chức năng     | `03-requirements-overview/04..08-fr-*.md` (mỗi Epic 1 file)  | H4             | Chủ Epic tương ứng             |
| 3.2.2 Yêu cầu phi chức năng | `03-requirements-overview/09-non-functional-requirements.md` | H3             | Bùi Phương Nam, Phan Ngọc Thức |
| 4.1 Sơ đồ Use Case          | `04-requirements-specification/01-use-case-diagram.md`       | H2             | Cả nhóm                        |
| 4.2 Đặc tả Use Case         | `04-requirements-specification/03..07-uc-*.md`               | H3 (UC là H4)  | Chủ Epic tương ứng             |
| 5. Bản mẫu (Prototype)      | `05-prototype/01..05-*.md`                                   | H2             | Chủ Epic, UI do Nhất và Hữu    |

Chủ Epic: 1 — Nguyễn Đắc Nhất; 2 — Bùi Phương Nam; 3, 4 — Phan Ngọc Thức; 5 — Trần Kim Hữu.

Quy ước mã (cần cả nhóm chốt):

- Yêu cầu chức năng `FR-<nhóm>-<nn>`, quy định `QĐ-<nhóm>-<nn>`, biểu mẫu `BM-<nhóm>-<nn>`, yêu cầu phi chức năng `NFR-<nn>`.
- Use Case `U<nhóm><nn>` (ví dụ `U201`); mỗi Use Case là một heading cấp 4 kèm bảng theo [mẫu đặc tả Use Case](use-cases/use-case.template.md). File mẫu không nằm trong `index.md` nên không được ghép vào báo cáo; không liên kết tới nó từ các section.

Khi cộng tác:

- Chỉ sửa file thuộc Epic mình phụ trách; chỉ đổi `index.md` khi thêm, bớt hoặc đổi thứ tự file.
- Không lặp heading cấp 1 trong file con, không bỏ qua cấp heading, không gõ số mục vào heading.
- Lưu ảnh trong `assets/`; đường dẫn tính từ file đang viết, ví dụ `../assets/uc-wallets.png` trong file con. Không dùng HTML thô.
- Giữ ranh giới Epic: phần hạn mức, quỹ chưa phân bổ, cảnh báo ngân sách và thống kê thuộc nhóm 3, không đặc tả trong nhóm 2.

Bảng đánh giá cần nhóm xác nhận tỷ lệ và chữ ký. TODO là nội dung chưa hoàn thành; không điền trước kết quả hoặc mô hình chưa duyệt. Xem [hướng dẫn nộp bài](../guides/submission-guide.md) và cập nhật [AI Log](../ai-logs/README.md) trước khi nộp.
