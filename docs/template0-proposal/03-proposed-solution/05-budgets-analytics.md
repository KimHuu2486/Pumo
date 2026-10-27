#### Quản lý ngân sách và phân tích thống kê

Phân hệ giúp người dùng lập kế hoạch sử dụng tiền, theo dõi mức chi theo kỳ ngân sách và nhìn lại tình hình tài chính theo thời gian. Dữ liệu số dư và giao dịch được sử dụng từ phân hệ Ví & Giao dịch.

**Bảng câu chuyện người dùng phân hệ Ngân sách & Thống kê:**

| STT | Nhu cầu (User Story: Là..., Tôi muốn..., Để...)                                                                                                                                                                              | Yêu cầu (Chức năng tương ứng)     |
| :-: | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :-------------------------------- |
|  1  | Là người dùng quản lý chi tiêu theo chu kỳ riêng, tôi muốn chọn ngày bắt đầu và chu kỳ lặp để mỗi mục đích được cấp một khoản cố định vào đầu kỳ nếu tiền nguồn đủ, để kế hoạch phù hợp với lịch sinh hoạt và nhận thu nhập. | Lập kế hoạch ngân sách theo kỳ    |
|  2  | Là người dùng có tiền chưa phân bổ, tôi muốn dành tiền cho các mục đích hoặc điều chuyển phần chưa dùng giữa chúng, để cân đối kế hoạch theo nhu cầu thực tế.                                                                | Phân bổ và điều chỉnh hạn mức     |
|  3  | Là người dùng theo dõi ngân sách, tôi muốn xem số tiền đã dùng, hạn mức và phần còn lại của từng mục đích, để biết mình còn có thể chi bao nhiêu.                                                                            | Theo dõi mức sử dụng ngân sách    |
|  4  | Là người dùng sắp dùng hết hoặc đã vượt hạn mức, tôi muốn nhận cảnh báo và mở đúng mục đích cần xử lý, để quyết định bổ sung tiền hoặc điều chỉnh chi tiêu.                                                                  | Cảnh báo ngân sách                |
|  5  | Là người dùng đang để dành cho một kế hoạch, tôi muốn đặt số tiền mục tiêu, bổ sung hoặc thu hồi tiền và xem tiến độ, để theo dõi khoản tích lũy qua nhiều kỳ ngân sách.                                                     | Quản lý mục tiêu để dành          |
|  6  | Là người dùng muốn nắm tình hình tài chính, tôi muốn xem tài sản, thu chi, ngân sách, mục tiêu và các khoản cần chú ý trên một màn hình, để nhanh chóng biết tình hình hiện tại và mở phần cần xử lý.                        | Dashboard — Tổng quan tài chính   |
|  7  | Là người dùng muốn cải thiện thói quen chi tiêu, tôi muốn xem cơ cấu chi theo mục đích và so sánh thu chi giữa các kỳ hoặc khoảng thời gian được chọn, để nhận biết những khoản tăng hoặc giảm đáng chú ý.                   | Báo cáo và so sánh theo thời gian |
|  8  | Là người dùng điều chỉnh kế hoạch chi tiêu, tôi muốn xem lịch sử cấp ngân sách, điều chuyển và thu hồi tiền theo kỳ, để biết hạn mức của từng mục đích đã thay đổi như thế nào.                                              | Xem lịch sử phân bổ ngân sách     |

**Danh mục các chức năng chi tiết:**

- **Lập kế hoạch ngân sách theo kỳ:** Chọn ngày bắt đầu và chu kỳ lặp chung cho các ví mục đích chi tiêu; đặt số tiền cấp và thứ tự ưu tiên riêng cho từng ví. Chu kỳ có thể theo tuần hoặc tháng để phù hợp lịch nhận thu nhập. Hỗ trợ bật/tắt phân bổ tự động cho từng mục đích. Đầu kỳ cấp theo số tiền đã đặt, không cộng hoặc trừ phần dư/vượt của kỳ trước. Khi tiền nguồn có thể phân bổ không đủ, chỉ cấp phần có thể đáp ứng và thông báo phần thiếu để người dùng quyết định bổ sung.
- **Phân bổ và điều chỉnh hạn mức:** Dành tiền từ phần chưa phân bổ hoặc điều chuyển phần chưa sử dụng giữa các mục đích. Hạn mức được cập nhật theo số tiền thực sự đã dành, không có một hạn mức chi tiêu độc lập với phần phân bổ.
- **Xem lịch sử phân bổ ngân sách:** Xem các lần cấp theo lịch, phân bổ thủ công, điều chuyển và thu hồi tiền theo kỳ hoặc mục đích. Mỗi bản ghi thể hiện thời điểm, kỳ ngân sách, mục đích liên quan, loại thao tác và số tiền; phân biệt lịch sử phân bổ với giao dịch thu chi thực tế.
- **Theo dõi mức sử dụng:** Hiển thị `Đã dùng / Hạn mức`, phần còn lại hoặc phần vượt của từng mục đích và tổng ngân sách chi tiêu trong kỳ, kèm ngày bắt đầu và kết thúc kỳ.
- **Cảnh báo ngân sách:** Xác định mục đích đã dùng từ 80% hạn mức, đã dùng hết hoặc đã vượt hạn mức; chuyển cảnh báo cho phân hệ Thông báo để người dùng xem và xử lý.
- **Quản lý mục tiêu để dành:** Tạo và sửa tên, số tiền cần đạt; bổ sung hoặc thu hồi phần tiền dành riêng, xem tiến độ và hủy mục tiêu khi không còn nhu cầu. Khi mua bằng tiền mục tiêu, tạo giao dịch thủ công hoặc đối chiếu khoản chi đã đồng bộ thông qua phân hệ Ví & Giao dịch.
- **Dashboard — Tổng quan tài chính:** Hiển thị tổng số dư ví nguồn hiện tại; tổng thu, tổng chi và chênh lệch trong kỳ hoặc khoảng thời gian được chọn; tiền chưa phân bổ, phần còn lại của các mục đích và tiền đang dành cho mục tiêu để dành. Tổng hợp giao dịch gần đây, tiến độ mục tiêu, khoản định kỳ sắp đến hạn/quá hạn và cảnh báo ngân sách. Cho phép mở giao dịch, ngân sách, mục tiêu hoặc lịch tương ứng để xem chi tiết và xử lý qua phân hệ phụ trách.
- **Báo cáo và so sánh:** Xem biểu đồ cơ cấu chi theo mục đích, biến động thu chi theo thời gian và so sánh các kỳ hoặc khoảng thời gian được chọn. Hiển thị rõ khoảng ngày, khoản chi chưa phân loại và khoản chi mua bằng tiền mục tiêu để người dùng hiểu phạm vi số liệu. Từ số liệu tổng hợp, cho phép mở danh sách giao dịch liên quan theo kỳ hoặc mục đích tương ứng qua phân hệ Ví & Giao dịch.

**Các quy định và ràng buộc nghiệp vụ liên quan:**

1. **Cấp ngân sách cố định:** Mỗi ví mục đích có một khoản cấp theo kỳ do người dùng thiết lập; mỗi kỳ chỉ cấp tự động một lần. Dù kỳ trước còn dư hay vượt chi, số tiền cấp theo kế hoạch kỳ mới vẫn giữ nguyên; chỉ tự động cấp ít hơn khi tiền nguồn có thể phân bổ không đủ. Hạn mức thực tế là số tiền đã cấp trong kỳ, được cập nhật khi người dùng chủ động điều chỉnh. Không lấy tiền đang dành cho mục tiêu để dành hoặc thu nhập dự kiến chưa nhận để cấp ngân sách.
2. **Điều chỉnh không tạo dòng tiền:** Phân bổ chỉ thay đổi kế hoạch sử dụng, không làm thay đổi số dư ví nguồn hay tổng tài sản và không được tính là thu nhập hoặc chi tiêu. Chỉ được điều chuyển hoặc thu hồi phần tiền chưa sử dụng.
3. **Thiết lập kỳ ngân sách:** Người dùng chọn ngày bắt đầu và chu kỳ lặp chung cho các ví mục đích chi tiêu. Ví dụ, kỳ tuần từ thứ Hai đến Chủ nhật; kỳ tháng từ ngày 25 tháng này đến ngày 24 tháng sau. Các kỳ liên tiếp không chồng lấn. Thay đổi cấu hình được áp dụng từ kỳ tiếp theo, không làm thay đổi kỳ đang diễn ra hoặc lịch sử.
4. **Chốt kỳ cũ:** Giữ số liệu đã dùng, dư hoặc vượt trong báo cáo kỳ cũ. Phần tiền chưa dùng được thu hồi khỏi mục đích và trở lại tiền chưa phân bổ trên kế hoạch, không chuyển tiền giữa các ví nguồn. Khoản vượt chi đã phản ánh trong số dư nguồn nên không tạo thêm khoản phải bù ở kỳ mới.
5. **Bắt đầu kỳ mới:** Cấp ngân sách theo lịch và số tiền đã thiết lập, trong phạm vi nguồn tiền có thể đáp ứng. Chỉ số đã dùng được tính từ các giao dịch thuộc kỳ mới. Không reset số dư ví nguồn hoặc xóa giao dịch kỳ cũ.
6. **Ngưỡng cảnh báo:** Từ 80% là gần hết hạn mức, đạt 100% là đã dùng hết, trên 100% là vượt hạn mức. Cho phép ghi nhận khoản chi vượt hạn mức khi ví nguồn đủ tiền; không tự tăng hạn mức để che phần vượt chi. Người dùng quyết định bổ sung, điều chuyển hoặc điều chỉnh chi tiêu.
7. **Thống nhất số liệu:** Tổng tài sản chỉ tính từ ví nguồn; không cộng thêm phần phân bổ hay tiền mục tiêu. Chuyển tiền giữa các ví nguồn không tính vào thu chi; phí chuyển tiền nếu có là khoản chi riêng. Các phép tính sử dụng số liệu giao dịch do phân hệ Ví & Giao dịch quản lý.
8. **Phân biệt chi tiêu theo mục đích:** Giao dịch đồng bộ chưa phân loại vẫn tính vào tổng thu chi, nhưng chưa gán vào ngân sách mục đích. Tiền dành cho mục tiêu không phải khoản chi; khi mua thực tế mới tính chi và trình bày riêng với ngân sách chi tiêu thường xuyên. Sửa, xóa hoặc phân loại lại giao dịch phải cập nhật các số liệu và kỳ báo cáo liên quan.
9. **Tích lũy mục tiêu:** Tiền mục tiêu được giữ qua các kỳ ngân sách và không đồng thời phân bổ cho mục đích khác. Thu hồi hoặc hủy mục tiêu chỉ trả phần tiền chưa sử dụng về tiền chưa phân bổ, không tạo thu nhập. Mua bằng tiền mục tiêu phải cập nhật phần còn dành riêng và chỉ ghi nhận khoản chi một lần; chức năng này không đồng nghĩa mở hoặc đồng bộ sổ tiết kiệm ngân hàng.
10. **Bật/tắt phân bổ tự động:** Thay đổi trạng thái có hiệu lực từ kỳ tiếp theo, giữ nguyên tiền đã cấp và lịch sử các kỳ trước. Khi bật lại, tiếp tục cấp theo lịch đã đặt, không tự cấp bù cho các kỳ đã tắt. Người dùng vẫn có thể phân bổ thủ công trong phạm vi tiền có thể sử dụng.

**Ví dụ cấp ngân sách đầu kỳ:** Kế hoạch Ăn uống là 2,5 triệu đồng/kỳ.

| Kết quả kỳ trước    | Tiền nguồn có thể phân bổ | Khoản cấp kỳ mới                             |
| :------------------ | :------------------------ | :------------------------------------------- |
| Dư 500 nghìn đồng   | Đủ đáp ứng kế hoạch       | 2,5 triệu đồng                               |
| Vượt 500 nghìn đồng | Đủ đáp ứng kế hoạch       | 2,5 triệu đồng                               |
| Dư hoặc vượt        | Chỉ còn 2 triệu đồng      | 2 triệu đồng; thông báo thiếu 500 nghìn đồng |

Nguồn khởi đầu: [Word proposal, Phần II — Nhóm 3](<../../../references/[NMCNPM - CNTN2024 - Nhóm 1] Bản Propose Dự Án_ Ví Nhỏ.docx>). Cơ chế cấp cố định theo kỳ do người dùng chọn, chốt kỳ và phân biệt mục tiêu để dành là phương án đề xuất được làm rõ cho Pumo; tích hợp ngân hàng thực tế phụ thuộc phạm vi khảo sát của phân hệ Ví & Giao dịch.
