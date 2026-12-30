# Kiểm tra giao diện Pumo ngày 30/12/2026

Phiên bản [3590160](https://github.com/KimHuu2486/Pumo/commit/3590160) có 22 phát hiện trong đợt kiểm tra này. Ưu tiên ba tình huống ảnh hưởng đến thao tác và dữ liệu người dùng. Sau đó nên sửa chung cách bố trí nút trong Đăng xuất và Tùy chỉnh giao diện ví, rồi xử lý phản hồi lỗi khi tạo mục tiêu.

Mở [index.html](index.html) trong trình duyệt từ bản sao repo để lọc theo khu vực và mức độ, phóng to ảnh, thử ba mẫu Đăng nhập, Đăng xuất và Tạo mục tiêu. Mẫu dùng dữ liệu giả và không kết nối backend. GitHub hiển thị mã nguồn HTML. Danh sách dưới đây dùng được trực tiếp trên GitHub.

## Phạm vi

- Chrome trên Windows, giả lập chiều rộng 320, 390, 768, 1024, 1366 và 1440 px. Đã xem các giao diện Sáng, Tối và Giấy ấm trên một số kích thước đại diện. Các kích thước tính theo pixel CSS.
- Đăng nhập, đăng ký, khôi phục, 15 tuyến người dùng, đăng nhập Mod, 4 tuyến kiểm duyệt, Tối giản và 6 trạng thái Lab ở 4 kích thước. Thử dữ liệu sandbox kỳ trống và mẫu ngày 11/11/2026 có giao dịch. Ảnh toàn trang có thể chứa thanh điều hướng cố định ở giữa ảnh do cách chụp.
- Đã kiểm tra Tab và Escape ở Ghi giao dịch, Tạo mục tiêu, Tạo lịch, Lọc giao dịch và Chuyển ví. Cả 5 trả focus về đúng nút mở. Không đo được tràn ngang toàn tài liệu trên các tuyến chính. Một số nhãn và nhóm nút vẫn bị cắt bên trong.
- Dùng Playwright và axe-core có chọn lọc. Đo đối số khởi tạo nút Google trên bản API cục bộ với SDK giả. Chưa chạy OAuth, OTP, giao dịch hoặc camera thật, Safari, bàn phím ảo trên thiết bị và trình đọc màn hình. Bộ E2E hiện có ghi nhận 29 ca đạt trước khi dừng để chạy các bước chuyên biệt.
- Rà 37 cụm `dialog-actions` trong 28 tệp TSX. Hai trường hợp có ảnh xác nhận lỗi xếp nút là Đăng xuất và Tùy chỉnh giao diện ví. Cần kiểm tra thêm nhánh có điều kiện ở ảnh đại diện, xác minh OTP, Google mô phỏng, ảnh hóa đơn và chi tiết giao dịch. [Quy tắc lưới hai cột](../../apps/web/src/styles/components/dialog.css#L383) chỉ áp dụng cho một số loại hộp thoại.

## Danh sách kiểm tra

Mức độ là đánh giá trong đợt rà soát. P1 ưu tiên xử lý trước vì có thể làm hụt thao tác, mất nội dung đang nhập hoặc hiểu sai ngày. P2 ảnh hưởng tương tác và khả năng tiếp cận. P3 cải thiện cách đọc và độ nhất quán.

### 01. P1 · Đăng nhập · Bấm đăng nhập lần đầu bị hụt sau khi sửa lỗi

Ở 320 × 640, gửi form trống, điền đúng hai ô rồi bấm giữa nút Đăng nhập khi mật khẩu còn focus. Nút dịch lên từ `y=533` đến `y=503` theo tọa độ màn hình. `pointerdown` ở nút chính, `pointerup` ở nút Google, click vào vùng chứa. Không có submit. Lần hai mới vào Tổng quan. 390 và 1440 cũng dịch vị trí nhưng lần thử tại tâm nút vẫn thành công.

**Đề xuất.** Khi người dùng sửa một trường đã báo lỗi, cập nhật lỗi ngay trong lúc nhập. Giữ chỗ cho dòng lỗi để vùng bấm đứng yên. Kiểm tra cả click sát mép dưới và Enter. Một lần kích hoạt hợp lệ phải tạo đúng một submit.

[Ảnh 1](images/320-before.jpg) · [Ảnh 2](images/320-after.jpg) · [Mã liên quan](../../apps/web/src/features/auth/Phase2LoginPage.tsx#L46)

### 02. P1 · Giao dịch · Bộ lọc đảo vị trí ngày và tháng so với danh sách

Chọn lịch tháng 11 trong dữ liệu mẫu. Danh sách ghi 01/11/2026, còn ô Từ ngày trên Chrome Windows hiển thị 11/01/2026 cho cùng giá trị 2026-11-01. Đã đặt locale trang thử là vi-VN. Đây là rủi ro đọc sai khoảng lọc trên máy dùng định dạng khác, chưa thấy sai dữ liệu lưu.

**Đề xuất.** Hiện khoảng đã chọn bằng chữ ngay cạnh thao tác Áp dụng, ví dụ “1 đến 11 tháng 11 năm 2026”. Dùng cùng cách diễn giải ở các bộ lọc ngày. Kiểm tra lại với ngày và tháng đều nhỏ hơn 13 trên hệ điều hành khác.

[Ảnh 1](images/320r-wallets-transactions.jpg) · [Ảnh 2](images/320r-filters.jpg) · [Mã liên quan](../../apps/web/src/features/wallets/TransactionFilters.tsx#L153)

### 03. P1 · Biểu mẫu · Đóng bằng Escape làm mất nội dung chưa lưu

Nhập 47800 trong Ghi giao dịch hoặc “Học phí tháng 4” trong Tạo mục tiêu và Tạo lịch. Nhấn Escape rồi mở lại. Cả ba form xóa nội dung vừa nhập mà chưa hỏi. Đây là mất bản nháp trong phiên, không ảnh hưởng sổ đã lưu.

**Đề xuất.** Khi nội dung thực sự thay đổi, cho phép giữ bản nháp trong bộ nhớ của phiên hoặc hỏi trước khi bỏ. Kiểm tra X, bấm nền, Escape và nút quay lại. Xóa bản nháp khi đăng xuất.

[Ảnh 1](images/edit-record.jpg) · [Ảnh 2](images/reopen-record.jpg) · [Ảnh 3](images/edit-goal.jpg) · [Ảnh 4](images/reopen-goal.jpg) · [Ảnh 5](images/edit-schedule.jpg) · [Ảnh 6](images/reopen-schedule.jpg) · [Mã liên quan](../../apps/web/src/components/Modal.tsx#L89)

### 04. P2 · Ví · Nhãn nút Xem trước thay đổi bị cắt ở cả hai đầu

Ví nguồn → bấm biểu tượng ví. Tại 390 px, nút chính rơi vào cột trái rộng 124 px. Chữ chạm và vượt mép nút, trong khi Hủy chiếm cột rộng phía trên. Bộ chọn màu cũng lặp như form mục tiêu.

**Đề xuất.** Đưa Mặc định lên cạnh tiêu đề phần tùy chỉnh. Chân hộp thoại còn Hủy và Xem trước. Giữ bước xem trước hiện có. Kiểm tra với cỡ chữ 125% và 200%.

[Ảnh 1](images/custom.jpg) · [Mã liên quan](../../apps/web/src/features/wallets/CustomizeForm.tsx#L117)

### 05. P2 · Tài khoản · Đăng xuất có ba nút cạnh tranh, nút chính lọt xuống góc trái

Mở menu tài khoản → Đăng xuất. Desktop có ba nút rộng khác nhau, tên nút chỉ nêu phạm vi. Ở 320, 390 và 768 px, lưới 1fr / 1.8fr xếp nút thứ ba vào ô hẹp của hàng sau. Ở 320 px nút chính chỉ rộng 99 px. Chọn phạm vi là thực thi ngay.

**Đề xuất.** Mặc định đăng xuất phiên hiện tại. Đưa tùy chọn đăng xuất mọi thiết bị vào phần nội dung. Chân hộp thoại chỉ giữ Hủy và Đăng xuất. Dùng câu riêng về phiên cục bộ trong sandbox và giữ xử lý chờ, lỗi, Escape.

[Ảnh 1](images/320r-logout.jpg) · [Ảnh 2](images/390w-logout.jpg) · [Mã liên quan](../../apps/web/src/app/shell/GlobalDialogs.tsx#L49)

### 06. P2 · Đăng nhập · Google hẹp hơn hai nút còn lại và thiếu chiều rộng khi khởi tạo

Ở API mode, nút Google có thể thụt vào hai bên. Ảnh đính kèm chỉ minh họa đối chứng ở sandbox. Trong bản API cục bộ dùng SDK giả để đo tham số, phần tử .google-login-mount:empty bị display:none. Mã đọc clientWidth = 0 và bỏ qua width ở cả 390 lẫn 1440. Sandbox dùng nút khác nên không tái hiện đúng giao diện nhà cung cấp.

**Đề xuất.** Đo từ phần tử cha có kích thước, cập nhật khi chiều rộng thay đổi và giữ chỗ lúc tải. Căn hai lựa chọn đăng nhập ngoài theo cùng cột, tôn trọng nút gốc của nhà cung cấp. Xác minh trên staging với SDK thật.

[Ảnh 1](images/390-login.jpg) · [Mã liên quan](../../apps/web/src/features/auth/GoogleLoginButton.tsx#L154)

### 07. P2 · Mục tiêu · Vừa mở đã báo lỗi tiền ở dưới ô biểu tượng

Vào Mục tiêu → Tạo mục tiêu. Chưa nhập gì đã có “Nhập số tiền nguyên hợp lệ” cách trường tiền hai nhóm điều khiển. Sandbox tính thử rồi in previewError. Mã có điều kiện riêng cho API mode nên không suy rộng lỗi này sang production.

**Đề xuất.** Chờ người dùng sửa rồi rời ô hoặc bấm tạo. Đặt lỗi ngay cạnh số tiền, liên kết với ô bằng aria-describedby. Giữ dữ liệu còn lại và đưa focus về trường lỗi đầu tiên.

[Ảnh 1](images/390w-new-goal.jpg) · [Mã liên quan](../../apps/web/src/features/budgets/PlanningActionModal.tsx#L409)

### 08. P2 · Mục tiêu · Thanh màu dài lặp lại bảng màu, khó hình dung kết quả

Mở tạo mục tiêu. Ô chọn màu gốc giống một thanh tiến độ. Sáu chấm màu nằm ngay dưới, còn tên biểu tượng nằm trong một danh sách riêng. Nút cuối ghi chung chung “Xác nhận”.

**Đề xuất.** Dùng một hàng màu có dấu chọn và một nút màu tùy chỉnh. Ghép biểu tượng với màu đã chọn trong bản xem trước. Nút cuối ghi Tạo mục tiêu. Dùng chung cách chọn màu với ví.

[Ảnh 1](images/390w-new-goal.jpg) · [Mã liên quan](../../apps/web/src/features/budgets/PlanningActionModal.tsx#L680)

### 09. P2 · Định kỳ · Form tạo lịch điền sẵn 50000 và thiếu đơn vị

Vào Lịch định kỳ → Tạo lịch. 50000 là giá trị thật của draft, không phải gợi ý mờ. Người dùng có thể bỏ qua vì tưởng là ví dụ. Các form ghi sổ khác hiển thị đơn vị đồng và dùng cách nhập khác.

**Đề xuất.** Dùng chung trường tiền với Ghi giao dịch. Lịch mới bắt đầu trống, có ví dụ và đơn vị, yêu cầu người dùng xác nhận số tiền. Lịch sửa giữ số tiền cũ.

[Ảnh 1](images/390w-new-schedule.jpg) · [Ảnh 2](images/key-record.jpg) · [Mã liên quan](../../apps/web/src/features/recurring/ScheduleDialog.tsx#L36)

### 10. P2 · Giao dịch · Chân hộp thoại che một phần trường nhập khi vừa mở

Ở 390 × 844, nút Áp dụng phủ một phần bộ chọn trạng thái. Ở 320 × 640 hiện tượng tương tự xảy ra với giờ chuyển và mục đích của lịch. Có thể cuộn tiếp. Trong các lần thử Tab ở 390 px, chưa thấy trường đang focus bị kẹt.

**Đề xuất.** Tách phần cuộn khỏi footer, thêm scroll-padding-bottom bằng chiều cao thực của footer. Khi chọn trường hoặc hiện bàn phím, toàn bộ nhãn và ô đang thao tác phải nằm trên footer.

[Ảnh 1](images/390w-filters.jpg) · [Ảnh 2](images/320r-transfer.jpg) · [Ảnh 3](images/320r-new-schedule.jpg) · [Mã liên quan](../../apps/web/src/styles/components/dialog.css#L383)

### 11. P2 · Điều hướng · Các tab cuối khó phát hiện trên điện thoại

Ở 320 px, lịch sử giao dịch nằm giữa hai nhãn bị xén. Mod Portal chỉ thấy ba mục, không còn chữ nào của Lịch sử thao tác khi ở tab đầu. Có thể cuộn ngang, nhưng thiếu chỉ dẫn rõ ràng.

**Đề xuất.** Dùng nút Thêm hoặc bộ chọn có tên mục hiện tại ở bề rộng hẹp. Nếu giữ tab cuộn, hiển thị dấu cuộn có thể bấm và tự đưa toàn bộ nhãn đang chọn vào giữa.

[Ảnh 1](images/320r-wallets-transactions.jpg) · [Ảnh 2](images/320r-mod-users.jpg) · [Ảnh 3](images/390-mod-activity.jpg) · [Mã liên quan](../../apps/web/src/features/mod/ModWorkspace.tsx)

### 12. P2 · Điều hướng · Nút Ghi sổ có tên đọc khác hẳn chữ hiển thị

Thanh dưới hiển thị “Ghi sổ” nhưng aria-label là “Ghi giao dịch mới”. Playwright tìm theo tên nút Ghi sổ không thấy. Truy cập qua .mobile-bottom-fab vẫn mở đúng hộp thoại.

**Đề xuất.** Đưa nguyên cụm chữ hiển thị vào tên truy cập, ví dụ “Ghi sổ, tạo giao dịch mới”. Kiểm tra bằng getByRole theo chữ hiển thị và điều khiển giọng nói.

[Ảnh 1](images/390-pumi.jpg) · [Ảnh 2](images/key-record.jpg) · [Mã liên quan](../../apps/web/src/components/AppShell.tsx#L651)

### 13. P2 · Báo cáo · Chữ trên nền xanh tối thiếu tương phản

Chọn Tối, mở Báo cáo trong kỳ trống. axe-core đo `.empty-notice > p` có chữ #85948b trên #173326, 14 px thường, tỷ lệ 4,29 trên 1. Mốc kiểm tra AA là 4,5 trên 1.

**Đề xuất.** Đổi token chữ phụ riêng trên nền thông báo và kiểm tra lại ba giao diện. Giữ nền rêu, ưu tiên chữ sáng hơn.

[Ảnh 1](images/390da-reports.jpg) · [Mã liên quan](../../apps/web/src/features/reports/ReportsPage.tsx#L253)

### 14. P2 · Lab · Bấm Try it ở mobile mà chưa nhìn thấy nơi nhập JSON

Mở API Reference → Ghi giao dịch → Try it ở 390 × 844. Sau 1,2 giây, focus ở BODY, đầu textarea tại y=1335, nút gửi tại y=1563. Sau khi gửi, sơ đồ và Inspector chiếm vùng đầu, ô sửa tiếp ở y=1375.

**Đề xuất.** Khi mở, đưa tiêu đề trình soạn vào vùng nhìn thấy và ưu tiên ô nhập. Sau khi gửi cho xem luồng, giữ lối tắt Sửa request cạnh kết quả. Không tự bật bàn phím khi đang xem lại.

[Ảnh 1](images/390lab-try.jpg) · [Ảnh 2](images/lab-end.jpg) · [Mã liên quan](../../apps/web/src/lab/LabTryIt.tsx#L355)

### 15. P2 · Lab · Hai mục Lịch sử request cùng xuất hiện trong một tác vụ

Trong Try it, thanh chọn API có Lịch sử request, bên trong lại có hàng cùng tên và số lượng /100. Hai vị trí cách nhau hơn 1.000 px trên màn hình 390 px. Người dùng khó biết chỗ nào khôi phục JSON.

**Đề xuất.** Giữ một điểm mở lịch sử trong Try it. Nếu cần hai phạm vi, ghi rõ Lịch sử toàn Lab và Request của API này sau khi xác minh từng nguồn dữ liệu.

[Ảnh 1](images/390lab-api.jpg) · [Ảnh 2](images/320lab-history.jpg) · [Mã liên quan](../../apps/web/src/lab/LabApiView.tsx#L540)

### 16. P2 · Kiểm duyệt · Khóa tài khoản được nhấn mạnh trước bước xem nhật ký

Trên thẻ cảnh báo chờ xử lý ở 320 px, Khóa tài khoản là nút xanh đầu tiên. Xem nhật ký nằm bên dưới. Trong mã, thứ tự nút lại bắt đầu bằng xem nhật ký. Khóa còn bước xác nhận, chưa thực hiện khóa thật.

**Đề xuất.** Đưa Xem nhật ký lên trước ở cả giao diện và thứ tự Tab. Tách thao tác khóa khỏi nhóm điều hướng. Màn xác nhận phải ghi tên tài khoản và hậu quả.

[Ảnh 1](images/320r-mod-alerts.jpg) · [Ảnh 2](images/320r-mod-users.jpg) · [Mã liên quan](../../apps/web/src/features/mod/ModWorkspace.tsx#L584)

### 17. P3 · Tối giản · Ngày bị cắt trong các giao dịch gần đây

Ở 390 px, dòng phụ của Tiền nước cần 236 px nhưng chỉ có 210 px nên hiện 11/1… Dữ liệu ví, mục đích và ngày được nối vào một dòng ellipsis.

**Đề xuất.** Giữ ngày ở vùng riêng hoặc nhóm theo ngày. Cho phép rút gọn tên ví dài. Luôn nhìn thấy số tiền và ngày.

[Ảnh 1](images/390w-minimal.jpg) · [Mã liên quan](../../apps/web/src/styles/features/minimal.css#L415)

### 18. P3 · Pumi · Không rõ 0/15 đang đếm gì và “streak” nghĩa là gì

Đầu trang có 0/15 tách khỏi dòng “Chưa có streak”. Chữ “lượt hôm nay” chỉ dành cho trình đọc màn hình. Ở 320 px dòng Streak 2 ngày phải xuống hàng.

**Đề xuất.** Hiện “Đã dùng 0/15 lượt hôm nay” và “Ghi sổ 2 ngày liên tiếp”. Để phần chuỗi ngày xuống hàng riêng khi cần.

[Ảnh 1](images/390-pumi.jpg) · [Ảnh 2](images/320r-pumi.jpg) · [Mã liên quan](../../apps/web/src/features/pumi/PumiPage.tsx#L93)

### 19. P3 · Báo cáo · Kỳ trống vẫn phải cuộn qua hai biểu đồ rỗng

Không có thu chi trong kỳ nhưng vẫn có biểu đồ dòng tiền, thẻ xem giao dịch 0 đồng và khung cơ cấu chi rỗng. Nội dung cao 1.555 px trên màn hình cao 844 px.

**Đề xuất.** Giữ số tổng và lựa chọn đổi kỳ. Thu gọn biểu đồ không có dữ liệu và đưa so sánh kỳ lên gần hơn. Vẫn cho phép chọn kỳ có giao dịch.

[Ảnh 1](images/390da-reports.jpg) · [Mã liên quan](../../apps/web/src/features/reports/ReportsPage.tsx)

### 20. P3 · Giao dịch · Bộ lọc chiếm nhiều hàng trước khi thấy giao dịch đầu tiên

Ở 320 × 640, nút Lọc rơi xuống hàng riêng dưới Tất cả, Chi, Thu. Giao dịch đầu bắt đầu gần y=540. Đây là chi phí bố cục, không phải lỗi mất dữ liệu.

**Đề xuất.** Gộp lọc vào hàng tìm kiếm hoặc dùng nút biểu tượng có nhãn truy cập. Ưu tiên hiển thị đầy đủ giao dịch đầu trước thanh điều hướng dưới.

[Ảnh 1](images/320r-wallets-transactions.jpg) · [Mã liên quan](../../apps/web/src/features/wallets/TransactionHistory.tsx)

### 21. P3 · Lab · Bố cục ba cột ép mẫu JSON ở tablet

Ở 768 px, danh mục, tài liệu và ví dụ chiếm ba cột. Các UUID bị tách nhiều hàng và tên thao tác bị ngắt. Không có tràn toàn trang nên kiểm tra scrollWidth đơn thuần không phát hiện.

**Đề xuất.** Cho thu gọn danh mục khi đọc ví dụ hoặc chuyển Request và Response thành các tab ở bề rộng này. Giữ tùy chọn kéo vùng chia khi đủ chỗ.

[Ảnh 1](images/768lab-api.jpg) · [Mã liên quan](../../apps/web/src/lab/LabApiView.tsx)

### 22. P3 · Đăng nhập · Khẩu hiệu đẩy liên kết trợ giúp ra ngoài màn hình thấp

Ở 320 × 640, trang đăng nhập cao 795 px. Khẩu hiệu xuống bốn dòng, phần tạo tài khoản và quên mật khẩu nằm ngoài khung đầu. Khi có lỗi, trang cao 855 px.

**Đề xuất.** Thu gọn minh họa theo chiều cao, để liên kết quên mật khẩu cạnh trường mật khẩu. Kiểm tra ở chiều cao thấp và cỡ chữ lớn.

[Ảnh 1](images/320w-login.jpg) · [Mã liên quan](../../apps/web/src/styles/legacy/01-foundation.css#L1099)
