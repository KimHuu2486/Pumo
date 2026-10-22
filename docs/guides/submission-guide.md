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

HTML là mặc định và cần Python 3, Pandoc. Không cần cài PDF engine để xuất HTML. Nếu chọn PDF, chỉ dùng engine đã có và đã được nhóm duyệt:

```sh
python3 scripts/docs/report.py build --template template0 --format pdf --pdf-engine ENGINE
```

4. Kiểm tra `report`, `ai-usage`, `commit-history` ở cả Markdown và HTML/PDF, kèm assets. Đọc trực tiếp bản trình bày, đối chiếu nguồn rồi mới đặt `reviewConfirmed: true` cho đúng đợt. Không bật để bỏ qua nội dung còn thiếu.
5. Kiểm tra sẵn sàng và đóng gói:

```sh
python3 scripts/submission/package.py check --template template0
python3 scripts/submission/package.py zip --template template0
```

TODO, AI Log trống, author chưa ánh xạ hoặc review chưa xác nhận khiến hồ sơ chưa sẵn sàng. `--draft` chỉ dùng thử đóng gói chưa sẵn sàng, không phải bản đủ điều kiện nộp.

ZIP trên 20.000.000 byte chỉ được cảnh báo, không bị chặn và không tự chia/upload. Trước khi nộp, nhóm xử lý giới hạn 20 MB/file bằng công cụ chia ZIP nếu cần, kiểm tra khôi phục và số file tối đa 20 theo Requirement. Không nộp link Drive. Lịch nộp và GVTH phải xác nhận từ nguồn môn học.
