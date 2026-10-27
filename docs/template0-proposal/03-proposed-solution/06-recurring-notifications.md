#### Lịch thu chi định kỳ và thông báo nhắc nhở

Phân hệ giúp người dùng chuẩn bị cho các khoản thu chi lặp lại và xử lý những việc cần chú ý. Lịch định kỳ thể hiện giao dịch dự kiến; thông báo tập hợp nhắc lịch và cảnh báo từ các phân hệ liên quan.

**Bảng câu chuyện người dùng phân hệ Lịch định kỳ & Thông báo:**

| STT | Nhu cầu (User Story: Là..., Tôi muốn..., Để...)                                                                                                                                    | Yêu cầu (Chức năng tương ứng)      |
| :-: | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :--------------------------------- |
|  1  | Là người dùng có các khoản thu chi lặp lại, tôi muốn tạo, chỉnh sửa hoặc tạm dừng lịch với số tiền dự kiến và chu kỳ phù hợp, để không phải ghi nhớ từng khoản.                    | Quản lý lịch thu chi định kỳ       |
|  2  | Là người dùng chuẩn bị thanh toán, tôi muốn xem các khoản đến hạn trong 7 ngày tới và các khoản quá hạn chưa xử lý, để chủ động sắp xếp tiền.                                      | Theo dõi đến hạn và quá hạn        |
|  3  | Là người dùng ghi chép bằng ví thủ công, tôi muốn kiểm tra số tiền, ngày thực tế và các ví liên quan trước khi xác nhận đã thu hoặc chi, để ghi nhận đúng giao dịch.               | Xác nhận giao dịch từ ví thủ công  |
|  4  | Là người dùng có ví liên kết, tôi muốn đối chiếu kỳ đến hạn với giao dịch đã đồng bộ, để hoàn thành lịch mà không ghi thu chi hai lần.                                             | Đối chiếu giao dịch từ ví liên kết |
|  5  | Là người dùng muốn kiểm tra các kỳ đã xử lý, tôi muốn xem lịch sử hoàn thành hoặc bỏ qua và có thể hủy xác nhận nhầm, để trạng thái lịch phản ánh đúng thực tế.                    | Quản lý lịch sử xử lý              |
|  6  | Là người dùng cần theo dõi việc quan trọng, tôi muốn xem thông báo nhắc lịch, cảnh báo ngân sách và đánh dấu đã đọc, để biết việc nào cần xử lý tiếp.                              | Xem và xử lý thông báo             |
|  7  | Là người dùng có khoản định kỳ không phát sinh trong kỳ này, tôi muốn bỏ qua riêng kỳ đó và giữ lịch cho các kỳ tiếp theo, để không bị nhắc quá hạn cho khoản không cần thực hiện. | Bỏ qua một kỳ định kỳ              |

**Danh mục các chức năng chi tiết:**

- **Quản lý lịch định kỳ:** Tạo và sửa lịch thu hoặc chi với tên, số tiền dự kiến, ngày đến hạn, chu kỳ ngày/tuần/tháng/năm, ví nguồn và ví mục đích nếu là khoản chi. Hỗ trợ tạm dừng hoặc tiếp tục lịch.
- **Theo dõi đến hạn:** Hiển thị các khoản dự kiến trong 7 ngày tới, đến hạn hôm nay và quá hạn chưa xử lý; cho lọc theo trạng thái và mở chi tiết lịch.
- **Xác nhận với ví thủ công:** Người dùng kiểm tra, điều chỉnh thông tin thực tế rồi xác nhận. Phân hệ Ví & Giao dịch ghi nhận giao dịch thành công thì kỳ tương ứng mới được đánh dấu hoàn thành.
- **Đối chiếu với ví liên kết:** Người dùng chọn giao dịch đã đồng bộ phù hợp với kỳ cần xử lý. Chỉ liên kết giao dịch và cập nhật phân loại cần thiết, không tạo thêm khoản thu chi hay thay đổi dữ liệu gốc từ ngân hàng.
- **Bỏ qua một kỳ định kỳ:** Cho phép bỏ qua kỳ chưa hoàn thành khi khoản dự kiến không phát sinh; ghi nhận trạng thái đã bỏ qua và tiếp tục lịch sang kỳ kế tiếp. Không tạo giao dịch hoặc thay đổi số dư; không tạm dừng toàn bộ lịch.
- **Lịch sử xử lý:** Xem các kỳ đã hoàn thành hoặc đã bỏ qua, phân biệt rõ trạng thái và giao dịch liên quan nếu có. Hỗ trợ hủy xác nhận nhầm và cập nhật trạng thái lịch khi giao dịch thủ công liên quan bị sửa hoặc xóa.
- **Thông báo trong ứng dụng:** Nhắc lịch sắp đến hạn hoặc quá hạn; tiếp nhận cảnh báo gần/vượt ngân sách, phân bổ thiếu tiền và lỗi đồng bộ. Hỗ trợ xem chi tiết, đánh dấu từng thông báo hoặc tất cả là đã đọc và mở đúng lịch, mục đích hoặc ví cần kiểm tra.

**Các quy định và ràng buộc nghiệp vụ liên quan:**

1. **Lịch chưa phải giao dịch:** Tạo, sửa lịch hoặc đến ngày hẹn không tự thay đổi số dư, không tính vào thu chi hay mức đã dùng của ngân sách. Số tiền và ngày trong lịch là dự kiến, có thể khác giao dịch thực tế.
2. **Phân biệt chế độ ví:** Với ví thủ công, chỉ tạo giao dịch sau khi người dùng xác nhận và đáp ứng kiểm tra của phân hệ Ví & Giao dịch. Với ví liên kết, hoàn thành bằng giao dịch đã đồng bộ; khi chưa có dữ liệu phù hợp thì giữ kỳ chưa hoàn thành và cho kiểm tra đồng bộ.
3. **Không ghi nhận trùng:** Mỗi kỳ của một lịch chỉ hoàn thành một lần; một giao dịch chỉ đối chiếu với một kỳ và không đồng thời dùng cho mục tiêu để dành hoặc chuyển tiền nội bộ. Thao tác xác nhận lặp không tạo thêm giao dịch hay trừ tiền lần nữa.
4. **Bảo toàn các kỳ:** Hoàn thành hoặc bỏ qua một kỳ không làm mất lịch sử kỳ đó. Kỳ sau được xác định theo ngày đến hạn đã đặt và chu kỳ lặp, không theo ngày người dùng xác nhận muộn hoặc bỏ qua. Với lịch tháng/năm có ngày không tồn tại, dùng ngày cuối cùng của tháng tương ứng; tạm dừng lịch không xóa lịch sử.
5. **Sửa sai trạng thái hoàn thành:** Khi hủy xác nhận, xử lý giao dịch thủ công liên quan qua phân hệ Ví & Giao dịch hoặc gỡ đối chiếu với giao dịch đồng bộ, rồi đưa kỳ về trạng thái chưa hoàn thành. Không xóa dữ liệu gốc ngân hàng. Nếu giao dịch thủ công đã xác nhận bị xóa, kỳ không được tiếp tục hiển thị đã hoàn thành; nếu giao dịch được sửa, thông tin lịch sử phải phản ánh số liệu mới.
6. **Thông báo và trách nhiệm phân hệ:** Ngân sách & Thống kê xác định ngưỡng và phần tiền còn thiếu; Ví & Giao dịch cung cấp trạng thái đồng bộ; phân hệ này hiển thị thông báo và dẫn tới nơi xử lý. Đánh dấu đã đọc không đồng nghĩa thanh toán, hoàn thành lịch hoặc xử lý xong cảnh báo. Phạm vi trước mắt là thông báo trong ứng dụng.
7. **Bỏ qua không phải hoàn thành giao dịch:** Chỉ bỏ qua kỳ chưa hoàn thành; lưu trạng thái riêng, không tính vào tổng thu chi hoặc mức đã dùng của ngân sách và không tiếp tục nhắc quá hạn cho kỳ đã bỏ qua. Thao tác này không xóa hoặc làm thay đổi giao dịch thực tế đã ghi nhận trong phân hệ Ví & Giao dịch.

Nguồn khởi đầu: [Word proposal, Phần II — Nhóm 4](<../../../references/[NMCNPM - CNTN2024 - Nhóm 1] Bản Propose Dự Án_ Ví Nhỏ.docx>). Phân biệt ví thủ công/liên kết, đối chiếu chống trùng, hủy xác nhận và bỏ qua kỳ là phương án đề xuất được làm rõ cho Pumo; việc tạo và cập nhật giao dịch thuộc phân hệ Ví & Giao dịch.
