#### Quản lý tài khoản và xác thực

Phân hệ nền tảng của Pumo: xác định ai được vào hệ thống, vào bằng cách nào và được phép làm gì. Phân hệ gồm hai khu vực tách biệt: **User** (người dùng cuối quản lý tài chính cá nhân) và **Mod Portal** (cổng quản trị dành cho Mod). Theo yêu cầu môn học, nhóm Authentication gồm đăng ký, đăng nhập, đăng xuất, user profile và reset password; phần Mod và Mod Portal là bổ sung của nhóm.

##### Bảng câu chuyện người dùng

| Nhu cầu | Yêu cầu |
| :-- | :-- |
| Là người dùng mới, tôi muốn tạo tài khoản bằng email và mật khẩu để số liệu thu chi của tôi được lưu riêng cho mình. | Đăng ký tài khoản |
| Là người dùng đã đăng ký, tôi muốn đăng nhập để chỉ mình tôi xem và sửa được ví, giao dịch và ngân sách của mình trên mọi thiết bị. | Đăng nhập User (email/mật khẩu, Google OAuth) |
| Là người dùng, tôi muốn đăng xuất và để phiên tự hết hạn khi không dùng, để người khác không xem được tài chính của tôi trên máy chung. | Đăng xuất và quản lý phiên |
| Là người dùng đã quên mật khẩu, tôi muốn tự đặt lại qua email mà không phải tạo tài khoản mới và mất dữ liệu cũ. | Quên và đặt lại mật khẩu |
| Là người dùng đã đăng ký, tôi muốn mật khẩu đăng nhập của tôi không thể dễ dàng dò được. | Bảo vệ mật khẩu và chống dò mật khẩu |
| Là người dùng, tôi muốn cập nhật tên, ảnh đại diện và dùng sẵn VND, tiếng Việt để ứng dụng đúng với thói quen của tôi. | Quản lý hồ sơ cá nhân |
| Là Mod, tôi muốn đăng nhập bằng tài khoản riêng, tách khỏi tài khoản người dùng, để chỉ người được cấp quyền mới vào được khu quản trị. | Đăng nhập Mod |
| Là Mod, tôi muốn có một cổng riêng để xem và xử lý tài khoản người dùng (khóa, mở khóa, hỗ trợ khi có sự cố) mà không phải thao tác trực tiếp trên cơ sở dữ liệu. | Mod Portal: quản lý tài khoản người dùng |
| Là người dùng, tôi muốn Mod chỉ quản lý tài khoản của tôi chứ không xem được số dư và giao dịch cá nhân của tôi. | Phân quyền theo vai trò (RBAC) |
| Là chủ hệ thống, tôi muốn mọi thao tác của Mod được ghi lại để truy vết khi có tranh chấp hoặc lạm quyền. | Nhật ký thao tác quản trị (audit log) |

##### Danh mục yêu cầu chức năng xác thực

| Mã | Chức năng | Mô tả ngắn | Vai trò | Nguồn |
| :-- | :-- | :-- | :-- | :-- |
| AUTH-01 | Đăng ký | Tạo tài khoản bằng email và mật khẩu; email phải duy nhất. | User | Word, Requirement |
| AUTH-02 | Đăng nhập User | Đăng nhập bằng email/mật khẩu hoặc Google OAuth. | User | Word, Requirement |
| AUTH-03 | Đăng xuất | Kết thúc phiên hiện tại; vô hiệu hóa token của phiên. | User | Word, Requirement |
| AUTH-04 | Quên và đặt lại mật khẩu | Gửi OTP hoặc liên kết qua email để đặt mật khẩu mới. TODO: nhóm chọn một cơ chế (Word chưa chọn). | User | Word, Requirement |
| AUTH-05 | Hồ sơ cá nhân | Xem và cập nhật tên, ảnh đại diện; mặc định VND và tiếng Việt; đổi mật khẩu khi đã đăng nhập. | User | Word, Requirement |
| AUTH-06 | Đăng nhập Mod | Mod đăng nhập bằng tài khoản riêng qua lối vào của Mod Portal, không dùng chung form với User. | Mod | Bổ sung của nhóm, chờ duyệt |
| AUTH-07 | Mod Portal: quản lý tài khoản | Tìm kiếm, xem trạng thái, khóa và mở khóa tài khoản User; không hiển thị dữ liệu ví và giao dịch. | Mod | Bổ sung của nhóm, chờ duyệt |
| AUTH-08 | Phân quyền theo vai trò | Mỗi API kiểm tra vai trò (User hoặc Mod); User không vào được Mod Portal và ngược lại. | Hệ thống | Bổ sung của nhóm, chờ duyệt |
| AUTH-09 | Nhật ký thao tác quản trị | Ghi lại ai, làm gì, lên tài khoản nào, lúc nào cho mọi thao tác của Mod. | Hệ thống | Bổ sung của nhóm, chờ duyệt |

##### Quy định bảo mật

Các quy định dưới đây là đề xuất ban đầu; các giá trị cụ thể (độ dài, số lần, thời hạn) do nhóm chốt ở giai đoạn phân tích và thiết kế.

| Mã | Quy định | Liên quan |
| :-- | :-- | :-- |
| SEC-01 | Mật khẩu không bao giờ lưu dạng thô; chỉ lưu giá trị băm bằng thuật toán băm mật khẩu có salt (TODO: chốt argon2id hoặc bcrypt). | AUTH-01, AUTH-05 |
| SEC-02 | Mật khẩu có độ dài tối thiểu và không nằm trong danh sách mật khẩu quá phổ biến (TODO: chốt số ký tự tối thiểu). | AUTH-01, AUTH-05 |
| SEC-03 | Giới hạn số lần đăng nhập sai liên tiếp; vượt ngưỡng thì tạm khóa hoặc làm chậm lần thử tiếp theo (TODO: chốt ngưỡng và thời gian khóa). Mod áp dụng ngưỡng chặt hơn User. | AUTH-02, AUTH-06 |
| SEC-04 | Thông báo lỗi đăng nhập và đặt lại mật khẩu không tiết lộ email có tồn tại trong hệ thống hay không. | AUTH-02, AUTH-04 |
| SEC-05 | OTP hoặc liên kết đặt lại mật khẩu dùng một lần, hết hạn nhanh (TODO: chốt thời hạn), và vô hiệu sau khi dùng. | AUTH-04 |
| SEC-06 | Phiên có thời hạn; đăng xuất và đổi mật khẩu làm các phiên cũ mất hiệu lực. Phiên Mod ngắn hơn phiên User (TODO: chốt thời hạn). | AUTH-03, AUTH-06 |
| SEC-07 | Mọi dữ liệu truyền qua HTTPS; token phiên không để lộ trong URL. | Toàn phân hệ |
| SEC-08 | Mọi truy vấn dữ liệu tài chính luôn lọc theo chủ sở hữu (user id lấy từ phiên, không lấy từ tham số do client gửi). | AUTH-08 |
| SEC-09 | Mod Portal không đọc được số dư, ví, giao dịch của User; chỉ làm việc trên thông tin tài khoản. | AUTH-07, AUTH-08 |
| SEC-10 | Mọi thao tác của Mod được ghi nhật ký, Mod không tự sửa hoặc xóa được nhật ký của mình. | AUTH-09 |
| SEC-11 | Dữ liệu đầu vào của form xác thực được kiểm tra ở cả client và server (Zod contract dùng chung). | AUTH-01 đến 06 |

TODO: nhóm xác nhận phạm vi của Mod (ngoài khóa và mở khóa tài khoản, Mod còn quản lý gì), cách cấp tài khoản Mod đầu tiên (không cho tự đăng ký), và có bắt buộc xác thực hai lớp cho Mod hay không.

Nguồn: [Word proposal, Phần II — Nhóm 1](<../../../references/[NMCNPM - CNTN2024 - Nhóm 1] Bản Propose Dự Án_ Ví Nhỏ.docx>) và [Requirement môn học](../../../references/Requirement.txt). Phần Mod, Mod Portal, phân quyền, nhật ký và các quy định bảo mật là đề xuất bổ sung của nhóm, chờ duyệt.
