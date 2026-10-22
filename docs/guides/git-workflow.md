# Quy trình Git

Nhận Issue trên Trello/Jira, xác định sản phẩm và tiêu chí hoàn thành. Mỗi thành viên tham gia đủ phân tích, thiết kế, lập trình, kiểm thử và viết báo cáo; có thể chia theo chức năng, không chia mỗi người một giai đoạn.

Ví dụ thao tác sau khi nhóm đã có repository và remote:

```sh
git status
git switch main
git pull --ff-only
git switch -c docs/21-auth-use-case
```

Kiểm tra working tree trước khi đổi nhánh; giữ thay đổi đang làm. Thực hiện một phạm vi liên quan, cập nhật tài liệu, AI Log và bằng chứng. Chạy kiểm tra phù hợp rồi tạo PR theo [hướng dẫn](pull-request-guide.md). Không force push lên `main`; merge qua PR đã review. Không đưa secrets, `node_modules` hoặc output build vào commit.
