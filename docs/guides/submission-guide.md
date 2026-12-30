**Tiếng Việt** · [English](../../en/docs/guides/submission-guide.md)

# Nộp bài

Báo cáo gốc ở `docs/`; output ở `build/reports/templateN/`; bộ nộp ở `submissions/templateN/1/` và `submissions/templateN/1.zip`. GroupID lấy từ `project.config.json`.

## Chuẩn bị công cụ

Template 0–2 dùng chung HTML offline và WeasyPrint **70.0** để xuất PDF khổ **Letter**, theo [mẫu trình bày (nhánh archive/course-references)](https://github.com/KimHuu2486/Pumo/blob/archive/course-references/references/9-Template0.pdf). Máy cần Pandoc, Fontconfig, Times New Roman và Arial thật (Regular, Bold, Italic, Bold Italic). Font được cài cho tài khoản người dùng; không đưa các file font vào repository. Nguồn font là [Microsoft Core Fonts](https://corefonts.sourceforge.net/), đi kèm [EULA](https://corefonts.sourceforge.net/eula.htm).

Môi trường PDF nằm riêng dưới `.tools/`, không tự cài khi build. Nếu cần thiết lập lại sau khi được phép cài phụ thuộc:

```sh
uv venv --python python3 .tools/reporting-venv
uv pip install --python .tools/reporting-venv/bin/python -r scripts/docs/requirements.lock
```

WeasyPrint cần các thư viện hệ thống Pango/Fontconfig; xem [hướng dẫn chính thức](https://doc.courtbouillon.org/weasyprint/v70.0/first_steps.html). Không tự cài hoặc nâng cấp thư viện hệ thống. Kiểm tra font hiện có bằng:

```sh
fc-match 'Times New Roman'
fc-match Arial
```

Template 3 xuất PDF A4 bằng Node, Playwright và Chromium. `PLAYWRIGHT_BROWSERS_PATH` có thể chỉ tới trình duyệt local và mặc định nhận `.tools/ms-playwright/`.

## Chuẩn bị nội dung và Git

Hoàn thiện các mục chính của từng đợt theo DOCX; giữ nguồn trong Markdown. Nhóm tự xác nhận tỷ lệ đóng góp, chữ ký, author mapping và AI Log của từng người. AI Log Template 0–2 dùng [bảng sáu cột](../ai-logs/templates/AIlog-template0.template.md) và ghi đúng đợt nộp.

Khi một đợt cấu hình `historyScope: "all-refs"`, bộ xuất đọc toàn bộ refs và HEAD **đã có trong máy**, bao gồm cả commit local chưa push. Trong `project.config.json` hiện tại, các đợt nộp dùng `historyScope: "range"` (`template0` bật `fromRoot: true` tới commit chốt đợt; các đợt sau tính từ `startRef` đến `endRef`). Mỗi commit được đếm một lần. Author chưa có trong `gitAuthors` được ghi rõ, không tự suy đoán MSSV. Số commit không thay thế đánh giá chất lượng đóng góp. Template 1 và Template 2 dùng cùng định dạng bảng thành viên và graph. Số đếm và graph của từng đợt lấy từ khoảng commit đã cấu hình.

Nếu có commit mới trên GitHub, bạn chủ động **fetch** trước lúc chốt bài. Fetch tải lịch sử và cập nhật remote-tracking refs; không merge vào branch đang làm. Chỉ cần pull/merge nếu muốn tích hợp cả nội dung mới. Bộ xuất không tự fetch, pull, commit, push hoặc tạo branch.

Các đợt dùng `historyScope: "range"` vẫn cần `startRef` loại trừ và `endRef` bao gồm, hoặc `fromRoot: true` cho đợt đầu. CLI `--from`, `--to`, `--from-root` chọn lại chế độ range; hồ sơ bị báo không khớp nếu chế độ xuất khác cấu hình đã chốt.

## Dựng ba báo cáo

Chạy từ project root (thay `template0` bằng `template1`, `template2` hoặc `template3` theo đợt nộp tương ứng):

```sh
python3 scripts/docs/report.py check --links
python3 scripts/docs/report.py build --template template0 --format html
python3 scripts/docs/report.py ai --template template0 --format html
python3 scripts/contributions/history.py --template template0 --format html
```

Ba bộ được đặt tên `report`, `ai-usage`, `commit-history`, mỗi bộ có Markdown và HTML. Git history hiển thị graph và thống kê tệp từ `git log --graph --all --stat`; các tùy chọn định dạng bổ sung chỉ cố định cách xuất, không lọc commit.

HTML của Template 0–2 dùng bìa, header/footer, bảng và kiểu chữ theo mẫu thầy. Mục lục đến cấp 4, thống nhất số mục/anchor với Markdown. PDF thêm dấu chấm dẫn và số trang thực tế; bìa/mục lục không có header/footer, nội dung bắt đầu trang 1. Phần graph Git dùng Letter ngang. Mở HTML offline được; tài liệu nguồn đính kèm nằm trong `assets/`, cần giữ cùng thư mục. Máy xem HTML cần có các font nêu trên; PDF nhúng font và phù hợp để đối chiếu bản in.

Có thể xuất riêng một PDF mà không cần dựng hai bộ còn lại:

```sh
python3 scripts/docs/report.py build --template template0 --format pdf
python3 scripts/docs/report.py ai --template template0 --format pdf
python3 scripts/contributions/history.py --template template0 --format pdf
```

`--format pdf` mặc định dựng lại Markdown và HTML trước rồi xuất PDF. `--format md` chỉ tạo Markdown. Markdown sinh ra dùng cú pháp Pandoc với heading ID; bố cục phụ thuộc trình xem. `--pdf-engine ENGINE` giữ lựa chọn Pandoc riêng cho engine đã được duyệt, không bảo đảm giống bản HTML/WeasyPrint.

## Kiểm tra và đóng ZIP

Đọc trực tiếp ba báo cáo từ bản nháp, kiểm tra bảng qua trang, hình ảnh, mục lục và thông tin nhóm trước khi đóng gói chính thức. Không cần bật `reviewConfirmed`; trường cấu hình này được giữ để tương thích metadata cũ, không phải điều kiện của `check` hoặc `zip`. Thay đổi cấu hình, nội dung, template/CSS hoặc refs/HEAD cần dựng lại bản xuất liên quan; snapshot ghi nhận nguồn, asset và refs/SHA để tránh đóng gói bản cũ.

```sh
python3 scripts/submission/package.py check --template template0
python3 scripts/submission/package.py zip --template template0 --pdf
```

Khi nội dung còn thiếu, tạo **ZIP bản nháp** để xem:

```sh
python3 scripts/submission/package.py zip --template template0 --pdf --draft
```

Hoặc dùng `pnpm submission:zip --draft` nếu pnpm đã có; package script này đã bật `--pdf`. ZIP chứa trực tiếp ba bộ Markdown/HTML/PDF và asset. Không có thư mục `1/` lồng thêm trong ZIP. Bỏ `--pdf` nếu chỉ muốn đóng gói các định dạng hiện có.

Công cụ dựng bộ mới trong vùng tạm rồi thay đúng thư mục `1/` và ZIP; giữ thư mục bên cạnh, có khôi phục bộ cũ khi lỗi. HTML/nguồn lỗi thời hoặc refs/HEAD khác snapshot sẽ bị từ chối khi xuất PDF, kể cả bản nháp. Không sửa trực tiếp bản sinh ra trong `submissions/`.

PDF giữ liên kết mục lục. Tài liệu đính kèm được liệt kê bằng đường dẫn tương đối để tra trong ZIP, tránh đường dẫn phụ thuộc máy tạo báo cáo. Bản HTML vẫn có liên kết mở asset.

TODO, AI Log trống, author chưa ánh xạ hoặc snapshot không hợp lệ khiến hồ sơ chưa sẵn sàng. `--draft` ghi rõ các điều kiện thiếu trong `DRAFT.txt`; nhóm tự kiểm tra nội dung và bản xuất trước khi nộp.

ZIP trên 20.000.000 byte chỉ được cảnh báo, không tự chia hoặc upload. Nhóm tự xử lý giới hạn 20 MB/file, tối đa 20 file và kiểm tra khôi phục khi chia ZIP theo Requirement. Không nộp link Drive; lịch nộp và GVTH xác nhận từ nguồn môn học.
