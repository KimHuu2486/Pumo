## Đặc tả yêu cầu phi chức năng

Các yêu cầu phi chức năng quy định mức độ bảo mật, hiệu năng, khả năng sử dụng, độ tin cậy, tính tương thích, khả năng bảo trì và hạn mức sử dụng của Pumo.

- **NFR-01 — Bảo mật (Security)**
  - Mật khẩu được lưu bằng hàm băm dành cho mật khẩu, có salt; không lưu hoặc hiển thị dưới dạng văn bản thường và không lưu dạng có thể khôi phục mật khẩu gốc.
  - Mọi thao tác đặt hoặc đổi mật khẩu áp dụng cùng một chính sách: mật khẩu có ít nhất 8 ký tự, gồm chữ hoa, chữ thường, chữ số và ký tự đặc biệt.
  - Hệ thống sử dụng JWT và Google OAuth 2.0 để xác thực; phiên trình duyệt ưu tiên lưu bằng cookie `HttpOnly`, `Secure`, `SameSite=Strict` giới hạn đúng host API.
  - Email mã xác thực OTP đăng ký và đặt lại mật khẩu hỗ trợ HTML kèm văn bản thuần, gửi qua Brevo HTTPS API từ tên miền đã xác thực DKIM và DMARC (`noreply@pumo.uk`).
  - Dữ liệu truyền giữa client và server được mã hóa bằng HTTPS/TLS.
  - Backend kiểm tra phiên đăng nhập và vai trò User hoặc Mod trước mỗi thao tác.
  - Người dùng chỉ được truy cập dữ liệu của tài khoản mình; Mod được xem nhật ký hoạt động của User nhưng không được xem hoặc sửa dữ liệu tài chính của người dùng.
  - Phiên đăng nhập của User hết hạn sau 30 ngày, phiên của Mod hết hạn sau 1 ngày.
  - Khi tài khoản User nhập sai mật khẩu 5 lần liên tiếp, tài khoản bị tạm khóa đăng nhập trong 15 phút; trạng thái tạm khóa tự mở lại sau 15 phút hoặc ngay khi khôi phục mật khẩu thành công. Trình duyệt từng đăng nhập vào tài khoản được đếm và tạm khóa riêng.
  - Mã OTP (xác nhận email khi đăng ký và đặt lại mật khẩu) có hiệu lực 5 phút, chỉ dùng một lần và bị vô hiệu sau lần nhập sai thứ ba.
  - Yêu cầu đăng ký được tối đa 1 lần trong 15 phút cho mỗi cặp địa chỉ IP và email, và tối đa 10 lần trong 24 giờ cho mỗi email. Đặt lại mật khẩu được gửi mã tối đa 3 lần trong 15 phút cho mỗi email và được đếm riêng với đăng ký. Mã mới làm mất hiệu lực mã cũ cùng mục đích; với đăng ký, chỉ áp dụng cho mã của cùng trình duyệt.
  - Phản hồi đăng ký không cho biết email đã có tài khoản hay chưa.
  - Email đăng ký phải đúng định dạng (đúng một ký tự @, tối đa 254 ký tự), có tên miền nhận được thư (bản ghi MX) và không thuộc danh sách dịch vụ email tạm thời.
  - Tài khoản chỉ được tạo sau khi người đăng ký nhập đúng mã OTP gửi tới email, nhằm xác minh người đăng ký có quyền truy cập email đó; OTP không bảo đảm chặn hoàn toàn đăng ký tự động hoặc email tạm thời.
  - Hệ thống giới hạn tần suất gọi API để kiểm soát lưu lượng và chống spam.
  - Backend kiểm tra quyền truy cập trước khi lấy dữ liệu cho Pumi; Pumi chỉ sử dụng dữ liệu thuộc tài khoản đang đăng nhập.
  - Pumi chỉ truy cập camera sau khi người dùng cho phép; chỉ gửi ảnh được chọn dùng để nhận diện và đóng camera khi rời luồng chụp.
  - Chỉ gửi đến dịch vụ AI ảnh, câu nhập và số liệu tổng hợp cần thiết cho yêu cầu. Không đính kèm email hoặc họ tên từ hồ sơ tài khoản; nội dung ảnh và câu nhập vẫn có thể chứa thông tin cá nhân do người dùng cung cấp.
  - Ảnh đại diện tải lên được kiểm tra chữ ký nhị phân (header) và kích thước khung hình tại máy chủ: chỉ chấp nhận JPEG, PNG hoặc WebP với dung lượng tối đa 128 KiB và kích thước tối đa 1024×1024 điểm ảnh (trình cắt ảnh phía trình duyệt nhận ảnh nguồn JPG, PNG hoặc WebP tối đa 10 MB và xuất khung 256×256 điểm ảnh).
  - Ảnh hóa đơn phải là JPG hoặc PNG, tối đa 5 MB. Mỗi yêu cầu nhận diện dùng một ảnh chứa một hóa đơn để tạo một giao dịch nháp; ảnh có nhiều hóa đơn phải được tách trước khi nhận diện.
  - Pumo xóa ảnh tạm khi người dùng xác nhận, hủy hoặc nháp ảnh hết hạn. Ảnh của yêu cầu không tạo được nháp được xóa khi kết thúc xử lý. Việc lưu dữ liệu ở dịch vụ AI tuân theo chính sách của nhà cung cấp, cần được xác nhận trong bản thiết kế.

- **NFR-02 — Hiệu năng (Performance)**
  - Với ít nhất 95% số yêu cầu, trang chính phải tải xong trong 3 giây, các API nghiệp vụ ghi giao dịch, xem lịch sử và xem ngân sách phải phản hồi trong 2 giây.
  - Với ít nhất 95% yêu cầu hợp lệ, Pumi phải hiển thị bản nháp hoặc câu trả lời cơ bản trong 5 giây; các tác vụ chuyên sâu như nhận diện hóa đơn OCR được cấu hình ngân sách tối đa 10 giây và vòng lặp Agentic nhiều bước có ngân sách 8,5–9 giây. Thời gian này gồm truyền dữ liệu và xử lý AI bên ngoài, không gồm lúc người dùng chụp ảnh, nhập liệu, sửa hoặc xác nhận nháp.
  - Khi kiểm thử Pumi, ghi rõ số yêu cầu đồng thời, lượng dữ liệu, kích thước ảnh và điều kiện mạng. Yêu cầu lỗi hoặc hết thời gian chờ không được tính là đáp ứng mốc 5 giây.

- **NFR-03 — Tính dễ sử dụng (Usability)**
  - Giao diện Web cần rõ ràng và thích ứng với màn hình máy tính, thiết bị di động.
  - Tài khoản mới mặc định sử dụng tiếng Việt và đơn vị tiền tệ VND.
  - Lỗi nhập liệu phải chỉ rõ nội dung cần sửa; riêng sai thông tin đăng nhập dùng thông báo chung, không cho biết trường nào sai (theo FR-1-02).
  - Giao dịch được nhận diện bằng AI luôn phải qua bước người dùng kiểm tra và xác nhận trước khi ghi nhận.
  - Ở kịch bản chuẩn, từ màn hình chính người dùng ghi xong một khoản chi thủ công trong tối đa 4 thao tác: mở biểu mẫu thêm khoản chi, nhập số tiền, chọn ví mục đích và xác nhận. Kịch bản chuẩn dùng ví nguồn và ngày giờ được chọn sẵn, không ghi chú. Mỗi thao tác là một lần chọn một điều khiển hoặc nhập xong một trường; đổi ví nguồn, đổi ngày giờ, thêm ghi chú hoặc chọn mục tiêu nằm ngoài phép đo.
  - OCR, nhập giao dịch bằng ngôn ngữ tự nhiên và hàng chờ phân loại giao dịch đồng bộ điền sẵn số tiền, ngày và nội dung lấy từ ảnh, câu nhập hoặc dữ liệu nguồn để người dùng không phải nhập lại.

- **NFR-04 — Độ tin cậy và toàn vẹn dữ liệu (Reliability)**
  - Số dư ví nguồn thủ công luôn không âm; hệ thống từ chối thao tác làm số dư âm.
  - Chỉ liên kết được ngân hàng hoặc ví điện tử nằm trong danh sách SePay hỗ trợ kết nối; hệ thống không tự sửa dữ liệu biến động gốc từ nguồn. Với nguồn liên kết theo biến động delta (SePay OAuth 2.0 không trả số dư tài khoản gốc thời gian thực, trường `accumulated` bị bỏ qua), ví khởi tạo từ số dư ban đầu do người dùng xác nhận một lần lúc liên kết (`initialBalanceVnd`) rồi tự động cộng/trừ các biến động phát sinh sau thời điểm liên kết (`LinkedAt`). Với nguồn cung cấp snapshot số dư xác nhận, biến động đồng bộ đến muộn vẫn được ghi bổ sung nhưng không làm số dư lùi về trạng thái cũ, và nhiều biến động cùng thời điểm báo số dư khác nhau không được chọn tùy ý theo thứ tự nhận hay mã biến động.
  - Ví liên kết chuyển sang trạng thái chờ đối soát (`AwaitingReconciliation`) khi biến động chi vượt số dư delta ước tính, lịch sử một lần đồng bộ chạm trần 500 biến động chưa lấy hết, kết nối SePay bị ngắt, đồng bộ khi khôi phục ví thất bại, hoặc nguồn snapshot báo số dư 0đ bất thường hay nhiều biến động cùng thời điểm khác số dư. Trong lúc chờ đối soát, hệ thống không dùng phần chưa xác nhận để phân bổ thêm ngân sách (cả cấp thủ công lẫn cấp tự động đầu kỳ), giữ nguyên các khoản đã phân bổ; người dùng có thể xác nhận lại số dư thực tế (`ConfirmedBalanceVnd`) để đối soát lại hoặc gỡ liên kết ví SePay ngay cả khi đang chờ đối soát.
  - Xét riêng một khoản chuyển nội bộ, hai giao dịch cùng số tiền và ngược chiều bù nhau trong tổng số dư. Khi hệ thống mới ghi nhận một phía, tổng số dư hiển thị tạm thời chỉ phản ánh biến động của phía đó. Với hai ví nguồn liên kết, bước ghép dùng hai giao dịch đã đồng bộ và giữ nguyên số dư của cả hai ví.
  - Giao dịch đồng bộ từ ngân hàng và các vế giao dịch thuộc khoản chuyển nội bộ đã ghi nhận (`TransferId != null`) là chỉ đọc, không được sửa hoặc xóa trực tiếp. Hai giao dịch liên kết của một khoản chuyển luôn cùng số tiền.
  - Việc sửa hoặc xóa mềm giao dịch thu chi thủ công, khoản chi mục tiêu và các cập nhật số dư ví nguồn, mức dùng ngân sách, tiền mục tiêu (`TopupVnd` trước `FromSavedVnd`) cùng gỡ xác nhận kỳ định kỳ liên quan được áp dụng nguyên tử cùng nhau; nếu thất bại thì toàn bộ dữ liệu giữ nguyên.
  - Ví nguồn đã phát sinh giao dịch hoặc còn số dư sau khi xóa được lưu trữ tối đa 30 ngày; khi hết hạn 30 ngày và bị xóa hẳn, các giao dịch lịch sử của ví vẫn được giữ dưới nhãn `"Ví đã xóa"`. Ví mục đích được quản lý vòng đời qua tạm ngưng / kích hoạt lại thay vì xóa hẳn.
  - Thao tác xác nhận lặp lại không được tạo thêm giao dịch hoặc trừ tiền lần nữa.
  - Khi thiếu dữ liệu hoặc truy vấn thất bại, Pumi phải thông báo cho người dùng và không tự tạo số liệu.
  - Backend cung cấp số dư, tổng thu chi, chênh lệch và số tiền có thể điều chỉnh ngân sách cho Pumi. Dịch vụ AI chỉ diễn đạt kết quả hoặc đề xuất trong phạm vi số liệu đó; không tự thay số liệu thiếu bằng 0.
  - Nếu dịch vụ AI lỗi hoặc hết thời gian chờ, Pumi thông báo chưa có kết quả và cho thử lại. Khi mất phản hồi, hệ thống kiểm tra kết quả đã lưu trước khi xử lý lại; cùng một yêu cầu không bị tính lượt hoặc ghi giao dịch hai lần.
  - Nháp từ ảnh hết hạn sau 24 giờ kể từ khi tạo, kể cả khi người dùng đóng tab, hết phiên hoặc mất kết nối. Nháp đã hủy hoặc hết hạn không được xác nhận; các trường hợp này không thay đổi dữ liệu tài chính.
  - Cơ sở dữ liệu phải được sao lưu ít nhất mỗi ngày một lần và khôi phục được từ bản sao lưu gần nhất.
  - Cách thực hiện sao lưu và khôi phục được trình bày trong bản thiết kế.

- **NFR-05 — Tính tương thích (Compatibility)**
  - Pumo hoạt động trên các trình duyệt hỗ trợ HTML5, CSS3 và ES6+, gồm Google Chrome, Microsoft Edge, Mozilla Firefox và Safari, trên máy tính và thiết bị di động.

- **NFR-06 — Khả năng bảo trì và triển khai (Maintainability)**
  - Hệ thống sử dụng kiến trúc phân tầng và chia mô-đun theo nhóm chức năng.
  - Ứng dụng được đóng gói, cài đặt bằng Docker hoặc Docker Compose trên Linux Server hoặc môi trường Cloud.
  - Mã nguồn và tài liệu được quản lý bằng Git/GitHub.
  - Backend nghiệp vụ chạy trên ASP.NET Core .NET 10, sử dụng EF Core/Npgsql với PostgreSQL 18. Module Pumi có thể ủy quyền nhận diện văn bản, hóa đơn và điều phối bước Agentic cho dịch vụ Python FastAPI + LangGraph (`apps/pumi-agent`) qua hợp đồng HTTP nội bộ có phiên bản. Pumo API quản lý truy cập, tính toán tài chính, hạn mức, nháp, kiểm duyệt con số và giao dịch. Bộ phân tích cục bộ tiếp tục hỗ trợ văn bản khi không cấu hình dịch vụ AI.
  - Ứng dụng người dùng tập trung vào Web Desktop và Web Mobile (PWA). Production triển khai Web trên Azure Static Web Apps (`pumo.uk`, `mod.pumo.uk`) và API kèm loopback Pumi Agent trên Azure Container Apps Consumption (`api.pumo.uk`); môi trường staging triển khai Web trên Cloudflare Pages (`staging.pumo.uk`, `mod.staging.pumo.uk`) và API trên Render (`api-staging.pumo.uk`).

- **NFR-07 — Hạn mức sử dụng (Usage limits)**
  - Mỗi người dùng có tối đa 20 ví nguồn, tính cả ví đang sử dụng và ví đang lưu trữ chờ xóa hẳn.
  - Mỗi người dùng có tối đa 100 ví nguồn và ví mục đích cộng lại. Tính mỗi ví một lần, gồm cả ví đang sử dụng, ví mục đích đang tạm ngưng và ví nguồn đang lưu trữ chờ xóa hẳn.
  - Mỗi người dùng tạo tối đa 200 giao dịch thủ công mỗi ngày. Số đếm đặt lại lúc 00:00 theo múi giờ Asia/Ho_Chi_Minh.
  - Hạn mức chỉ đếm giao dịch được tạo thủ công trên ví thủ công, kể cả giao dịch do Pumi tạo. Với khoản chuyển nội bộ, số đếm tăng theo số giao dịch thủ công được tạo mới. Chuyển giữa hai ví thủ công tính hai lượt. Tạo đối ứng mới trên ví thủ công khi ghép với ví liên kết tính một lượt. Ghép giao dịch đã có giữ nguyên số đếm. Giao dịch đồng bộ không tính.
  - Khi thao tác tạo ví hoặc giao dịch mới sẽ vượt hạn mức tương ứng, hệ thống từ chối và thông báo hạn mức đã đạt.
  - Mỗi người dùng có tối đa 15 lượt Pumi mỗi ngày, đặt lại lúc 00:00 theo múi giờ Asia/Ho_Chi_Minh. Lượt được tính vào ngày hệ thống lưu kết quả xử lý thành công, gồm bản nháp, câu trả lời, phân tích, gợi ý hoặc phản hồi yêu cầu làm rõ từ AI.
  - Từ chối đầu vào trước khi gọi AI, lỗi kỹ thuật hoặc hết thời gian chờ mà chưa có kết quả không tính lượt. Hủy nháp sau khi đã có kết quả vẫn tính lượt. Nếu gửi lại cùng yêu cầu và đã có kết quả được lưu, hệ thống trả lại kết quả đó, không tính thêm.
  - Chụp hóa đơn qua U506 rồi nhận diện theo U501 là một yêu cầu, chỉ tính một lượt. Xem, sửa, xác nhận hoặc hủy nháp đã có không tính thêm lượt Pumi; xác nhận ghi giao dịch vẫn áp dụng hạn mức giao dịch thủ công.
  - Khi hết lượt Pumi, hệ thống từ chối yêu cầu AI mới nhưng vẫn cho xử lý nháp còn hiệu lực. Tổng số lượt thành công trong ngày không được vượt 15, kể cả khi người dùng gửi nhiều yêu cầu cùng lúc.
