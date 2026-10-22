# Đóng góp

Xem [thành viên](members.md). Mỗi người cần bằng chứng phân tích, thiết kế, lập trình, kiểm thử và viết báo cáo qua Git, Trello/Jira và sản phẩm tương ứng. Số commit không phản ánh đầy đủ chất lượng.

Nhóm xác nhận `startRef`, `endRef` và ánh xạ Git author name/email trong `project.config.json`. Khoảng mặc định là `(startRef, endRef]`; dùng `--from-root` khi đợt bao gồm lịch sử từ đầu. Không đoán email từ GitHub username.

```sh
python3 scripts/contributions/history.py --template template0 --from START_REF --to END_REF
```

Chạy từ root. Đầu ra ở `build/reports/template0/commit-history.md` và `.html`; HTML cần Pandoc. Các file `templateN-commit-history.md` tại đây chỉ là mẫu rà soát, không phải lịch sử đã trích xuất. Gắn minh chứng Issue/PR/Trello/Jira cho từng giai đoạn và kiểm tra author chưa ánh xạ trước khi xác nhận.
