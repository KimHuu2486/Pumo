# Features

UI prototype được chia theo luồng sử dụng:

- `auth`: đăng nhập tài khoản demo qua input thực.
- `overview`: tổng quan tài sản, ví nguồn và mức dùng ngân sách.
- `wallets`: nguồn tiền thủ công, ghi chi có xem trước, lịch sử, bộ lọc và chi tiết chỉ đọc.
- `budgets`: ngân sách kỳ mẫu và bổ sung tiền cho Ăn uống.
- `reports`: khoảng ngày, tổng thu/chi, biểu đồ SVG và mở lịch sử theo mục đích hoặc loại giao dịch.

Các màn đọc cùng snapshot từ `app/PrototypeProvider.tsx`. Draft, lỗi và dialog là state của UI; phép tính và validation nghiệp vụ nằm trong `app/domain`, đọc/ghi cục bộ nằm trong `app/data`. Bộ lọc lịch sử và khoảng báo cáo đi theo hash query để giữ ý nghĩa khi mở link hoặc Back/Forward.

Đây là các đoạn luồng demo trong [đặc tả đã duyệt](../../../../docs/plans/frontend-prototype-spec.md), không phải triển khai đầy đủ các Use Case. Control ngoài phạm vi hiển thị lý do chưa khả dụng.
