# Công cụ dự án

Chạy từ project root với Python 3.12 trở lên. Công cụ chỉ dùng Python standard library; Pandoc được tìm trong `.tools/pandoc/bin/` rồi đến PATH. HTML là mặc định, PDF cần engine đã được nhóm duyệt. Các lệnh không tự cài công cụ.

- `docs/report.py`: kiểm tra section/link, xuất báo cáo và tổng hợp AI Log.
- `contributions/history.py`: đọc Git history thật theo author và phạm vi đã xác nhận.
- `submission/package.py`: kiểm tra sẵn sàng nộp và tạo `9.zip` của từng đợt.
- `check-documentation.mjs`, `check-documentation.py`: kiểm tra documentation trên source tự viết.
- `tests/`: fixture riêng cho công cụ; không phải hồ sơ hoặc minh chứng của nhóm.

Xem thao tác tại [hướng dẫn nộp bài](../docs/guides/submission-guide.md). `--help` mô tả tham số của từng CLI. Mã thoát `0` là thao tác thành công, `1` là dữ liệu/công cụ chưa hợp lệ, `2` là cú pháp CLI sai. Cảnh báo dung lượng không đổi mã thoát thành lỗi.

`--format md` chỉ xuất Markdown. Markdown ghép dùng heading ID riêng để liên kết đúng khi nhiều section có cùng tiêu đề. Raw HTML được giữ dưới dạng code, ảnh phải là tài nguyên local; không tự tải tài nguyên mạng.

`source-snapshot.json` ràng buộc artifact với nguồn, assets và phạm vi commit. Không sửa riêng bản xuất; sau khi sửa nguồn hoặc mốc nộp, build lại các báo cáo trước khi kiểm tra sẵn sàng. Đợt đầu có thể dùng `fromRoot: true` và `endRef` đã xác nhận; các đợt sau dùng `startRef` loại trừ và `endRef` bao gồm.
