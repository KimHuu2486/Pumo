# Nộp bài

Báo cáo gốc ở `docs/`; output ở `build/reports/templateN/`; artifact nộp ở `submissions/templateN/9.zip`. GroupID lấy từ `project.config.json`, hiện là `9`.

1. Hoàn thành section theo DOCX, tỷ lệ và chữ ký thật; mỗi thành viên cập nhật AI Log, bằng chứng và author mapping.
2. Xác nhận phạm vi `startRef`, `endRef` cho đợt. Ví dụ `START_REF`, `END_REF` dưới đây phải thay bằng tag/SHA thật đã được nhóm chốt.
3. Chạy từ root:

```sh
python3 scripts/docs/report.py check --links
python3 scripts/docs/report.py build --template template0 --format html
python3 scripts/docs/report.py ai --template template0 --format html
python3 scripts/contributions/history.py --template template0 --from START_REF --to END_REF
```

HTML là mặc định và cần Python 3, Pandoc. Báo cáo chính có thể xuất riêng từng định dạng:

```sh
python3 scripts/docs/report.py build --template template0 --format md
python3 scripts/docs/report.py build --template template0 --format html
python3 scripts/docs/report.py build --template template0 --format pdf
```

Mỗi lần build đều ghi `report.md` với số mục và mục lục liên kết đến cấp 4. HTML dùng cùng số mục và anchor; PDF mặc định được in A4 từ HTML bằng Node, Playwright và Chromium đã cài, đồng thời tạo lại `report.md`, `report.html` và cập nhật snapshot. Xuất riêng `report.pdf` không yêu cầu có AI Usage hoặc Git History và không tạo ZIP. Không tự cài công cụ nếu môi trường còn thiếu.

Markdown sinh ra dùng cú pháp Pandoc với ID heading tường minh. Trình xem cần hỗ trợ cú pháp này để liên kết đến đúng heading; bố cục Markdown phụ thuộc trình xem, không giống hoàn toàn bản HTML hoặc PDF A4.

Luồng PDF qua engine Pandoc vẫn là lựa chọn riêng; chỉ dùng engine đã có và đã được nhóm duyệt:

```sh
python3 scripts/docs/report.py build --template template0 --format pdf --pdf-engine ENGINE
```

HTML của cả bốn template dùng chung bìa, CSS local và TOC đến heading cấp 4 để hiển thị cả các nhóm chức năng của Template 0. Số mục trong TOC và nội dung lấy từ cùng cấu trúc đã đánh số với Markdown; bìa, mục lục và các báo cáo AI Usage/Git History không tham gia numbering của nội dung chính. Danh sách thành viên và thông tin bìa lấy từ `project.config.json`. Mở `report.html` trực tiếp khi offline; ảnh được nhúng, các tài liệu nguồn đính kèm nằm trong `assets/` nên cần giữ cùng thư mục.

In từ trình duyệt với khổ A4, tỷ lệ 100%; tắt header/footer tự thêm của trình duyệt để tránh lặp với thông tin báo cáo. CSS có ngắt trang và số trang ở lề dưới trên trình duyệt hỗ trợ CSS paged media; kiểm tra Print Preview trước khi lưu/in. Luồng PDF qua engine là lựa chọn riêng, không bảo đảm có bố cục giống bản HTML in từ trình duyệt.

4. Kiểm tra `report`, `ai-usage`, `commit-history` ở cả Markdown và HTML/PDF, kèm assets. Đọc trực tiếp bản trình bày, đối chiếu nguồn rồi mới đặt `reviewConfirmed: true` cho đúng đợt. Không bật để bỏ qua nội dung còn thiếu.

   Sau khi đổi `reviewConfirmed`, build lại để cập nhật trạng thái bản nháp trên bìa và snapshot. Sửa template/CSS cũng cần build lại; kiểm tra sẵn sàng sẽ phát hiện bản HTML dùng nguồn trình bày cũ.

5. Kiểm tra sẵn sàng và đóng gói. Để có đủ Markdown, HTML và PDF A4 cho cả ba báo cáo:

```sh
python3 scripts/submission/package.py check --template template0
python3 scripts/submission/package.py zip --template template0 --pdf
```

`--pdf` dùng Playwright và Chromium đã cài để in từ ba HTML hiện tại; không cần engine Pandoc hoặc cài thêm công cụ. HTML và nguồn phải khớp snapshot, kể cả khi dùng `--draft`; thiếu công cụ hoặc bản xuất cũ sẽ báo lỗi và giữ nguyên bộ nộp trước đó. Có thể chỉ rõ browser đã cài bằng `PLAYWRIGHT_BROWSERS_PATH`; repo tự nhận bản local trong `.tools/ms-playwright/` nếu biến này chưa được đặt.

PDF giữ liên kết mục lục; tài liệu đính kèm được liệt kê bằng đường dẫn tương đối ở cuối PDF để tra trong ZIP, tránh link phụ thuộc đường dẫn máy tạo báo cáo. Bản HTML vẫn có link mở trực tiếp các tài liệu trong `assets/`.

Lệnh trên dựng bộ mới trong vùng tạm, kiểm tra ZIP rồi thay toàn bộ `submissions/template0/9/` và ghi đè `submissions/template0/9.zip`. File cũ không còn trong bộ mới sẽ bị loại khỏi đúng thư mục `9/`; các thư mục bên cạnh được giữ nguyên. Nếu bước thay thế lỗi, công cụ khôi phục bộ cũ; nếu khôi phục không thành công, nó giữ backup ở đường dẫn được báo để xử lý.

Để thử với bản nháp còn TODO:

```sh
pnpm submission:zip --draft
```

Package script này đã bật `--pdf`. Nếu chỉ cần đóng gói các định dạng đang có, có thể gọi script Python bỏ `--pdf`; thao tác vẫn thay lại thư mục và ZIP. PDF được đặt tên `report.pdf`, `ai-usage.pdf`, `commit-history.pdf`; không tự lấy các file `print-preview*.pdf`.

TODO, AI Log trống, author chưa ánh xạ hoặc review chưa xác nhận khiến hồ sơ chưa sẵn sàng. `--draft` ghi rõ các điều kiện còn thiếu trong `DRAFT.txt`, không phải bản đủ điều kiện nộp. Việc xuất PDF không thay thế review nội dung và không tự đặt `reviewConfirmed`.

ZIP trên 20.000.000 byte chỉ được cảnh báo, không bị chặn và không tự chia/upload. Trước khi nộp, nhóm xử lý giới hạn 20 MB/file bằng công cụ chia ZIP nếu cần, kiểm tra khôi phục và số file tối đa 20 theo Requirement. Không nộp link Drive. Lịch nộp và GVTH phải xác nhận từ nguồn môn học.
