# Viết tài liệu

Handbook dùng tiếng Việt ngắn gọn; giữ thuật ngữ kỹ thuật và identifier tiếng Anh. Mỗi file phụ trách một section; tên Markdown dùng `kebab-case` có số thứ tự cho report sections. Đặt ảnh trong `assets/`, dùng link tương đối và caption có ý nghĩa.

Bổ sung section vào `index.md` theo đúng thứ tự nếu thay đổi cấu trúc được duyệt. Năm file chính của Template 0–2 và bốn file chính của Template 3 giữ nguyên tên và thứ tự bắt buộc; mỗi file giữ một heading cấp 1. Có thể chia nội dung vào thư mục cùng tên file chính, bỏ `.md`, rồi liệt kê từng file con ngay sau mục chính bằng danh sách đánh số thụt lề trong `index.md`. File không được liệt kê sẽ không tự được ghép.

File con dùng heading cấp 2 trở xuống; không lặp heading cha hoặc bỏ qua cấp, ví dụ từ H1 đi thẳng tới H3. Không viết số mục thủ công trong heading nguồn: công cụ báo cáo sinh số mục và anchor từ cùng cấu trúc theo `index.md` cho cả bốn template. Markdown và HTML có mục lục đến cấp 4, bao gồm các nhóm chức năng dưới mục danh sách chức năng của Template 0; PDF mặc định được in từ HTML nên kế thừa mục lục và số mục đó.

Markdown sinh ra dùng cú pháp Pandoc với ID heading tường minh để giữ đích liên kết nhất quán với HTML. Khi xem Markdown, dùng trình xem hỗ trợ cú pháp này; font, cách hiển thị bảng và phân trang phụ thuộc trình xem, không phải bố cục Letter của PDF Template 0–2 hoặc A4 của Template 3.

Link và ảnh luôn tính từ file đang viết: `assets/confirmation-flow.png` ở file gốc hoặc `../assets/confirmation-flow.png` ở file con một cấp. Chỉ thêm link khi đích có thật; link tới file Markdown khác trong báo cáo yêu cầu file đích cũng có trong `index.md`.

Dùng TODO rõ công việc còn thiếu; không bịa nội dung học thuật, tiến độ, chữ ký, tỷ lệ hoặc kết quả test. Giữ nội dung chính trong Markdown rồi xuất từ cùng nguồn; không sửa riêng HTML/PDF. Trích nguồn ngay gần nội dung sử dụng.

```sh
python3 scripts/docs/report.py check --links
python3 scripts/docs/report.py build --template template0 --format html
```

Đọc lại bản render, bảng, ảnh và thứ tự section từ bản nháp trước khi đóng gói chính thức; không cần bật `reviewConfirmed`. Không thêm ngày khởi tạo, commit tạo file hoặc lời kể về AI trong báo cáo; khai báo AI tại [hệ thống AI Usage](../ai-logs/README.md).

Template 0–2 dùng chung `scripts/docs/templates/template0.html` và `template0.css` theo mẫu thầy: font Times New Roman, khổ Letter, TOC đến cấp 4 và số trang thực tế do WeasyPrint 70.0 tính; riêng Template 3 xuất PDF khổ A4 bằng Chromium. Giữ bố cục trong renderer/CSS, không chèn số mục hoặc khoảng trắng để căn trang vào Markdown nguồn.
