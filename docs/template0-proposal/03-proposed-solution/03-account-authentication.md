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
|  8  | Là Mod, tôi muốn xử lý các yêu cầu hỗ trợ của người dùng để giải quyết kịp thời sự cố liên quan đến tài khoản.            | Xử lý yêu cầu hỗ trợ             |
|  9  | Là Mod, tôi muốn khóa hoặc mở khóa tài khoản User kèm lý do để ngăn tài khoản vi phạm và khôi phục khi khóa nhầm.         | Khóa và mở khóa tài khoản User   |
| 10  | Là quản trị hệ thống, tôi muốn mọi thao tác của Mod được lưu lịch sử để truy vết khi có tranh chấp.                       | Lưu lịch sử thao tác của Mod     |
| 11  | Là người dùng, tôi muốn Mod không tự ý xem hay sửa dữ liệu tài chính riêng tư của tôi để yên tâm khi sử dụng.             | Phân quyền User và Mod           |
| 12  | Là Mod, tôi muốn đăng nhập vào khu vực riêng của Mod để chỉ người được cấp quyền mới truy cập được.                       | Đăng nhập Mod và Mod Portal      |

**Danh mục các chức năng chi tiết:**

- **Đăng ký tài khoản:** Cho phép tạo tài khoản bằng email và mật khẩu. Kiểm tra email hợp lệ và chưa được sử dụng, mật khẩu đáp ứng quy định của hệ thống; nếu dữ liệu không hợp lệ, chỉ rõ nội dung cần sửa.
- **Đăng nhập bằng email:** Xác thực bằng email và mật khẩu. Nếu thông tin không chính xác, thông báo đăng nhập thất bại mà không cho biết trường nào sai.
- **Đăng nhập bằng Google:** Cho phép đăng nhập nhanh qua OAuth bằng tài khoản Google. Nếu người dùng từ chối cấp quyền hoặc xác thực thất bại, thông báo và quay lại màn hình đăng nhập. Nếu email Google trùng với tài khoản đã có, hệ thống không tạo tài khoản mới mà liên kết vào tài khoản đó sau khi xác minh email (đề xuất, chờ nhóm xác nhận).
- **Đăng xuất:** Kết thúc phiên làm việc hiện tại; sau khi đăng xuất, người dùng phải đăng nhập lại để truy cập dữ liệu. Người dùng có thể chọn đăng xuất khỏi mọi thiết bị để thu hồi toàn bộ phiên đang mở. Mod đăng xuất khỏi Mod Portal theo cách tương tự.
- **Quên và đặt lại mật khẩu:** Gửi mã xác thực (OTP) hoặc liên kết đặt lại mật khẩu đến email đã đăng ký, sau đó cho phép đặt mật khẩu mới. Nếu mã hoặc liên kết sai hoặc hết hạn, thông báo và cho phép yêu cầu lại. Tài khoản chỉ đăng ký bằng Google chưa có mật khẩu; có thể tạo mật khẩu qua chức năng này (đề xuất, chờ nhóm xác nhận). Khi mật khẩu được đổi hoặc đặt lại, các phiên đang mở bị thu hồi. Hệ thống giới hạn số lần yêu cầu gửi mã hoặc liên kết và số lần thử mã.
- **Quản lý hồ sơ cá nhân:** Cho phép xem và cập nhật họ tên, ảnh đại diện và thông tin cá nhân cơ bản.
- **Thiết lập mặc định cho tài khoản:** Tài khoản mới có đơn vị tiền tệ mặc định là VND và ngôn ngữ mặc định là tiếng Việt.
- **Xử lý yêu cầu hỗ trợ:** Mod tiếp nhận và xử lý các yêu cầu hỗ trợ của người dùng; các loại yêu cầu cụ thể do nhóm xác định khi thiết kế.
- **Khóa và mở khóa tài khoản User:** Mod khóa hoặc mở khóa tài khoản User và bắt buộc ghi lý do. Khi tài khoản bị khóa, các phiên đang mở bị thu hồi và người dùng không đăng nhập được bằng email lẫn Google; sau khi mở khóa, người dùng đăng nhập lại bình thường. Backend kiểm tra vai trò Mod ở mọi thao tác này, không chỉ dựa vào việc tách form đăng nhập hay ẩn giao diện.
- **Lưu lịch sử thao tác của Mod:** Mỗi thao tác khóa, mở khóa và xử lý yêu cầu được lưu lại gồm người thực hiện, tài khoản bị tác động, lý do và thời điểm.
- **Đăng nhập Mod và Mod Portal:** Mod đăng nhập vào khu vực dành riêng cho Mod (Mod Portal); người dùng thường không truy cập được khu vực này, và quyền được kiểm tra tại backend.

**Các quy định và ràng buộc nghiệp vụ liên quan:**

1. **Email duy nhất:** Mỗi email chỉ gắn với một tài khoản, kể cả khi đăng nhập bằng email và mật khẩu hay bằng Google.
2. **Bảo vệ mật khẩu:** Mật khẩu không được lưu hoặc hiển thị dưới dạng văn bản thường. Cùng một chính sách mật khẩu áp dụng cho đăng ký, đổi mật khẩu, đặt lại mật khẩu và tài khoản Mod; nội dung chính sách do nhóm xác định khi thiết kế.
3. **Đặt lại mật khẩu có thời hạn:** Mã hoặc liên kết đặt lại chỉ dùng được trong thời hạn hiệu lực và không dùng lại sau khi đã đặt mật khẩu mới. Hệ thống giới hạn số lần yêu cầu gửi mã hoặc liên kết và số lần thử mã trong một khoảng thời gian. Thời hạn và ngưỡng cụ thể do nhóm xác định khi thiết kế.
4. **Giới hạn quyền truy cập:** Backend kiểm tra phiên đăng nhập và vai trò trước khi cung cấp dữ liệu hoặc thực hiện thao tác. Mỗi người dùng chỉ xem và thao tác trên dữ liệu thuộc tài khoản của mình.
5. **Giá trị mặc định:** Tài khoản mới sử dụng VND và tiếng Việt cho đến khi người dùng thay đổi, nếu tính năng này được hỗ trợ.
6. **Hai vai trò User và Mod:** Tài khoản đăng ký mới mặc định là User; quyền Mod do nhóm vận hành cấp, không cho tự đăng ký. Phạm vi quyền Mod và cách cấp tài khoản Mod đang ở trạng thái đề xuất, chờ nhóm xác nhận.
7. **Giới hạn quyền của Mod:** Mod chỉ xử lý yêu cầu hỗ trợ và khóa hoặc mở khóa tài khoản User; Mod không được tự ý xem hoặc chỉnh sửa dữ liệu tài chính riêng tư của người dùng.
8. **Lý do và lịch sử thao tác:** Khóa hoặc mở khóa tài khoản phải kèm lý do; các thao tác của Mod được lưu lịch sử để truy vết.
9. **Phiên đăng nhập:** Đăng xuất chỉ kết thúc phiên hiện tại; đăng xuất khỏi mọi thiết bị thu hồi toàn bộ phiên. Phiên cũng bị thu hồi khi đổi hoặc đặt lại mật khẩu và khi tài khoản bị khóa. Thời hạn phiên do nhóm xác định khi thiết kế (phiên Mod có thể ngắn hơn phiên User).

Nguồn: [Word proposal, Phần II — Nhóm 1](<../../../references/[NMCNPM - CNTN2024 - Nhóm 1] Bản Propose Dự Án_ Ví Nhỏ.docx>).
