## Quản lý tài khoản và xác thực

Các màn hình dưới đây là bản mẫu giao diện của phân hệ Tài khoản và xác thực, đối chiếu với các use case tương ứng.

### Đăng ký tài khoản (U101)

Người dùng mới nhập email, mật khẩu và nhập lại mật khẩu. Dòng gợi ý dưới ô mật khẩu nêu chính sách mật khẩu (ít nhất 8 ký tự, gồm chữ hoa, chữ thường, số và ký tự đặc biệt). Nút "Gửi mã xác minh" gửi mã OTP tới email để xác minh trước khi tạo tài khoản; nút "Về đăng nhập" quay lại màn hình đăng nhập.

![Màn hình Đăng ký tài khoản gồm email, mật khẩu, nhập lại mật khẩu và nút Gửi mã xác minh (U101)](../assets/prototype-auth-register.png)

Sau khi chọn "Gửi mã xác minh", hệ thống chuyển sang bước nhập mã xác minh. Màn hình thông báo mã đã được gửi, có hiệu lực 5 phút, tối đa 3 lần thử và 3 lần gửi trong 15 phút. Người dùng nhập mã rồi chọn "Xác minh", hoặc chọn "Gửi lại mã" hay "Hủy xác minh".

![Màn hình nhập mã xác minh email khi đăng ký tài khoản (U101)](../assets/prototype-auth-register-otp.png)

### Đăng nhập tài khoản (U102)

Màn hình đăng nhập có ô email, ô mật khẩu, nút "Đăng nhập" và nút "Tiếp tục với Google". Hai liên kết "Tạo tài khoản" và "Quên mật khẩu?" dẫn sang đăng ký (U101) và khôi phục mật khẩu (U104).

![Màn hình Đăng nhập bằng email và mật khẩu, kèm nút Tiếp tục với Google (U102)](../assets/prototype-auth-login.png)

Khi chọn "Tiếp tục với Google", bản mẫu hiển thị hộp thoại mô phỏng đăng nhập Google: nhập tài khoản Google, chọn "Xác nhận Google" hoặc "Hủy". Nút "Mô phỏng lỗi kết nối" minh họa trường hợp xác thực Google thất bại.

![Hộp thoại mô phỏng Tiếp tục với Google khi đăng nhập (U102)](../assets/prototype-auth-login-google.png)

### Đăng xuất (U103)

Từ menu tài khoản ở góc trên bên phải, hộp thoại "Tài khoản" hiển thị tên và email của người dùng cùng các lựa chọn "Hồ sơ và bảo mật", "Đăng xuất" và "Đóng".

![Hộp thoại Tài khoản với lựa chọn Đăng xuất (U103)](../assets/prototype-auth-account-menu.png)

Khi chọn "Đăng xuất", hộp thoại "Đăng xuất" nhắc "Chọn phiên cần kết thúc" và lưu ý dữ liệu tài chính vẫn được giữ. Người dùng chọn "Phiên hiện tại" hoặc "Mọi phiên cục bộ"; nút "Hủy" đóng hộp thoại.

![Hộp thoại Đăng xuất với lựa chọn phiên hiện tại hoặc mọi phiên cục bộ (U103)](../assets/prototype-auth-logout-scope.png)

### Khôi phục mật khẩu (U104)

Bước đầu của khôi phục mật khẩu là nhập email đã đăng ký rồi chọn "Gửi mã xác minh" để nhận mã OTP; nút "Về đăng nhập" quay lại màn hình đăng nhập.

![Màn hình Khôi phục mật khẩu: nhập email và gửi mã xác minh (U104)](../assets/prototype-auth-recover-password.png)

Sau khi gửi, màn hình thông báo "Nếu email đã được đăng ký, mã xác minh sẽ được gửi để khôi phục mật khẩu", không cho biết email có tồn tại hay không. Mã có hiệu lực 5 phút, tối đa 3 lần thử và 3 lần gửi trong 15 phút. Người dùng nhập mã xác minh, mật khẩu mới (kèm gợi ý chính sách mật khẩu) và nhập lại mật khẩu rồi chọn "Xác minh"; có thêm "Gửi lại mã" và "Hủy xác minh".

![Màn hình nhập mã xác minh và đặt mật khẩu mới khi khôi phục mật khẩu (U104)](../assets/prototype-auth-recover-password-otp.png)

### Đổi mật khẩu (U105)

Phần "Bảo mật tài khoản" trong trang tài khoản cho biết phương thức đăng nhập và trạng thái mật khẩu. Với tài khoản đăng nhập bằng email và mật khẩu, nút "Đổi mật khẩu" mở hộp thoại gồm mật khẩu hiện tại, mật khẩu mới và nhập lại mật khẩu mới. Hộp thoại nêu chính sách mật khẩu (ít nhất 8 ký tự, gồm chữ hoa, chữ thường, số và ký tự đặc biệt) và lưu ý mọi phiên cục bộ sẽ bị thu hồi sau khi lưu; người dùng chọn "Xác nhận đổi mật khẩu".

![Hộp thoại Đổi mật khẩu gồm mật khẩu hiện tại, mật khẩu mới và nhập lại mật khẩu mới (U105)](../assets/prototype-auth-change-password.png)

Với tài khoản chỉ đăng nhập bằng Google và chưa có mật khẩu, hệ thống không cho đổi mật khẩu mà hướng dẫn "Đặt mật khẩu qua OTP", đúng nhánh dành cho tài khoản chưa có mật khẩu của use case này và dẫn sang khôi phục mật khẩu (U104).

![Phần Bảo mật tài khoản của tài khoản Google chưa có mật khẩu, với nút Đặt mật khẩu qua OTP (U105)](../assets/prototype-auth-google-set-password.png)

### Xem và cập nhật hồ sơ cá nhân (U106)

Trang "Tài khoản" hiển thị ảnh đại diện, tên, email, điện thoại, ngôn ngữ (Tiếng Việt) và tiền tệ (VND). Nút "Chỉnh sửa hồ sơ" mở chức năng cập nhật hồ sơ.

![Trang Tài khoản hiển thị hồ sơ cá nhân và nút Chỉnh sửa hồ sơ (U106)](../assets/prototype-auth-profile.png)

Chọn "Chỉnh sửa hồ sơ" mở biểu mẫu "Hồ sơ cá nhân" gồm tên hiển thị, điện thoại (không bắt buộc) và ảnh hồ sơ (JPG, PNG hoặc WebP, tối đa 128 KiB). Người dùng chọn "Lưu hồ sơ" để lưu hoặc "Hủy" để giữ nguyên.

![Biểu mẫu chỉnh sửa hồ sơ cá nhân gồm tên hiển thị, điện thoại và ảnh hồ sơ (U106)](../assets/prototype-auth-profile-edit.png)

### Đăng nhập Mod Portal (U107)

Mod Portal có màn hình đăng nhập riêng với tiêu đề "Đăng nhập Mod Portal", gồm email, mật khẩu và nút "Đăng nhập". Liên kết "Đăng nhập tài khoản cá nhân" quay về màn hình đăng nhập thường (U102).

![Màn hình Đăng nhập Mod Portal (U107)](../assets/prototype-mod-login.png)

### Xem nhật ký hoạt động của User (U109)

Trang "Nhật ký hoạt động" của Mod Portal nằm trong thanh bên (Tài khoản, Nhật ký, Cảnh báo, Lịch sử Mod) và các tab cùng tên ở đầu trang. Mod lọc nhật ký theo tài khoản (mặc định "Tất cả User") và theo loại sự kiện (mặc định "Tất cả loại"). Mỗi sự kiện, ví dụ "Đăng nhập thành công", nêu tài khoản, thời điểm, loại hoạt động (Xác thực), thiết bị và địa chỉ (mô phỏng). Góc trên bên phải có nút "Đăng xuất" để Mod kết thúc phiên.

![Trang Nhật ký hoạt động của Mod Portal với bộ lọc tài khoản và loại sự kiện (U109)](../assets/prototype-mod-activity-log.png)
