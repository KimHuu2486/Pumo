# Công cụ dự án

Chạy từ project root với Python 3.12 trở lên. Phần Python dùng standard library; Pandoc được tìm trong `.tools/pandoc/bin/` rồi đến PATH. HTML là mặc định. Luồng PDF từ Markdown cần engine được chọn; luồng in PDF từ HTML dùng Node, Playwright và Chromium đã cài. Các lệnh không tự cài công cụ.

- `docs/report.py`: kiểm tra section/link, xuất báo cáo và tổng hợp AI Log.
- `contributions/history.py`: đọc Git history thật theo author và phạm vi đã xác nhận.
- `submission/package.py`: kiểm tra sẵn sàng nộp, thay thư mục `9/` và tạo `9.zip` của từng đợt; `zip --pdf` in đủ ba PDF A4 trước khi đóng gói.
- `pdf_export.py`, `docs/print-pdf.mjs`: kiểm chứng snapshot HTML, in PDF bằng Chromium local không chạy JavaScript trang/không tải tài nguyên ngoài, rồi ghi nhận PDF trong snapshot.
- `check-documentation.mjs`, `check-documentation.py`: kiểm tra documentation trên source tự viết.
- `tests/`: fixture riêng cho công cụ; không phải hồ sơ hoặc minh chứng của nhóm.

Xem thao tác tại [hướng dẫn nộp bài](../docs/guides/submission-guide.md). `--help` mô tả tham số của từng CLI. Mã thoát `0` là thao tác thành công, `1` là dữ liệu/công cụ chưa hợp lệ, `2` là cú pháp CLI sai. Cảnh báo dung lượng không đổi mã thoát thành lỗi.

`--format md` chỉ xuất Markdown. Markdown ghép dùng heading ID riêng để liên kết đúng khi nhiều section có cùng tiêu đề. Raw HTML được giữ dưới dạng code, ảnh phải là tài nguyên local; không tự tải tài nguyên mạng.

`index.md` xác định thứ tự toàn bộ file nguồn, bao gồm các file con trong danh sách đánh số thụt lề. File con nằm trong thư mục cùng tên section chính và ngay sau section đó; không quét hoặc include ngầm. Kiểm tra vẫn bắt buộc tên/thứ tự section chính thức, chặn file trùng, symlink và đường dẫn ngoài template. Build báo cáo chính kiểm tra cấp heading để tránh mất heading cha hoặc sinh số mục dạng `3.0.1`.

`docs/templates/report.html` và `report.css` dùng chung cho HTML của Template 0–3. Metadata bìa nằm trong YAML đầu `report.md`, lấy từ cấu hình dự án. Pandoc tạo TOC và section numbers từ heading, không dùng CSS counter để đánh số mục. HTML nhúng CSS/ảnh để đọc offline; AI Usage và Git History giữ luồng xuất riêng không numbering. PDF tiếp tục dùng engine đã chọn.

`source-snapshot.json` ràng buộc artifact với nguồn, assets, template/CSS của HTML chính và phạm vi commit. Không sửa riêng bản xuất; sau khi sửa nguồn hoặc mốc nộp, build lại các báo cáo trước khi kiểm tra sẵn sàng. Đợt đầu có thể dùng `fromRoot: true` và `endRef` đã xác nhận; các đợt sau dùng `startRef` loại trừ và `endRef` bao gồm.

`pnpm submission:zip` đã bật xuất PDF. Sau khi build đủ ba HTML, thêm `--draft` để thử với hồ sơ còn thiếu. Mỗi lần đóng gói dựng thư mục và ZIP trong vùng tạm rồi thay đúng output GroupID; có rollback nếu xuất bản lỗi. Nếu rollback cũng lỗi, giữ backup và báo đường dẫn, không xóa bản cũ. ZIP chứa nội dung trực tiếp của thư mục GroupID, không lồng thêm một cấp thư mục.

Kiểm tra link bỏ qua các thư mục output dưới `submissions/templateN/`, nhưng vẫn kiểm tra README được duy trì trong `submissions/`. Chạy kiểm thử PDF thật khi có Node và Chromium local trong `.tools/ms-playwright/`; môi trường không có browser bỏ qua test tích hợp này, không tự tải browser.
