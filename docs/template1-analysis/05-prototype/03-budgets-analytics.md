## Quản lý ngân sách và thống kê

Các màn hình dưới đây là bản mẫu giao diện của phân hệ Ngân sách và thống kê, đối chiếu với các use case tương ứng. Ngân sách và mục tiêu nằm ở trang "Kế hoạch" với ba tab "Ngân sách", "Mục tiêu" và "Lịch sử phân bổ". Số liệu tổng hợp nằm ở trang "Tổng quan" và trang "Báo cáo".

### Xem tổng quan tài chính (U308)

Hàng trên cùng của trang "Tổng quan" nêu ngân sách còn lại (kèm tỷ lệ hạn mức còn lại), tổng tài sản, tiền đang dành, tiền chưa phân bổ và thẻ "Pumi gợi ý" với nút "Xem gợi ý chi tiêu". Phần "Ví kép" tóm tắt số dư từng ví nguồn và tỷ lệ sử dụng ngân sách của từng ví mục đích, kèm nút "Ghi chi", liên kết "Quản lý ví" và ba thao tác nhanh "Quét hóa đơn bằng AI", "Tạo lịch định kỳ", "Phân bổ ngân sách". Bên dưới là tổng thu, tổng chi, chênh lệch trong khoảng ngày đã chọn và biểu đồ "Biến động thu chi" lũy kế theo ngày.

![Trang Tổng quan với ngân sách còn lại, tài sản, Ví kép, thao tác nhanh và biểu đồ thu chi (U308)](../assets/prototype-overview-dashboard.png)

### Lập, phân bổ và theo dõi ngân sách theo kỳ (U301, U302, U304)

Tab "Ngân sách" cho chọn kỳ ngân sách (ví dụ "2026-11-01 – 2026-11-30") và hiển thị tiền chưa phân bổ cùng nút "Phân bổ thêm" (U302). Phần "Ngân sách theo mục đích" liệt kê từng ví mục đích với số đã dùng trên hạn mức (ví dụ "Đã dùng 760.000 đ / 1.200.000 đ"), thanh tiến độ và số còn lại (U304). Cuối trang ghi chú tiền đang dành gồm ngân sách chưa chi và quỹ để dành, cùng trạng thái của kỳ hiện tại ("Đã xử lý đầu kỳ").

![Tab Ngân sách với kỳ ngân sách, tiền chưa phân bổ và ngân sách theo từng mục đích (U301, U302, U304)](../assets/prototype-plan-budget.png)

### Xem lịch sử phân bổ ngân sách (U303)

Tab "Lịch sử phân bổ" ("Lịch sử phân bổ ngân sách") có hai bộ lọc: kỳ ngân sách và mục đích hoặc mục tiêu (mặc định "Tất cả"). Mỗi mục đích hiển thị thành một dòng thu gọn kèm hạn mức đã phân bổ, ví dụ "Ăn uống · 1.200.000 đ"; người dùng mở dòng để xem chi tiết.

![Tab Lịch sử phân bổ ngân sách với bộ lọc kỳ và mục đích (U303)](../assets/prototype-plan-allocation-history.png)

### Quản lý mục tiêu để dành (U305)

Tab "Mục tiêu" ("Mục tiêu để dành") liệt kê các mục tiêu. Mỗi mục tiêu, ví dụ "Quỹ dự phòng" ở trạng thái "Đang tích lũy", nêu mốc, số tiền còn dành, đã dùng, còn thiếu và thanh tiến độ. Các nút gồm "Chi bằng mục tiêu" (U307), "Bổ sung" và "Thu hồi" (U306), "Sửa", "Hoàn thành mục tiêu" và "Hủy mục tiêu".

![Tab Mục tiêu để dành với mục tiêu Quỹ dự phòng và các nút thao tác (U305)](../assets/prototype-plan-goals.png)

Nút "Tạo mục tiêu" mở hộp thoại nhập tên mục tiêu và số tiền mốc; dòng gợi ý nhắc nhập số tiền nguyên hợp lệ. Người dùng chọn "Xác nhận" hoặc "Hủy".

![Hộp thoại Tạo mục tiêu gồm tên mục tiêu và số tiền mốc (U305)](../assets/prototype-plan-goal-create.png)

### Bổ sung và thu hồi tiền mục tiêu (U306)

Nút "Bổ sung" mở hộp thoại "Bổ sung tiền mục tiêu" với một ô số tiền (số nguyên hợp lệ) cùng hai nút "Xác nhận" và "Hủy".

![Hộp thoại Bổ sung tiền mục tiêu (U306)](../assets/prototype-plan-goal-topup.png)

Khi nhập số tiền, hộp thoại xem trước ảnh hưởng tới ngân sách còn lại, tiền đang dành và tiền chưa phân bổ. Ví dụ bổ sung 500.000 đ làm tiền đang dành tăng từ 1.590.020 đ lên 2.090.020 đ, tiền chưa phân bổ giảm từ 2.864.980 đ xuống 2.364.980 đ, còn ngân sách còn lại không đổi.

![Hộp thoại Bổ sung tiền mục tiêu với phần xem trước ảnh hưởng tới ngân sách và tiền chưa phân bổ (U306)](../assets/prototype-plan-goal-topup-preview.png)

### Ghi nhận chi tiêu bằng tiền mục tiêu (U307)

Trong biểu mẫu "Ghi chi thủ công", người dùng chọn một mục tiêu ở ô "Mục đích hoặc mục tiêu", ví dụ "Mục tiêu · mua tôm hùm (1.000.000 đ)". Ngoài số dư hiện tại và số dư dự kiến của ví nguồn, hộp thoại hiển thị ảnh hưởng tới mục tiêu: số tiền đang dành giảm từ 1.000.000 đ xuống 850.000 đ và số đã dùng tăng từ 0 đ lên 150.000 đ. Người dùng chọn "Lưu giao dịch" hoặc "Hủy".

![Biểu mẫu Ghi chi thủ công khi chi bằng tiền mục tiêu, kèm ảnh hưởng tới mục tiêu (U307)](../assets/prototype-plan-goal-spend.png)

### Xem báo cáo và so sánh thu chi (U309)

Trang "Báo cáo" có bộ chọn khoảng ngày ở góc trên bên phải. Phần đầu nêu tổng thu, tổng chi và chênh lệch thu – chi. Biểu đồ "Biến động thu/chi" vẽ thu và chi lũy kế theo ngày; người dùng chạm, rê chuột hoặc dùng phím mũi tên để xem số liệu từng ngày, hoặc mở "Xem số liệu biểu đồ". Biểu đồ "Cơ cấu chi" theo mục đích xếp hạng các ví mục đích theo số tiền và tỷ lệ phần trăm.

![Trang Báo cáo với tổng thu, tổng chi, biểu đồ biến động thu chi và cơ cấu chi (U309)](../assets/prototype-report-overview.png)

Khi mở mục "So sánh khoảng thời gian", người dùng chọn từ ngày và đến ngày đối chiếu rồi chọn "So sánh" để đối chiếu với khoảng đang xem, hoặc "Bỏ so sánh" để quay lại báo cáo thường.

![Mục So sánh khoảng thời gian trên trang Báo cáo (U309)](../assets/prototype-report-compare.png)
