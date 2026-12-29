# Kiểm thử Pumi (U501–U506)

Dùng hướng dẫn này để kiểm thử trực tiếp các luồng trợ lý **Pumi** (`U501`–`U506`) trên nhánh `main` với Gemini API, backend ASP.NET Core (`.NET 10`) và PostgreSQL 18 cục bộ (toàn bộ 6 module đã hợp nhất đầy đủ trên `main`).

> **Lưu ý về script lịch sử:** Tệp `scripts/pumi-test/run.sh` là script ghép nhánh cô lập từ giai đoạn tiền hợp nhất nên sẽ dừng với thông báo lệch commit nếu chạy trực tiếp trên `main`. Khi kiểm thử hiện hành, khởi chạy trực tiếp từ `main` theo các bước bên dưới.

## Khởi động

1. Đứng trên nhánh `main` (hoặc nhánh làm việc tách từ `main`). Chuẩn bị `.NET 10 SDK`, `Aspire CLI 17`, `Node.js 24`, `pnpm 12.14.0` và `Docker` đang chạy; cài đặt dependencies bằng `pnpm install --frozen-lockfile`. [Cấu hình phát triển](../../README.md)
2. Chuẩn bị [Gemini API key](https://aistudio.google.com/apikey) và chọn model hỗ trợ đọc ảnh + structured JSON output (ví dụ `gemini-2.5-flash`). Bật chế độ API cùng cấu hình Gemini trong shell rồi chạy Aspire từ thư mục gốc:

   ```bash
   VITE_PUMO_API_MODE=true \
   Pumi__GeminiKey="<khóa Gemini>" \
   Pumi__GeminiModel="gemini-2.5-flash" \
   pnpm dev
   ```

   _(Trên PowerShell, đặt `$env:VITE_PUMO_API_MODE = 'true'`, `$env:Pumi__GeminiKey = '<khóa Gemini>'`, `$env:Pumi__GeminiModel = 'gemini-2.5-flash'` trước khi gọi `pnpm dev`.)_

3. Mở [trang đăng nhập](http://127.0.0.1:5173/Pumo/#/login) (API lắng nghe tại `http://127.0.0.1:3001`). Đăng ký tài khoản mới nếu đã cấu hình Brevo OTP, hoặc nạp tài khoản hạt giống cục bộ `pumi-test@example.test` / `PumoLocal!2026` qua tiện ích [Seed.csproj](../../scripts/pumi-test/Seed.csproj) trên cơ sở dữ liệu kiểm thử cục bộ.

Tài khoản hạt giống có ví nguồn **Tiền mặt** với **1.000.000đ**, hai ví mục đích **Ăn uống** và **Đi lại**, cùng kỳ ngân sách tháng hiện tại với **300.000đ** đã phân bổ cho **Ăn uống**. Giữ terminal mở trong lúc kiểm thử và bấm `Ctrl+C` để dừng.

## Các luồng cần thử

Sau khi đăng nhập, bạn có thể mở Pumi từ màn hình đầy đủ **Trợ lý Pumi** (`#/pumi`) hoặc bấm **nút nổi Pumi** (`PumiLauncher` mở khung hội thoại `PumiChatPanel` dùng chung trên mọi màn hình làm việc). Với các luồng tạo nháp, ghi lại số dư ví nguồn trước khi gửi: số dư chỉ thay đổi sau khi mở **Kiểm tra và xác nhận**, chọn ví nguồn cùng ví mục đích hoặc mục tiêu phù hợp rồi bấm **Xác nhận giao dịch**. Đối chiếu giao dịch vừa ghi tại **Ví & Giao dịch**.

| Use case                                                                   | Thao tác                                                                                                                                                                              | Kết quả cần đối chiếu                                                                                                  |
| -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| [U501](../template1-analysis/04-requirements-specification/use-case-39.md) | Chọn **Tải ảnh hóa đơn**, chọn một ảnh JPEG hoặc PNG rõ chữ, tối đa 5 MB, rồi bấm **Nhận diện hóa đơn**.                                                                              | Pumi tạo nháp (có hạn xác nhận 24 giờ). Đối chiếu số tiền và ngày với hóa đơn. Sau xác nhận, Ledger có giao dịch khớp. |
| [U502](../template1-analysis/04-requirements-specification/use-case-40.md) | Gửi `Hôm nay chi 32.000đ từ ví Tiền mặt cho Ăn uống`. Thử thêm `Hôm nay tôi đi ăn trưa` để kiểm tra trường hợp thiếu số tiền.                                                         | Câu đầu tạo nháp chi 32.000đ. Với câu thiếu dữ liệu, Pumi yêu cầu bổ sung hoặc chuyển sang nhập thủ công.              |
| [U503](../template1-analysis/04-requirements-specification/use-case-41.md) | Gửi `Ví Tiền mặt còn bao nhiêu?` sau khi đã xác nhận một khoản chi.                                                                                                                   | Số dư khớp với ví **Tiền mặt** trong **Ví & Giao dịch**.                                                               |
| [U504](../template1-analysis/04-requirements-specification/use-case-42.md) | Ghi hai khoản chi ở hai ngày khác nhau. Yêu cầu Pumi so sánh hai khoảng ngày chứa lần lượt hai khoản, ví dụ `So sánh chi 01-05/11 và 06-11/11` rồi thay bằng ngày đã tạo dữ liệu.     | Hai tổng chi khớp với các giao dịch trong từng khoảng. Chênh lệch dùng cùng phạm vi ví nguồn và mục đích ở cả hai kỳ.  |
| [U505](../template1-analysis/04-requirements-specification/use-case-43.md) | Gửi `Gợi ý ngân sách cho Ăn uống`, rồi bấm **Mở Phân bổ để kiểm tra** nếu có gợi ý.                                                                                                   | Gợi ý thuộc kỳ đang mở và nằm trong số tiền khả dụng. Kỳ ngân sách chỉ đổi sau khi bạn xác nhận phân bổ.               |
| [U506](../template1-analysis/04-requirements-specification/use-case-45.md) | Mở khung chụp hóa đơn toàn màn hình (`CameraCapture` / `CapturePreview`) theo hướng dẫn bên dưới. Thử **Chụp lại**, **Hủy** và từ chối quyền camera trước khi thử gửi một ảnh hợp lệ. | Ảnh được xem lại trước khi gửi. Từ chối quyền cho phép chuyển sang tải ảnh. Hủy trước khi gửi giữ nguyên sổ giao dịch. |

## Chụp hóa đơn trên Android

1. Bật **Gỡ lỗi USB** trong **Tùy chọn nhà phát triển**. Cắm cáp USB, mở khóa điện thoại và chấp nhận yêu cầu cho phép gỡ lỗi. [Hướng dẫn Android](https://developer.android.com/studio/debug/dev-options)
2. Trong terminal khác trên máy đang chạy Pumo, kiểm tra ADB nhận thiết bị với trạng thái `device`, rồi chuyển tiếp cổng web mặc định `5173` qua USB (đổi số cổng nếu bạn đang chạy Vite ở cổng khác). [Hướng dẫn chuyển tiếp cổng qua USB](https://developer.chrome.com/docs/devtools/remote-debugging/local-server/)

   ```bash
   adb devices
   adb -d reverse tcp:5173 tcp:5173
   ```

3. Mở `http://127.0.0.1:5173/Pumo/#/login` trong Chrome trên điện thoại và đăng nhập. Nếu đã đổi cổng web, dùng cổng mới ở cả lệnh `adb reverse` và địa chỉ trên Chrome.
4. Mở **Trợ lý Pumi** (hoặc nút nổi Pumi), bấm biểu tượng camera để mở khung chụp `CameraCapture`, cấp quyền, chụp hóa đơn bằng camera sau, kiểm tra ảnh xem trước (`CapturePreview`) rồi bấm **Dùng ảnh**. Đối chiếu thông tin trên nháp trước khi xác nhận.

Trình duyệt trên điện thoại cần một địa chỉ được coi là an toàn để mở khung camera trực tiếp. USB reverse dùng địa chỉ loopback trên Android. Khi thử bằng Safari trên iPhone qua mạng, chuẩn bị một địa chỉ HTTPS mà điện thoại truy cập được. [Secure Contexts](https://www.w3.org/TR/secure-contexts/)

## Khi gặp lỗi

| Dấu hiệu                                     | Cách kiểm tra                                                                                                                          |
| -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Chạy nhầm `scripts/pumi-test/run.sh` bị dừng | Không dùng `run.sh` trên `main`; chạy trực tiếp `pnpm dev` kèm `VITE_PUMO_API_MODE=true`, `Pumi__GeminiKey` và `Pumi__GeminiModel`.    |
| Endpoint `/drafts/receipt` trả `503`         | Kiểm tra `Pumi__GeminiKey` và `Pumi__GeminiModel` đã được truyền vào tiến trình `Pumo.Api` trước khi khởi chạy.                        |
| `Phiên đăng nhập không hợp lệ`               | Xóa giá trị tự điền và đăng nhập lại. Mật khẩu phân biệt chữ hoa và chữ thường; quá 5 lần sai liên tiếp tài khoản `User` khóa tạm 15p. |
| Pumi báo giới hạn lượt gọi và số giây chờ    | Chờ đủ thời gian rồi thử lại cùng yêu cầu. Kiểm tra HTTP 502 có Retry-After, lượt hôm nay không tăng và không có giao dịch mới.        |
| Pumi báo Gemini tạm thời không sẵn sàng      | Bấm **Thử lại yêu cầu** (`502`). Nếu tiếp tục lỗi, kiểm tra log của `Pumo.Api`, tên model, khóa API và hạn mức dự án trên Google AI.   |
| ADB hiện `unauthorized` hoặc danh sách trống | Mở khóa điện thoại, kiểm tra **Gỡ lỗi USB** và chấp nhận yêu cầu kết nối trước khi chạy `adb reverse`.                                 |

Ghi lại use case, thiết bị, model Gemini, dữ liệu mẫu, kết quả thực tế và thời gian từ lúc gửi đến lúc thấy nháp hoặc câu trả lời. Mục tiêu là ít nhất 95% yêu cầu hợp lệ phản hồi trong 5 giây. [Hướng dẫn kiểm thử chung](testing-guide.md) · [Yêu cầu hiệu năng](../template1-analysis/03-requirements-overview/03-non-functional-requirements.md)

## Kiểm tra phạm vi ví khi bật Loop

1. Tạo ví nguồn thử và một mục đích có hậu tố giống nhau. Ghi một khoản thu và một khoản chi chưa phân loại vào ví thử. Giữ nguyên ngày khi so sánh.
2. Hỏi tổng thu chi hôm nay với tên đầy đủ của ví nguồn. So sánh số liệu với sổ và kiểm tra `get_cashflow` dùng `source_wallet`. Lặp lại với câu “Ví Pumi QA 2712 hôm qua đã thu và chi bao nhiêu?” khi có mục đích “Chi QA 2712”. Nếu mô hình gọi `query_transactions` với tổng một chiều không phân nhóm, kiểm tra cả tổng thu và tổng chi của ví trong đúng ngày. Với câu hỏi đếm số lần chi, kiểm tra kết quả vẫn là số lần. Nhật ký công cụ chỉ ghi tên tham số.
3. Thử lại với cả ví nguồn lẫn mục đích, câu hỏi tiếp nối và câu nhắc đến hai ví. Xác minh bộ lọc hợp lệ vẫn được giữ.
4. Chạy `dotnet test tests/api/Pumo.Api.Tests.csproj --filter FullyQualifiedName~PumiAgentLoopTests` để kiểm tra cả trường hợp truy vấn bị hủy. Lỗi đọc do hết thời gian xử lý của công cụ phải trả trạng thái timeout. Lỗi kết nối khi còn thời gian vẫn phải được báo.

## Kiểm tra dự báo, kế hoạch chi, biểu đồ và streak

Bật các cờ theo [bảng cờ staging](pumi-agent-staging.md) rồi khởi động lại API. Kế hoạch chi cần bật cả `Pumi__Planning` và `Pumi__Agent__Loop`. Dữ liệu mẫu 12 tháng cho tài khoản test cục bộ nằm ở [sample-data.sql](../../scripts/pumi-test/sample-data.sql); không chạy file này trên staging hoặc production.

1. **Dự báo:** hỏi ngân sách nào có thể vượt trong kỳ này. So sánh số đã chi và hạn mức với màn hình Ngân sách. Tắt `Pumi__Forecast` và kiểm tra Pumi không còn nêu dự báo.
2. **Kế hoạch chi:** yêu cầu lập kế hoạch cho kỳ này, sau đó cho kỳ sau. Sửa vài số trong bảng và rời đi mà không lưu, kiểm tra ngân sách không đổi. Lưu lại và đối chiếu với màn hình Ngân sách.
3. **Biểu đồ:** hỏi cơ cấu chi hoặc so sánh hai kỳ, đối chiếu số trên biểu đồ với câu trả lời.
4. **Streak:** kiểm tra khi hôm nay chưa có giao dịch, chuỗi ngày vẫn giữ. Ghi một khoản và kiểm tra số ngày tăng.
5. **Hội thoại và cách trả lời:** hỏi tiếp một câu thiếu chủ ngữ, đổi cách xưng hô, rồi bắt đầu hội thoại mới và kiểm tra Pumi không dùng lại ngữ cảnh cũ.

## Kiểm tra các công cụ Agentic mở rộng (tổng cộng 15 tools)

Chi tiết đầy đủ về kiến trúc và tham số nằm tại [Hướng dẫn Pumi Agent](pumi-agent-guide.md).

| Tình huống kiểm thử | Câu hỏi mẫu                                                                     | Công cụ kỳ vọng                             | Kết quả cần đối chiếu                                                                  |
| ------------------- | ------------------------------------------------------------------------------- | ------------------------------------------- | -------------------------------------------------------------------------------------- |
| Tìm giao dịch lẻ    | `Tháng này tôi chi ở Highlands bao nhiêu?`                                      | `search_transactions`                       | Chỉ trả các giao dịch khớp từ khóa ghi chú, ngày và số tiền khớp sổ cái.               |
| Chưa phân loại      | `Có giao dịch ngân hàng nào chưa phân loại không?`                              | `search_transactions` (`unclassified_only`) | Khớp chính xác số lượng và danh sách trong hàng chờ phân loại.                         |
| Lịch định kỳ        | `Tháng tới tôi sắp phải đóng những khoản định kỳ nào?`                          | `get_upcoming_recurring`                    | Liệt kê đủ khoản quá hạn và sắp đến hạn trong 30 ngày, tổng chi dự kiến chính xác.     |
| Khả năng chi mua    | `Mình định mua món đồ giá 300k bằng ví Tiền mặt có lố ngân sách Ăn uống không?` | `check_affordability`                       | Tính đúng số dư ví sau mua, mức vượt/còn lại ngân sách và tiền bù sau lịch định kỳ.    |
| Chi bất thường      | `Tháng này mình tiêu bất thường ở đâu?`                                         | `get_spending_anomalies`                    | Nêu các mục tăng ≥ 25% so với trung bình 3 tháng trước và nhắc giao dịch chưa gắn mục. |
| Hỏi đáp chung       | `bạn làm được gì` / `Xin chào`                                                  | _(bỏ qua snapshot DB)_                      | Trả tiếng Việt tự nhiên bằng các dòng `- `, không hiện chip chọn ví hay số liệu thừa.  |
