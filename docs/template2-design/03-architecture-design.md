# Thiết kế kiến trúc

## Cây phân rã hệ thống

Pumo gồm ứng dụng Web, API nghiệp vụ, các thư viện dùng chung và cơ sở dữ liệu PostgreSQL. Nhánh Web dùng chung mã React cho trình duyệt, PWA và ứng dụng di động đóng gói bằng Capacitor. Dưới nhánh API, mỗi module nghiệp vụ quản lý một schema cùng tên trong cơ sở dữ liệu `pumo`.

![Cây phân rã Pumo theo chiều dọc từ hệ thống đến thành phần và schema](assets/vn-38-decomposition.png)

[Cây phân rã dạng SVG](assets/vn-38-decomposition.svg)

## Kiến trúc mục tiêu theo mô hình C4

### Ngữ cảnh hệ thống (Context)

Người dùng quản lý tài chính cá nhân và duyệt các giao dịch do Pumi gợi ý. Kiểm duyệt viên dùng Mod Portal để quản lý tài khoản. SePay gửi biến động qua webhook và cung cấp lịch sử để Pumo đối soát các giao dịch còn thiếu.

![C4 Context của Pumo với hai tác nhân và bốn hệ thống bên ngoài](assets/vn-38-c4-context.png)

[Sơ đồ Context dạng SVG](assets/vn-38-c4-context.svg)

### Các khối triển khai (Container)

Web và ứng dụng di động gọi cùng một API qua HTTPS. API xử lý nghiệp vụ, chạy các tác vụ nền và đọc ghi PostgreSQL. Trong thiết kế mục tiêu, API dùng Google OAuth cho đăng nhập, Gemini để nhận diện nội dung cho Pumi, SePay để đồng bộ ví liên kết và dịch vụ email để gửi OTP, thông báo.

![C4 Container của Pumo với hai ứng dụng khách, API, PostgreSQL và các kết nối ngoài](assets/vn-38-c4-container.png)

[Sơ đồ Container dạng SVG](assets/vn-38-c4-container.svg)

Trong prototype, XePay mô phỏng cổng ngân hàng. Pumi đã tạo được nháp từ văn bản bằng bộ phân tích cục bộ. Nhận diện ảnh hóa đơn mẫu và đăng nhập Google được mô phỏng trên giao diện sandbox.

### Thành phần bên trong API (Component)

`Pumo.Api` triển khai theo kiến trúc **Modular Monolith**. Sáu module chạy trong cùng tiến trình và công bố hợp đồng qua project `Contracts`. Sơ đồ thể hiện các tương tác tiêu biểu. Chẳng hạn, khi người dùng xác nhận nháp Pumi hoặc ghi giao dịch mới cho một kỳ định kỳ, module tương ứng gọi Ledger để ghi sổ. Planning nhận sự kiện thay đổi tài chính và yêu cầu Notifications phát cảnh báo khi ngân sách đạt ngưỡng.

![C4 Component của Pumo.Api với sáu module nghiệp vụ và các luồng ghi sổ, cảnh báo, xác thực](assets/vn-38-c4-component.png)

[Sơ đồ Component dạng SVG](assets/vn-38-c4-component.svg)

Mỗi module có `DbContext` và migration riêng. Với thao tác liên quan đến nhiều module, các `DbContext` tham gia cùng một giao dịch PostgreSQL. Ví dụ, khi người dùng duyệt nháp Pumi, việc tạo bút toán trong Ledger và đánh dấu nháp đã ghi sổ cùng thành công hoặc cùng hoàn tác. Cách tổ chức này giữ trách nhiệm dữ liệu theo module và bảo đảm sổ giao dịch nhất quán khi một bước xử lý gặp lỗi.
