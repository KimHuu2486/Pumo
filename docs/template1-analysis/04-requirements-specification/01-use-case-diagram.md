## Mô hình Use Case

Các sơ đồ thể hiện cách người dùng, quản trị viên và các hệ thống bên ngoài tương tác với Pumo. Mã Use Case trên sơ đồ tương ứng với các đặc tả ở phần sau.

- **Nền trắng** thể hiện Use Case chính của sơ đồ.
- **Nền xanh nhạt** thể hiện Use Case được trình bày chính ở một sơ đồ khác.
- **Nền xám nhạt, chữ nghiêng** thể hiện Use Case tổng quát có các trường hợp chuyên biệt.
- **Nền vàng nhạt** thể hiện hành vi được tách từ đặc tả để làm rõ quan hệ trên sơ đồ.

`«include»` chỉ hành vi bắt buộc được gọi khi thực hiện Use Case gốc. `«extend»` chỉ hành vi bổ sung khi điều kiện ghi trên sơ đồ được thỏa mãn.

### Tài khoản và quản trị

Khách có thể đăng ký tài khoản, đăng nhập bằng Google hoặc bằng email và mật khẩu. Pumo dùng mã OTP gửi qua email để xác minh khi đăng ký hoặc khôi phục mật khẩu. Sau khi đăng nhập, người dùng có thể cập nhật hồ sơ, đổi mật khẩu hoặc đăng xuất.

![Sơ đồ Use Case tài khoản người dùng](../assets/use-cases/01-account.svg)

Pumo xác thực thông tin đăng nhập và kiểm tra vai trò Mod trước khi mở phiên quản trị. Trong phiên này, Mod có thể khóa hoặc mở khóa tài khoản người dùng, xem lịch sử thao tác của Mod và đăng xuất khi kết thúc.

![Sơ đồ Use Case phiên và thao tác quản trị trên Mod Portal](../assets/use-cases/02a-mod-access.svg)

Mod có thể tra cứu nhật ký theo tài khoản hoặc mở một cảnh báo để xem những hoạt động liên quan. Từ nhật ký hoặc cảnh báo, Mod có thể chọn khóa tài khoản sau khi xem xét thông tin hiển thị.

![Sơ đồ Use Case nhật ký và cảnh báo trên Mod Portal](../assets/use-cases/02b-mod-alerts.svg)

### Ví và giao dịch

Ví nguồn thể hiện số tiền thực có ở tiền mặt, tài khoản ngân hàng hoặc ví điện tử. Từ màn hình quản lý, người dùng có thể tạo ví thủ công, xem số dư và chọn các thao tác như đổi giao diện, xóa ví hoặc liên kết nguồn tiền được hỗ trợ.

![Sơ đồ Use Case quản lý ví nguồn](../assets/use-cases/03a-source-wallet.svg)

Ví mục đích giúp nhóm các khoản chi, chẳng hạn tiền nhà hoặc ăn uống; khoản thu chỉ gắn với ví nguồn nhận tiền. Người dùng có thể tạo ví mục đích, tạm ngưng hoặc kích hoạt lại ví, đồng thời chọn tùy chỉnh giao diện hoặc xóa ví khi cần.

![Sơ đồ Use Case quản lý ví mục đích](../assets/use-cases/03b-purpose-wallet.svg)

Khi người dùng chọn liên kết ví nguồn, Pumo xác thực kết nối và nhận biến động giao dịch qua SePay. Khi khôi phục một ví đã liên kết, Pumo thực hiện thêm bước đồng bộ các biến động còn thiếu trong thời gian ví được lưu trữ.

![Sơ đồ Use Case liên kết, đồng bộ và khôi phục ví](../assets/use-cases/03c-wallet-sync.svg)

Người dùng chọn ghi khoản thu hoặc khoản chi trên ví thủ công. Sau khi lưu, giao dịch xuất hiện trong lịch sử để người dùng tra cứu và chọn sửa hoặc xóa khi cần điều chỉnh.

![Sơ đồ Use Case ghi thu chi và sửa giao dịch thủ công](../assets/use-cases/04a-manual-transactions.svg)

Người dùng có thể phân loại giao dịch đã đồng bộ ngay từ lịch sử. Nếu khoản tiền là chuyển giữa hai ví nguồn của mình, người dùng chọn chuyển nội bộ và ghép giao dịch đối ứng có sẵn, hoặc tạo đối ứng khi ví bên kia là ví thủ công.

![Sơ đồ Use Case phân loại và chuyển tiền nội bộ](../assets/use-cases/04b-transfer-classification.svg)

### Ngân sách, mục tiêu và báo cáo

Người dùng lập kế hoạch theo kỳ rồi phân bổ, điều chuyển hoặc thu hồi ngân sách khi cần. Pumo kiểm tra số tiền có thể điều chỉnh và lưu lịch sử phân bổ. Mức sử dụng ngân sách, tổng quan tài chính và báo cáo thu chi giúp người dùng theo dõi kết quả.

![Sơ đồ Use Case ngân sách và báo cáo](../assets/use-cases/05-budgets.svg)

Người dùng có thể bổ sung, thu hồi hoặc ghi nhận khoản chi từ tiền đã dành cho một mục tiêu. Khi hoàn thành hoặc hủy mục tiêu, Pumo trả phần tiền còn dành về tiền chưa phân bổ. Khoản chi thủ công sử dụng luồng ghi khoản chi chung.

![Sơ đồ Use Case mục tiêu để dành](../assets/use-cases/06-goals.svg)

### Lịch định kỳ và thông báo

Người dùng lập lịch thu chi, theo dõi các kỳ đến hạn hoặc quá hạn và mở từng kỳ để xác nhận hoặc bỏ qua. Nếu cần sửa một lần xác nhận, người dùng mở lịch sử và chọn hủy xác nhận để gỡ giao dịch đã gắn và mở lại kỳ.

![Sơ đồ Use Case theo dõi và xử lý kỳ định kỳ](../assets/use-cases/07-recurring.svg)

Với ví thủ công, người dùng có thể chọn giao dịch đã ghi hoặc ghi mới để hoàn thành kỳ. Với ví liên kết, người dùng đối chiếu bằng giao dịch đã đồng bộ và có thể phân loại sau nếu kỳ không yêu cầu mục tiêu để dành.

![Sơ đồ Use Case xác nhận kỳ bằng giao dịch thực tế](../assets/use-cases/08-period-confirmation.svg)

### Trợ lý Pumi

Người dùng có thể tải hoặc chụp ảnh hóa đơn, hoặc mô tả khoản thu chi bằng tiếng Việt. Pumi kiểm tra quyền và lượt sử dụng, nhận diện nội dung rồi hiển thị giao dịch nháp để người dùng kiểm tra và xác nhận trước khi lưu.

![Sơ đồ Use Case ghi nhận giao dịch cùng Pumi](../assets/use-cases/09-pumi-record.svg)

Pumi dùng dữ liệu tài chính mà người dùng được phép truy cập để trả lời câu hỏi, so sánh biến động chi tiêu và gợi ý điều chỉnh ngân sách. Khi người dùng chọn áp dụng một gợi ý, Pumo kiểm tra lại số tiền có thể điều chỉnh và yêu cầu xác nhận trước khi lưu.

![Sơ đồ Use Case hỏi đáp, phân tích và gợi ý cùng Pumi](../assets/use-cases/10-pumi-analysis.svg)
