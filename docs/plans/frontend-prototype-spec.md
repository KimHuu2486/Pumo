# Đặc tả frontend prototype Pumo

## Mục tiêu và nguồn chuẩn

Xây một web tương tác để Kim Hữu demo luồng phân bổ ngân sách và ghi chi, đồng thời chụp ảnh trình duyệt đưa vào report. Phạm vi 1 trong tài liệu này và [kế hoạch triển khai](frontend-prototype-plan.md) đã được duyệt. Triển khai trên nhánh `feat/VN-26-front-end-demo`; cài dependency, thao tác Git và publish áp dụng quyền riêng.

Nguồn nghiệp vụ đã khảo sát là `submissions/template1/9/report.md`, đặc biệt mục 3.2, 3.3 và các Use Case ở mục 4.2. Report dùng mã `U102`, `U206`…, không dùng mã minh họa `UC-001` trong naming guide. Các phần còn thiếu của report không được tự hoàn thiện bằng chức năng prototype. Khi cần sửa report sau này phải sửa nguồn Markdown và sinh lại, không sửa bản trong `submissions/`.

Các liên kết nghiệp vụ trong tài liệu trỏ tới nguồn được quản lý trong Git: [FR](../template1-analysis/03-requirements-overview/02-functional-requirements.md), [NFR](../template1-analysis/03-requirements-overview/03-non-functional-requirements.md), [danh mục Use Case](../template1-analysis/04-requirements-specification/02-use-case-specifications.md). Bản report đã đọc nằm trong thư mục bị Git ignore; không dùng nó làm đích link bắt buộc trong một checkout sạch.

Nguồn hình thức là file Figma `Pumo`, page **Pumo — Version 2**, ID `172:41218`. Đã kiểm tra bằng Figwright `ping`, `list_files`, `get_pages`: kết nối end-to-end hoạt động, plugin 0.7.0 và chỉ có một file đang kết nối. File key không được plugin cung cấp, vì vậy dùng tên file, session và quan hệ node trong page để nhận diện; không tự dựng URL Figma.

Thứ tự áp dụng nguồn: phạm vi đã chốt cho demo → quy tắc nghiệp vụ trong report → hình thức của instance Version 2 đang hiển thị. Section `254:41009` có 210 frame con trực tiếp, chỉ tham khảo trạng thái nghiệp vụ thứ cấp. Không lấy nó thay cho chuẩn hình thức gốc.

## Phạm vi demo

1. Kim Hữu gõ email và mật khẩu demo rồi đăng nhập.
2. Mở Tổng quan với fixture ban đầu.
3. Mở Kế hoạch → Ngân sách, nhập số tiền **bổ sung** cho Ăn uống, xem ảnh hưởng và xác nhận.
4. Mở Ghi chi, nhập số tiền, chọn ví nguồn, ví mục đích, ngày và ghi chú; xem trước số dư ngay trong form, chỉnh nội dung rồi lưu.
5. Mở Ví → Giao dịch để xem dòng mới và chi tiết.
6. Xem số dư nguồn, Tổng quan, ngân sách và báo cáo cùng cập nhật từ dữ liệu đã lưu.
7. Reload hoặc mở lại ứng dụng trên cùng trình duyệt/origin để tiếp tục.
8. Bật công cụ kiểm thử bằng `?demoTools=1`, chọn Đặt lại dữ liệu mẫu và xác nhận để trở về fixture.

Form phải nhận giá trị bất kỳ trong miền hợp lệ. Không gắn nút với một bộ số kết quả cố định. Tên hiển thị duy nhất là **Kim Hữu**, lấy từ hồ sơ dùng chung cho header, menu tài khoản, thông tin hồ sơ và mọi lời chào có tên. Email mẫu đề xuất `kimhuu@example.com`, mật khẩu demo đề xuất `PumoDemo!2026`; đây là thông tin giả lập ghi trong README/hướng dẫn kiểm thử, không hiển thị trên form đăng nhập thông thường và không phải credential thật.

Chỉ minh họa các đoạn Use Case trong bảng dưới. Không cam kết hoàn thành 45 Use Case, xác thực thật, đồng bộ ngân hàng, thu nhập mới, chuyển tiền, sửa/xóa giao dịch đã lưu, mục tiêu để dành tương tác, lịch định kỳ, thông báo hoặc Pumi AI. Việc chỉnh nội dung trước khi lưu chỉ tác động bản nháp trong form; U211 nằm ngoài phạm vi.

## Liên kết FR, Use Case và NFR

| Phần minh họa                                           | FR trong report                   | Use Case thực tế                                                           | Mức bao phủ và phần loại trừ                                                                                                                                                  |
| ------------------------------------------------------- | --------------------------------- | -------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Đăng nhập demo bằng email, lỗi sai thông tin            | FR-1-02                           | [U102](../template1-analysis/04-requirements-specification/use-case-02.md) | Mô phỏng UI và phiên cục bộ; không JWT, Google, khóa tài khoản, nhật ký backend hoặc phiên 30 ngày                                                                            |
| Đăng xuất phiên demo                                    | FR-1-04                           | [U103](../template1-analysis/04-requirements-specification/use-case-03.md) | Kết thúc phiên tại trình duyệt; không thu hồi phiên mọi thiết bị                                                                                                              |
| Thông tin Kim Hữu trong menu tài khoản                  | FR-1-07                           | [U106](../template1-analysis/04-requirements-specification/use-case-06.md) | Chỉ đọc tên/email, không cập nhật hồ sơ hoặc avatar                                                                                                                           |
| Xem nguồn tiền và chọn ví có sẵn                        | FR-2-01                           | [U201](../template1-analysis/04-requirements-specification/use-case-12.md) | Chỉ đọc danh sách, số dư; không tạo, sửa, ngừng sử dụng ví                                                                                                                    |
| Ghi chi thủ công theo mục đích                          | FR-2-04                           | [U206](../template1-analysis/04-requirements-specification/use-case-16.md) | Luồng chính với ví thủ công, validation, hủy, lưu lỗi và chống xác nhận lặp; không chi bằng tiền mục tiêu, giới hạn 200 giao dịch/ngày hoặc khôi phục mất phản hồi qua server |
| Lịch sử, chi tiết, tìm ghi chú và bộ lọc tối thiểu      | FR-2-10                           | [U212](../template1-analysis/04-requirements-specification/use-case-22.md) | Ngày, ví nguồn, mục đích, thu/chi; không ví đã xóa, chuyển tiền, mục tiêu, phân loại đồng bộ hoặc sửa/xóa giao dịch                                                           |
| Bổ sung tiền chưa phân bổ cho Ăn uống                   | FR-3-02; ghi bản ghi theo FR-3-03 | [U302](../template1-analysis/04-requirements-specification/use-case-24.md) | Chỉ cấp thêm cho kỳ hiện tại; không điều chuyển, thu hồi, cấp lại theo ưu tiên hoặc thay lịch cấp tự động                                                                     |
| Xem mức dùng ngân sách và cảnh báo ngay tại ví mục đích | FR-3-04; phần ngưỡng của FR-3-05  | [U304](../template1-analysis/04-requirements-specification/use-case-26.md) | Kỳ mẫu, đã dùng/hạn mức/còn lại/vượt; không phân hệ Thông báo hoặc điều chỉnh kỳ cũ                                                                                           |
| Tổng quan                                               | FR-3-07                           | [U308](../template1-analysis/04-requirements-specification/use-case-30.md) | Tài sản, phần đã dành, chưa phân bổ, ngân sách và thu/chi; không xử lý mục tiêu, lịch hoặc Pumi                                                                               |
| Báo cáo theo khoảng và mở giao dịch liên quan           | FR-3-08                           | [U309](../template1-analysis/04-requirements-specification/use-case-31.md) | Tổng thu/chi, cơ cấu, biến động, drill-down; không so sánh hai kỳ hoặc phân loại muộn                                                                                         |

Lưu bản ghi phân bổ là trách nhiệm dữ liệu của U302, chưa xây màn lịch sử phân bổ U303. Thiết lập kỳ U301 cũng chưa nằm trong phạm vi. Bảng trên có 10 Use Case được minh họa một phần, không phải 10 Use Case đã hoàn thành.

| NFR    | Áp dụng trong prototype                                                                                      | Giới hạn đánh giá                                                                                                                                                                                                   |
| ------ | ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| NFR-01 | Dữ liệu giả, input mật khẩu che ký tự, không lưu mật khẩu nhập, chỉ chọn ID của fixture hiện tại             | Phiên local không chứng minh bảo mật tài khoản, JWT/OAuth, RBAC, rate limit hoặc hạn mức sản phẩm                                                                                                                   |
| NFR-02 | Đo tải trang và độ đáp ứng form trên máy/trình duyệt được ghi nhận khi nghiệm thu                            | Chưa đo; không dùng thời gian local để tuyên bố đạt SLA 95% trang chính 3 giây/API 2 giây                                                                                                                           |
| NFR-03 | Tiếng Việt, VND, responsive, lỗi rõ trường cần sửa; ghi chi thông thường tối đa 4 thao tác                   | Đếm Mở Ghi chi → Nhập số tiền → Chọn mục đích → Lưu khoản chi; ví thủ công và ngày được chọn sẵn, ghi chú tùy chọn. Mỗi lần nhập trường hoặc chọn giá trị tính một thao tác nghiệp vụ; kiểm tra bằng input thực tế. |
| NFR-04 | Nguồn không âm, xác nhận lặp không trừ hai lần, lưu thất bại giữ nguyên dữ liệu, phân bổ không thành thu/chi | Bảo đảm trong một tab đang ghi; không mô phỏng transaction database, sao lưu hoặc nhiều thiết bị                                                                                                                    |
| NFR-05 | Cùng UI và logic trên desktop/mobile; kế hoạch kiểm tra Chromium, Firefox, WebKit                            | Playwright WebKit không thay thế hoàn toàn Safari/iOS thật; ghi rõ thiết bị thực đã thử                                                                                                                             |
| NFR-06 | UI theo feature, domain độc lập React, schema trong shared, GitHub Actions cho frontend                      | Pages là đích demo tĩnh; không chứng minh triển khai Docker/.NET/PostgreSQL của hệ thống đầy đủ                                                                                                                     |

## Màn hình và control

### Điều hướng và vùng dùng chung

Các hash route đề xuất: `#/login`, `#/overview`, `#/wallets/sources`, `#/wallets/transactions`, `#/budgets`, `#/reports`. Không có hash thì mở Tổng quan nếu đã có phiên, ngược lại mở Đăng nhập. Route được bảo vệ chuyển về đăng nhập và giữ đích hợp lệ để quay lại; hash không nhận diện hiển thị trang ngắn “Không tìm thấy trang” và nút về Tổng quan. Chỉ cho phép các route nội bộ đã khai báo.

Header và sidebar dùng chung. Logo về Tổng quan. Ví mở Nguồn tiền; hai tab Nguồn tiền/Giao dịch hoạt động. Kế hoạch mở Ngân sách. Báo cáo mở báo cáo. Menu tên **Kim Hữu** hiển thị tên/email chỉ đọc và Đăng xuất. Đặt lại dữ liệu mẫu chỉ xuất hiện khi URL có `?demoTools=1` trước dấu `#`. Không cần xây trang cài đặt riêng chỉ để chứa ba thao tác này.

Search toàn ứng dụng, chat, bell, Lịch định kỳ, Pumi, Quét hóa đơn, Tạo lịch, Tạo ví, tab Mục tiêu và control quản lý ví ngoài phạm vi giữ vị trí/hình thức Version 2 với trạng thái không khả dụng và mô tả “Chưa khả dụng”. Không tạo link rỗng, dữ liệu thành công giả hoặc badge có vẻ đang có thông báo thật. Trạng thái không khả dụng có thể nhận focus qua wrapper để người dùng bàn phím đọc lý do; không chỉ biểu đạt bằng màu.

“Phân bổ ngân sách”, “Phân bổ thêm” và “Ghi chi” phải hoạt động dù instance trong ảnh gốc đang mờ/không khả dụng. Đổi sang style enabled cùng vai trò Version 2, không dùng opacity thấp cho control đang tương tác. Link Quản lý ví mở Nguồn tiền; không mở toàn bộ section bổ sung 210 trạng thái.

### Đăng nhập

Nguồn `201:41106`, cụm form `201:41122`.

- Email và mật khẩu là input thực, ban đầu rỗng; người dùng tự gõ, form không in tài khoản, mật khẩu hoặc hướng dẫn demo. Mật khẩu dùng kiểu password.
- Email trim khoảng trắng ngoài và so sánh không phân biệt hoa thường; mật khẩu giữ nguyên ký tự. Email rỗng/sai định dạng và mật khẩu rỗng có lỗi riêng trước submit.
- Sai cặp thông tin: “Email hoặc mật khẩu không đúng”, không chỉ ra trường nào sai. Đúng thì lưu phiên demo và mở đích đang chờ hoặc Tổng quan.
- Khi lưu phiên thất bại, giữ email, báo “Chưa thể lưu phiên đăng nhập. Vui lòng thử lại”; không báo đã đăng nhập thành công. Không lưu mật khẩu nhập vào localStorage/log.
- Enter submit; nút đang xử lý vô hiệu hóa để tránh gửi lặp. Đăng xuất xóa phiên, xóa draft, giữ dữ liệu tài chính; Back hoặc direct link vẫn yêu cầu đăng nhập.

### Tổng quan và nguồn tiền

Nguồn Tổng quan trước/sau `201:41135`, `201:41868`; nguồn tiền `201:41338`, `201:42071`.

- Các card hiển thị ngân sách còn lại, tổng tài sản, tiền đang dành, chưa phân bổ và số dư từng nguồn. Chú thích “Tiền đang dành” gồm phần ngân sách chưa chi và quỹ để dành mẫu; không cộng nó thêm vào tổng tài sản.
- Mức dùng từng mục đích, tỷ lệ và biểu đồ đều dẫn xuất từ snapshot hiện tại. Link ngân sách mở Kế hoạch; Ghi chi mở form; danh sách nguồn là chỉ đọc.
- Dòng Ví dự phòng số dư 0 vẫn xuất hiện ở danh sách đầy đủ; Tổng quan giữ ba nguồn chính như mẫu.
- UI thông thường không có nhãn dữ liệu mẫu/hồ sơ demo, mốc giả lập hoặc giải thích kỹ thuật về lưu cục bộ. Thông tin này chỉ nằm trong hướng dẫn kiểm thử.
- Nếu chưa đọc được snapshot, hiển thị lỗi tải kèm Thử lại/Khôi phục dữ liệu, không vẽ số 0 như dữ liệu thật. Reset cần xác nhận theo quy tắc bên dưới.

### Kế hoạch và phân bổ

Nguồn `201:41619`, `201:42352`; form phân bổ gốc `174:48171`/`174:48172`, các màn trước/sau phân bổ `174:47872`, `174:47982`.

- Hiển thị kỳ 01–30/11/2026, tiền chưa phân bổ và ba ngân sách. Mỗi mục có hạn mức thực cấp, đã dùng, còn lại/vượt, progress và trạng thái.
- Phân bổ thêm mở form cho Ăn uống. Tên mục đích được chọn sẵn và chỉ đọc trong lượt demo này; số tiền là **số bổ sung**, không thay hạn mức hiện có. Các mục đích khác chỉ xem số liệu.
- Khi nhập, bảng Trước/Sau tính lại hạn mức, đã dùng, còn lại và chưa phân bổ. Đã dùng, số dư nguồn, tổng tài sản và thu/chi không đổi vì xem trước hay xác nhận phân bổ.
- Xác nhận phân bổ kiểm tra lại phần chưa phân bổ và lưu bản ghi gồm operation ID, thời điểm, kỳ, mục đích, loại cấp thêm và số tiền. Thành công đóng form, cập nhật toàn ứng dụng và thông báo ngắn; có thể phân bổ tiếp nếu còn tiền.
- Hủy, Escape hoặc rời màn trước khi lưu bỏ draft, không thay hạn mức/lịch sử. Click nền không tự đóng để tránh mất nội dung đang nhập. Lỗi lưu giữ draft và bản cũ, cho sửa hoặc thử lại.

### Ghi chi và xem trước

Nguồn form `201:42879`, card `201:42880`; tham khảo các thông tin xem trước tại `201:42905`, card `201:42906`. Web hiển thị số dư dự kiến trong form ghi chi và dùng nút **Lưu khoản chi**.

- Mở từ Tổng quan hoặc Ví. Số tiền ban đầu rỗng, chọn sẵn nguồn thủ công dùng gần nhất; lần đầu là Tiền mặt. Ngày mặc định 30/11/2026, mục đích ban đầu chưa chọn; ghi chú tùy chọn.
- Chọn nguồn gồm Tiền mặt, Ngân hàng, Ví điện tử và Ví dự phòng; tất cả là ví **thủ công/chưa liên kết** của fixture. Không suy ra trạng thái liên kết chỉ từ tên Ngân hàng hoặc Ví điện tử. Mục đích gồm Ăn uống, Nhà ở & Hóa đơn, Đi lại & Học tập.
- Tab Chi được chọn; Thu không khả dụng trong demo. Input/select dùng semantics thật, label và focus rõ; calendar/select native có thể khác popup Figma nhưng control đóng phải theo mẫu.
- Số tiền, nguồn, mục đích, ngày, ghi chú và số dư dự kiến sau chi hiển thị trong cùng form. Xem trước giữ nguyên sổ giao dịch và số dư đã lưu.
- Người dùng sửa trực tiếp trong form; Hủy bỏ toàn bộ draft. **Lưu khoản chi** validate, kiểm tra lại số dư, ngày và operation ID rồi lưu trực tiếp. Enter submit form theo cùng quy tắc, giữ input và focus trường lỗi khi dữ liệu chưa hợp lệ.
- Thành công đóng dialog, hiển thị “Đã ghi khoản chi” kèm số dư mới và link Xem giao dịch; giữ trang gọi form. Giao dịch mới có mặt trong lịch sử ngay, reload vẫn còn.
- Không cho sửa/xóa giao dịch đã lưu trong lượt này. Một lần xác nhận chỉ tạo một giao dịch kể cả double-click hoặc thử lại cùng operation ID.

### Lịch sử và chi tiết

Nguồn gốc `201:41458`/`201:41578` và `201:42191`/`201:42311`. Các dòng `Transaction / …` đang hiển thị là chuẩn; dòng legacy và empty text đang ẩn không phải bản ghi fixture.

- Sắp theo ngày giờ giao dịch giảm dần; khi bằng nhau dùng thứ tự tạo ổn định. Hiển thị nội dung/ghi chú, mục đích, nguồn, ngày và số tiền có dấu thu/chi.
- Mặc định khoảng 01–30/11/2026 theo mốc cuối tháng. Lọc mở panel nhập ngày từ/đến, nguồn, mục đích, loại thu/chi và tìm theo ghi chú, không phân biệt hoa thường. Áp dụng mới thay kết quả; Hủy giữ bộ lọc trước. Xóa bộ lọc trở về mặc định.
- Từ báo cáo mở vào đây với khoảng ngày và mục đích tương ứng trong hash query, dùng chung bộ lọc. Back/Forward khôi phục bộ lọc qua URL.
- Không có kết quả: “Chưa có giao dịch trong khoảng thời gian này”, giữ điều kiện và cho Xóa bộ lọc; không hiển thị tổng giả. Từ khóa cũng có thể tạo kết quả trống.
- Click/Enter một dòng mở chi tiết chỉ đọc: số tiền, loại, nguồn, mục đích, thời điểm, ghi chú, nguồn gốc Ghi tay. Đóng/Escape trả focus về dòng. Không đưa operation ID kỹ thuật vào giao diện.

### Báo cáo

Nguồn `201:41729`, `201:42462`; cụm tổng hợp `201:41798`, biểu đồ `201:41807`, cơ cấu `201:41844`; chọn khoảng tham chiếu `201:42931`.

- Khoảng mặc định 01–11/11/2026 theo mốc xem của kịch bản, dùng chung với biểu đồ Tổng quan. Cho nhập từ/đến và Áp dụng/Hủy; có thể chọn tháng 10 để xem trạng thái không có dữ liệu. Không tạo số liệu tháng 10 chỉ để giống một flow Figma độc lập.
- Tổng thu, tổng chi, chênh lệch và cơ cấu theo mục đích được tính theo ngày phát sinh. Phân bổ không xuất hiện trong thu/chi. Cơ cấu hiển thị số tiền, tỷ lệ, legend; tổng chi bằng 0 thì hiện trạng thái trống và không chia cho 0.
- Biểu đồ biến động là tổng từng ngày, **không lũy kế**: mặc định 01–11/11 có 11 điểm cho mỗi chuỗi Thu/Chi, ngày không có giao dịch bằng 0; chọn đủ tháng 11 thì có 30 điểm. Khoảng khác có một điểm cho mỗi ngày, không gom nhóm. Bộ lọc hỗ trợ 01/10–30/11/2026 để giữ trạng thái trống tháng 10 và giới hạn số điểm. Tiêu đề/trục lấy từ phạm vi chọn; desktop hiển thị nhiều nhãn ngày hơn mobile nhưng không bỏ điểm dữ liệu. Trục tung dùng bước 1/2/5 theo giá trị thực, đơn vị nghìn đồng. Đường cubic monotone đi qua đúng từng điểm, giới hạn độ dốc để không vượt đỉnh/đáy hoặc âm; đoạn 0 liên tiếp nằm ngang. Vùng tô dùng cùng đường cong. Tooltip đọc số liệu gốc, không lấy trung bình hoặc sửa giao dịch để làm mượt.
- Chọn mục trong cơ cấu hoặc tổng thu/chi mở lịch sử đã lọc tương ứng. Rê chuột, click hoặc chạm chọn ngày và xem Thu/Chi chính xác. Biểu đồ có một điểm Tab; phím mũi tên chuyển ngày, Home/End tới đầu/cuối, có giá trị ARIA và bảng số liệu cho screen reader.
- Không có dữ liệu: tổng bằng 0 và thông báo phạm vi trống, cho đổi khoảng. Ngày sai giữ báo cáo đang xem và chỉ rõ lỗi tại form chọn khoảng.

## Fixture và kết quả tính toán

### Mốc và danh tính

Đồng hồ demo được duyệt là **30/11/2026 18:00, Asia/Ho_Chi_Minh**, độc lập ngày chạy máy. Nhờ vậy default date, giới hạn ngày tương lai và ảnh report tái lập được. Kỳ ngân sách duy nhất là 01–30/11/2026; ngày hợp lệ cho khoản chi là 01–30/11/2026. Giới hạn này phục vụ prototype; sản phẩm đầy đủ áp dụng quy tắc ngày trong report.

Hồ sơ `demo-kim-huu`: tên Kim Hữu, email `kimhuu@example.com`, ngôn ngữ `vi`, tiền tệ `VND`. Ngày nhập là ngày địa phương; lưu thời điểm giao dịch với offset `+07:00`, dùng giờ 18:00 của đồng hồ demo cho khoản mới. Không chuyển ngày bằng cách cắt chuỗi UTC gây lệch một ngày.

### Nguồn tiền

| ID đề xuất       | Ví thủ công | Số dư đầu sổ 01/11 | Số dư sau các giao dịch fixture |
| ---------------- | ----------- | -----------------: | ------------------------------: |
| `source-cash`    | Tiền mặt    |          450.000 ₫ |                       500.000 ₫ |
| `source-bank`    | Ngân hàng   |        5.750.000 ₫ |                     5.000.000 ₫ |
| `source-ewallet` | Ví điện tử  |          850.000 ₫ |                       850.000 ₫ |
| `source-reserve` | Ví dự phòng |                0 ₫ |                             0 ₫ |
| Tổng             |             |        7.050.000 ₫ |                     6.350.000 ₫ |

Số dư đầu sổ là dữ liệu đề xuất để khớp các số đã quan sát trong Figma, không phải giao dịch thu nhập. Không thêm dòng Thưởng tiền mặt 200.000 ₫ từ layer ẩn.

### Sổ giao dịch ban đầu

| ID                         | Ngày giờ địa phương | Loại |   Số tiền | Nguồn     | Mục đích         | Ghi chú           |
| -------------------------- | ------------------- | ---- | --------: | --------- | ---------------- | ----------------- |
| `fixture-home`             | 02/11/2026 09:00    | Chi  | 150.000 ₫ | Ngân hàng | Nhà ở & Hóa đơn  | Vật dụng gia đình |
| `fixture-market`           | 03/11/2026 09:00    | Chi  | 100.000 ₫ | Ngân hàng | Ăn uống          | Đi chợ            |
| `fixture-book`             | 07/11/2026 09:00    | Chi  |  50.000 ₫ | Ngân hàng | Đi lại & Học tập | Mua sách          |
| `fixture-market-week-2`    | 10/11/2026 09:00    | Chi  | 100.000 ₫ | Ngân hàng | Ăn uống          | Đi chợ            |
| `fixture-refund`           | 12/11/2026 12:00    | Thu  | 100.000 ₫ | Tiền mặt  | Thu nhập khác    | Hoàn tiền         |
| `fixture-coffee`           | 15/11/2026 09:00    | Chi  |  25.000 ₫ | Tiền mặt  | Ăn uống          | Cà phê            |
| `fixture-home-week-3`      | 18/11/2026 09:00    | Chi  | 150.000 ₫ | Ngân hàng | Nhà ở & Hóa đơn  | Vật dụng gia đình |
| `fixture-book-week-4`      | 22/11/2026 09:00    | Chi  |  50.000 ₫ | Ngân hàng | Đi lại & Học tập | Mua sách          |
| `fixture-market-week-4`    | 26/11/2026 09:00    | Chi  | 150.000 ₫ | Ngân hàng | Ăn uống          | Đi chợ            |
| `fixture-coffee-month-end` | 30/11/2026 09:00    | Chi  |  25.000 ₫ | Tiền mặt  | Ăn uống          | Cà phê            |

Fixture mới phân tách các khoản khởi tạo qua nhiều ngày, giữ nguyên tổng thu 100.000 ₫, tổng chi 800.000 ₫, số dư nguồn và mức dùng từng ngân sách của kịch bản. Đây là giao dịch thật trong sổ dùng chung, không phải mảng số riêng cho biểu đồ. Thu nhập khác không nhận khoản chi hoặc phân bổ.

| Ngân sách kỳ tháng 11 | Hạn mức ban đầu |   Đã dùng | Phần chưa chi |
| --------------------- | --------------: | --------: | ------------: |
| Ăn uống               |     1.000.000 ₫ | 400.000 ₫ |     600.000 ₫ |
| Nhà ở & Hóa đơn       |     2.000.000 ₫ | 300.000 ₫ |   1.700.000 ₫ |
| Đi lại & Học tập      |     1.200.000 ₫ | 100.000 ₫ |   1.100.000 ₫ |
| Tổng                  |     4.200.000 ₫ | 800.000 ₫ |   3.400.000 ₫ |

Fixture giữ thêm **500.000 ₫ quỹ để dành mẫu**, chỉ đọc, để khớp tiền đang dành 3.900.000 ₫ trên Tổng quan. Không xây quản lý hoặc chi từ mục tiêu. Hạn mức ban đầu có bản ghi cấp đầu kỳ trong dữ liệu; khoản bổ sung tạo bản ghi riêng.

### Công thức chung

- Số dư nguồn = số dư đầu sổ + tổng thu − tổng chi của nguồn, không phụ thuộc bộ lọc lịch sử/báo cáo.
- Đã dùng mục đích = tổng khoản chi của mục đích thuộc kỳ ngân sách theo ngày phát sinh.
- Hạn mức = tổng tiền đã cấp cho mục đích trong kỳ, gồm phần fixture và các lần bổ sung đã lưu.
- Phần chưa chi = max(hạn mức − đã dùng, 0); vượt = max(đã dùng − hạn mức, 0).
- Tổng tài sản = tổng số dư nguồn đang sử dụng; ngân sách còn lại = tổng phần chưa chi.
- Tiền đang dành = ngân sách còn lại + quỹ để dành mẫu 500.000 ₫.
- Chênh lệch bảo đảm = tổng tài sản − tiền đang dành; chưa phân bổ = max(chênh lệch bảo đảm, 0); số thiếu = max(−chênh lệch bảo đảm, 0).
- Tỷ lệ dùng = đã dùng/hạn mức khi hạn mức dương. Hạn mức 0 hiện “Chưa được cấp ngân sách” và số đã chi, không hiện NaN/Infinity.
- Ngưỡng ngân sách: dưới 80% bình thường; từ 80% đến dưới 100% gần hết; 100% hết; trên 100% vượt. Progress dừng ở 100%, nhãn vẫn nêu đúng số vượt. Chi vượt ngân sách được phép nếu nguồn đủ tiền; không nhầm hạn mức với số dư nguồn.

### Kết quả demo chuẩn

Nhập bổ sung **200.000 ₫**, sau đó ghi **50.000 ₫**, Tiền mặt, Ăn uống, 30/11/2026, “Ăn trưa”.

| Chỉ số               |             Ban đầu |         Sau phân bổ |         Sau ghi chi |
| -------------------- | ------------------: | ------------------: | ------------------: |
| Tiền mặt             |           500.000 ₫ |           500.000 ₫ |           450.000 ₫ |
| Tổng tài sản         |         6.350.000 ₫ |         6.350.000 ₫ |         6.300.000 ₫ |
| Hạn mức Ăn uống      |         1.000.000 ₫ |         1.200.000 ₫ |         1.200.000 ₫ |
| Đã dùng Ăn uống      |           400.000 ₫ |           400.000 ₫ |           450.000 ₫ |
| Còn lại Ăn uống      |           600.000 ₫ |           800.000 ₫ |           750.000 ₫ |
| Ngân sách còn lại    |         3.400.000 ₫ |         3.600.000 ₫ |         3.550.000 ₫ |
| Tiền đang dành       |         3.900.000 ₫ |         4.100.000 ₫ |         4.050.000 ₫ |
| Chưa phân bổ         |         2.450.000 ₫ |         2.250.000 ₫ |         2.250.000 ₫ |
| Thu / chi 01–30/11   | 100.000 / 800.000 ₫ | 100.000 / 800.000 ₫ | 100.000 / 850.000 ₫ |
| Chênh lệch thu − chi |          −700.000 ₫ |          −700.000 ₫ |          −750.000 ₫ |
| Số giao dịch         |                   5 |                   5 |                   6 |

Số sau chi của Figma `201:41868` chưa có bước bổ sung 200.000 ₫ nên ngân sách còn lại là 3.350.000 ₫ và chưa phân bổ 2.450.000 ₫. Web phải ra số trong bảng trên khi có thêm bước phân bổ, giữ nguyên style theo vai trò.

Khoảng mặc định của hai biểu đồ là 01–11/11: thu 0 ₫, chi 400.000 ₫, chênh lệch −400.000 ₫. Đây là bộ lọc hiển thị, không thay đồng hồ tài chính 30/11 hoặc ngày giao dịch đã lưu. Các số dư/ngân sách hiện tại vẫn tính từ sổ đầy đủ. Khi chọn đủ 30 ngày từ sổ ở trên, thu phát sinh ngày 12/11, chi ở chín ngày đã liệt kê, các ngày khác bằng 0. Sau khoản chi chuẩn ở ngày 30/11, khoảng mặc định không đổi; với bộ lọc đầy đủ tháng, tổng chi ngày 30/11 tăng từ 25.000 ₫ lên 75.000 ₫, tổng chi kỳ tăng lên 850.000 ₫. Cơ cấu sau chi: Nhà ở 300.000 ₫, Ăn uống 450.000 ₫, Đi lại 100.000 ₫; tỷ lệ lần lượt khoảng 35,29%, 52,94%, 11,76%.

Đối chứng input khác sau reset: bổ sung 300.000 ₫ rồi chi 75.000 ₫ từ Tiền mặt vào Ăn uống → tiền mặt 425.000 ₫, tài sản 6.275.000 ₫, hạn mức Ăn uống 1.300.000 ₫, đã dùng 475.000 ₫, còn lại 825.000 ₫, tổng ngân sách còn 3.625.000 ₫, đang dành 4.125.000 ₫, chưa phân bổ 2.150.000 ₫, tổng chi 875.000 ₫, chênh lệch −775.000 ₫.

## Validation, lưu, hủy và lỗi

| Nội dung           | Quy tắc và phản hồi                                                                                                                                                                                                                                    |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Số tiền            | VND nguyên dương, tối đa 999.999.999 ₫ mỗi thao tác; chỉ nhận chữ số hoặc nhóm nghìn đúng kiểu `50.000`. Từ chối 0, âm, thập phân, dấu phẩy, số mũ, NaN, chuỗi lẫn chữ và nhóm nghìn sai; không tự parse một phần chuỗi. Đây là giới hạn demo đã duyệt |
| Hiển thị tiền      | Lưu số nguyên, định dạng `vi-VN`, ký hiệu ₫, dấu âm/dương theo loại. Suffix nằm ngoài chuỗi input; blur mới định dạng để không làm nhảy caret khi gõ                                                                                                   |
| Nguồn/mục đích     | Bắt buộc, ID tồn tại và đang hoạt động, thuộc hồ sơ demo; nguồn thủ công, mục đích đúng loại chi. Chọn Ví dự phòng vẫn có thể xem nhưng không chi số dương khi số dư 0                                                                                 |
| Ngày khoản chi     | Bắt buộc, ngày lịch có thật, trong kỳ mẫu và không sau ngày demo; thời điểm lưu không vượt đồng hồ demo. Không coi chuỗi ngày không hợp lệ là ngày được JavaScript tự điều chỉnh                                                                       |
| Số dư              | Chi không vượt số dư nguồn đang chọn tại lúc lưu; cho chi đúng bằng số dư. Lỗi hiển thị số dư có thể dùng, giữ toàn bộ input                                                                                                                           |
| Phân bổ            | Số bổ sung không vượt chưa phân bổ, bằng đúng phần còn lại được chấp nhận. Khi số thiếu > 0 thì chặn cấp thêm và nêu số thiếu                                                                                                                          |
| Ghi chú            | Tùy chọn; trim ngoài, tối đa 200 ký tự; hiển thị text, không diễn giải HTML. Trống hiển thị “Không có ghi chú” ở chi tiết                                                                                                                              |
| Khoảng lọc/báo cáo | Ngày có thật, từ ≤ đến; giới hạn 01/10–30/11/2026. Cho tháng 10 để nhận kết quả trống. Lỗi không thay kết quả đã áp dụng                                                                                                                               |
| Thời điểm validate | Kiểm tra khi rời trường đã nhập và khi submit; lỗi ngay dưới trường, focus trường lỗi đầu tiên, dùng `aria-invalid`/liên kết mô tả                                                                                                                     |
| Đang lưu           | Khóa xác nhận, hiện tiến trình ngắn. Không đổi số liệu, không đóng form và không báo thành công trước khi storage xác nhận ghi được                                                                                                                    |
| Lưu lỗi            | Báo “Chưa thể lưu. Dữ liệu cũ được giữ nguyên”, giữ draft; thử lại cùng operation ID. Hủy sau lỗi chỉ bỏ draft                                                                                                                                         |
| Hủy/điều hướng     | Bỏ bản chưa lưu, không rollback thao tác đã lưu trước đó. Rời route, Back/Forward hoặc reload không lưu draft ngầm; dialog có Hủy/Quay lại rõ ràng                                                                                                     |

Không dùng lỗi mạng giả ngẫu nhiên. Lỗi lưu được kiểm tra xác định bằng storage adapter bị từ chối ghi trong test trình duyệt; UI hiển thị cùng nhánh lỗi khi storage thật bị chặn/hết dung lượng. Không thêm nút kỹ thuật “gây lỗi” vào luồng demo chính.

## Trạng thái, lưu cục bộ và reset

### Nguồn dữ liệu dùng chung

Snapshot nghiệp vụ gồm schema version, revision, fixture ID, hồ sơ, đồng hồ demo, kỳ ngân sách, ví nguồn với số dư đầu sổ, ví mục đích, sổ giao dịch, bản ghi cấp ngân sách, quỹ để dành chỉ đọc và khóa nhận diện thao tác. Không lưu bản sao tổng tài sản, số dư hiện tại, tổng báo cáo hoặc tỷ lệ trong từng màn; tất cả đi qua các hàm tính chung.

Draft form, thông tin xem trước, lỗi trường, dialog, pending và thông báo ngắn là UI state. Bộ lọc lịch sử/báo cáo đặt trong hash query để direct link và Back/Forward có cùng ý nghĩa. Không persist draft vào snapshot.

### Persistence và nhất quán

- Dữ liệu tài chính dùng một key `pumo.prototype.state.v1`; phiên dùng key riêng `pumo.prototype.session.v1`. Phiên là marker hồ sơ demo, không phải token bảo mật. Reload/mở lại cùng origin giữ phiên tới khi đăng xuất hoặc xóa dữ liệu trình duyệt; khác với phiên 30 ngày trong report.
- Mỗi lần ghi: đọc/validate snapshot hiện tại → kiểm tra command và operation ID → tính snapshot kế tiếp → ghi một snapshot → mới công bố state cho React. Thất bại ở bước trước công bố giữ nguyên UI và bản lưu cũ.
- Operation ID đi theo draft trong quá trình nhập, sửa và thử lại; khi sửa payload chưa lưu vẫn dùng ID đó. Khi đã thành công, gửi lại cùng ID/payload trả bản ghi đã có và snapshot mới nhất, không ghi thêm hoặc công bố state cũ; cùng ID nhưng payload khác bị từ chối. Draft mới sau thành công có ID mới. Reset xóa các thao tác của lượt demo cũ.
- Serialize các mutation trong một tab; tính số dư từ sổ giao dịch tránh cập nhật riêng nhiều key. Không giả định localStorage có transaction nhiều tab. Sự kiện storage báo dữ liệu đổi ở tab khác phải yêu cầu tải lại trước khi ghi tiếp; demo nghiệm thu chỉ dùng một tab ghi. Chưa bảo đảm chống race giữa hai tab đồng thời.
- Snapshot cũ hợp lệ có đồng hồ 06/11 được kiểm tra theo schema cũ rồi nâng duy nhất `demoNow` lên 30/11 bằng một lần ghi nguyên khối. Giữ nguyên giao dịch khởi tạo cũ, giao dịch/phân bổ người dùng, revision và operation ID; không tự thay chúng bằng fixture 10 dòng. Lỗi ghi giữ nguyên bytes cũ. Thao tác ghi trực tiếp gộp nâng đồng hồ và command vào cùng lần lưu. Snapshot hỏng/phiên bản lạ vẫn bị từ chối.
- Lần đầu chưa có snapshot: khởi tạo fixture và lưu; nếu không ghi được thì báo lỗi lưu dữ liệu mẫu, không lặng lẽ chuyển sang chế độ mất dữ liệu sau reload.
- Snapshot sai JSON, sai schema, version chưa hỗ trợ hoặc sai quan hệ ID: báo không đọc được, cho Thử lại và Reset có xác nhận. Không tự ghi đè dữ liệu lỗi hoặc dựng một phần state từ các mảnh hợp lệ. Version chưa biết không tự migration.
- Không dùng `localStorage.clear()`: key của ứng dụng khác trên cùng origin phải được giữ. Dữ liệu ở localhost và GitHub Pages là hai bộ riêng; thiết bị khác cũng riêng.

### Đặt lại dữ liệu mẫu

Mặc định menu tài khoản không có reset. Bật chủ động bằng `/Pumo/?demoTools=1#/overview`; query trong hash hoặc giá trị khác `1` không bật công cụ. Khi bật, menu tài khoản có “Đặt lại dữ liệu mẫu”. Dialog nêu sẽ mất khoản chi và phân bổ đã thêm trên trình duyệt này; hai nút Hủy/Đặt lại. Xác nhận ghi đè key tài chính bằng fixture mới, reset operation ID/revision về trạng thái đầu, xóa draft/bộ lọc/thông báo, giữ phiên Kim Hữu và về Tổng quan. Hủy giữ nguyên mọi dữ liệu. Lỗi ghi reset giữ state cũ và dialog để thử lại. Trường hợp tải dữ liệu lỗi vẫn có Thử lại và Khôi phục dữ liệu ngoài chế độ công cụ; khôi phục phải xác nhận việc thay thế dữ liệu hiện tại, Hủy không ghi. Phiên còn hợp lệ được giữ; không có phiên thì sau khôi phục trở về Đăng nhập.

## Hình thức Version 2

### Thông số đã đọc

Các giá trị sau lấy qua `get_design_context(detail: full)` ở cụm nhỏ, bổ sung `get_node` cho letter spacing, visibility và effect. Full tree bị hạ xuống layout-only không phải bằng chứng về typography/màu; phải đọc tiếp các section nhỏ trước khi dựng phần chưa có thông số.

| Vai trò và node                               | Thông số thực đã đọc                                                                                                                                         |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Root desktop `201:41135`, `201:42879`         | 1672 × 941; header `201:41136` cao 87; sidebar `201:41165` 214 × 797, radius 20                                                                              |
| Nav item `201:41166`                          | 200 × 45; radius 23; Auto Layout ngang, inset trái 23, gap icon/text 25; active gradient 180° từ #B8F58A đến #C8F8A9; nền sidebar #F2FBEF                    |
| Search `201:41138`                            | 370 × 48, radius 25; inset trái/phải 17/10, gap 10; opacity 0,35 ở trạng thái chưa khả dụng                                                                  |
| Nội dung thường, giá trị input                | Inter Regular 400, 16/24 px; letter spacing 0 px được xác minh tại `201:42888`                                                                               |
| Label/control text                            | Inter Medium 500, 16/24 px; label form #63786B; chữ nút primary trắng                                                                                        |
| Tiêu đề màn/dialog `201:42881`                | Inter Semi Bold 600, 24/32 px                                                                                                                                |
| Tiêu đề card `201:41199`                      | Inter Semi Bold 600, 18/26 px, letter spacing 0                                                                                                              |
| Số tiền nổi bật `201:41200`                   | Inter Medium 500, 40/48 px, letter spacing 0, #00583D                                                                                                        |
| Caption/header bảng `201:41582`               | Inter Regular 400, 14/20 px, letter spacing 0                                                                                                                |
| Card Tổng quan `201:41198`                    | 514 × 190; radius 19; trắng, border trong 1 px #EDEDED; shadow RGBA(35,56,43;0,06), offset (0,3), Figma radius 5, spread 0                                   |
| Card tài sản `201:41208`                      | 391 × 190, radius 19, cùng border/shadow; caption 16/24, giá trị 18/26 Semi Bold                                                                             |
| Dải ngân sách `201:41201`                     | 476 × 40, radius 20, nền #EDFBE7; Auto Layout ngang, inset trái 12, gap 9                                                                                    |
| Dòng nguồn `201:41233`                        | 416 × 35; Auto Layout ngang, gap 13, không padding                                                                                                           |
| Form ghi chi `201:42880`                      | 720 × 574, radius 20, nền trắng; field 316 × 56, ghi chú 656 × 56; nội dung bắt đầu tại inset (32,32) trong frame manual                                     |
| Field ghi chi `201:42887`                     | Radius 14, border trong 1 px #D5E5D5, nền #F7FAF7, text #101211; text inset (18,16) trong frame manual                                                       |
| Action form `201:42901`, `201:42903`          | Hủy 160 × 48, primary 220 × 48; radius 16, inset ngang 16, gap 8; primary #00583B, secondary border #C8DACC                                                  |
| Tab Thu/Chi `201:42882`, `201:42884`          | 322 × 44, radius 16, gap 8; tab chọn nền #F2FBEF; Thu ngoài phạm vi opacity 0,35                                                                             |
| Login `201:41128`, `201:41132`                | Input 520 × 60, radius 14, inset ngang 18, nền #F8FBF7, border #D8E5DA; nút 520 × 52, radius 16, inset ngang 20, gap 8, màu #00583E                          |
| Form phân bổ `174:48172`                      | 800 × 602, radius 20; field 352 × 56; cùng vai trò field/action của form nghiệp vụ                                                                           |
| List ngân sách `201:41694`                    | 1392 × 396, radius 20; row 1344 × 88; icon container 56 × 56 radius 16; track 800 × 8 radius 4, nền #EBEEEB                                                  |
| Lịch sử `201:41578`                           | 1392 × 542, radius 20, shadow cùng card; inset nội dung 24; các dòng hiển thị 1344 × 68                                                                      |
| Báo cáo `201:41798`, `201:41807`, `201:41844` | Tổng hợp 1392 × 138 radius 19; chart 864 × 520, cơ cấu 504 × 520, radius 19                                                                                  |
| Màu biểu đồ                                   | Thu #005D3F, chi #67D518, grid #EAEDEA; gradient thu #39B96B2B → #D9FAD114, chi #A4EC5445 → #DDFBBD26; cơ cấu Nhà ở #289052, Ăn uống #A0DC70, Đi lại #64D000 |
| Overlay ghi chi `201:42879`                   | #0E2F20 với alpha khoảng 0,28; không áp cùng opacity lên nội dung dialog                                                                                     |

Letter spacing của các text đại diện đã đọc là 0; với node/instance khác phải lấy giá trị thực, không tự áp tracking mặc định của Tailwind. File có một số variable cũ không trùng Version 2: chẳng hạn brand #176B5B, control radius 8; không thay chúng cho màu/radius đang hiển thị ở bảng này.

Đã đọc text override instance đăng nhập `201:41132`: child tên layer “Tiếp tục” thực sự hiển thị **Đăng nhập**. Tương tự node action `201:42903` tên “Lưu giao dịch” nhưng chữ hiển thị là **Kiểm tra**. Tên layer không quyết định copy. Giữ override text, fill, opacity, font và kích thước của instance đang dùng; không khôi phục từ master rồi làm mất khác biệt.

Các frame manual không có Auto Layout/padding khai báo: inset nêu trên là vị trí nội dung đã đọc, không phải thuộc tính padding Figma. Khi chuyển sang web dùng container/flow có ý nghĩa, đối chiếu lại inset và khoảng cách ở viewport chuẩn; không biến toàn màn thành các phần tử absolute theo tọa độ canvas. Với Auto Layout, dùng đúng padding/gap/alignment khai báo thay vì suy khoảng cách từ x/y.

### Khác biệt hợp lệ theo ngữ cảnh

- Login dùng input cao 60 và nút cao 52; form nghiệp vụ dùng field 56 và nút 48. Các xanh #00583E, #00583D, #00583B ở vai trò khác nhau được giữ riêng, không gộp theo cảm giác gần giống.
- Card radius 19 ở Tổng quan/Báo cáo và radius 20 ở list/dialog là khác biệt hợp lệ.
- Đổi Minh Anh/email mẫu sang Kim Hữu/email demo; text box co theo nội dung nhưng không đổi typography cùng vai trò. Không ép tên mới vào width 73 px làm cắt chữ.
- Control nay cần chạy được chuyển sang enabled; menu tài khoản, reset, lỗi validation, trạng thái lưu và bộ lọc hoạt động là bổ sung cần thiết của web. Nút ghi chi dùng nhãn **Lưu khoản chi**, số dư dự kiến nằm cùng form. Dùng token cùng vai trò Version 2, giữ typography, fill, radius và kích thước control.
- Số liệu sau phân bổ khác frame Sau Chi vì luồng demo có thêm nghiệp vụ; hình thức và công thức phải giữ đúng.
- Chart là SVG tính từ dữ liệu, không dùng ảnh tĩnh số liệu. Hình Pumi/logo/avatar có thể xuất asset từ Figma; không vẽ lại gần giống bằng CSS.
- Responsive và native popup ngày/select được điều chỉnh theo môi trường; kích cỡ control đóng, font, màu, radius và khoảng cách nội dung vẫn đối chiếu vai trò.

### Font và asset

Font Figma xác minh là **Inter**, weight 400/500/600, có axis `wght` và `slnt: 0`. Web hiện dùng `system-ui`, chưa có font web Inter trong source; truy vấn font hệ thống chưa tìm thấy Inter. Nguồn self-host Inter WOFF2 có glyph tiếng Việt từ [dự án Inter](https://github.com/rsms/inter), kèm [SIL Open Font License](https://github.com/rsms/inter/blob/master/LICENSE.txt), đã được duyệt trong phạm vi tài nguyên frontend. Khi triển khai, tải asset font, giữ license và xác minh build font phù hợp với Figma trước nghiệm thu typography. Cài package, tool hoặc font hệ thống vẫn theo installation gate.

Nguồn asset dự kiến: logo editable `201:41154` hoặc `201:41107`, Pumi login `201:41121`, Pumi card `201:41229`, avatar `201:41137`; icon navigation tại `201:41167`–`201:41194` và icon trong control gốc. Export SVG cho vector và ảnh gốc cho IMAGE fill thuộc phạm vi tài nguyên đã duyệt; không export cả màn làm frontend. Ảnh Pumi hiện có tại `docs/template0-proposal/assets/pumi-avatar.png` chỉ dùng lại nếu đối chiếu đúng ảnh/crop, chưa kết luận tương đương.

Figwright mapping chưa tìm thấy component/icon web tương ứng đáng tái sử dụng; gợi ý token từ CSS report không thuộc design system web. Không thêm thư viện icon/chart chỉ để tái tạo các vector đã có. Motion mới kiểm tra đầy đủ root form `201:42879`: 26 node, 0 animation. Các root còn lại cần kiểm tra trước implementation; không suy diễn chúng đều không có motion.

## Responsive

Một cây UI/nguồn dữ liệu, không có bản mobile với state hay nghiệp vụ riêng. Các breakpoint dưới đây là đề xuất cho web, không phải kích thước mobile đã đo từ Figma gốc.

| Vùng/màn                 | Desktop từ 1280 px                                                                                                 | Tablet 768–1279 px                                             | Mobile 320–767 px                                                                                                                                  |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Shell                    | Giữ header/sidebar và tỷ lệ cột Version 2; viewport chuẩn 1672 × 941                                               | Sidebar chuyển drawer, nội dung full width, hai cột khi đủ chỗ | Nút menu mở drawer, tên Kim Hữu/menu tài khoản vẫn truy cập được; một cột, không ép cả desktop thu nhỏ                                             |
| Login                    | Welcome/Pumi và form hai cột                                                                                       | Hai cột nếu form đủ rộng, nếu không thì xếp dọc                | Logo, phần chào gọn, form một cột; không để hình Pumi đẩy nút đăng nhập khỏi khả năng cuộn tới                                                     |
| Tổng quan                | Ba cột card co theo chiều rộng thực; Pumi có ảnh/nội dung/nút trong luồng thường, không dùng absolute để xếp chồng | Card tài sản/ngân sách hai cột, Pumi/quick chuyển hàng dưới    | Card theo thứ tự ngân sách → tài sản → nguồn → mục đích → quick/Pumi → chart; giữ Ghi chi dễ thấy                                                  |
| Nguồn tiền               | Danh sách tên, trạng thái, số dư như mẫu                                                                           | Giảm vùng trống, giữ số dư phải                                | Row chia hai dòng nếu cần; tên và số dư không đè nhau, không mất nhãn thủ công                                                                     |
| Ngân sách                | Row và progress theo mẫu                                                                                           | Số liệu có thể xuống dòng, progress co theo container          | Card từng mục: tên, đã dùng/hạn mức, còn/vượt, progress; nút phân bổ không bị che                                                                  |
| Lịch sử                  | Bảng bốn cột của mẫu                                                                                               | Co cột hoặc cho bảng cuộn trong vùng riêng                     | Chuyển dòng thành card từ cùng tập dữ liệu; giữ ngày, nguồn, mục đích, ghi chú, tiền và thao tác mở chi tiết; không dùng bảng tràn toàn trang      |
| Báo cáo                  | Cột chart/cơ cấu theo tỷ lệ gốc                                                                                    | Hai cột nếu đủ rộng, ngược lại xếp dọc                         | Tổng hợp và chart/cơ cấu xếp dọc, legend xuống dòng; nhãn đơn vị/ngày đọc được, bảng số liệu có thể cuộn riêng                                     |
| Form chi/phân bổ, filter | Dialog giữa màn, field hai cột khi mẫu có hai cột                                                                  | Giới hạn theo viewport, cuộn nội dung khi cần                  | Dialog một cột, rộng theo viewport trừ lề 16 px mỗi bên; action xuống hàng, không cắt chữ; padding nội dung 16 px là điều chỉnh responsive đề xuất |
| Xem trước/chi tiết/reset | Dùng cùng dialog, không vượt viewport                                                                              | Nội dung/action luôn cuộn tới được                             | Thông tin trước/sau xếp dọc có label; bàn phím ảo không che vĩnh viễn xác nhận/hủy                                                                 |

Form hoạt động với bàn phím, Tab theo thứ tự, modal giữ focus, Escape hủy, đóng trả focus; menu drawer có nút đóng và trạng thái mở bằng ARIA. Thông báo thành công dùng live region, lỗi lưu dùng alert. Các label dài và số tiền lớn không làm trang tràn ngang. Vùng lỗi được phép tăng chiều cao, không ép text vào chiều cao frame tĩnh.

Kiểm tra zoom 100% tại 1672×941, 1480×900, 1440×900, 1366×900, 1280×800, 1024×768, 768×1024, 390×844 và 320×568; kiểm tra hai phía breakpoint 767/768 và 1279/1280. Không thay font/weight/radius toàn bộ chỉ vì màn nhỏ.

## API và giới hạn mô phỏng

UI gọi một repository nghiệp vụ có trách nhiệm rõ: tải snapshot, bổ sung ngân sách, ghi chi và reset demo. Domain tính toán/validation không import React, DOM hoặc localStorage. Adapter cục bộ chịu trách nhiệm đọc/ghi/validate và lỗi storage; React chỉ quản lý vòng đời, draft và render kết quả. Schema/kiểu dữ liệu phía web đặt trong `packages/shared`, không coi đó là API server đã được duyệt.

Khi có backend, thay adapter bằng lời gọi tải dữ liệu, cấp ngân sách và ghi chi; backend sẽ kiểm tra quyền, số dư mới nhất, transaction và idempotency. Không truyền mật khẩu demo, snapshot toàn bộ hoặc reset fixture thẳng vào API thật. Auth local sẽ được thay riêng bằng cơ chế auth server. Reset là khả năng của bản demo, không là thao tác xóa dữ liệu sản phẩm.

Backend hiện có scaffold `/health` và DbContext rỗng; không có API nghiệp vụ để tích hợp trong lượt này. Không kết nối hoặc triển khai backend/database, không gọi dịch vụ AI/ngân hàng. Mọi dữ liệu demo chỉ tồn tại trên trình duyệt, không đồng bộ giữa các thiết bị, không có sao lưu server. Trang đăng nhập demo không bảo vệ được dữ liệu nhúng trong bundle.

## GitHub Pages

Đích đề xuất là project site `https://kimhuu2486.github.io/Pumo/`, base `/Pumo/`, artifact `apps/web/dist`, hash routing. Đây là URL dự kiến, chưa phải link đã deploy hoặc đã kiểm tra. Đường dẫn asset phải theo Vite base/import, không hardcode `/assets/...` hoặc `/fonts/...` ở root domain. Không cần server rewrite hay nhánh chứa output build.

Repo được GitHub xác nhận là `KimHuu2486/Pumo`, private, default branch `main`. GitHub Pages hỗ trợ private repository khi tài khoản có gói phù hợp như Pro; Student Pack có quyền lợi Pro cho sinh viên đủ điều kiện. Phải xác minh Pro đang có hiệu lực, Pages được bật và quyền deploy thực tế tại thời điểm phát hành. Nguồn: [GitHub Pages](https://docs.github.com/en/pages/getting-started-with-github-pages/creating-a-github-pages-site), [Student Developer Pack](https://education.github.com/pack).

Site Pages thông thường vẫn công khai dù source private; chỉ đưa dữ liệu và credential demo giả lên bundle. Việc publish cần duyệt riêng cho nội dung demo công khai. Nguồn: [Creating a GitHub Pages site](https://docs.github.com/en/pages/getting-started-with-github-pages/creating-a-github-pages-site).

Workflow `.github/workflows/deploy-web.yml` phát hành từ `main` sau các check đạt và có quyền phát hành; có trigger thủ công và khi thay đổi frontend/shared/cấu hình liên quan trên `main`. Job kiểm tra, build shared/web và E2E nằm trong cùng workflow; deploy phụ thuộc các job này bằng `needs`. Các check repo bắt buộc theo CONTRIBUTING tiếp tục được thực hiện. Job kiểm tra/build dùng `contents: read`; deploy thêm `pages: write` và `id-token: write`, environment `github-pages` và concurrency một lượt Pages. Chi tiết nằm trong plan và [hướng dẫn custom workflow của GitHub](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages).

Sau kiểm tra local, xin quyền Git và publish cụ thể để phát hành bản demo, rồi mở URL do deployment trả về để người dùng duyệt UI. Kiểm tra asset/font, direct link `.../Pumo/#/wallets/transactions`, `.../Pumo/#/reports`, reload, Back/Forward, đăng nhập lại và dữ liệu sau reload. Bằng chứng local và Pages ghi theo môi trường thực. Đợt chỉnh UI phạm vi 1 dừng ở duyệt local, không để tích hợp main hoặc Pages chặn công việc; phát hành Pages là bước riêng trước khi xét mở rộng phạm vi 2; cấu hình repository/environment và thao tác Git/publish vẫn cần quyền riêng.

## Tiêu chí nghiệm thu

| Mã cục bộ | Điều kiện kiểm tra được                                                                                                                                                                                                                                                                    |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| DEMO-01   | Nhập sai cặp credential có lỗi chung, nhập đúng mở Tổng quan; header/menu/hồ sơ đều là Kim Hữu; không lưu password nhập                                                                                                                                                                    |
| DEMO-02   | Reset xong Tổng quan, nguồn, ngân sách, lịch sử và báo cáo khớp fixture mới 10 giao dịch; tổng tài sản 6.350.000 ₫                                                                                                                                                                         |
| DEMO-03   | Bổ sung 200.000 ₫ có preview đúng, hủy không đổi dữ liệu, xác nhận ra đúng cột Sau phân bổ; không có giao dịch thu/chi mới                                                                                                                                                                 |
| DEMO-04   | Nhập 50.000 ₫/Tiền mặt/Ăn uống/06-11/Ăn trưa, sửa nội dung ngay trong form, kiểm tra số dư dự kiến rồi Lưu khoản chi; dữ liệu ra đúng cột Sau ghi chi. Kiểm tra riêng luồng rút gọn Mở → Nhập tiền → Chọn mục đích → Lưu trong tối đa 4 thao tác với ví/ngày mặc định và ghi chú để trống. |
| DEMO-05   | Reset rồi thử 300.000 ₫ và 75.000 ₫ cho bộ kết quả đối chứng; chọn nguồn/mục đích khác cập nhật đúng nguồn/mục đích đó                                                                                                                                                                     |
| DEMO-06   | Trống, 0, âm, sai format, số quá giới hạn, ngày sai/tương lai/ngoài kỳ, thiếu nguồn/mục đích, vượt số dư và vượt chưa phân bổ đều bị từ chối và giữ input                                                                                                                                  |
| DEMO-07   | Chi đúng số dư và phân bổ đúng chưa phân bổ được chấp nhận; chi vượt ngân sách nhưng đủ nguồn vẫn lưu, hiển thị vượt/thiếu đúng; hạn mức 0 và tổng chi 0 không chia cho 0                                                                                                                  |
| DEMO-08   | Double-click/thử lại cùng operation ID chỉ tạo một giao dịch/bản ghi phân bổ; lỗi ghi storage không cập nhật một phần, không báo thành công; thử lại ghi đúng một lần                                                                                                                      |
| DEMO-09   | Lịch sử mới nhất trước, chi tiết đúng; filter không khớp hiện rỗng và giữ điều kiện; ngày lọc sai giữ kết quả cũ; report drill-down mở đúng filter                                                                                                                                         |
| DEMO-10   | Reload/direct link trong cùng origin giữ phiên và các thao tác đã lưu; đăng xuất chặn route dữ liệu, giữ sổ; đăng nhập lại lấy đúng state                                                                                                                                                  |
| DEMO-11   | Hủy reset không thay đổi; xác nhận reset về fixture, giữ key ứng dụng khác; reset lỗi giữ dữ liệu; snapshot hỏng/version lạ không bị tự ghi đè                                                                                                                                             |
| DEMO-12   | Các màn/form/menu/empty/error hoạt động ở toàn bộ kích thước đã nêu, không tràn ngang toàn trang; Tab/Escape/focus và bàn phím mobile sử dụng được                                                                                                                                         |
| DEMO-13   | Desktop đối chiếu từng vai trò typography, màu, inset/gap, control, border, radius, shadow với nguồn Figma; lưu cặp ảnh cùng viewport/DPR sau khi font tải xong. Chấp nhận khác biệt nội dung đã liệt kê, không chấp nhận lệch token cùng vai trò                                          |
| DEMO-14   | Các check bắt buộc trong CONTRIBUTING và CI được chạy/ghi kết quả thật; link Pages thật qua kiểm tra direct link/reload/Back/Forward và tải asset/font; nếu chưa publish thì ghi chưa kiểm thử deploy                                                                                      |

Ảnh report dự kiến: đăng nhập, Tổng quan ban đầu, preview phân bổ, form chi có dữ liệu và số dư dự kiến, lịch sử sau chi, ngân sách sau chi, báo cáo sau chi và một ảnh mobile. Chụp từ browser render thực với cùng fixture, font đã tải, animation ổn định và không có debug UI. Lưu ảnh và kết quả kiểm tra local riêng với bằng chứng deploy; ảnh local không chứng minh đã phát hành Pages.
