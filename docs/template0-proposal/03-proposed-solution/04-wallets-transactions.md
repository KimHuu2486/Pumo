#### Quản lý ví theo nguồn tiền và mục đích sử dụng

**Bảng câu chuyện người dùng phân hệ Ví & Giao dịch:**

| STT | Nhu cầu (User Story: Là..., Tôi muốn..., Để...)                                                                                                                                                                                                                                                    | Yêu cầu (Chức năng tương ứng)             |
| :-: | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :---------------------------------------- |
|  1  | Là người dùng mới, tôi muốn khai báo các ví tiền mặt, ngân hàng cùng số dư ban đầu, để hệ thống phản ánh đúng tổng tài sản thực tế tôi đang có.                                                                                                                                                    | Quản lý Ví nguồn tiền                     |
|  2  | Là người dùng quản lý tài chính, tôi muốn giao diện tách biệt rõ khối "Tài sản thực tế" và "Kế hoạch chi tiêu" (theo dõi theo `Đã dùng / Hạn mức`), để nắm rõ tiền thực còn bao nhiêu và từng mục đã dùng hết bao nhiêu.                                                                           | Quản lý Ví mục đích theo Hạn mức          |
|  3  | Là người dùng có tài khoản ngân hàng, tôi muốn kết nối với ví nguồn ngân hàng, để hệ thống tự động nhận biến động số dư theo thời gian thực.                                                                                                                                                       | Tích hợp tài khoản ngân hàng/ví điện tử   |
|  4  | Là người dùng vừa thanh toán ngân hàng, tôi muốn xem biến động và bấm duyệt giao dịch 1 chạm, để ghi nhận nhanh chóng.                                                                                                                                                                             | Quản lý Biến động số dư                   |
|  5  | Là người dùng mua sắm bằng tiền mặt, tôi muốn nhập số tiền chi, chọn ví nguồn và ví mục đích, để cập nhật số tiền đã dùng của mục đó.                                                                                                                                                              | Ghi nhận Thu / Chi thủ công               |
|  6  | Là người dùng nhận thu nhập, tôi muốn biết số lượng tiền chưa phân bổ và bổ sung vào Quỹ cho các mục tiêu.                                                                                                                                                                                         | Quản lý Quỹ chưa phân bổ                  |
|  7  | Là người dùng có ví mục đích chi tiêu vượt hạn mức (chuyển sang màu đỏ cảnh báo), tôi muốn thực hiện điều chuyển bớt hạn mức từ ví mục đích khác sang, để cân đối lại kế hoạch chi tiêu của tháng.                                                                                                 | Điều chuyển hạn mức ví mục đích           |
|  8  | Là người dùng ghi nhầm giao dịch, tôi muốn sửa lại thông tin hoặc xóa giao dịch đó, để số dư ví nguồn và số tiền đã dùng của ví mục đích được hoàn trả chính xác.                                                                                                                                  | Chỉnh sửa & Xóa giao dịch hoàn tiền       |
|  9  | Là người dùng muốn kiểm soát dòng tiền, tôi muốn lọc lịch sử giao dịch theo khoảng ngày bất kỳ và theo từng ví, để nắm bắt chi tiết từng mục đã dùng.                                                                                                                                              | Tra cứu & Lọc lịch sử giao dịch           |
| 10  | Là người dùng quản lý chi tiêu theo chu kỳ riêng (như ngày nhận lương), tôi muốn tự cài đặt ngày bắt đầu chu kỳ hàng tháng hoặc chủ động bấm nút bắt đầu chu kỳ mới, để việc reset số tiền đã dùng về 0đ luôn khớp đúng với lịch nhận lương thực tế của tôi mà không làm ảnh hưởng số dư ví nguồn. | Quản lý Chu kỳ & Reset chi tiêu linh hoạt |
| 11  | Là người dùng có giao dịch ngân hàng, tôi muốn đối soát số dư ví nguồn với số dư thực tế trong ngân hàng, để kịp thời phát hiện các khoản phí ngầm của ngân hàng và cân bằng số dư sổ sách.                                                                                                        | Đối soát số dư Ngân hàng (Reconciliation) |

**Danh mục các chức năng chi tiết:**

- **Quản lý Ví nguồn tiền:** Tạo và quản lý ví phản ánh nơi cất giữ tiền thực tế (Tiền mặt, Tài khoản ngân hàng, Ví điện tử MoMo/ZaloPay...). Ghi nhận số dư ban đầu, thiết lập liên kết tài khoản ngân hàng/ví điện tử, lưu trữ/ẩn ví khi không còn sử dụng.
- **Quản lý Ví mục đích theo Hạn mức:** Tạo các ví mục đích chi tiêu (Ăn uống, Tiền nhà & Hóa đơn, Quần áo, Đi lại, Tiết kiệm...). Theo dõi trực quan theo tỷ lệ `Đã dùng / Hạn mức phân chia`; khi vượt 100% hạn mức, giao diện chuyển sang màu đỏ cảnh báo và nhắc nhở điều chuyển.
- **Quản lý Quỹ chưa phân bổ:** Tiếp nhận tổng tiền từ các ví nguồn và quản lý lượng tiền chưa gán vào mục đích nào, hỗ trợ phân bổ vào các ví mục đích bất kỳ lúc nào.
- **Tích hợp Ngân hàng/ví điện tử & Pop-up duyệt 1 chạm:** Tiếp nhận biến động số dư ngân hàng thời gian thực, bảo mật; hiển thị pop-up để duyệt ghi sổ 1 chạm hoặc bấm "Bỏ qua".
- **Ghi nhận Thu / Chi thủ công:** Nhập chi tiêu (giảm ví nguồn và tăng tiền đã dùng ở ví mục đích) hoặc nhập thu nhập (tăng ví nguồn và tăng quỹ chưa phân bổ).
- **Chuyển tiền & Điều chuyển hạn mức:** Chuyển tiền giữa các ví nguồn (không đổi tổng tài sản) và điều chuyển hạn mức bù trừ giữa các ví mục đích.
- **Chỉnh sửa & Xóa giao dịch:** Hoàn trả số dư tự động cho cả Ví nguồn và Ví mục đích khi sửa đổi hoặc hủy giao dịch.
- **Tra cứu & Lọc lịch sử giao dịch:** Lọc đa tiêu chí theo khoảng ngày bất kỳ, ví nguồn, ví mục đích.
- **Quản lý Chu kỳ & Reset chi tiêu:** Hỗ trợ nút bấm thủ công "Bắt đầu chu kỳ mới" hoặc tự động reset về 0đ theo ngày người dùng tự chọn hàng tháng (không reset ví nguồn).
- **Đối soát số dư Ngân hàng:** So khớp số dư sổ sách app với số dư thực tế ngân hàng để xử lý các khoản phí ngầm.

**Các quy định và ràng buộc nghiệp vụ liên quan:**

1. **Mô hình Khấu trừ song song:** Giao dịch chi tiêu bắt buộc gắn với đúng 1 Ví nguồn (trừ tiền thực tế) và 1 Ví mục đích (cộng vào phần `Đã dùng` của mục đích đó).
2. **Cơ chế hiển thị Đã dùng / Hạn mức (Không âm):** Ví mục đích không hiển thị số dư âm truyền thống, mà biểu diễn dạng `Đã dùng / Hạn mức`. Cho phép chi vượt 100% (chuyển sang màu đỏ cảnh báo) nếu ví nguồn còn đủ tiền thực tế. Ví nguồn luôn có số dư $\ge 0$.
3. **Cơ chế Quỹ chưa phân bổ:** Mọi khoản thu nhập mới được cộng vào Ví nguồn nhận tiền và cộng vào "Quỹ chưa phân bổ" để người dùng chia hạn mức sau.
4. **Vận hành theo Sổ sách (Chống trùng lặp):** Số dư Ví nguồn trong app chỉ thay đổi khi người dùng bấm xác nhận giao dịch. Tuyệt đối không tự động lấy trường `accumulated` (số dư ngân hàng) ghi đè lên Ví nguồn khi chưa duyệt.
5. **Quy tắc Chuyển tiền & Điều chuyển hạn mức:** Chuyển tiền giữa 2 Ví nguồn chỉ thay đổi nơi cất tiền, không đổi tổng tài sản. Điều chuyển hạn mức giữa 2 Ví mục đích bảo toàn tổng hạn mức đã phân bổ.
6. **Hoàn trả khi Sửa / Xóa:** Tự động bù trừ chênh lệch vào Ví nguồn và phần `Đã dùng` của Ví mục đích khi chỉnh sửa hoặc hủy giao dịch.
7. **Bảo toàn lịch sử:** Ví có giao dịch chỉ được chuyển sang trạng thái "Lưu trữ" (Archive), không xóa hẳn.
8. **Quy tắc Reset linh hoạt theo người dùng:** Chỉ reset chỉ số `Đã dùng` của các ví mục đích về `0đ` và kế thừa hạn mức cũ. Tuyệt đối không reset số dư các ví nguồn tiền thực tế.

---

_Nguồn tham khảo: [Word proposal, Phần I — mục 3 và Phần II — Nhóm 2](<../../../references/[NMCNPM - CNTN2024 - Nhóm 1] Bản Propose Dự Án_ Ví Nhỏ.docx>)._
