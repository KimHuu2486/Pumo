## Chi phí

Phần này trình bày ước tính chi phí nhân sự, hạ tầng kỹ thuật và công cụ hỗ trợ cần thiết cho việc phát triển và triển khai ứng dụng Pumo (Web App) trong thời gian 02 tháng. Các chi phí được chia thành ba nhóm chính: (1) Nhân sự & Hạ tầng – Dịch vụ, (2) Công cụ hỗ trợ, và (3) Chi phí dự phòng.

### Chi phí nhân sự và hạ tầng – dịch vụ

| Hạng mục                          | Mô tả                                                                                                                                      | Chi phí/tháng (VND) | Tổng (2 tháng) |
| :-------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------- | :-----------------: | :------------: |
| Lương nhân viên                   | 4 thành viên, mỗi người làm trung bình 70 giờ/tháng (tổng 140 giờ qua 5 giai đoạn), đơn giá 120.000 VND/giờ                                |     33.600.000      |   67.200.000   |
| Dedicated Server (Advance-4 2026) | Máy chủ chuyên dụng AMD EPYC 4585PX/4584PX 16 cores (354 USD/tháng) + Phí cài đặt khởi tạo ban đầu (354 USD)                               |      9.027.000      |   27.081.000   |
| Tên miền (Domain .app / .vn)      | Dùng cho trang web ứng dụng chính thức (thời hạn 01 năm)                                                                                   |         N/A         |    450.000     |
| Database (PostgreSQL Premium)     | Cụm CSDL Managed High Availability, backup tự động, tối ưu hóa pgBouncer cho Prisma Client (35 USD/tháng)                                  |       892.500       |   1.785.000    |
| Cache & Queue (Redis Premium)     | Cụm Redis Cache Premium độ trễ <1ms, lưu trữ phiên đăng nhập JWT, rate limiting và Message Queue nhắc lịch (25 USD/tháng)                  |       637.500       |   1.275.000    |
| Cổng thanh toán (SePay)           | Tích hợp thanh toán ngân hàng chuyển khoản quét mã VietQR tự động, xác thực Webhook tức thì                                                |       299.000       |    598.000     |
| Google Gemini API                 | Gọi API Gemini 1.5 Flash & Pro vận hành Phân hệ 5: Nhận diện OCR hóa đơn, trích xuất NLP giao dịch nháp và Chatbot chi tiêu (20 USD/tháng) |       510.000       |   1.020.000    |
| **Tổng cộng**                     |                                                                                                                                            |                     | **99.409.000** |

### Chi phí các công cụ hỗ trợ

| Công cụ                          | Mô tả                                                                                                                             |  Tổng (2 tháng)   |
| :------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------- | :---------------: |
| Figma (UI Design)                | Thiết kế user flow, wireframe, prototype và hệ thống component (free plan đủ dùng)                                                |         0         |
| GitHub                           | Lưu trữ mã nguồn, tài liệu và quy trình CI/CD GitHub Actions (private repository miễn phí)                                        |         0         |
| VSCode / WebStorm / IDE          | Môi trường lập trình (sử dụng phiên bản miễn phí hoặc bản quyền sinh viên)                                                        |         0         |
| Discord / Google Sheets / Moodle | Quản lý công việc, giao tiếp nhóm và báo cáo học phần                                                                             |         0         |
| Claude Pro                       | Dùng bản Pro để hỗ trợ phân tích nghiệp vụ, mô hình tài chính, kiến trúc hệ thống và rà soát tài liệu kỹ thuật (20 USD/tháng)     |     1.020.000     |
| Codex Pro / Copilot Pro          | Hỗ trợ lập trình viên sinh mã nguồn TypeScript/React, gợi ý viết logic backend và tự động hóa bộ kịch bản kiểm thử (20 USD/tháng) |     1.020.000     |
| **Tổng cộng**                    |                                                                                                                                   | **2.040.000 VND** |

### Tổng hợp chi phí dự án

| Danh mục                         |      Tổng (VND)       |
| :------------------------------- | :-------------------: |
| Nhân sự & Hạ tầng – Dịch vụ      |      99.409.000       |
| Công cụ & Phụ trợ                |       2.040.000       |
| Chi phí khác và dự phòng (~3,4%) |       3.551.000       |
| **Tổng cộng**                    | **≈ 105.000.000 VND** |

**Ghi chú:**

- Các chi phí được tính toán dựa trên quy mô nhóm nhỏ (4 thành viên) và mô hình triển khai thử nghiệm (prototype / MVP) trong chu kỳ 02 tháng (tỷ giá quy đổi tham chiếu: 1 USD = 25.500 VNĐ).
- Chi phí thực tế có thể thay đổi tùy theo quy mô hệ thống, số lượng người dùng, và gói dịch vụ hạ tầng được chọn khi triển khai chính thức.
