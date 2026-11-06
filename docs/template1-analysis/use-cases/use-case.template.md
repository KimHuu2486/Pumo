# Mẫu đặc tả Use Case

Tạo một file riêng cho mỗi Use Case trong `04-requirements-specification/`. File bắt đầu bằng heading cấp 3; thay số và tên cho phù hợp. Đăng ký file trong `index.md` dưới mục Đặc tả Use Case, cùng cấp thụt lề với các Use Case hiện có. Số thứ tự trong mục lục được sinh khi build, không gõ vào heading.

```markdown
### Use Case 21

| Thuộc tính              | Nội dung |
| ----------------------- | -------- |
| Use case ID             | TODO     |
| Tên Use Case            | TODO     |
| Tóm tắt                 | TODO     |
| Tác nhân                | TODO     |
| Điều kiện tiên quyết    | TODO     |
| Kết quả                 | TODO     |
| Kịch bản chính          | TODO     |
| Kịch bản phụ            | TODO     |
| Ràng buộc phi chức năng | TODO     |
```

Giữ tên file ổn định khi đổi tên Use Case; không thêm anchor viết tay vào heading. Đặt mã nghiệp vụ trong ô Use case ID sau khi nhóm chốt; tên file và số mục không tự xác định mã nghiệp vụ. Trong cùng thư mục, có thể liên kết đến một Use Case khác bằng `[Tên Use Case](use-case-21.md)`; file đích phải được đăng ký trong `index.md`.
