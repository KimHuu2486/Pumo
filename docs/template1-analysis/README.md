# Requirements Analysis

Bản nháp Template 1 (Phân tích yêu cầu) của Nhóm 1. [index.md](index.md) xác định thứ tự ghép báo cáo. Năm mục chính giữ heading cấp 1; các subsection ở file riêng trong thư mục cùng tên với mục chính.

| Mục                              | File hoặc thư mục                                                   | Heading mở đầu |
| -------------------------------- | ------------------------------------------------------------------- | -------------- |
| 1. Bảng đánh giá thành viên      | `01-member-assessment.md`                                           | H1             |
| 2. Mô tả bài toán                | `02-problem-description.md`                                         | H1             |
| 3.1 Stakeholder                  | `03-requirements-overview/01-stakeholders.md`                       | H2             |
| 3.2 Đặc tả yêu cầu chức năng     | `03-requirements-overview/02-functional-requirements.md`            | H2             |
| 3.3 Đặc tả yêu cầu phi chức năng | `03-requirements-overview/03-non-functional-requirements.md`        | H2             |
| 4.1 Mô hình Use Case             | `04-requirements-specification/01-use-case-diagram.md`              | H2             |
| 4.2 Đặc tả Use Case              | `04-requirements-specification/02-use-case-specifications.md`       | H2             |
| 4.2.1–4.2.45 Use Case            | `04-requirements-specification/use-case-01.md` đến `use-case-45.md` | H3             |
| 5. Bản mẫu (Prototype)           | `05-prototype/`                                                     | H2             |

Mục 3.2 dùng mã `FR-<nhóm>-<nn>`; mục 3.3 dùng mã `NFR-<nn>`. Các nhóm chức năng được trình bày trong cùng file yêu cầu chức năng, không tạo heading theo Epic. Mỗi Use Case có một file riêng; số mục `4.2.x` được sinh theo thứ tự trong `index.md`, không phải mã nghiệp vụ của Use Case.

Mục 3.2 dùng một bảng với ba cột `Nhóm chức năng`, `Chức năng`, `Chi tiết`. Lặp lại tên nhóm ở mỗi dòng nguồn; bộ xuất gộp các ô nhóm liên tiếp có cùng tên. Trong ô Chi tiết, bắt đầu mỗi ý bằng dấu `- `, ví dụ `- Ý thứ nhất. - Ý thứ hai.`; bản HTML/PDF chuyển các ý này thành danh sách, với độ rộng cột lần lượt 18%, 24%, 58%. Không dùng dấu gạch ngang đứng riêng để nối câu trong ô này vì nó được hiểu là dấu tách ý. Mục 3.3 dùng danh sách lồng nhau: mỗi nhóm NFR là một mục in đậm, từng yêu cầu là một mục con.

Danh mục hiện có 45 Use Case thuộc năm nhóm, với mã theo quy ước `U<nhóm><nn>`. Các Use Case U201–U212, U301–U309, U401–U407 và U501–U506 đã có đặc tả chi tiết. Các Use Case còn lại có mã, tên và tóm tắt. Những trường đặc tả khác còn để `TODO`. Heading thể hiện mục tiêu nghiệp vụ; giữ tên file để các liên kết không phụ thuộc tên heading. Không suy ra mã Use Case từ vị trí file trong mục lục.

## Thêm Use Case mới

1. Tạo file tiếp theo, ví dụ `04-requirements-specification/use-case-46.md`, theo [mẫu Use Case](use-cases/use-case.template.md). Dùng heading cấp 3 là tên mục tiêu nghiệp vụ và điền mã đã chốt vào bảng.
2. Thêm một dòng dưới mục **4.2 Đặc tả Use Case** trong `index.md`, cùng cấp thụt lề với 45 dòng hiện tại. Không đặt dòng này sau mục 5:

   ```markdown
         46. [Tên Use Case](04-requirements-specification/use-case-46.md)
   ```

3. Liên kết từ một file Use Case đến file khác bằng đường dẫn tương đối, ví dụ `[Tên Use Case](use-case-46.md)`. Trong `index.md`, dùng đường dẫn từ thư mục chứa `index.md` như ví dụ trên. Các liên kết này được chuyển thành anchor của báo cáo khi ghép.
4. Chạy kiểm tra rồi dựng lại báo cáo:

   ```sh
   python3 -B scripts/docs/report.py check --links
   python3 -B scripts/docs/report.py build --template template1 --format html
   ```

File mới phải có trong `index.md` để được ghép và liên kết trong bản xuất. Chỉ tạo file trên đĩa chưa đưa nó vào báo cáo. Không cần sửa renderer hoặc thiết lập giới hạn số lượng Use Case.

## Khi cộng tác

- Phân công theo subsection hoặc Use Case; cập nhật `index.md` khi thêm, bớt hoặc đổi thứ tự file.
- Không lặp heading cấp 1 trong file con, không bỏ qua cấp heading và không gõ số mục vào heading.
- Dùng heading riêng cho từng Use Case. Ưu tiên liên kết theo đường dẫn file, không ghi anchor viết tay vào heading; bộ đọc GFM không hỗ trợ cú pháp này. Bộ xuất tự tạo anchor và chuyển liên kết đến file thành liên kết nội bộ của báo cáo.
- Lưu ảnh trong `assets/`; đường dẫn tính từ file đang viết, ví dụ `../assets/use-case-01.png` từ file Use Case. Không dùng HTML thô.
- Không đưa file mẫu vào `index.md` hoặc liên kết đến file mẫu từ nội dung báo cáo.
- Bảng đánh giá cần nhóm xác nhận tỷ lệ và chữ ký. TODO là nội dung chưa hoàn thành; không điền trước kết quả hoặc mô hình chưa duyệt.

Xem [hướng dẫn nộp bài](../guides/submission-guide.md) và cập nhật [AI Log](../ai-logs/README.md) trước khi nộp.
