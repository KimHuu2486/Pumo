# Commit convention

Dùng `<type>(<scope>): <mô tả tiếng Việt có dấu>`. Một commit tương ứng một thay đổi logic; tránh “update”, “done”, “sửa code”.

| Type     | Mục đích            |
| -------- | ------------------- |
| feat     | Thêm tính năng      |
| fix      | Sửa lỗi             |
| docs     | Cập nhật tài liệu   |
| refactor | Tái cấu trúc        |
| test     | Cập nhật kiểm thử   |
| chore    | Bảo trì, cấu hình   |
| ci       | CI/CD               |
| build    | Hệ thống build      |
| perf     | Cải thiện hiệu năng |

Scope dùng khu vực thực tế như `auth`, `wallets`, `transactions`, `budgets`, `recurring`, `pumi`, `web`, `api`, `docs`.

```sh
git diff
git add docs/template1-analysis/04-requirements-specification.md
git diff --cached
git commit -m "docs(analysis): bổ sung đặc tả use case đăng nhập"
```

Chỉ commit khi nội dung đúng với mô tả và đã kiểm tra. Không bắt buộc khai báo AI trong tiêu đề; ghi trung thực tại [AI Log](../ai-logs/README.md).
