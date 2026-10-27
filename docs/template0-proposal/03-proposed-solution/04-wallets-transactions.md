#### Quản lý ví theo nguồn tiền và mục đích sử dụng

**Bảng câu chuyện người dùng phân hệ Ví & Giao dịch:**

| STT | Câu chuyện người dùng (Là... Tôi muốn... Để...)                                                                                                                                                                          | Mục tiêu nghiệp vụ cần đáp ứng                                           |
| :-: | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :----------------------------------------------------------------------- |
|  1  | Là người dùng mới, tôi muốn khai báo các nơi cất tiền (tiền mặt, tài khoản ngân hàng, ví điện tử) cùng số dư ban đầu, để hệ thống phản ánh đúng tổng tài sản thực tế tôi đang có.                                        | Thiết lập ví nguồn                                                       |
|  2  | Là người dùng quản lý tài chính, tôi muốn tạo các ví mục đích chi tiêu (như Ăn uống, Tiền nhà, Tiết kiệm...) kèm biểu tượng và màu sắc, để định hình rõ các mục tiêu tài chính của mình.                                 | Thiết lập ví mục đích                                                    |
|  3  | Là người dùng ghi chép chi tiêu, tôi muốn chọn danh mục có sẵn hoặc tự tạo thêm danh mục cá nhân, để phân loại các khoản thu chi theo thói quen sinh hoạt.                                                               | Tùy chỉnh mục đích thu chi cá nhân                                       |
|  4  | Là người dùng chi tiêu bằng ví thủ công (chưa liên kết như Tiền mặt), tôi muốn nhập số tiền chi, chọn ví nguồn và ví mục đích tương ứng, để ghi nhận việc tiền thực đã được dùng cho việc gì.                            | Ghi nhận giao dịch chi tiêu thủ công trên các ví nguồn chưa liên kết     |
|  5  | Là người dùng nhận thu nhập bằng tiền mặt hoặc nguồn ngoài, tôi muốn ghi nhận số tiền thu vào đúng ví nguồn thủ công nhận tiền, để số dư ví được tăng lên chính xác.                                                     | Ghi nhận các giao dịch thu nhập thủ công vào ví nguồn chưa liên kết      |
|  6  | Là người dùng rút tiền ATM hoặc nạp tiền vào ví điện tử, tôi muốn ghi nhận giao dịch chuyển tiền giữa 2 ví nguồn, để cập nhật đúng nơi cất giữ mà không làm thay đổi tổng tài sản.                                       | Ghi nhận chuyển tiền nội bộ giữa các ví nguồn tiền thực tế               |
|  7  | Là người dùng có tài khoản ngân hàng/ví điện tử, tôi muốn liên kết tài khoản của mình, để hệ thống đồng bộ 100% dữ liệu biến động số dư và giao dịch thực tế từ ngân hàng.                                               | Khả năng kết nối và đồng bộ tự động nguồn tiền trực tuyến                |
|  8  | Là người dùng vừa có giao dịch ngân hàng phát sinh, tôi muốn xem thông tin biến động tự động và bấm duyệt 1 chạm để gán ví mục đích, để hoàn tất phân loại giao dịch mà không cần gõ tay lại.                            | Tiếp nhận biến động số dư tự động và duyệt phân loại giao dịch ngân hàng |
|  9  | Là người dùng ghi chép thủ công trên ví chưa liên kết, tôi muốn sửa lại hoặc xóa giao dịch nhập nhầm, để hệ thống hoàn trả lại số dư ví nguồn về đúng trạng thái ban đầu.                                                | Chỉnh sửa và hoàn trả số dư trên các ví thủ công                         |
| 10  | Là người dùng muốn theo dõi lại chi tiêu, tôi muốn xem danh sách lịch sử giao dịch, tìm kiếm theo ghi chú và lọc theo khoảng thời gian, ví nguồn hoặc ví mục đích, để dễ dàng tra cứu và kiểm tra lại dòng tiền khi cần. | Tra cứu và lọc lịch sử giao dịch                                         |

**Danh mục các chức năng chi tiết:**

- **FN-01 (Quản lý Ví nguồn tiền):** Cung cấp giao diện tạo mới, chỉnh sửa thông tin và quản lý các ví phản ánh nơi lưu trữ tiền thực tế (Tiền mặt, Tài khoản ngân hàng, Ví điện tử); phân định rõ giữa Ví thủ công (chưa liên kết) và Ví liên kết trực tuyến; lưu trữ số dư ban đầu, tính toán tổng tài sản và hỗ trợ ẩn/lưu trữ ví khi ngưng sử dụng.
- **FN-02 (Quản lý Ví mục đích sử dụng):** Cho phép tạo lập và cấu trúc các ví mục đích chi tiêu và tiết kiệm (Ăn uống, Tiền nhà, Đi lại, Mua sắm, Tiết kiệm...); hỗ trợ quản lý trạng thái hoạt động của từng mục đích.
- **FN-03 (Quản lý Danh mục Thu / Chi):** Cung cấp hệ thống danh mục thu chi chuẩn mực; cho phép người dùng tùy chỉnh, tạo mới, chỉnh sửa danh mục cá nhân kèm biểu tượng (icon) và màu sắc nhận diện.
- **FN-04 (Ghi nhận Giao dịch Chi tiêu thủ công):** Cung cấp biểu mẫu ghi chép chi tiêu áp dụng cho các ví nguồn chưa liên kết; bắt buộc gắn kết với 1 ví nguồn thủ công (trừ tiền thực tế) và 1 ví mục đích/danh mục (phản ánh mục đích chi); hỗ trợ lưu vết ngày giờ, ghi chú và hình ảnh biên lai.
- **FN-05 (Ghi nhận Giao dịch Thu nhập thủ công):** Cho phép nhập các khoản tiền thu vào các ví nguồn chưa liên kết (thu nhập tiền mặt, thưởng trao tay...); cập nhật tăng số dư trực tiếp cho ví nguồn thủ công tiếp nhận tiền.
- **FN-06 (Chuyển tiền giữa các Ví nguồn):** Cung cấp chức năng ghi nhận dòng tiền luân chuyển giữa các ví nguồn (như rút tiền từ ngân hàng về tiền mặt, nạp ví điện tử); tự động trừ tiền ví xuất và cộng tiền ví nhận, bảo toàn tổng tài sản.
- **FN-07 (Tích hợp & Đồng bộ 100% Ngân hàng/Ví điện tử):** Cung cấp cơ chế kết nối an toàn với tài khoản ngân hàng hoặc ví điện tử đối tác; tự động tiếp nhận và đồng bộ 100% toàn bộ lịch sử biến động số dư thực tế từ ngân hàng vào hệ thống.
- **FN-08 (Duyệt phân loại Biến động số dư Ngân hàng):** Tiếp nhận biến động số dư từ ví liên kết vào hàng đợi giao dịch; hiển thị để người dùng chọn ví mục đích tương ứng và duyệt hoàn tất 1 chạm vào sổ sách.
- **FN-09 (Chỉnh sửa & Xóa giao dịch trên Ví thủ công):** Cho phép cập nhật thông tin hoặc hủy bỏ giao dịch đã ghi chép trên các ví chưa liên kết; tự động tính toán chênh lệch và hoàn trả/khấu trừ ngược lại số dư ví nguồn thủ công tương ứng. (Nghiêm cấm xóa hoặc sửa số tiền đối với giao dịch thuộc ví đã liên kết).
- **FN-10 (Lịch sử giao dịch & Tìm kiếm, Lọc nâng cao):** Cung cấp giao diện trực quan xem danh sách toàn bộ các giao dịch đã thực hiện trong hệ thống; hỗ trợ tìm kiếm nhanh theo nội dung ghi chú; lọc linh hoạt theo khoảng thời gian tùy chọn (ngày, tuần, tháng hoặc khoảng ngày bất kỳ), theo ví nguồn, ví mục đích/danh mục và loại giao dịch (thu, chi, chuyển tiền).

**Các quy định và ràng buộc nghiệp vụ liên quan:**

1. **Phân định quyền Thêm / Sửa / Xóa giữa Ví thủ công và Ví đã liên kết:**
   - Các chức năng tự tạo giao dịch thu chi thủ công, chỉnh sửa số tiền và xóa bỏ giao dịch **chỉ được phép thực hiện trên các Ví chưa liên kết** (như Ví tiền mặt, sổ tay ghi chép).
   - Đối với **Ví đã liên kết ngân hàng/ví điện tử**, dữ liệu giao dịch và số dư được **đồng bộ tự động 100% từ hệ thống ngân hàng**. Người dùng tuyệt đối không được phép tự tạo giao dịch ảo, không được xóa giao dịch thực tế đã phát sinh từ ngân hàng, và không được tùy tiện chỉnh sửa số tiền giao dịch, nhằm bảo toàn tính trung thực và toàn vẹn của dữ liệu sao kê (người dùng chỉ được phép gắn hoặc đổi phân loại ví mục đích/danh mục).
2. **Ràng buộc số dư không âm đối với Ví nguồn:** Ví nguồn phản ánh tiền thực tế nên số dư luôn thỏa mãn $\ge 0$. Hệ thống chặn các giao dịch chi tiêu hoặc chuyển tiền vượt quá số dư hiện có của ví nguồn được chọn.
3. **Quy tắc gắn kết giao dịch chi tiêu:** Mọi giao dịch chi tiêu (đã được người dùng xác nhận) bắt buộc phải chỉ định đúng 1 Ví nguồn cất tiền và 1 Ví mục đích/danh mục sử dụng tiền.
4. **Quy tắc bảo toàn tài sản khi chuyển tiền:** Giao dịch chuyển tiền nội bộ giữa 2 Ví nguồn chỉ thay đổi nơi lưu trữ tiền, tuyệt đối không làm thay đổi tổng tài sản thực tế của người dùng.
5. **Vận hành theo nguyên tắc Sổ sách (Chống trùng lặp):** Giao dịch từ ngân hàng đưa vào hệ thống dưới dạng chờ duyệt phân loại.
6. **Hoàn trả số dư khi Sửa / Xóa (Ví thủ công):** Khi chỉnh sửa số tiền hoặc xóa bỏ một giao dịch thủ công hợp lệ, hệ thống tự động hoàn trả/bù trừ khoản tiền chênh lệch vào đúng ví nguồn phát sinh.
7. **Bảo toàn lịch sử dữ liệu ví:** Ví nguồn chưa từng phát sinh giao dịch được phép xóa vĩnh viễn; ví đã phát sinh giao dịch chỉ được chuyển sang trạng thái "Lưu trữ" (Archive) để đảm bảo tính toàn vẹn của lịch sử sổ sách.
8. **Đơn vị tiền tệ chuẩn:** Mọi số tiền giao dịch và số dư ví trong hệ thống mặc định theo đơn vị tiền tệ thống nhất được cài đặt.

---

_Nguồn tham khảo: [Word proposal, Phần I — mục 3 và Phần II — Nhóm 2](<../../../references/[NMCNPM - CNTN2024 - Nhóm 1] Bản Propose Dự Án_ Ví Nhỏ.docx>)._
