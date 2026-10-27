#### Quản lý tài khoản và xác thực

Phân hệ nền tảng giúp người dùng tạo tài khoản, đăng nhập an toàn và quản lý thông tin cá nhân, đồng thời bảo đảm mỗi người chỉ truy cập được dữ liệu tài chính của chính mình.

**Bảng câu chuyện người dùng phân hệ Quản lý tài khoản và xác thực:**

| STT | Nhu cầu (User Story: Là..., Tôi muốn..., Để...)                                                                           | Yêu cầu (Chức năng tương ứng)    |
| :-: | :------------------------------------------------------------------------------------------------------------------------ | :------------------------------- |
|  1  | Là người dùng mới, tôi muốn đăng ký tài khoản bằng email và mật khẩu để có không gian riêng lưu ví và giao dịch của mình. | Đăng ký tài khoản                |
|  2  | Là người dùng, tôi muốn đăng nhập bằng email và mật khẩu để truy cập dữ liệu của mình.                                    | Đăng nhập bằng email             |
|  3  | Là người dùng, tôi muốn đăng nhập bằng tài khoản Google để vào ứng dụng nhanh mà không phải nhớ thêm mật khẩu.            | Đăng nhập bằng Google            |
|  4  | Là người dùng, tôi muốn đăng xuất để bảo vệ dữ liệu khi dùng thiết bị chung.                                              | Đăng xuất                        |
|  5  | Là người dùng, tôi muốn đặt lại mật khẩu qua email khi quên để lấy lại quyền truy cập mà không mất dữ liệu.               | Quên và đặt lại mật khẩu         |
|  6  | Là người dùng, tôi muốn cập nhật họ tên, ảnh đại diện và thông tin cơ bản để thông tin hiển thị đúng với bản thân.        | Quản lý hồ sơ cá nhân            |
|  7  | Là người dùng Việt Nam, tôi muốn tiền tệ VND và tiếng Việt được thiết lập sẵn để dùng ngay mà không phải cấu hình.        | Thiết lập mặc định cho tài khoản |

**Danh mục các chức năng chi tiết:**

- **Đăng ký tài khoản:** Cho phép tạo tài khoản bằng email và mật khẩu. Kiểm tra email hợp lệ và chưa được sử dụng, mật khẩu đáp ứng quy định của hệ thống; nếu dữ liệu không hợp lệ, chỉ rõ nội dung cần sửa.
- **Đăng nhập bằng email:** Xác thực bằng email và mật khẩu. Nếu thông tin không chính xác, thông báo đăng nhập thất bại mà không cho biết trường nào sai.
- **Đăng nhập bằng Google:** Cho phép đăng nhập nhanh qua OAuth bằng tài khoản Google. Nếu người dùng từ chối cấp quyền hoặc xác thực thất bại, thông báo và quay lại màn hình đăng nhập.
- **Đăng xuất:** Kết thúc phiên làm việc hiện tại; sau khi đăng xuất, người dùng phải đăng nhập lại để truy cập dữ liệu.
- **Quên và đặt lại mật khẩu:** Gửi mã xác thực (OTP) hoặc liên kết đặt lại mật khẩu đến email đã đăng ký, sau đó cho phép đặt mật khẩu mới. Nếu mã hoặc liên kết sai hoặc hết hạn, thông báo và cho phép yêu cầu lại.
- **Quản lý hồ sơ cá nhân:** Cho phép xem và cập nhật họ tên, ảnh đại diện và thông tin cá nhân cơ bản.
- **Thiết lập mặc định cho tài khoản:** Tài khoản mới có đơn vị tiền tệ mặc định là VND và ngôn ngữ mặc định là tiếng Việt.

**Các quy định và ràng buộc nghiệp vụ liên quan:**

1. **Email duy nhất:** Mỗi email chỉ gắn với một tài khoản.
2. **Bảo vệ mật khẩu:** Mật khẩu không được lưu hoặc hiển thị dưới dạng văn bản thường.
3. **Đặt lại mật khẩu có thời hạn:** Mã hoặc liên kết đặt lại chỉ dùng được trong thời hạn hiệu lực và không dùng lại sau khi đã đặt mật khẩu mới. Thời hạn cụ thể do nhóm xác định khi thiết kế.
4. **Giới hạn quyền truy cập:** Backend kiểm tra phiên đăng nhập trước khi cung cấp dữ liệu. Mỗi người dùng chỉ xem và thao tác trên dữ liệu thuộc tài khoản của mình.
5. **Giá trị mặc định:** Tài khoản mới sử dụng VND và tiếng Việt cho đến khi người dùng thay đổi, nếu tính năng này được hỗ trợ.
