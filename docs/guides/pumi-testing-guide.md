# Kiểm thử Pumi (U501–U506)

Dùng bản test này để chạy Pumi với Gemini, API .NET và PostgreSQL cục bộ. Script lấy mã Pumi đã commit ở checkout hiện tại, ghép phiên bản Identity, Recurring và Notifications đã kiểm thử trong thư mục tạm, rồi tạo một cơ sở dữ liệu riêng. Khi dừng script, dữ liệu test được xóa.

## Khởi động

1. Checkout `feat/VN-XX-complete-pumi`. Chuẩn bị Bash, .NET 10 SDK, Node.js 24, pnpm và Docker đang chạy. Nếu còn thiếu dependencies frontend hoặc image PostgreSQL, dùng `pnpm install --frozen-lockfile` hoặc `docker pull postgres:18` tương ứng. [Cấu hình phát triển](../../README.md)
2. Tải lịch sử các nhánh cần để script lấy đúng phiên bản module phụ thuộc. Chạy từ thư mục gốc của repo.

   ```bash
   git fetch origin main feat/VN-XX-identity-module feat/implement-recurring-notifications
   bash scripts/pumi-test/run.sh
   ```

3. Nhập [Gemini API key](https://aistudio.google.com/apikey) khi terminal hỏi. Script dùng `gemini-3.5-flash-lite` mặc định. Nếu dự án Gemini của bạn dùng model khác có hỗ trợ ảnh và structured output, đặt `Pumi__GeminiModel` khi chạy script. Dùng hóa đơn mẫu để kiểm thử vì ảnh được gửi đến Gemini khi bạn chọn **Dùng ảnh** hoặc **Nhận diện hóa đơn**. [Tài liệu model](https://aistudio.google.com/docs/models/gemini-3.5-flash-lite)
4. Khi terminal in địa chỉ web, mở [trang đăng nhập](http://127.0.0.1:5184/Pumo/#/login) và dùng tài khoản mẫu `pumi-test@example.test` với mật khẩu `PumoLocal!2026`.

Tài khoản có ví nguồn **Tiền mặt** với **1.000.000đ**, hai ví mục đích **Ăn uống** và **Đi lại**, cùng kỳ ngân sách tháng hiện tại với **300.000đ** đã phân bổ cho **Ăn uống**. Giữ terminal mở trong lúc test. Bấm `Ctrl+C` để dừng bản test.

Nếu cổng mặc định `5184` hoặc `3301` đang bận, chạy với hai cổng khác và dùng địa chỉ web được in ra.

```bash
PUMO_TEST_WEB_PORT=5284 PUMO_TEST_API_PORT=3311 bash scripts/pumi-test/run.sh
```

## Các luồng cần thử

Mở **Trợ lý Pumi** sau khi đăng nhập. Với các luồng tạo nháp, ghi lại số dư ví nguồn trước khi gửi. Số dư chỉ thay đổi sau khi bạn mở **Kiểm tra và xác nhận**, chọn ví nguồn và ví mục đích hoặc mục tiêu phù hợp rồi bấm **Xác nhận giao dịch**. Đối chiếu giao dịch vừa ghi tại **Ví & Giao dịch**.

| Use case                                                                   | Thao tác                                                                                                                                                                          | Kết quả cần đối chiếu                                                                                                  |
| -------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| [U501](../template1-analysis/04-requirements-specification/use-case-39.md) | Chọn **Tải ảnh hóa đơn**, chọn một ảnh JPEG hoặc PNG rõ chữ, tối đa 5 MB, rồi bấm **Nhận diện hóa đơn**.                                                                          | Pumi tạo nháp. Đối chiếu số tiền và ngày với hóa đơn. Sau xác nhận, Ledger có một giao dịch với số tiền đã duyệt.      |
| [U502](../template1-analysis/04-requirements-specification/use-case-40.md) | Gửi `Hôm nay chi 32.000đ từ ví Tiền mặt cho Ăn uống`. Thử thêm `Hôm nay tôi đi ăn trưa` để kiểm tra trường hợp thiếu số tiền.                                                     | Câu đầu tạo nháp chi 32.000đ. Với câu thiếu dữ liệu, Pumi yêu cầu bổ sung hoặc chuyển sang nhập thủ công.              |
| [U503](../template1-analysis/04-requirements-specification/use-case-41.md) | Gửi `Ví Tiền mặt còn bao nhiêu?` sau khi đã xác nhận một khoản chi.                                                                                                               | Số dư khớp với ví **Tiền mặt** trong **Ví & Giao dịch**.                                                               |
| [U504](../template1-analysis/04-requirements-specification/use-case-42.md) | Ghi hai khoản chi ở hai ngày khác nhau. Yêu cầu Pumi so sánh hai khoảng ngày chứa lần lượt hai khoản, ví dụ `So sánh chi 01-05/11 và 06-11/11` rồi thay bằng ngày đã tạo dữ liệu. | Hai tổng chi khớp với các giao dịch trong từng khoảng. Chênh lệch dùng cùng phạm vi ví nguồn và mục đích ở cả hai kỳ.  |
| [U505](../template1-analysis/04-requirements-specification/use-case-43.md) | Gửi `Gợi ý ngân sách cho Ăn uống`, rồi bấm **Mở Phân bổ để kiểm tra** nếu có gợi ý.                                                                                               | Gợi ý thuộc kỳ đang mở và nằm trong số tiền khả dụng. Kỳ ngân sách chỉ đổi sau khi bạn xác nhận phân bổ.               |
| [U506](../template1-analysis/04-requirements-specification/use-case-45.md) | Chụp và kiểm tra hóa đơn theo hướng dẫn bên dưới. Thử **Chụp lại**, **Hủy** và từ chối quyền camera trước khi thử gửi một ảnh hợp lệ.                                             | Ảnh được xem lại trước khi gửi. Từ chối quyền cho phép chuyển sang tải ảnh. Hủy trước khi gửi giữ nguyên sổ giao dịch. |

## Chụp hóa đơn trên Android

1. Bật **Gỡ lỗi USB** trong **Tùy chọn nhà phát triển**. Cắm cáp USB, mở khóa điện thoại và chấp nhận yêu cầu cho phép gỡ lỗi. [Hướng dẫn Android](https://developer.android.com/studio/debug/dev-options)
2. Trong terminal khác trên máy đang chạy Pumo, kiểm tra ADB nhận thiết bị với trạng thái `device`, rồi chuyển tiếp cổng web qua USB. Dùng `adb` từ Android SDK Platform-Tools. Nếu ADB chưa ở `PATH`, dùng đường dẫn tới file `platform-tools/adb` trên máy bạn. [Hướng dẫn chuyển tiếp cổng qua USB](https://developer.chrome.com/docs/devtools/remote-debugging/local-server/)

   ```bash
   adb devices
   adb -d reverse tcp:5184 tcp:5184
   ```

3. Mở `http://127.0.0.1:5184/Pumo/#/login` trong Chrome trên điện thoại và đăng nhập bằng tài khoản mẫu. Nếu đã đổi cổng web, dùng cổng mới ở cả lệnh `adb reverse` và địa chỉ trên Chrome.
4. Vào **Trợ lý Pumi**, bấm biểu tượng camera, chọn **Mở camera** và cấp quyền. Chụp hóa đơn bằng camera sau, kiểm tra ảnh xem trước rồi bấm **Dùng ảnh**. Đối chiếu thông tin trên nháp trước khi xác nhận.

Trình duyệt trên điện thoại cần một địa chỉ được coi là an toàn để mở khung camera trực tiếp. USB reverse dùng địa chỉ loopback trên Android. Khi thử bằng Safari trên iPhone qua mạng, chuẩn bị một địa chỉ HTTPS mà điện thoại truy cập được. [Secure Contexts](https://www.w3.org/TR/secure-contexts/)

## Khi gặp lỗi

| Dấu hiệu                                     | Cách kiểm tra                                                                                                                   |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Script báo thiếu commit tích hợp             | Fetch các nhánh ở phần khởi động. Checkout clone nông cần lấy thêm lịch sử của các nhánh đó.                                    |
| Script báo build hoặc khởi động thất bại     | Xem `build.log`, `api.log`, `seed.log` hoặc `web.log` trong đường dẫn terminal in ra.                                           |
| `Phiên đăng nhập không hợp lệ`               | Xóa giá trị tự điền và nhập lại tài khoản mẫu. Mật khẩu phân biệt chữ hoa và chữ thường.                                        |
| Pumi báo Gemini tạm thời không sẵn sàng      | Bấm **Thử lại yêu cầu**. Nếu tiếp tục lỗi, xem mã phản hồi từ Gemini trong `api.log` và kiểm tra key, model và quota của dự án. |
| ADB hiện `unauthorized` hoặc danh sách trống | Mở khóa điện thoại, kiểm tra **Gỡ lỗi USB** và chấp nhận yêu cầu kết nối trước khi chạy `adb reverse`.                          |

Ghi lại use case, thiết bị, model Gemini, dữ liệu mẫu, kết quả thực tế và thời gian từ lúc gửi đến lúc thấy nháp hoặc câu trả lời. Mục tiêu là ít nhất 95% yêu cầu hợp lệ phản hồi trong 5 giây. [Hướng dẫn kiểm thử chung](testing-guide.md) · [Yêu cầu hiệu năng](../template1-analysis/03-requirements-overview/03-non-functional-requirements.md)
